"""Oracle 分页方言回归（ORA-00933 防回归）

背景：Oracle 11g 不支持 OFFSET/FETCH FIRST（12c+ 语法），数据浏览分页
（POST /api/sql/execute/select）曾对 Oracle 生成该语法导致 ORA-00933。
修复后 Oracle 系（Oracle/DM/OceanBase Oracle 模式）走 ROWNUM 包装。

覆盖：
1. Oracle 分页首页可执行（不再 ORA-00933）
2. Oracle 翻页 offset 语义正确（ROWNUM 双层包装确实跳过前 N 行）
3. SQL Server 分页不受影响（回归对照）
"""
import sys
import os

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from tests.utils import api_post, api_get, ok, fail, skip, run_module, get_module_name


def _find_datasource(db_types):
    """按类型找第一个可用数据源，返回 (id, name)；没有则 (None, None)"""
    data = api_get("/api/datasource/list")
    for ds in data.get("data", []):
        if str(ds.get("dbType", "")).upper() in db_types:
            return ds.get("id"), ds.get("name")
    return None, None


def _ds_available(ds_id):
    try:
        result = api_post(f"/api/datasource/{ds_id}/test", {})
        return result.get("code") == 200 and result.get("data") is True
    except Exception:
        return False


def _select(ds_id, sql, offset, limit):
    body = {
        "dataSourceId": ds_id,
        "sql": sql,
        "offset": offset,
        "limit": limit,
    }
    return api_post("/api/sql/execute/select", body, timeout=60)


def test_all():
    mod = get_module_name()

    oracle_id, oracle_name = _find_datasource({"ORACLE"})
    if not oracle_id:
        skip("Oracle 分页首页", "[ENV] 无 Oracle 数据源")
        skip("Oracle 翻页 offset 语义", "[ENV] 无 Oracle 数据源")
    elif not _ds_available(oracle_id):
        skip("Oracle 分页首页", f"[ENV] Oracle 数据源 {oracle_name} 不可达")
        skip("Oracle 翻页 offset 语义", f"[ENV] Oracle 数据源 {oracle_name} 不可达")
    else:
        # 1. 分页首页：11g 上曾报 ORA-00933
        try:
            result = _select(oracle_id, "SELECT * FROM DUAL", 0, 5)["data"]
            assert result.get("success"), f"执行失败: {result.get('message')}"
            assert result.get("data"), "DUAL 应返回 1 行"
            ok("Oracle 分页首页", f"rows={len(result['data'])}")
        except Exception as e:
            fail("Oracle 分页首页", e, mod)

        # 2. 翻页 offset 语义：CONNECT BY 造 10 行，取 offset=4 limit=3 应为 5/6/7
        try:
            probe = "SELECT LEVEL AS N FROM DUAL CONNECT BY LEVEL <= 10 ORDER BY 1"
            result = _select(oracle_id, probe, 4, 3)["data"]
            assert result.get("success"), f"执行失败: {result.get('message')}"
            values = [list(row.values())[0] for row in result.get("data", [])]
            # Oracle 返回的是字符串类型，需要转换为整数比较
            values_int = [int(v) if isinstance(v, str) else v for v in values]
            assert values_int == [5, 6, 7], f"翻页结果应为 [5,6,7]，实际 {values_int}"
            ok("Oracle 翻页 offset 语义", f"values={values_int}")
        except Exception as e:
            fail("Oracle 翻页 offset 语义", e, mod)

    # 3. SQL Server 对照：分页链路不受 Oracle 修复影响
    mssql_id, mssql_name = _find_datasource({"SQLSERVER"})
    if not mssql_id:
        skip("SQLServer 分页对照", "[ENV] 无 SQL Server 数据源")
    elif not _ds_available(mssql_id):
        skip("SQLServer 分页对照", f"[ENV] SQL Server 数据源 {mssql_name} 不可达")
    else:
        try:
            result = _select(mssql_id, "SELECT 1 AS N UNION ALL SELECT 2 ORDER BY N", 0, 5)["data"]
            assert result.get("success"), f"执行失败: {result.get('message')}"
            assert len(result.get("data", [])) == 2, f"应返回 2 行，实际 {len(result.get('data', []))}"
            ok("SQLServer 分页对照", f"rows={len(result['data'])}")
        except Exception as e:
            fail("SQLServer 分页对照", e, mod)


if __name__ == "__main__":
    run_module("Oracle 分页方言回归", test_all)
