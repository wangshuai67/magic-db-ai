"""触发器删除 —— /api/metadata/trigger-table + 各方言 DROP TRIGGER 语法

为什么需要真库：前端单测只能钉 SQL 文本和参数槽位，钉不出「这条 SQL 在真库上能不能跑」。
本模块在真 PG / MySQL / SQL Server 上验三件事：

  1. trigger-table 端点能查出触发器所属表；
  2. PG 的 DROP TRIGGER 必须带 ON <table>，且触发器名**不能**带 schema 限定
     —— `DROP TRIGGER "public"."trg" ON "public"."t"` 会报 syntax error at or near "."；
  3. MySQL / SQL Server 的 DROP TRIGGER 只要限定名，不需要 ON。

单跑：py -3 -m tests.13_trigger_drop.test_trigger_drop
后端地址覆盖：MAGIC_TEST_BASE_URL（默认 tests.config.BASE_URL）
"""
import os

from tests import utils
from tests.config import (
    TEST_SERVER_HOST, MYSQL_PORT, MYSQL_DB, MYSQL_USER, MYSQL_PASS,
    POSTGRESQL_PORT, POSTGRESQL_USER, POSTGRESQL_PASS,
    SQLSERVER_PORT, SQLSERVER_USER, SQLSERVER_PASS,
)
from tests.utils import api_get, api_post, api_put, ok, fail, skip, run_module, get_module_name

# 允许指向临时后端（例如验证新端点时另起的实例），不改全局默认值
_OVERRIDE = os.environ.get("MAGIC_TEST_BASE_URL")
if _OVERRIDE:
    utils.BASE_URL = _OVERRIDE

HOST = os.environ.get("MAGIC_TEST_TRIGGER_HOST", TEST_SERVER_HOST)

# 临时对象统一前缀，失败后好人工清理
TBL = "trigfix_orders"
TRG = "trg_trigfix_bi"

_DS_CACHE = {}


# ========== 底层封装 ==========

def _exec(ds_id, sql, database=None, schema=None):
    """执行 SQL，返回 (成功?, 消息)。

    外层 Result 成功不代表 SQL 成功：SQL 报错时 code 仍是 200，
    真正的成败在 data.success 里。
    """
    body = {"dataSourceId": ds_id, "sql": sql}
    if database:
        body["databaseName"] = database
    if schema:
        body["schemaName"] = schema
    try:
        data = (api_post("/api/sql/execute", body).get("data") or {})
    except Exception as e:
        return False, str(e)
    return bool(data.get("success")), str(data.get("message") or "")


def _ensure_ds(name, db_type, port, user, pwd, database):
    """按名字取或建数据源并测连通；不可用返回 None。"""
    if name in _DS_CACHE:
        return _DS_CACHE[name]
    ds_id = None
    try:
        for ds in (api_get("/api/datasource/list").get("data") or []):
            if ds.get("name") == name:
                ds_id = ds["id"]
                break
        if ds_id is None:
            created = api_post("/api/datasource", {
                "name": name, "dbType": db_type, "host": HOST, "port": port,
                "username": user, "password": pwd, "databaseName": database,
            }).get("data")
            ds_id = created.get("id") if isinstance(created, dict) else created
        if api_post(f"/api/datasource/{ds_id}/test").get("data") is not True:
            return None
    except Exception:
        return None
    _DS_CACHE[name] = ds_id
    return ds_id


def _endpoint_missing(ds_id):
    """后端是否缺 /metadata/trigger-table。缺失时 message 含「接口不存在」。"""
    try:
        api_get("/api/metadata/trigger-table",
                {"dataSourceId": ds_id, "triggerName": "__probe__"})
        return False
    except Exception as e:
        return "接口不存在" in str(e)


def _trigger_table(ds_id, trigger, database=None, schema=None):
    params = {"dataSourceId": ds_id, "triggerName": trigger}
    if database:
        params["databaseName"] = database
    if schema:
        params["schemaName"] = schema
    return api_get("/api/metadata/trigger-table", params).get("data")


# ========== PostgreSQL ==========

def _pg_setup(ds):
    _exec(ds, f"DROP TABLE IF EXISTS {TBL} CASCADE;", "postgres", "public")
    _exec(ds, f"CREATE TABLE {TBL} (id int primary key, amount numeric);", "postgres", "public")
    _exec(ds, "CREATE OR REPLACE FUNCTION trigfix_touch() RETURNS trigger AS $$\n"
              "BEGIN RETURN NEW; END; $$ LANGUAGE plpgsql;", "postgres", "public")
    return _exec(ds, f"CREATE TRIGGER {TRG} BEFORE INSERT ON {TBL}\n"
                     "FOR EACH ROW EXECUTE FUNCTION trigfix_touch();", "postgres", "public")


def _pg_cleanup(ds):
    _exec(ds, f"DROP TABLE IF EXISTS {TBL} CASCADE;", "postgres", "public")
    _exec(ds, "DROP FUNCTION IF EXISTS trigfix_touch();", "postgres", "public")


def _run_pg(mod):
    ds = _ensure_ds("trigfix-pg", "POSTGRESQL", POSTGRESQL_PORT,
                    POSTGRESQL_USER, POSTGRESQL_PASS, "postgres")
    if not ds:
        skip("PG 触发器删除", f"PostgreSQL {HOST}:{POSTGRESQL_PORT} 不可达")
        return
    if _endpoint_missing(ds):
        skip("PG 触发器删除", "后端无 /api/metadata/trigger-table（需重新构建）")
        return

    created, msg = _pg_setup(ds)
    if not created:
        _pg_cleanup(ds)
        fail("PG 建触发器", f"前置失败: {msg}", mod)
        return

    try:
        # 1. 端点查父表
        try:
            table = _trigger_table(ds, TRG, "postgres", "public")
            assert table == TBL, f"父表期望 {TBL}，实际 {table!r}"
            ok("PG trigger-table 查父表", f"{TRG} → {table}")
        except Exception as e:
            fail("PG trigger-table 查父表", e, mod)

        # 2. 触发器不存在时返回 null 而不是报错（前端据此提示并中止删除）
        try:
            missing = _trigger_table(ds, "no_such_trigger", "postgres", "public")
            assert missing is None, f"应返回 null，实际 {missing!r}"
            ok("PG trigger-table 缺失返回 null", "data=None")
        except Exception as e:
            fail("PG trigger-table 缺失返回 null", e, mod)

        # 3. 无 ON 子句 —— 修复前的形态，必须失败
        try:
            passed, m = _exec(ds, f'DROP TRIGGER IF EXISTS "public"."{TRG}";', "postgres", "public")
            assert not passed, "缺 ON 子句的 DROP 竟然成功，本用例前提失效"
            ok("PG DROP 无 ON 子句被拒", m[:60])
        except Exception as e:
            fail("PG DROP 无 ON 子句被拒", e, mod)

        # 4. 带 ON 但触发器名仍带 schema —— 我方修复中途踩过的坑，也必须失败
        try:
            passed, m = _exec(
                ds, f'DROP TRIGGER IF EXISTS "public"."{TRG}" ON "public"."{TBL}";', "postgres", "public")
            assert not passed, "schema 限定的触发器名竟然被接受"
            ok("PG DROP 触发器名带 schema 被拒", m[:60])
        except Exception as e:
            fail("PG DROP 触发器名带 schema 被拒", e, mod)

        # 5. 前端实际生成的形态：裸触发器名 + schema 限定的表 —— 必须成功并真的删掉
        try:
            passed, m = _exec(
                ds, f'DROP TRIGGER IF EXISTS "{TRG}" ON "public"."{TBL}";', "postgres", "public")
            assert passed, f"前端生成的 DROP 失败: {m}"
            listed = api_get("/api/metadata/triggers", {
                "dataSourceId": ds, "databaseName": "postgres", "schemaName": "public"
            }).get("data") or []
            assert TRG not in listed, "DROP 报成功但触发器仍在列表里"
            ok("PG DROP 裸名+ON 表生效", f'DROP TRIGGER "{TRG}" ON "public"."{TBL}"')
        except Exception as e:
            fail("PG DROP 裸名+ON 表生效", e, mod)
    finally:
        _pg_cleanup(ds)


# ========== MySQL ==========

def _run_mysql(mod):
    ds = _ensure_ds("trigfix-mysql", "MYSQL", MYSQL_PORT, MYSQL_USER, MYSQL_PASS, MYSQL_DB)
    if not ds:
        skip("MySQL 触发器删除", f"MySQL {HOST}:{MYSQL_PORT} 不可达")
        return
    if _endpoint_missing(ds):
        skip("MySQL 触发器删除", "后端无 /api/metadata/trigger-table（需重新构建）")
        return

    _exec(ds, f"DROP TABLE IF EXISTS {TBL};", MYSQL_DB)
    _exec(ds, f"CREATE TABLE {TBL} (id int primary key, amount decimal(10,2));", MYSQL_DB)
    created, msg = _exec(
        ds, f"CREATE TRIGGER {TRG} BEFORE INSERT ON {TBL} "
            "FOR EACH ROW SET NEW.amount = NEW.amount;", MYSQL_DB)
    try:
        if not created:
            # 受限账号（无 SUPER、开了 binlog）建不了触发器，属环境限制不是功能缺陷
            skip("MySQL 触发器删除", f"账号无法创建触发器: {msg[:70]}")
            return
        try:
            table = _trigger_table(ds, TRG, MYSQL_DB)
            assert table == TBL, f"父表期望 {TBL}，实际 {table!r}"
            ok("MySQL trigger-table 查父表", f"{TRG} → {table}")
        except Exception as e:
            fail("MySQL trigger-table 查父表", e, mod)

        # MySQL 只要限定名，不带 ON
        try:
            passed, m = _exec(ds, f"DROP TRIGGER IF EXISTS `{MYSQL_DB}`.`{TRG}`;", MYSQL_DB)
            assert passed, f"名-only DROP 失败: {m}"
            ok("MySQL DROP 限定名生效", f"`{MYSQL_DB}`.`{TRG}`")
        except Exception as e:
            fail("MySQL DROP 限定名生效", e, mod)
    finally:
        _exec(ds, f"DROP TABLE IF EXISTS {TBL};", MYSQL_DB)


# ========== SQL Server ==========

def _run_sqlserver(mod):
    ds = _ensure_ds("trigfix-sqlserver", "SQLSERVER", SQLSERVER_PORT,
                    SQLSERVER_USER, SQLSERVER_PASS, "master")
    if not ds:
        skip("SQLServer 触发器删除", f"SQL Server {HOST}:{SQLSERVER_PORT} 不可达")
        return
    if _endpoint_missing(ds):
        skip("SQLServer 触发器删除", "后端无 /api/metadata/trigger-table（需重新构建）")
        return

    db = "trigfix"
    _exec(ds, f"IF DB_ID('{db}') IS NULL CREATE DATABASE {db};", "master")
    _exec(ds, f"IF OBJECT_ID('dbo.{TBL}') IS NOT NULL DROP TABLE dbo.{TBL};", db, "dbo")
    _exec(ds, f"CREATE TABLE dbo.{TBL} (id int primary key, amount decimal(10,2));", db, "dbo")
    created, msg = _exec(
        ds, f"CREATE TRIGGER dbo.{TRG} ON dbo.{TBL} AFTER INSERT AS BEGIN SET NOCOUNT ON; END;", db, "dbo")
    try:
        if not created:
            fail("SQLServer 建触发器", f"前置失败: {msg[:70]}", mod)
            return
        try:
            table = _trigger_table(ds, TRG, db, "dbo")
            assert table == TBL, f"父表期望 {TBL}，实际 {table!r}"
            ok("SQLServer trigger-table 查父表", f"{TRG} → {table}")
        except Exception as e:
            fail("SQLServer trigger-table 查父表", e, mod)

        # SQL Server 只要 [schema].[trg]，带 ON 反而是语法错误
        try:
            passed, m = _exec(ds, f"DROP TRIGGER IF EXISTS [dbo].[{TRG}];", db, "dbo")
            assert passed, f"名-only DROP 失败: {m}"
            ok("SQLServer DROP 限定名生效", f"[dbo].[{TRG}]")
        except Exception as e:
            fail("SQLServer DROP 限定名生效", e, mod)
    finally:
        _exec(ds, f"IF OBJECT_ID('dbo.{TBL}') IS NOT NULL DROP TABLE dbo.{TBL};", db, "dbo")


def test_all():
    mod = get_module_name()
    original_guard = None
    try:
        original_guard = (api_get("/api/settings/sql-safety").get("data") or {}).get("guardEnabled")
        api_put("/api/settings/sql-safety", {"guardEnabled": False})
        current_guard = (api_get("/api/settings/sql-safety").get("data") or {}).get("guardEnabled")
        assert current_guard is False, f"未能临时关闭 SQL 安全守卫: guardEnabled={current_guard}"
    except Exception as exc:
        fail("临时关闭SQL安全守卫", exc, mod)
        return

    try:
        _run_pg(mod)
        _run_mysql(mod)
        _run_sqlserver(mod)
    finally:
        if original_guard is not None:
            try:
                api_put("/api/settings/sql-safety", {"guardEnabled": original_guard})
                restored = (api_get("/api/settings/sql-safety").get("data") or {}).get("guardEnabled")
                assert restored is original_guard, \
                    f"SQL 安全守卫未还原: expect={original_guard}, actual={restored}"
            except Exception as exc:
                fail("还原SQL安全守卫", exc, mod)


if __name__ == "__main__":
    raise SystemExit(run_module("触发器删除", test_all))
