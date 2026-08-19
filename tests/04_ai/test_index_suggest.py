"""AI 索引建议（AI-TASK-042）"""
from tests.config import *
from tests.utils import api_post, api_post_ai, ok, fail, skip, run_module, get_module_name


def test_all():
    mod = get_module_name()

    # 1. AI 索引建议 — 简单 WHERE 查询
    try:
        prompt = (
            "SQL:\nSELECT * FROM users WHERE age > 18 AND status = 'active'\n\n"
            "执行计划:\nType: ALL (全表扫描)\nRows: 100000\n\n"
            "请分析此 SQL 的执行计划，给出索引优化建议，包含具体的 CREATE INDEX DDL。"
        )
        data = api_post_ai("/api/ai/explain-sql", {"sql": prompt}, timeout=60)
        result = data.get("data", "")
        assert result, "AI 索引建议返回空结果"
        has_index = "INDEX" in result.upper() or "index" in result
        ok("AI 索引建议", f"含INDEX={has_index}, 长度={len(result)}")
    except Exception as e:
        err_str = str(e)
        if "API Key" in err_str or "未配置" in err_str:
            skip("AI 索引建议", "未配置 AI API Key")
        else:
            fail("AI 索引建议", e, mod)

    # 2. AI 索引建议 — JOIN 查询
    try:
        prompt = (
            "SQL:\nSELECT o.*, u.name FROM orders o JOIN users u ON o.user_id = u.id\n\n"
            "执行计划:\no 表: Type: ALL, Rows: 50000\nu 表: Type: ALL, Rows: 100000\n\n"
            "请分析 JOIN 性能问题并给出索引优化建议。"
        )
        data = api_post_ai("/api/ai/explain-sql", {"sql": prompt}, timeout=60)
        result = data.get("data", "")
        assert result, "AI 索引建议返回空结果"
        ok("AI 索引建议 JOIN", f"结果长度={len(result)}")
    except Exception as e:
        err_str = str(e)
        if "API Key" in err_str or "未配置" in err_str:
            skip("AI 索引建议 JOIN", "未配置 AI API Key")
        else:
            fail("AI 索引建议 JOIN", e, mod)


if __name__ == "__main__":
    raise SystemExit(run_module("AI - 索引建议", test_all))
