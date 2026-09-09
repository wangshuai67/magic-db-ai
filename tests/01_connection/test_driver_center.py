"""驱动中心内置目录与权威状态合同。"""
from tests.utils import api_get, fail, get_module_name, ok, run_module


# canonical 目录跟随 /api/db-types 动态计算；H2 是唯一不进入 Driver Center 的类型。
# 历史非 custom 行会保留，因此只校验 canonical 条目无缺失，不锁总行数。


def test_all():
    mod = get_module_name()
    try:
        response = api_get("/api/drivers")
        drivers = response["data"]
        builtin = [driver for driver in drivers if not driver.get("custom", False)]
        by_id = {driver["id"]: driver for driver in builtin}
        db_types = api_get("/api/db-types")["data"]
        expected_ids = {
            item["name"].lower().replace("_", "-") for item in db_types
        } - {"h2"}
        missing_ids = sorted(expected_ids - set(by_id))

        assert not missing_ids, f"驱动中心缺少 canonical 条目: {missing_ids}"
        assert "h2" not in by_id, "应用 classpath H2 不应出现在驱动中心"
        assert "mongodb-native" in by_id, "MongoDB Native 已由 Registry 管理，应作为 BUNDLED Native 播种"
        assert by_id["mongodb-native"].get("runtimeKind") == "NATIVE"
        assert by_id["mongodb-native"].get("availability") == "BUILT_IN"

        native_drivers = {"redis", "kafka"}
        vector_ports = {
            "qdrant": 6333,
            "milvus": 19530,
            "weaviate": 8080,
            "chroma": 8000,
        }
        for driver_id in native_drivers | set(vector_ports):
            driver = by_id.get(driver_id)
            assert driver is not None, f"驱动中心缺少 Native runtime: {driver_id}"
            assert driver.get("distribution") == "BUNDLED"
            assert driver.get("runtimeKind") == "NATIVE"
            assert driver.get("registryManaged") is True
            assert driver.get("availability") == "BUILT_IN"
            assert driver.get("libraries") == []
            if driver_id in vector_ports:
                assert driver.get("defaultPort") == vector_ports[driver_id]
                assert driver.get("category") in {"sql", "vector"}, \
                    f"Native vector category 不应为未知值: {driver.get('category')}"

        authoritative_fields = {
            "availability", "distribution", "runtimeKind", "registryManaged"
        }
        missing_fields = sorted(
            driver["id"] for driver in builtin
            if not authoritative_fields.issubset(driver)
        )
        assert not missing_fields, f"驱动状态字段缺失: {missing_fields}"
        ok("驱动中心内置目录", f"{len(expected_ids)} 个 canonical ID 无缺项；Native 与向量库分类/端口合同完整")
    except Exception as exc:
        fail("驱动中心内置目录", exc, mod)


if __name__ == "__main__":
    raise SystemExit(run_module("连接管理 - 驱动中心", test_all))
