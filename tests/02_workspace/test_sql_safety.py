"""SQL 安全校验（只读模式、高危关键字拦截、错误SQL）"""
from tests.config import *
from tests.config import check_mysql_available
from tests.utils import api_post, ok, fail, skip, run_module, get_module_name


def test_all():
    mod = get_module_name()

    if not check_mysql_available():
        skip("SELECT-only 拒绝 INSERT", "MySQL 服务器不可达")
        skip("高危SQL拦截-DROP", "MySQL 服务器不可达")
        skip("高危SQL拦截-TRUNCATE", "MySQL 服务器不可达")
        skip("无效SQL检测", "MySQL 服务器不可达")
        skip("正常SELECT不被拦截", "MySQL 服务器不可达")
        skip("CALL存储过程拦截", "MySQL 服务器不可达")
        return

    # 显式开启安全守卫（拦截类用例的前提），模块结束时恢复原状态
    from tests.utils import api_get, api_put
    try:
        _safety = api_get("/api/settings/sql-safety").get("data", {})
        _orig_guard = _safety.get("guardEnabled", False)
        _orig_ro = _safety.get("readOnlyDefault", False)
        api_put("/api/settings/sql-safety", {"guardEnabled": True, "readOnlyDefault": _orig_ro})
    except Exception as e:
        for name in ["SELECT-only 拒绝 INSERT", "高危SQL拦截-DROP", "高危SQL拦截-TRUNCATE",
                     "无效SQL检测", "正常SELECT不被拦截", "CALL存储过程拦截"]:
            skip(name, f"无法设置安全守卫: {e}")
        return

    # 1. SELECT-only 模式应拒绝 DML
    try:
        data = api_post("/api/sql/execute/select", {
            "dataSourceId": MYSQL_DS_ID,
            "sql": "INSERT INTO nonexistent_table VALUES (1)",
            "databaseName": MYSQL_DB,
        })
        result = data["data"]
        if isinstance(result, dict) and result.get("success") is False:
            ok("SELECT-only 拒绝 INSERT", "正确拦截（返回 success=false）")
        else:
            fail("SELECT-only 拒绝 INSERT", "应该被拦截但执行成功了", mod)
    except Exception as e:
        ok("SELECT-only 拒绝 INSERT", f"HTTP 拦截: {str(e)[:60]}")

    # 2. 高危关键字 DROP 应被拦截
    # 后端返回 HTTP 200 + success:false（未拦截）或 HTTP error（已拦截）
    try:
        data = api_post("/api/sql/execute", {
            "dataSourceId": MYSQL_DS_ID,
            "sql": "DROP TABLE nonexistent_test_table_xyz",
            "databaseName": MYSQL_DB,
        })
        result = data["data"]
        if isinstance(result, dict) and result.get("success") is False:
            # 后端未拦截 DDL，但 DB 执行失败（表不存在）
            fail("高危SQL拦截-DROP", "未拦截：SQL安全模块未阻止DROP语句，仅因DB错误返回success=false", mod)
        else:
            fail("高危SQL拦截-DROP", "未拦截：应该被拦截但执行成功了", mod)
    except Exception as e:
        ok("高危SQL拦截-DROP", f"正确拦截: {str(e)[:60]}")

    # 3. 高危关键字 TRUNCATE 应被拦截
    try:
        data = api_post("/api/sql/execute", {
            "dataSourceId": MYSQL_DS_ID,
            "sql": "TRUNCATE TABLE nonexistent_test_table_xyz",
            "databaseName": MYSQL_DB,
        })
        result = data["data"]
        if isinstance(result, dict) and result.get("success") is False:
            fail("高危SQL拦截-TRUNCATE", "未拦截：SQL安全模块未阻止TRUNCATE语句", mod)
        else:
            fail("高危SQL拦截-TRUNCATE", "未拦截：应该被拦截但执行成功了", mod)
    except Exception as e:
        ok("高危SQL拦截-TRUNCATE", f"正确拦截: {str(e)[:60]}")

    # 4. 无效 SQL 应返回错误
    try:
        data = api_post("/api/sql/execute", {
            "dataSourceId": MYSQL_DS_ID,
            "sql": "THIS IS NOT VALID SQL AT ALL",
            "databaseName": MYSQL_DB,
        })
        result = data["data"]
        if isinstance(result, dict) and result.get("success") is False:
            ok("无效SQL检测", f"返回 success=false, msg={result.get('message', '')[:60]}")
        else:
            fail("无效SQL检测", "应该返回错误但成功了", mod)
    except Exception as e:
        ok("无效SQL检测", "正确返回错误")

    # 5. 不存在的数据源执行 SQL
    try:
        api_post("/api/sql/execute", {
            "dataSourceId": 99999,
            "sql": "SELECT 1",
            "databaseName": MYSQL_DB,
        })
        fail("不存在数据源SQL", "应该返回错误但成功了", mod)
    except Exception as e:
        ok("不存在数据源SQL", "正确返回错误")

    # 6. 空SQL
    try:
        api_post("/api/sql/execute", {
            "dataSourceId": MYSQL_DS_ID,
            "sql": "",
            "databaseName": MYSQL_DB,
        })
        fail("空SQL检测", "应该返回错误但成功了", mod)
    except Exception as e:
        ok("空SQL检测", "正确返回错误")

    # 7. 正常 SELECT 不被拦截
    try:
        data = api_post("/api/sql/execute", {
            "dataSourceId": MYSQL_DS_ID,
            "sql": "SELECT 1 AS safety_check",
            "databaseName": MYSQL_DB,
        })
        result = data["data"]
        assert result.get("success") is not False, "正常SELECT不应失败"
        ok("正常SELECT不被拦截")
    except Exception as e:
        fail("正常SELECT不被拦截", e, mod)

    # 8. CALL 存储过程应被拦截（回归：修复前 CALL/EXEC/EXECUTE 只判定为 MEDIUM，
    #    只读模式关闭时可绕过 DDL 风险检测；修复后统一按 HIGH 拦截，因为无法感知过程体内部操作）
    try:
        data = api_post("/api/sql/execute", {
            "dataSourceId": MYSQL_DS_ID,
            "sql": "CALL nonexistent_test_proc_xyz()",
            "databaseName": MYSQL_DB,
        })
        result = data["data"]
        if isinstance(result, dict) and result.get("success") is False:
            fail("CALL存储过程拦截", "未拦截：SQL安全模块未阻止CALL语句", mod)
        else:
            fail("CALL存储过程拦截", "未拦截：应该被拦截但执行成功了", mod)
    except Exception as e:
        ok("CALL存储过程拦截", f"正确拦截: {str(e)[:60]}")

    # 恢复守卫原状态，避免影响后续模块
    try:
        api_put("/api/settings/sql-safety", {"guardEnabled": _orig_guard, "readOnlyDefault": _orig_ro})
    except Exception:
        pass


if __name__ == "__main__":
    raise SystemExit(run_module("工作台 - SQL安全", test_all))
