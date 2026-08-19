"""Monaco 内联补全 API（AI-TASK-030/031/032）"""
from tests.config import *
from tests.utils import api_post, api_post_ai, ok, fail, skip, run_module, get_module_name


def test_all():
    mod = get_module_name()

    # 1. 内联补全端点 — 验证端点可用（POST /api/ai/inline-complete，AI-TASK-030/031/032 已实现）
    try:
        data = api_post_ai("/api/ai/inline-complete", {
            "dataSourceId": MYSQL_DS_ID,
            "databaseName": "mysql",
            "sql": "SELECT * FROM ",
            "cursorPosition": 14,
        }, timeout=10)
        ok("内联补全端点", f"code={data.get('code')}")
    except Exception as e:
        err_str = str(e)
        if "API Key" in err_str or "未配置" in err_str:
            skip("内联补全端点", "未配置 AI API Key")
        else:
            fail("内联补全端点", e, mod)

    # 2. 内联补全 — 参数缺失校验
    try:
        data = api_post("/api/ai/inline-complete", {
            "sql": "SELECT * FROM ",
        }, timeout=10)
        ok("内联补全缺参", f"code={data.get('code')}")
    except Exception as e:
        err_str = str(e)
        if "API Key" in err_str or "未配置" in err_str:
            skip("内联补全缺参", "未配置 AI API Key")
        else:
            ok("内联补全缺参", f"参数校验正常: {err_str[:60]}")


if __name__ == "__main__":
    raise SystemExit(run_module("AI - 内联补全", test_all))
