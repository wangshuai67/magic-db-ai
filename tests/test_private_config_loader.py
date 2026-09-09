import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import tests.run_all as runner


REPO_ROOT = Path(__file__).resolve().parents[1]


class PrivateConfigLoaderTest(unittest.TestCase):
    def _run_config(self, *, extra_env=None, config_file=None):
        env = {
            key: value
            for key, value in os.environ.items()
            if not key.startswith("MAGIC_TEST_")
            and key not in {"MAGIC_DB_PRIVATE_ROOT", "ENABLE_REAL_DB_TESTS"}
        }
        env["PYTHONPATH"] = str(REPO_ROOT)
        if config_file is not None:
            env["MAGIC_TEST_CONFIG_FILE"] = str(config_file)
        if extra_env:
            env.update(extra_env)
        code = """
import json
from tests import config
print(json.dumps({
    "profile": config._ENV,
    "loaded": config.PRIVATE_CONFIG_LOADED,
    "file": config.PRIVATE_CONFIG_FILE,
    "host": config.MYSQL_HOST,
    "server_host": config.TEST_SERVER_HOST,
    "ds_id": config.MYSQL_DS_ID,
    "user": config.MYSQL_USER,
    "password": config.MYSQL_PASS,
    "configured": config.real_db_configured(),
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
        return json.loads(completed.stdout.strip())

    def test_explicit_overlay_has_priority_and_preserves_process_environment(self):
        with tempfile.TemporaryDirectory() as tmp:
            config_file = Path(tmp) / "explicit.env"
            config_file.write_text(
                "MAGIC_TEST_MYSQL_HOST=file.example.invalid\n"
                "MAGIC_TEST_MYSQL_DS_ID=42\n"
                "MAGIC_TEST_MYSQL_USERNAME=overlay-user\n"
                "MAGIC_TEST_MYSQL_PASSWORD='overlay-password'\n",
                encoding="utf-8",
            )
            result = self._run_config(
                config_file=config_file,
                extra_env={"MAGIC_TEST_MYSQL_HOST": "process.example.invalid"},
            )

        self.assertTrue(result["loaded"])
        self.assertEqual(str(config_file), result["file"])
        self.assertEqual("process.example.invalid", result["host"])
        self.assertEqual(42, result["ds_id"])
        self.assertEqual("overlay-user", result["user"])
        self.assertEqual("overlay-password", result["password"])
        self.assertTrue(result["configured"])

    def test_private_root_uses_selected_home_profile(self):
        with tempfile.TemporaryDirectory() as tmp:
            private_root = Path(tmp)
            config_dir = private_root / "config"
            config_dir.mkdir()
            profile_file = config_dir / "python-home.env"
            profile_file.write_text(
                "MAGIC_TEST_TEST_SERVER_HOST=home.example.invalid\n",
                encoding="utf-8",
            )
            result = self._run_config(
                extra_env={
                    "MAGIC_DB_PRIVATE_ROOT": str(private_root),
                    "MAGIC_TEST_ENV": "home",
                }
            )

        self.assertEqual("home", result["profile"])
        self.assertTrue(result["loaded"])
        self.assertEqual(str(profile_file), result["file"])
        self.assertEqual("home.example.invalid", result["server_host"])

    def test_missing_explicit_file_keeps_safe_defaults_and_stops_fallback(self):
        with tempfile.TemporaryDirectory() as tmp:
            result = self._run_config(config_file=Path(tmp) / "missing.env")

        self.assertFalse(result["loaded"])
        self.assertIsNone(result["file"])
        self.assertEqual("", result["host"])
        self.assertIsNone(result["ds_id"])
        self.assertEqual("", result["user"])
        self.assertEqual("", result["password"])
        self.assertFalse(result["configured"])

    def test_runner_does_not_enable_real_database_tests(self):
        with patch.dict(os.environ, {}, clear=True):
            profile, remaining = runner._configure_environment([])
            self.assertEqual("office", profile)
            self.assertEqual([], remaining)
            self.assertNotIn("ENABLE_REAL_DB_TESTS", os.environ)

    def test_runner_applies_env_before_importing_test_utils(self):
        code = (
            "import json, sys\n"
            "from unittest.mock import patch\n"
            "import tests.run_all as runner\n"
            "with patch.object(runner, 'load_test_module', return_value=(object(), lambda: None)):\n"
            "    runner.main(argv=['--env', 'local'], modules=[], discover_datasources=False, write_report=False)\n"
            "import tests.config as cfg\n"
            "print(json.dumps({'profile': cfg._ENV, 'utils_loaded': 'tests.utils' in sys.modules}))\n"
        )
        env = {
            key: value
            for key, value in os.environ.items()
            if not key.startswith("MAGIC_TEST_")
            and key not in {"MAGIC_DB_PRIVATE_ROOT", "ENABLE_REAL_DB_TESTS"}
        }
        env["PYTHONPATH"] = str(REPO_ROOT)
        completed = subprocess.run(
            [sys.executable, "-c", code], cwd=REPO_ROOT, env=env,
            text=True, encoding="utf-8", capture_output=True, check=True,
        )
        result = json.loads(completed.stdout.strip().splitlines()[-1])
        self.assertEqual("local", result["profile"])
        self.assertTrue(result["utils_loaded"])

    def test_local_profile_reads_in_repo_overlay(self):
        """local 是唯一允许把 overlay 放在仓库内的 profile。

        它指向 docker-compose.test.yml 起的容器，里面只有回环地址和一次性口令，
        所以可以随仓库分发，让新克隆零配置就能跑起来。
        """
        result = self._run_config(extra_env={"MAGIC_TEST_ENV": "local"})

        expected = REPO_ROOT / "config" / "python-local.env"
        self.assertEqual("local", result["profile"])
        self.assertTrue(result["loaded"], "仓库内 config/python-local.env 应该被加载")
        self.assertEqual(str(expected), result["file"])
        self.assertEqual("127.0.0.1", result["host"])
        self.assertTrue(result["configured"])

    def test_out_of_repo_overlay_wins_over_in_repo_local(self):
        """就算跑 local，仓库外的显式配置也要优先，避免覆盖用户自己的环境。"""
        with tempfile.TemporaryDirectory() as tmp:
            private_root = Path(tmp)
            config_dir = private_root / "config"
            config_dir.mkdir()
            profile_file = config_dir / "python-local.env"
            profile_file.write_text(
                "MAGIC_TEST_MYSQL_HOST=outside.example.invalid\n",
                encoding="utf-8",
            )
            result = self._run_config(
                extra_env={
                    "MAGIC_DB_PRIVATE_ROOT": str(private_root),
                    "MAGIC_TEST_ENV": "local",
                }
            )

        self.assertEqual(str(profile_file), result["file"])
        self.assertEqual("outside.example.invalid", result["host"])

    def test_office_and_home_never_read_from_inside_the_repo(self):
        """office / home 指向真实内网，配置必须留在仓库外。"""
        for profile in ("office", "home"):
            with self.subTest(profile=profile):
                with tempfile.TemporaryDirectory() as tmp:
                    # 指向一个空的 private root，切断这台机器上真实配置的干扰。
                    (Path(tmp) / "config").mkdir()
                    result = self._run_config(
                        extra_env={
                            "MAGIC_DB_PRIVATE_ROOT": tmp,
                            "MAGIC_TEST_ENV": profile,
                        }
                    )
                if result["file"]:
                    self.assertNotIn(
                        str(REPO_ROOT), result["file"],
                        f"{profile} profile 读到了仓库内的配置：{result['file']}",
                    )

    def test_relative_path_vars_are_anchored_to_repo_root(self):
        """overlay 里的相对路径要锚到仓库根，换目录跑也能命中。"""
        with tempfile.TemporaryDirectory() as tmp:
            config_file = Path(tmp) / "relative.env"
            config_file.write_text(
                "MAGIC_TEST_MULTI_DB_CONFIG_FILE=config/datasources.local.json\n",
                encoding="utf-8",
            )
            env = {
                key: value
                for key, value in os.environ.items()
                if not key.startswith("MAGIC_TEST_")
                and key not in {"MAGIC_DB_PRIVATE_ROOT", "ENABLE_REAL_DB_TESTS"}
            }
            env["PYTHONPATH"] = str(REPO_ROOT)
            env["MAGIC_TEST_CONFIG_FILE"] = str(config_file)
            code = (
                "import json, os\n"
                "from tests import config\n"
                "print(json.dumps({'multi_db': os.environ['MAGIC_TEST_MULTI_DB_CONFIG_FILE']}))\n"
            )
            # 故意在仓库外的目录运行：相对路径若跟着 CWD 走就会指向不存在的文件。
            completed = subprocess.run(
                [sys.executable, "-c", code],
                cwd=tmp,
                env=env,
                text=True,
                encoding="utf-8",
                capture_output=True,
                check=True,
            )
            resolved = json.loads(completed.stdout.strip())["multi_db"]

        self.assertEqual(
            str((REPO_ROOT / "config" / "datasources.local.json").resolve()),
            resolved,
        )
        self.assertTrue(Path(resolved).is_file())


if __name__ == "__main__":
    unittest.main()
