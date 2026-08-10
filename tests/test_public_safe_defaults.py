import json
import os
import re
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path


REPO_ROOT = Path(__file__).resolve().parents[1]
PUBLIC_CONFIG_FILES = (
    "tests/config.py",
    "tests/config_home.py",
    "tests/run_all.py",
    "tests/test_chinese_database_config.py",
    "tests/test_server_databases.py",
    "tests/inventory_sql_only.py",
    "tests/18_kafka/test_kafka.py",
    "tests/12_multi_db/test_multi_db.py",
    "tests/TEST_GUIDE.md",
    "tests/data/test_databases.json",
    "tests/data/test_databases_home.json",
)
PRIVATE_IPV4_RE = re.compile(r"\b(?:10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})\b")


class PublicSafeDefaultsTest(unittest.TestCase):
    def test_public_files_contain_no_private_network_endpoints(self):
        for relative_path in PUBLIC_CONFIG_FILES:
            content = (REPO_ROOT / relative_path).read_text(encoding="utf-8")
            with self.subTest(path=relative_path):
                self.assertIsNone(PRIVATE_IPV4_RE.search(content))

    def test_public_database_catalogs_are_empty(self):
        for relative_path in (
            "tests/data/test_databases.json",
            "tests/data/test_databases_home.json",
        ):
            data = json.loads((REPO_ROOT / relative_path).read_text(encoding="utf-8"))
            with self.subTest(path=relative_path):
                self.assertEqual("", data["host"])
                self.assertEqual([], data["databases"])

    def test_no_private_config_means_real_database_is_unavailable(self):
        with tempfile.TemporaryDirectory() as tmp:
            missing_file = Path(tmp) / "missing.env"
            env = {
                key: value
                for key, value in os.environ.items()
                if not key.startswith("MAGIC_TEST_")
                and key not in {"MAGIC_DB_PRIVATE_ROOT", "ENABLE_REAL_DB_TESTS"}
            }
            env["PYTHONPATH"] = str(REPO_ROOT)
            env["MAGIC_TEST_CONFIG_FILE"] = str(missing_file)
            code = """
import importlib
import json
from tests import config
server = importlib.import_module("tests.test_server_databases")
multi = importlib.import_module("tests.12_multi_db.test_multi_db")
kafka = importlib.import_module("tests.18_kafka.test_kafka")
print(json.dumps({
    "configured": config.real_db_configured(),
    "mysql_available": config.check_mysql_available(),
    "ids": [
        config.MYSQL_DS_ID, config.CK_DS_ID, config.POSTGRESQL_DS_ID,
        config.MARIADB_DS_ID, config.SQLSERVER_DS_ID, config.ORACLE_DS_ID,
    ],
    "hosts": [config.TEST_SERVER_HOST, config.MYSQL_HOST, config.CK_HOST],
    "users": [config.MYSQL_USER, config.POSTGRESQL_USER, config.SQLSERVER_USER],
    "passwords": [config.MYSQL_PASS, config.POSTGRESQL_PASS, config.SQLSERVER_PASS],
    "server_databases": server.load_test_databases()["databases"],
    "multi_databases": multi._HOME_CONFIG["databases"],
    "kafka_enabled": kafka.KAFKA_ENABLED,
}))
"""
            completed = subprocess.run(
                [sys.executable, "-c", code],
                cwd=REPO_ROOT,
                env=env,
                text=True,
                encoding="utf-8",
                capture_output=True,
                check=True,
            )
            result = json.loads(completed.stdout.strip())

        self.assertFalse(result["configured"])
        self.assertFalse(result["mysql_available"])
        self.assertEqual([None] * 6, result["ids"])
        self.assertEqual(["", "", ""], result["hosts"])
        self.assertEqual(["", "", ""], result["users"])
        self.assertEqual(["", "", ""], result["passwords"])
        self.assertEqual([], result["server_databases"])
        self.assertEqual([], result["multi_databases"])
        self.assertFalse(result["kafka_enabled"])

    def test_runner_has_no_real_database_enable_default(self):
        source = (REPO_ROOT / "tests/run_all.py").read_text(encoding="utf-8")
        self.assertNotRegex(source, r"os\.environ\[[\"']ENABLE_REAL_DB_TESTS[\"']\]\s*=\s*[\"']1[\"']")
        self.assertNotRegex(source, r"setdefault\([\"']ENABLE_REAL_DB_TESTS[\"']")


if __name__ == "__main__":
    unittest.main()
