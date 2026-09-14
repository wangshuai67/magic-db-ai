import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock

from tests.database_compat.lab import (
    DatabaseCase,
    DatabaseFeatureProfile,
    LabError,
    MagicDbApi,
    _create_table_sql,
    _first_metadata_table,
    _is_create_table_permission_denied,
    _quote_readonly_table,
    _probe_value,
    _single_insert_sql,
    load_cases_from_config,
    load_dotenv,
    redact_payload,
    select_cases,
)


class CompatibilityLabUnitTest(unittest.TestCase):
    def test_load_dotenv_ignores_comments_and_unquotes_values(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "lab.env"
            path.write_text("# comment\nA=plain\nB='quoted value'\nC=\"double\"\ninvalid\n", encoding="utf-8")
            self.assertEqual({"A": "plain", "B": "quoted value", "C": "double"}, load_dotenv(path))

    def test_redact_payload_masks_every_supported_secret(self):
        payload = {
            "username": "tester",
            "password": "db-secret",
            "sshPassword": "ssh-secret",
            "httpProxyPassword": "proxy-secret",
            "databaseName": "magic_test",
        }
        redacted = redact_payload(payload)
        self.assertEqual("tester", redacted["username"])
        self.assertEqual("magic_test", redacted["databaseName"])
        self.assertEqual("***REDACTED***", redacted["password"])
        self.assertEqual("***REDACTED***", redacted["sshPassword"])
        self.assertEqual("***REDACTED***", redacted["httpProxyPassword"])

    def test_select_cases_is_case_insensitive_and_preserves_matrix_order(self):
        cases = [DatabaseCase("mysql", {}), DatabaseCase("hive", {}), DatabaseCase("gbase8s", {})]
        self.assertEqual(["hive", "gbase8s"], [case.key for case in select_cases(cases, "GBASE8S,HIVE")])

    def test_select_cases_rejects_unknown_or_empty_selection(self):
        cases = [DatabaseCase("mysql", {})]
        with self.assertRaisesRegex(LabError, "unknown case keys"):
            select_cases(cases, "oracle")
        with self.assertRaisesRegex(LabError, "empty list"):
            select_cases(cases, ", ,")
        with self.assertRaisesRegex(LabError, "empty list"):
            select_cases([], None)

    def test_database_case_generates_isolated_test_name(self):
        payload = DatabaseCase("hive", {"dbType": "Hive"}).request_payload("compat-run")
        self.assertEqual("compat-run-hive", payload["name"])
        self.assertEqual("TEST", payload["environment"])
        self.assertEqual("Hive", payload["dbType"])

    def test_probe_value_accepts_case_insensitive_alias(self):
        self.assertEqual(42, _probe_value([{"CONNECTION_PROBE": 42}]))

    def test_probe_value_rejects_empty_rows(self):
        with self.assertRaisesRegex(LabError, "no row"):
            _probe_value([])

    def test_api_disables_environment_proxy_and_unwraps_success(self):
        session = Mock()
        session.trust_env = True
        response = Mock(status_code=200)
        response.json.return_value = {"code": 200, "data": {"id": 7}}
        session.request.return_value = response
        api = MagicDbApi("http://127.0.0.1:18081/", session=session)

        self.assertFalse(session.trust_env)
        self.assertEqual({"id": 7}, api.get("/api/datasource/7"))
        session.request.assert_called_once_with(
            "GET",
            "http://127.0.0.1:18081/api/datasource/7",
            json=None,
            params=None,
            timeout=60.0,
        )

    def test_api_raises_without_echoing_request_credentials(self):
        session = Mock()
        response = Mock(status_code=200)
        response.json.return_value = {"code": 500, "message": "connection refused"}
        session.request.return_value = response
        api = MagicDbApi("http://127.0.0.1:18081", session=session)

        with self.assertRaisesRegex(LabError, "connection refused") as error:
            api.post("/api/datasource/test", {"password": "must-not-leak"})
        self.assertNotIn("must-not-leak", str(error.exception))

    def test_load_cases_from_config_maps_common_jdbc_types_to_executable_cases(self):
        for key, db_type in {
            "mysql": "MySQL", "mariadb": "MariaDB", "postgresql": "PostgreSQL",
            "clickhouse": "ClickHouse", "sqlserver": "SQL Server", "oracle": "Oracle",
            "greatsql": "GreatSQL", "questdb": "QuestDB", "manticore": "Manticore",
            "neo4j": "Neo4j", "trino": "Trino", "firebird": "Firebird",
            "cassandra": "Cassandra", "databend": "Databend", "iotdb": "IoTDB",
            "kwdb": "KWDB", "gbase8s": "GBase8s", "duckdb": "DuckDB",
            "sqlite": "SQLite", "h2": "H2",
        }.items():
            document = {
                "inventoryMode": "strict",
                "databases": [{
                    "key": f"{key}-inventory", "dbType": db_type, "runtimeKind": "JDBC",
                    "expectedProduct": db_type, "ownership": "FIXED_READ_ONLY",
                    "writeFixture": False, "credentialSource": "none",
                    "host": "db.example.test", "port": 1234,
                }],
            }
            with tempfile.TemporaryDirectory() as directory:
                path = Path(directory) / "inventory.json"
                path.write_text(json.dumps(document), encoding="utf-8")
                with self.subTest(key=key):
                    self.assertEqual(key, load_cases_from_config(path, require_strict=True)[0].key)

    def test_load_cases_from_config_enables_dialect_profiles_without_copying_display_fields(self):
        document = {
            "host": "db.example.test",
            "databases": [
                {
                    "name": "test-server-cockroachdb",
                    "dbType": "CockroachDB",
                    "host": "db.example.test",
                    "port": 26257,
                    "databaseName": "magic_test",
                    "schemaName": "inventory_schema",
                    "username": "magic_test",
                    "password": "",
                    "environment": "test",
                },
                {
                    "name": "test-server-dm8",
                    "dbType": "DM",
                    "driverKey": "dm",
                    "host": "db.example.test",
                    "port": 5237,
                    "databaseName": "MAGIC_TEST",
                    "username": "MAGIC_TEST",
                    "password": "secret",
                    "environment": "test",
                },
            ],
        }
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "datasources.json"
            path.write_text(json.dumps(document), encoding="utf-8")
            cases = load_cases_from_config(path)

        self.assertEqual(["cockroachdb", "dm8"], [case.key for case in cases])
        self.assertEqual("inventory_schema", cases[0].metadata_schema)
        self.assertTrue(cases[0].feature_profile.supports_transactions)

    def test_h2_file_inventory_uses_connection_catalog_not_file_path(self):
        document = {
            "inventoryMode": "strict",
            "databases": [{
                "key": "h2-file", "dbType": "H2", "runtimeKind": "JDBC",
                "expectedProduct": "H2", "ownership": "TEST_OWNED",
                "serviceSource": "embedded", "writeFixture": True,
                "credentialSource": "none", "url": "jdbc:h2:file:C:/tmp/lab",
                "databaseName": "C:/tmp/lab", "username": "sa", "password": "",
            }],
        }
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "inventory.json"
            path.write_text(json.dumps(document), encoding="utf-8")
            case = load_cases_from_config(path, require_strict=True)[0]
        self.assertIsNone(case.metadata_database)
        self.assertEqual("PUBLIC", case.metadata_schema)

    def test_strict_inventory_preserves_provenance_but_not_audit_fields(self):
        document = {
            "inventoryMode": "strict",
            "databases": [
                {
                    "key": "cockroach-lab",
                    "dbType": "CockroachDB",
                    "runtimeKind": "JDBC",
                    "expectedProduct": "CockroachDB",
                    "ownership": "FIXED_READ_ONLY",
                    "serviceSource": "permanent",
                    "writeFixture": False,
                    "credentialSource": "none",
                    "host": "db.example.test",
                    "port": 26257,
                    "databaseName": "magic_test",
                    "username": "magic_test",
                    "password": "",
                    "container": "cockroach-lab",
                }
            ],
        }
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "datasources.json"
            path.write_text(json.dumps(document), encoding="utf-8")
            case = load_cases_from_config(path)[0]

        self.assertEqual("cockroachdb", case.key)
        self.assertEqual("cockroach-lab", case.inventory_key)
        self.assertEqual("CockroachDB", case.expected_product)
        self.assertEqual("FIXED_READ_ONLY", case.ownership)
        self.assertEqual("permanent", case.service_source)
        self.assertFalse(case.write_fixture)
        for field in (
            "key", "runtimeKind", "expectedProduct", "ownership", "serviceSource",
            "writeFixture", "credentialSource", "container",
        ):
            self.assertNotIn(field, case.payload)

    def test_strict_inventory_flag_rejects_non_strict_configuration(self):
        document = {"databases": [{"dbType": "CockroachDB", "host": "db.example.test", "port": 26257}]}
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "datasources.json"
            path.write_text(json.dumps(document), encoding="utf-8")
            with self.assertRaisesRegex(LabError, "inventoryMode=strict"):
                load_cases_from_config(path, require_strict=True)

    def test_strict_inventory_rejects_missing_provenance_or_credential_source(self):
        base = {
            "key": "cockroach-lab",
            "dbType": "CockroachDB",
            "host": "db.example.test",
            "port": 26257,
            "databaseName": "magic_test",
            "username": "magic_test",
            "password": "",
        }
        for missing in ("runtimeKind", "expectedProduct", "ownership", "credentialSource"):
            with self.subTest(missing=missing), tempfile.TemporaryDirectory() as directory:
                entry = {
                    **base,
                    "runtimeKind": "JDBC",
                    "expectedProduct": "CockroachDB",
                    "ownership": "FIXED_READ_ONLY",
                    "serviceSource": "permanent",
                    "writeFixture": False,
                    "credentialSource": "none",
                }
                entry.pop(missing)
                path = Path(directory) / "datasources.json"
                path.write_text(
                    json.dumps({"inventoryMode": "strict", "databases": [entry]}),
                    encoding="utf-8",
                )
                with self.assertRaisesRegex(LabError, "strict inventory"):
                    load_cases_from_config(path)

    def test_strict_inventory_rejects_native_runtime_duplicate_key_and_missing_endpoint(self):
        cases = [
            {
                "key": "cockroach-lab",
                "dbType": "CockroachDB",
                "runtimeKind": "NATIVE",
                "expectedProduct": "CockroachDB",
                "ownership": "FIXED_READ_ONLY",
                "serviceSource": "permanent",
                "writeFixture": False,
                "credentialSource": "none",
                "host": "db.example.test",
                "port": 26257,
            },
            {
                "key": "cockroach-lab",
                "dbType": "CockroachDB",
                "runtimeKind": "JDBC",
                "expectedProduct": "CockroachDB",
                "ownership": "FIXED_READ_ONLY",
                "serviceSource": "permanent",
                "writeFixture": False,
                "credentialSource": "none",
                "host": "db.example.test",
                "port": 26257,
            },
        ]
        with tempfile.TemporaryDirectory() as directory:
            for entry, expected in ((cases[0], "runtimeKind"), (cases[1], "duplicate")):
                path = Path(directory) / f"{expected}.json"
                path.write_text(
                    json.dumps({"inventoryMode": "strict", "databases": [entry, entry]} if expected == "duplicate" else {"inventoryMode": "strict", "databases": [entry]}),
                    encoding="utf-8",
                )
                with self.subTest(expected=expected), self.assertRaisesRegex(LabError, "strict inventory|duplicate"):
                    load_cases_from_config(path)

            missing_endpoint = dict(cases[1], key="missing-endpoint", host="", port=0)
            path = Path(directory) / "missing-endpoint.json"
            path.write_text(
                json.dumps({"inventoryMode": "strict", "databases": [missing_endpoint]}),
                encoding="utf-8",
            )
            with self.assertRaisesRegex(LabError, "endpoint"):
                load_cases_from_config(path)

    def test_strict_inventory_accepts_all_executable_jdbc_template_types(self):
        for key, db_type in {
            "cockroachdb": "CockroachDB", "hive": "Hive", "kingbasees": "KingbaseES",
            "opengauss": "openGauss", "tidb": "TiDB", "dm8": "DM",
            "oceanbase": "OceanBase", "starrocks": "StarRocks", "tdengine": "TDengine",
        }.items():
            document = {
                "inventoryMode": "strict",
                "databases": [{
                    "key": f"{key}-inventory", "dbType": db_type, "runtimeKind": "JDBC",
                    "expectedProduct": db_type, "ownership": "FIXED_READ_ONLY",
                    "writeFixture": False, "credentialSource": "none",
                    "host": "db.example.test", "port": 1234,
                }],
            }
            with tempfile.TemporaryDirectory() as directory:
                path = Path(directory) / "inventory.json"
                path.write_text(json.dumps(document), encoding="utf-8")
                with self.subTest(key=key):
                    self.assertEqual(key, load_cases_from_config(path, require_strict=True)[0].key)

    def test_load_cases_from_config_rejects_unknown_database_type(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "datasources.json"
            path.write_text(
                json.dumps(
                    {
                        "databases": [
                            {"dbType": "UnknownDB", "host": "db.example.test", "port": 1234}
                        ]
                    }
                ),
                encoding="utf-8",
            )
            with self.assertRaisesRegex(LabError, "unsupported dbType"):
                load_cases_from_config(path)

    def test_starrocks_profile_declares_environment_ddl_permission_boundary(self):
        document = {
            "databases": [
                {
                    "dbType": "StarRocks",
                    "host": "db.example.test",
                    "port": 9030,
                    "databaseName": "magic_test",
                    "username": "reader",
                    "password": "secret",
                }
            ]
        }
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "datasources.json"
            path.write_text(json.dumps(document), encoding="utf-8")
            case = load_cases_from_config(path)[0]

        self.assertFalse(case.feature_profile.create_table_permission_expected)
        self.assertTrue(
            _is_create_table_permission_denied(
                "Access denied; CREATE TABLE privilege is required"
            )
        )
        self.assertFalse(_is_create_table_permission_denied("syntax error near CREATE"))

    def test_readonly_fallback_accepts_string_metadata_and_quotes_identifier(self):
        api = Mock()
        api.get.return_value = ["connection`probe"]
        case = DatabaseCase(
            "starrocks",
            {"dbType": "StarRocks", "databaseName": "magic_test"},
            metadata_database="magic_test",
        )

        self.assertEqual("connection`probe", _first_metadata_table(api, case, 7))
        self.assertEqual(
            "`connection``probe`",
            _quote_readonly_table(DatabaseFeatureProfile("starrocks", True, True), "connection`probe"),
        )
        api.get.assert_called_once_with(
            "/api/metadata/tables",
            {"dataSourceId": 7, "databaseName": "magic_test"},
        )

    def test_feature_sql_uses_database_specific_ddl_and_escaped_literals(self):
        starrocks = DatabaseFeatureProfile("starrocks", True, True)
        hive = DatabaseFeatureProfile("hive", False, False, seeded_rows=3)
        tdengine = DatabaseFeatureProfile("tdengine", False, False)

        self.assertIn("PRIMARY KEY(id)", _create_table_sql(starrocks, "feature_table"))
        self.assertIn('"replication_num" = "1"', _create_table_sql(starrocks, "feature_table"))
        self.assertIn("UNION ALL SELECT 3", _create_table_sql(hive, "feature_table"))
        self.assertIn("ts TIMESTAMP", _create_table_sql(tdengine, "feature_table"))
        self.assertIn("'quote''value'", _single_insert_sql(starrocks, "feature_table", 1, "quote'value"))


if __name__ == "__main__":
    unittest.main()
