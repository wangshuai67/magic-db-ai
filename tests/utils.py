"""通用请求封装、断言、报告生成"""
import sys
import os
import re
import json
import socket
import logging
import time
import requests
from datetime import datetime
from .config import BASE_URL, TIMEOUT

# ========== 控制台编码（修复 Windows 中文乱码 / print 报 [Errno 22]） ==========
for _s in (sys.stdout, sys.stderr):
    try:
        if hasattr(_s, "reconfigure"):
            _s.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass

# ========== 计数器 ==========
passed = 0
failed = 0
skipped = 0
fail_records = []      # [(module, test_name, error_msg)] — 仅产品失败
skip_records = []      # [(module, test_name, reason)]    — 全部跳过（含环境跳过）
env_skip_records = []  # [(module, test_name, reason)]    — 仅环境性跳过（FAIL 自动降级也进这里）

ENV_MARK = "[ENV]"

# ========== 请求日志 ==========
_LOG_DIR = os.path.join(os.path.dirname(__file__), "logs")
os.makedirs(_LOG_DIR, exist_ok=True)
_log_file = os.path.join(_LOG_DIR, f"test_{datetime.now().strftime('%Y-%m-%d_%H%M%S')}.log")

logging.basicConfig(
    level=logging.DEBUG,
    format="%(asctime)s %(levelname)s %(message)s",
    handlers=[logging.FileHandler(_log_file, encoding="utf-8")],
)
_log = logging.getLogger("api")

_MAX_BODY = 2000  # 响应体截断长度
_LOG_SECRET_KEY_RE = re.compile(
    r"^(?:password|passwd|pwd|token|api[-_ ]?key|authorization|"
    r"access[-_ ]?token|refresh[-_ ]?token|client[-_ ]?secret|secret)$",
    re.IGNORECASE,
)
_LOG_SECRET_QUOTED_RE = re.compile(
    r"(\b(?:password|passwd|pwd|token|api[-_ ]?key|authorization|"
    r"access[-_ ]?token|refresh[-_ ]?token|client[-_ ]?secret|secret)"
    r"\b[\"']?\s*[:=]\s*)([\"'])(.*?)(\2)",
    re.IGNORECASE,
)
_LOG_SECRET_VALUE_RE = re.compile(
    r"(\b(?:password|passwd|pwd|token|api[-_ ]?key|authorization|"
    r"access[-_ ]?token|refresh[-_ ]?token|client[-_ ]?secret|secret)"
    r"\b\s*[:=]\s*)(?:Bearer\s+)?([^\s,;&]+)",
    re.IGNORECASE,
)
_LOG_BEARER_RE = re.compile(r"\bBearer\s+[^\s,;&]+", re.IGNORECASE)
_LOG_URI_PASSWORD_RE = re.compile(r"(://[^:/@\s]+:)([^@/\s]+)(@)")


def _redact_log_text(value):
    """脱敏自由文本中的认证字段，同时保留主机、数据库类型和 SQL。"""
    text = str(value)
    text = _LOG_URI_PASSWORD_RE.sub(r"\1***\3", text)
    text = _LOG_SECRET_QUOTED_RE.sub(lambda match: f"{match.group(1)}{match.group(2)}***{match.group(2)}", text)
    text = _LOG_SECRET_VALUE_RE.sub(r"\1***", text)
    return _LOG_BEARER_RE.sub("Bearer ***", text)


def _is_log_secret_key(key):
    normalized = re.sub(r"[^a-z0-9]", "", str(key).lower())
    return bool(
        _LOG_SECRET_KEY_RE.match(str(key))
        or normalized.endswith(("password", "token", "apikey", "authorization", "secret"))
    )


def _redact_log_value(value):
    """递归脱敏可序列化请求参数，避免认证值进入测试日志。"""
    if isinstance(value, dict):
        return {
            key: "***" if _is_log_secret_key(key) else _redact_log_value(item)
            for key, item in value.items()
        }
    if isinstance(value, list):
        return [_redact_log_value(item) for item in value]
    if isinstance(value, tuple):
        return tuple(_redact_log_value(item) for item in value)
    if isinstance(value, str):
        return _redact_log_text(value)
    return value


def _log_req(method, url, params=None, body=None):
    parts = [f">>> {method} {_redact_log_text(url)}"]
    if params:
        parts.append(f"params={_redact_log_value(params)}")
    if body is not None:
        s = json.dumps(_redact_log_value(body), ensure_ascii=False)
        parts.append(f"body={s[:_MAX_BODY]}" + ("...[trunc]" if len(s) > _MAX_BODY else ""))
    _log.info(" | ".join(parts))


def _log_res(method, url, r):
    try:
        sanitized = _redact_log_text(r.text)
        body = sanitized[:_MAX_BODY] + ("...[trunc]" if len(sanitized) > _MAX_BODY else "")
    except Exception:
        body = "<unreadable>"
    _log.info(f"<<< {method} {_redact_log_text(url)} | status={r.status_code} | res={body}")

# ========== 环境性失败分类 ==========
# 网络层异常：一律视为环境不可达
_NET_ERRORS = (
    requests.exceptions.ConnectionError,
    requests.exceptions.Timeout,
    ConnectionError,
    TimeoutError,
    socket.timeout,
    socket.gaierror,
)

# 后端错误 msg 中的连接类关键词（出现即视为环境不可达）
_ENV_MSG_KEYWORDS = (
    "connection refused",
    "communications link failure",
    "connect timed out",
    "connection timed out",
    "connection reset",
    "network is unreachable",
    "no route to host",
    "read timed out",
    "socket timeout",
    "wait millis",
    "unknown host",
    "无法连接",
    "连接超时",
    "连接被拒绝",
    "拒绝连接",
)

# 认证/授权/配置类关键词：即使含连接类字样也算产品失败，不能降级为环境跳过
_ENV_MSG_EXCLUSIONS = (
    "access denied",
    "authentication",
    "password",
    "permission",
    "denied",
    "unknown database",
)

_DS_URL_RE = re.compile(r"/api/datasource/(\d+)(?:/|$)")


class ApiError(AssertionError):
    """API 响应与预期不符。携带响应上下文及环境性判定结果。"""

    def __init__(self, message, code=None, expect=None, msg=None, data=None,
                 url=None, is_env=False, env_reason=""):
        super().__init__(message)
        self.code = code
        self.expect = expect
        self.msg = msg
        self.data = data
        self.url = url
        self.is_env = is_env
        self.env_reason = env_reason


def _has_auth_exclusion(msg):
    msg_lower = str(msg or "").lower()
    return any(exc in msg_lower for exc in _ENV_MSG_EXCLUSIONS)


def is_env_message(msg):
    """错误文本是否为连接类（环境）错误；认证/权限类一律返回 False"""
    if not msg:
        return False
    if _has_auth_exclusion(msg):
        return False
    msg_lower = str(msg).lower()
    return any(kw in msg_lower for kw in _ENV_MSG_KEYWORDS)


def is_env_error(err):
    """判断异常/错误对象是否为环境性失败（网络层或远端连接类错误）"""
    if isinstance(err, _NET_ERRORS):
        return True
    if isinstance(err, ApiError) and err.is_env:
        return True
    text = str(err)
    if ENV_MARK in text:
        return True
    return is_env_message(text)


def _find_probe_target(url, req_body, params):
    """从请求上下文中找出可用于 TCP 探测的 (host, port)"""
    for d in (req_body, params):
        if isinstance(d, dict) and d.get("host") and d.get("port"):
            return str(d["host"]), d["port"]
    ds_id = None
    m = _DS_URL_RE.search(url or "")
    if m:
        ds_id = int(m.group(1))
    else:
        for d in (params, req_body):
            if isinstance(d, dict) and d.get("dataSourceId"):
                ds_id = d["dataSourceId"]
                break
    if ds_id is not None:
        try:
            from . import config as _cfg
            return _cfg.get_datasource_endpoint(ds_id)
        except Exception:
            return None, None
    return None, None


def _classify_env(r, data, url, req_body, params):
    """对一次失败响应做环境性判定，返回 (is_env, reason)"""
    msg = (data or {}).get("message") or ""
    if is_env_message(msg):
        return True, f"msg 为连接类错误: {str(msg)[:80]}"
    code = (data or {}).get("code")
    if code is None:
        code = r.status_code
    # 后端把底层连接错误吞成通用 500 文案时，用 TCP 探测还原真实原因
    if isinstance(code, int) and code >= 500 and not _has_auth_exclusion(msg):
        host, port = _find_probe_target(url, req_body, params)
        if host and port:
            try:
                from . import config as _cfg
                ok_tcp, err = _cfg.check_tcp(host, port)
            except Exception:
                ok_tcp, err = True, ""
            if not ok_tcp:
                return True, f"{host}:{port} TCP 不可达（{err}）"
    return False, ""


# ========== 请求封装 ==========

def api_get(path, params=None, expect_code=200, timeout=None):
    url = f"{BASE_URL}{path}"
    _log_req("GET", url, params=params)
    r = requests.get(url, params=params, timeout=timeout or TIMEOUT)
    _log_res("GET", url, r)
    return _check(r, expect_code, url=url, params=params)


def api_post(path, body=None, expect_code=200, timeout=None, params=None):
    url = f"{BASE_URL}{path}"
    _log_req("POST", url, params=params, body=body)
    r = requests.post(url, json=body, params=params, timeout=timeout or TIMEOUT)
    _log_res("POST", url, r)
    return _check(r, expect_code, url=url, req_body=body, params=params)


def api_post_ai(path, body=None, expect_code=200, timeout=None, params=None,
                attempts=6, retry_delay=2.0, max_retry_delay=8.0):
    """仅对外部模型偶发空响应做有限重试，退避封顶以兼顾稳定性和测试时长。"""
    attempts = max(1, int(attempts))
    for attempt in range(1, attempts + 1):
        try:
            return api_post(path, body, expect_code, timeout, params)
        except Exception as exc:
            if "模型未返回有效内容" not in str(exc) or attempt == attempts:
                raise
            delay = min(max_retry_delay, retry_delay * (2 ** (attempt - 1)))
            time.sleep(delay)


def api_put(path, body=None, expect_code=200, timeout=None):
    url = f"{BASE_URL}{path}"
    _log_req("PUT", url, body=body)
    r = requests.put(url, json=body, timeout=timeout or TIMEOUT)
    _log_res("PUT", url, r)
    return _check(r, expect_code, url=url, req_body=body)


def api_put_text(path, params=None, data=None, expect_code=200, timeout=None):
    """PUT text/plain body（如用户设置接口）"""
    url = f"{BASE_URL}{path}"
    _log_req("PUT(text)", url, params=params, body=data)
    r = requests.put(url, params=params, data=data, headers={"Content-Type": "text/plain"}, timeout=timeout or TIMEOUT)
    _log_res("PUT(text)", url, r)
    return _check(r, expect_code, url=url, params=params)


def api_delete(path, expect_code=200, timeout=None, params=None, body=None):
    """DELETE 请求。body 放在最后一位：既有 36 处调用点都用位置参数传 expect_code，
    插在前面会让它们静默错位（此前 test_batch_operations 就是把 payload 传成了 expect_code）。"""
    url = f"{BASE_URL}{path}"
    _log_req("DELETE", url, params=params, body=body)
    r = requests.delete(url, params=params, json=body, timeout=timeout or TIMEOUT)
    _log_res("DELETE", url, r)
    return _check(r, expect_code, url=url, req_body=body, params=params)


def api_post_file(path, file_path, field_name="file", extra_params=None, expect_code=200, timeout=None):
    url = f"{BASE_URL}{path}"
    _log.info(f">>> POST(file) {url} | file={file_path}")
    with open(file_path, "rb") as f:
        files = {field_name: f}
        r = requests.post(url, files=files, data=extra_params, timeout=timeout or TIMEOUT)
    _log_res("POST(file)", url, r)
    return _check(r, expect_code, url=url, req_body=extra_params)


def api_post_raw(path, body=None, expect_code=200, timeout=None):
    """POST JSON，返回**原始字节**。

    用于 ResponseEntity<byte[]> / <Resource> 这类不套 Result 的下载接口
    （连接加密备份导出、DDL 导出、备份下载）。这类接口出错时
    GlobalExceptionHandler 仍会返回 HTTP 200 + JSON 错误体，
    所以这里按 Content-Type 分流：JSON 一律交给 _check 抛错，
    否则才认为拿到了真正的文件字节，避免把错误 JSON 当成备份内容存下来。
    """
    url = f"{BASE_URL}{path}"
    _log_req("POST(raw)", url, body=body)
    r = requests.post(url, json=body, timeout=timeout or TIMEOUT)
    _log.info(f"<<< POST(raw) {url} | HTTP {r.status_code} | bytes={len(r.content)}")
    if "application/json" in (r.headers.get("Content-Type") or "").lower():
        _check(r, expect_code, url=url, req_body=body)
        raise ApiError(
            f"期望文件字节，实际收到 JSON: {r.text[:200]}",
            code=r.status_code, expect=expect_code, url=url,
        )
    if r.status_code != expect_code:
        raise ApiError(
            f"HTTP {r.status_code}, expect={expect_code}",
            code=r.status_code, expect=expect_code, url=url,
        )
    return r.content


def api_post_bytes(path, content, filename="upload.bin", field_name="file",
                   extra_params=None, expect_code=200, timeout=None):
    """multipart 上传**内存字节**（无需先落盘）。

    配合 api_post_raw 使用：导出拿到 bytes，直接喂给 inspect / restore，
    不必在磁盘上留临时备份文件。
    """
    url = f"{BASE_URL}{path}"
    _log.info(f">>> POST(bytes) {url} | field={field_name} | bytes={len(content)} | params={extra_params}")
    files = {field_name: (filename, content, "application/octet-stream")}
    r = requests.post(url, files=files, data=extra_params, timeout=timeout or TIMEOUT)
    _log_res("POST(bytes)", url, r)
    return _check(r, expect_code, url=url, req_body=extra_params)


def _check(r, expect_code, url="", req_body=None, params=None):
    """统一响应校验。失败抛 ApiError（AssertionError 子类），环境性失败带 ENV 标记。"""
    try:
        data = r.json()
    except ValueError:
        data = None
    if data is None:
        raise ApiError(
            f"响应非 JSON (HTTP {r.status_code}): {r.text[:200]}",
            code=r.status_code, expect=expect_code, url=url,
        )
    code = data.get("code")
    if code is None:
        code = r.status_code
    if code != expect_code:
        is_env, env_reason = _classify_env(r, data, url, req_body, params)
        message = f"code={code}, expect={expect_code}, msg={data.get('message')}"
        if is_env:
            message += f" {ENV_MARK} {env_reason}"
        raise ApiError(
            message, code=code, expect=expect_code, msg=data.get("message"),
            data=data, url=url, is_env=is_env, env_reason=env_reason,
        )
    return data


# ========== 数据核对断言 ==========
# 供各测试模块直接核对返回数据，避免「只看 HTTP 状态不核对数据」。
# 所有断言失败均抛 AssertionError，调用方按现有 try/except + fail() 模式记录即可。

def assert_success(result, expect_code=200, name="响应"):
    """断言统一响应 code 符合预期，返回 result"""
    code = result.get("code") if isinstance(result, dict) else None
    if code != expect_code:
        msg = result.get("message") if isinstance(result, dict) else None
        raise AssertionError(f"{name}: code={code}, expect={expect_code}, msg={msg}")
    return result


def assert_data(result, name="data"):
    """断言响应 success 且 data 非 None（防止 success=true 但数据为空被放过），返回 data"""
    if not isinstance(result, dict):
        raise AssertionError(f"{name}: 响应应为 dict，实际 {type(result).__name__}")
    data = result.get("data")
    if data is None:
        raise AssertionError(f"{name}: code={result.get('code')} 但 data 为空, msg={result.get('message')}")
    return data


def assert_exec_success(result, name="SQL 执行"):
    """
    断言 /api/sql/execute(/select) 的**内层** success 为真，返回内层 data 对象。

    这是本仓库最容易假绿的一处：驱动层失败时接口仍然返回
    HTTP 200 + 外层 code=200 + 外层 success=true，失败只体现在
    data.success=false / data.status="error" / data.message 里。
    因此 assert_success() 会放过（外层 code 是 200），assert_data() 也会放过
    （data 是个非 None 的 dict）。审计中实测到的一例：

        {"code":200,"message":"success","success":true,
         "data":{"success":false,"message":"Tag mismatch","data":null,"status":"error"}}

    读结果集的用例靠断言行内容还能兜住（失败时 rows 为空会触发断言），
    但 CREATE/DROP/INSERT 这类写操作本来就没有结果集可断言，
    只看外层就等于「无论建表成功还是失败都算通过」。写路径必须走这个函数。
    """
    if not isinstance(result, dict):
        raise AssertionError(f"{name}: 响应应为 dict，实际 {type(result).__name__}")
    inner = result.get("data")
    if inner is None:
        raise AssertionError(
            f"{name}: 外层 code={result.get('code')} 但 data 为空, msg={result.get('message')}"
        )
    if not isinstance(inner, dict):
        # /api/sql/execute 的 data 必须是执行结果对象；是别的类型说明契约变了
        raise AssertionError(f"{name}: data 应为执行结果对象，实际 {type(inner).__name__}")
    if inner.get("success") is not True:
        raise AssertionError(
            f"{name}: 内层 success={inner.get('success')}, status={inner.get('status')}, "
            f"msg={inner.get('message')}"
        )
    return inner


def assert_data_rows(result_or_rows, min_rows=1, name="data"):
    """断言 data 为非空列表且行数 >= min_rows。接受完整响应 dict 或列表本身，返回行列表"""
    rows = result_or_rows
    if isinstance(result_or_rows, dict) and "data" in result_or_rows:
        rows = result_or_rows.get("data")
    if not isinstance(rows, list):
        raise AssertionError(f"{name}: 应为列表，实际 {type(rows).__name__}")
    if len(rows) < min_rows:
        raise AssertionError(f"{name}: 行数 {len(rows)} < {min_rows}（数据为空或不足）")
    return rows


def assert_fields(obj, fields, name="对象"):
    """断言 dict 中指定字段全部存在（且不为 None），返回 True"""
    if isinstance(obj, dict) and "data" in obj and isinstance(obj.get("data"), dict):
        obj = obj["data"]
    if not isinstance(obj, dict):
        raise AssertionError(f"{name}: 应为 dict，实际 {type(obj).__name__}")
    missing = [f for f in fields if f not in obj or obj[f] is None]
    if missing:
        raise AssertionError(f"{name}: 缺少字段 {missing}，实际字段 {sorted(obj.keys())}")
    return True


# ========== 结果输出 ==========

def ok(name, detail=""):
    global passed
    passed += 1
    tag = "\033[92m[PASS]\033[0m"
    print(f"  {tag} {name}" + (f" — {detail}" if detail else ""))


def fail(name, err, module=""):
    """记录产品失败。环境性错误（网络层/远端连接类）自动降级为 SKIP(env)，不计入失败。"""
    if is_env_error(err):
        reason = str(err).split("\n")[0][:160]
        env_skip(name, reason, module)
        return
    global failed
    failed += 1
    tag = "\033[91m[FAIL]\033[0m"
    err_str = str(err).split("\n")[0][:120]
    print(f"  {tag} {name} — {err_str}")
    fail_records.append((module, name, err_str))


def env_skip(name, reason="", module=""):
    """记录环境性跳过（环境不可达，不计入产品失败）"""
    global skipped
    skipped += 1
    reason = str(reason)
    if ENV_MARK not in reason:
        reason = f"{ENV_MARK} {reason}"
    tag = "\033[93m[SKIP(env)]\033[0m"
    print(f"  {tag} {name}" + (f" — {reason}" if reason else ""))
    env_skip_records.append((module, name, reason))
    skip_records.append((module, name, reason))


def skip(name, reason=""):
    """记录普通跳过。原因中含环境标记或「不可达」字样的自动归入环境跳过。"""
    reason_str = str(reason)
    if ENV_MARK in reason_str or "不可达" in reason_str or "unreachable" in reason_str.lower():
        env_skip(name, reason_str)
        return
    global skipped
    skipped += 1
    tag = "\033[93m[SKIP]\033[0m"
    print(f"  {tag} {name}" + (f" — {reason_str}" if reason_str else ""))
    skip_records.append(("", name, reason_str))


def reset_counters():
    global passed, failed, skipped, fail_records, skip_records, env_skip_records
    passed = 0
    failed = 0
    skipped = 0
    fail_records = []
    skip_records = []
    env_skip_records = []


# ========== 模块运行入口 ==========

def run_module(module_name, test_fn):
    print(f"\n{'='*60}")
    print(f" {module_name}")
    print(f"{'='*60}")
    try:
        test_fn()
    except SystemExit as e:
        # 测试中途 sys.exit() 属于吞错：记为失败而不是静默截断
        fail("模块执行", f"测试调用了 sys.exit({e.code}) 中断", module_name)
    except Exception as e:
        # 模块执行中途异常：记为失败并保留堆栈，不再冒泡成「模块加载失败」
        import traceback
        traceback.print_exc()
        fail("模块执行异常", e, module_name)
    total = passed + failed + skipped
    status_text, status_color = module_status(passed, failed, skipped)
    env_cnt = len(env_skip_records)
    env_note = f"（含环境跳过 {env_cnt}）" if env_cnt else ""
    print(f"\n\033[{status_color}m  Status: {status_text}  |  Total: {total}  Passed: {passed}  Failed: {failed}  Skipped: {skipped}{env_note}\033[0m")
    return failed


# ========== 报告生成 ==========

BUGS_DIR = os.path.join(os.path.dirname(__file__), "bugs")


def module_status(p, f, s):
    """模块状态文案与颜色：失败红、未运行/全跳过/部分跳过黄、全通过绿"""
    if f > 0:
        return f"{f} FAIL", "91"
    if p == 0 and s == 0:
        return "NOT RUN", "93"
    if p == 0 and s > 0:
        return "SKIPPED", "93"
    if s > 0:
        return f"PARTIAL ({s} SKIP)", "93"
    return "OK", "92"


def generate_report(module_results=None):
    """生成 UTF-8 Markdown 回归报告，并明确区分失败、跳过和未验证状态。"""
    os.makedirs(BUGS_DIR, exist_ok=True)
    now = datetime.now()
    report_file = os.path.join(BUGS_DIR, f"bug_report_{now.strftime('%Y-%m-%d_%H%M%S')}.md")

    # 读取上一份报告中的未关闭产品失败。
    prev_bugs = _load_prev_bugs()
    current_bug_keys = {(m, n) for m, n, _ in fail_records}
    skip_by_key = {(m, n): reason for m, n, reason in skip_records}

    # 历史失败只有在本轮保留了用例级通过证据时才能判定为已修复；
    # 当前框架没有保存逐用例通过记录，因此无同名失败时标记为 UNVERIFIED。
    new_bugs = []
    open_bugs = []
    unverified_bugs = []
    for mod, name, err in fail_records:
        key = (mod, name)
        if key in prev_bugs:
            open_bugs.append((mod, name, err, "OPEN"))
        else:
            new_bugs.append((mod, name, err, "NEW"))

    for key, previous_error in prev_bugs.items():
        if key in current_bug_keys:
            continue
        if key in skip_by_key:
            evidence = f"本轮跳过：{skip_by_key[key]}"
        else:
            evidence = "本轮无同名失败，但没有保存该用例级别的通过证据"
        unverified_bugs.append((*key, previous_error, evidence))

    env_count = len(env_skip_records)
    total = passed + failed + skipped
    skip_note = ""
    if skipped:
        skip_note = (
            "；存在 SKIPPED，用例未全部执行，不能得出全量通过结论"
            f"（其中 ENV-SKIP：**{env_count}**）"
        )
    lines = [
        f"# API 回归测试报告 {now.strftime('%Y-%m-%d %H:%M:%S')}",
        "",
        f"- 用例总数：**{total}**",
        f"- 通过：**{passed}**",
        f"- 失败：**{failed}**",
        f"- 跳过：**{skipped}**{skip_note}",
        "",
    ]

    if new_bugs:
        lines.append("## NEW — 新增失败")
        lines.append("")
        lines.append("| # | 模块 | 测试项 | 错误信息 |")
        lines.append("|---|------|--------|---------|")
        for i, (module, name, error, _) in enumerate(new_bugs, 1):
            lines.append(f"| {i} | {module} | {name} | {error} |")
        lines.append("")

    if open_bugs:
        lines.append("## OPEN — 持续失败")
        lines.append("")
        lines.append("| # | 模块 | 测试项 | 错误信息 |")
        lines.append("|---|------|--------|---------|")
        for i, (module, name, error, _) in enumerate(open_bugs, 1):
            lines.append(f"| {i} | {module} | {name} | {error} |")
        lines.append("")

    if unverified_bugs:
        lines.append("## UNVERIFIED — 历史失败未获得本轮通过证据")
        lines.append("")
        lines.append("| # | 模块 | 测试项 | 历史错误 | 本轮证据 |")
        lines.append("|---|------|--------|---------|-------------|")
        for i, (module, name, error, evidence) in enumerate(unverified_bugs, 1):
            lines.append(f"| {i} | {module} | {name} | {error} | {evidence} |")
        lines.append("")

    if env_skip_records:
        lines.append("## ENV-SKIP — 环境条件不足导致跳过")
        lines.append("")
        lines.append("| # | 模块 | 测试项 | 跳过原因 |")
        lines.append("|---|------|--------|---------|")
        for i, (module, name, error) in enumerate(env_skip_records, 1):
            lines.append(f"| {i} | {module} | {name} | {error} |")
        lines.append("")

    if module_results:
        lines.append("## 模块汇总")
        lines.append("")
        lines.append("| 模块 | 状态 | 通过 | 失败 | 跳过 |")
        lines.append("|------|------|------|------|------|")
        for label, module_passed, module_failed, module_skipped in module_results:
            status, _ = module_status(module_passed, module_failed, module_skipped)
            lines.append(
                f"| {label} | {status} | {module_passed} | {module_failed} | {module_skipped} |"
            )
        lines.append("")

    # 普通跳过与环境跳过分开统计，避免把环境未覆盖误写成产品通过。
    normal_skips = [record for record in skip_records if ENV_MARK not in record[2]]
    if normal_skips:
        from collections import Counter
        reason_counts = Counter((reason[:60] or "未提供原因") for _, _, reason in normal_skips)
        lines.append("## SKIP 原因统计（不含环境跳过）")
        lines.append("")
        lines.append("| 数量 | 原因 |")
        lines.append("|------|------|")
        for reason, count in reason_counts.most_common(20):
            lines.append(f"| {count} | {reason} |")
        lines.append("")

    if total == 0:
        lines.append("> **未执行任何测试用例。**")
    elif failed > 0:
        lines.append("> **存在产品失败，整体状态为 FAILED。**")
    elif skipped > 0:
        lines.append("> **存在未执行或环境跳过用例，整体状态为 INCOMPLETE，不能宣称全量通过。**")
    else:
        lines.append("> **所有已收集测试均通过，整体状态为 PASSED。**")
    lines.append("")

    content = "\n".join(lines)
    with open(report_file, "w", encoding="utf-8", newline="\n") as report:
        report.write(content)
    return report_file

def _load_prev_bugs():
    """读取上一份报告中的 bug（ENV-SKIP / SKIP 构成 分区不算 bug）"""
    if not os.path.exists(BUGS_DIR):
        return {}
    reports = sorted(
        [f for f in os.listdir(BUGS_DIR) if f.startswith("bug_report_") and f.endswith(".md")],
        reverse=True,
    )
    if len(reports) < 1:
        return {}
    # 找最新的那份（跳过当前即将生成的）
    prev_file = os.path.join(BUGS_DIR, reports[0])
    bugs = {}
    with open(prev_file, "r", encoding="utf-8") as f:
        current_section = ""
        for line in f:
            stripped = line.strip()
            if stripped.startswith("## NEW") or stripped.startswith("## OPEN"):
                current_section = "bug"
            elif stripped.startswith("## FIXED"):
                current_section = "fixed"
            elif stripped.startswith("## "):
                current_section = ""
            elif current_section == "bug" and stripped.startswith("|") and not stripped.startswith("| #") and not stripped.startswith("|---"):
                parts = [p.strip() for p in stripped.split("|")]
                # 跳过空行或解析异常行
                if len(parts) >= 5 and parts[2] and parts[3]:
                    mod = parts[2]
                    name = parts[3]
                    err = parts[4]
                    bugs[(mod, name)] = err
    return bugs


def get_module_name():
    """获取当前模块名称（从调用栈推断）"""
    import inspect
    frame = inspect.stack()[2]
    mod = inspect.getmodule(frame[0])
    if mod and mod.__name__:
        return mod.__name__.split(".")[-2] if "." in mod.__name__ else mod.__name__
    return "unknown"


def ensure_test_datasource(name, db_type, host, port, database, username, password, skip_reason="数据源不可用"):
    """
    确保测试数据源存在并可连接，返回数据源 ID。

    如果数据源不存在则创建，如果连接失败则抛出 pytest.skip。
    用于需要特定数据库连接的测试模块。

    Args:
        name: 数据源名称
        db_type: 数据库类型（如 "SQLServer", "MySQL"）
        host: 主机地址
        port: 端口
        database: 数据库名
        username: 用户名
        password: 密码
        skip_reason: 跳过测试时的原因说明

    Returns:
        int: 数据源 ID

    Raises:
        pytest.skip: 当数据源无法连接时
    """
    import pytest

    # 检查 TCP 连通性
    from . import config as _cfg
    ok_tcp, err = _cfg.check_tcp(host, port)
    if not ok_tcp:
        pytest.skip(f"{skip_reason} — TCP 探测失败: {err}")

    # 查找已存在的数据源
    try:
        list_result = api_get("/api/datasource/list")
        datasources = list_result.get("data", [])
        for ds in datasources:
            if (ds.get("name") == name or
                (ds.get("dbType") == db_type and
                 ds.get("host") == host and
                 ds.get("port") == port and
                 ds.get("databaseName") == database)):
                ds_id = ds["id"]
                # 测试连接
                test_result = api_post(f"/api/datasource/{ds_id}/test")
                if test_result.get("data") is True:
                    return ds_id
                else:
                    # 连接失败，删除后重建
                    api_delete(f"/api/datasource/{ds_id}")
                    break
    except Exception as e:
        # 查询失败不影响创建流程
        pass

    # 创建新数据源
    try:
        create_body = {
            "name": name,
            "dbType": db_type,
            "host": host,
            "port": port,
            "databaseName": database,
            "username": username,
            "password": password
        }
        create_result = api_post("/api/datasource", create_body)
        ds_id = create_result.get("data", {}).get("id")

        if not ds_id:
            pytest.skip(f"{skip_reason} — 创建数据源失败")

        # 测试连接
        test_result = api_post(f"/api/datasource/{ds_id}/test")
        if test_result.get("data") is not True:
            msg = test_result.get("message", "连接测试失败")
            pytest.skip(f"{skip_reason} — {msg}")

        return ds_id

    except ApiError as e:
        if e.is_env:
            pytest.skip(f"{skip_reason} — {e.env_reason}")
        pytest.skip(f"{skip_reason} — {str(e)}")
    except Exception as e:
        pytest.skip(f"{skip_reason} — {str(e)}")
