"""用户认证相关 API 回归测试"""
from tests.utils import api_get, api_post, ok, fail, skip, run_module, get_module_name


def test_all():
    mod = get_module_name()
    initialized = None

    # 1. bootstrap 返回认证状态
    try:
        data = api_get("/api/users/bootstrap")
        initialized = bool(data["data"].get("initialized"))
        ok("bootstrap 返回认证状态", f"initialized={initialized}")
    except Exception as e:
        fail("bootstrap 返回认证状态", e, mod)

    # 2. me 接口契约取决于本地账号是否已初始化
    if initialized is None:
        skip("me 接口返回当前会话", "bootstrap 前置失败")
    else:
        try:
            data = api_get("/api/users/me", expect_code=200 if initialized else 404)
            if initialized:
                has_password = data["data"]["user"].get("hasPassword")
                ok("me 接口返回当前会话", f"hasPassword={has_password}")
            else:
                assert "not initialized" in data.get("message", "").lower()
                ok("me 接口返回未初始化状态", "code=404")
        except Exception as e:
            fail("me 接口返回当前会话", e, mod)

    # 3. 登录错误密码应失败（实际返回 401）
    #
    # 前提是本地账号确实设了密码。桌面端允许「不设密码」的本地账号
    # （bootstrap 的 hasPassword=false），此时 SysUserServiceImpl.loginLocal
    # 走的是 hasStoredPassword=false 分支，任何密码都直接放行返回 200 —— 这是设计行为，
    # 不是缺陷。所以先读 bootstrap 判断，没设密码就环境跳过，不要无条件断言 401。
    try:
        status = api_get("/api/users/bootstrap")["data"]
        has_password = bool(status.get("hasPassword"))
    except Exception as e:
        has_password = None
        fail("读取 bootstrap 判断是否设密码", e, mod)

    if has_password is None:
        pass
    elif not has_password:
        skip("登录错误密码返回失败", "[ENV] 本地账号未设置密码（hasPassword=false），无密码校验路径可测")
    else:
        try:
            api_post("/api/users/login", {"username": "admin", "password": "wrong"}, expect_code=401)
            ok("登录错误密码返回失败")
        except Exception as e:
            fail("登录错误密码返回失败", e, mod)

    # 4. 未初始化时拒绝更新；已初始化时空新密码校验为 400。
    if initialized is None:
        skip("空密码更新返回失败", "bootstrap 前置失败")
    else:
        try:
            expected = 400 if initialized else 404
            data = api_post(
                "/api/users/password", {"currentPassword": "", "password": ""}, expect_code=expected
            )
            if not initialized:
                assert "not initialized" in data.get("message", "").lower()
            ok("空密码更新返回失败", f"code={expected}")
        except Exception as e:
            fail("空密码更新返回失败", e, mod)


if __name__ == "__main__":
    raise SystemExit(run_module("13 用户认证", test_all))
