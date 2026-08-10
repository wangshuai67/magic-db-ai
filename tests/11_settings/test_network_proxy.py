"""网络代理配置"""
from tests.config import *
from tests.utils import api_get, api_put, ok, fail, run_module, get_module_name

VALID_MODES = ("SYSTEM", "MANUAL", "DIRECT")
# 与后端 NetworkProxyConfigService.PASSWORD_MASK、前端 PROXY_PASSWORD_MASK 三处一致
PASSWORD_MASK = "********"


def test_all():
    mod = get_module_name()

    # 记录初始配置，测试结束后恢复
    original = None
    try:
        original = api_get("/api/network-proxy/config").get("data")
    except Exception:
        pass

    # 1. 获取当前代理配置
    try:
        data = api_get("/api/network-proxy/config")
        result = data.get("data", {})
        assert isinstance(result, dict), f"代理配置应为dict: {type(result)}"
        assert "mode" in result, f"响应缺少 mode 字段: {list(result.keys())}"
        mode = result.get("mode")
        assert mode is None or mode in VALID_MODES, f"mode 值无效: {mode}"
        ok("获取网络代理配置", f"mode={mode}")
    except Exception as e:
        fail("获取网络代理配置", e, mod)

    # 2. 保存并回读 SYSTEM 模式
    try:
        api_put("/api/network-proxy/config", {"mode": "SYSTEM", "manual": None})
        back = api_get("/api/network-proxy/config").get("data", {})
        assert back.get("mode") == "SYSTEM", f"回读模式不符: {back.get('mode')}"
        ok("保存代理配置-SYSTEM", "回读一致")
    except Exception as e:
        fail("保存代理配置-SYSTEM", e, mod)

    # 3. 保存并回读 MANUAL 模式（含主机端口）
    try:
        api_put("/api/network-proxy/config", {
            "mode": "MANUAL",
            "manual": {"type": "HTTP", "host": "127.0.0.1", "port": 7890,
                       "username": "", "password": ""},
        })
        back = api_get("/api/network-proxy/config").get("data", {})
        assert back.get("mode") == "MANUAL", f"回读模式不符: {back.get('mode')}"
        manual = back.get("manual") or {}
        assert manual.get("host") == "127.0.0.1", f"回读主机不符: {manual.get('host')}"
        assert manual.get("port") == 7890, f"回读端口不符: {manual.get('port')}"
        ok("保存代理配置-MANUAL", f"{manual.get('type')}://{manual.get('host')}:{manual.get('port')}")
    except Exception as e:
        fail("保存代理配置-MANUAL", e, mod)

    # 4. MANUAL 模式下生效代理应回显手动配置
    try:
        data = api_get("/api/network-proxy/effective")
        result = data.get("data", {})
        assert result.get("source") == "manual", f"source 应为 manual: {result.get('source')}"
        assert result.get("host") == "127.0.0.1", f"生效主机不符: {result.get('host')}"
        ok("生效代理-MANUAL", f"source={result.get('source')} host={result.get('host')}")
    except Exception as e:
        fail("生效代理-MANUAL", e, mod)

    # 5. 保存并回读 DIRECT 模式
    try:
        api_put("/api/network-proxy/config", {"mode": "DIRECT", "manual": None})
        back = api_get("/api/network-proxy/config").get("data", {})
        assert back.get("mode") == "DIRECT", f"回读模式不符: {back.get('mode')}"
        ok("保存代理配置-DIRECT", "回读一致")
    except Exception as e:
        fail("保存代理配置-DIRECT", e, mod)

    # 6. DIRECT 模式下生效代理应为直连
    try:
        result = api_get("/api/network-proxy/effective").get("data", {})
        assert result.get("source") == "direct", f"source 应为 direct: {result.get('source')}"
        assert result.get("detected") is False, f"DIRECT 模式 detected 应为 False: {result.get('detected')}"
        ok("生效代理-DIRECT", f"source={result.get('source')}")
    except Exception as e:
        fail("生效代理-DIRECT", e, mod)

    # 7. 检测系统代理
    try:
        result = api_get("/api/system-proxy/detect").get("data", {})
        assert "detected" in result, f"响应缺少 detected 字段: {list(result.keys())}"
        if result.get("detected"):
            assert result.get("host"), "检测到代理但 host 为空"
            assert result.get("port"), "检测到代理但 port 为空"
            detail = f"{result.get('type')} {result.get('host')}:{result.get('port')} source={result.get('source')}"
        else:
            detail = f"未检测到系统代理 source={result.get('source')}"
        ok("检测系统代理", detail)
    except Exception as e:
        fail("检测系统代理", e, mod)

    # 8. 密码不能出机：GET 必须返回掩码而不是明文
    try:
        api_put("/api/network-proxy/config", {
            "mode": "MANUAL",
            "manual": {"type": "HTTP", "host": "127.0.0.1", "port": 7890,
                       "username": "puser", "password": "p-secret-1"},
        })
        manual = (api_get("/api/network-proxy/config").get("data") or {}).get("manual") or {}
        assert manual.get("password") == PASSWORD_MASK, \
            f"密码应以掩码返回，实际: {manual.get('password')!r}"
        assert manual.get("username") == "puser", f"用户名应回显: {manual.get('username')}"
        ok("代理密码以掩码返回", f"password={manual.get('password')}")
    except Exception as e:
        fail("代理密码以掩码返回", e, mod)

    # 9. 回传掩码 = 沿用已存密码：只改端口不能把密码抹掉
    try:
        api_put("/api/network-proxy/config", {
            "mode": "MANUAL",
            "manual": {"type": "HTTP", "host": "127.0.0.1", "port": 7891,
                       "username": "puser", "password": PASSWORD_MASK},
        })
        back = api_get("/api/network-proxy/config").get("data") or {}
        manual = back.get("manual") or {}
        assert manual.get("port") == 7891, f"端口未更新: {manual.get('port')}"
        assert manual.get("password") == PASSWORD_MASK, \
            f"掩码回传后仍应有密码，实际: {manual.get('password')!r}"
        eff = api_get("/api/network-proxy/effective").get("data") or {}
        assert eff.get("authenticated") is True, \
            f"配了用户名应标记 authenticated，实际: {eff.get('authenticated')}"
        ok("掩码回传沿用已存密码", f"port={manual.get('port')} authenticated={eff.get('authenticated')}")
    except Exception as e:
        fail("掩码回传沿用已存密码", e, mod)

    # 10. 空串 = 主动清空密码，authenticated 随用户名一起消失
    try:
        api_put("/api/network-proxy/config", {
            "mode": "MANUAL",
            "manual": {"type": "HTTP", "host": "127.0.0.1", "port": 7890,
                       "username": "", "password": ""},
        })
        manual = (api_get("/api/network-proxy/config").get("data") or {}).get("manual") or {}
        assert not manual.get("password"), f"密码应已清空，实际: {manual.get('password')!r}"
        eff = api_get("/api/network-proxy/effective").get("data") or {}
        assert eff.get("authenticated") is False, \
            f"无用户名不应标记 authenticated: {eff.get('authenticated')}"
        ok("空密码清除凭据", f"authenticated={eff.get('authenticated')}")
    except Exception as e:
        fail("空密码清除凭据", e, mod)

    # 11. SOCKS5 必须回传生效告警：后端 HttpClient 会忽略 SOCKS 直连，
    #     不告警就等于让用户以为代理生效了
    try:
        api_put("/api/network-proxy/config", {
            "mode": "MANUAL",
            "manual": {"type": "SOCKS5", "host": "127.0.0.1", "port": 1080,
                       "username": "", "password": ""},
        })
        eff = api_get("/api/network-proxy/effective").get("data") or {}
        warning = eff.get("warning")
        assert warning, f"SOCKS5 应带 warning，实际: {eff}"
        assert "SOCKS" in warning.upper(), f"warning 未提及 SOCKS: {warning}"
        ok("SOCKS5 生效告警", warning[:60])
    except Exception as e:
        fail("SOCKS5 生效告警", e, mod)

    # 12. HTTP 代理不应带告警，避免告警变成永久噪音
    try:
        api_put("/api/network-proxy/config", {
            "mode": "MANUAL",
            "manual": {"type": "HTTP", "host": "127.0.0.1", "port": 7890,
                       "username": "", "password": ""},
        })
        eff = api_get("/api/network-proxy/effective").get("data") or {}
        assert not eff.get("warning"), f"HTTP 代理不应有 warning: {eff.get('warning')}"
        ok("HTTP 代理无告警", "warning 为空")
    except Exception as e:
        fail("HTTP 代理无告警", e, mod)

    # 13. 无效模式必须返回统一 JSON 响应中的业务码 400，不能让空 HTTP 500 假通过
    try:
        response = api_put(
            "/api/network-proxy/config",
            {"mode": "INVALID_MODE", "manual": None},
            expect_code=400,
        )
        message = response.get("message")
        assert message, f"无效模式响应缺少 message: {response}"
        ok("拒绝无效代理模式", f"code=400 message={message[:80]}")
    except Exception as e:
        fail("拒绝无效代理模式", e, mod)

    # 恢复初始配置
    if original:
        try:
            api_put("/api/network-proxy/config", {
                "mode": original.get("mode") or "SYSTEM",
                "manual": original.get("manual"),
            })
        except Exception:
            pass


if __name__ == "__main__":
    raise SystemExit(run_module("网络代理配置", test_all))
