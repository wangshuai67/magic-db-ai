"""BI 仪表盘 API 回归测试。

覆盖真实的 /api/bi/dashboard CRUD、搜索、校验边界和排序契约。
"""
import sys
import time
import uuid

from tests.utils import (
    api_delete,
    api_get,
    api_post,
    api_put,
    assert_success,
    fail,
    get_module_name,
    ok,
    run_module,
)

BASE_PATH = "/api/bi/dashboard"


def _unique_token():
    return uuid.uuid4().hex[:10]


def _assert_dashboard(board, expected, label):
    if not isinstance(board, dict):
        raise AssertionError(f"{label}: data 应为对象，实际 {type(board).__name__}")
    if not board.get("id"):
        raise AssertionError(f"{label}: 缺少有效 id，实际 {board}")
    for field, value in expected.items():
        if board.get(field) != value:
            raise AssertionError(
                f"{label}: 字段 {field} 期望 {value!r}，实际 {board.get(field)!r}"
            )
    return board


def _delete_and_confirm(board_id, label="清理看板"):
    result = api_delete(f"{BASE_PATH}/{board_id}")
    assert_success(result, name=label)
    not_found = api_get(f"{BASE_PATH}/{board_id}", expect_code=404)
    if not isinstance(not_found, dict) or not_found.get("code") != 404:
        raise AssertionError(f"{label}: 删除后读取未明确返回 404: {not_found}")


def _cleanup_dashboards(board_ids):
    """尽力清理所有已创建看板；无主异常时清理失败也必须使测试失败。"""
    active_error = sys.exc_info()[1]
    cleanup_errors = []
    for board_id in list(reversed(board_ids)):
        try:
            _delete_and_confirm(board_id)
        except Exception as exc:
            cleanup_errors.append(f"id={board_id}: {exc}")
    board_ids.clear()
    if cleanup_errors and active_error is None:
        raise AssertionError("看板清理失败: " + "; ".join(cleanup_errors))


def _create_dashboard(payload, label, expected=None):
    """
    默认逐字段核对响应是否回显请求。服务端会规范化的字段（如空 layout 收敛成 "[]"）
    必须由调用方通过 expected 显式给出规范化后的期望值，不能拿原始 payload 当期望。
    """
    result = api_post(BASE_PATH, payload)
    assert_success(result, name=label)
    expected_fields = dict(payload)
    if expected:
        expected_fields.update(expected)
    return _assert_dashboard(result.get("data"), expected_fields, label)


def _assert_keyword_results(items, keyword, label):
    if not isinstance(items, list):
        raise AssertionError(f"{label}: 搜索结果应为列表，实际 {type(items).__name__}")
    mismatches = []
    for item in items:
        if not isinstance(item, dict):
            mismatches.append(repr(item))
            continue
        name = str(item.get("name") or "")
        description = str(item.get("description") or "")
        if keyword not in name and keyword not in description:
            mismatches.append(f"id={item.get('id')}, name={name!r}, description={description!r}")
    if mismatches:
        raise AssertionError(f"{label}: 返回了不匹配 keyword={keyword!r} 的记录: {mismatches}")
    return items


def test_dashboard_crud():
    """CRUD 必须核对响应字段、持久化回读和删除后 404。"""
    created_ids = []
    token = _unique_token()
    create_payload = {
        "name": f"Python CRUD 看板-{token}",
        "description": f"自动化 CRUD 测试-{token}",
        "layout": '[{"i":"w1","x":0,"y":0,"w":6,"h":4,"title":"测试部件","sql":"SELECT 1","dataSourceId":2,"chartMode":"bar"}]',
    }
    update_payload = {
        "name": f"Python CRUD 看板已更新-{token}",
        "description": f"自动化 CRUD 描述已更新-{token}",
        "layout": '[{"i":"w1","x":0,"y":0,"w":12,"h":4,"title":"更新后的部件","sql":"SELECT 2","dataSourceId":2,"chartMode":"line"}]',
    }

    try:
        initial_result = api_get(f"{BASE_PATH}/list")
        assert_success(initial_result, name="获取初始看板列表")
        initial_items = initial_result.get("data")
        if not isinstance(initial_items, list):
            raise AssertionError("初始看板列表 data 应为列表")
        initial_ids = {item.get("id") for item in initial_items if isinstance(item, dict)}

        created = _create_dashboard(create_payload, "创建看板")
        board_id = created["id"]
        created_ids.append(board_id)

        detail_result = api_get(f"{BASE_PATH}/{board_id}")
        assert_success(detail_result, name="读取看板")
        _assert_dashboard(detail_result.get("data"), {"id": board_id, **create_payload}, "读取看板")

        update_result = api_put(f"{BASE_PATH}/{board_id}", update_payload)
        assert_success(update_result, name="更新看板")
        _assert_dashboard(update_result.get("data"), {"id": board_id, **update_payload}, "更新响应")

        verify_result = api_get(f"{BASE_PATH}/{board_id}")
        assert_success(verify_result, name="回读更新看板")
        _assert_dashboard(verify_result.get("data"), {"id": board_id, **update_payload}, "更新回读")

        list_result = api_get(f"{BASE_PATH}/list")
        assert_success(list_result, name="获取更新后列表")
        list_items = list_result.get("data")
        if not isinstance(list_items, list):
            raise AssertionError("更新后列表 data 应为列表")
        listed = next((item for item in list_items if item.get("id") == board_id), None)
        _assert_dashboard(listed, {"id": board_id, **update_payload}, "列表中的看板")

        _delete_and_confirm(board_id, "删除看板")
        created_ids.remove(board_id)

        final_result = api_get(f"{BASE_PATH}/list")
        assert_success(final_result, name="获取删除后列表")
        final_items = final_result.get("data")
        if not isinstance(final_items, list):
            raise AssertionError("删除后列表 data 应为列表")
        final_ids = {item.get("id") for item in final_items if isinstance(item, dict)}
        if board_id in final_ids:
            raise AssertionError("删除后的看板仍出现在列表中")
        if final_ids != initial_ids:
            raise AssertionError(f"CRUD 后列表未恢复初始状态: initial={initial_ids}, final={final_ids}")
    finally:
        _cleanup_dashboards(created_ids)


def test_dashboard_keyword_search():
    """搜索结果中的每条记录都必须匹配 keyword。"""
    created_ids = []
    token = _unique_token()
    try:
        sales = _create_dashboard({
            "name": f"销售数据看板-{token}",
            "description": f"销售趋势-{token}",
        }, "创建销售看板")
        created_ids.append(sales["id"])
        inventory = _create_dashboard({
            "name": f"库存监控看板-{token}",
            "description": f"库存变化-{token}",
        }, "创建库存看板")
        created_ids.append(inventory["id"])

        sales_result = api_get(f"{BASE_PATH}/list", {"keyword": "销售"})
        assert_success(sales_result, name="搜索销售")
        sales_items = _assert_keyword_results(sales_result.get("data"), "销售", "搜索销售")
        sales_ids = {item.get("id") for item in sales_items}
        if sales["id"] not in sales_ids or inventory["id"] in sales_ids:
            raise AssertionError(f"搜索销售命中错误: {sales_ids}")

        inventory_result = api_get(f"{BASE_PATH}/list", {"keyword": "库存"})
        assert_success(inventory_result, name="搜索库存")
        inventory_items = _assert_keyword_results(
            inventory_result.get("data"), "库存", "搜索库存"
        )
        inventory_ids = {item.get("id") for item in inventory_items}
        if inventory["id"] not in inventory_ids or sales["id"] in inventory_ids:
            raise AssertionError(f"搜索库存命中错误: {inventory_ids}")

        token_result = api_get(f"{BASE_PATH}/list", {"keyword": token})
        assert_success(token_result, name="搜索唯一标识")
        token_items = _assert_keyword_results(token_result.get("data"), token, "搜索唯一标识")
        token_ids = {item.get("id") for item in token_items}
        expected_ids = {sales["id"], inventory["id"]}
        if token_ids != expected_ids:
            raise AssertionError(f"唯一标识搜索结果不精确: expected={expected_ids}, actual={token_ids}")
    finally:
        _cleanup_dashboards(created_ids)


def test_dashboard_layout_boundary():
    """layout 空值、非法 JSON、非数组、大小上限和正常值边界。"""
    created_ids = []
    token = _unique_token()
    try:
        empty = _create_dashboard({
            "name": f"空布局看板-{token}",
            "layout": "",
        }, "创建空布局看板", expected={"layout": "[]"})
        created_ids.append(empty["id"])
        empty_detail = api_get(f"{BASE_PATH}/{empty['id']}")
        assert_success(empty_detail, name="回读空布局看板")
        _assert_dashboard(empty_detail.get("data"), {
            "id": empty["id"],
            "name": f"空布局看板-{token}",
            "layout": "[]",
        }, "空布局回读")

        invalid_json = api_post(BASE_PATH, {
            "name": f"非法JSON看板-{token}",
            "layout": "{invalid json",
        }, expect_code=400)
        assert_success(invalid_json, expect_code=400, name="拒绝非法 JSON")

        non_array = api_post(BASE_PATH, {
            "name": f"非数组看板-{token}",
            "layout": '{"key":"value"}',
        }, expect_code=400)
        assert_success(non_array, expect_code=400, name="拒绝非数组 layout")

        large_layout = "[" + ",".join(
            '{"i":"w%d","x":0,"y":0,"w":6,"h":4,"title":"部件%d","sql":"SELECT %d","dataSourceId":2,"chartMode":"bar"}' % (index, index, index)
            for index in range(1000)
        ) + "]"
        oversized = api_post(BASE_PATH, {
            "name": f"超大布局看板-{token}",
            "layout": large_layout,
        }, expect_code=400)
        assert_success(oversized, expect_code=400, name="拒绝超大 layout")

        normal_layout = "[" + ",".join(
            '{"i":"w%d","x":0,"y":%d,"w":6,"h":4,"title":"部件%d","sql":"SELECT %d","dataSourceId":2,"chartMode":"bar"}' % (index, index * 4, index, index)
            for index in range(10)
        ) + "]"
        normal = _create_dashboard({
            "name": f"正常布局看板-{token}",
            "layout": normal_layout,
        }, "创建正常 layout 看板")
        created_ids.append(normal["id"])
    finally:
        _cleanup_dashboards(created_ids)


def test_dashboard_name_validation():
    """名称空值、最大长度和超长边界。"""
    created_ids = []
    try:
        empty_name = api_post(BASE_PATH, {"name": ""}, expect_code=400)
        assert_success(empty_name, expect_code=400, name="拒绝空名称")

        long_name = api_post(BASE_PATH, {"name": "A" * 201}, expect_code=400)
        assert_success(long_name, expect_code=400, name="拒绝 201 字符名称")

        boundary = _create_dashboard({"name": "B" * 200}, "创建 200 字符名称看板")
        created_ids.append(boundary["id"])
    finally:
        _cleanup_dashboards(created_ids)


def test_dashboard_list_order():
    """列表按 updateTime 降序返回。"""
    created_ids = []
    token = _unique_token()
    try:
        for index in range(1, 4):
            created = _create_dashboard({"name": f"排序看板-{token}-{index}"}, f"创建排序看板 {index}")
            created_ids.append(created["id"])
            time.sleep(0.01)

        list_result = api_get(f"{BASE_PATH}/list")
        assert_success(list_result, name="获取排序列表")
        items = list_result.get("data")
        if not isinstance(items, list):
            raise AssertionError("排序列表 data 应为列表")
        actual = [item.get("id") for item in items if item.get("id") in created_ids]
        expected = list(reversed(created_ids))
        if actual != expected:
            raise AssertionError(f"看板未按 updateTime 降序: expected={expected}, actual={actual}")
    finally:
        _cleanup_dashboards(created_ids)


def test_all():
    module_name = get_module_name()
    cases = [
        ("看板 CRUD", test_dashboard_crud),
        ("看板关键词搜索", test_dashboard_keyword_search),
        ("看板 layout 边界", test_dashboard_layout_boundary),
        ("看板名称边界", test_dashboard_name_validation),
        ("看板列表排序", test_dashboard_list_order),
    ]
    for name, case in cases:
        try:
            case()
            ok(name)
        except Exception as exc:
            fail(name, exc, module_name)


if __name__ == "__main__":
    raise SystemExit(run_module("13 BI仪表盘", test_all))
