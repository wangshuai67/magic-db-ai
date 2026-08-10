"""数据生成器（规则推断/预览/执行）— 真实建表验证生成结果"""
from tests.config import *
from tests.config import check_mysql_available
from tests.utils import api_get, api_post, api_put, ok, fail, skip, run_module, get_module_name

GEN_DB = "testdata"
GEN_TABLE = "_gen_test_t"


def _set_guard(enabled):
    """设置 SQL 安全守卫，返回原状态供恢复"""
    try:
        safety = api_get("/api/settings/sql-safety").get("data", {})
        original = safety.get("guardEnabled", False)
        api_put("/api/settings/sql-safety", {
            "guardEnabled": enabled,
            "readOnlyDefault": safety.get("readOnlyDefault", False),
        })
        return original
    except Exception:
        return None


def _sql(sql):
    resp = api_post("/api/sql/execute", {
        "dataSourceId": MYSQL_DS_ID, "databaseName": GEN_DB, "sql": sql,
    })
    payload = resp.get("data") or {}
    if isinstance(payload, dict) and payload.get("success") is False:
        raise AssertionError(f"SQL 执行失败: {sql[:60]} -> {payload.get('message')}")
    return payload


def _cleanup():
    try:
        _sql(f"DROP TABLE IF EXISTS `{GEN_TABLE}`")
    except Exception:
        pass


def test_all():
    mod = get_module_name()

    if not check_mysql_available():
        for name in ["规则推断", "预览生成数据", "执行生成数据"]:
            skip(name, "MySQL 服务器不可达")
        return

    # 环境准备：专用临时表，避免往业务表灌脏数据（DROP 需临时关闭安全守卫）
    _orig_guard = _set_guard(False)
    try:
        _sql(f"DROP TABLE IF EXISTS `{GEN_TABLE}`")
        _sql(f"CREATE TABLE `{GEN_TABLE}` (id INT PRIMARY KEY AUTO_INCREMENT, name VARCHAR(50), age INT)")
    except Exception as e:
        fail("环境准备", e, mod)
        for name in ["规则推断", "预览生成数据", "执行生成数据"]:
            skip(name, "环境准备失败")
        if _orig_guard is not None:
            _set_guard(_orig_guard)
        return

    try:
        # 1. 规则推断：必须为 name/age 推断出有效生成规则
        rules = None
        try:
            data = api_get("/api/data-generator/infer-rules", {
                "dataSourceId": MYSQL_DS_ID,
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
                "dataSourceId": MYSQL_DS_ID,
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
                "dataSourceId": MYSQL_DS_ID,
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
        _cleanup()
        if _orig_guard is not None:
            _set_guard(_orig_guard)


if __name__ == "__main__":
    raise SystemExit(run_module("数据生成器", test_all))
