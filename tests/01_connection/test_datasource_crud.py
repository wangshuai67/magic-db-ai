"""数据源完整 CRUD（创建/更新/删除）及真实数据回查。"""
import uuid

from tests.utils import (
    ApiError,
    api_delete,
    api_get,
    api_post,
    api_put,
    fail,
    get_module_name,
    ok,
    run_module,
    skip,
)

_created_id = None


def test_all():
    global _created_id
    _created_id = None
    mod = get_module_name()
    suffix = uuid.uuid4().hex[:10]
    datasource_name = f"auto_test_h2_{suffix}"
    updated_name = f"{datasource_name}_updated"
    database_name = f"auto_test_h2_{suffix}"
    h2_url = f"jdbc:h2:mem:{database_name};DB_CLOSE_DELAY=-1"

    payload = {
        "name": datasource_name,
        "dbType": "H2",
        "host": "localhost",
        "port": 0,
        "username": "sa",
        "password": "",
        "databaseName": database_name,
        "url": h2_url,
    }

    # 1. 创建本地确定性的 H2 数据源，避免外部服务/凭据漂移污染 CRUD 结果。
    try:
        data = api_post("/api/datasource", payload)
        result = data["data"]
        _created_id = result.get("id") if isinstance(result, dict) else result
        assert _created_id is not None, "创建返回 id 为空"
        ok("创建数据源", f"id={_created_id}")
    except Exception as e:
        fail("创建数据源", e, mod)

    if not _created_id:
        for name in ("查询创建的数据源", "更新数据源", "新建数据源连通性", "删除数据源"):
            skip(name, "前置创建用例失败，依赖用例不重复计为失败")
    else:
        # 2. 查询并核对持久化后的真实数据。
        try:
            data = api_get(f"/api/datasource/{_created_id}")
            ds = data["data"]
            assert ds["name"] == datasource_name, f"名称不匹配: {ds['name']}"
            assert ds["dbType"] == "H2", f"类型不匹配: {ds['dbType']}"
            assert ds["url"] == h2_url, f"URL 不匹配: {ds['url']}"
            ok("查询创建的数据源", f"name={ds['name']}")
        except Exception as e:
            fail("查询创建的数据源", e, mod)

        # 3. 更新并再次回查，不能只检查 HTTP 200。
        try:
            updated = dict(payload, id=_created_id, name=updated_name)
            api_put(f"/api/datasource/{_created_id}", updated)
            ds = api_get(f"/api/datasource/{_created_id}")["data"]
            assert ds["name"] == updated_name, f"更新后名称不匹配: {ds['name']}"
            assert ds["url"] == h2_url, f"更新后 URL 不匹配: {ds['url']}"
            ok("更新数据源", f"name={ds['name']}")
        except Exception as e:
            fail("更新数据源", e, mod)

        # 4. 对刚保存的数据源执行真实连接。
        try:
            data = api_post(f"/api/datasource/{_created_id}/test")
            assert data["data"] is True, f"新建数据源连接失败: {data.get('message')}"
            ok("新建数据源连通性", "H2 内存库真实连接成功")
        except Exception as e:
            fail("新建数据源连通性", e, mod)

        # 5. 删除后通过列表回查，避免把任意查询异常误判为删除成功。
        try:
            deleted_id = _created_id
            api_delete(f"/api/datasource/{deleted_id}")
            remaining_ids = {item["id"] for item in api_get("/api/datasource/list")["data"]}
            assert deleted_id not in remaining_ids, f"删除后列表仍包含 id={deleted_id}"
            _created_id = None
            ok("删除数据源", f"id={deleted_id}")
        except Exception as e:
            fail("删除数据源", e, mod)

    # 6. 查询不存在的数据源必须返回明确的业务错误，而非任意异常即通过。
    try:
        api_get("/api/datasource/999999999")
        fail("查询不存在数据源", "应返回错误但成功了", mod)
    except ApiError as e:
        assert e.code in (404, 500), f"异常状态码: {e.code}"
        assert "不存在" in str(e.msg or e), f"错误语义不明确: {e}"
        ok("查询不存在数据源", "正确返回数据源不存在错误")
    except Exception as e:
        fail("查询不存在数据源", f"返回了非 API 业务异常: {e}", mod)

    # 删除用例失败时尽力清理，避免污染后续运行；清理失败保留原失败记录。
    if _created_id:
        try:
            api_delete(f"/api/datasource/{_created_id}")
        except Exception:
            pass


if __name__ == "__main__":
    raise SystemExit(run_module("连接管理 - 数据源CRUD", test_all))
