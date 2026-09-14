"""SQL 执行响应结构验证"""
from tests.config import *
from tests.config import check_mysql_available, check_datasource_available
from tests.utils import api_post, api_get, ok, fail, skip, run_module, get_module_name

SQLITE_DS_ID = 1          # 内置「演示：SQLite 示例库」


def test_all():
    mod = get_module_name()

    # 用例 1、2 优先依赖内置 SQLite 示例库(id=1)。先核对 dbType，避免 office 环境
    # 恰好把 id=1 分配给 MySQL 时仍带 databaseName=main，导致无关的权限失败。
    selected = _find_queryable_datasource()
    if selected is None:
        skip("SQL执行响应结构", f"内置 SQLite 示例库(id={SQLITE_DS_ID})不可用，且无可用查询数据源")
        skip("分页响应结构", f"内置 SQLite 示例库(id={SQLITE_DS_ID})不可用，且无可用查询数据源")
    elif str(selected.get("dbType", "")).strip().upper() == "SQLITE":
        _sqlite_structure_cases(mod)
    else:
        _query_structure_cases(mod, selected["id"], selected["databaseName"])

    # 3. 统一响应包装验证（所有 API 应返回 code/message/data）
    try:
        data = api_get("/api/datasource/list")
        assert "code" in data, "响应缺少 code"
        assert "message" in data, "响应缺少 message"
        assert "data" in data, "响应缺少 data"
        assert data["code"] == 200, f"code 应为 200, 实际 {data['code']}"
        ok("统一响应包装", f"code={data['code']}")
    except Exception as e:
        fail("统一响应包装", e, mod)

    # 4. 执行历史响应结构验证
    try:
        data = api_get("/api/sql/history", {"limit": 1})
        history = data["data"]
        if isinstance(history, list) and len(history) > 0:
            item = history[0]
            # 后端使用 sqlContent 字段
            required_fields = ["sqlContent", "status"]
            missing = [f for f in required_fields if f not in item]
            assert not missing, f"执行历史缺少字段: {missing}"
            ok("执行历史响应结构", f"fields: {list(item.keys())[:6]}")
        else:
            ok("执行历史响应结构", "空列表（无历史记录）")
    except Exception as e:
        fail("执行历史响应结构", e, mod)

    # 5. 数据源列表响应结构
    try:
        data = api_get("/api/datasource/list")
        ds_list = data["data"]
        assert isinstance(ds_list, list), f"data 应为 list，实际 {type(ds_list).__name__}"
        if ds_list:
            ds = ds_list[0]
            required_fields = ["id", "name", "dbType", "host", "port"]
            missing = [f for f in required_fields if f not in ds]
            assert not missing, f"数据源缺少字段: {missing}"
            ok("数据源响应结构", f"fields: {list(ds.keys())[:6]}")
        else:
            ok("数据源响应结构", "空列表（尚未创建数据源）")
    except Exception as e:
        fail("数据源响应结构", e, mod)


def _find_queryable_datasource():
    """优先返回确认为 SQLite 的演示库，否则返回可用 JDBC 数据源。"""
    response = api_get("/api/datasource/list")
    items = response.get("data") or []
    sqlite = next(
        (item for item in items
         if item.get("id") == SQLITE_DS_ID
         and str(item.get("dbType", "")).upper() == "SQLITE"),
        None,
    )
    if sqlite and check_datasource_available(SQLITE_DS_ID):
        return sqlite

    for item in items:
        data_source_id = item.get("id")
        # Native/non-JDBC sources do not implement /api/sql/execute.
        if not data_source_id or not item.get("driverClass") or not item.get("databaseName"):
            continue
        if check_datasource_available(data_source_id):
            return item
    return None


def _query_structure_cases(mod, data_source_id, database_name):
    """用可用 JDBC 数据源验证 SQL 响应 envelope；仅使用只读查询。"""
    try:
        data = api_post("/api/sql/execute", {
            "dataSourceId": data_source_id,
            "databaseName": database_name,
            "sql": "SELECT 1 AS col1, 'test' AS col2",
        })
        result = data["data"]
        assert isinstance(result, dict), "SQL 执行 data 应为对象"
        assert isinstance(result.get("data"), list), "data 应为列表"
        assert isinstance(result.get("columns"), list), "columns 应为列表"
        assert len(result["data"]) == 1, f"行数不符: {len(result['data'])}"
        assert len(result["columns"]) == 2, f"列数不符: {len(result['columns'])}"
        ok("SQL执行响应结构", f"dataSourceId={data_source_id}, rows=1")
    except Exception as e:
        fail("SQL执行响应结构", e, mod)

    try:
        data = api_post("/api/sql/execute", {
            "dataSourceId": data_source_id,
            "databaseName": database_name,
            "sql": "SELECT 1 AS n UNION ALL SELECT 2 UNION ALL SELECT 3",
            "offset": 0,
            "limit": 2,
        })
        result = data["data"]
        assert isinstance(result, dict), "分页响应 data 应为对象"
        assert "totalRows" in result or "rowCount" in result, "分页响应缺少总数"
        ok("分页响应结构", f"dataSourceId={data_source_id}")
    except Exception as e:
        fail("分页响应结构", e, mod)


def _sqlite_structure_cases(mod):
    """用例 1、2：依赖内置 SQLite 示例库的响应结构断言。"""
    # 1. SQL 执行响应结构验证（使用 SQLite 避免 MySQL 不可达）
    try:
        data = api_post("/api/sql/execute", {
            "dataSourceId": SQLITE_DS_ID,  # SQLite 演示数据源
            "sql": "SELECT 1 AS col1, 'test' AS col2",
            "databaseName": "main",
        })
        result = data["data"]
        assert "data" in result, "缺少 data 字段"
        assert "columns" in result, "缺少 columns 字段"
        assert "rowCount" in result, "缺少 rowCount 字段"
        assert "executionTime" in result, "缺少 executionTime 字段"
        rows = result["data"]
        cols = result["columns"]
        assert isinstance(rows, list), "data 应为列表"
        assert isinstance(cols, list), "columns 应为列表"
        assert len(rows) == 1, f"行数不符: {len(rows)}"
        assert len(cols) == 2, f"列数不符: {len(cols)}"
        ok("SQL执行响应结构", f"columns={cols}, rows={len(rows)}, time={result['executionTime']}ms")
    except Exception as e:
        fail("SQL执行响应结构", e, mod)

    # 2. 分页响应结构验证（使用 SQLite）
    try:
        data = api_post("/api/sql/execute", {
            "dataSourceId": SQLITE_DS_ID,  # SQLite
            "sql": "SELECT 1 AS n UNION ALL SELECT 2 UNION ALL SELECT 3",
            "databaseName": "main",
            "offset": 0,
            "limit": 2,
        })
        result = data["data"]
        assert "totalRows" in result or "rowCount" in result, "分页响应缺少总数"
        ok("分页响应结构", f"totalRows={result.get('totalRows', result.get('rowCount'))}")
    except Exception as e:
        fail("分页响应结构", e, mod)


if __name__ == "__main__":
    raise SystemExit(run_module("工作台 - 响应结构验证", test_all))
