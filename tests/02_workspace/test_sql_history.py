"""SQL 执行历史列表、分页与过滤契约。"""
from datetime import datetime

from tests.utils import api_get, assert_data, assert_fields, fail, get_module_name, ok, run_module

_HISTORY_FIELDS = (
    "id", "dataSourceId", "sqlContent", "executionTime", "rowCount", "status", "createTime",
)


def _parse_api_datetime(value):
    """兼容 H2/Jackson 返回的非 3/6 位小数秒 ISO 时间。"""
    text = str(value).strip().replace("Z", "+00:00")
    head, dot, tail = text.partition(".")
    if dot:
        fraction = tail
        suffix = ""
        for marker in ("+", "-"):
            index = fraction.find(marker)
            if index > 0:
                fraction, suffix = fraction[:index], fraction[index:]
                break
        if fraction.isdigit():
            text = f"{head}.{fraction[:6].ljust(6, '0')}{suffix}"
    return datetime.fromisoformat(text)


def _assert_history_record(record):
    assert_fields(record, _HISTORY_FIELDS, "SQL历史记录")
    assert isinstance(record["id"], int), f"id 应为 int: {record['id']!r}"
    assert record["status"] in (0, 1), f"status 应为 0/1: {record['status']!r}"
    assert isinstance(record["sqlContent"], str) and record["sqlContent"].strip(), "sqlContent 为空"


def _assert_history_page(envelope, page=1, page_size=5):
    result = assert_data(envelope, "SQL历史分页")
    assert isinstance(result, dict), f"分页 data 应为 dict: {type(result).__name__}"
    assert result.get("page") == page, f"page={result.get('page')}, expect={page}"
    assert result.get("pageSize") == page_size, f"pageSize={result.get('pageSize')}, expect={page_size}"
    assert isinstance(result.get("total"), int) and result["total"] >= 0, f"total={result.get('total')}"
    records = result.get("records")
    assert isinstance(records, list), f"records 应为 list: {type(records).__name__}"
    assert len(records) <= page_size, f"records={len(records)} > pageSize={page_size}"
    assert result["total"] >= len(records), f"total={result['total']} < records={len(records)}"
    for record in records:
        _assert_history_record(record)
    return records


def test_all():
    mod = get_module_name()

    try:
        data = api_get("/api/sql/history", {"limit": 5})
        history = assert_data(data, "执行历史列表")
        assert isinstance(history, list), f"history 应为 list: {type(history).__name__}"
        assert len(history) <= 5, f"limit=5 却返回 {len(history)} 条"
        for record in history:
            _assert_history_record(record)
        ok("执行历史列表", f"{len(history)} 条，字段契约有效")
    except Exception as exc:
        fail("执行历史列表", exc, mod)

    try:
        records = _assert_history_page(api_get("/api/sql/history/search", {
            "keyword": "SELECT", "page": 1, "pageSize": 5,
        }))
        assert all("SELECT" in item["sqlContent"].upper() for item in records), \
            "关键词搜索返回了不含 SELECT 的记录"
        ok("历史搜索(关键词)", f"命中 {len(records)} 条")
    except Exception as exc:
        fail("历史搜索(关键词)", exc, mod)

    try:
        records = _assert_history_page(api_get("/api/sql/history/search", {
            "status": 1, "page": 1, "pageSize": 5,
        }))
        assert all(item["status"] == 1 for item in records), "状态过滤返回了 status != 1 的记录"
        ok("历史搜索(状态)", f"命中 {len(records)} 条成功记录")
    except Exception as exc:
        fail("历史搜索(状态)", exc, mod)

    start_text = "2026-01-01T00:00:00"
    end_text = "2026-12-31T23:59:59"
    try:
        records = _assert_history_page(api_get("/api/sql/history/search", {
            "startTime": start_text, "endTime": end_text, "page": 1, "pageSize": 5,
        }))
        start, end = _parse_api_datetime(start_text), _parse_api_datetime(end_text)
        for item in records:
            created = _parse_api_datetime(item["createTime"]).replace(tzinfo=None)
            assert start <= created <= end, f"createTime 超出过滤范围: {item['createTime']}"
        ok("历史搜索(日期)", f"命中 {len(records)} 条范围内记录")
    except Exception as exc:
        fail("历史搜索(日期)", exc, mod)


if __name__ == "__main__":
    raise SystemExit(run_module("工作台 - 执行历史", test_all))
