"""执行计划"""
from tests.config import *
from tests.config import check_mysql_available
from tests.utils import api_post, ok, fail, skip, run_module, get_module_name


def test_all():
    mod = get_module_name()

    # 1. MySQL EXPLAIN
    if not check_mysql_available():
        skip("MySQL EXPLAIN", "MySQL 服务器不可达")
    else:
        try:
            data = api_post("/api/sql/explain", {
                "dataSourceId": MYSQL_DS_ID,
                "sql": "SELECT 1",
            })
            ok("MySQL EXPLAIN", "返回成功")
        except Exception as e:
            fail("MySQL EXPLAIN", e, mod)

    # 2. ClickHouse EXPLAIN（可能不存在）
    if CK_DS_ID:
        try:
            data = api_post("/api/sql/explain", {
                "dataSourceId": CK_DS_ID,
                "sql": "SELECT 1",
                "databaseName": "system",
            }, timeout=60)
            ok("ClickHouse EXPLAIN", "返回成功")
        except Exception as e:
            fail("ClickHouse EXPLAIN", e, mod)
    else:
        skip("ClickHouse EXPLAIN", "ClickHouse 数据源未配置")


if __name__ == "__main__":
    raise SystemExit(run_module("工作台 - 执行计划", test_all))
