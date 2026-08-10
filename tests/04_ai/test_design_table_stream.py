"""AI 设计表 SSE 流式验证 — 重点验证 complete 事件的结构化结果

回归背景：设计表流式 complete 回调里解析 DDL 生成结构化 VO（ddl/explanation/tables/columns），
若该段抛错（例如 Error 型异常未被 catch(Exception) 捕获），complete 事件不会送达前端，
tableDesignResult 保持 null，导致「说明 tab 空白」+「替换插入整段原始文本」。
此测试读到流结束并断言 complete 事件字段完整，专门守护该路径。
"""
import json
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


def test_all():
    mod = get_module_name()

    try:
        r = requests.post(f"{BASE_URL}/api/ai/design-table/stream", json={
            "description": "一个简单的用户表，包含用户名、邮箱和创建时间",
            "dbType": "MySQL",
        }, stream=True, timeout=90)
        r.raise_for_status()

        # 流还没开就抛的异常（最典型：未配置 API Key）由 GlobalExceptionHandler 兜住，
        # 此时返回的是 application/json 的 Result 包体、HTTP 仍然 200，而不是 SSE。
        # 下面的 _collect_sse_events 解析这种包体会得到 0 个事件，
        # 于是撞在 “未收到任何 token 事件” 上被记成产品失败。先按 Content-Type 判掉。
        if "text/event-stream" not in r.headers.get("Content-Type", ""):
            body = r.text[:300]
            if "API Key" in body or "未配置" in body:
                skip("设计表 SSE 流", "未配置 AI API Key")
            else:
                fail("设计表 SSE 流", f"响应不是 SSE：Content-Type={r.headers.get('Content-Type')} body={body}", mod)
            return

        events = _collect_sse_events(r)
        token_events = [d for (e, d) in events if e == "token"]
        complete_events = [d for (e, d) in events if e == "complete"]
        error_events = [d for (e, d) in events if e == "error"]

        # 只有缺少外部 AI 配置可以跳过；其他 error 事件属于真实回归失败。
        if error_events and not complete_events:
            reason = error_events[-1][:200]
            if "API Key" in reason or "未配置" in reason:
                skip("设计表 SSE complete", "未配置 AI API Key")
            else:
                fail("设计表 SSE complete", f"后端返回 error 事件: {reason}", mod)
            return

        # 1. token 流正常
        assert len(token_events) > 0, "未收到任何 token 事件"
        ok("设计表 SSE token 流", f"{len(token_events)} 个 token")

        # 2. complete 事件必须存在（这是回归的核心路径）
        assert len(complete_events) == 1, f"complete 事件数量应为 1，实际 {len(complete_events)}"

        # 3. complete data 必须是单行合法 JSON（多行会被 SSE 分割破坏）
        payload = json.loads(complete_events[0])
        ok("设计表 SSE complete 事件", "complete 事件存在且为合法单行 JSON")

        # 4. 结构化字段完整 —— 缺任一都会导致前端症状
        assert payload.get("ddl"), "complete 缺少 ddl"
        assert "CREATE TABLE" in payload["ddl"].upper(), "ddl 不含 CREATE TABLE"
        assert payload.get("explanation"), "complete 缺少 explanation（会导致说明 tab 空白）"

        tables = payload.get("tables") or []
        assert len(tables) >= 1, "complete 缺少 tables（会导致表结构解析走前端兜底）"
        cols = tables[0].get("columns") or []
        assert len(cols) >= 1, "首表 columns 为空"

        ok("设计表 complete 结构化字段",
           f"ddl=OK explanation={len(payload['explanation'])}字 "
           f"tables={len(tables)} 首表列数={len(cols)}")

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
    raise SystemExit(run_module("AI - 设计表流式验证", test_all))
