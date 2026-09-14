"""AI SSE 流式输出与错误分类回归。"""
import json

import requests

from tests import config as cfg
from tests.utils import api_get, assert_data, fail, get_module_name, ok, run_module, skip


def _collect_sse_events(response, limit=None):
    events = []
    current_event = "message"
    for raw_line in response.iter_lines(decode_unicode=True):
        if raw_line is None:
            continue
        line = raw_line.decode("utf-8") if isinstance(raw_line, bytes) else raw_line
        if line == "":
            current_event = "message"
            continue
        if line.startswith("event:"):
            current_event = line[6:].strip() or "message"
        elif line.startswith("data:"):
            events.append((current_event, line[5:].lstrip()))
            if limit is not None and len(events) >= limit:
                break
    return events


def _check_stream(name, path, payload, mod):
    """只有连接不可达或缺少 AI 配置可跳过；协议、业务和终态错误必须失败。"""
    try:
        response = requests.post(f"{cfg.BASE_URL}{path}", json=payload, stream=True, timeout=30)
        response.raise_for_status()
        content_type = response.headers.get("Content-Type", "")
        if "text/event-stream" not in content_type.lower():
            body = response.text[:300]
            if "API Key" in body or "未配置" in body:
                skip(name, "未配置 AI API Key")
            else:
                fail(name, f"响应不是 SSE：Content-Type={content_type} body={body}", mod)
            return

        events = _collect_sse_events(response)
        assert events, "SSE 流没有 data 帧"
        errors = [data for event, data in events if event == "error"]
        if errors:
            reason = errors[-1]
            if "API Key" in reason or "未配置" in reason:
                skip(name, "未配置 AI API Key")
            else:
                fail(name, f"SSE error 事件: {reason[:200]}", mod)
            return

        token_payloads = [data for event, data in events if event == "token"]
        assert token_payloads, f"SSE 缺少 token 事件: {events[-5:]}"
        decoded_tokens = [json.loads(data) for data in token_payloads]
        assert all(isinstance(token, str) for token in decoded_tokens), "token data 必须是 JSON 字符串"
        assert "".join(decoded_tokens).strip(), "token 拼接结果为空"

        if path.endswith("/generate-sql/stream"):
            complete_payloads = [data for event, data in events if event == "complete"]
            assert len(complete_payloads) == 1, f"complete 事件应为 1 个: {len(complete_payloads)}"
            complete = json.loads(complete_payloads[0])
            assert isinstance(complete, dict), f"complete data 应为对象: {type(complete).__name__}"
            assert isinstance(complete.get("sql"), str) and complete["sql"].strip(), \
                f"complete.sql 为空: {complete!r}"
            terminal = "complete"
        else:
            done_events = [data for event, data in events if event == "done"]
            assert len(done_events) == 1, f"done 事件应为 1 个: {len(done_events)}"
            terminal = "done"

        ok(name, f"Content-Type={content_type}, tokens={len(token_payloads)}, terminal={terminal}")
    except (requests.exceptions.ConnectionError, requests.exceptions.Timeout) as exc:
        skip(name, f"AI 服务不可达: {str(exc)[:100]}")
    except Exception as exc:
        if "API Key" in str(exc) or "未配置" in str(exc):
            skip(name, "未配置 AI API Key")
        else:
            fail(name, exc, mod)


def test_all():
    mod = get_module_name()
    _check_stream("NL2SQL SSE 流", "/api/ai/generate-sql/stream", {
        "dataSourceId": cfg.MYSQL_DS_ID or 0,
        "databaseName": "mysql",
        "description": "查询所有用户",
    }, mod)
    _check_stream("SQL解释 SSE 流", "/api/ai/explain-sql/stream", {
        "sql": "SELECT * FROM users WHERE age > 18 ORDER BY name",
    }, mod)

    try:
        result = assert_data(api_get("/api/ai/providers"), "AI提供商")
        assert isinstance(result, dict), f"providers 应为 dict, 实际 {type(result).__name__}"
        providers = result.get("providers")
        default_provider = result.get("defaultProvider")
        assert isinstance(providers, list) and providers, "providers 应为非空数组"
        assert all(isinstance(provider, str) and provider for provider in providers), \
            "provider 应为非空字符串"
        assert isinstance(default_provider, str) and default_provider in providers, \
            f"defaultProvider={default_provider!r} 不在 providers 中"
        ok("AI 提供商结构", f"default={default_provider}, providers={providers}")
    except Exception as exc:
        fail("AI 提供商结构", exc, mod)


if __name__ == "__main__":
    raise SystemExit(run_module("AI - 流式输出验证", test_all))
