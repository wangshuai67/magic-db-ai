"""AI 设计表 SSE 流式验证 — 重点验证 complete 事件的结构化结果

回归背景：设计表流式 complete 回调里解析 DDL 生成结构化 VO（ddl/explanation/tables/columns），
若该段抛错（例如 Error 型异常未被 catch(Exception) 捕获），complete 事件不会送达前端，
tableDesignResult 保持 null，导致「说明 tab 空白」+「替换插入整段原始文本」。
此测试读到流结束并断言 complete 事件字段完整，专门守护该路径。
"""
import json
import time

import requests

from tests.config import BASE_URL
from tests.utils import ok, fail, skip, run_module, get_module_name


def _collect_sse_events(resp):
    """解析 SSE 流，返回 [(event_name, data_str), ...]"""
    events = []
    current_event = None
    for line in resp.iter_lines(decode_unicode=True):
        if line is None:
            continue
        if line == "":
            current_event = None
            continue
        if line.startswith("event:"):
            current_event = line[len("event:"):].strip()
        elif line.startswith("data:"):
            data = line[len("data:"):]
            if data.startswith(" "):
                data = data[1:]
            events.append((current_event, data))
    return events


def _fetch_design_table_stream(attempts=3, retry_delay=2.0, max_retry_delay=8.0):
    """获取并验证设计表 SSE；仅对模型空响应或结构化结果不完整做有限重试。"""
    attempts = max(1, int(attempts))
    for attempt in range(1, attempts + 1):
        response = requests.post(f"{BASE_URL}/api/ai/design-table/stream", json={
            "description": "一个简单的用户表，包含用户名、邮箱和创建时间",
            "dbType": "MySQL",
        }, stream=True, timeout=90)
        response.raise_for_status()

        if "text/event-stream" not in response.headers.get("Content-Type", ""):
            return response, None

        events = _collect_sse_events(response)
        token_events = [data for event, data in events if event == "token"]
        complete_events = [data for event, data in events if event == "complete"]
        error_events = [data for event, data in events if event == "error"]

        try:
            if error_events and not complete_events:
                reason = error_events[-1][:200]
                if "模型未返回有效内容" in reason:
                    raise AssertionError(f"后端返回瞬态 error 事件: {reason}")
                return response, {
                    "tokenEvents": token_events,
                    "completeEvents": complete_events,
                    "errorEvents": error_events,
                    "payload": None,
                }

            assert len(token_events) > 0, "未收到任何 token 事件"
            assert len(complete_events) == 1, (
                f"complete 事件数量应为 1，实际 {len(complete_events)}"
            )
            payload = json.loads(complete_events[0])
            assert payload.get("ddl"), "complete 缺少 ddl"
            assert "CREATE TABLE" in payload["ddl"].upper(), "ddl 不含 CREATE TABLE"
            assert payload.get("explanation"), "complete 缺少 explanation（会导致说明 tab 空白）"
            tables = payload.get("tables") or []
            assert len(tables) >= 1, "complete 缺少 tables（会导致表结构解析走前端兜底）"
            cols = tables[0].get("columns") or []
            assert len(cols) >= 1, "首表 columns 为空"
            return response, {
                "tokenEvents": token_events,
                "completeEvents": complete_events,
                "errorEvents": error_events,
                "payload": payload,
            }
        except (AssertionError, json.JSONDecodeError):
            if attempt == attempts:
                raise
            delay = min(max_retry_delay, retry_delay * (2 ** (attempt - 1)))
            time.sleep(delay)


def test_all():
    mod = get_module_name()

    try:
        response, result = _fetch_design_table_stream()

        # 流还没开就抛的异常（最典型：未配置 API Key）由 GlobalExceptionHandler 兜住，
        # 此时返回 application/json 的 Result 包体、HTTP 仍然 200，而不是 SSE。
        if result is None:
            body = response.text[:300]
            if "API Key" in body or "未配置" in body:
                skip("设计表 SSE 流", "未配置 AI API Key")
            else:
                fail(
                    "设计表 SSE 流",
                    f"响应不是 SSE：Content-Type={response.headers.get('Content-Type')} body={body}",
                    mod,
                )
            return

        token_events = result["tokenEvents"]
        complete_events = result["completeEvents"]
        error_events = result["errorEvents"]
        payload = result["payload"]

        # 只有缺少外部 AI 配置可以跳过；其他 error 事件属于真实回归失败。
        if error_events and not complete_events:
            reason = error_events[-1][:200]
            if "API Key" in reason or "未配置" in reason:
                skip("设计表 SSE complete", "未配置 AI API Key")
            else:
                fail("设计表 SSE complete", f"后端返回 error 事件: {reason}", mod)
            return

        ok("设计表 SSE token 流", f"{len(token_events)} 个 token")
        ok("设计表 SSE complete 事件", "complete 事件存在且为合法单行 JSON")

        tables = payload.get("tables") or []
        cols = tables[0].get("columns") or []
        ok(
            "设计表 complete 结构化字段",
            f"ddl=OK explanation={len(payload['explanation'])}字 "
            f"tables={len(tables)} 首表列数={len(cols)}",
        )

    except AssertionError as exc:
        fail("设计表 SSE 流", exc, mod)
    except (requests.exceptions.ConnectionError, requests.exceptions.Timeout) as exc:
        skip("设计表 SSE 流", f"AI 服务不可达: {str(exc)[:100]}")
    except Exception as exc:
        if "API Key" in str(exc) or "未配置" in str(exc):
            skip("设计表 SSE 流", "未配置 AI API Key")
        else:
            fail("设计表 SSE 流", exc, mod)


if __name__ == "__main__":
    raise SystemExit(run_module("AI - 设计表 SSE", test_all))
