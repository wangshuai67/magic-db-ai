"""数据生成器（规则推断/预览/执行）— 真实建表验证生成结果"""
import uuid

from tests import config as cfg
from tests.config import *
from tests.config import check_mysql_available, get_mysql_ds_id
from tests.utils import api_get, api_post, api_put, ok, fail, skip, run_module, get_module_name

RUN_ID = uuid.uuid4().hex[:10]
GEN_DB = cfg.MYSQL_DB
GEN_TABLE = f"mdb_e2e_{RUN_ID}_generator"
DS_ID = None


def _set_guard(enabled, safety=None):
    """设置 SQL 安全守卫并核验；首次调用返回完整原状态。"""
    original = safety or (api_get("/api/settings/sql-safety").get("data") or {})
    assert isinstance(original.get("guardEnabled"), bool), f"SQL 安全设置结构异常: {original!r}"
    api_put("/api/settings/sql-safety", {
        "guardEnabled": enabled,
        "readOnlyDefault": bool(original.get("readOnlyDefault", False)),
    })
    current = api_get("/api/settings/sql-safety").get("data") or {}
    assert current.get("guardEnabled") is enabled, f"SQL 安全守卫设置失败: {current!r}"
    return original


def _sql(sql):
    resp = api_post("/api/sql/execute", {
        "dataSourceId": DS_ID, "databaseName": GEN_DB, "sql": sql,
    })
    payload = resp.get("data") or {}
    if not isinstance(payload, dict) or payload.get("success") is not True:
        raise AssertionError(f"SQL 执行失败: {sql[:60]} -> {payload.get('message')}")
    return payload


def _cleanup():
    _sql(f"DROP TABLE IF EXISTS `{GEN_TABLE}`")
    rows = _sql(f"SHOW TABLES LIKE '{GEN_TABLE}'").get("data") or []
    assert not rows, f"清理后表仍在 catalog: {GEN_DB}.{GEN_TABLE}"


def test_all():
    global DS_ID
    mod = get_module_name()

    if not check_mysql_available():
        for name in ["规则推断", "预览生成数据", "执行生成数据"]:
            skip(name, "MySQL 服务器不可达")
        return
    if not GEN_DB:
        fail("环境准备", "MAGIC_TEST_MYSQL_DATABASE 未配置", mod)
        return

    DS_ID = get_mysql_ds_id()
    original_safety = None
    try:
        original_safety = _set_guard(False)
        try:
            _sql(f"CREATE TABLE `{GEN_TABLE}` (id INT PRIMARY KEY AUTO_INCREMENT, name VARCHAR(50), age INT)")
        except Exception as e:
            fail("环境准备", e, mod)
            for name in ["规则推断", "预览生成数据", "执行生成数据"]:
                skip(name, "环境准备失败")
            return

        # 1. 规则推断：必须为 name/age 推断出有效生成规则
        rules = None
        try:
            data = api_get("/api/data-generator/infer-rules", {
                "dataSourceId": DS_ID,
                "tableName": GEN_TABLE,
                "databaseName": GEN_DB,
            })
            rules = data.get("data") or []
            assert isinstance(rules, list) and rules, "规则推断结果为空"
            by_col = {r.get("columnName"): r.get("ruleType") for r in rules}
            assert by_col.get("name") and by_col.get("name") != "SKIP", f"name 列未推断出生成规则: {by_col}"
            assert by_col.get("age") and by_col.get("age") != "SKIP", f"age 列未推断出生成规则: {by_col}"
            ok("规则推断", f"rules={by_col}")
        except Exception as e:
            fail("规则推断", e, mod)

        # 2. 预览生成数据：5 行且 name/age 必须有真实值
        try:
            assert rules, "规则推断失败，无法预览"
            data = api_post("/api/data-generator/preview", {
                "dataSourceId": DS_ID,
                "databaseName": GEN_DB,
                "tableName": GEN_TABLE,
                "rowCount": 5,
                "rules": rules,
            })
            rows = data.get("data") or []
            assert len(rows) == 5, f"预览应返回 5 行, 实际 {len(rows)}"
            for row in rows:
                assert row.get("name"), f"预览行 name 为空: {row}"
                assert row.get("age") is not None, f"预览行 age 为空: {row}"
            ok("预览生成数据", f"5 行, 示例 name={rows[0].get('name')}")
        except Exception as e:
            fail("预览生成数据", e, mod)

        # 3. 执行生成数据：必须真实插入 5 行（SQL 计数核对）
        try:
            assert rules, "规则推断失败，无法执行"
            data = api_post("/api/data-generator/execute", {
                "dataSourceId": DS_ID,
                "databaseName": GEN_DB,
                "tableName": GEN_TABLE,
                "rowCount": 5,
                "rules": rules,
            })
            inserted = data.get("data")
            assert inserted == 5, f"执行返回插入 {inserted} 行, 期望 5"
            cnt = _sql(f"SELECT COUNT(*) AS c FROM `{GEN_TABLE}`").get("data")[0].get("c")
            assert cnt == 5, f"表中实际 {cnt} 行, 期望 5"
            sample = _sql(f"SELECT name FROM `{GEN_TABLE}` LIMIT 1").get("data")[0]
            assert sample.get("name"), f"生成行 name 为空: {sample}"
            ok("执行生成数据", f"插入并核对 {cnt} 行")
        except Exception as e:
            fail("执行生成数据", e, mod)
    finally:
        cleanup_errors = []
        if original_safety is not None:
            try:
                _cleanup()
            except Exception as cleanup_exc:
                cleanup_errors.append(f"测试表清理失败: {cleanup_exc}")
            try:
                _set_guard(original_safety["guardEnabled"], original_safety)
            except Exception as restore_exc:
                cleanup_errors.append(f"SQL 安全守卫恢复失败: {restore_exc}")
        if cleanup_errors:
            fail("数据生成器清理", "; ".join(cleanup_errors), mod)


if __name__ == "__main__":
    raise SystemExit(run_module("数据生成器", test_all))
