"""表列表、视图、函数、存储过程、触发器"""
from tests.config import *
from tests.config import check_mysql_available, get_mysql_ds_id
from tests.utils import api_get, api_post, ok, fail, skip, run_module, get_module_name


def _find_user_db(ds_id):
    """找到第一个有表的用户库"""
    data = api_get("/api/metadata/databases", {"dataSourceId": ds_id})
    sys_dbs = {"information_schema", "performance_schema", "sys", "mysql",
               "INFORMATION_SCHEMA", "default", "system"}
    for db in data["data"]:
        if db in sys_dbs:
            continue
        t = api_get("/api/metadata/tables", {"dataSourceId": ds_id, "databaseName": db})
        if t["data"]:
            return db
    return None


def _ensure_test_db(ds_id):
    """确保存在一个测试库（含表），返回库名"""
    db = _find_user_db(ds_id)
    if db:
        return db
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
            return None
    # 创建测试表
    try:
        api_post("/api/sql/execute", {
            "dataSourceId": ds_id,
            "databaseName": TEST_DB,
            "sql": f"CREATE TABLE IF NOT EXISTS _test_table (id INT PRIMARY KEY AUTO_INCREMENT, name VARCHAR(50))"
        })
    except Exception:
        pass
    return TEST_DB


def _scalar(ds_id, db, sql):
    """取一个标量真值。取不到返回 None（不让真值查询失败去掩盖被测接口的问题）"""
    try:
        resp = api_post("/api/sql/execute", {
            "dataSourceId": ds_id, "databaseName": db, "sql": sql
        })
        rows = (resp.get("data") or {}).get("data") or []
        if not rows:
            return None
        return int(list(rows[0].values())[0])
    except Exception:
        return None


def _assert_object_list(ds_id, db, endpoint, truth_sql, label, mod):
    """
    比对元数据接口与 information_schema 真值。

    这里必须拿真值对账：原实现只调接口、丢弃返回值，data:[] 也算通过，
    等于「无法区分该库没有这类对象」和「接口坏了」。
    """
    try:
        data = api_get(endpoint, {"dataSourceId": ds_id, "databaseName": db})
        listed = data["data"]
        assert isinstance(listed, list), f"{endpoint} 应返回数组，实际 {type(listed).__name__}"

        expected = _scalar(ds_id, db, truth_sql)
        if expected is None:
            ok(label, f"{db}: {len(listed)} 个（真值查询不可用，仅校验类型）")
            return

        assert len(listed) == expected, (
            f"{endpoint} 返回 {len(listed)} 个，information_schema 实际 {expected} 个"
        )
        ok(label, f"{db}: {len(listed)} 个（与真值一致）")
    except Exception as e:
        fail(label, e, mod)


def test_all():
    mod = get_module_name()

    # MySQL
    if not check_mysql_available():
        for name in ["MySQL 表列表", "MySQL 视图", "MySQL 函数", "MySQL 存储过程", "MySQL 触发器"]:
            skip(name, "MySQL 服务器不可达")
    else:
        # check_mysql_available() 可能已把失效的数据源切换掉，必须重新取实时 ID，
        # 否则这里用的仍是星号导入那一刻的旧值。
        ds_id = get_mysql_ds_id()
        mysql_db = _ensure_test_db(ds_id)
        if mysql_db:
            # 1. 表列表
            try:
                data = api_get("/api/metadata/tables", {"dataSourceId": ds_id, "databaseName": mysql_db})
                tables = data["data"]
                assert len(tables) > 0
                ok("MySQL 表列表", f"{mysql_db}: {len(tables)} 个")
            except Exception as e:
                fail("MySQL 表列表", e, mod)

            # 2. 视图
            _assert_object_list(
                ds_id, mysql_db, "/api/metadata/views",
                f"SELECT COUNT(*) AS c FROM information_schema.VIEWS "
                f"WHERE TABLE_SCHEMA = '{mysql_db}'",
                "MySQL 视图列表", mod)

            # 3. 函数
            _assert_object_list(
                ds_id, mysql_db, "/api/metadata/functions",
                f"SELECT COUNT(*) AS c FROM information_schema.ROUTINES "
                f"WHERE ROUTINE_SCHEMA = '{mysql_db}' AND ROUTINE_TYPE = 'FUNCTION'",
                "MySQL 函数列表", mod)

            # 4. 存储过程
            _assert_object_list(
                ds_id, mysql_db, "/api/metadata/procedures",
                f"SELECT COUNT(*) AS c FROM information_schema.ROUTINES "
                f"WHERE ROUTINE_SCHEMA = '{mysql_db}' AND ROUTINE_TYPE = 'PROCEDURE'",
                "MySQL 存储过程列表", mod)

            # 5. 触发器
            _assert_object_list(
                ds_id, mysql_db, "/api/metadata/triggers",
                f"SELECT COUNT(*) AS c FROM information_schema.TRIGGERS "
                f"WHERE EVENT_OBJECT_SCHEMA = '{mysql_db}'",
                "MySQL 触发器列表", mod)
        else:
            for name in ["MySQL 表列表", "MySQL 视图", "MySQL 函数", "MySQL 存储过程", "MySQL 触发器"]:
                fail(name, "未找到有表的用户库", mod)

    # ClickHouse（可能不存在）
    if CK_DS_ID:
        try:
            data = api_get("/api/metadata/tables", {"dataSourceId": CK_DS_ID, "databaseName": "system"}, timeout=60)
            tables = data["data"]
            assert len(tables) > 0
            ok("ClickHouse 表列表", f"system: {len(tables)} 个")
        except Exception as e:
            fail("ClickHouse 表列表", e, mod)
    else:
        skip("ClickHouse 表列表", "ClickHouse 数据源未配置")


if __name__ == "__main__":
    raise SystemExit(run_module("元数据 - 表/视图", test_all))
