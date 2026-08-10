"""Agent Runtime API 回归验证（开发指导 §3.6/§3.7）

- GET    /api/ai/agent/capabilities：Result 结构 + 恰为 4 个只读工具白名单
- POST   /api/ai/agent/runs：空 prompt 也走统一 SSE 事件协议（单个 run.failed 终态）；
  有效 prompt 的事件可解析、eventId 单调递增、恰好一个终态
- DELETE /api/ai/agent/runs/{runId}：不存在的 run 返回 Result 包装且 accepted=false

注意断言口径与 test_ai_streaming 一致：SSE 端点在「流还没开就抛异常」时可能被
GlobalExceptionHandler 兜成 application/json 的 Result 包体，必须先验 Content-Type
是 text/event-stream。api_get/api_post 不支持 SSE，这里用 requests + stream=True
自行按帧解析（模块内私有 helper，不动公共封装）。
"""
import json
import re
import uuid

import requests

from tests.config import BASE_URL
import tests.config as cfg
from tests.utils import (
    ok, fail, skip, env_skip, api_get, api_delete,
    assert_data, assert_fields, run_module, get_module_name,
)

RUNS_PATH = "/api/ai/agent/runs"
CAPABILITIES_PATH = "/api/ai/agent/capabilities"

# §3.5：Agent 当前仅允许 4 个只读工具
EXPECTED_TOOLS = {
    "metadata.tables",
    "metadata.table_detail",
    "sql.execute_select",
    "sql.explain",
}
TERMINAL_EVENTS = {"run.completed", "run.failed", "run.cancelled"}
# 提供商侧的环境性错误码：未配置 Key / 限流 / 网络不可达，不算产品失败
_PROVIDER_ENV_CODES = {"PROVIDER_AUTH", "PROVIDER_RATE_LIMIT", "PROVIDER_TIMEOUT"}
_ENVELOPE_FIELDS = ("eventId", "event", "conversationId", "runId", "turn", "timestamp", "data")


# ========== SSE 私有 helper（模块内使用，不改 api_get/api_post） ==========

def _open_sse(path, payload, timeout):
    """POST SSE 端点并校验 Content-Type 确为 text/event-stream，返回未关闭的响应对象"""
    r = requests.post(f"{BASE_URL}{path}", json=payload, stream=True, timeout=timeout)
    r.raise_for_status()
    content_type = r.headers.get("Content-Type", "")
    if "text/event-stream" not in content_type:
        body = r.text[:300]
        r.close()
        raise AssertionError(f"响应不是 SSE：Content-Type={content_type} body={body}")
    return r


def _read_sse_events(r):
    """按帧解析 SSE 流，返回 (events, raw_text)。

    events 为 data 帧 JSON 解码后的统一信封 dict 列表；raw_text 为全部原始行拼接，
    供敏感信息扫描使用。
    """
    frames = []
    raw_lines = []
    cur_data = []
    for line in r.iter_lines(decode_unicode=True):
        line = line or ""
        raw_lines.append(line)
        if line == "":
            if cur_data:
                frames.append("\n".join(cur_data))
            cur_data = []
            continue
        if line.startswith(":"):
            continue
        if line.startswith("data:"):
            cur_data.append(line[5:].lstrip())
    if cur_data:
        frames.append("\n".join(cur_data))
    events = []
    for i, frame in enumerate(frames):
        try:
            events.append(json.loads(frame))
        except ValueError:
            raise AssertionError(f"第 {i + 1} 个 SSE 事件 data 不是合法 JSON: {frame[:200]}")
    return events, "\n".join(raw_lines)


# ========== 敏感信息扫描 ==========

def _secret_markers():
    """从测试配置收集不应出现在任何响应里的敏感值"""
    markers = []
    for name in ("MYSQL_PASS", "CK_PASS", "POSTGRESQL_PASS", "MARIADB_PASS",
                 "SQLSERVER_PASS", "OCEANBASE_PASS", "MONGODB_PASS", "ORACLE_PASS",
                 "DEEPSEEK_API_KEY"):
        value = getattr(cfg, name, "") or ""
        if value:
            markers.append(value)
    return markers


def _assert_no_secret(text, name):
    for marker in _secret_markers():
        assert marker not in text, f"{name}: 响应泄露测试敏感值（{marker[:3]}***）"
    assert not re.search(r"sk-[A-Za-z0-9]{8,}", text), f"{name}: 响应疑似包含裸 API Key（sk-...）"
    assert "Bearer " not in text, f"{name}: 响应包含 Bearer token 标记"


# ========== 用例 ==========

def test_all():
    mod = get_module_name()

    # 1. capabilities Result 结构与 4 个只读工具白名单
    name = "Agent capabilities 工具白名单"
    try:
        result = api_get(CAPABILITIES_PATH)
        data = assert_data(result, "capabilities")
        assert_fields(data, ["toolsEnabled", "maxTurns", "runTimeoutMs", "toolTimeoutMs",
                             "events", "terminalEvents", "tools"], "capabilities.data")
        assert data["toolsEnabled"] is True, \
            f"toolsEnabled 应为 true，实际 {data['toolsEnabled']}"
        tools = data["tools"]
        assert isinstance(tools, list), f"tools 应为列表，实际 {type(tools).__name__}"
        assert set(tools) == EXPECTED_TOOLS and len(tools) == len(EXPECTED_TOOLS), \
            f"工具列表应恰为 4 个只读工具 {sorted(EXPECTED_TOOLS)}，实际 {sorted(tools)}"
        terminal = set(data["terminalEvents"])
        assert TERMINAL_EVENTS <= terminal, \
            f"terminalEvents 应包含 {sorted(TERMINAL_EVENTS)}，实际 {sorted(terminal)}"
        ok(name, f"tools={sorted(tools)}")
    except Exception as e:
        fail(name, e, mod)

    # 2. capabilities 响应不出现测试 API Key/密码标记
    name = "capabilities 响应不含密钥/密码标记"
    try:
        r = requests.get(f"{BASE_URL}{CAPABILITIES_PATH}", timeout=30)
        _assert_no_secret(r.text, "capabilities")
        ok(name)
    except AssertionError as e:
        fail(name, e, mod)
    except Exception as e:
        skip(name, f"不可用: {str(e)[:80]}")

    # 3. 空 prompt：仍为 SSE，且含统一 run.failed 终态事件
    name = "空 prompt 统一 run.failed 终态"
    try:
        r = _open_sse(RUNS_PATH, {"prompt": ""}, timeout=30)
        try:
            events, _raw = _read_sse_events(r)
        finally:
            r.close()
        assert events, "空 prompt 的 SSE 流没有任何事件"
        assert len(events) == 1, \
            f"空 prompt 应只有 1 个 run.failed 事件，实际 {len(events)} 个: " \
            f"{[e.get('event') for e in events]}"
        ev = events[0]
        assert ev.get("event") == "run.failed", f"应为 run.failed，实际 {ev.get('event')}"
        for field in _ENVELOPE_FIELDS:
            assert field in ev, f"run.failed 事件信封缺少字段 {field}"
        assert ev.get("eventId") == 1, f"首个事件 eventId 应为 1，实际 {ev.get('eventId')}"
        data = ev.get("data") or {}
        assert data.get("errorCode") == "INVALID_REQUEST", \
            f"errorCode 应为 INVALID_REQUEST，实际 {data.get('errorCode')}"
        assert data.get("errorMessage"), "run.failed 缺少 errorMessage"
        ok(name, f"errorMessage={data.get('errorMessage')}")
    except AssertionError as e:
        fail(name, e, mod)
    except Exception as e:
        skip(name, f"不可用: {str(e)[:80]}")

    # 4. 有效 prompt：事件可解析、eventId 单调递增、恰好一个终态且在最后。
    #    需真实 provider；提供商未配置/不可达时显式 env_skip，不静默通过。
    name = "有效 prompt SSE 事件不变量"
    try:
        r = _open_sse(RUNS_PATH, {"prompt": "只回复两个字：收到"}, timeout=(10, 180))
        try:
            events, _raw = _read_sse_events(r)
        finally:
            r.close()
        assert events, "有效 prompt 的 SSE 流没有任何事件"
        ids = [e.get("eventId") for e in events]
        assert all(isinstance(i, int) for i in ids), f"存在非整数 eventId: {ids}"
        assert all(b > a for a, b in zip(ids, ids[1:])), f"eventId 未单调递增: {ids}"
        terminals = [e for e in events if e.get("event") in TERMINAL_EVENTS]
        assert len(terminals) == 1, \
            f"终态事件应恰好 1 个，实际 {len(terminals)} 个: {[e.get('event') for e in events]}"
        assert events[-1] is terminals[0], \
            f"终态事件不是最后一个事件: {[e.get('event') for e in events]}"
        terminal = terminals[0]
        tdata = terminal.get("data") or {}
        tcode = tdata.get("errorCode")
        tmsg = str(tdata.get("errorMessage") or "")
        if terminal.get("event") == "run.failed":
            if tcode in _PROVIDER_ENV_CODES or "api key" in tmsg.lower() or "未配置" in tmsg:
                env_skip(name, f"AI 提供商未配置或不可达: {tcode} {tmsg[:60]}", mod)
            else:
                raise AssertionError(f"run 失败: {tcode} {tmsg[:120]}")
        elif terminal.get("event") != "run.completed":
            raise AssertionError(f"意外终态 {terminal.get('event')}")
        else:
            ok(name, f"{len(events)} 事件, eventId {ids[0]}→{ids[-1]}, 终态 run.completed")
    except AssertionError as e:
        fail(name, e, mod)
    except Exception as e:
        skip(name, f"不可用: {str(e)[:80]}")

    # 5. DELETE 不存在的 run：Result 包装且 accepted=false
    name = "DELETE 不存在 run 返回 accepted=false"
    run_id = f"pytest-no-such-run-{uuid.uuid4().hex[:12]}"
    try:
        result = api_delete(f"{RUNS_PATH}/{run_id}")
        data = assert_data(result, "cancel")
        assert data.get("runId") == run_id, \
            f"runId 应回显 {run_id}，实际 {data.get('runId')}"
        assert data.get("accepted") is False, \
            f"accepted 应为 false，实际 {data.get('accepted')}"
        assert data.get("status") == "NOT_RUNNING", \
            f"status 应为 NOT_RUNNING，实际 {data.get('status')}"
        ok(name, f"status={data.get('status')}")
    except Exception as e:
        fail(name, e, mod)

    # 6. Agent SSE 响应不出现测试 API Key/密码标记
    name = "Agent SSE 响应不含密钥/密码标记"
    try:
        r = _open_sse(RUNS_PATH, {"prompt": ""}, timeout=30)
        try:
            _events, raw = _read_sse_events(r)
        finally:
            r.close()
        assert raw, "SSE 流没有任何原始内容可扫描"
        _assert_no_secret(raw, "Agent SSE")
        ok(name)
    except AssertionError as e:
        fail(name, e, mod)
    except Exception as e:
        skip(name, f"不可用: {str(e)[:80]}")


if __name__ == "__main__":
    raise SystemExit(run_module("AI - Agent Runtime API 验证", test_all))
