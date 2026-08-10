"""SQL 执行、分页、SELECT-only 模式"""
from tests.config import *
from tests.config import check_mysql_available
from tests.utils import api_post, ok, fail, skip, run_module, get_module_name


def test_all():
    mod = get_module_name()

    # 1. MySQL SELECT
    if not check_mysql_available():
        skip("MySQL SELECT", "MySQL 服务器不可达")
    else:
        try:
            data = api_post("/api/sql/execute", {
                "dataSourceId": MYSQL_DS_ID,
                "sql": "SELECT 1 AS test, 'hello' AS msg",
                "databaseName": MYSQL_DB,
            })
            r = data["data"]
            rows = r.get("data", [])
            assert len(rows) == 1
            assert rows[0].get("test") == 1
            ok("MySQL SELECT", f"{r.get('rowCount')} 行, {r.get('executionTime')}ms")
        except Exception as e:
            fail("MySQL SELECT", e, mod)

    # 2. ClickHouse SELECT（可能不存在）
    if CK_DS_ID:
        try:
            data = api_post("/api/sql/execute", {
                "dataSourceId": CK_DS_ID,
                "sql": "SELECT 1 AS test",
                "databaseName": "system",
            }, timeout=60)
            r = data["data"]
            rows = r.get("data", [])
            assert len(rows) == 1
            ok("ClickHouse SELECT", f"{r.get('rowCount')} 行")
        except Exception as e:
            fail("ClickHouse SELECT", e, mod)
    else:
        skip("ClickHouse SELECT", "ClickHouse 数据源未配置")

    # 3. 分页查询（阶段 2 新契约：第一页与 COUNT 解耦）
    # - 默认（不传 includeTotal）：第一页不等 COUNT，totalRows 为 None、totalState=unknown
    # - includeTotal=true：一次请求带回精确总数（兼容导出预检等非交互调用）
    # - /api/sql/count：独立的总数统计动作
    if not check_mysql_available():
        skip("SQL 分页", "MySQL 服务器不可达")
        return
    try:
        page_sql = "SELECT 1 AS n UNION ALL SELECT 2 UNION ALL SELECT 3"
        data = api_post("/api/sql/execute/select", {
            "dataSourceId": MYSQL_DS_ID,
            "sql": page_sql,
            "databaseName": MYSQL_DB,
            "offset": 0,
            "limit": 2,
        })
        r = data["data"]
        rows = r.get("data", [])
        assert len(rows) == 2, f"Expected 2 rows, got {len(rows)}"
        assert r.get("totalRows") is None, \
            f"默认应不解耦统计总数, expected totalRows=None, got {r.get('totalRows')}"
        assert r.get("totalState") == "unknown", \
            f"默认 totalState 应为 unknown, got {r.get('totalState')}"

        data_inc = api_post("/api/sql/execute/select", {
            "dataSourceId": MYSQL_DS_ID,
            "sql": page_sql,
            "databaseName": MYSQL_DB,
            "offset": 0,
            "limit": 2,
            "includeTotal": True,
        })
        r_inc = data_inc["data"]
        assert r_inc.get("totalRows") == 3, \
            f"includeTotal=true 期望 totalRows=3, got {r_inc.get('totalRows')}"
        assert r_inc.get("totalState") == "exact", \
            f"includeTotal=true 期望 totalState=exact, got {r_inc.get('totalState')}"

        data_cnt = api_post("/api/sql/count", {
            "dataSourceId": MYSQL_DS_ID,
            "sql": page_sql,
            "databaseName": MYSQL_DB,
        })
        r_cnt = data_cnt["data"]
        assert r_cnt.get("totalRows") == 3 and r_cnt.get("totalState") == "exact", \
            f"/api/sql/count 期望 (3, exact), got ({r_cnt.get('totalRows')}, {r_cnt.get('totalState')})"

        ok("SQL pagination", "第一页不统计(unknown) / includeTotal 得 exact=3 / 独立 count 得 exact=3")
    except Exception as e:
        fail("SQL 分页", e, mod)

    # 4. SELECT-only 模式
    if not check_mysql_available():
        skip("SELECT-only 模式", "MySQL 服务器不可达")
    else:
        try:
            data = api_post("/api/sql/execute/select", {
                "dataSourceId": MYSQL_DS_ID,
                "sql": "SELECT 1 AS only_select",
                "databaseName": MYSQL_DB,
            })
            ok("SELECT-only 模式")
        except Exception as e:
            fail("SELECT-only 模式", e, mod)

    # 5. countOnly 模式
    if not check_mysql_available():
        skip("countOnly 模式", "MySQL 服务器不可达")
    else:
        try:
            data = api_post("/api/sql/execute", {
                "dataSourceId": MYSQL_DS_ID,
                "sql": "SELECT 1 UNION ALL SELECT 2",
                "databaseName": MYSQL_DB,
                "countOnly": True,
            })
            ok("countOnly 模式")
        except Exception as e:
            fail("countOnly 模式", e, mod)


if __name__ == "__main__":
    raise SystemExit(run_module("工作台 - SQL执行", test_all))
