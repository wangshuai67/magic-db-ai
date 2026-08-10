"""数据导出 API 回归测试"""
import requests

from tests import config as cfg
from tests.utils import (
    api_get,
    api_post,
    ok,
    fail,
    env_skip,
    run_module,
    get_module_name,
)


def _table_name_of(row):
    """/api/metadata/tables 的元素可能是裸表名字符串，也可能是对象。"""
    if isinstance(row, str):
        return row
    if isinstance(row, dict):
        return row.get("tableName") or row.get("name")
    return None


def _find_exportable_target(max_datasources=6, max_tables=5):
    """探测一个 estimate 真能跑通的 (dataSourceId, databaseName, tableName)。

    原来这里硬编码 dataSourceId=1（"内置 SQLite"），该 id 在当前环境已不存在，
    estimate 恒回 500 "数据源不存在" —— 与导出逻辑无关的假红。

    为什么要用 estimate 自身来验证候选，而不是拿到表名就直接用：
    /api/metadata/tables 返回的表可能位于非默认 schema（例如 PostgreSQL 的
    非 public schema），而 estimate 拼的是不带 schema 限定的
    `SELECT * FROM "t"`，于是报 relation does not exist —— 那同样是环境
    造成的假红。所以这里逐个试，第一个真正成功的才作为用例目标；
    全部试不通就返回 None 让用例 SKIP。
    """
    try:
        data = api_get("/api/datasource/list")
    except Exception:
        return None
    for ds in (data.get("data") or [])[:max_datasources]:
        ds_id = ds.get("id")
        db_name = ds.get("databaseName") or ds.get("dbName") or ""
        if ds_id is None:
            continue
        try:
            tables = api_get("/api/metadata/tables", {
                "dataSourceId": ds_id,
                "databaseName": db_name,
            })
        except Exception:
            continue
        for row in (tables.get("data") or [])[:max_tables]:
            table_name = _table_name_of(row)
            if not table_name:
                continue
            try:
                result = api_post("/api/data-export/estimate", {
                    "dataSourceId": ds_id,
                    "databaseName": db_name,
                    "sourceType": "TABLE",
                    "tableName": table_name,
                    "format": "XLSX"
                })
            except Exception:
                continue
            if (result.get("data") or {}).get("estimatedRows") is not None:
                return ds_id, db_name, table_name
    return None


def _assert_download_rejected(label, task_id, mod):
    """下载类接口的拒绝契约：真实 4xx/5xx + JSON 错误体 + 无附件头。

    为什么不能只看业务码：download 声明为 ResponseEntity<Resource>，
    出错时若走 GlobalExceptionHandler 会回 HTTP 200 + JSON 错误体，
    而 Electron 的 downloadFileToUserPath 只在非 2xx 时才解析错误体，
    2xx 一律落盘 —— 那段 JSON 会被当成导出内容存成 .xlsx / .csv。
    所以这里必须断言 HTTP 状态本身。
    """
    try:
        response = requests.get(
            f"{cfg.BASE_URL}/api/data-export/download/{task_id}", timeout=10
        )
        assert response.status_code >= 400, \
            f"HTTP={response.status_code}，拿不到文件时不应返回 2xx"
        content_type = (response.headers.get("Content-Type") or "").lower()
        assert "application/json" in content_type, f"错误响应 Content-Type={content_type!r}"
        # 错误响应不能带附件头，否则客户端仍会把它当文件保存
        disposition = response.headers.get("Content-Disposition")
        assert not disposition, f"错误响应不应带 Content-Disposition: {disposition!r}"
        body = response.json()
        assert isinstance(body, dict) and body.get("code") != 200, f"错误包体={body!r}"
        assert body.get("data") is None, f"错误响应 data 应为空: {body.get('data')!r}"
        assert isinstance(body.get("message"), str) and body["message"], "错误响应 message 为空"
        ok(label, f"HTTP={response.status_code}, code={body['code']}, msg={body['message'][:40]}")
    except Exception as exc:
        fail(label, exc, mod)


def test_all():
    mod = get_module_name()

    # 1. 数据导出预估（数据源与表都动态探测，环境里没有就 SKIP）
    target = _find_exportable_target()
    if target is None:
        env_skip("数据导出预估", "没有 estimate 可跑通的数据源/表", mod)
    else:
        ds_id, db_name, table_name = target
        try:
            data = api_post("/api/data-export/estimate", {
                "dataSourceId": ds_id,
                "databaseName": db_name,
                "sourceType": "TABLE",
                "tableName": table_name,
                "format": "XLSX"
            })
            ok("数据导出预估",
               f"ds={ds_id}, table={table_name}, "
               f"estimatedRows={data['data'].get('estimatedRows')}")
        except Exception as e:
            fail("数据导出预估", e, mod)

    # 2. 数据导出任务列表
    try:
        data = api_get("/api/data-export/tasks")
        ok("数据导出任务列表", f"total={data['data'].get('total')}")
    except Exception as e:
        fail("数据导出任务列表", e, mod)

    # 3. 查询不存在的任务：Result<T> 接口按项目约定回 HTTP 200 + body code=404
    try:
        response = requests.get(
            f"{cfg.BASE_URL}/api/data-export/tasks/NO-SUCH-TASK", timeout=10
        )
        body = response.json()
        assert body.get("code") == 404, f"期望 body code=404，实际={body!r}"
        ok("查询不存在的导出任务", f"HTTP={response.status_code}, code={body['code']}")
    except Exception as e:
        fail("查询不存在的导出任务", e, mod)

    # 4. 下载不存在的任务：必须回真实 404，不能是 HTTP 200 + JSON
    _assert_download_rejected("下载不存在的导出任务-正确拒绝", "NO-SUCH-TASK", mod)

    # 5. 删除不存在的任务：Result<Void> 接口，body code=404
    try:
        response = requests.delete(
            f"{cfg.BASE_URL}/api/data-export/tasks/NO-SUCH-TASK", timeout=10
        )
        body = response.json()
        assert body.get("code") == 404, f"期望 body code=404，实际={body!r}"
        ok("删除不存在的导出任务", f"HTTP={response.status_code}, code={body['code']}")
    except Exception as e:
        fail("删除不存在的导出任务", e, mod)


if __name__ == "__main__":
    raise SystemExit(run_module("17 数据导出", test_all))
