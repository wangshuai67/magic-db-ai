from __future__ import annotations

import copy
import importlib.util
import io
import json
import os
import sys
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / "scripts/generate_database_test_inventory.py"
SPEC = importlib.util.spec_from_file_location("generate_database_test_inventory", SCRIPT)
assert SPEC and SPEC.loader
inventory_generator = importlib.util.module_from_spec(SPEC)
sys.modules[SPEC.name] = inventory_generator
SPEC.loader.exec_module(inventory_generator)

CANONICAL = ROOT / "docs/data/99种数据库逐类型核验矩阵-2026-08-25.json"
TEST_SERVER = ROOT / "config/datasources.test-server.json"
LOCAL = ROOT / "config/datasources.local.json"
OUTPUT = ROOT / "config/database-test-inventory.generated.json"


class DatabaseTestInventoryTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.inventory = json.loads(OUTPUT.read_text(encoding="utf-8"))
        cls.canonical = json.loads(CANONICAL.read_text(encoding="utf-8"))
        cls.test_server = json.loads(TEST_SERVER.read_text(encoding="utf-8"))
        cls.local = json.loads(LOCAL.read_text(encoding="utf-8"))

    def all_connections(self) -> list[dict]:
        return [
            connection
            for db_type in self.inventory["types"]
            for connection in db_type["connections"]
        ] + self.inventory["unmappedConnections"]

    def test_declared_and_public_types_follow_canonical_order(self) -> None:
        types = self.inventory["types"]
        self.assertEqual(1, self.inventory["schemaVersion"])
        self.assertEqual(self.canonical["asOf"], self.inventory["asOf"])
        self.assertEqual(self.canonical["asOf"], self.inventory["generatedAt"])
        self.assertEqual(99, self.inventory["declaredTypeCount"])
        self.assertEqual(98, self.inventory["publicTypeCount"])
        self.assertEqual(
            [entry["dbType"] for entry in self.canonical["entries"]],
            [entry["dbType"] for entry in types],
        )
        self.assertEqual(list(range(1, 100)), [item["ordinal"] for item in types])
        self.assertEqual(98, sum(item["capabilities"]["uiPublic"] for item in types))

    def test_mongodb_alias_has_no_connection_and_native_owns_real_mongo(self) -> None:
        by_type = {item["dbType"]: item for item in self.inventory["types"]}
        self.assertEqual("MONGODB_NATIVE", by_type["MONGODB"]["aliasOf"])
        self.assertEqual([], by_type["MONGODB"]["connections"])
        mongo_connections = by_type["MONGODB_NATIVE"]["connections"]
        self.assertTrue(mongo_connections)
        self.assertTrue(all(item["dbType"] == "MONGODB_NATIVE" for item in mongo_connections))
        self.assertIn("MongoDB Native", by_type["MONGODB_NATIVE"]["aliases"])

    def test_source_records_are_all_included_without_hardcoded_source_counts(self) -> None:
        summary = self.inventory["summary"]["connectionRecordsBySource"]
        self.assertEqual(len(self.test_server["databases"]), summary["test-server-databases"])
        self.assertEqual(len(self.test_server["nativeServices"]), summary["test-server-native-services"])
        self.assertEqual(len(self.local["databases"]), summary["local-databases"])
        e2e_slots = inventory_generator.parse_e2e_slots(inventory_generator.DEFAULT_E2E)
        self.assertEqual(18, len(e2e_slots))
        self.assertEqual(len(e2e_slots), sum(summary[source] for source in (
            "e2e-confirmed-slots", "e2e-nosql-slots", "e2e-docker-slots"
        )))
        self.assertEqual(29, summary["test-server-databases"] + summary["test-server-native-services"])
        self.assertEqual(6, summary["local-databases"])
        self.assertEqual(len(e2e_slots), self.inventory["summary"]["connectionRecordsBySourceFamily"]["e2e"])
        self.assertEqual(53, self.inventory["connectionCount"])
        self.assertEqual(self.inventory["connectionCount"], len(self.all_connections()))

    def test_every_connection_has_independent_identity_and_required_shape(self) -> None:
        connections = self.all_connections()
        self.assertEqual(len(connections), len({item["id"] for item in connections}))
        for connection in connections:
            with self.subTest(name=connection["name"]):
                self.assertTrue(connection["id"])
                self.assertTrue(connection["name"])
                self.assertIn("environment", connection)
                self.assertIn("host", connection)
                self.assertIn("databaseName", connection)
                self.assertIsInstance(connection["ports"], list)
                self.assertIsInstance(connection["credentials"], dict)
                self.assertIn("username", connection["credentials"])
                self.assertIn("password", connection["credentials"])
                self.assertIn("passwordEnv", connection["credentials"])
                self.assertIsInstance(connection["properties"], dict)
                self.assertIn("runnable", connection)
                self.assertTrue(connection["sources"])
                for port in connection["ports"]:
                    self.assertEqual({"name", "port", "protocol", "primary"}, set(port))

    def test_mysql_different_identity_values_are_not_collapsed(self) -> None:
        mysql = [item for item in self.all_connections() if item["dbType"] == "MYSQL"]
        self.assertGreaterEqual(len(mysql), 2)
        identities = {
            (item["host"], item["databaseName"], tuple((p["name"], p["port"]) for p in item["ports"]),
             item["credentials"]["username"], item["credentials"]["passwordEnv"], item["credentials"]["password"])
            for item in mysql
        }
        self.assertEqual(len(mysql), len(identities))
        self.assertGreaterEqual(len({item["ports"][0]["port"] for item in mysql}), 2)

    def test_identical_instance_merges_sources_but_not_different_slots(self) -> None:
        record = {
            "name": "same",
            "dbType": "MYSQL",
            "host": "h",
            "port": 3306,
            "databaseName": "d",
            "username": "u",
            "password": "",
            "environment": "test",
        }
        first = inventory_generator.connection_from_record(
            record, canonical_db_type="MYSQL", source_id="a", source_ref="a#0"
        )
        second = inventory_generator.connection_from_record(
            {**record, "name": "same-alias"}, canonical_db_type="MYSQL", source_id="b", source_ref="b#0"
        )
        merged = inventory_generator.merge_connections([first, second])
        self.assertEqual(1, len(merged))
        self.assertEqual(["same", "same-alias"], merged[0]["names"])
        self.assertEqual(["a#0", "b#0"], merged[0]["sources"])

        slots = [item for item in self.all_connections() if item["configurationSlot"] and item["dbType"] == "SQLSERVER"]
        self.assertEqual(2, len(slots))
        self.assertEqual({"SQLServer-Test", "SQLServer-Test-Clean"}, {item["name"] for item in slots})
        oracle = [item for item in self.all_connections() if item["configurationSlot"] and item["dbType"] == "ORACLE"]
        self.assertEqual(2, len(oracle))
        self.assertEqual({"Oracle-Test", "Oracle-Test-Clean"}, {item["name"] for item in oracle})

    def test_named_ports_properties_and_env_references_are_safe(self) -> None:
        pulsar = next(item for item in self.all_connections() if item["dbType"] == "PULSAR")
        self.assertEqual({"service", "admin"}, {port["name"] for port in pulsar["ports"]})
        self.assertEqual(41080, next(port["port"] for port in pulsar["ports"] if port["name"] == "admin"))
        scylla = next(item for item in self.all_connections() if item["dbType"] == "SCYLLADB")
        self.assertEqual({"localDatacenter": "datacenter1"}, scylla["properties"])
        oracle = next(item for item in self.all_connections() if item["dbType"] == "ORACLE" and not item["configurationSlot"])
        self.assertEqual({"serviceName": "FREEPDB1"}, oracle["properties"])
        server_percona = next(item for item in self.all_connections() if item["dbType"] == "PERCONA")
        self.assertEqual("MAGIC_TEST_SERVER_PERCONA_PASSWORD", server_percona["credentials"]["passwordEnv"])

    def test_e2e_slots_are_configuration_only_and_unmapped_oscar_is_preserved(self) -> None:
        slots = [item for item in self.all_connections() if item["configurationSlot"]]
        self.assertEqual(18, len(slots))
        self.assertTrue(all(item["runnable"] is False for item in slots))
        self.assertTrue(all(item["fieldEnv"]["password"].startswith("TEST_DB_") for item in slots))
        oscar = [item for item in slots if item["name"] == "Oscar-Test"]
        self.assertEqual(1, len(oscar))
        self.assertEqual("OSCAR", oscar[0]["dbType"])
        self.assertEqual(1, len(self.inventory["unmappedConnections"]))

    def test_generator_reads_only_committed_env_authority_and_never_process_secrets(self) -> None:
        old_env = os.environ.get("MAGIC_TEST_SERVER_MYSQL_PASSWORD")
        os.environ["MAGIC_TEST_SERVER_MYSQL_PASSWORD"] = "DO_NOT_LEAK_THIS_VALUE"
        try:
            generated = inventory_generator.build_inventory()
        finally:
            if old_env is None:
                os.environ.pop("MAGIC_TEST_SERVER_MYSQL_PASSWORD", None)
            else:
                os.environ["MAGIC_TEST_SERVER_MYSQL_PASSWORD"] = old_env
        rendered = inventory_generator.render_inventory(generated).decode("utf-8")
        self.assertNotIn("DO_NOT_LEAK_THIS_VALUE", rendered)
        env_sources = [item["path"] for item in generated["sources"] if ".env" in item["path"]]
        self.assertEqual(["config/e2e.env"], env_sources)
        mysql_slots = [
            item for item in self.all_connections()
            if item["configurationSlot"] and item["dbType"] == "MYSQL"
        ]
        self.assertEqual("TEST_DB_MYSQL_PASSWORD", mysql_slots[0]["credentials"]["passwordEnv"])

    def test_e2e_env_authority_materializes_slots_and_placeholders(self) -> None:
        mysql_slots = [
            item for item in self.all_connections()
            if item["configurationSlot"] and item["dbType"] == "MYSQL"
        ]
        self.assertEqual(1, len(mysql_slots))
        slot = mysql_slots[0]
        self.assertEqual("MySQL-Test", slot["name"])
        self.assertEqual("<private-MySQL-host>", slot["host"])
        self.assertEqual(3306, slot["ports"][0]["port"])
        self.assertEqual("testdata", slot["credentials"]["username"])
        self.assertTrue(slot["credentials"]["password"])
        self.assertEqual("TEST_DB_MYSQL_PASSWORD", slot["credentials"]["passwordEnv"])
        self.assertIn("e2e-env-authority", slot["sourceIds"])
        self.assertTrue(any(source.startswith("config/e2e.env#") for source in slot["sources"]))

        kingbase = next(
            item for item in self.all_connections()
            if item["name"] == "test-server-kingbasees"
        )
        self.assertTrue(kingbase["credentials"]["password"])
        self.assertEqual(
            "MAGIC_TEST_SERVER_KINGBASEES_PASSWORD",
            kingbase["credentials"]["passwordEnv"],
        )
        self.assertIn("e2e-env-authority", kingbase["sourceIds"])

    def test_parse_env_file_skips_comments_quotes_and_invalid_lines(self) -> None:
        with tempfile.TemporaryDirectory() as temporary:
            env_path = Path(temporary) / "e2e.env"
            env_path.write_text(
                "# comment\n"
                "TEST_DB_MYSQL_HOST=example.test\n"
                "export TEST_DB_MYSQL_PORT=3306\n"
                'TEST_DB_MYSQL_PASSWORD="quoted"\n'
                "TEST_DB_MYSQL_USER='single'\n"
                "INVALID-LINE\n",
                encoding="utf-8",
            )
            values = inventory_generator.parse_env_file(env_path)
        self.assertEqual(
            {
                "TEST_DB_MYSQL_HOST": "example.test",
                "TEST_DB_MYSQL_PORT": "3306",
                "TEST_DB_MYSQL_PASSWORD": "quoted",
                "TEST_DB_MYSQL_USER": "single",
            },
            values,
        )

    def test_check_and_repeated_generation_are_byte_identical(self) -> None:
        expected = inventory_generator.build_bytes()
        self.assertEqual(expected, OUTPUT.read_bytes())
        with redirect_stdout(io.StringIO()), redirect_stderr(io.StringIO()):
            self.assertEqual(0, inventory_generator.main(["--check"]))
        with tempfile.TemporaryDirectory() as temporary:
            output = Path(temporary) / "inventory.json"
            args = ["--output", str(output)]
            with redirect_stdout(io.StringIO()):
                self.assertEqual(0, inventory_generator.main(args))
                first = output.read_bytes()
                self.assertEqual(0, inventory_generator.main(args))
                second = output.read_bytes()
            self.assertEqual(first, second)


if __name__ == "__main__":
    unittest.main()
