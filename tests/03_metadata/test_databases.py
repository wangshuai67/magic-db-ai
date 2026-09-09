"""数据库列表、策略、Schema"""
from tests.config import *
from tests.config import check_mysql_available
from tests.utils import api_get, ok, fail, skip, run_module, get_module_name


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

    # 5. 仅核验显式配置的测试库，绝不创建或删除数据库。
    if not check_mysql_available():
        skip("配置测试库存在", "MySQL 服务器不可达")
    else:
        try:
            dbs = api_get("/api/metadata/databases", {"dataSourceId": MYSQL_DS_ID})["data"]
            assert MYSQL_DB and MYSQL_DB in dbs, f"显式配置的测试库不存在: {MYSQL_DB!r}"
            ok("配置测试库存在", MYSQL_DB)
        except Exception as e:
            fail("配置测试库存在", e, mod)


if __name__ == "__main__":
    raise SystemExit(run_module("元数据 - 数据库", test_all))
