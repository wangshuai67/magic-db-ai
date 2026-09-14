"""SQL 执行、分页、SELECT-only 模式"""
import uuid

from tests.config import *
from tests.config import check_mysql_available, get_mysql_ds_id
from tests.utils import api_delete, api_post, ok, fail, skip, run_module, get_module_name


def test_all():
    mod = get_module_name()
    mysql_available = check_mysql_available()
    local_id = None
    datasource_id = get_mysql_ds_id() if mysql_available else None
    database_name = MYSQL_DB
    if not mysql_available:
        suffix = uuid.uuid4().hex[:10]
        try:
            created = api_post("/api/datasource", {
                "name": f"sql_gate_h2_{suffix}",
                "dbType": "H2",
                "host": "localhost",
                "port": 0,
                "username": "sa",
                "password": "",
                "databaseName": f"sql_gate_h2_{suffix}",
                "url": f"jdbc:h2:mem:sql_gate_h2_{suffix};DB_CLOSE_DELAY=-1",
            })
            local_id = datasource_id = created["data"]["id"]
            database_name = f"sql_gate_h2_{suffix}"
        except Exception as e:
            fail("创建 SQL 门禁 H2 前置", e, mod)

    # 1. 有 MySQL 时验证 MySQL；否则用本地 H2 保住确定性执行门禁。
    if datasource_id is None:
        skip("SQL SELECT", "没有可用 MySQL，且 H2 前置创建失败")
    else:
        try:
            data = api_post("/api/sql/execute", {
                "dataSourceId": datasource_id,
                "sql": "SELECT 1 AS test, 'hello' AS msg",
                "databaseName": database_name,
            })
            r = data["data"]
            rows = r.get("data", [])
            assert len(rows) == 1
            normalized_row = {str(key).lower(): value for key, value in rows[0].items()}
            assert normalized_row.get("test") == 1
            label = "MySQL SELECT" if mysql_available else "H2 SELECT"
            ok(label, f"{r.get('rowCount')} 行, {r.get('executionTime')}ms")
        except Exception as e:
            fail("SQL SELECT", e, mod)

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
    if datasource_id is None:
        skip("SQL 分页", "MySQL 服务器不可达")
        return
    try:
        page_sql = "SELECT 1 AS n UNION ALL SELECT 2 UNION ALL SELECT 3"
        data = api_post("/api/sql/execute/select", {
            "dataSourceId": datasource_id,
            "sql": page_sql,
            "databaseName": database_name,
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
            "dataSourceId": datasource_id,
            "sql": page_sql,
            "databaseName": database_name,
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
            "dataSourceId": datasource_id,
            "sql": page_sql,
            "databaseName": database_name,
        })
        r_cnt = data_cnt["data"]
        assert r_cnt.get("totalRows") == 3 and r_cnt.get("totalState") == "exact", \
            f"/api/sql/count 期望 (3, exact), got ({r_cnt.get('totalRows')}, {r_cnt.get('totalState')})"

        ok("SQL pagination", "第一页不统计(unknown) / includeTotal 得 exact=3 / 独立 count 得 exact=3")
    except Exception as e:
        fail("SQL 分页", e, mod)

    # 4. SELECT-only 模式
    if datasource_id is None:
        skip("SELECT-only 模式", "MySQL 服务器不可达")
    else:
        try:
            data = api_post("/api/sql/execute/select", {
                "dataSourceId": datasource_id,
                "sql": "SELECT 1 AS only_select",
                "databaseName": database_name,
            })
            ok("SELECT-only 模式")
        except Exception as e:
            fail("SELECT-only 模式", e, mod)

    # 5. countOnly 模式
    if datasource_id is None:
        skip("countOnly 模式", "没有可用 SQL 数据源")
    else:
        try:
            data = api_post("/api/sql/execute", {
                "dataSourceId": datasource_id,
                "sql": "SELECT 1 UNION ALL SELECT 2",
                "databaseName": database_name,
                "countOnly": True,
            })
            ok("countOnly 模式")
        except Exception as e:
            fail("countOnly 模式", e, mod)

    if local_id:
        try:
            api_delete(f"/api/datasource/{local_id}")
        except Exception as e:
            fail("清理 SQL 门禁 H2 前置", e, mod)


if __name__ == "__main__":
    raise SystemExit(run_module("工作台 - SQL执行", test_all))
