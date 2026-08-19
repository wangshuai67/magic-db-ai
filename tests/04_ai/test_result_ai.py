"""结果集 AI 问数 + 数据质量检查（AI-TASK-020/021/022/023）"""
from tests.config import *
from tests.utils import api_post, api_post_ai, ok, fail, skip, run_module, get_module_name


def test_all():
    mod = get_module_name()

    # 先执行一条查询获取结果集上下文（优先 MySQL，回退 SQLite）
    exec_resp = None
    for ds_id, db_name in [(MYSQL_DS_ID, "mysql"), (1, "main")]:
        try:
            exec_resp = api_post("/api/sql/execute", {
                "dataSourceId": ds_id,
                "databaseName": db_name,
                "sql": "SELECT 1 as id, 'test' as name, datetime('now') as created_at" if ds_id == 1 else "SELECT 1 as id, 'test' as name, NOW() as created_at",
            }, timeout=30)
            result_data = exec_resp.get("data", {})
            if result_data.get("success") and result_data.get("rows"):
                break
        except Exception:
            pass
    if not exec_resp:
        skip("结果集 AI 功能", "无法执行前置查询")
        return
    result_data = exec_resp.get("data", {})
    # SQLite 返回 rows 在 data 字段里，columns 是列名数组
    raw_rows = result_data.get("rows") or result_data.get("data") or []
    rows = raw_rows if isinstance(raw_rows, list) else []
    columns = result_data.get("columns", [])
    if not rows:
        skip("结果集 AI 功能", "无法获取测试数据")
        return

    # 构建结果集上下文描述
    # columns 可能是字符串数组(SQLite)或对象数组
    if columns and isinstance(columns[0], str):
        col_desc = ", ".join(columns)
    else:
        col_desc = ", ".join([c.get("name", c.get("label", "?")) for c in columns])
    row_sample = str(rows[0]) if rows else ""

    # 1. AI 结果集问数 — 数据总结
    try:
        prompt = (
            f"请总结以下查询结果的数据特征：\n\n"
            f"查询: SELECT 1 as id, 'test' as name, NOW() as created_at\n"
            f"列: {col_desc}\n"
            f"样本行: {row_sample}\n\n"
            f"请给出数据总结。"
        )
        data = api_post_ai("/api/ai/explain-sql", {"sql": prompt}, timeout=60)
        result = data.get("data", "")
        assert result, "AI 结果集问数返回空结果"
        ok("AI 结果集问数", f"结果长度={len(result)}")
    except Exception as e:
        err_str = str(e)
        if "API Key" in err_str or "未配置" in err_str:
            skip("AI 结果集问数", "未配置 AI API Key")
        else:
            fail("AI 结果集问数", e, mod)

    # 2. AI 数据质量检查
    try:
        prompt = (
            f"请检查以下数据的质量问题：\n\n"
            f"查询: SELECT 1 as id, 'test' as name, NOW() as created_at\n"
            f"列: {col_desc}\n"
            f"样本行: {row_sample}\n\n"
            f"请分析：1. 空值情况 2. 数据类型一致性 3. 异常值 4. 改进建议"
        )
        data = api_post_ai("/api/ai/explain-sql", {"sql": prompt}, timeout=60)
        result = data.get("data", "")
        assert result, "AI 数据质量检查返回空结果"
        ok("AI 数据质量检查", f"结果长度={len(result)}")
    except Exception as e:
        err_str = str(e)
        if "API Key" in err_str or "未配置" in err_str:
            skip("AI 数据质量检查", "未配置 AI API Key")
        else:
            fail("AI 数据质量检查", e, mod)

    # 3. AI 生成后续查询建议
    try:
        prompt = (
            f"基于以下查询结果，请生成 3 个有价值的后续分析查询：\n\n"
            f"原查询: SELECT 1 as id, 'test' as name, NOW() as created_at\n"
            f"列: {col_desc}\n\n"
            f"请输出 SQL 和简要说明。"
        )
        data = api_post_ai("/api/ai/explain-sql", {"sql": prompt}, timeout=60)
        result = data.get("data", "")
        assert result, "AI 后续查询建议返回空结果"
        has_sql = "SELECT" in result.upper() or "select" in result
        ok("AI 后续查询建议", f"含SQL={has_sql}, 长度={len(result)}")
    except Exception as e:
        err_str = str(e)
        if "API Key" in err_str or "未配置" in err_str:
            skip("AI 后续查询建议", "未配置 AI API Key")
        else:
            fail("AI 后续查询建议", e, mod)


if __name__ == "__main__":
    raise SystemExit(run_module("AI - 结果集功能", test_all))
