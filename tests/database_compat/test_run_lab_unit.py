import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from tests.database_compat.lab import CaseResult, StepResult
from tests.database_compat.run_lab import main


class LegacyJdbcRunnerContractTest(unittest.TestCase):
    def test_requires_strict_config_before_api_construction(self):
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / "result.json"
            with patch("builtins.print"):
                code = main(
                    ["--output", str(output)],
                    api_factory=lambda _url: self.fail("API must not be constructed"),
                )
            report = json.loads(output.read_text(encoding="utf-8"))

        self.assertEqual(2, code)
        self.assertEqual("fail", report["status"])
        self.assertIn("requires --config", report["error"])

    def test_rejects_non_strict_config_before_api_construction(self):
        with tempfile.TemporaryDirectory() as directory:
            config = Path(directory) / "inventory.json"
            config.write_text(
                json.dumps({"databases": [{"dbType": "CockroachDB", "host": "db.example.test", "port": 26257}]}),
                encoding="utf-8",
            )
            output = Path(directory) / "result.json"
            with patch("builtins.print"):
                code = main(
                    ["--config", str(config), "--output", str(output)],
                    api_factory=lambda _url: self.fail("API must not be constructed"),
                )
            report = json.loads(output.read_text(encoding="utf-8"))

        self.assertEqual(2, code)
        self.assertIn("inventoryMode=strict", report["error"])

    def test_success_writes_json_report_and_returns_zero(self):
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
                "password": "secret-value",
            }],
        }
        result = CaseResult("cockroachdb", (StepResult("connect", True, 0.0, "ok"),))

        with tempfile.TemporaryDirectory() as directory:
            config = Path(directory) / "inventory.json"
            config.write_text(json.dumps(document), encoding="utf-8")
            output = Path(directory) / "result.json"
            with patch("tests.database_compat.run_lab.run_matrix", return_value=[result]) as run_matrix:
                with patch("builtins.print"):
                    code = main(
                        ["--config", str(config), "--output", str(output), "--json"],
                        api_factory=lambda _url: object(),
                    )
            report = json.loads(output.read_text(encoding="utf-8"))

        self.assertEqual(0, code)
        self.assertEqual("cockroachdb", report[0]["key"])
        self.assertTrue(report[0]["ok"])
        run_matrix.assert_called_once()


if __name__ == "__main__":
    unittest.main()
