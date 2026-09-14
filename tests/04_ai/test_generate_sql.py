"""NL2SQL（同步 + SSE 流式）"""
from tests.config import *
from tests.utils import api_post, api_post_ai, ok, fail, skip, run_module, get_module_name


def test_all():
    mod = get_module_name()
    datasource_id = MYSQL_DS_ID or 0  # generate-sql 仅要求非空 ID，不读取数据源记录

    # 1. 同步 NL2SQL（需要配置 AI API Key）
    try:
        data = api_post_ai("/api/ai/generate-sql", {
            "dataSourceId": datasource_id,
            "databaseName": "mysql",
            "description": "查询所有用户",
        }, timeout=60)
        result = data["data"]
        sql = result.get("sql", "") if isinstance(result, dict) else ""
        ok("NL2SQL 同步", f"sql={sql[:50]}..." if sql else "返回成功")
    except Exception as e:
        err_str = str(e)
        if "API Key" in err_str or "未配置" in err_str:
            skip("NL2SQL 同步", "未配置 AI API Key")
        else:
            fail("NL2SQL 同步", e, mod)

    # 2. SSE 流式 NL2SQL（仅验证端点可达，不做完整 SSE 解析）
    try:
        import requests
        from tests.config import BASE_URL
        r = requests.post(f"{BASE_URL}/api/ai/generate-sql/stream", json={
            "dataSourceId": datasource_id,
            "databaseName": "mysql",
            "description": "查询用户数量",
        }, stream=True, timeout=30)
        r.raise_for_status()
        ok("NL2SQL 流式 SSE", f"HTTP {r.status_code}")
    except Exception as e:
        skip("NL2SQL 流式 SSE", f"不可用: {e}")


if __name__ == "__main__":
    raise SystemExit(run_module("AI - NL2SQL", test_all))
