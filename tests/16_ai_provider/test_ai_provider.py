"""AI 提供商配置 API 回归测试"""
from tests.utils import api_get, api_post, api_delete, ok, fail, run_module, get_module_name


def test_all():
    mod = get_module_name()

    # 1. AI 提供商配置列表
    try:
        data = api_get("/api/ai/provider-configs")
        ok("AI 提供商配置列表", f"count={len(data['data'])}")
    except Exception as e:
        fail("AI 提供商配置列表", e, mod)

    # 2. AI 提供商模板列表
    try:
        data = api_get("/api/ai/provider-configs/templates")
        ok("AI 提供商模板列表", f"count={len(data['data'])}")
    except Exception as e:
        fail("AI 提供商模板列表", e, mod)

    # 3. 保存并删除测试配置（保存后必须回读到，否则保存未落库）
    provider_key = "test-provider"
    saved_id = None
    try:
        api_post("/api/ai/provider-configs", {
            "providerKey": provider_key,
            "providerName": "Test Provider",
            "providerType": "openai_compatible",
            "apiKey": "sk-test",
            "baseUrl": "https://example.com/v1",
            "model": "test-model",
            "enabled": True
        })

        all_data = api_get("/api/ai/provider-configs/all")
        found = next((c for c in all_data["data"] if c.get("providerKey") == provider_key), None)
        if not found:
            fail("AI 提供商配置保存", "保存后列表中未找到 test-provider，保存未生效", mod)
            return
        saved_id = found["id"]
        ok("AI 提供商配置保存", f"id={saved_id}")

        api_delete(f"/api/ai/provider-configs/{saved_id}")
        # 回读验证删除生效
        after = api_get("/api/ai/provider-configs/all")
        if any(c.get("providerKey") == provider_key for c in after["data"]):
            fail("AI 提供商配置删除", "删除后仍存在于列表", mod)
        else:
            ok("AI 提供商配置删除", f"id={saved_id}")
    except Exception as e:
        fail("AI 提供商配置保存/删除", e, mod)
        # 异常兜底清理,避免留下启用的假配置
        if saved_id:
            try:
                api_delete(f"/api/ai/provider-configs/{saved_id}")
            except Exception:
                pass


if __name__ == "__main__":
    raise SystemExit(run_module("16 AI 提供商配置", test_all))
