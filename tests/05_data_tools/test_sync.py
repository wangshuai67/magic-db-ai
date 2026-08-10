"""结构同步（compare/scripts/execute）"""
from tests.config import *
from tests.config import check_mysql_available
from tests.utils import api_get, api_post, ok, fail, skip, run_module, get_module_name


def _find_user_db(ds_id):
    """找到第一个有表的用户库"""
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


def _find_user_db_any(ds_id):
    """找到第一个有表的用户库（至少有一个表）"""
    db, tables = _find_user_db(ds_id)
    return db


def test_all():
    mod = get_module_name()

    if not check_mysql_available():
        skip("同步-结构对比", "MySQL 服务器不可达")
        skip("同步-生成脚本", "MySQL 服务器不可达")
        return

    # 动态查找有表的库
    src_db = _find_user_db_any(MYSQL_DS_ID)
    if not src_db:
        skip("同步-结构对比", "未找到有表的用户库")
        skip("同步-生成脚本", "未找到有表的用户库")
        return

    # 1. 同步 - 结构对比（源和目标用同一个库，会显示无差异）
    try:
        data = api_post("/api/sync/compare", {
            "sourceDataSourceId": MYSQL_DS_ID,
            "sourceDatabaseName": src_db,
            "targetDataSourceId": MYSQL_DS_ID,
            "targetDatabaseName": src_db,
        })
        ok("同步-结构对比", f"库: {src_db}")
    except Exception as e:
        fail("同步-结构对比", e, mod)

    # 2. 同步 - 生成脚本
    try:
        _, tables = _find_user_db(MYSQL_DS_ID)
        sync_tables = [tables[0]] if tables else []
        if not sync_tables:
            skip("同步-生成脚本", "源库无表可同步")
        else:
            data = api_post("/api/sync/scripts", {
                "sourceDataSourceId": MYSQL_DS_ID,
                "sourceDatabaseName": src_db,
                "targetDataSourceId": MYSQL_DS_ID,
                "targetDatabaseName": src_db,
                "tableNames": sync_tables,
            })
            ok("同步-生成脚本", f"表: {sync_tables[0]}")
    except Exception as e:
        fail("同步-生成脚本", e, mod)


if __name__ == "__main__":
    raise SystemExit(run_module("数据工具 - 结构同步", test_all))
