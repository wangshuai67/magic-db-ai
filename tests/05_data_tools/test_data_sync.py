"""结构同步 — 生成脚本/执行脚本"""
import os
from tests.config import *
from tests.config import check_mysql_available
from tests.utils import api_get, api_post, ok, fail, skip, run_module, get_module_name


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

    if not os.environ.get('ENABLE_REAL_DB_TESTS'):
        for name in ["结构同步-结构对比", "结构同步-生成脚本", "结构同步-执行脚本"]:
            skip(name, "真实 DB 测试需显式设置 ENABLE_REAL_DB_TESTS=1")
        return

    if not check_mysql_available():
        for name in ["结构同步-结构对比", "结构同步-生成脚本", "结构同步-执行脚本"]:
            skip(name, "MySQL 服务器不可达")
        return

    src_db, tables = _find_user_db_with_tables(MYSQL_DS_ID)
    if not src_db or not tables:
        for name in ["结构同步-结构对比", "结构同步-生成脚本", "结构同步-执行脚本"]:
            skip(name, "未找到有表的用户库")
        return

    first_table = tables[0]

    # 1. 结构对比（源和目标用同一个库，会显示无差异）
    try:
        data = api_post("/api/sync/compare", {
            "sourceDataSourceId": MYSQL_DS_ID,
            "sourceDatabaseName": src_db,
            "targetDataSourceId": MYSQL_DS_ID,
            "targetDatabaseName": src_db,
        })
        result = data.get("data", {})
        summary = result.get("summary") if isinstance(result, dict) else None
        ok("结构同步-结构对比", f"库: {src_db}, summary={summary}")
    except Exception as e:
        fail("结构同步-结构对比", e, mod)

    # 2. 生成同步脚本
    try:
        data = api_post("/api/sync/scripts", {
            "sourceDataSourceId": MYSQL_DS_ID,
            "sourceDatabaseName": src_db,
            "targetDataSourceId": MYSQL_DS_ID,
            "targetDatabaseName": src_db,
            "tableNames": [first_table],
        })
        result = data.get("data", {})
        assert isinstance(result, dict), f"脚本返回类型异常: {type(result)}"
        ok("结构同步-生成脚本", f"表: {first_table}")
    except Exception as e:
        fail("结构同步-生成脚本", e, mod)

    # 3. 执行同步脚本（空脚本必须被后端明确拒绝 —— 契约断言）
    try:
        api_post("/api/sync/execute", {
            "targetDataSourceId": MYSQL_DS_ID,
            "targetDatabaseName": src_db,
            "scripts": [],
        })
        fail("结构同步-执行脚本", "空脚本被执行成功，后端缺少必要校验", mod)
    except Exception as e:
        if "请选择要执行的脚本" in str(e) or "code=400" in str(e):
            ok("结构同步-执行脚本", "空脚本被正确拒绝(400)")
        else:
            fail("结构同步-执行脚本", e, mod)


if __name__ == "__main__":
    raise SystemExit(run_module("数据工具 - 结构同步", test_all))
