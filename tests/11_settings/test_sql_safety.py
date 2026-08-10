"""SQL 安全设置

⚠️ 本模块会写 /api/settings/sql-safety，那是**进程级全局状态**，会影响后续所有模块。
守卫开启后 DROP/TRUNCATE/GRANT/... 一律被拦成 403，因此本模块结束前必须把
guardEnabled / readOnlyDefault 还原成进入时的值，否则会让后面用到 DROP 的模块
（如 19 触发器删除）失败在与自身无关的原因上，看起来像产品缺陷。
还原写在 finally 里，保证断言失败或抛异常时同样执行。
"""
from tests.config import *
from tests.utils import api_get, api_put, ok, fail, run_module, get_module_name


def test_all():
    mod = get_module_name()

    # 记录进入时的全局安全状态，供 finally 还原
    _orig_guard, _orig_ro = None, None
    try:
        _snap = (api_get("/api/settings/sql-safety").get("data") or {})
        _orig_guard = _snap.get("guardEnabled")
        _orig_ro = _snap.get("readOnlyDefault")
    except Exception:
        pass

    try:
        _run_cases(mod)
    finally:
        _restore(_orig_guard, _orig_ro, mod)


def _restore(orig_guard, orig_ro, mod):
    """把全局安全设置还原成模块进入时的值，避免污染后续模块"""
    if orig_guard is None and orig_ro is None:
        return
    body = {}
    if orig_guard is not None:
        body["guardEnabled"] = orig_guard
    if orig_ro is not None:
        body["readOnlyDefault"] = orig_ro
    try:
        api_put("/api/settings/sql-safety", body)
        after = (api_get("/api/settings/sql-safety").get("data") or {})
        assert after.get("guardEnabled") == orig_guard, \
            f"守卫未还原: 期望 {orig_guard}，实际 {after.get('guardEnabled')}"
        ok("还原SQL安全设置", f"guardEnabled={after.get('guardEnabled')}, readOnlyDefault={after.get('readOnlyDefault')}")
    except Exception as e:
        fail("还原SQL安全设置", e, mod)


def _run_cases(mod):
    # 1. 获取 SQL 安全设置
    try:
        data = api_get("/api/settings/sql-safety")
        result = data.get("data", {})
        assert isinstance(result, dict), f"安全设置应为dict: {type(result)}"
        ok("获取SQL安全设置", f"keys={list(result.keys())}")
    except Exception as e:
        fail("获取SQL安全设置", e, mod)

    # 2. 更新 SQL 安全设置 — 只读模式
    try:
        data = api_put("/api/settings/sql-safety", {
            "readOnlyDefault": True,
        })
        ok("更新SQL安全设置-只读", f"code={data.get('code')}")
    except Exception as e:
        fail("更新SQL安全设置-只读", e, mod)

    # 3. 更新 SQL 安全设置 — 关闭只读
    try:
        data = api_put("/api/settings/sql-safety", {
            "readOnlyDefault": False,
        })
        ok("更新SQL安全设置-恢复", f"code={data.get('code')}")
    except Exception as e:
        fail("更新SQL安全设置-恢复", e, mod)

    # 4. 更新 SQL 安全设置 — SQL 守卫
    #    不能只断言 PUT 返回 200：那只证明请求被接收，不证明设置真的落库。
    #    回读一次确认 guardEnabled 已为 True，否则这条是假绿。
    try:
        data = api_put("/api/settings/sql-safety", {
            "guardEnabled": True,
        })
        after = (api_get("/api/settings/sql-safety").get("data") or {})
        assert after.get("guardEnabled") is True, \
            f"守卫未生效: 回读 guardEnabled={after.get('guardEnabled')}"
        ok("更新SQL安全设置-守卫", f"code={data.get('code')}, 回读 guardEnabled={after.get('guardEnabled')}")
    except Exception as e:
        fail("更新SQL安全设置-守卫", e, mod)


if __name__ == "__main__":
    raise SystemExit(run_module("SQL安全设置", test_all))
