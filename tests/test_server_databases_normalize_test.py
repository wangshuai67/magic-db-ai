"""Unit tests for test-server inventory normalization and runner infrastructure."""
import io
import json
import os
import re
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest.mock import patch

import tests.test_server_databases as server_runner
import tests.utils as test_utils
from tests.test_server_databases import normalize_db_config


class TestServerDatabaseNormalizeTest(unittest.TestCase):
    def test_maps_database_and_strips_inventory_metadata(self):
        config = normalize_db_config({
            "name": "sample",
            "database": "magic_test",
            "container": "db-container",
            "serviceSource": "permanent",
            "authNote": "test only",
            "testNote": "reuse existing",
            "ownership": "TEST_OWNED",
            "writeFixture": True,
        })

        self.assertEqual("magic_test", config["databaseName"])
        self.assertNotIn("database", config)
        self.assertNotIn("container", config)
        self.assertNotIn("serviceSource", config)
        self.assertNotIn("authNote", config)
        self.assertNotIn("testNote", config)
        self.assertNotIn("ownership", config)
        self.assertNotIn("writeFixture", config)

    def test_resolves_environment_placeholder(self):
        with patch.dict(os.environ, {"MAGIC_TEST_SAMPLE_PASSWORD": "sample-secret"}):
            config = normalize_db_config({
                "name": "sample",
                "password": "${MAGIC_TEST_SAMPLE_PASSWORD}",
            })

        self.assertEqual("sample-secret", config["password"])

    def test_rejects_missing_environment_placeholder(self):
        with patch.dict(os.environ, {}, clear=True):
            with self.assertRaisesRegex(ValueError, "MAGIC_TEST_MISSING_PASSWORD"):
                normalize_db_config({
                    "name": "sample",
                    "password": "${MAGIC_TEST_MISSING_PASSWORD}",
                })

    def test_tracked_office_inventory_has_complete_credentials(self):
        repo_root = Path(__file__).resolve().parents[1]
        inventory_path = repo_root / "config/datasources.test-server.json"
        inventory = json.loads(inventory_path.read_text(encoding="utf-8"))
        example_env = (repo_root / "config/python-office.env.example").read_text(
            encoding="utf-8"
        )
        env_values = {}
        for raw_line in example_env.splitlines():
            line = raw_line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, value = line.split("=", 1)
            env_values[key.strip()] = value.strip()

        required_shared_credentials = {
            "MAGIC_TEST_MYSQL_PASSWORD",
            "MAGIC_TEST_POSTGRESQL_PASSWORD",
            "MAGIC_TEST_MARIADB_PASSWORD",
            "MAGIC_TEST_SQLSERVER_PASSWORD",
            "MAGIC_TEST_MONGODB_PASSWORD",
            "MAGIC_TEST_REDIS_PASSWORD",
            "MAGIC_TEST_RABBITMQ_PASSWORD",
            "MAGIC_TEST_CLICKHOUSE_PASSWORD",
            "MAGIC_TEST_INFLUXDB_PASSWORD",
            "MAGIC_TEST_INFLUXDB_TOKEN",
            "MAGIC_TEST_NEO4J_PASSWORD",
        }
        placeholder_variables = set()
        for section in ("databases", "nativeServices"):
            for entry in inventory.get(section, []):
                for value in entry.values():
                    if not isinstance(value, str):
                        continue
                    match = re.fullmatch(r"\$\{([A-Z][A-Z0-9_]*)\}", value)
                    if match:
                        placeholder_variables.add(match.group(1))

        for variable in sorted(required_shared_credentials | placeholder_variables):
            with self.subTest(variable=variable):
                self.assertIn(
                    variable,
                    env_values,
                    f"{variable} must be active in python-office.env.example",
                )
                self.assertTrue(
                    env_values[variable],
                    f"{variable} must contain the committed test credential",
                )
                self.assertNotRegex(
                    env_values[variable],
                    r"^(待提供|TODO|CHANGEME|\$\{)",
                    f"{variable} is still a placeholder",
                )


class TestServerDatabaseRunnerInfrastructureTest(unittest.TestCase):
    def setUp(self):
        test_utils.reset_counters()
        server_runner._ENV_SKIP_REASONS.clear()

    def tearDown(self):
        test_utils.reset_counters()
        server_runner._ENV_SKIP_REASONS.clear()

    def test_auto_main_returns_nonzero_when_test_records_failure(self):
        def record_failure(auto_cleanup):
            self.assertTrue(auto_cleanup)
            server_runner.fail("synthetic auto failure", "product regression", "unit")

        with patch.object(server_runner, "test_all", side_effect=record_failure):
            with redirect_stdout(io.StringIO()):
                exit_code = server_runner.main(["--auto"])

        self.assertEqual(1, exit_code)

    def test_test_all_provisions_snapshot_before_importing_datasources(self):
        events = []
        with patch.object(
            server_runner,
            "load_test_databases",
            return_value={"host": "db.example.test", "databases": [{}]},
        ), patch.object(
            server_runner,
            "provision_test_server_drivers",
            side_effect=lambda: events.append("drivers"),
        ), patch.object(
            server_runner,
            "import_datasources",
            side_effect=lambda _created: (events.append("import") or ([], [])),
        ), patch.object(server_runner, "cleanup_datasources", return_value=[]):
            with redirect_stdout(io.StringIO()):
                server_runner.test_all(auto_cleanup=True)

        self.assertEqual(["drivers", "import"], events)

    def test_test_all_cleans_created_datasources_after_import_exception(self):
        datasource = {"id": 17, "name": "created-by-this-run", "dbType": "MYSQL"}

        def import_then_raise(created_ids):
            created_ids.append(datasource)
            raise RuntimeError("synthetic import exception")

        with patch.object(
            server_runner,
            "load_test_databases",
            return_value={"host": "db.example.test", "databases": [{}]},
        ), patch.object(
            server_runner, "provision_test_server_drivers", return_value=[]
        ), patch.object(
            server_runner,
            "import_datasources",
            side_effect=import_then_raise,
        ), patch.object(server_runner, "cleanup_datasources", return_value=[]) as cleanup, patch(
            "traceback.print_exc"
        ):
            with redirect_stdout(io.StringIO()):
                server_runner.test_all(auto_cleanup=True)

        cleanup.assert_called_once_with([datasource], auto=True)
        self.assertEqual(1, test_utils.failed)

    def test_driver_errors_are_not_environment_skips(self):
        self.assertIsNone(server_runner._classify_env_failure("连接测试失败: driver unavailable"))

    def test_imported_datasource_keeps_inventory_database_name(self):
        created = []
        inventory = {
            "host": "db.example.test",
            "databases": [{
                "name": "hive-read-only",
                "dbType": "Hive",
                "host": "db.example.test",
                "port": 10000,
                "databaseName": "default",
            }],
        }
        with patch.object(server_runner, "load_test_databases", return_value=inventory), patch.object(
            server_runner, "_list_existing_datasources", return_value={}
        ), patch.object(
            server_runner, "api_post", return_value={"code": 200, "data": {"id": 31}}
        ):
            with redirect_stdout(io.StringIO()):
                imported, _ = server_runner.import_datasources(created)

        self.assertEqual("default", imported[0]["databaseName"])
        self.assertEqual(imported, created)

    def test_metadata_falls_back_to_inventory_database(self):
        datasource = {
            "id": 40,
            "name": "hive-read-only",
            "dbType": "Hive",
            "databaseName": "default",
        }
        with patch.object(
            server_runner,
            "api_get",
            side_effect=[
                {"code": 200, "data": []},
                {"code": 200, "data": [{"name": "sample_table"}]},
            ],
        ) as metadata:
            with redirect_stdout(io.StringIO()):
                server_runner.test_metadata([datasource])

        metadata.assert_any_call(
            "/api/metadata/tables",
            {"dataSourceId": 40, "database": "default"},
            timeout=90,
        )
        self.assertEqual(2, test_utils.passed)
        self.assertEqual(0, test_utils.skipped)

    def test_sql_execute_falls_back_to_inventory_database_and_scylla_probe(self):
        datasource = {
            "id": 41,
            "name": "scylla-read-only",
            "dbType": "ScyllaDB",
            "databaseName": "system",
        }
        with patch.object(
            server_runner, "api_get", return_value={"code": 200, "data": []}
        ), patch.object(
            server_runner,
            "api_post",
            return_value={"code": 200, "data": {"success": True}},
        ) as execute:
            with redirect_stdout(io.StringIO()):
                server_runner.test_sql_execute([datasource])

        execute.assert_called_once_with(
            "/api/sql/execute",
            {
                "dataSourceId": 41,
                "databaseName": "system",
                "sql": "SELECT key FROM system.local",
            },
            timeout=60,
        )
        self.assertEqual(1, test_utils.passed)
        self.assertEqual(0, test_utils.skipped)

    def test_cleanup_failures_are_counted_and_returned_as_residuals(self):
        rejected = {"id": 23, "name": "delete-rejected", "dbType": "MYSQL"}
        unreachable = {"id": 24, "name": "delete-unreachable", "dbType": "MYSQL"}
        with patch.object(
            server_runner,
            "api_delete",
            side_effect=[
                {"code": 500, "message": "connection refused"},
                ConnectionError("connection refused"),
            ],
        ):
            with redirect_stdout(io.StringIO()):
                residual = server_runner.cleanup_datasources(
                    [rejected, unreachable], auto=True
                )

        self.assertEqual([rejected, unreachable], residual)
        self.assertEqual(2, test_utils.failed)
        self.assertEqual(
            ["清理数据源 delete-rejected", "清理数据源 delete-unreachable"],
            [record[1] for record in test_utils.fail_records],
        )


if __name__ == "__main__":
    unittest.main()
