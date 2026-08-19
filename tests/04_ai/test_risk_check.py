"""SQL 执行前 AI 风险分析（AI-TASK-040）"""
from tests.config import *
from tests.utils import api_post, api_post_ai, ok, fail, skip, run_module, get_module_name


def test_all():
    mod = get_module_name()

    # 1. AI 风险分析 — DELETE 语句
    try:
        data = api_post_ai("/api/ai/explain-sql", {
            "sql": "DELETE FROM users WHERE status = 'inactive'",
        }, timeout=60)
        result = data.get("data", "")
        assert result, "AI 风险分析返回空结果"
        ok("AI 风险分析 DELETE", f"结果长度={len(result)}")
    except Exception as e:
        err_str = str(e)
        if "API Key" in err_str or "未配置" in err_str:
            skip("AI 风险分析 DELETE", "未配置 AI API Key")
        else:
            fail("AI 风险分析 DELETE", e, mod)

    # 2. AI 风险分析 — UPDATE 无 WHERE
    try:
        data = api_post_ai("/api/ai/explain-sql", {
            "sql": "UPDATE orders SET amount = 0",
        }, timeout=60)
        result = data.get("data", "")
        assert result, "AI 风险分析返回空结果"
        ok("AI 风险分析 UPDATE", f"结果长度={len(result)}")
    except Exception as e:
        err_str = str(e)
        if "API Key" in err_str or "未配置" in err_str:
            skip("AI 风险分析 UPDATE", "未配置 AI API Key")
        else:
            fail("AI 风险分析 UPDATE", e, mod)

    # 3. AI 风险分析 — DROP TABLE
    try:
        data = api_post_ai("/api/ai/explain-sql", {
            "sql": "DROP TABLE IF EXISTS temp_logs",
        }, timeout=60)
        result = data.get("data", "")
        assert result, "AI 风险分析返回空结果"
        ok("AI 风险分析 DROP", f"结果长度={len(result)}")
    except Exception as e:
        err_str = str(e)
        if "API Key" in err_str or "未配置" in err_str:
            skip("AI 风险分析 DROP", "未配置 AI API Key")
        else:
            fail("AI 风险分析 DROP", e, mod)


if __name__ == "__main__":
    raise SystemExit(run_module("AI - 风险分析", test_all))
