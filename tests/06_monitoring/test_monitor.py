"""服务器监控（状态/进程/变量/慢查询）"""
import threading
import time
import uuid

from tests.config import *
from tests.config import check_mysql_available, get_mysql_ds_id
from tests.utils import api_get, api_post, ok, fail, skip, run_module, get_module_name


def test_all():
    mod = get_module_name()

    if not check_mysql_available():
        for name in ["服务器状态", "进程列表", "服务器变量", "慢查询", "Kill 进程"]:
            skip(name, "MySQL 服务器不可达")
        return

    ds_id = get_mysql_ds_id()
    endpoints = [
        ("服务器状态", "/api/monitoring/status", {"dataSourceId": ds_id}),
        ("进程列表", "/api/monitoring/process-list", {"dataSourceId": ds_id}),
        ("服务器变量", "/api/monitoring/variables", {"dataSourceId": ds_id}),
        ("慢查询", "/api/monitoring/slow-queries", {"dataSourceId": ds_id}),
    ]

    for name, path, params in endpoints:
        try:
            data = api_get(path, params)
            result = data["data"]
            if name in ("服务器状态", "服务器变量"):
                assert isinstance(result, dict) and result, f"{name} 应为非空 dict，实际 {type(result)}"
            else:
                assert isinstance(result, list), f"{name} 应为 list，实际 {type(result)}"
            detail = f"keys: {list(result.keys())[:3]}" if isinstance(result, dict) else f"{len(result)} 条"
            ok(name, detail)
        except Exception as e:
            fail(name, e, mod)

    # 只识别并终止带本轮唯一 SQL 注释的 SLEEP，绝不匹配其他会话。
    marker = f"mdb_e2e_{uuid.uuid4().hex[:10]}_monitor"
    sleep_sql = f"SELECT /* {marker} */ SLEEP(60)"

    def _sleep_query():
        api_post("/api/sql/execute", {
            "dataSourceId": ds_id,
            "sql": sleep_sql,
            "databaseName": MYSQL_DB,
        }, timeout=90)

    thread = threading.Thread(target=_sleep_query, daemon=True)
    try:
        thread.start()
        time.sleep(3)
        proc_list = api_get("/api/monitoring/process-list", {"dataSourceId": ds_id}).get("data") or []
        target = next((p for p in proc_list if marker in str(p.get("info") or "")), None)
        assert target is not None, f"未找到本测试唯一标记的 SLEEP 进程: {marker}"
        pid = target.get("id")
        api_post("/api/monitoring/kill-process", None, params={
            "dataSourceId": ds_id,
            "processId": pid,
        })
        time.sleep(1)
        after = api_get("/api/monitoring/process-list", {"dataSourceId": ds_id}).get("data") or []
        assert not any(str(p.get("id")) == str(pid) for p in after), \
            f"pid={pid} kill 后仍在进程列表"
        ok("Kill 进程", f"pid={pid} 已终止并从列表消失")
    except Exception as e:
        fail("Kill 进程", e, mod)
    finally:
        cleanup_errors = []
        try:
            residual = api_get("/api/monitoring/process-list", {"dataSourceId": ds_id}).get("data") or []
            for process in [p for p in residual if marker in str(p.get("info") or "")]:
                api_post("/api/monitoring/kill-process", None, params={
                    "dataSourceId": ds_id,
                    "processId": process.get("id"),
                })
            time.sleep(0.5)
            remaining = api_get("/api/monitoring/process-list", {"dataSourceId": ds_id}).get("data") or []
            assert not any(marker in str(p.get("info") or "") for p in remaining), \
                f"本轮 SLEEP 进程仍有残留: {marker}"
        except Exception as cleanup_exc:
            cleanup_errors.append(str(cleanup_exc))
        thread.join(timeout=10)
        if thread.is_alive():
            cleanup_errors.append(f"SLEEP 请求线程未退出: {marker}")
        if cleanup_errors:
            fail("Kill 进程清理", "; ".join(cleanup_errors), mod)


if __name__ == "__main__":
    raise SystemExit(run_module("服务器监控", test_all))
