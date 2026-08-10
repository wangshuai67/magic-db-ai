"""通用设置 — 运行时设置与用户设置"""
from tests.utils import api_get, api_put, api_put_text, ok, fail, run_module, get_module_name


def _put_settings_raw(key, value, timeout=30):
    """用户设置接口接收原始字符串，需要 text/plain 方式提交"""
    return api_put_text("/api/settings", params={"key": key}, data=value, timeout=timeout)


def test_all():
    mod = get_module_name()

    # 1. 获取运行时设置
    try:
        data = api_get("/api/settings/runtime")
        result = data.get("data", {})
        assert isinstance(result, dict), f"运行时设置应为dict: {type(result)}"
        ok("获取运行时设置", f"keys={list(result.keys())}")
    except Exception as e:
        fail("获取运行时设置", e, mod)

    # 2. 更新运行时设置（读取原值、修改、恢复，避免副作用）
    original_mode = None
    original_heap = None
    updated_ok = False
    try:
        data = api_get("/api/settings/runtime")
        original_runtime = data.get("data", {}).get("settings", {}) or {}
        original_mode = original_runtime.get("backendMaxHeapMode")
        original_heap = original_runtime.get("backendMaxHeapMb")

        data = api_put("/api/settings/runtime", {
            "backendMaxHeapMode": "custom",  # 改用小写，后端比较大小写
            "backendMaxHeapMb": 2048,
        })
        result = data.get("data", {})
        returned_mode = result.get("settings", {}).get("backendMaxHeapMode")

        # 断言：返回的 mode 应与发送的一致（或明确是合理的降级）
        assert returned_mode == "custom", \
            f"发送 custom + 2048，期望返回 custom，实际返回 {returned_mode}（可能静默降级）"

        updated_ok = True
        ok("更新运行时设置", f"mode={returned_mode}")
    except Exception as e:
        fail("更新运行时设置", e, mod)
    finally:
        # 无论更新是否成功，都尝试恢复原值
        restore_payload = {}
        if original_mode is not None:
            restore_payload["backendMaxHeapMode"] = original_mode
        if original_heap is not None:
            restore_payload["backendMaxHeapMb"] = original_heap
        if restore_payload:
            try:
                api_put("/api/settings/runtime", restore_payload)
            except Exception as restore_err:
                if updated_ok:
                    fail("更新运行时设置-恢复", restore_err, mod)

    # 3. 获取用户设置（global）
    try:
        data = api_get("/api/settings", {"key": "global"})
        ok("获取用户设置", f"value={data.get('data')}")
    except Exception as e:
        fail("获取用户设置", e, mod)

    # 4. 更新用户设置（global）并恢复
    original = None
    updated_user = False
    try:
        original = api_get("/api/settings", {"key": "global"}).get("data", "{}")
        test_payload = '{"_test_marker_":"task9"}'
        _put_settings_raw("global", test_payload)
        data = api_get("/api/settings", {"key": "global"})
        if data.get("data") == test_payload:
            updated_user = True
            ok("更新用户设置", "value validated")
        else:
            fail("更新用户设置", f"回读值不匹配: {data.get('data')}", mod)
    except Exception as e:
        fail("更新用户设置", e, mod)
    finally:
        if original is not None:
            try:
                _put_settings_raw("global", original)
            except Exception as restore_err:
                if updated_user:
                    fail("更新用户设置-恢复", restore_err, mod)


if __name__ == "__main__":
    raise SystemExit(run_module("通用设置", test_all))
