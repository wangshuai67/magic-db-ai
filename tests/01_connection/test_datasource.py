"""数据源 CRUD + 连通性 + 数据库类型列表"""
from tests.config import *
from tests.config import check_mysql_available
from tests.utils import api_get, api_post, ok, fail, skip, run_module, get_module_name


def test_all():
    mod = get_module_name()

    # 1. 数据源列表
    #
    # 列表非空是产品契约（内置 SQLite 示例库始终存在），MySQL 是否在列表里不是：
    # MYSQL_DS_ID 只是 office/home 环境的 fixture 约定，换机器或 H2 元数据重建后
    # 这条数据源可能根本没导入。以前这里无条件断言 MySQL 在列表中，
    # 在只有 SQLite 的干净环境上会报 “未找到 MySQL id=174” —— 那是 fixture 缺失，
    # 不是产品缺陷，且下面第 2/3 步本来就用 check_mysql_available() 做了环境跳过。
    ds_list = []
    try:
        data = api_get("/api/datasource/list")
        ds_list = data["data"]
        assert len(ds_list) > 0, "数据源列表为空"
        ok("数据源列表", f"共 {len(ds_list)} 个")
    except Exception as e:
        fail("数据源列表", e, mod)

    ds_ids = [ds["id"] for ds in ds_list]
    if MYSQL_DS_ID in ds_ids:
        ok("MySQL 数据源已导入", f"id={MYSQL_DS_ID}")
    else:
        skip("MySQL 数据源已导入", f"[ENV] 本环境未导入 MySQL fixture id={MYSQL_DS_ID}")

    # 2. MySQL 详情
    if not check_mysql_available():
        skip("MySQL 数据源详情", "MySQL 服务器不可达")
    else:
        try:
            data = api_get(f"/api/datasource/{MYSQL_DS_ID}")
            ds = data["data"]
            assert ds["dbType"].upper() == "MYSQL"
            assert ds["host"] == MYSQL_HOST
            assert ds["port"] == MYSQL_PORT
            ok("MySQL 数据源详情", f"{ds['host']}:{ds['port']}")
        except Exception as e:
            fail("MySQL 数据源详情", e, mod)

    # 3. ClickHouse 详情（可能不存在）
    if CK_DS_ID:
        try:
            data = api_get(f"/api/datasource/{CK_DS_ID}")
            ds = data["data"]
            assert ds["dbType"].upper() == "CLICKHOUSE"
            ok("ClickHouse 数据源详情", f"{ds['host']}:{ds['port']}")
        except Exception as e:
            fail("ClickHouse 数据源详情", e, mod)
    else:
        skip("ClickHouse 数据源详情", "ClickHouse 数据源未配置")

    # 4. MySQL 连通性
    if not check_mysql_available():
        skip("MySQL 连通性测试", "MySQL 服务器不可达")
    else:
        try:
            data = api_post(f"/api/datasource/{MYSQL_DS_ID}/test")
            assert data["data"] is True, "MySQL 连接失败"
            ok("MySQL 连通性测试")
        except Exception as e:
            fail("MySQL 连通性测试", e, mod)

    # 5. ClickHouse 连通性（可能不存在）
    if CK_DS_ID:
        try:
            data = api_post(f"/api/datasource/{CK_DS_ID}/test", timeout=60)
            assert data["data"] is True, "ClickHouse 连接失败"
            ok("ClickHouse 连通性测试")
        except Exception as e:
            fail("ClickHouse 连通性测试", e, mod)
    else:
        skip("ClickHouse 连通性测试", "ClickHouse 数据源未配置")

    # 6. 数据库类型列表
    try:
        data = api_get("/api/db-types")
        types = data["data"]
        assert len(types) > 0, "数据库类型列表为空"
        names = {str(item.get("name", "")).upper() for item in types}
        expected = {
            "IOTDB", "CLOUDBERRY", "SELECTDB", "KWDB", "GOLDENDB", "TDSQL",
            "POLARDB", "GREATSQL", "QUESTDB", "MANTICORE", "TRINO", "SPARK",
        }
        missing = sorted(expected - names)
        assert not missing, f"数据库类型列表缺少 P0/P1 类型: {missing}"
        ok("数据库类型列表", f"{len(types)} 种，P0/P1 12 类合同完整")
    except Exception as e:
        fail("数据库类型列表", e, mod)

    # 7. 免保存连接测试：使用内存 H2，避免外部 MySQL 凭据漂移造成假失败。
    try:
        data = api_post("/api/datasource/test", {
            "name": "unsaved_h2_connection_test",
            "dbType": "H2",
            "host": "localhost",
            "port": 0,
            "databaseName": "unsaved_h2_connection_test",
            "username": "sa",
            "password": "",
            "url": "jdbc:h2:mem:unsaved_h2_connection_test;DB_CLOSE_DELAY=-1",
        })
        assert data.get("data") is True, f"免保存 H2 连接失败: {data}"
        ok("免保存连接测试", "H2 内存库真实连接成功")
    except Exception as e:
        fail("免保存连接测试", e, mod)


if __name__ == "__main__":
    raise SystemExit(run_module("连接管理 - 数据源", test_all))
