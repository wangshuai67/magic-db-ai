import io
import json
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest.mock import patch

import tests.run_all as runner
import tests.utils as u


class TestFrameworkStatusTest(unittest.TestCase):
    def setUp(self):
        u.reset_counters()

    def test_request_and_response_logs_redact_authentication_fields(self):
        messages = []
        request_secrets = (
            "request-password",
            "request-api-key",
            "request-token",
            "request-uri-password",
        )
        response_secrets = (
            "response-password",
            "response-authorization",
            "response-uri-password",
            "response-property-password",
        )
        body = {
            "host": "db.example.test",
            "dbType": "MYSQL",
            "sql": "SELECT 1",
            "password": request_secrets[0],
            "apiKey": request_secrets[1],
            "connectionString": (
                f"jdbc:mysql://tester:{request_secrets[3]}@db.example.test:3306/sample"
            ),
        }
        params = {"access_token": request_secrets[2], "database": "sample"}
        response = type("Response", (), {
            "status_code": 200,
            "text": json.dumps({
                "host": "db.example.test",
                "sql": "SELECT 1",
                "password": response_secrets[0],
                "Authorization": f"Bearer {response_secrets[1]}",
                "connectionString": (
                    f"jdbc:postgresql://tester:{response_secrets[2]}@db.example.test/sample;"
                    f"password={response_secrets[3]}"
                ),
            }),
        })()

        with patch.object(u._log, "info", side_effect=messages.append):
            u._log_req("POST", "http://api.example.test/query", params=params, body=body)
            u._log_res("POST", "http://api.example.test/query", response)

        log_text = "\n".join(messages)
        for secret in request_secrets + response_secrets:
            self.assertNotIn(secret, log_text)
        self.assertIn("db.example.test", log_text)
        self.assertIn("MYSQL", log_text)
        self.assertIn("SELECT 1", log_text)
        self.assertIn("***", log_text)

    def test_registered_modules_are_unique_importable_and_have_test_all(self):
        module_names = [module_name for _, module_name in runner.MODULES]
        self.assertEqual(len(module_names), len(set(module_names)), "MODULES 不应重复注册模块")

        def reject_real_api(*args, **kwargs):
            raise AssertionError("模块 import 期间不允许发起真实 API 请求")

        with patch("requests.sessions.Session.request", side_effect=reject_real_api):
            for _, module_name in runner.MODULES:
                with self.subTest(module=module_name):
                    module, test_all = runner.load_test_module(module_name)
                    self.assertEqual(module.__name__, module_name)
                    self.assertTrue(callable(test_all), f"{module_name}.test_all 必须可调用")

    def test_module_load_failure_returns_nonzero(self):
        output = io.StringIO()
        with patch.object(runner, "load_test_module", side_effect=ImportError("broken import")):
            with redirect_stdout(output):
                exit_code = runner.main(
                    argv=[],
                    modules=[("broken", "tests.broken")],
                    critical_modules=set(),
                    discover_datasources=False,
                    write_report=False,
                )
        self.assertEqual(1, exit_code)
        self.assertIn("模块加载失败", output.getvalue())
        self.assertIn("FAILED", output.getvalue())

    def test_any_empty_module_returns_nonzero(self):
        output = io.StringIO()
        with patch.object(runner, "load_test_module", return_value=(object(), lambda: None)):
            with redirect_stdout(output):
                exit_code = runner.main(
                    argv=[],
                    modules=[("empty", "tests.empty")],
                    critical_modules=set(),
                    discover_datasources=False,
                    write_report=False,
                )
        self.assertEqual(1, exit_code)
        self.assertIn("未记录任何用例执行结果", output.getvalue())
        self.assertIn("FAILED", output.getvalue())

    def test_all_skipped_noncritical_run_is_incomplete_nonzero(self):
        output = io.StringIO()
        skipped_test_all = lambda: u.skip("external api", "service unavailable")
        with patch.object(runner, "load_test_module", return_value=(object(), skipped_test_all)):
            with redirect_stdout(output):
                exit_code = runner.main(
                    argv=[],
                    modules=[("external", "tests.external")],
                    critical_modules=set(),
                    discover_datasources=False,
                    write_report=False,
                )
        self.assertEqual(2, exit_code)
        self.assertIn("INCOMPLETE", output.getvalue())
        self.assertNotIn("  PASSED —", output.getvalue())

    def test_zero_selected_modules_is_incomplete_nonzero(self):
        output = io.StringIO()
        with redirect_stdout(output):
            exit_code = runner.main(
                argv=[],
                modules=[],
                critical_modules=set(),
                discover_datasources=False,
                write_report=False,
            )
        self.assertEqual(2, exit_code)
        self.assertIn("INCOMPLETE", output.getvalue())
        self.assertIn("Total: 0", output.getvalue())
        self.assertNotIn("  PASSED —", output.getvalue())

    def test_critical_all_skipped_module_returns_nonzero(self):
        output = io.StringIO()
        skipped_test_all = lambda: u.skip("critical api", "test environment unavailable")
        with patch.object(runner, "load_test_module", return_value=(object(), skipped_test_all)):
            with redirect_stdout(output):
                exit_code = runner.main(
                    argv=[],
                    modules=[("critical", "tests.critical")],
                    critical_modules={"tests.critical"},
                    discover_datasources=False,
                    write_report=False,
                )
        self.assertEqual(1, exit_code)
        self.assertIn("全部用例跳过", output.getvalue())
        self.assertIn("FAILED", output.getvalue())
        self.assertNotIn("  PASSED —", output.getvalue())

    def test_skip_only_module_is_not_green_ok(self):
        output = io.StringIO()
        with redirect_stdout(output):
            u.run_module("skip-only", lambda: u.skip("external database", "unavailable"))
        self.assertIn("Status: SKIPPED", output.getvalue())
        self.assertNotIn("Status: OK", output.getvalue())

    def test_partial_module_is_explicit(self):
        output = io.StringIO()
        def execute():
            u.ok("local assertion")
            u.skip("external assertion", "unavailable")
        with redirect_stdout(output):
            u.run_module("partial", execute)
        self.assertIn("Status: PARTIAL (1 SKIP)", output.getvalue())

    def test_empty_module_is_not_run(self):
        self.assertEqual(("NOT RUN", "93"), u.module_status(0, 0, 0))

    def test_report_does_not_claim_all_passed_when_skipped(self):
        old_dir = u.BUGS_DIR
        try:
            with tempfile.TemporaryDirectory() as tmp:
                u.BUGS_DIR = tmp
                u.passed, u.failed, u.skipped = 1, 0, 2
                u.fail_records = []
                report = Path(u.generate_report([("external-db", 0, 0, 2)]))
                content = report.read_text(encoding="utf-8")
                self.assertIn("SKIPPED", content)
                self.assertIn("不能得出全量通过结论", content)
                self.assertIn("整体状态为 INCOMPLETE", content)
                self.assertNotIn("????", content)
                self.assertNotIn("所有已收集测试均通过", content)
        finally:
            u.BUGS_DIR = old_dir

    def test_previous_failure_without_case_level_pass_evidence_is_unverified(self):
        old_dir = u.BUGS_DIR
        try:
            with tempfile.TemporaryDirectory() as tmp:
                u.BUGS_DIR = tmp
                previous = Path(tmp) / "bug_report_2026-07-17_000000.md"
                previous.write_text(
                    "# previous\n\n## NEW — 新增失败\n\n"
                    "| # | 模块 | 测试项 | 错误信息 |\n"
                    "|---|------|--------|---------|\n"
                    "| 1 | datasource | create-and-read-back | missing row |\n",
                    encoding="utf-8",
                )
                u.passed, u.failed, u.skipped = 3, 0, 0
                u.fail_records = []
                u.skip_records = []
                u.env_skip_records = []
                report = Path(u.generate_report([("datasource", 3, 0, 0)]))
                report_content = report.read_text(encoding="utf-8")
                self.assertIn("## UNVERIFIED", report_content)
                self.assertIn("没有保存该用例级别的通过证据", report_content)
                self.assertNotIn("## FIXED", report_content)
        finally:
            u.BUGS_DIR = old_dir


if __name__ == "__main__":
    unittest.main()
