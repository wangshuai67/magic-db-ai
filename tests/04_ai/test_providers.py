"""AI 提供商列表"""
from tests.utils import api_get, ok, fail, run_module, get_module_name


def test_all():
    mod = get_module_name()
    try:
        data = api_get("/api/ai/providers")
        providers = data["data"]
        ok("AI 提供商列表", f"{len(providers.get('providers', [])) if isinstance(providers, dict) else 'N/A'} 个")
    except Exception as e:
        fail("AI 提供商列表", e, mod)


if __name__ == "__main__":
    raise SystemExit(run_module("AI - 提供商", test_all))
