"""SQL 片段 CRUD + 搜索 + 分类"""
from tests.utils import api_get, api_post, api_put, api_delete, ok, fail, run_module, get_module_name

_snippet_id = None


def test_all():
    global _snippet_id
    mod = get_module_name()

    # 1. 片段列表
    try:
        data = api_get("/api/snippets")
        snippets = data["data"]
        count = len(snippets) if isinstance(snippets, list) else 0
        ok("片段列表", f"{count} 条")
    except Exception as e:
        fail("片段列表", e, mod)

    # 2. 分类列表
    try:
        data = api_get("/api/snippets/categories")
        cats = data["data"]
        count = len(cats) if isinstance(cats, list) else 0
        ok("分类列表", f"{count} 个")
    except Exception as e:
        fail("分类列表", e, mod)

    # 3. 创建片段（必须返回 id，否则后续用例全部静默不执行）
    try:
        data = api_post("/api/snippets", {
            "title": "auto_test_snippet",
            "content": "SELECT 1;",
            "category": "测试",
        })
        result = data["data"]
        _snippet_id = result.get("id") if isinstance(result, dict) else result
        if _snippet_id:
            ok("创建片段", f"id={_snippet_id}")
        else:
            fail("创建片段", "创建未返回 id，结果未落库", mod)
    except Exception as e:
        fail("创建片段", e, mod)

    # 4. 更新片段（回读验证内容与标题已更新）
    if _snippet_id:
        try:
            api_put(f"/api/snippets/{_snippet_id}", {
                "title": "auto_test_snippet_updated",
                "content": "SELECT 2;",
                "category": "测试",
            })
            listing = api_get("/api/snippets", {"keyword": "auto_test_snippet_updated"})
            items = listing.get("data") or []
            hit = next((s for s in items if s.get("id") == _snippet_id), None)
            if hit and hit.get("content") == "SELECT 2;":
                ok("更新片段", f"id={_snippet_id}")
            else:
                fail("更新片段", f"回读未命中或内容未更新: {hit}", mod)
        except Exception as e:
            fail("更新片段", e, mod)

    # 5. 关键词搜索（刚创建的片段必须在结果中）
    if _snippet_id:
        try:
            data = api_get("/api/snippets", {"keyword": "auto_test"})
            items = data.get("data") or []
            if any(s.get("id") == _snippet_id for s in items):
                ok("片段搜索", f"命中 {len(items)} 条")
            else:
                fail("片段搜索", "结果中未找到刚创建的片段", mod)
        except Exception as e:
            fail("片段搜索", e, mod)

    # 6. 删除片段（回读验证已消失）
    if _snippet_id:
        try:
            api_delete(f"/api/snippets/{_snippet_id}")
            listing = api_get("/api/snippets")
            items = listing.get("data") or []
            if any(s.get("id") == _snippet_id for s in items):
                fail("删除片段", "删除后仍在列表", mod)
            else:
                ok("删除片段", f"id={_snippet_id}")
        except Exception as e:
            fail("删除片段", e, mod)


if __name__ == "__main__":
    raise SystemExit(run_module("SQL 片段", test_all))
