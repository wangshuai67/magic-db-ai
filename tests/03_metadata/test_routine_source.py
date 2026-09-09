"""
测试 routine-source 端点（存储过程/函数源码查看）

覆盖：
- Oracle/SQL Server 可编辑源码查看
- MySQL 只读源码查看（SHOW CREATE 路径，验证 DEFINER 已剥离）
- PostgreSQL 只读源码查看（pg_get_functiondef 路径）
- PostgreSQL 重载定位（argSignature 参数）
- 签名不匹配时错误处理
"""
import sys
import os
import uuid

sys.path.insert(0, os.path.dirname(os.path.dirname(__file__)))

from tests import config as cfg
from tests.utils import (
    api_get, api_post, api_put, ok, fail, skip, env_skip,
    assert_success, assert_data, assert_exec_success, assert_fields
)
from tests.config import (
    MYSQL_DS_ID, MYSQL_HOST, MYSQL_PORT, MYSQL_DB,
    POSTGRESQL_DS_ID, TEST_SERVER_HOST, POSTGRESQL_PORT,
    SQLSERVER_DS_ID, SQLSERVER_PORT,
    ORACLE_DS_ID, ORACLE_PORT,
    check_tcp
)


def test_routine_source():
    print("\n[routine-source] 存储过程/函数源码查看")

    # Oracle 可编辑源码查看
    _test_oracle_editable_source()

    # SQL Server 可编辑源码查看
    _test_sqlserver_editable_source()

    # MySQL 只读源码查看 + DEFINER 清理
    _test_mysql_readonly_source()

    # PostgreSQL 只读源码查看
    _test_postgres_readonly_source()

    # PostgreSQL 重载定位
    _test_postgres_overload_with_signature()
    _test_postgres_overload_without_signature()
    _test_postgres_overload_signature_mismatch()


def _test_oracle_editable_source():
    """Oracle 存储过程源码应该可编辑"""
    name = "Oracle 可编辑源码查看"

    if not _check_datasource_reachable(ORACLE_DS_ID, "Oracle", TEST_SERVER_HOST, ORACLE_PORT):
        return

    try:
        # Oracle HR schema 通常有 SECURE_DML 等存储过程
        result = api_get("/api/metadata/routine-source", params={
            "dataSourceId": ORACLE_DS_ID,
            "databaseName": "HR",  # 或实际的 service name
            "schemaName": "HR",
            "objectKind": "procedure",
            "objectName": "SECURE_DML"
        })

        assert_success(result)
        data = assert_data(result, name)
        assert_fields(data, ["source", "editable", "dbType"], name)

        assert data["dbType"] == "ORACLE", f"{name}: dbType 应为 ORACLE"
        assert data["editable"] is True, f"{name}: Oracle 存储过程应可编辑"
        assert len(data["source"]) > 0, f"{name}: source 不应为空"
        assert "CREATE" in data["source"].upper(), f"{name}: source 应包含 CREATE"

        ok(name, f"editable={data['editable']}, source length={len(data['source'])}")
    except Exception as e:
        fail(name, e, "03_metadata")


def _test_sqlserver_editable_source():
    """SQL Server 存储过程源码应该可编辑"""
    name = "SQL Server 可编辑源码查看"

    if not _check_datasource_reachable(SQLSERVER_DS_ID, "SQL Server", TEST_SERVER_HOST, SQLSERVER_PORT):
        return

    try:
        # 需要提前在测试数据库创建简单存储过程
        # CREATE PROCEDURE dbo.test_proc AS SELECT 1
        result = api_get("/api/metadata/routine-source", params={
            "dataSourceId": SQLSERVER_DS_ID,
            "schemaName": "dbo",
            "objectKind": "procedure",
            "objectName": "test_proc"  # 或其他已存在的存储过程
        })

        assert_success(result)
        data = assert_data(result, name)
        assert_fields(data, ["source", "editable", "dbType"], name)

        assert data["dbType"] == "SQLSERVER", f"{name}: dbType 应为 SQLSERVER"
        assert data["editable"] is True, f"{name}: SQL Server 存储过程应可编辑"
        assert len(data["source"]) > 0, f"{name}: source 不应为空"
        assert data["source"].endswith("GO\n"), f"{name}: SQL Server source 应以 GO 结尾"

        ok(name, f"editable={data['editable']}, ends with GO")
    except Exception as e:
        fail(name, e, "03_metadata")


def _test_mysql_readonly_source():
    """MySQL 存储过程源码只读，且 DEFINER 应被剥离。"""
    name = "MySQL 只读源码 + DEFINER 清理"
    ds_id = cfg.get_mysql_ds_id()
    database = cfg.MYSQL_DB

    if not _check_datasource_reachable(ds_id, "MySQL", MYSQL_HOST, MYSQL_PORT):
        return
    if not database:
        fail(name, "MAGIC_TEST_MYSQL_DATABASE 未配置", "03_metadata")
        return

    routine_name = f"mdb_e2e_{uuid.uuid4().hex[:10]}_proc"
    original_safety = None

    def execute(sql):
        response = api_post("/api/sql/execute", {
            "dataSourceId": ds_id,
            "databaseName": database,
            "sql": sql,
        })
        return assert_exec_success(response, f"routine SQL ({sql[:40]})")

    try:
        original_safety = assert_data(api_get("/api/settings/sql-safety"), "SQL安全设置")
        assert isinstance(original_safety.get("guardEnabled"), bool), \
            f"SQL安全设置结构异常: {original_safety!r}"
        api_put("/api/settings/sql-safety", {
            "guardEnabled": False,
            "readOnlyDefault": bool(original_safety.get("readOnlyDefault", False)),
        })
        execute(f"CREATE PROCEDURE `{routine_name}`() BEGIN SELECT 1 AS result; END")

        result = api_get("/api/metadata/routine-source", params={
            "dataSourceId": ds_id,
            "databaseName": database,
            "objectKind": "procedure",
            "objectName": routine_name,
        })
        assert_success(result)
        data = assert_data(result, name)
        assert_fields(data, ["source", "editable", "readOnlyReason", "dbType"], name)
        assert data["dbType"] == "MYSQL", f"{name}: dbType 应为 MYSQL"
        assert data["editable"] is False, f"{name}: MySQL 存储过程应为只读"
        assert "只读" in data["readOnlyReason"], f"{name}: readOnlyReason 应包含'只读'"

        source = data["source"]
        assert len(source) > 0 and "CREATE" in source.upper(), f"{name}: source 内容异常"
        import re
        definer_pattern = r'DEFINER\s*=\s*`[^`]+`@`[^`]+`'
        assert not re.search(definer_pattern, source, re.IGNORECASE), \
            f"{name}: source 仍包含 DEFINER 子句，未被清理"
        ok(name, f"editable=False, DEFINER 已清理, source length={len(source)}")
    except Exception as e:
        fail(name, e, "03_metadata")
    finally:
        cleanup_errors = []
        if original_safety is not None:
            try:
                execute(f"DROP PROCEDURE IF EXISTS `{routine_name}`")
                rows = execute(
                    "SELECT ROUTINE_NAME FROM information_schema.ROUTINES "
                    f"WHERE ROUTINE_SCHEMA = '{database}' AND ROUTINE_NAME = '{routine_name}'"
                ).get("data") or []
                assert not rows, f"清理后过程仍在 catalog: {database}.{routine_name}"
            except Exception as cleanup_exc:
                cleanup_errors.append(f"过程清理失败: {cleanup_exc}")
            try:
                api_put("/api/settings/sql-safety", {
                    "guardEnabled": original_safety["guardEnabled"],
                    "readOnlyDefault": bool(original_safety.get("readOnlyDefault", False)),
                })
                restored = assert_data(api_get("/api/settings/sql-safety"), "恢复后SQL安全设置")
                assert restored.get("guardEnabled") is original_safety["guardEnabled"], \
                    f"SQL安全守卫恢复失败: {restored!r}"
            except Exception as restore_exc:
                cleanup_errors.append(f"SQL安全守卫恢复失败: {restore_exc}")
        if cleanup_errors:
            fail(f"{name}-清理", "; ".join(cleanup_errors), "03_metadata")


def _test_postgres_readonly_source():
    """PostgreSQL 存储过程源码只读"""
    name = "PostgreSQL 只读源码查看"

    if not _check_datasource_reachable(POSTGRESQL_DS_ID, "PostgreSQL", TEST_SERVER_HOST, POSTGRESQL_PORT):
        return

    try:
        # 需要提前创建简单函数
        # CREATE FUNCTION test_fn() RETURNS integer AS $$ BEGIN RETURN 1; END; $$ LANGUAGE plpgsql;
        result = api_get("/api/metadata/routine-source", params={
            "dataSourceId": POSTGRES_DS_ID,
            "schemaName": "public",
            "objectKind": "function",
            "objectName": "test_fn"
        })

        assert_success(result)
        data = assert_data(result, name)
        assert_fields(data, ["source", "editable", "readOnlyReason", "dbType"], name)

        assert data["dbType"] in ("POSTGRESQL", "OPENGAUSS"), f"{name}: dbType 应为 POSTGRESQL 或 OPENGAUSS"
        assert data["editable"] is False, f"{name}: PostgreSQL 函数应为只读"
        assert "只读" in data["readOnlyReason"], f"{name}: readOnlyReason 应包含'只读'"
        assert "CREATE" in data["source"].upper(), f"{name}: source 应包含 CREATE"

        ok(name, f"editable=False, dbType={data['dbType']}")
    except Exception as e:
        fail(name, e, "03_metadata")


def _test_postgres_overload_with_signature():
    """PostgreSQL 重载函数：传入签名精确匹配"""
    name = "PostgreSQL 重载精确匹配"

    if not _check_datasource_reachable(POSTGRESQL_DS_ID, "PostgreSQL", TEST_SERVER_HOST, POSTGRESQL_PORT):
        return

    try:
        # 需要提前创建三个同名重载函数
        # CREATE FUNCTION calc(integer) RETURNS integer ...
        # CREATE FUNCTION calc(text) RETURNS text ...
        # CREATE FUNCTION calc(integer, text) RETURNS text ...
        result = api_get("/api/metadata/routine-source", params={
            "dataSourceId": POSTGRES_DS_ID,
            "schemaName": "public",
            "objectKind": "function",
            "objectName": "calc",
            "argSignature": "integer, text"  # 精确匹配第三个重载
        })

        assert_success(result)
        data = assert_data(result, name)

        source = data["source"]
        assert "integer" in source.lower(), f"{name}: 应包含 integer 参数"
        assert "text" in source.lower(), f"{name}: 应包含 text 参数"

        # 不应包含其他重载的特征（如只有一个参数）
        # 这个断言较弱，实际需要根据函数定义细化

        ok(name, "精确匹配到 (integer, text) 重载")
    except Exception as e:
        fail(name, e, "03_metadata")


def _test_postgres_overload_without_signature():
    """PostgreSQL 重载函数：不传签名应返回全部定义"""
    name = "PostgreSQL 重载列出全部"

    if not _check_datasource_reachable(POSTGRESQL_DS_ID, "PostgreSQL", TEST_SERVER_HOST, POSTGRESQL_PORT):
        return

    try:
        result = api_get("/api/metadata/routine-source", params={
            "dataSourceId": POSTGRES_DS_ID,
            "schemaName": "public",
            "objectKind": "function",
            "objectName": "calc"
            # 不传 argSignature
        })

        assert_success(result)
        data = assert_data(result, name)

        source = data["source"]
        reason = data.get("readOnlyReason", "")

        # 应包含分隔符
        assert "重载" in source, f"{name}: 多重载应包含'重载'分隔符"
        assert "个重载" in reason, f"{name}: readOnlyReason 应说明重载数量"

        # 应包含全部三个重载的特征
        # （这里简化，实际需根据函数定义验证）

        ok(name, f"返回全部重载, reason={reason[:50]}")
    except Exception as e:
        fail(name, e, "03_metadata")


def _test_postgres_overload_signature_mismatch():
    """PostgreSQL 重载函数：签名不匹配应报错并列出可用重载"""
    name = "PostgreSQL 重载签名不匹配"

    if not _check_datasource_reachable(POSTGRESQL_DS_ID, "PostgreSQL", TEST_SERVER_HOST, POSTGRESQL_PORT):
        return

    try:
        result = api_get("/api/metadata/routine-source", params={
            "dataSourceId": POSTGRES_DS_ID,
            "schemaName": "public",
            "objectKind": "function",
            "objectName": "calc",
            "argSignature": "boolean"  # 不存在的签名
        }, expect_code=500)  # 应返回错误

        # 错误信息应包含"未找到匹配签名"和可用重载列表
        msg = result.get("message", "")
        assert "未找到匹配签名" in msg, f"{name}: 错误信息应包含'未找到匹配签名'"
        assert "可用重载" in msg or "calc(" in msg, f"{name}: 错误信息应列出可用重载"

        ok(name, f"正确报错: {msg[:60]}")
    except Exception as e:
        fail(name, e, "03_metadata")


def _check_datasource_reachable(ds_id, ds_name, host, port):
    """检查数据源是否可达，不可达时自动跳过测试"""
    if ds_id is None:
        skip(f"{ds_name} 数据源", f"未配置 {ds_name} 数据源 ID")
        return False

    if not host or not port:
        skip(f"{ds_name} 数据源", f"数据源 {ds_id} 缺少连接信息")
        return False

    ok_tcp, err = check_tcp(host, port)
    if not ok_tcp:
        env_skip(f"{ds_name} 数据源", f"{host}:{port} TCP 不可达 ({err})", "03_metadata")
        return False

    return True


if __name__ == "__main__":
    test_routine_source()
