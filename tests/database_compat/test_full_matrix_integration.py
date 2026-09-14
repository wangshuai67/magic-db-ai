"""Gated integration test for the per-type deep verification matrix.

Runs tests/database_compat/full_matrix.py against a live MagicDB backend.
Disabled by default; enable with MAGIC_DB_MATRIX_RUN=1.

Environment variables:
  MAGIC_DB_MATRIX_RUN=1            enable the live test
  MAGIC_DB_MATRIX_BASE_URL         backend base url (default http://127.0.0.1:18080)
  MAGIC_DB_MATRIX_DATABASES        comma separated case keys (default: all cases)
"""
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock

sys.path.insert(0, str(Path(__file__).resolve().parent))

from full_matrix import (  # noqa: E402
    MatrixRunner,
    StepLog,
    _require_listy,
    build_cases,
    case_dialect,
    main as matrix_cli_main,
    _write_summary,
    compute_status,
    load_inventory_cases,
    select_matrix_cases,
)
from lab import LabError, MagicDbApi  # noqa: E402


class FullMatrixContractTest(unittest.TestCase):
    def _read_only_log(self) -> StepLog:
        log = StepLog()
        log.run("config", lambda: "strict inventory validated")
        log.skip("driver_check", "bundled driver not required", status="NA")
        log.run("tcp", lambda: "endpoint reachable")
        log.run("identity_product", lambda: "exact product")
        log.run("connect_unsaved", lambda: True)
        log.run("connect_saved", lambda: True)
        log.run("meta_version", lambda: "exact product")
        log.run("meta_tables", lambda: "count=0")
        log.run("read_only_query", lambda: "connection_probe=42")
        log.skip("write", "read-only profile", status="NA")
        log.skip("ui", "not part of API run", status="NOT_RUN")
        log.run("cleanup_no_remote_resource", lambda: "no remote resource created")
        return log

    def test_profile_required_stages_distinguish_na_not_run_and_failure(self):
        log = self._read_only_log()
        self.assertEqual("pass", compute_status(log, None, "READ_ONLY_SMOKE", {"group": "B"}))

        query_not_run = self._read_only_log()
        query_not_run.steps = [step for step in query_not_run.steps if step["name"] != "read_only_query"]
        query_not_run.skip("read_only_query", "not executed", status="NOT_RUN")
        self.assertEqual("fail", compute_status(query_not_run, None, "READ_ONLY_SMOKE", {"group": "B"}))

        self.assertEqual("fail", compute_status(log, None, "DEEP_API", {"group": "B"}))
        self.assertEqual("pass", compute_status(self._read_only_log(), None, "READ_ONLY_SMOKE", {"group": "C"}))
        self.assertEqual("blocked", compute_status(log, "driver unavailable", "READ_ONLY_SMOKE", {"group": "B"}))

    def test_optional_not_run_is_neutral_but_executed_optional_failure_is_partial(self):
        log = self._read_only_log()
        log.skip("optional_probe", "not requested", status="NOT_RUN")
        self.assertEqual("pass", compute_status(log, None, "READ_ONLY_SMOKE", {"group": "B"}))

        log.run("optional_probe", lambda: (_ for _ in ()).throw(LabError("diagnostic failed")))
        self.assertEqual("partial", compute_status(log, None, "READ_ONLY_SMOKE", {"group": "B"}))

    def test_cleanup_failure_overrides_an_otherwise_successful_case(self):
        log = self._read_only_log()
        log.run("cleanup_list_assert", lambda: (_ for _ in ()).throw(LabError("residue")))
        self.assertEqual("fail", compute_status(log, None, "READ_ONLY_SMOKE", {"group": "B"}))

    def test_required_metadata_must_be_non_empty(self):
        self.assertEqual("count=0", _require_listy([], False))
        with self.assertRaisesRegex(LabError, "required metadata is empty"):
            _require_listy([], True)
        self.assertEqual("count=1", _require_listy(["public"], True))

    def test_driver_inventory_request_failure_is_not_silently_unknown(self):
        api = MockMatrixApiFailure()
        runner = MatrixRunner(api)
        with self.assertRaisesRegex(LabError, "driver inventory unavailable"):
            runner.driver_status("hive")

    def test_installed_driver_is_a_successful_required_step(self):
        api = Mock()
        api.get.return_value = [{"id": "hive", "availability": "INSTALLED"}]
        runner = MatrixRunner(api)
        log = StepLog()

        log.run("driver_check", lambda: runner.driver_status("hive"))

        self.assertTrue(log.steps[0]["ok"])
        self.assertEqual("PASS", log.steps[0]["status"])

    def test_embedded_templates_have_exact_identity_and_no_remote_error_probes(self):
        cases = {case["key"]: case for case in build_cases()}
        self.assertEqual("SQLite", cases["sqlite"]["expected_product"])
        self.assertEqual("H2", cases["h2"]["expected_product"])
        self.assertEqual("DuckDB", cases["duckdb"]["expected_product"])
        self.assertEqual(("version", "databases"), cases["sqlite"]["meta_required"])
        self.assertEqual(("version", "databases"), cases["h2"]["meta_required"])
        self.assertEqual(("version", "databases"), cases["duckdb"]["meta_required"])
        for key in ("sqlite", "h2", "duckdb"):
            with self.subTest(key=key):
                self.assertFalse(cases[key]["can_auth_err"])
                self.assertFalse(cases[key]["can_unreachable"])

    def test_read_only_templates_require_only_metadata_the_product_exposes(self):
        cases = {case["key"]: case for case in build_cases()}

        for key in ("mysql", "mariadb", "clickhouse", "tidb", "oceanbase", "starrocks"):
            with self.subTest(key=key):
                self.assertNotIn("schemas", cases[key]["meta_required"])

    def test_strict_read_only_inventory_selects_read_only_profile(self):
        document = {
            "inventoryMode": "strict",
            "databases": [{
                "key": "cockroach-read-only",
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
                "username": "reader",
                "password": "",
            }],
        }
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "inventory.json"
            path.write_text(json.dumps(document), encoding="utf-8")
            case = load_inventory_cases(path)[0]

        self.assertEqual("READ_ONLY_SMOKE", case["verification_profile"])

    def test_fixed_read_only_case_never_executes_remote_write_sql(self):
        api = ReadOnlyMatrixApi()
        case = self._case("FIXED_READ_ONLY", False, "READ_ONLY_SMOKE")

        result = MatrixRunner(api).run_case(case)

        self.assertEqual("pass", result["status"])
        sql_calls = [body["sql"].strip().upper() for path, body in api.posts if path == "/api/sql/execute"]
        self.assertEqual(["SELECT 42 AS CONNECTION_PROBE"], sql_calls)
        self.assertFalse(any(sql.startswith(("CREATE ", "INSERT ", "UPDATE ", "DELETE ", "DROP ", "ALTER ")) for sql in sql_calls))
        self.assertFalse(any(step["stage"] == "WRITE" and step["status"] != "NA" for step in result["steps"]))

    def test_read_only_empty_table_metadata_is_valid_but_malformed_metadata_fails(self):
        passing = MatrixRunner(ReadOnlyMatrixApi(tables=[])).run_case(
            self._case("FIXED_READ_ONLY", False, "READ_ONLY_SMOKE")
        )
        failing = MatrixRunner(ReadOnlyMatrixApi(tables={"data": []})).run_case(
            self._case("FIXED_READ_ONLY", False, "READ_ONLY_SMOKE")
        )

        self.assertEqual("pass", passing["status"])
        self.assertEqual("fail", failing["status"])
        self.assertTrue(any(step["name"] == "meta_tables" and step["status"] == "FAIL" for step in failing["steps"]))

    def test_test_owned_case_requires_exact_fixture_table_metadata(self):
        visible = MatrixRunner(ReadOnlyMatrixApi(tables=["magic_verify_cockroachdb"]))
        missing = MatrixRunner(ReadOnlyMatrixApi(tables=["some_other_table"]))
        case = self._case("TEST_OWNED", True, "DEEP_API")

        self.assertEqual("pass", visible.run_case(dict(case))["status"])
        result = missing.run_case(dict(case))
        self.assertEqual("fail", result["status"])
        self.assertTrue(any(step["name"] == "meta_tables_post_ddl" and step["status"] == "FAIL" for step in result["steps"]))

    def _case(self, ownership: str, write_fixture: bool, profile: str) -> dict:
        case = dict(build_cases()[7])
        case.update({
            "group": "B",
            "payload": {
                "dbType": "CockroachDB",
                "host": "db.example.test",
                "port": 26257,
                "databaseName": "magic_test",
                "username": "magic_test",
                "password": "",
            },
            "db_type": "CockroachDB",
            "expected_product": "CockroachDB",
            "ownership": ownership,
            "write_fixture": write_fixture,
            "verification_profile": profile,
            "driver_key": None,
            "meta_required": ("version", "databases", "schemas", "tables"),
        })
        return case

    def test_metadata_cache_eviction_uses_api_path_and_propagates_failure(self):
        api = Mock()
        runner = MatrixRunner(api)

        self.assertEqual("metadata cache evicted", runner._evict_cache(17))
        api.request.assert_called_once_with(
            "POST",
            "/api/metadata/cache/evict",
            params={"dataSourceId": 17},
            timeout=30,
        )

        api.request.side_effect = RuntimeError("cache endpoint unavailable")
        with self.assertRaisesRegex(RuntimeError, "cache endpoint unavailable"):
            runner._evict_cache(17)

    def test_metadata_version_uses_separate_runtime_product_identity(self):
        api = Mock()
        api.get.side_effect = [
            "14.5",
            {"productName": "PostgreSQL", "productVersion": "14.5 (Ubuntu)"},
        ]

        detail = MatrixRunner(api)._check_metadata_version(
            {"expected_product": "PostgreSQL"}, 17
        )

        self.assertIn("PostgreSQL", detail)
        self.assertIn("version=14.5", detail)
        self.assertEqual(
            [
                unittest.mock.call("/api/metadata/version", {"dataSourceId": 17}),
                unittest.mock.call("/api/metadata/product", {"dataSourceId": 17}),
            ],
            api.get.call_args_list,
        )

    def test_metadata_product_mismatch_is_not_exact_product_pass(self):
        api = Mock()
        api.get.side_effect = [
            "14.5",
            {"productName": "PostgreSQL", "productVersion": "14.5"},
        ]

        with self.assertRaisesRegex(LabError, "runtime product does not identify expected product 'openGauss'"):
            MatrixRunner(api)._check_metadata_version(
                {"expected_product": "openGauss"}, 17
            )

    def test_protocol_compatible_product_uses_product_specific_identity_probe(self):
        api = Mock()
        api.get.side_effect = [
            "13.0.0",
            {"productName": "PostgreSQL", "productVersion": "13.0.0"},
        ]
        api.post.return_value = {
            "success": True,
            "data": [{"product_identity": "CockroachDB CCL v25.4.8"}],
        }

        detail = MatrixRunner(api)._check_metadata_version(
            {
                "expected_product": "CockroachDB",
                "identity_probe": (
                    "SELECT version() AS product_identity",
                    "CockroachDB",
                ),
                "db": "magic_test",
                "schema": "public",
            },
            17,
        )

        self.assertIn("CockroachDB CCL v25.4.8", detail)
        api.post.assert_called_once()

    def test_inventory_is_the_executable_set_and_group_a_creates_a_temporary_datasource(self):
        document = {
            "inventoryMode": "strict",
            "databases": [{
                "key": "cockroach-test-owned",
                "dbType": "CockroachDB",
                "runtimeKind": "JDBC",
                "expectedProduct": "CockroachDB",
                "ownership": "TEST_OWNED",
                "writeFixture": True,
                "credentialSource": "MYSQL_TEST_PASSWORD",
                "host": "db.example.test",
                "port": 26257,
                "databaseName": "magic_test",
                "username": "magic_test",
                "password": "secret",
            }],
        }
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "inventory.json"
            path.write_text(json.dumps(document), encoding="utf-8")
            cases = load_inventory_cases(path)

        self.assertEqual(["cockroachdb"], [case["key"] for case in cases])
        self.assertIsNotNone(cases[0]["payload"])
        self.assertEqual("db.example.test", cases[0]["payload"]["host"])
        self.assertEqual("cockroach-test-owned", cases[0]["inventory_key"])

    def test_selection_rejects_unknown_and_empty_before_api_construction(self):
        cases = build_cases()
        with self.assertRaisesRegex(LabError, "unknown case keys"):
            select_matrix_cases(cases, "not-a-real-case")
        with self.assertRaisesRegex(LabError, "empty list"):
            select_matrix_cases(cases, ", ,")

    def test_strict_inventory_replaces_template_runtime_values(self):
        document = {
            "inventoryMode": "strict",
            "databases": [{
                "key": "postgres-inventory-value",
                "dbType": "PostgreSQL",
                "runtimeKind": "JDBC",
                "expectedProduct": "PostgreSQL",
                "ownership": "FIXED_READ_ONLY",
                "serviceSource": "permanent",
                "writeFixture": False,
                "credentialSource": "none",
                "driverKey": "inventory-postgresql-driver",
                "host": "inventory-db.example.test",
                "port": 15432,
                "databaseName": "inventory_database",
                "schemaName": "inventory_schema",
                "username": "inventory_user",
                "password": "",
                "properties": "{\"ssl\":\"false\"}",
            }],
        }
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "inventory.json"
            path.write_text(json.dumps(document), encoding="utf-8")
            case = load_inventory_cases(path)[0]

        self.assertEqual("postgresql", case["key"])
        self.assertEqual("PostgreSQL", case["db_type"])
        self.assertEqual("inventory-postgresql-driver", case["driver_key"])
        self.assertEqual("PostgreSQL", case["expected_product"])
        self.assertEqual("inventory_database", case["db"])
        self.assertEqual("inventory_schema", case["schema"])
        self.assertEqual("inventory-db.example.test", case["payload"]["host"])
        self.assertEqual(15432, case["payload"]["port"])
        self.assertEqual("inventory_database", case["payload"]["databaseName"])
        self.assertEqual("inventory_user", case["payload"]["username"])
        self.assertEqual('{"ssl":"false"}', case["payload"]["properties"])
        self.assertEqual("SELECT 42 AS connection_probe", case["probe_sql"])
        for field in (
            "key", "runtimeKind", "expectedProduct", "ownership",
            "serviceSource", "writeFixture", "credentialSource",
        ):
            self.assertNotIn(field, case["payload"])

    def test_jdbc_cli_requires_strict_config_before_api_construction(self):
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / "result.json"
            with unittest.mock.patch("builtins.print"):
                code = matrix_cli_main(
                    ["--output", str(output)],
                    api_factory=lambda _url: self.fail("API must not be constructed"),
                )
            report = json.loads(output.read_text(encoding="utf-8"))

        self.assertEqual(2, code)
        self.assertEqual("fail", report["results"][0]["status"])
        self.assertIn("requires --config", report["results"][0]["steps"][0]["detail"])

    def test_jdbc_cli_rejects_non_strict_config_before_api_construction(self):
        document = {"databases": [{"dbType": "CockroachDB", "host": "db.example.test", "port": 26257}]}
        with tempfile.TemporaryDirectory() as directory:
            config = Path(directory) / "inventory.json"
            config.write_text(json.dumps(document), encoding="utf-8")
            output = Path(directory) / "result.json"
            with unittest.mock.patch("builtins.print"):
                code = matrix_cli_main(
                    ["--config", str(config), "--output", str(output)],
                    api_factory=lambda _url: self.fail("API must not be constructed"),
                )
            report = json.loads(output.read_text(encoding="utf-8"))

        self.assertEqual(2, code)
        self.assertIn("inventoryMode=strict", report["results"][0]["steps"][0]["detail"])

    def test_summary_writer_redacts_nested_connection_secrets(self):
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / "summary.json"
            _write_summary(output, {"results": [{"payload": {"password": "secret-value"}}]})
            text = output.read_text(encoding="utf-8")

        self.assertNotIn("secret-value", text)
        self.assertIn("***REDACTED***", text)

    def test_datasource_cleanup_requires_a_list_response(self):
        for response in (None, {"data": []}):
            with self.subTest(response=response):
                api = Mock()
                api.delete.return_value = True
                api.get.return_value = response
                runner = MatrixRunner(api)
                case = build_cases()[0]
                log = StepLog()
                runner._with_cleanup(
                    log, case, case_dialect(case), 17, True, False, lambda: {"status": "pass"}
                )
                failures = [step for step in log.steps if step["status"] == "FAIL"]
                self.assertEqual(1, len(failures))
                self.assertIn("datasource list is not a list", failures[0]["detail"])
                self.assertTrue(any(step["name"] == "cleanup_drop_table" and step["status"] == "NA" for step in log.steps))


    def test_four_release_gate_databases_execute_result_query_page_and_count_contract(self):
        cases = {case["key"]: case for case in build_cases()}
        for key in ("mysql", "postgresql", "sqlserver", "oracle"):
            with self.subTest(key=key):
                api = StrictResultQueryApi()
                case = cases[key]
                detail = MatrixRunner(api)._check_result_query_contract(
                    case, 17, case_dialect(case), case["table"]
                )
                self.assertIn("page/count", detail)
                paths = [path for path, _body in api.posts]
                self.assertEqual(7, paths.count("/api/sql/result-query/page"))
                self.assertEqual(7, paths.count("/api/sql/result-query/count"))
                self.assertTrue(all("columns" in body for _path, body in api.posts))
                self.assertTrue(all("ORDER BY" not in body["baseSql"].upper() for _path, body in api.posts))

    def test_four_release_gate_pagination_cannot_fallback_when_result_query_fails(self):
        case = {item["key"]: item for item in build_cases()}["sqlserver"]
        api = StrictResultQueryApi(page_supported=False)
        runner = MatrixRunner(api)

        with self.assertRaisesRegex(LabError, "result query unavailable"):
            runner._check_pagination(case, 17, case_dialect(case), case["table"])

        execute_calls = [body for path, body in api.posts if path == "/api/sql/execute"]
        self.assertEqual(1, len(execute_calls), "only the initial COUNT may use generic execute")

    def test_non_release_database_pagination_keeps_legacy_fallback(self):
        case = {item["key"]: item for item in build_cases()}["clickhouse"]
        api = StrictResultQueryApi(page_supported=False)
        detail = MatrixRunner(api)._check_pagination(case, 17, case_dialect(case), case["table"])

        self.assertIn("dialect LIMIT/OFFSET", detail)


class StrictResultQueryApi:
    def __init__(self, *, page_supported=True):
        self.page_supported = page_supported
        self.posts = []
        self.rows = [
            {"id": 1, "name": "中文测试✓", "note": "第一条", "created": "2026-08-24", "amount": 3.14},
            {"id": 2, "name": "special!50%_value", "note": None, "created": "2026-08-24", "amount": 0.01},
            {"id": 3, "name": "third", "note": "待删除", "created": "2026-08-24", "amount": 100.0},
        ]

    def _filtered(self, body):
        filters = body.get("filters") or []
        if not filters:
            return list(self.rows)
        operator = filters[0].get("operator")
        value = filters[0].get("value")
        if len(filters) == 2 and filters[1].get("conjunction") == "OR":
            return self.rows[:2]
        if operator == "CONTAINS" and value == "!50%_":
            return [self.rows[1]]
        if operator == "STARTS_WITH":
            return [self.rows[1]]
        if operator == "ENDS_WITH":
            return [self.rows[1]]
        if operator == "CONTAINS" and value == "\\":
            return []
        if operator == "IS_NULL":
            return [self.rows[1]]
        if operator == "IN":
            return self.rows[:2]
        raise AssertionError(f"unexpected filters: {filters!r}")

    def post(self, path, body=None, timeout=None):
        payload = dict(body or {})
        self.posts.append((path, payload))
        if path == "/api/sql/execute":
            sql = str(payload.get("sql") or "").upper()
            if sql.startswith("SELECT COUNT"):
                return {"success": True, "data": [{"c": len(self.rows)}]}
            if "LIMIT 1 OFFSET 1" in sql:
                return {"success": True, "data": [self.rows[1]]}
            if "LIMIT 1 OFFSET 0" in sql:
                return {"success": True, "data": [self.rows[0]]}
            return {"success": True, "data": list(self.rows)}
        if path == "/api/sql/result-query/page":
            if not self.page_supported:
                return {"supported": False, "reason": "result query unavailable"}
            rows = self._filtered(payload)
            sorts = payload.get("sorts") or []
            if sorts:
                reverse = sorts[0].get("direction") == "DESC"
                rows = sorted(rows, key=lambda row: row["id"], reverse=reverse)
            offset = int(payload.get("offset") or 0)
            limit = int(payload.get("limit") or 100)
            return {
                "supported": True,
                "previewSql": "SELECT * FROM magic_result WHERE name LIKE ? ESCAPE '!'",
                "result": {"success": True, "data": rows[offset:offset + limit]},
            }
        if path == "/api/sql/result-query/count":
            rows = self._filtered(payload)
            return {
                "supported": True,
                "previewSql": "SELECT COUNT(*) FROM magic_result WHERE name LIKE ? ESCAPE '!'",
                "result": {"success": True, "totalRows": len(rows)},
            }
        raise AssertionError(f"unexpected POST {path}")


class MockMatrixApiFailure:
    def get(self, path):
        raise LabError(f"driver inventory unavailable: {path}")


class ReadOnlyMatrixApi:
    def __init__(self, *, tables=None):
        self.tables = [] if tables is None else tables
        self.posts = []
        self.deleted = []
        self.created_id = 17
        self.rows = []

    def get(self, path, params=None):
        if path == "/api/metadata/version":
            return "23.1"
        if path == "/api/metadata/product":
            return {"productName": "CockroachDB", "productVersion": "23.1"}
        if path == "/api/metadata/databases":
            return ["magic_test"]
        if path == "/api/metadata/schemas":
            return ["public"]
        if path == "/api/metadata/tables":
            return self.tables
        if path == "/api/metadata/table-detail":
            return {
                "columns": [
                    {"columnName": "id"},
                    {"columnName": "name"},
                    {"columnName": "note"},
                    {"columnName": "created"},
                    {"columnName": "amount"},
                ],
                "indices": [{"indexName": "idx_magic_verify_cockroachdb_name"}],
            }
        if path == "/api/datasource/list":
            return [] if self.deleted else [{"id": self.created_id}]
        if path == "/api/drivers":
            return []
        raise AssertionError(f"unexpected GET {path}")

    def post(self, path, body=None, timeout=None):
        self.posts.append((path, body or {}))
        if path == "/api/datasource/test":
            payload = body or {}
            if payload.get("host") == "127.0.0.1" and payload.get("port") == 59999:
                raise LabError("POST /api/datasource/test failed: connection refused")
            return True
        if path.endswith("/test"):
            return True
        if path == "/api/datasource":
            return {"id": self.created_id}
        if path == "/api/sql/execute":
            raw_sql = str((body or {}).get("sql") or "").strip()
            sql = raw_sql.upper()
            if sql.startswith("SELECT 42"):
                return {"success": True, "data": [{"connection_probe": 42}]}
            if ";" in raw_sql and "MAGIC_VERIFY_NO_SUCH_TABLE" in sql:
                return {"success": False, "hasErrors": True, "message": "table not found"}
            if sql.startswith("INSERT INTO"):
                row_id = 10 if "(10," in sql else len(self.rows) + 1
                if row_id == 10:
                    self.rows.append({"id": 10, "name": "txn", "note": None, "created": "2026-08-24", "amount": 1.0})
                elif row_id == 1:
                    self.rows.append({"id": 1, "name": "中文测试✓", "note": "第一条", "created": "2026-08-24", "amount": 3.14})
                elif row_id == 2:
                    self.rows.append({"id": 2, "name": "second", "note": None, "created": "2026-08-24", "amount": 0.01})
                else:
                    self.rows.append({"id": 3, "name": "third", "note": "待删除", "created": "2026-08-24", "amount": 100.0})
                return {"success": True, "data": []}
            if sql.startswith("UPDATE"):
                for row in self.rows:
                    if row["id"] == 1:
                        row["note"] = "已更新"
                return {"success": True, "data": []}
            if sql.startswith("DELETE"):
                deleted_id = 10 if "ID = 10" in sql else 3
                self.rows = [row for row in self.rows if row["id"] != deleted_id]
                return {"success": True, "data": []}
            if sql.startswith("SELECT ID, NAME"):
                rows = sorted(self.rows, key=lambda row: row["id"])
                if "LIMIT 1 OFFSET 1" in sql:
                    rows = rows[1:2]
                elif "LIMIT 1 OFFSET 0" in sql:
                    rows = rows[:1]
                return {"success": True, "data": [dict(row) for row in rows]}
            if sql.startswith("SELECT COUNT"):
                return {"success": True, "data": [{"c": len(self.rows)}]}
            if sql.startswith("SELCT"):
                return {"success": False, "message": "syntax error"}
            return {"success": True, "data": []}
        if path == "/api/sql/result-query/page":
            return {"supported": False, "reason": "unit fixture"}
        raise AssertionError(f"unexpected POST {path}")

    def request(self, method, path, **kwargs):
        if method == "POST" and path == "/api/metadata/cache/evict":
            return True
        raise AssertionError(f"unexpected request {method} {path}")

    def delete(self, path):
        self.deleted.append(path)
        return True


@unittest.skipUnless(os.environ.get("MAGIC_DB_MATRIX_RUN") == "1", "set MAGIC_DB_MATRIX_RUN=1 to run the deep verification matrix")
class FullMatrixIntegrationTest(unittest.TestCase):
    def test_deep_matrix(self):
        base_url = os.environ.get("MAGIC_DB_MATRIX_BASE_URL", "http://127.0.0.1:18080")
        selected = os.environ.get("MAGIC_DB_MATRIX_DATABASES")
        config = os.environ.get("MAGIC_DB_MATRIX_CONFIG")
        self.assertTrue(config, "MAGIC_DB_MATRIX_CONFIG is required for live execution")
        cases = load_inventory_cases(config)
        cases = select_matrix_cases(cases, selected)

        runner = MatrixRunner(MagicDbApi(base_url, timeout=150))
        failures = []
        for case in cases:
            result = runner.run_case(case)
            if result["status"] != "pass":
                bad_steps = "; ".join(
                    f"{step['name']}={step.get('detail', '')}" for step in result["steps"] if not step["ok"]
                )
                failures.append(f"{result['key']}({result['status']}): {bad_steps}")
        self.assertEqual([], failures, "\n".join(failures))


if __name__ == "__main__":
    unittest.main()
