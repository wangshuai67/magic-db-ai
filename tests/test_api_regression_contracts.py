"""可离线运行的 API 回归断言自测。"""
import importlib
import os
import tempfile
import unittest
from unittest.mock import call, patch


migration_execute = importlib.import_module("tests.13_xinchuang.test_migration_execute")
migration_validate = importlib.import_module("tests.13_xinchuang.test_migration_validate")
sql_history = importlib.import_module("tests.02_workspace.test_sql_history")
schema_history = importlib.import_module("tests.07_sql_history.test_schema_change_history")
ai_streaming = importlib.import_module("tests.04_ai.test_ai_streaming")
design_stream = importlib.import_module("tests.04_ai.test_design_table_stream")
data_transfer = importlib.import_module("tests.05_data_tools.test_data_transfer")
data_transfer_real = importlib.import_module("tests.05_data_tools.test_data_transfer_real")
data_tools_execute = importlib.import_module("tests.05_data_tools.test_data_tools_execute")
backup = importlib.import_module("tests.07_backup.test_backup")


class FakeResponse:
    def __init__(self, lines=(), content_type="text/event-stream", text="", error=None):
        self._lines = list(lines)
        self.headers = {"Content-Type": content_type}
        self.text = text
        self._error = error

    def raise_for_status(self):
        if self._error:
            raise self._error

    def iter_lines(self, decode_unicode=False):
        return iter(self._lines)


class MigrationContractTest(unittest.TestCase):
    def _assert_test_all_payloads(self, module, path):
        responses = [
            {"code": 400, "message": "targetConnectionId 不能为空", "data": None},
            {"code": 400, "message": "tables 不能为空", "data": None},
            {"code": 400, "message": "源数据源不存在: 99999", "data": None},
            {"code": 400, "message": "tables 不能为空", "data": None},
        ]
        with patch.object(module, "api_post", side_effect=responses) as api_post, \
                patch.object(module, "ok") as ok, patch.object(module, "fail") as fail:
            module.test_all()

        self.assertEqual(4, api_post.call_count)
        self.assertEqual(4, ok.call_count)
        fail.assert_not_called()
        self.assertEqual(path, api_post.call_args_list[0].args[0])
        self.assertEqual({"sourceConnectionId": 100, "tables": ["users"]}, api_post.call_args_list[0].args[1])
        self.assertEqual({"sourceConnectionId": 100, "targetConnectionId": 200}, api_post.call_args_list[1].args[1])
        self.assertEqual([], api_post.call_args_list[3].args[1]["tables"])
        for api_call in api_post.call_args_list:
            self.assertEqual(400, api_call.kwargs["expect_code"])

    def test_execute_sends_exact_error_payloads(self):
        self._assert_test_all_payloads(migration_execute, "/api/migration/execute")

    def test_validate_sends_exact_error_payloads(self):
        self._assert_test_all_payloads(migration_validate, "/api/migration/validate")

    def test_error_contract_rejects_success_data(self):
        with self.assertRaisesRegex(AssertionError, "data 应为空"):
            migration_execute._assert_bad_request(
                {"code": 400, "message": "tables 不能为空", "data": {}},
                "tables 不能为空",
            )


class HistoryContractTest(unittest.TestCase):
    @staticmethod
    def _history_record(**overrides):
        record = {
            "id": 1,
            "dataSourceId": 2,
            "sqlContent": "SELECT 1",
            "executionTime": 3,
            "rowCount": 1,
            "status": 1,
            "createTime": "2026-08-01T12:00:00",
        }
        record.update(overrides)
        return record

    def test_sql_history_page_checks_pagination_and_fields(self):
        records = sql_history._assert_history_page({
            "code": 200,
            "data": {"records": [self._history_record()], "total": 1, "page": 1, "pageSize": 5},
        })
        self.assertEqual(1, len(records))
        with self.assertRaisesRegex(AssertionError, "pageSize"):
            sql_history._assert_history_page({
                "code": 200,
                "data": {"records": [], "total": 0, "page": 1, "pageSize": 20},
            })

    def test_schema_history_checks_datasource_filter(self):
        record = self._history_record(
            ddlType="CREATE", objectType="TABLE", objectName="users",
            riskLevel="LOW", parsed=True,
        )
        result = schema_history._assert_page({
            "code": 200,
            "data": {"records": [record], "total": 1, "page": 1, "pageSize": 20},
        }, expected_data_source_id=2)
        self.assertEqual(1, result["total"])
        record["dataSourceId"] = 3
        with self.assertRaisesRegex(AssertionError, "dataSourceId"):
            schema_history._assert_page({
                "code": 200,
                "data": {"records": [record], "total": 1, "page": 1, "pageSize": 20},
            }, expected_data_source_id=2)


class SseContractTest(unittest.TestCase):
    def test_collect_sse_events_ignores_comments_and_done_only_is_not_payload(self):
        response = FakeResponse([": keepalive", "event: token", "data: hello", "", "data: [DONE]"])
        self.assertEqual([("token", "hello"), ("message", "[DONE]")], ai_streaming._collect_sse_events(response))

    def test_stream_protocol_error_fails_instead_of_skipping(self):
        response = FakeResponse(["event: error", "data: provider returned 500", ""])
        with patch.object(ai_streaming.requests, "post", return_value=response), \
                patch.object(ai_streaming, "fail") as fail, \
                patch.object(ai_streaming, "skip") as skip, \
                patch.object(ai_streaming, "ok") as ok:
            ai_streaming._check_stream("stream", "/stream", {"sql": "SELECT 1"}, "mod")
        fail.assert_called_once()
        skip.assert_not_called()
        ok.assert_not_called()

    def test_stream_connection_timeout_is_explicit_skip(self):
        with patch.object(ai_streaming.requests, "post", side_effect=ai_streaming.requests.exceptions.Timeout("slow")), \
                patch.object(ai_streaming, "fail") as fail, patch.object(ai_streaming, "skip") as skip:
            ai_streaming._check_stream("stream", "/stream", {}, "mod")
        skip.assert_called_once()
        fail.assert_not_called()

    def test_generate_stream_requires_complete_business_payload(self):
        response = FakeResponse([
            "event: token", 'data: "SELECT 1"', "",
            "event: complete", 'data: {"sql":"SELECT 1","rawResponse":"SELECT 1"}', "",
        ])
        request_payload = {"description": "query"}
        with patch.object(ai_streaming.requests, "post", return_value=response) as post, \
                patch.object(ai_streaming, "fail") as fail, \
                patch.object(ai_streaming, "skip") as skip, patch.object(ai_streaming, "ok") as ok:
            ai_streaming._check_stream(
                "generate", "/api/ai/generate-sql/stream", request_payload, "mod",
            )
        post.assert_called_once_with(
            f"{ai_streaming.cfg.BASE_URL}/api/ai/generate-sql/stream",
            json=request_payload, stream=True, timeout=30,
        )
        ok.assert_called_once()
        fail.assert_not_called()
        skip.assert_not_called()

    def test_explain_stream_requires_done_terminal_event(self):
        response = FakeResponse([
            "event: token", 'data: "explanation"', "", "event: done", "data:", "",
        ])
        with patch.object(ai_streaming.requests, "post", return_value=response), \
                patch.object(ai_streaming, "fail") as fail, \
                patch.object(ai_streaming, "skip") as skip, patch.object(ai_streaming, "ok") as ok:
            ai_streaming._check_stream("explain", "/api/ai/explain-sql/stream", {"sql": "SELECT 1"}, "mod")
        ok.assert_called_once()
        fail.assert_not_called()
        skip.assert_not_called()

    def test_design_sse_parser_preserves_complete_json_line(self):
        response = FakeResponse([
            "event: token", "data: CREATE ", "", "event: complete",
            'data: {"ddl":"CREATE TABLE t(id INT)","tables":[]}', "",
        ])
        events = design_stream._collect_sse_events(response)
        self.assertEqual("token", events[0][0])
        self.assertEqual("complete", events[1][0])
        self.assertIn("CREATE TABLE", events[1][1])


class DataTransferContractTest(unittest.TestCase):
    def test_preview_checks_table_mapping_shape(self):
        preview = data_transfer._assert_preview({
            "code": 200,
            "data": {"tables": [{
                "sourceTableName": "products",
                "targetTableName": "products_copy",
                "existsInTarget": False,
                "columnMappings": [{
                    "sourceColumn": "id", "targetColumn": "id",
                    "sourceType": "BIGINT", "targetType": "BIGINT", "warning": None,
                }],
                "warnings": [],
            }]},
        }, "products", "products_copy")
        self.assertFalse(preview["existsInTarget"])

    def test_wait_for_transfer_checks_task_identity_and_terminal_summary(self):
        running = {"code": 200, "data": {
            "taskId": "abc123", "status": "RUNNING", "totalTables": 1, "completedTables": 0,
        }}
        complete = {"code": 200, "data": {
            "taskId": "abc123", "status": "COMPLETED", "totalTables": 1, "completedTables": 1,
            "successTables": 1, "failedTables": 0,
        }}
        with patch.object(data_transfer_real, "api_get", side_effect=[running, complete]) as api_get, \
                patch.object(data_transfer_real.time, "sleep"):
            terminal, statuses = data_transfer_real._wait_for_transfer("abc123", timeout=1)
        self.assertEqual("COMPLETED", terminal["status"])
        self.assertEqual(["RUNNING", "COMPLETED"], statuses)
        self.assertEqual([
            call("/api/data-transfer/progress/abc123"),
            call("/api/data-transfer/progress/abc123"),
        ], api_get.call_args_list)

    def test_table_side_effect_check_uses_direct_sql_result(self):
        exists = {"code": 200, "data": {"success": True, "status": "success", "data": [{"table": "copy"}]}}
        missing = {"code": 200, "data": {"success": True, "status": "success", "data": []}}
        with patch.object(data_transfer_real, "api_post", side_effect=[exists, missing]) as api_post:
            self.assertTrue(data_transfer_real._table_exists_via_sql(31, "demo", "copy"))
            self.assertFalse(data_transfer_real._table_exists_via_sql(31, "demo", "copy"))
        self.assertEqual("/api/sql/execute", api_post.call_args_list[0].args[0])
        self.assertEqual({
            "dataSourceId": 31,
            "databaseName": "demo",
            "sql": "SHOW TABLES LIKE 'copy'",
        }, api_post.call_args_list[0].args[1])

    def test_execute_suite_uses_unique_owned_fixture_names(self):
        names = {
            data_tools_execute.CMP_TABLE,
            data_tools_execute.COPY_TABLE,
            data_tools_execute.SYNC_TABLE,
        }
        self.assertEqual(3, len(names))
        self.assertTrue(all(name.startswith("_") and len(name) > len("_cmp_t") for name in names))
        self.assertNotIn("_cmp_t", names)
        self.assertNotIn("_cmp_t_copy", names)
        self.assertNotIn("_sync_t", names)

    def test_execute_suite_rejects_malformed_sql_result(self):
        with patch.object(data_tools_execute, "api_post", return_value={"code": 200, "data": {}}):
            with self.assertRaisesRegex(AssertionError, "内层 success"):
                data_tools_execute._sql(31, "demo", "CREATE TABLE t(id INT)")

    def test_execute_suite_cleanup_attempts_each_owned_table(self):
        entries = [(31, "source", "a"), (32, "target", "b")]
        with patch.object(data_tools_execute, "_sql", side_effect=[RuntimeError("first"), {}]) as sql:
            errors = data_tools_execute._drop_tables(entries)
        self.assertEqual(2, sql.call_count)
        self.assertEqual(1, len(errors))
        self.assertIn("31/source/a", errors[0])

    def test_execute_suite_deduplicates_registered_cleanup_targets(self):
        entries = [(31, "source", "a"), (31, "source", "a")]
        data_tools_execute._owned_tables[:] = entries
        try:
            with patch.object(data_tools_execute, "_sql", return_value={}) as sql:
                data_tools_execute._teardown_env()
            self.assertEqual(1, sql.call_count)
        finally:
            data_tools_execute._owned_tables.clear()


class BackupContractTest(unittest.TestCase):
    def test_backup_record_checks_file_side_effect_and_exact_metadata(self):
        with tempfile.NamedTemporaryFile(delete=False) as handle:
            handle.write(b"\x1f\x8bpayload")
            path = handle.name
        try:
            record = {
                "id": 7,
                "dataSourceId": backup.cfg.MYSQL_DS_ID,
                "databaseName": "demo",
                "status": "completed",
                "compressed": 1,
                "filePath": path,
                "fileSize": os.path.getsize(path),
            }
            self.assertEqual(path, backup._assert_backup_record(record, database_name="demo", compressed=True))
            record["fileSize"] += 1
            with self.assertRaisesRegex(AssertionError, "文件大小不一致"):
                backup._assert_backup_record(record, database_name="demo", compressed=True)
        finally:
            os.unlink(path)


if __name__ == "__main__":
    unittest.main()
