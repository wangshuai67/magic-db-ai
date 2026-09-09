"""表详情（列、索引、外键）"""
from tests import config as cfg
from tests.config import *
from tests.config import check_mysql_available, get_mysql_ds_id
from tests.utils import api_get, ok, fail, skip, run_module, get_module_name


def _find_table(ds_id, db_name):
    data = api_get("/api/metadata/tables", {"dataSourceId": ds_id, "databaseName": db_name})
    tables = data["data"]
    return tables[0] if tables else None


def _ensure_test_db(ds_id):
    """只使用显式配置的测试库和既有表；绝不创建数据库或固定名兜底表。"""
    db = cfg.MYSQL_DB
    if not db:
        return None, None
    return db, _find_table(ds_id, db)


def test_all():
    mod = get_module_name()

    # MySQL
    if not check_mysql_available():
        skip("MySQL 表详情", "MySQL 服务器不可达")
    else:
        try:
            ds_id = get_mysql_ds_id()
            db, table = _ensure_test_db(ds_id)
            if db and table:
                detail = api_get("/api/metadata/table-detail", {
                    "dataSourceId": ds_id, "databaseName": db, "tableName": table,
                })
                d = detail["data"]
                cols = d.get("columns", [])
                assert len(cols) > 0
                assert "columnName" in cols[0]
                assert "dataType" in cols[0]
                ok("MySQL 表详情", f"{table}: {len(cols)} 列")
            else:
                fail("MySQL 表详情", f"配置库 {cfg.MYSQL_DB!r} 中没有可测试表", mod)
        except Exception as e:
            fail("MySQL 表详情", e, mod)

    # ClickHouse（可能不存在）
    if CK_DS_ID:
        try:
            table = _find_table(CK_DS_ID, "system")
            if table:
                detail = api_get("/api/metadata/table-detail", {
                    "dataSourceId": CK_DS_ID, "databaseName": "system", "tableName": table,
                }, timeout=60)
                d = detail["data"]
                cols = d.get("columns", [])
                assert len(cols) > 0
                ok("ClickHouse 表详情", f"{table}: {len(cols)} 列")
            else:
                fail("ClickHouse 表详情", "无表可查", mod)
        except Exception as e:
            fail("ClickHouse 表详情", e, mod)
    else:
        skip("ClickHouse 表详情", "ClickHouse 数据源未配置")


if __name__ == "__main__":
    raise SystemExit(run_module("元数据 - 表详情", test_all))
