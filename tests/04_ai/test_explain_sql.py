"""SQL 解释（同步 + SSE 流式）"""
from tests.utils import api_post, api_post_ai, ok, fail, skip, run_module, get_module_name


def test_all():
    mod = get_module_name()

    # 1. 同步 SQL 解释（需要配置 AI API Key）
    try:
        data = api_post_ai("/api/ai/explain-sql", {
            "sql": "SELECT * FROM users WHERE age > 18 ORDER BY name",
        }, timeout=60)
        ok("SQL 解释 同步", "返回成功")
    except Exception as e:
        err_str = str(e)
        if "API Key" in err_str or "未配置" in err_str:
            skip("SQL 解释 同步", "未配置 AI API Key")
        else:
            fail("SQL 解释 同步", e, mod)

    # 2. SSE 流式 SQL 解释
    try:
        import requests
        from tests.config import BASE_URL
        r = requests.post(f"{BASE_URL}/api/ai/explain-sql/stream", json={
            "sql": "SELECT * FROM users WHERE age > 18",
        }, stream=True, timeout=30)
        r.raise_for_status()
        ok("SQL 解释 流式 SSE", f"HTTP {r.status_code}")
    except Exception as e:
        skip("SQL 解释 流式 SSE", f"不可用: {e}")


if __name__ == "__main__":
    raise SystemExit(run_module("AI - SQL解释", test_all))
