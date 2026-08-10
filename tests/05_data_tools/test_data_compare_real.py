"""数据对比 — 真实数据源对比与脚本生成"""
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
        for name in ["数据对比-单表", "数据对比-批量", "数据对比-生成脚本", "数据对比-执行脚本"]:
            skip(name, "真实 DB 测试需显式设置 ENABLE_REAL_DB_TESTS=1")
        return

    if not check_mysql_available():
        for name in ["数据对比-单表", "数据对比-批量", "数据对比-生成脚本", "数据对比-执行脚本"]:
            skip(name, "MySQL 服务器不可达")
        return

    db, tables = _find_user_db_with_tables(MYSQL_DS_ID)
    if not db or not tables:
        for name in ["数据对比-单表", "数据对比-批量", "数据对比-生成脚本", "数据对比-执行脚本"]:
            skip(name, "未找到有表的用户库")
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
        result = data.get("data", {})
        assert isinstance(result, (dict, list)), f"单表对比返回类型异常: {type(result)}"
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
        result = data.get("data", {})
        assert isinstance(result, (dict, list)), f"批量对比返回类型异常: {type(result)}"
        ok("数据对比-批量", f"表: [{first_table}, {second_table}]")
    except Exception as e:
        fail("数据对比-批量", e, mod)

    # 3. 生成数据同步脚本（同库同表无差异，后端必须明确拒绝空选择 —— 契约断言）
    try:
        api_post("/api/data-compare/scripts", {
            "sourceDataSourceId": MYSQL_DS_ID,
            "sourceDatabaseName": db,
            "targetDataSourceId": MYSQL_DS_ID,
            "targetDatabaseName": db,
            "tableName": first_table,
            "selectedDiffs": [],
        })
        fail("数据对比-生成脚本", "无差异且未选差异行却成功生成脚本，后端缺少校验", mod)
    except Exception as e:
        if "请选择要同步的差异" in str(e) or "code=400" in str(e):
            ok("数据对比-生成脚本", "无差异空选择被正确拒绝(400)")
        else:
            fail("数据对比-生成脚本", e, mod)

    # 4. 执行数据同步脚本（空脚本必须被后端明确拒绝 —— 契约断言）
    try:
        api_post("/api/data-compare/execute", {
            "targetDataSourceId": MYSQL_DS_ID,
            "targetDatabaseName": db,
            "scripts": [],
        })
        fail("数据对比-执行脚本", "空脚本被执行成功，后端缺少必要校验", mod)
    except Exception as e:
        if "请选择要执行的脚本" in str(e) or "code=400" in str(e):
            ok("数据对比-执行脚本", "空脚本被正确拒绝(400)")
        else:
            fail("数据对比-执行脚本", e, mod)


if __name__ == "__main__":
    raise SystemExit(run_module("数据工具 - 数据对比（真实数据源）", test_all))
