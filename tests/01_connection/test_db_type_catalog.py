"""数据库类型目录、能力清单与驱动中心三方一致性合同。

这个模块存在的原因：历史上出现过「DbTypeEnum 加了类型、DatabaseCapabilityManifest 没加」，
后端 manifest 的启动断言直接抛 IllegalStateException，服务起不来。API 层面逐项核对三个来源，
任何一侧漏接线都会在这里失败，而不是等到启动崩溃。
"""
from tests.utils import api_get, fail, get_module_name, ok, run_module


# 类型数从实时 /api/db-types 推导；禁止把历史数字固化为长期合同。

# 二次扩展新增类型：只有类型 / 能力 / 方言 / 驱动合同，未做真实实例联调。
# 按 CLAUDE.md TASK-019 的分层口径，它们保持保守能力档（只读 + EXPLAIN + 导出）。
UNVERIFIED_ENGINES = {
    "SNOWFLAKE", "FIREBIRD", "SYBASE", "SAP_HANA",
    "VERTICA", "TERADATA", "EXASOL", "HIGHGO", "VASTBASE",
}

# 复用已有驱动 family、方言与已验证类型同族，因此不降级为保守档。
REUSED_FAMILY_TYPES = {"YUGABYTEDB", "ALLOYDB", "SINGLESTORE"}

NEW_TYPES = UNVERIFIED_ENGINES | REUSED_FAMILY_TYPES

# H2 由应用 classpath 提供，是唯一不进入 Driver Center 的类型。
DRIVER_CATALOG_EXCLUDED = {"h2"}


def _check_type_list():
    types = api_get("/api/db-types")["data"]
    names = {item["name"] for item in types}

    assert types, "/api/db-types 不能为空"
    assert len(names) == len(types), "类型名存在重复"

    missing = sorted(NEW_TYPES - names)
    assert not missing, f"新增类型未出现在 /api/db-types: {missing}"

    for item in types:
        assert item.get("displayName"), f"{item['name']} 缺少 displayName"
        # NoSQL 没有 JDBC 驱动类，其余必须有。
        if item["name"] not in {
            "MONGODB_NATIVE", "REDIS", "KAFKA", "RABBITMQ", "ROCKETMQ", "ZOOKEEPER", "PULSAR",
            "QDRANT", "MILVUS", "WEAVIATE", "CHROMA",
        }:
            assert item.get("driverClass"), f"{item['name']} 缺少 driverClass"

    return names


def _check_capabilities(type_names):
    capabilities = api_get("/api/db-types/capabilities")["data"]
    by_type = {c["databaseType"]: c for c in capabilities}

    assert len(capabilities) == len(type_names), (
        f"能力清单应覆盖 {len(type_names)} 种类型，实际 {len(capabilities)} 种"
    )
    assert set(by_type) == type_names, (
        f"能力清单与类型列表不一致，差集: {sorted(set(by_type) ^ type_names)}"
    )

    for db_type, capability in by_type.items():
        assert capability.get("knownType") is True, f"{db_type} 未被识别为已知类型"
        assert capability.get("schemaStrategy"), f"{db_type} 缺少 schemaStrategy"
        assert capability.get("dialectFamily"), f"{db_type} 缺少 dialectFamily"
        assert capability.get("identifierQuote"), f"{db_type} 缺少 identifierQuote"
        features = capability.get("features") or {}
        assert features, f"{db_type} 缺少 features"
        # 关闭的能力必须给出原因，避免出现无法解释的灰按钮。
        for name, support in features.items():
            if support.get("supported") is False:
                assert support.get("reason"), f"{db_type}.{name} 关闭但未给出原因"

    return by_type


def _check_unverified_engines_stay_conservative(by_type):
    for db_type in sorted(UNVERIFIED_ENGINES):
        features = by_type[db_type]["features"]
        for locked in ("tableDataEdit", "ddl", "routineExecution"):
            supported = features[locked]["supported"]
            assert supported is False, (
                f"{db_type}.{locked} 被标为已支持，但该引擎尚未做真实实例联调"
            )
        # 读取路径仍必须可用，否则这些类型加了也没意义。
        assert features["explain"]["supported"] is True, f"{db_type} 应支持 EXPLAIN"
        assert features["exportData"]["supported"] is True, f"{db_type} 应支持导出"


def _check_driver_catalog(type_names):
    drivers = api_get("/api/drivers")["data"]
    builtin = {d["id"]: d for d in drivers if not d.get("custom", False)}

    expected_ids = {
        name.lower().replace("_", "-") for name in type_names
    } - DRIVER_CATALOG_EXCLUDED

    missing = sorted(expected_ids - set(builtin))
    assert not missing, f"驱动中心目录缺少条目: {missing}"

    for driver_id in DRIVER_CATALOG_EXCLUDED:
        assert driver_id not in builtin, f"{driver_id} 不应出现在驱动中心目录"

    for db_type in sorted(NEW_TYPES):
        driver = builtin[db_type.lower().replace("_", "-")]
        assert driver.get("availability"), f"{db_type} 驱动缺少 availability"
        assert driver.get("category"), f"{db_type} 驱动缺少 category"
        # 非 NoSQL 必须给出可安装的库条目，否则用户看到一个装不上的驱动。
        assert driver.get("libraries"), f"{db_type} 驱动缺少 libraries"

    return builtin


def test_all():
    mod = get_module_name()

    try:
        type_names = _check_type_list()
        ok("数据库类型目录", f"{len(type_names)} 种类型，含本轮跟踪类型 {len(NEW_TYPES)} 种")
    except Exception as exc:
        fail("数据库类型目录", exc, mod)
        return

    try:
        by_type = _check_capabilities(type_names)
        ok("能力清单一致性", f"{len(type_names)} 种类型逐项覆盖，关闭项均有原因")
    except Exception as exc:
        fail("能力清单一致性", exc, mod)
        return

    try:
        _check_unverified_engines_stay_conservative(by_type)
        ok("未联调引擎保守档", f"{len(UNVERIFIED_ENGINES)} 类保持只读 + EXPLAIN + 导出")
    except Exception as exc:
        fail("未联调引擎保守档", exc, mod)

    try:
        builtin = _check_driver_catalog(type_names)
        ok("驱动中心目录覆盖", f"{len(builtin)} 项，与类型目录一一对应")
    except Exception as exc:
        fail("驱动中心目录覆盖", exc, mod)


if __name__ == "__main__":
    raise SystemExit(run_module("连接管理 - 数据库类型目录", test_all))
