"""工具使用记录 API 测试"""
import sys
import os
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(__file__))))

import tests.utils as u
import tests.config as cfg
from tests.config import *
from tests.config import check_mysql_available

BASE = "/api/tool-records"


def _payload(envelope):
    """Result 信封解包:api_get 返回 {code,message,data},分页载荷在 data 里"""
    payload = envelope.get("data")
    assert isinstance(payload, dict), f"响应 data 应为 dict，实际 {type(payload)}"
    return payload


def test_all():
    test_list_records_default()
    test_list_records_by_tool_type()
    test_list_records_pagination()
    test_get_record_detail()
    test_delete_record()
    test_batch_delete_records()


def test_list_records_default():
    """默认分页查询工具使用记录"""
    try:
        payload = _payload(u.api_get(BASE))
        records = payload.get("records", [])
        total = payload.get("total", 0)
        page = payload.get("page")
        pageSize = payload.get("pageSize")
        assert isinstance(records, list), f"records 应为 list，实际 {type(records)}"
        assert page == 1, f"page 应为 1，实际 {page}"
        assert pageSize == 20, f"pageSize 应为 20，实际 {pageSize}"
        u.ok("工具记录列表-默认查询", f"total={total}")
    except Exception as e:
        u.fail("工具记录列表-默认查询", e, "10_tool_records")


def test_list_records_by_tool_type():
    """按工具类型筛选记录"""
    tool_types = ["DATA_SYNC", "DATA_COMPARE", "DATA_TRANSFER", "DATA_GENERATOR",
                  "DDL_EXPORT", "DATA_DICTIONARY", "SCHEMA_COMPARE", "BACKUP"]
    found_any = False
    for tt in tool_types:
        try:
            payload = _payload(u.api_get(BASE, params={"toolType": tt}))
            records = payload.get("records", [])
            if records:
                found_any = True
                for r in records:
                    assert r.get("toolType") == tt, f"toolType 应为 {tt}，实际 {r.get('toolType')}"
                u.ok(f"工具记录-按类型筛选({tt})", f"count={len(records)}")
                return
        except Exception as e:
            u.fail(f"工具记录-按类型筛选({tt})", e, "10_tool_records")
            return
    if not found_any:
        u.skip("工具记录-按类型筛选", "暂无任何工具操作记录")


def test_list_records_pagination():
    """分页查询测试"""
    try:
        payload1 = _payload(u.api_get(BASE, params={"page": 1, "pageSize": 5}))
        total = payload1.get("total", 0)
        if total <= 5:
            u.skip("工具记录-分页查询", f"总记录数 {total} <= 5，无法测试分页")
            return
        payload2 = _payload(u.api_get(BASE, params={"page": 2, "pageSize": 5}))
        assert payload2.get("page") == 2, f"page 应为 2，实际 {payload2.get('page')}"
        u.ok("工具记录-分页查询", f"total={total}, page2={len(payload2.get('records', []))} 条")
    except Exception as e:
        u.fail("工具记录-分页查询", e, "10_tool_records")


def test_get_record_detail():
    """获取单条记录详情"""
    try:
        payload = _payload(u.api_get(BASE, params={"pageSize": 1}))
        records = payload.get("records", [])
        if not records:
            u.skip("工具记录-详情查询", "暂无记录")
            return
        rid = records[0].get("id")
        detail = _payload(u.api_get(f"{BASE}/{rid}"))
        assert detail.get("id") == rid, f"id 应为 {rid}，实际 {detail.get('id')}"
        assert detail.get("toolType") is not None, "toolType 不应为空"
        assert detail.get("status") is not None, "status 不应为空"
        u.ok("工具记录-详情查询", f"id={rid}, type={detail.get('toolType')}")
    except Exception as e:
        u.fail("工具记录-详情查询", e, "10_tool_records")


def test_delete_record():
    """删除单条记录（先触发一个操作产生记录，再删除）"""
    if not check_mysql_available():
        u.skip("工具记录-删除", "MySQL 服务器不可达")
        return
    try:
        # 通过 DDL 导出尝试触发一条记录（不保证产生）
        u.api_get("/api/metadata/databases", params={"dataSourceId": cfg.MYSQL_DS_ID})
        import time
        time.sleep(0.3)
        # 取任意类型的最新一条记录
        payload = _payload(u.api_get(BASE, params={"pageSize": 1}))
        records = payload.get("records", [])
        if not records:
            u.skip("工具记录-删除", "暂无可删除的记录")
            return
        rid = records[0].get("id")
        u.api_delete(f"{BASE}/{rid}")
        # 验证删除后查不到（该接口约定返回 200 + data=null，而非错误码）
        after = u.api_get(f"{BASE}/{rid}")
        if after.get("data") is None:
            u.ok("工具记录-删除", f"id={rid} 已删除")
        else:
            u.fail("工具记录-删除", "删除后仍能查到记录", "10_tool_records")
    except Exception as e:
        u.fail("工具记录-删除", e, "10_tool_records")


def test_batch_delete_records():
    """批量删除记录"""
    if not check_mysql_available():
        u.skip("工具记录-批量删除", "MySQL 服务器不可达")
        return
    try:
        # 先触发一些操作产生记录
        u.api_get("/api/metadata/databases", params={"dataSourceId": cfg.MYSQL_DS_ID})
        import time
        time.sleep(0.3)
        # 批量删除 DDL_EXPORT 类型的记录
        envelope = u.api_delete(f"{BASE}/batch", params={"toolType": "DDL_EXPORT"})
        deleted_count = envelope.get("data")
        # 回查验证:该类型记录必须清零,否则删除未生效
        after = _payload(u.api_get(BASE, params={"toolType": "DDL_EXPORT", "pageSize": 1}))
        remaining = after.get("total", -1)
        if isinstance(deleted_count, int) and remaining == 0:
            u.ok("工具记录-批量删除", f"deleted={deleted_count}, 回查剩余=0")
        else:
            u.fail("工具记录-批量删除", f"deleted={deleted_count}, 回查剩余={remaining}", "10_tool_records")
    except Exception as e:
        u.fail("工具记录-批量删除", e, "10_tool_records")


if __name__ == "__main__":
    u.reset_counters()
    raise SystemExit(u.run_module("10 工具使用记录", test_all))
