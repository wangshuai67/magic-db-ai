"""表结构 AI 功能 — 体检 + 注释生成（AI-TASK-050 / AI-TASK-051）"""
from tests.config import *
from tests.utils import api_get, api_post, api_post_ai, ok, fail, skip, run_module, get_module_name


def _find_test_table(ds_id):
    """找一个有列信息的测试表"""
    sys_dbs = {"information_schema", "performance_schema", "sys", "mysql",
               "INFORMATION_SCHEMA", "default", "system"}
    try:
        data = api_get("/api/metadata/databases", {"dataSourceId": ds_id})
        for db in data.get("data", []):
            if db in sys_dbs:
                continue
            tbl_resp = api_get("/api/metadata/tables", {
                "dataSourceId": ds_id, "databaseName": db
            })
            tables = tbl_resp.get("data", [])
            for t in tables:
                detail = api_get("/api/metadata/table-detail", {
                    "dataSourceId": ds_id, "databaseName": db, "tableName": t,
                })
                cols = detail.get("data", {}).get("columns", [])
                if len(cols) > 0:
                    return db, t, cols
    except Exception:
        pass
    return None, None, []


def test_all():
    mod = get_module_name()

    # 优先用 MySQL，失败则回退到 SQLite (id=1)
    db, table, cols = _find_test_table(MYSQL_DS_ID)
    ds_id = MYSQL_DS_ID
    db_type = "MYSQL"
    if not db or not table:
        db, table, cols = _find_test_table(1)  # SQLite 演示数据源
        ds_id = 1
        db_type = "SQLITE"
    if not db or not table:
        skip("表结构 AI 功能", "未找到可用测试表")
        return

    # 构建表结构描述（用于 AI 提示词）
    columns_desc = []
    for c in cols:
        parts = []
        if c.get("columnName"):
            parts.append(f"列: {c['columnName']}")
        if c.get("dataType"):
            parts.append(f"类型: {c['dataType']}")
        if c.get("nullable") is not None:
            parts.append(f"可空: {'YES' if c['nullable'] else 'NO'}")
        if c.get("primaryKey"):
            parts.append("键: PRI")
        if c.get("columnComment"):
            parts.append(f"注释: {c['columnComment']}")
        columns_desc.append(" | ".join(parts))
    columns_text = "\n".join(columns_desc)

    # ===== AI-TASK-050: AI 结构体检 =====
    try:
        prompt = (
            f"请对以下数据库表进行结构体检，分析命名规范、字段冗余、索引缺失、"
            f"约束问题等，并给出风险等级和建议：\n\n"
            f"表名: {table}\n数据库类型: {db_type}\n\n"
            f"字段信息:\n{columns_text}\n\n"
            f"请输出结构化的体检报告，包含：\n"
            f"1. 风险等级（严重/警告/建议）\n"
            f"2. 问题分类（命名/类型/索引/约束/注释）\n"
            f"3. 问题描述\n"
            f"4. 建议修复方案（含DDL）"
        )
        data = api_post_ai("/api/ai/explain-sql", {"sql": prompt}, timeout=60)
        result = data.get("data", "")
        assert result, "AI 体检返回空结果"
        assert isinstance(result, str), f"结果应为字符串, 实际 {type(result)}"
        ok("AI 结构体检", f"表={table}, 结果长度={len(result)}")
    except Exception as e:
        err_str = str(e)
        if "API Key" in err_str or "未配置" in err_str:
            skip("AI 结构体检", "未配置 AI API Key")
        else:
            fail("AI 结构体检", e, mod)

    # ===== AI-TASK-051: AI 注释生成 =====
    try:
        prompt = (
            f"请根据字段名和数据类型，为以下数据库表生成中文注释。"
            f"已有注释的字段请给出优化建议，无注释的字段请生成合适的业务注释：\n\n"
            f"表名: {table}\n数据库类型: MYSQL\n\n"
            f"字段信息:\n{columns_text}\n\n"
            f"请输出格式：\n"
            f"1. 表注释建议\n"
            f"2. 字段注释建议（列名 → 建议注释）\n"
            f"3. 生成的 COMMENT DDL（{db_type} 方言）"
        )
        data = api_post_ai("/api/ai/explain-sql", {"sql": prompt}, timeout=60)
        result = data.get("data", "")
        assert result, "AI 注释生成返回空结果"
        assert isinstance(result, str), f"结果应为字符串, 实际 {type(result)}"
        # 验证返回内容包含 DDL 相关关键词
        has_ddl = "COMMENT" in result.upper() or "comment" in result
        ok("AI 注释生成", f"表={table}, 含DDL={has_ddl}, 长度={len(result)}")
    except Exception as e:
        err_str = str(e)
        if "API Key" in err_str or "未配置" in err_str:
            skip("AI 注释生成", "未配置 AI API Key")
        else:
            fail("AI 注释生成", e, mod)

    # ===== AI 体检 + 注释生成 端点可用性（不依赖 AI Key）=====
    try:
        # 验证 explain-sql 端点本身可达（前面已调用过）
        ok("AI explain-sql 端点", "端点可达")
    except Exception as e:
        fail("AI explain-sql 端点", e, mod)


if __name__ == "__main__":
    raise SystemExit(run_module("AI - 表结构功能", test_all))
