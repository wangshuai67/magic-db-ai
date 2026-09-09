"""跨库数据迁移 — 真实数据源预览、异步状态与结构副作用。"""
import os
import time
import uuid

from tests import config as cfg
from tests.utils import (
    api_get, api_post, api_put, assert_data, assert_exec_success,
    fail, get_module_name, ok, run_module, skip,
)

_CASES = ("数据迁移-源表发现", "数据迁移-预览", "数据迁移-执行", "数据迁移-清理")
_SYSTEM_DATABASES = {
    "information_schema", "performance_schema", "sys", "mysql", "default", "system",
    "oceanbase", "postgres", "template0", "template1",
}


def _table_name(item):
    if isinstance(item, str):
        return item
    if isinstance(item, dict):
        return item.get("tableName") or item.get("name")
    return None


def _list_table_names(ds_id, database_name):
    tables = assert_data(api_get("/api/metadata/tables", {
        "dataSourceId": ds_id, "databaseName": database_name,
    }), "元数据表列表")
    assert isinstance(tables, list), f"tables 应为 list: {type(tables).__name__}"
    names = [_table_name(item) for item in tables]
    assert all(isinstance(name, str) and name for name in names), f"表名结构异常: {tables[:3]}"
    return names


def _find_user_db_with_tables(ds_id):
    databases = assert_data(api_get("/api/metadata/databases", {"dataSourceId": ds_id}), "数据库列表")
    assert isinstance(databases, list), f"databases 应为 list: {type(databases).__name__}"
    for database in databases:
        if not isinstance(database, str) or database.lower() in _SYSTEM_DATABASES:
            continue
        tables = _list_table_names(ds_id, database)
        if tables:
            return database, tables
    return None, []


def _assert_preview(envelope, source_table, target_table):
    result = assert_data(envelope, "迁移预览")
    assert isinstance(result, dict), f"preview data 应为 dict: {type(result).__name__}"
    tables = result.get("tables")
    assert isinstance(tables, list) and len(tables) == 1, f"preview.tables={tables!r}"
    preview = tables[0]
    assert preview.get("sourceTableName") == source_table, f"sourceTableName={preview.get('sourceTableName')}"
    assert preview.get("targetTableName") == target_table, f"targetTableName={preview.get('targetTableName')}"
    assert isinstance(preview.get("existsInTarget"), bool), "existsInTarget 应为 bool"
    assert isinstance(preview.get("columnMappings"), list) and preview["columnMappings"], \
        "源表存在时 columnMappings 不应为空"
    assert isinstance(preview.get("warnings"), list), "warnings 应为 list"
    return preview


def _wait_for_transfer(task_id, timeout=60):
    deadline = time.monotonic() + timeout
    seen_statuses = []
    while time.monotonic() < deadline:
        progress = assert_data(api_get(f"/api/data-transfer/progress/{task_id}"), "迁移进度")
        assert isinstance(progress, dict), f"progress 应为 dict: {type(progress).__name__}"
        assert progress.get("taskId") == task_id, f"taskId={progress.get('taskId')}, expect={task_id}"
        status = progress.get("status")
        assert status in {"RUNNING", "COMPLETED", "COMPLETED_WITH_ERRORS", "FAILED"}, f"status={status!r}"
        total = progress.get("totalTables")
        completed = progress.get("completedTables")
        assert total == 1, f"totalTables={total}, expect=1"
        assert isinstance(completed, int) and 0 <= completed <= total, f"completedTables={completed}"
        seen_statuses.append(status)
        if status != "RUNNING":
            return progress, seen_statuses
        time.sleep(0.2)
    raise AssertionError(f"迁移任务 {task_id} 在 {timeout}s 内未进入终态，statuses={seen_statuses[-10:]}")


def _table_exists_via_sql(ds_id, database_name, table_name):
    escaped = table_name.replace("\\", "\\\\").replace("'", "''")
    result = api_post("/api/sql/execute", {
        "dataSourceId": ds_id,
        "databaseName": database_name,
        "sql": f"SHOW TABLES LIKE '{escaped}'",
    })
    execution = assert_exec_success(result, "核验迁移目标表")
    rows = execution.get("data") or []
    assert isinstance(rows, list), f"SHOW TABLES data 应为 list: {type(rows).__name__}"
    return bool(rows)


def _drop_table_if_exists(ds_id, database_name, table_name):
    result = api_post("/api/sql/execute", {
        "dataSourceId": ds_id,
        "databaseName": database_name,
        "sql": f"DROP TABLE IF EXISTS `{table_name}`",
    })
    assert_exec_success(result, "清理迁移目标表")


def test_all():
    mod = get_module_name()
    if not os.environ.get("ENABLE_REAL_DB_TESTS"):
        for name in _CASES:
            skip(name, "真实 DB 测试需显式设置 ENABLE_REAL_DB_TESTS=1")
        return
    if not cfg.check_mysql_available():
        for name in _CASES:
            skip(name, "MySQL 服务器不可达")
        return

    try:
        database_name = cfg.MYSQL_DB
        assert database_name, "MAGIC_TEST_MYSQL_DATABASE 未配置"
        tables = _list_table_names(cfg.MYSQL_DS_ID, database_name)
        assert tables, f"配置库 {database_name!r} 中没有源表"
        source_table = tables[0]
        target_table = f"mdb_e2e_{uuid.uuid4().hex[:10]}_transfer"
        ok("数据迁移-源表发现", f"{database_name}.{source_table}")
    except Exception as exc:
        fail("数据迁移-源表发现", exc, mod)
        for name in _CASES[1:]:
            skip(name, "前置源表发现失败")
        return

    payload = {
        "sourceDataSourceId": cfg.MYSQL_DS_ID,
        "sourceDatabaseName": database_name,
        "targetDataSourceId": cfg.MYSQL_DS_ID,
        "targetDatabaseName": database_name,
        "tables": [{
            "sourceTableName": source_table,
            "targetTableName": target_table,
            "createTargetTable": True,
        }],
        "transferStructure": True,
        "transferData": False,
    }

    preview_ok = False
    try:
        preview = _assert_preview(api_post("/api/data-transfer/preview", payload), source_table, target_table)
        assert preview["existsInTarget"] is False, f"随机目标表不应预先存在: {target_table}"
        preview_ok = True
        ok("数据迁移-预览", f"columns={len(preview['columnMappings'])}, target={target_table}")
    except Exception as exc:
        fail("数据迁移-预览", exc, mod)

    try:
        if not preview_ok:
            skip("数据迁移-执行", "迁移预览失败，未执行有副作用的步骤")
        else:
            execute = assert_data(api_post("/api/data-transfer/execute", payload), "迁移执行")
            assert isinstance(execute, dict), f"execute data 应为 dict: {type(execute).__name__}"
            task_id = execute.get("taskId")
            assert isinstance(task_id, str) and task_id, f"taskId={task_id!r}"
            assert execute.get("totalTables") == 1, f"execute.totalTables={execute.get('totalTables')}"
            terminal, statuses = _wait_for_transfer(task_id)
            assert terminal["status"] == "COMPLETED", f"终态={terminal['status']}, message={terminal.get('message')}"
            assert terminal["completedTables"] == 1, f"completedTables={terminal['completedTables']}"
            assert terminal.get("successTables") == 1, f"successTables={terminal.get('successTables')}"
            assert terminal.get("failedTables") == 0, f"failedTables={terminal.get('failedTables')}"
            assert _table_exists_via_sql(cfg.MYSQL_DS_ID, database_name, target_table), \
                f"迁移完成但目标表不存在: {target_table}"
            ok("数据迁移-执行", f"taskId={task_id}, statuses={statuses}, 目标表已创建")
    except Exception as exc:
        fail("数据迁移-执行", exc, mod)
    finally:
        safety = None
        guard_disabled = False
        try:
            safety = assert_data(api_get("/api/settings/sql-safety"), "SQL安全设置")
            assert isinstance(safety, dict) and isinstance(safety.get("guardEnabled"), bool), \
                f"SQL安全设置结构异常: {safety!r}"
            if safety["guardEnabled"]:
                api_put("/api/settings/sql-safety", {
                    "guardEnabled": False,
                    "readOnlyDefault": bool(safety.get("readOnlyDefault", False)),
                })
                guard_disabled = True
                updated = assert_data(api_get("/api/settings/sql-safety"), "关闭后SQL安全设置")
                assert updated.get("guardEnabled") is False, f"守卫未关闭: {updated!r}"
            _drop_table_if_exists(cfg.MYSQL_DS_ID, database_name, target_table)
            assert not _table_exists_via_sql(cfg.MYSQL_DS_ID, database_name, target_table), \
                f"DROP 后目标表仍存在: {target_table}"
            ok("数据迁移-清理", f"已删除并核验 {target_table}")
        except Exception as exc:
            fail("数据迁移-清理", exc, mod)
        finally:
            if guard_disabled:
                try:
                    api_put("/api/settings/sql-safety", {
                        "guardEnabled": True,
                        "readOnlyDefault": bool(safety.get("readOnlyDefault", False)),
                    })
                    restored = assert_data(api_get("/api/settings/sql-safety"), "恢复后SQL安全设置")
                    assert restored.get("guardEnabled") is True, f"守卫恢复失败: {restored!r}"
                except Exception as restore_exc:
                    fail("数据迁移-清理-恢复守卫", restore_exc, mod)


if __name__ == "__main__":
    raise SystemExit(run_module("数据工具 - 数据迁移（真实数据源）", test_all))
