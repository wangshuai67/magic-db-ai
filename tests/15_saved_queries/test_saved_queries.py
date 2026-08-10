"""保存查询 API 回归测试"""
from tests.utils import api_get, api_post, api_put, api_delete, ok, fail, run_module, get_module_name


def test_all():
    mod = get_module_name()
    sq_id = None

    try:
        # list initial
        list_data = api_get("/api/saved-queries?dataSourceId=1")
        initial_count = len(list_data["data"])

        # create
        create_data = api_post("/api/saved-queries", {
            "name": "test-saved-query",
            "sqlContent": "SELECT 1",
            "dataSourceId": 1,
            "databaseName": "main"
        })
        sq_id = create_data["data"]["id"]
        ok("保存查询创建", f"id={sq_id}")

        # list
        list_data = api_get("/api/saved-queries?dataSourceId=1")
        if len(list_data["data"]) == initial_count + 1:
            ok("保存查询列表包含新建项")
        else:
            fail("保存查询列表包含新建项", f"expected {initial_count + 1}, got {len(list_data['data'])}", mod)

        # update
        api_put(f"/api/saved-queries/{sq_id}", {
            "name": "updated-saved-query",
            "sqlContent": "SELECT 2",
            "dataSourceId": 1,
            "databaseName": "main"
        })
        ok("保存查询更新")

        # delete
        api_delete(f"/api/saved-queries/{sq_id}")
        ok("保存查询删除")
        sq_id = None
    except Exception as e:
        fail("保存查询 CRUD", e, mod)
    finally:
        # 如果中途异常，尝试清理
        if sq_id:
            try:
                api_delete(f"/api/saved-queries/{sq_id}")
            except Exception:
                pass


if __name__ == "__main__":
    raise SystemExit(run_module("15 保存查询", test_all))
