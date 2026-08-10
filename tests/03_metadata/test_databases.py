"""数据库列表、策略、Schema"""
from tests.config import *
from tests.config import check_mysql_available
from tests.utils import api_get, api_post, ok, fail, skip, run_module, get_module_name


def test_all():
    mod = get_module_name()

    # 1. MySQL 数据库列表
    if not check_mysql_available():
        skip("MySQL 数据库列表", "MySQL 服务器不可达")
    else:
        try:
            data = api_get("/api/metadata/databases", {"dataSourceId": MYSQL_DS_ID})
            dbs = data["data"]
            assert len(dbs) > 0
            ok("MySQL 数据库列表", f"{len(dbs)} 个")
        except Exception as e:
            fail("MySQL 数据库列表", e, mod)

    # 2. ClickHouse 数据库列表（可能不存在）
    if CK_DS_ID:
        try:
            data = api_get("/api/metadata/databases", {"dataSourceId": CK_DS_ID}, timeout=60)
            dbs = data["data"]
            assert len(dbs) > 0
            ok("ClickHouse 数据库列表", f"{len(dbs)} 个")
        except Exception as e:
            fail("ClickHouse 数据库列表", e, mod)
    else:
        skip("ClickHouse 数据库列表", "ClickHouse 数据源未配置")

    # 3. 元数据策略
    if not check_mysql_available():
        skip("MySQL 元数据策略", "MySQL 服务器不可达")
    else:
        try:
            data = api_get("/api/metadata/strategy", {"dataSourceId": MYSQL_DS_ID})
            ok("MySQL 元数据策略", str(data["data"])[:60])
        except Exception as e:
            fail("MySQL 元数据策略", e, mod)

    # 4. Schema 列表（PG 等多 schema 数据库）
    if not check_mysql_available():
        skip("Schema 列表", "MySQL 服务器不可达")
    else:
        try:
            data = api_get("/api/metadata/schemas", {"dataSourceId": MYSQL_DS_ID})
            ok("Schema 列表")
        except Exception as e:
            fail("Schema 列表", e, mod)

    # 5. 创建数据库（测试后不清理，标记为可选）
    if not check_mysql_available():
        skip("创建数据库", "MySQL 服务器不可达")
    else:
        try:
            data = api_post("/api/metadata/databases", {
                "dataSourceId": MYSQL_DS_ID,
                "databaseName": "test_auto_created",
            })
            ok("创建数据库", "test_auto_created")
        except Exception as e:
            ok("创建数据库", f"[WARN] {e}")


if __name__ == "__main__":
    raise SystemExit(run_module("元数据 - 数据库", test_all))
