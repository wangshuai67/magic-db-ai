"""系统代理检测 — 线级契约回归

这些断言刻意打真实服务端，不放在 Java 单测里：MockMvc 的 standaloneSetup
没有真实 dispatcher 的资源处理链，未匹配路径不抛 NoResourceFoundException，
而是落到 GlobalExceptionHandler 兜底变成 code=500。在单测里断言 404 只能
锁死脚手架行为。上线时踩的两个缺陷都在这一层：

  1. 前端 request 的 baseURL 已含 /api，api/system-proxy.ts 里又写了一遍前缀，
     实际打出 /api/api/system-proxy/detect → code 404，导入按钮静默失败；
  2. 路径存在但方法未映射时应为 code 405，不能漏成 500。
"""
from tests.config import *
from tests.utils import api_get, api_post, ok, fail, run_module, get_module_name

DETECT = "/api/system-proxy/detect"
VALID_TYPES = {"HTTP", "SOCKS4", "SOCKS5"}


def test_all():
    mod = get_module_name()

    # 1. 正常路径：无论宿主机有没有配代理，都必须返回可用的 Result 结构
    try:
        data = api_get(DETECT)
        info = data.get("data")
        assert isinstance(info, dict), f"data 应为 dict: {type(info)}"
        assert "detected" in info, f"缺少 detected 字段: {list(info.keys())}"
        assert isinstance(info["detected"], bool), \
            f"detected 应为 bool: {type(info['detected'])}"
        assert info.get("source"), "source 不应为空，未检测到时也应为 not_detected"
        ok("检测系统代理", f"detected={info['detected']}, source={info['source']}")
    except Exception as e:
        fail("检测系统代理", e, mod)

    # 2. 字段自洽：detected 与 host/port/type 必须同时有或同时无。
    #    前端 importSystemProxy 直接按这几个字段填表单，
    #    detected=true 却缺 host 会填出空主机的代理配置。
    try:
        info = api_get(DETECT).get("data", {})
        if info.get("detected"):
            assert info.get("host"), "detected=true 时 host 不应为空"
            port = info.get("port")
            assert isinstance(port, int) and 1 <= port <= 65535, \
                f"detected=true 时 port 应为合法端口: {port}"
            assert info.get("type") in VALID_TYPES, \
                f"type 应属于 {VALID_TYPES}: {info.get('type')}"
            ok("代理字段自洽", f"{info['type']} {info['host']}:{info['port']}")
        else:
            assert not info.get("host"), f"detected=false 时 host 应为空: {info.get('host')}"
            assert not info.get("port"), f"detected=false 时 port 应为空: {info.get('port')}"
            ok("代理字段自洽", "未检测到代理，host/port 均为空")
    except Exception as e:
        fail("代理字段自洽", e, mod)

    # 3. 双 /api 前缀必须 404 —— 前端若写错前缀就是这条路径，锁死它以免回归
    try:
        api_get("/api/api/system-proxy/detect", expect_code=404)
        ok("双/api前缀返回404", "前端不得重复 /api 前缀")
    except Exception as e:
        fail("双/api前缀返回404", e, mod)

    # 4. 基路径未映射，也应为 404 而非 500
    try:
        api_get("/api/system-proxy", expect_code=404)
        ok("基路径返回404", "仅 /detect 可用")
    except Exception as e:
        fail("基路径返回404", e, mod)

    # 5. 路径存在但方法不对 → 405（与 SSH 共享配置那条缺陷同源）
    try:
        api_post(DETECT, {}, expect_code=405)
        ok("POST /detect 返回405", "路径存在方法不匹配应为405而非500")
    except Exception as e:
        fail("POST /detect 返回405", e, mod)

    # 6. 幂等：检测是纯读操作，连续调用结果应一致，不应有副作用
    try:
        first = api_get(DETECT).get("data", {})
        second = api_get(DETECT).get("data", {})
        for key in ("detected", "host", "port", "type", "source"):
            assert first.get(key) == second.get(key), \
                f"字段 {key} 两次调用不一致: {first.get(key)} != {second.get(key)}"
        ok("检测幂等", "两次调用五个字段全部一致")
    except Exception as e:
        fail("检测幂等", e, mod)


if __name__ == "__main__":
    raise SystemExit(run_module("系统代理检测", test_all))
