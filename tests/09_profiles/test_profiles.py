"""配置档案（同步/传输 Profile CRUD）"""
import uuid

from tests.config import MYSQL_DB
from tests.utils import api_get, api_post, api_delete, ok, fail, skip, run_module, get_module_name

_sync_id = None
_transfer_id = None


def _create_and_verify(path, name, mod, label, datasource_id):
    """创建 Profile 并回读验证落库;返回 id(失败返回 None)"""
    data = api_post(path, {
        "name": name,
        "sourceDatasourceId": datasource_id,
        "sourceDatabaseName": MYSQL_DB,
        "targetDatasourceId": datasource_id,
        "targetDatabaseName": MYSQL_DB,
    })
    result = data["data"]
    rid = result.get("id") if isinstance(result, dict) else result
    assert rid, f"{label} 创建未返回 id"
    # 回读验证
    listing = api_get(path)
    items = listing.get("data") or []
    if not any((p.get("id") == rid) for p in items):
        fail(f"{label}-回读", f"创建后列表中未找到 id={rid}", mod)
        return None
    ok(f"{label}", f"id={rid}")
    return rid


def _delete_and_verify(path, rid, mod, label):
    """删除 Profile 并回读验证已消失"""
    api_delete(f"{path}/{rid}")
    listing = api_get(path)
    items = listing.get("data") or []
    if any((p.get("id") == rid) for p in items):
        fail(f"{label}", f"删除后 id={rid} 仍在列表", mod)
    else:
        ok(f"{label}", f"id={rid}")


def test_all():
    global _sync_id, _transfer_id
    _sync_id = _transfer_id = None
    mod = get_module_name()
    fixture_id = None
    suffix = uuid.uuid4().hex[:10]
    try:
        created = api_post("/api/datasource", {
            "name": f"profile_h2_{suffix}",
            "dbType": "H2",
            "host": "localhost",
            "port": 0,
            "username": "sa",
            "password": "",
            "databaseName": f"profile_h2_{suffix}",
            "url": f"jdbc:h2:mem:profile_h2_{suffix};DB_CLOSE_DELAY=-1",
        })
        fixture_id = created["data"]["id"]
    except Exception as e:
        fail("创建 Profile 数据源前置", e, mod)

    # === 同步 Profile ===

    # 1. 列表
    try:
        data = api_get("/api/profile/sync")
        assert isinstance(data.get("data"), list), "同步 Profile 列表 data 应为 list"
        ok("同步 Profile 列表", f"count={len(data['data'])}")
    except Exception as e:
        fail("同步 Profile 列表", e, mod)

    # 2. 创建 + 回读
    if fixture_id:
        try:
            _sync_id = _create_and_verify(
                "/api/profile/sync", "auto_test_sync_profile", mod, "创建同步 Profile", fixture_id
            )
        except Exception as e:
            fail("创建同步 Profile", e, mod)
    else:
        skip("创建同步 Profile", "前置 H2 数据源创建失败")

    # 3. 删除 + 回读
    if _sync_id:
        try:
            _delete_and_verify("/api/profile/sync", _sync_id, mod, "删除同步 Profile")
        except Exception as e:
            fail("删除同步 Profile", e, mod)

    # === 传输 Profile ===

    # 4. 列表
    try:
        data = api_get("/api/profile/transfer")
        assert isinstance(data.get("data"), list), "传输 Profile 列表 data 应为 list"
        ok("传输 Profile 列表", f"count={len(data['data'])}")
    except Exception as e:
        fail("传输 Profile 列表", e, mod)

    # 5. 创建 + 回读
    if fixture_id:
        try:
            _transfer_id = _create_and_verify(
                "/api/profile/transfer", "auto_test_transfer_profile", mod, "创建传输 Profile", fixture_id
            )
        except Exception as e:
            fail("创建传输 Profile", e, mod)
    else:
        skip("创建传输 Profile", "前置 H2 数据源创建失败")

    # 6. 删除 + 回读
    if _transfer_id:
        try:
            _delete_and_verify("/api/profile/transfer", _transfer_id, mod, "删除传输 Profile")
        except Exception as e:
            fail("删除传输 Profile", e, mod)

    if fixture_id:
        try:
            api_delete(f"/api/datasource/{fixture_id}")
        except Exception as e:
            fail("清理 Profile 数据源前置", e, mod)


if __name__ == "__main__":
    raise SystemExit(run_module("配置档案", test_all))
