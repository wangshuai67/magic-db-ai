"""数据字典导出 + 重命名对象"""
import uuid

from tests import config as cfg
from tests.config import *
from tests.config import check_mysql_available, get_mysql_ds_id
from tests.utils import api_get, api_post, api_put, assert_exec_success, ok, fail, skip, run_module, get_module_name


def test_all():
    mod = get_module_name()

    if not check_mysql_available():
        skip("数据字典-HTML", "MySQL 服务器不可达")
        skip("数据字典-Markdown", "MySQL 服务器不可达")
        skip("重命名表", "MySQL 服务器不可达")
        return

    ds_id = get_mysql_ds_id()
    database = cfg.MYSQL_DB
    if not database:
        fail("数据字典环境准备", "MAGIC_TEST_MYSQL_DATABASE 未配置", mod)
        return

    for fmt, label in (("html", "数据字典-HTML"), ("markdown", "数据字典-Markdown")):
        try:
            data = api_get("/api/metadata/data-dictionary", {
                "dataSourceId": ds_id,
                "databaseName": database,
                "format": fmt,
            })
            result = data.get("data", "")
            assert result, f"数据字典 {fmt} 不应为空"
            ok(label, f"长度={len(str(result))}")
        except Exception as e:
            fail(label, e, mod)

    prefix = f"mdb_e2e_{uuid.uuid4().hex[:10]}"
    old_name = f"{prefix}_rename_from"
    new_name = f"{prefix}_rename_to"
    original_safety = None

    def execute(sql):
        result = api_post("/api/sql/execute", {
            "dataSourceId": ds_id, "databaseName": database, "sql": sql,
        })
        return assert_exec_success(result, f"rename SQL ({sql[:40]})")

    try:
        original_safety = api_get("/api/settings/sql-safety").get("data") or {}
        assert isinstance(original_safety.get("guardEnabled"), bool), \
            f"SQL 安全设置结构异常: {original_safety!r}"
        api_put("/api/settings/sql-safety", {
            "guardEnabled": False,
            "readOnlyDefault": bool(original_safety.get("readOnlyDefault", False)),
        })
        execute(f"CREATE TABLE `{old_name}` (id INT PRIMARY KEY)")
        data = api_post("/api/metadata/rename", {
            "dataSourceId": ds_id,
            "databaseName": database,
            "objectType": "table",
            "oldName": old_name,
            "newName": new_name,
        })
        tables = api_get("/api/metadata/tables", {
            "dataSourceId": ds_id, "databaseName": database,
        }).get("data") or []
        assert new_name in tables and old_name not in tables, f"重命名后 catalog 异常: {tables}"
        ok("重命名表", f"code={data.get('code')}, {old_name} -> {new_name}")
    except Exception as e:
        fail("重命名表", e, mod)
    finally:
        cleanup_errors = []
        if original_safety is not None:
            for table in (new_name, old_name):
                try:
                    execute(f"DROP TABLE IF EXISTS `{table}`")
                except Exception as cleanup_exc:
                    cleanup_errors.append(f"{table}: {cleanup_exc}")
            try:
                api_post("/api/metadata/cache/evict", params={"dataSourceId": ds_id})
                tables = api_get("/api/metadata/tables", {
                    "dataSourceId": ds_id, "databaseName": database,
                }).get("data") or []
                assert old_name not in tables and new_name not in tables, \
                    f"清理后表仍在 catalog: {old_name}, {new_name}"
            except Exception as verify_exc:
                cleanup_errors.append(str(verify_exc))
            try:
                api_put("/api/settings/sql-safety", {
                    "guardEnabled": original_safety["guardEnabled"],
                    "readOnlyDefault": bool(original_safety.get("readOnlyDefault", False)),
                })
                restored = api_get("/api/settings/sql-safety").get("data") or {}
                assert restored.get("guardEnabled") is original_safety["guardEnabled"], \
                    f"SQL 安全守卫恢复失败: {restored!r}"
            except Exception as restore_exc:
                cleanup_errors.append(f"SQL 安全守卫恢复失败: {restore_exc}")
        if cleanup_errors:
            fail("重命名表清理", "; ".join(cleanup_errors), mod)


if __name__ == "__main__":
    raise SystemExit(run_module("元数据 - 数据字典与重命名", test_all))
