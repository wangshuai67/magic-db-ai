import os
import unittest

from tests.database_compat.lab import MagicDbApi, build_local_cases, load_cases_from_config, run_matrix, select_cases


@unittest.skipUnless(os.environ.get("MAGIC_DB_LAB_RUN") == "1", "set MAGIC_DB_LAB_RUN=1 to run real database containers")
class CompatibilityLabIntegrationTest(unittest.TestCase):
    def test_application_api_matrix(self):
        base_url = os.environ.get("MAGIC_DB_LAB_BASE_URL", "http://127.0.0.1:18081")
        selected = os.environ.get("MAGIC_DB_LAB_DATABASES")
        config = os.environ.get("MAGIC_DB_LAB_CONFIG")
        self.assertTrue(config, "MAGIC_DB_LAB_CONFIG is required for live execution")
        cases = select_cases(load_cases_from_config(config, require_strict=True), selected)
        self.assertTrue(cases, "database selection produced an empty matrix")

        results = run_matrix(MagicDbApi(base_url, timeout=150), cases, name_prefix="compat-unittest")
        failures = [
            f"{result.key}: " + "; ".join(f"{step.name}={step.detail}" for step in result.steps if not step.ok)
            for result in results
            if not result.ok
        ]
        self.assertEqual([], failures, "\n".join(failures))


if __name__ == "__main__":
    unittest.main()
