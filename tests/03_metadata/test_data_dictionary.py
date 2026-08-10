"""数据字典导出 + 重命名对象"""
from tests.config import *
from tests.config import check_mysql_available
from tests.utils import api_get, api_post, ok, fail, skip, run_module, get_module_name


def test_all():
    mod = get_module_name()

    if not check_mysql_available():
        skip("数据字典-HTML", "MySQL 服务器不可达")
        skip("数据字典-Markdown", "MySQL 服务器不可达")
        skip("重命名表", "MySQL 服务器不可达")
        return

    # 1. 数据字典 — HTML 格式
    try:
        data = api_get("/api/metadata/data-dictionary", {
            "dataSourceId": MYSQL_DS_ID,
            "databaseName": "bingdian_sql_demo1",
            "format": "html",
        })
        result = data.get("data", "")
        assert result, "数据字典 HTML 不应为空"
        ok("数据字典-HTML", f"长度={len(str(result))}")
    except Exception as e:
        fail("数据字典-HTML", e, mod)

    # 2. 数据字典 — Markdown 格式
    try:
        data = api_get("/api/metadata/data-dictionary", {
            "dataSourceId": MYSQL_DS_ID,
            "databaseName": "bingdian_sql_demo1",
            "format": "markdown",
        })
        result = data.get("data", "")
        assert result, "数据字典 Markdown 不应为空"
        ok("数据字典-Markdown", f"长度={len(str(result))}")
    except Exception as e:
        fail("数据字典-Markdown", e, mod)

    # 3. 重命名对象 — 需要找一张表来测试
    try:
        tbl_resp = api_get("/api/metadata/tables", {
            "dataSourceId": MYSQL_DS_ID,
            "databaseName": "bingdian_sql_demo1",
        })
        tables = tbl_resp.get("data", [])
        if tables:
            old_name = tables[0]
            new_name = old_name + "_renamed_test"
            data = api_post("/api/metadata/rename", {
                "dataSourceId": MYSQL_DS_ID,
                "databaseName": "bingdian_sql_demo1",
                "objectType": "table",
                "oldName": old_name,
                "newName": new_name,
            })
            ok("重命名表", f"code={data.get('code')}")
            # 改回原名
            try:
                api_post("/api/metadata/rename", {
                    "dataSourceId": MYSQL_DS_ID,
                    "databaseName": "bingdian_sql_demo1",
                    "objectType": "table",
                    "oldName": new_name,
                    "newName": old_name,
                })
            except Exception:
                pass
        else:
            skip("重命名表", "无表可测")
    except Exception as e:
        fail("重命名表", e, mod)


if __name__ == "__main__":
    raise SystemExit(run_module("元数据 - 数据字典与重命名", test_all))
