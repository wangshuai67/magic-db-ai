"""Schema Hint（Monaco SQL 补全数据）"""
from tests.config import *
from tests.config import check_mysql_available
from tests.utils import api_get, ok, fail, skip, run_module, get_module_name


def test_all():
    mod = get_module_name()

    # 1. MySQL 全库 hint（可能慢）
    if not check_mysql_available():
        skip("MySQL Schema Hint (全库)", "MySQL 服务器不可达")
        skip("MySQL Schema Hint (指定库)", "MySQL 服务器不可达")
    else:
        try:
            data = api_get("/api/metadata/schema-hint", {"dataSourceId": MYSQL_DS_ID}, timeout=120)
            hint = data["data"]
            tables = hint.get("tables", []) if isinstance(hint, dict) else []
            ok("MySQL Schema Hint (全库)", f"{len(tables)} 个表")
        except Exception as e:
            fail("MySQL Schema Hint (全库)", e, mod)

        try:
            dbs = api_get("/api/metadata/databases", {"dataSourceId": MYSQL_DS_ID})["data"]
            sys_dbs = {"information_schema", "performance_schema", "sys", "mysql"}
            db = next((d for d in dbs if d not in sys_dbs), "mysql")
            data = api_get("/api/metadata/schema-hint", {
                "dataSourceId": MYSQL_DS_ID, "databaseName": db,
            })
            hint = data["data"]
            tables = hint.get("tables", []) if isinstance(hint, dict) else []
            ok(f"MySQL Schema Hint ({db})", f"{len(tables)} 个表")
        except Exception as e:
            fail("MySQL Schema Hint (指定库)", e, mod)

    # 3. ClickHouse hint（可能不存在）
    if CK_DS_ID:
        try:
            data = api_get("/api/metadata/schema-hint", {"dataSourceId": CK_DS_ID}, timeout=60)
            hint = data["data"]
            tables = hint.get("tables", []) if isinstance(hint, dict) else []
            ok("ClickHouse Schema Hint", f"{len(tables)} 个表")
        except Exception as e:
            fail("ClickHouse Schema Hint", e, mod)
    else:
        skip("ClickHouse Schema Hint", "ClickHouse 数据源未配置")


if __name__ == "__main__":
    raise SystemExit(run_module("元数据 - SchemaHint", test_all))
