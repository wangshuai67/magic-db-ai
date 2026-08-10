import unittest
from unittest.mock import Mock, patch

from tests import config


class ChineseDatabaseConfigTest(unittest.TestCase):
    def test_chinese_database_public_constants_remain_compatible(self):
        expected_names = (
            "TEST_SERVER_HOST",
            "TIDB_DS_ID", "TIDB_PORT", "TIDB_USER", "TIDB_PASS",
            "OPENGAUSS_DS_ID", "OPENGAUSS_PORT", "OPENGAUSS_USER", "OPENGAUSS_PASS",
            "DM_DS_ID", "DM_PORT", "DM_USER", "DM_PASS",
            "KINGBASE_DS_ID", "KINGBASE_PORT", "KINGBASE_USER", "KINGBASE_PASS",
            "GBASE8S_DS_ID", "GBASE8S_PORT", "GBASE8S_USER", "GBASE8S_PASS",
        )
        for name in expected_names:
            with self.subTest(name=name):
                self.assertTrue(hasattr(config, name))

    @patch.object(config, "real_db_configured", return_value=True)
    @patch("requests.get")
    def test_detect_datasources_maps_chinese_database_types(self, mock_get, _mock_configured):
        response = Mock()
        response.json.return_value = {
            "data": [
                {"id": 201, "dbType": "TiDB"},
                {"id": 202, "dbType": "openGauss"},
                {"id": 203, "dbType": "DM"},
                {"id": 204, "dbType": "KingbaseES"},
                {"id": 205, "dbType": "GBase8s"},
            ]
        }
        mock_get.return_value = response

        config.detect_datasources()

        self.assertEqual(201, config.TIDB_DS_ID)
        self.assertEqual(202, config.OPENGAUSS_DS_ID)
        self.assertEqual(203, config.DM_DS_ID)
        self.assertEqual(204, config.KINGBASE_DS_ID)
        self.assertEqual(205, config.GBASE8S_DS_ID)


if __name__ == "__main__":
    unittest.main()
