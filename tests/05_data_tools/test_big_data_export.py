"""大数据导出 — 估算、创建任务、查询、删除"""
import os
import time
from tests.config import *
from tests.config import check_mysql_available
from tests.utils import api_get, api_post, api_delete, ok, fail, skip, run_module, get_module_name


def _wait_for_export_task(task_id, timeout=60):
    """轮询等待导出任务到达终态，返回最终状态"""
    deadline = time.time() + timeout
    while time.time() < deadline:
        data = api_get(f"/api/data-export/tasks/{task_id}")
        status = data.get("data", {}).get("status")
        if status in ("SUCCESS", "COMPLETED", "FAILED", "CANCELLED", "ERROR"):
            return status
        time.sleep(1)
    return "TIMEOUT"


def _find_user_db_with_tables(ds_id):
    """找到第一个有表的用户库，返回 (db_name, [tables])"""
    try:
        data = api_get("/api/metadata/databases", {"dataSourceId": ds_id})
        sys_dbs = {"information_schema", "performance_schema", "sys", "mysql",
                   "INFORMATION_SCHEMA", "default", "system",
                   "oceanbase", "postgres", "template0", "template1"}
        for db in data["data"]:
            if db in sys_dbs:
                continue
            t = api_get("/api/metadata/tables", {"dataSourceId": ds_id, "databaseName": db})
            if t["data"] and len(t["data"]) > 0:
                return db, t["data"]
    except Exception:
        pass
    return None, []


def test_all():
    mod = get_module_name()

    if not os.environ.get('ENABLE_REAL_DB_TESTS'):
        for name in ["大数据导出-估算", "大数据导出-创建任务", "大数据导出-查询任务",
                     "大数据导出-任务列表", "大数据导出-删除任务"]:
            skip(name, "真实 DB 测试需显式设置 ENABLE_REAL_DB_TESTS=1")
        return

    if not check_mysql_available():
        for name in ["大数据导出-估算", "大数据导出-创建任务", "大数据导出-查询任务",
                     "大数据导出-任务列表", "大数据导出-删除任务"]:
            skip(name, "MySQL 服务器不可达")
        return

    db, tables = _find_user_db_with_tables(MYSQL_DS_ID)
    if not db or not tables:
        for name in ["大数据导出-估算", "大数据导出-创建任务", "大数据导出-查询任务",
                     "大数据导出-任务列表", "大数据导出-删除任务"]:
            skip(name, "未找到有表的用户库")
        return

    first_table = tables[0]
    task_id = None

    # 1. 估算导出数据量
    try:
        data = api_post("/api/data-export/estimate", {
            "dataSourceId": MYSQL_DS_ID,
            "databaseName": db,
            "sourceType": "TABLE",
            "tableName": first_table,
            "format": "CSV",
            "channel": "BIG_DATA",
        })
        result = data.get("data", {})
        ok("大数据导出-估算", f"estimatedRows={result.get('estimatedRows')}")
    except Exception as e:
        fail("大数据导出-估算", e, mod)

    # 2. 创建导出任务
    try:
        data = api_post("/api/data-export/tasks", {
            "dataSourceId": MYSQL_DS_ID,
            "databaseName": db,
            "sourceType": "TABLE",
            "tableName": first_table,
            "format": "CSV",
            "channel": "BIG_DATA",
            "fileName": f"test_big_data_export_{first_table}",
            "splitRows": 10000,
            "includeHeader": True,
            "maxRows": 1000,
        })
        result = data.get("data", {})
        assert isinstance(result, dict), f"创建任务返回类型异常: {type(result)}"
        task_id = result.get("taskId") or result.get("id")
        ok("大数据导出-创建任务", f"taskId={task_id}")
    except Exception as e:
        fail("大数据导出-创建任务", e, mod)

    # 3. 查询任务详情（等待终态，必须成功完成）
    final_status = None
    if task_id:
        try:
            final_status = _wait_for_export_task(task_id)
            assert final_status in ("SUCCESS", "COMPLETED"), f"导出任务未成功完成: {final_status}"
            ok("大数据导出-查询任务", f"status={final_status}")
        except Exception as e:
            fail("大数据导出-查询任务", e, mod)

    # 4. 任务列表（必须能查到刚创建的任务）
    try:
        data = api_get("/api/data-export/tasks", {"page": 1, "pageSize": 20})
        result = data.get("data", {})
        total = result.get("total")
        assert isinstance(total, int) and total >= 1, f"任务列表为空: {result}"
        ok("大数据导出-任务列表", f"total={total}")
    except Exception as e:
        fail("大数据导出-任务列表", e, mod)

    # 5. 删除任务（清理，删后必须查不到）
    if task_id:
        try:
            if final_status in ("SUCCESS", "COMPLETED", "FAILED", "CANCELLED", "ERROR"):
                api_delete(f"/api/data-export/tasks/{task_id}")
                try:
                    api_get(f"/api/data-export/tasks/{task_id}")
                    fail("大数据导出-删除任务", "删除后仍可查询到任务", mod)
                except Exception:
                    ok("大数据导出-删除任务", f"taskId={task_id} 已删除")
            else:
                fail("大数据导出-删除任务", f"任务 60s 内未到终态(status={final_status})，无法安全删除", mod)
        except Exception as e:
            fail("大数据导出-删除任务", e, mod)


if __name__ == "__main__":
    raise SystemExit(run_module("数据工具 - 大数据导出", test_all))
