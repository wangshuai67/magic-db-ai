"""结构对比"""
from tests.config import *
from tests.config import check_mysql_available
from tests.utils import api_post, ok, fail, skip, run_module, get_module_name


def test_all():
    mod = get_module_name()

    if not check_mysql_available():
        skip("结构对比", "MySQL 服务器不可达")
        return

    # 对比 MySQL 两个库的结构
    try:
        data = api_post("/api/schema-compare", {
            "sourceDataSourceId": MYSQL_DS_ID,
            "sourceDatabaseName": "bingdian_sql_demo1",
            "targetDataSourceId": MYSQL_DS_ID,
            "targetDatabaseName": "magic_db",
        })
        result = data["data"]
        diffs = result.get("tableDiffs", []) if isinstance(result, dict) else []
        ok("结构对比", f"{len(diffs)} 个差异")
    except Exception as e:
        fail("结构对比", e, mod)


if __name__ == "__main__":
    raise SystemExit(run_module("数据工具 - 结构对比", test_all))
