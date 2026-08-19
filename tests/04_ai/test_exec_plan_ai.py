"""执行计划 AI 解读（AI-TASK-041）"""
from tests.config import *
from tests.utils import api_post, api_post_ai, ok, fail, skip, run_module, get_module_name


def test_all():
    mod = get_module_name()

    # 1. AI 执行计划解读 — 全表扫描场景
    try:
        prompt = (
            "SQL:\nSELECT * FROM users WHERE age > 18 ORDER BY name\n\n"
            "执行计划:\nid | select_type | table | type | possible_keys | key | key_len | ref | rows | Extra\n"
            "1  | SIMPLE      | users | ALL  | NULL          | NULL| NULL    | NULL| 100000 | Using where; Using filesort\n\n"
            "请用中文解读此执行计划，指出性能瓶颈和优化方向。"
        )
        data = api_post_ai("/api/ai/explain-sql", {"sql": prompt}, timeout=60)
        result = data.get("data", "")
        assert result, "AI 执行计划解读返回空结果"
        ok("AI 执行计划解读", f"结果长度={len(result)}")
    except Exception as e:
        err_str = str(e)
        if "API Key" in err_str or "未配置" in err_str:
            skip("AI 执行计划解读", "未配置 AI API Key")
        else:
            fail("AI 执行计划解读", e, mod)

    # 2. AI 执行计划解读 — 索引扫描场景
    try:
        prompt = (
            "SQL:\nSELECT * FROM orders WHERE user_id = 123 AND status = 'paid'\n\n"
            "执行计划:\nid | select_type | table  | type | possible_keys | key        | key_len | ref   | rows | Extra\n"
            "1  | SIMPLE      | orders | ref  | idx_user_id   | idx_user_id| 4       | const | 50   | Using where\n\n"
            "请解读此执行计划，分析索引使用是否合理。"
        )
        data = api_post_ai("/api/ai/explain-sql", {"sql": prompt}, timeout=60)
        result = data.get("data", "")
        assert result, "AI 执行计划解读返回空结果"
        ok("AI 执行计划解读(索引)", f"结果长度={len(result)}")
    except Exception as e:
        err_str = str(e)
        if "API Key" in err_str or "未配置" in err_str:
            skip("AI 执行计划解读(索引)", "未配置 AI API Key")
        else:
            fail("AI 执行计划解读(索引)", e, mod)


if __name__ == "__main__":
    raise SystemExit(run_module("AI - 执行计划解读", test_all))
