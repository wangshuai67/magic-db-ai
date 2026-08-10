"""行级数据对比"""
from tests.config import *
from tests.utils import api_post, api_get, ok, fail, skip, run_module, get_module_name


def _find_user_db_with_tables(ds_id):
    """找到第一个有表的用户库，返回 (db_name, [tables])"""
    try:
        data = api_get("/api/metadata/databases", {"dataSourceId": ds_id})
        sys_dbs = {"information_schema", "performance_schema", "sys", "mysql",
                   "INFORMATION_SCHEMA", "default", "system",
                   "oceanbase", "postgres", "template0", "template1"}
        for db in data["data"]:
            if db in sys_dbs:
                continue
            t = api_get("/api/metadata/tables", {"dataSourceId": ds_id, "databaseName": db})
            if t["data"] and len(t["data"]) > 0:
                return db, t["data"]
    except Exception:
        pass
    return None, []


def test_all():
    mod = get_module_name()

    db, tables = _find_user_db_with_tables(MYSQL_DS_ID)
    if not db:
        skip("数据对比-单表", "未找到有表的用户库")
        skip("数据对比-批量", "未找到有表的用户库")
        return

    first_table = tables[0]
    second_table = tables[1] if len(tables) > 1 else first_table

    # 1. 单表数据对比（源和目标用同一个库/同一个表）
    try:
        data = api_post("/api/data-compare/compare", {
            "sourceDataSourceId": MYSQL_DS_ID,
            "sourceDatabaseName": db,
            "targetDataSourceId": MYSQL_DS_ID,
            "targetDatabaseName": db,
            "tableName": first_table,
        })
        ok("数据对比-单表", f"表: {first_table}")
    except Exception as e:
        fail("数据对比-单表", e, mod)

    # 2. 批量数据对比
    try:
        data = api_post("/api/data-compare/compare-batch", {
            "sourceDataSourceId": MYSQL_DS_ID,
            "sourceDatabaseName": db,
            "targetDataSourceId": MYSQL_DS_ID,
            "targetDatabaseName": db,
            "tableNames": [first_table, second_table],
        })
        ok("数据对比-批量", f"表: [{first_table}, {second_table}]")
    except Exception as e:
        fail("数据对比-批量", e, mod)


if __name__ == "__main__":
    raise SystemExit(run_module("数据工具 - 数据对比", test_all))
