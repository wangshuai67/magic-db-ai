import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock

from tests.database_compat.lab import (
    DatabaseCase,
    LabError,
    MagicDbApi,
    _probe_value,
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


if __name__ == "__main__":
    unittest.main()
