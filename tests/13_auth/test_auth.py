"""用户认证相关 API 回归测试"""
from tests.utils import api_get, api_post, ok, fail, skip, run_module, get_module_name


def test_all():
    mod = get_module_name()

    # 1. bootstrap 返回认证状态
    try:
        data = api_get("/api/users/bootstrap")
        initialized = data["data"].get("initialized")
        ok("bootstrap 返回认证状态", f"initialized={initialized}")
    except Exception as e:
        fail("bootstrap 返回认证状态", e, mod)

    # 2. me 接口返回当前会话
    try:
        data = api_get("/api/users/me")
        has_password = data["data"]["user"].get("hasPassword")
        ok("me 接口返回当前会话", f"hasPassword={has_password}")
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

    # 4. 空密码更新应失败（实际返回 400）
    try:
        api_post("/api/users/password", {"currentPassword": "", "password": ""}, expect_code=400)
        ok("空密码更新返回失败")
    except Exception as e:
        fail("空密码更新返回失败", e, mod)


if __name__ == "__main__":
    raise SystemExit(run_module("13 用户认证", test_all))
