"""表详情（列、索引、外键）"""
from tests.config import *
from tests.config import check_mysql_available
from tests.utils import api_get, api_post, ok, fail, skip, run_module, get_module_name


def _find_table(ds_id, db_name):
    data = api_get("/api/metadata/tables", {"dataSourceId": ds_id, "databaseName": db_name})
    tables = data["data"]
    return tables[0] if tables else None


def _ensure_test_db(ds_id):
    """确保存在一个测试库（含表），返回库名"""
    sys_dbs = {"information_schema", "performance_schema", "sys", "mysql",
               "INFORMATION_SCHEMA", "default", "system"}
    try:
        data = api_get("/api/metadata/databases", {"dataSourceId": ds_id})
        for db in data["data"]:
            if db in sys_dbs:
                continue
            table = _find_table(ds_id, db)
            if table:
                return db, table
    except Exception:
        pass
    # 创建测试库
    TEST_DB = "test_auto_created"
    try:
        api_post("/api/sql/execute", {
            "dataSourceId": ds_id,
            "databaseName": "mysql",
            "sql": f"CREATE DATABASE IF NOT EXISTS {TEST_DB}"
        })
    except Exception:
        try:
            api_post("/api/sql/execute", {
                "dataSourceId": ds_id,
                "databaseName": "information_schema",
                "sql": f"CREATE DATABASE IF NOT EXISTS {TEST_DB}"
            })
        except Exception:
            return None, None
    # 创建测试表
    try:
        api_post("/api/sql/execute", {
            "dataSourceId": ds_id,
            "databaseName": TEST_DB,
            "sql": f"CREATE TABLE IF NOT EXISTS _test_table (id INT PRIMARY KEY AUTO_INCREMENT, name VARCHAR(50))"
        })
    except Exception:
        pass
    return TEST_DB, "_test_table"


def test_all():
    mod = get_module_name()

    # MySQL
    if not check_mysql_available():
        skip("MySQL 表详情", "MySQL 服务器不可达")
    else:
        try:
            db, table = _ensure_test_db(MYSQL_DS_ID)
            if db and table:
                detail = api_get("/api/metadata/table-detail", {
                    "dataSourceId": MYSQL_DS_ID, "databaseName": db, "tableName": table,
                })
                d = detail["data"]
                cols = d.get("columns", [])
                assert len(cols) > 0
                assert "columnName" in cols[0]
                assert "dataType" in cols[0]
                ok("MySQL 表详情", f"{table}: {len(cols)} 列")
            else:
                fail("MySQL 表详情", "无法获取或创建测试库", mod)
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
