"""Schema 变更历史分页与数据源过滤契约。"""
import os

from tests import config as cfg
from tests.utils import api_get, assert_data, assert_fields, fail, get_module_name, ok, run_module, skip

_FIELDS = (
    "id", "dataSourceId", "sqlContent", "status", "createTime", "ddlType",
    "objectType", "objectName", "riskLevel", "parsed",
)


def _assert_page(envelope, expected_data_source_id=None):
    result = assert_data(envelope, "Schema变更历史")
    assert isinstance(result, dict), f"分页 data 应为 dict: {type(result).__name__}"
    assert result.get("page") == 1, f"page={result.get('page')}"
    assert result.get("pageSize") == 20, f"pageSize={result.get('pageSize')}"
    assert isinstance(result.get("total"), int) and result["total"] >= 0, f"total={result.get('total')}"
    records = result.get("records")
    assert isinstance(records, list), f"records 应为 list: {type(records).__name__}"
    assert len(records) <= 20 and result["total"] >= len(records), \
        f"total={result['total']}, records={len(records)}"
    for record in records:
        assert_fields(record, _FIELDS, "Schema变更记录")
        assert record["status"] in (0, 1), f"status={record['status']}"
        assert isinstance(record["parsed"], bool), f"parsed={record['parsed']!r}"
        if expected_data_source_id is not None:
            assert record["dataSourceId"] == expected_data_source_id, \
                f"dataSourceId={record['dataSourceId']}, expect={expected_data_source_id}"
    return result


def test_all():
    mod = get_module_name()
    names = ("Schema变更历史-列表", "Schema变更历史-按数据源")

    if not os.environ.get("ENABLE_REAL_DB_TESTS"):
        for name in names:
            skip(name, "真实 DB 测试需显式设置 ENABLE_REAL_DB_TESTS=1")
        return

    if not cfg.check_mysql_available():
        for name in names:
            skip(name, "MySQL 服务器不可达")
        return

    try:
        result = _assert_page(api_get("/api/schema-change-ddl/history", {"page": 1, "pageSize": 20}))
        ok("Schema变更历史-列表", f"total={result['total']}")
    except Exception as exc:
        fail("Schema变更历史-列表", exc, mod)

    try:
        result = _assert_page(api_get("/api/schema-change-ddl/history", {
            "dataSourceId": cfg.MYSQL_DS_ID, "page": 1, "pageSize": 20,
        }), expected_data_source_id=cfg.MYSQL_DS_ID)
        ok("Schema变更历史-按数据源", f"total={result['total']}")
    except Exception as exc:
        fail("Schema变更历史-按数据源", exc, mod)


if __name__ == "__main__":
    raise SystemExit(run_module("Schema 变更历史", test_all))
