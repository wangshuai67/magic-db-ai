"""数据源批量操作测试（批量测试/批量移动分组/批量删除）。"""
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

_created_ids = []


def test_all():
    global _created_ids
    _created_ids = []
    mod = get_module_name()

    # 准备测试数据：创建 3 个 H2 内存数据源用于批量操作
    datasources = []
    for i in range(3):
        suffix = uuid.uuid4().hex[:10]
        datasource_name = f"batch_test_{i}_{suffix}"
        database_name = f"batch_test_{i}_{suffix}"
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

        try:
            data = api_post("/api/datasource", payload)
            result = data["data"]
            ds_id = result.get("id") if isinstance(result, dict) else result
            assert ds_id is not None, f"创建数据源 {i} 返回 id 为空"
            _created_ids.append(ds_id)
            datasources.append({"id": ds_id, "name": datasource_name})
        except Exception as e:
            fail(f"准备测试数据-创建数据源{i}", e, mod)
            # 清理已创建的数据源
            for ds_id in _created_ids:
                try:
                    api_delete(f"/api/datasource/{ds_id}")
                except Exception:
                    pass
            return

    if len(_created_ids) < 3:
        skip("批量测试连接", "前置数据源创建失败，依赖用例不重复计为失败")
        skip("批量移动分组", "前置数据源创建失败，依赖用例不重复计为失败")
        skip("批量删除", "前置数据源创建失败，依赖用例不重复计为失败")
        skip("批量操作超限", "前置数据源创建失败，依赖用例不重复计为失败")
        return

    # 1. 批量测试连接（正常场景）
    try:
        payload = {"ids": _created_ids[:2]}  # 测试前 2 个
        data = api_post("/api/datasource/batch/test", payload)
        result = data["data"]
        assert "success" in result, "批量测试响应缺少 success 字段"
        assert "failed" in result, "批量测试响应缺少 failed 字段"
        assert "items" in result, "批量测试响应缺少 items 字段"
        assert result["success"] == 2, f"预期成功 2 项，实际 {result['success']}"
        assert result["failed"] == 0, f"预期失败 0 项，实际 {result['failed']}"
        ok("批量测试连接", f"成功测试 {result['success']} 个数据源")
    except Exception as e:
        fail("批量测试连接", e, mod)

    # 2. 批量测试连接（包含不存在的 ID）
    try:
        invalid_id = 999999999
        payload = {"ids": [_created_ids[0], invalid_id]}
        data = api_post("/api/datasource/batch/test", payload)
        result = data["data"]
        assert result["success"] >= 0, "批量测试包含无效 ID 时应部分成功"
        assert result["failed"] >= 1, "批量测试包含无效 ID 时应有失败项"
        items = result.get("items", [])
        failed_item = next((item for item in items if not item.get("success")), None)
        assert failed_item is not None, "应有失败项详情"
        assert "不存在" in failed_item.get("message", ""), "失败信息应包含'不存在'"
        ok("批量测试连接-包含无效ID", f"正确处理无效ID，成功 {result['success']}/失败 {result['failed']}")
    except Exception as e:
        fail("批量测试连接-包含无效ID", e, mod)

    # 3. 批量移动分组
    try:
        folder_path = f"批量测试分组_{uuid.uuid4().hex[:6]}"
        payload = {"ids": _created_ids, "folderPath": folder_path}
        data = api_put("/api/datasource/batch/folder", payload)
        result = data["data"]
        assert result["success"] == 3, f"预期成功 3 项，实际 {result['success']}"
        assert result["failed"] == 0, f"预期失败 0 项，实际 {result['failed']}"

        # 验证分组已更新
        ds = api_get(f"/api/datasource/{_created_ids[0]}")["data"]
        assert ds.get("folderPath") == folder_path, f"分组路径不匹配: {ds.get('folderPath')}"
        ok("批量移动分组", f"成功移动 {result['success']} 个数据源到「{folder_path}」")
    except Exception as e:
        fail("批量移动分组", e, mod)

    # 4. 批量移动分组（清空分组）
    try:
        payload = {"ids": _created_ids[:1], "folderPath": None}
        data = api_put("/api/datasource/batch/folder", payload)
        result = data["data"]
        assert result["success"] == 1, f"预期成功 1 项，实际 {result['success']}"

        # 验证分组已清空
        ds = api_get(f"/api/datasource/{_created_ids[0]}")["data"]
        folder = ds.get("folderPath") or ""
        assert folder == "" or folder is None, f"分组应为空，实际: {folder}"
        ok("批量移动分组-清空", "成功清空分组")
    except Exception as e:
        fail("批量移动分组-清空", e, mod)

    # 5. 批量操作超限（>50 个）
    try:
        # 构造 51 个 ID（实际只有 3 个有效，其余填充）
        large_ids = _created_ids + [999999900 + i for i in range(48)]
        payload = {"ids": large_ids}
        api_post("/api/datasource/batch/test", payload)
        fail("批量操作超限", "应拒绝超过 50 个 ID 的请求但成功了", mod)
    except ApiError as e:
        assert e.code in (400, 500), f"异常状态码: {e.code}"
        assert "50" in str(e.msg or e), f"错误信息应包含限制数量: {e}"
        ok("批量操作超限", "正确拒绝超过 50 个的批量请求")
    except Exception as e:
        fail("批量操作超限", f"返回了非 API 业务异常: {e}", mod)

    # 6. 批量删除（正常场景）
    try:
        payload = {"ids": _created_ids}
        data = api_delete("/api/datasource/batch", body=payload)
        result = data["data"]
        assert result["success"] == 3, f"预期成功 3 项，实际 {result['success']}"
        assert result["failed"] == 0, f"预期失败 0 项，实际 {result['failed']}"

        # 验证已删除
        remaining_ids = {item["id"] for item in api_get("/api/datasource/list")["data"]}
        for ds_id in _created_ids:
            assert ds_id not in remaining_ids, f"删除后列表仍包含 id={ds_id}"

        _created_ids = []  # 已删除，清空列表
        ok("批量删除", "成功批量删除 3 个数据源")
    except Exception as e:
        fail("批量删除", e, mod)

    # 7. 批量删除（包含不存在的 ID）
    try:
        invalid_id = 999999999
        payload = {"ids": [invalid_id]}
        data = api_delete("/api/datasource/batch", body=payload)
        result = data["data"]
        assert result["failed"] == 1, "删除不存在的 ID 应失败"
        items = result.get("items", [])
        failed_item = next((item for item in items if not item.get("success")), None)
        assert failed_item is not None, "应有失败项详情"
        assert "不存在" in failed_item.get("message", ""), "失败信息应包含'不存在'"
        ok("批量删除-无效ID", "正确处理不存在的 ID")
    except Exception as e:
        fail("批量删除-无效ID", e, mod)

    # 清理：删除用例失败时尽力清理剩余数据源
    if _created_ids:
        for ds_id in _created_ids:
            try:
                api_delete(f"/api/datasource/{ds_id}")
            except Exception:
                pass


if __name__ == "__main__":
    raise SystemExit(run_module("连接管理 - 批量操作", test_all))
