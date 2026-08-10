"""审计日志 API 回归测试"""
from tests.utils import api_post, ok, fail, run_module, get_module_name


def test_all():
    mod = get_module_name()

    # 1. 审计日志分页查询（接口使用 pageNum 而非 page）
    try:
        data = api_post("/api/audit/query", {"pageNum": 1, "pageSize": 10})
        ok("审计日志分页查询", f"count={len(data['data'])}")
    except Exception as e:
        fail("审计日志分页查询", e, mod)

    # 2. 审计日志统计（历史 bug：COUNT 带 ORDER BY 被 H2 拒绝，修复后必须 200）
    try:
        data = api_post("/api/audit/count", {})
        total = data.get("data")
        assert isinstance(total, int) and total >= 0, f"total 应为非负整数，实际 {total!r}"
        ok("审计日志统计", f"total={total}")
    except Exception as e:
        fail("审计日志统计", e, mod)

    # 3. 审计日志删除空列表
    try:
        api_post("/api/audit/delete", [])
        ok("审计日志删除空列表")
    except Exception as e:
        fail("审计日志删除空列表", e, mod)


if __name__ == "__main__":
    raise SystemExit(run_module("14 审计日志", test_all))
