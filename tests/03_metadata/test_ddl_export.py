"""DDL 导出（单表/对象/全库）"""
import uuid

from tests import config as cfg
from tests.config import *
from tests.config import check_mysql_available, get_mysql_ds_id
from tests.utils import (
    api_get, api_post, assert_exec_success, ok, fail, skip, run_module, get_module_name,
)


def _find_table(ds_id, db_name):
    data = api_get("/api/metadata/tables", {"dataSourceId": ds_id, "databaseName": db_name})
    tables = data["data"]
    return tables[0] if tables else None


def _exec_sql(ds_id, db_name, sql):
    # 必须校验内层 success：外层 code=200 不代表 SQL 真的执行成功，
    # 建表/建视图这类写操作没有结果集可断言，只看外层就是假绿。详见 assert_exec_success。
    resp = api_post("/api/sql/execute", {
        "dataSourceId": ds_id, "databaseName": db_name, "sql": sql,
    })
    assert_exec_success(resp, name=f"执行 SQL ({str(sql)[:40]})")
    return resp


def test_all():
    mod = get_module_name()

    # 找 MySQL 用户库和表
    if not check_mysql_available():
        skip("单表 DDL", "MySQL 服务器不可达")
        skip("全库 DDL", "MySQL 服务器不可达")
        skip("对象 DDL", "MySQL 服务器不可达")
        return

    ds_id = get_mysql_ds_id()
    dbs = api_get("/api/metadata/databases", {"dataSourceId": ds_id})["data"]
    db = cfg.MYSQL_DB if cfg.MYSQL_DB in dbs else None

    # 1. 单表 DDL
    if db:
        table = _find_table(ds_id, db)
        if table:
            try:
                data = api_get("/api/metadata/ddl/table", {
                    "dataSourceId": ds_id, "databaseName": db, "tableName": table,
                })
                ddl = data["data"]
                assert ddl and len(str(ddl)) > 0
                ok("单表 DDL", f"{table}: {len(str(ddl))} 字符")
            except Exception as e:
                fail("单表 DDL", e, mod)
        else:
            skip("单表 DDL", "配置库无表")
    else:
        skip("单表 DDL", "显式配置的 MySQL 测试库不存在")

    # 2. 全库 DDL
    if db:
        try:
            data = api_get("/api/metadata/ddl/database", {
                "dataSourceId": ds_id, "databaseName": db,
            })
            ddl = data["data"]
            assert ddl and len(str(ddl)) > 0, "全库 DDL 内容为空"
            ok("全库 DDL", f"{db}: {len(str(ddl))} 字符")
        except Exception as e:
            fail("全库 DDL", e, mod)
    else:
        skip("全库 DDL", "显式配置的 MySQL 测试库不存在")

    # 3. 对象 DDL（唯一视图 -> 导出 -> 清理 -> catalog 零残留）
    if not db:
        skip("对象 DDL", "显式配置的 MySQL 测试库不存在")
        return
    view_name = f"mdb_e2e_{uuid.uuid4().hex[:10]}_ddl_view"
    try:
        _exec_sql(ds_id, db, f"CREATE VIEW `{view_name}` AS SELECT 1 AS id")
        data = api_get("/api/metadata/ddl/object", {
            "dataSourceId": ds_id, "databaseName": db,
            "objectKind": "VIEW", "objectName": view_name,
        })
        ddl = str(data["data"] or "")
        assert view_name in ddl, f"导出的视图 DDL 中未包含视图名 {view_name}: {ddl[:200]}"
        ok("对象 DDL", f"VIEW {view_name}: {len(ddl)} 字符")
    except Exception as e:
        fail("对象 DDL", e, mod)
    finally:
        try:
            _exec_sql(ds_id, db, f"DROP VIEW IF EXISTS `{view_name}`")
            views = api_get("/api/metadata/views", {
                "dataSourceId": ds_id, "databaseName": db,
            }).get("data") or []
            assert view_name not in views, f"清理后视图仍在 catalog: {view_name}"
        except Exception as cleanup_exc:
            fail("对象 DDL 清理", cleanup_exc, mod)


if __name__ == "__main__":
    raise SystemExit(run_module("元数据 - DDL导出", test_all))
