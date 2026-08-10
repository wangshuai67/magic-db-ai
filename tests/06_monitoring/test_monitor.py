"""服务器监控（状态/进程/变量/慢查询）"""
from tests.config import *
from tests.config import check_mysql_available
from tests.utils import api_get, api_post, ok, fail, skip, run_module, get_module_name


def test_all():
    mod = get_module_name()

    if not check_mysql_available():
        for name in ["服务器状态", "进程列表", "服务器变量", "慢查询", "Kill 进程"]:
            skip(name, "MySQL 服务器不可达")
        return

    endpoints = [
        ("服务器状态", "/api/monitoring/status", {"dataSourceId": MYSQL_DS_ID}),
        ("进程列表", "/api/monitoring/process-list", {"dataSourceId": MYSQL_DS_ID}),
        ("服务器变量", "/api/monitoring/variables", {"dataSourceId": MYSQL_DS_ID}),
        ("慢查询", "/api/monitoring/slow-queries", {"dataSourceId": MYSQL_DS_ID}),
    ]

    for name, path, params in endpoints:
        try:
            data = api_get(path, params)
            result = data["data"]
            # 结构断言:状态/变量必须是 dict,进程/慢查询必须是 list,不得只打印类型
            if name in ("服务器状态", "服务器变量"):
                assert isinstance(result, dict) and result, f"{name} 应为非空 dict，实际 {type(result)}"
            else:
                assert isinstance(result, list), f"{name} 应为 list，实际 {type(result)}"
            detail = f"keys: {list(result.keys())[:3]}" if isinstance(result, dict) else f"{len(result)} 条"
            ok(name, detail)
        except Exception as e:
            fail(name, e, mod)

    # Kill 进程 — 只 kill 本测试自己发起的 SLEEP 查询,绝不碰列表里的陌生进程
    import threading
    import time

    def _sleep_query():
        try:
            api_post("/api/sql/execute", {
                "dataSourceId": MYSQL_DS_ID,
                "sql": "SELECT SLEEP(60)",
                "databaseName": MYSQL_DB,
            }, timeout=90)
        except Exception:
            pass

    try:
        threading.Thread(target=_sleep_query, daemon=True).start()
        time.sleep(3)
        proc_list = api_get("/api/monitoring/process-list", {"dataSourceId": MYSQL_DS_ID}).get("data") or []
        target = next((p for p in proc_list if "SLEEP" in str(p.get("info", "")).upper()), None)
        if not target:
            skip("Kill 进程", "未找到本测试发起的 SLEEP 进程")
        else:
            pid = target.get("id")
            api_post("/api/monitoring/kill-process", None, params={
                "dataSourceId": MYSQL_DS_ID,
                "processId": pid,
            })
            time.sleep(1)
            after = api_get("/api/monitoring/process-list", {"dataSourceId": MYSQL_DS_ID}).get("data") or []
            if any(str(p.get("id")) == str(pid) for p in after):
                fail("Kill 进程", f"pid={pid} kill 后仍在进程列表", mod)
            else:
                ok("Kill 进程", f"pid={pid} 已终止并从列表消失")
    except Exception as e:
        fail("Kill 进程", e, mod)


if __name__ == "__main__":
    raise SystemExit(run_module("服务器监控", test_all))
