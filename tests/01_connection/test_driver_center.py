"""驱动中心内置目录与权威状态合同。"""
from tests.utils import api_get, fail, get_module_name, ok, run_module


# 目录数跟随 /api/db-types 动态计算；H2 是唯一不进入 Driver Center 的类型。


def test_all():
    mod = get_module_name()
    try:
        response = api_get("/api/drivers")
        drivers = response["data"]
        builtin = [driver for driver in drivers if not driver.get("custom", False)]
        by_id = {driver["id"]: driver for driver in builtin}
        db_types = api_get("/api/db-types")["data"]
        expected_builtin_count = len(db_types) - 1  # H2 only

        assert len(builtin) == expected_builtin_count, (
            f"内置驱动目录应为 {expected_builtin_count} 项，实际 {len(builtin)} 项"
        )
        assert "h2" not in by_id, "应用 classpath H2 不应出现在驱动中心"
        assert "mongodb-native" in by_id, "MongoDB Native 已由 Registry 管理，应作为 BUNDLED Native 播种"
        assert by_id["mongodb-native"].get("runtimeKind") == "NATIVE"
        assert by_id["mongodb-native"].get("availability") == "BUILT_IN"

        for driver_id in ("redis", "kafka"):
            driver = by_id.get(driver_id)
            assert driver is not None, f"驱动中心缺少 Native runtime: {driver_id}"
            assert driver.get("distribution") == "BUNDLED"
            assert driver.get("runtimeKind") == "NATIVE"
            assert driver.get("registryManaged") is True
            assert driver.get("availability") == "BUILT_IN"
            assert driver.get("libraries") == []

        authoritative_fields = {
            "availability", "distribution", "runtimeKind", "registryManaged"
        }
        missing_fields = sorted(
            driver["id"] for driver in builtin
            if not authoritative_fields.issubset(driver)
        )
        assert not missing_fields, f"驱动状态字段缺失: {missing_fields}"
        ok("驱动中心内置目录", f"{expected_builtin_count} 项；Redis/Kafka/MongoDB Native 状态合同完整")
    except Exception as exc:
        fail("驱动中心内置目录", exc, mod)


if __name__ == "__main__":
    raise SystemExit(run_module("连接管理 - 驱动中心", test_all))
