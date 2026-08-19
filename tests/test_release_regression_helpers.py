"""本次完整发布回归中修复的测试基础设施契约。"""
import importlib
import json
import os
import unittest
from unittest.mock import call, patch

from tests import utils as test_utils

os.environ.setdefault("MAGIC_TEST_ENV", "local")

history = importlib.import_module("tests.02_workspace.test_sql_history")
multi_db = importlib.import_module("tests.12_multi_db.test_multi_db")
trigger_drop = importlib.import_module("tests.19_trigger_drop.test_trigger_drop")
design_table_stream = importlib.import_module("tests.04_ai.test_design_table_stream")


class ReleaseRegressionHelpersTest(unittest.TestCase):
    def test_ai_post_retries_only_transient_empty_model_response(self):
        transient = RuntimeError("code=500, msg=模型未返回有效内容")
        with patch.object(test_utils, "api_post", side_effect=[transient, {"data": "ok"}]) as post, \
                patch.object(test_utils.time, "sleep") as sleep:
            result = test_utils.api_post_ai("/api/ai/explain-sql", {"sql": "SELECT 1"})

        self.assertEqual({"data": "ok"}, result)
        self.assertEqual(2, post.call_count)
        sleep.assert_called_once_with(2.0)

    def test_ai_post_uses_exponential_backoff(self):
        transient = RuntimeError("code=500, msg=模型未返回有效内容")
        with patch.object(
                test_utils, "api_post",
                side_effect=[transient, transient, transient, {"data": "ok"}],
        ), patch.object(test_utils.time, "sleep") as sleep:
            result = test_utils.api_post_ai("/api/ai/inline-complete", {"sql": "SELECT"})

        self.assertEqual({"data": "ok"}, result)
        self.assertEqual([call(2.0), call(4.0), call(8.0)], sleep.call_args_list)

    def test_ai_post_does_not_retry_other_errors(self):
        with patch.object(test_utils, "api_post", side_effect=RuntimeError("API Key 未配置")) as post, \
                patch.object(test_utils.time, "sleep") as sleep:
            with self.assertRaisesRegex(RuntimeError, "API Key"):
                test_utils.api_post_ai("/api/ai/explain-sql", {"sql": "SELECT 1"})

        self.assertEqual(1, post.call_count)
        sleep.assert_not_called()

    def test_ai_post_caps_backoff_and_exhausts_six_attempts(self):
        transient = RuntimeError("code=500, msg=模型未返回有效内容")
        with patch.object(test_utils, "api_post", side_effect=[transient] * 6) as post, \
                patch.object(test_utils.time, "sleep") as sleep:
            with self.assertRaisesRegex(RuntimeError, "模型未返回有效内容"):
                test_utils.api_post_ai("/api/ai/inline-complete", {"sql": "SELECT"})

        self.assertEqual(6, post.call_count)
        self.assertEqual(
            [call(2.0), call(4.0), call(8.0), call(8.0), call(8.0)],
            sleep.call_args_list,
        )

    def test_design_table_stream_retries_incomplete_model_payload(self):
        class FakeSseResponse:
            headers = {"Content-Type": "text/event-stream;charset=UTF-8"}
            text = ""

            def __init__(self, payload):
                self.payload = payload

            def raise_for_status(self):
                return None

            def iter_lines(self, decode_unicode=True):
                del decode_unicode
                return iter([
                    "event: token",
                    "data: chunk",
                    "",
                    "event: complete",
                    f"data: {json.dumps(self.payload, ensure_ascii=False)}",
                    "",
                ])

        incomplete = {
            "ddl": "SELECT 1",
            "explanation": "模型偶发未遵循 DDL 指令",
            "tables": [{"columns": [{"name": "id"}]}],
        }
        valid = {
            "ddl": "CREATE TABLE users (id BIGINT PRIMARY KEY)",
            "explanation": "用户表",
            "tables": [{"columns": [{"name": "id"}]}],
        }
        with patch.object(
                design_table_stream.requests,
                "post",
                side_effect=[FakeSseResponse(incomplete), FakeSseResponse(valid)],
        ) as post, patch.object(design_table_stream.time, "sleep") as sleep:
            _, result = design_table_stream._fetch_design_table_stream(attempts=2)

        self.assertEqual(2, post.call_count)
        sleep.assert_called_once_with(2.0)
        self.assertIn("CREATE TABLE", result["payload"]["ddl"])

    def test_history_parser_accepts_five_digit_fraction(self):
        parsed = history._parse_api_datetime("2026-08-10T21:39:28.87055")
        self.assertEqual(870550, parsed.microsecond)
        self.assertEqual("2026-08-10T21:39:28.870550", parsed.isoformat())

    def test_oracle_work_database_uses_connection_username(self):
        config = {
            "databases": [{"name": "local-oracle", "username": "magic"}],
        }
        with patch.object(multi_db, "_HOME_CONFIG", config):
            selected = multi_db._select_work_database(
                "ORACLE", "local-oracle", ["BAASSYS", "MAGIC"])
        self.assertEqual("MAGIC", selected)

    def test_non_oracle_work_database_keeps_first_metadata_database(self):
        self.assertEqual(
            "magic_test",
            multi_db._select_work_database("MYSQL", "local-mysql", ["magic_test", "mysql"]),
        )

    def test_ddl_score_does_not_fail_when_create_database_is_unsupported(self):
        query_results = [
            [{"id": 1}, {"id": 2}, {"id": 3}],
            [{"val": 999}],
            [{"cnt": 2}],
            [{"id": 1}, {"id": 2}],
        ]
        with patch.object(multi_db, "IMPORTED_IDS", [1]), \
                patch.object(multi_db, "_get_db_info", return_value=(
                    "POSTGRESQL", "local-postgresql", ["magic_test"])), \
                patch.object(multi_db, "api_post", side_effect=RuntimeError("不支持的数据库类型")), \
                patch.object(multi_db, "api_put"), \
                patch.object(multi_db, "_get_dialect_sql", side_effect=lambda _db, key, **_kw: key), \
                patch.object(multi_db, "_exec_sql_ddl", return_value=True), \
                patch.object(multi_db, "_exec_sql_query", side_effect=query_results), \
                patch.object(multi_db, "ok") as ok, \
                patch.object(multi_db, "fail") as fail:
            multi_db.test_09_ddl_operations()

        fail.assert_not_called()
        ok.assert_called_once_with("DDL操作(CRUD+VIEW)", "全通过=1/1 种数据库")

    def test_trigger_suite_disables_and_restores_existing_guard(self):
        guard_reads = [
            {"data": {"guardEnabled": True}},
            {"data": {"guardEnabled": False}},
            {"data": {"guardEnabled": True}},
        ]
        with patch.object(trigger_drop, "get_module_name", return_value="trigger"), \
                patch.object(trigger_drop, "api_get", side_effect=guard_reads), \
                patch.object(trigger_drop, "api_put") as api_put, \
                patch.object(trigger_drop, "_run_pg") as run_pg, \
                patch.object(trigger_drop, "_run_mysql") as run_mysql, \
                patch.object(trigger_drop, "_run_sqlserver") as run_sqlserver:
            trigger_drop.test_all()

        self.assertEqual([
            call("/api/settings/sql-safety", {"guardEnabled": False}),
            call("/api/settings/sql-safety", {"guardEnabled": True}),
        ], api_put.call_args_list)
        run_pg.assert_called_once_with("trigger")
        run_mysql.assert_called_once_with("trigger")
        run_sqlserver.assert_called_once_with("trigger")


if __name__ == "__main__":
    unittest.main()
