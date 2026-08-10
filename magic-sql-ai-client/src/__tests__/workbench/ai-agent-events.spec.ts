import { describe, expect, it } from 'vitest'
import {
  SseFrameDecoder,
  applyAgentEvent,
  createRunState,
  failRunState,
  markCancelling,
  parseEnvelope,
  skipAgentEventId
} from '../../lib/ai/aiEvents'
import {
  agentEventToStep,
  errorCodeText,
  formatDuration,
  toolCallStepKey,
  toolLabel,
  upsertAgentStep
} from '../../lib/ai/aiToolPresentation'
import type { AiAgentEventEnvelope, AiAgentStepItem } from '../../lib/ai/aiAgentTypes'

let seq = 0
function envelope(
  event: string,
  data: Record<string, unknown> = {},
  overrides: Partial<AiAgentEventEnvelope> = {}
): AiAgentEventEnvelope {
  seq += 1
  return { eventId: seq, event, runId: 'run-1', data, ...overrides }
}

function frameText(event: string, payload: Record<string, unknown>): string {
  return `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`
}

describe('SseFrameDecoder', () => {
  it('必测1: chunk 切在 event: 与 data: 之间时不丢事件', () => {
    const decoder = new SseFrameDecoder()
    // 故意把一帧劈成三段，切点落在 event 行内部和 data 行内部
    expect(decoder.push('event: tool.st')).toEqual([])
    expect(decoder.push('arted\ndata: {"toolCallId":"t1",')).toEqual([])
    const frames = decoder.push('"toolName":"sql.explain"}\n\n')
    expect(frames).toHaveLength(1)
    expect(frames[0].event).toBe('tool.started')
    expect(JSON.parse(frames[0].data).toolName).toBe('sql.explain')
  })

  it('必测1: 单个 chunk 含多帧时全部产出，且顺序不变', () => {
    const decoder = new SseFrameDecoder()
    const chunk =
      frameText('run.created', { eventId: 1 }) +
      frameText('run.started', { eventId: 2 }) +
      frameText('turn.started', { eventId: 3 })
    const frames = decoder.push(chunk)
    expect(frames.map((f) => f.event)).toEqual(['run.created', 'run.started', 'turn.started'])
  })

  it('必测1: currentEvent 只在空行处重置，不随 chunk 边界重置', () => {
    const decoder = new SseFrameDecoder()
    // 第一个 chunk 只带 event 行（没有空行），事件名必须跨 chunk 保留
    decoder.push('event: run.completed\n')
    const frames = decoder.push('data: {"status":"COMPLETED"}\n\n')
    expect(frames[0].event).toBe('run.completed')
  })

  it('忽略心跳注释行与 \\r\\n 换行', () => {
    const decoder = new SseFrameDecoder()
    const frames = decoder.push(': ping\r\nevent: run.started\r\ndata: {"maxTurns":8}\r\n\r\n')
    expect(frames).toHaveLength(1)
    expect(JSON.parse(frames[0].data).maxTurns).toBe(8)
  })

  it('flush 交出末尾缺少空行的最后一帧', () => {
    const decoder = new SseFrameDecoder()
    decoder.push('event: run.completed\ndata: {"status":"COMPLETED"}')
    expect(decoder.push('')).toEqual([])
    const frames = decoder.flush()
    expect(frames).toHaveLength(1)
    expect(frames[0].event).toBe('run.completed')
  })

  it('SSE id 跨 chunk 保留，并在 JSON eventId 缺失时作为去重序号', () => {
    const decoder = new SseFrameDecoder()
    decoder.push('id: 7\nevent: run.')
    const frames = decoder.push('started\ndata: {"runId":"r"}\n\n')
    expect(frames[0].id).toBe(7)
    expect(parseEnvelope(frames[0])).toEqual(expect.objectContaining({ eventId: 7, runId: 'r', event: 'run.started' }))
  })

  it('坏 JSON 帧返回 null，不抛异常；创建失败允许 runId=null', () => {
    expect(parseEnvelope({ event: 'x', data: '{not json' })).toBeNull()
    expect(parseEnvelope({ event: 'x', data: '' })).toBeNull()
    // 缺 runId / eventId 的普通帧不接受，避免 undefined 混进去重逻辑
    expect(parseEnvelope({ event: 'x', data: '{"eventId":1}' })).toBeNull()
    expect(parseEnvelope({ event: 'x', data: '{"runId":"r"}' })).toBeNull()
    expect(parseEnvelope({
      event: 'run.failed',
      id: 1,
      data: '{"event":"run.failed","eventId":1,"runId":null,"data":{"errorMessage":"拒绝创建"}}'
    })).toEqual(expect.objectContaining({ runId: '', event: 'run.failed', data: { errorMessage: '拒绝创建' } }))
  })

  it('parseEnvelope 以信封内 event 为准，缺失时回落到帧 event', () => {
    const withEvent = parseEnvelope({
      event: 'tool.started',
      data: '{"eventId":5,"runId":"r","event":"tool.completed"}'
    })
    expect(withEvent?.event).toBe('tool.completed')
    const withoutEvent = parseEnvelope({ event: 'tool.started', data: '{"eventId":5,"runId":"r"}' })
    expect(withoutEvent?.event).toBe('tool.started')
  })
})

describe('applyAgentEvent 去重与排序', () => {
  it('必测2: 同一 eventId 重复投递只应用一次', () => {
    const state = createRunState('run-1')
    const evt: AiAgentEventEnvelope = {
      eventId: 1,
      event: 'turn.started',
      runId: 'run-1',
      data: { turn: 1 }
    }
    expect(applyAgentEvent(state, evt)).toBe(true)
    expect(applyAgentEvent(state, evt)).toBe(false)
    expect(state.received).toBe(1)
  })

  it('必测2: 跨 run 的事件被丢弃', () => {
    const state = createRunState('run-1')
    const applied = applyAgentEvent(state, {
      eventId: 1,
      event: 'tool.started',
      runId: 'run-other',
      data: { toolCallId: 'x', toolName: 'sql.explain' }
    })
    expect(applied).toBe(false)
    expect(state.steps).toHaveLength(0)
  })

  it('必测2: 乱序事件先暂存，补齐缺口后按序应用', () => {
    const state = createRunState('run-1')
    const mk = (id: number, turn: number): AiAgentEventEnvelope => ({
      eventId: id,
      event: 'turn.started',
      runId: 'run-1',
      data: { turn }
    })
    // 3 先到：应暂存，不应用
    expect(applyAgentEvent(state, mk(3, 3))).toBe(false)
    expect(state.turn).toBe(0)
    expect(applyAgentEvent(state, mk(2, 2))).toBe(false)
    // 1 到达后，2、3 应被 drain，turn 最终等于 3
    expect(applyAgentEvent(state, mk(1, 1))).toBe(true)
    expect(state.turn).toBe(3)
    expect(state.pending.size).toBe(0)
  })

  it('坏 JSON 的 SSE id 可显式越过缺口并 drain 后续合法事件', () => {
    const state = createRunState('run-1')
    applyAgentEvent(state, { eventId: 1, event: 'run.started', runId: 'run-1', data: {} })
    expect(applyAgentEvent(state, {
      eventId: 3,
      event: 'message.completed',
      runId: 'run-1',
      data: { content: '缺口后仍可见' }
    })).toBe(false)

    expect(skipAgentEventId(state, 2)).toBe(true)
    expect(state.lastEventId).toBe(3)
    expect(state.assistantText).toBe('缺口后仍可见')
    expect(state.pending.size).toBe(0)
  })

  it('终态会按序应用已收到事件并越过无法恢复的 eventId 缺口', () => {
    const state = createRunState('run-1')
    applyAgentEvent(state, { eventId: 1, event: 'run.started', runId: 'run-1', data: {} })
    applyAgentEvent(state, {
      eventId: 3,
      event: 'message.completed',
      runId: 'run-1',
      data: { content: '终态前文本' }
    })
    expect(applyAgentEvent(state, {
      eventId: 4,
      event: 'run.completed',
      runId: 'run-1',
      data: { status: 'COMPLETED' }
    })).toBe(true)

    expect(state.assistantText).toBe('终态前文本')
    expect(state.status).toBe('completed')
    expect(state.lastEventId).toBe(4)
    expect(state.pending.size).toBe(0)
  })

  it('必测3: 工具卡顺序按首次出现，completed 晚到不改变位置', () => {
    const state = createRunState('run-1')
    seq = 0
    applyAgentEvent(state, envelope('tool.started', { toolCallId: 'a', toolName: 'metadata.tables' }))
    applyAgentEvent(state, envelope('tool.started', { toolCallId: 'b', toolName: 'sql.explain' }))
    // a 的完成事件在 b 之后到达，但 a 仍应排在第一位
    applyAgentEvent(
      state,
      envelope('tool.completed', { toolCallId: 'a', toolName: 'metadata.tables', durationMs: 12 })
    )
    expect(state.steps.map((s) => s.toolName)).toEqual(['metadata.tables', 'sql.explain'])
    expect(state.steps[0].status).toBe('success')
    expect(state.steps[1].status).toBe('running')
  })

  it('必测3: 同一 toolCallId 的 started/completed 合并成一张卡并保留参数摘要', () => {
    const state = createRunState('run-1')
    seq = 0
    applyAgentEvent(
      state,
      envelope('tool.started', {
        toolCallId: 'a',
        toolName: 'sql.execute_select',
        argumentsSummary: 'sql=select 1'
      })
    )
    // 完成事件不带 argumentsSummary，合并后不能把已显示的摘要抹掉
    applyAgentEvent(
      state,
      envelope('tool.completed', {
        toolCallId: 'a',
        toolName: 'sql.execute_select',
        durationMs: 30,
        resultSummary: '1 行',
        truncated: false
      })
    )
    expect(state.steps).toHaveLength(1)
    expect(state.steps[0].argsSummary).toBe('sql=select 1')
    expect(state.steps[0].resultSummary).toBe('1 行')
    expect(state.steps[0].durationMs).toBe(30)
  })
})

describe('终止状态', () => {
  it('必测4: run.completed 后状态、统计与助手文本正确', () => {
    const state = createRunState('run-1')
    seq = 0
    applyAgentEvent(state, envelope('run.created', { maxTurns: 10, toolCount: 4 }))
    applyAgentEvent(state, envelope('turn.started', { turn: 1 }))
    applyAgentEvent(state, envelope('model.completed', { promptTokens: 100, completionTokens: 20 }))
    applyAgentEvent(state, envelope('message.completed', { role: 'assistant', content: '共 3 张表。' }))
    applyAgentEvent(
      state,
      envelope('run.completed', {
        status: 'COMPLETED',
        turns: 1,
        toolCalls: 1,
        promptTokens: 100,
        completionTokens: 20,
        totalTokens: 120,
        durationMs: 1500
      })
    )
    expect(state.status).toBe('completed')
    expect(state.terminated).toBe(true)
    expect(state.assistantText).toBe('共 3 张表。')
    expect(state.stats.totalTokens).toBe(120)
    expect(state.stats.durationMs).toBe(1500)
    expect(state.maxTurns).toBe(10)
  })

  it('必测4: 终止后继续投递事件不再改变状态', () => {
    const state = createRunState('run-1')
    seq = 0
    applyAgentEvent(state, envelope('run.completed', { status: 'COMPLETED', turns: 1 }))
    const applied = applyAgentEvent(
      state,
      envelope('tool.started', { toolCallId: 'late', toolName: 'sql.explain' })
    )
    expect(applied).toBe(false)
    expect(state.steps).toHaveLength(0)
    expect(state.status).toBe('completed')
  })

  it('必测5: run.failed 保留已完成的工具步骤与错误信息', () => {
    const state = createRunState('run-1')
    seq = 0
    applyAgentEvent(
      state,
      envelope('tool.completed', { toolCallId: 'a', toolName: 'metadata.tables', resultSummary: '3 张表' })
    )
    applyAgentEvent(
      state,
      envelope('tool.failed', {
        toolCallId: 'b',
        toolName: 'sql.execute_select',
        errorCode: 'TOOL_EXECUTION_FAILED',
        errorMessage: '表不存在'
      })
    )
    applyAgentEvent(
      state,
      envelope('run.failed', { status: 'FAILED', errorCode: 'TOOL_EXECUTION_FAILED', errorMessage: '表不存在', turns: 2 })
    )
    expect(state.status).toBe('failed')
    expect(state.steps).toHaveLength(2)
    expect(state.steps[0].status).toBe('success')
    expect(state.steps[1].tone).toBe('danger')
    expect(state.errorCode).toBe('TOOL_EXECUTION_FAILED')
  })

  it('必测5: 终止时仍在执行中的工具卡不再转圈', () => {
    const state = createRunState('run-1')
    seq = 0
    applyAgentEvent(state, envelope('tool.started', { toolCallId: 'a', toolName: 'sql.explain' }))
    applyAgentEvent(state, envelope('run.failed', { status: 'FAILED', errorCode: 'RUN_TIMEOUT' }))
    expect(state.steps[0].status).toBe('failed')
    expect(state.steps[0].tone).toBe('danger')
  })

  it('必测6: cancelling → run.cancelled，partial 文本被保留', () => {
    const state = createRunState('run-1')
    seq = 0
    applyAgentEvent(state, envelope('run.started', { maxTurns: 8 }))
    markCancelling(state)
    expect(state.status).toBe('cancelling')
    // 取消过程中后端仍会把已生成的片段作为 partial 消息发回
    applyAgentEvent(state, envelope('message.completed', { content: '正在查询', partial: true }))
    applyAgentEvent(state, envelope('run.cancelled', { status: 'CANCELLED', errorCode: 'RUN_CANCELLED', turns: 1 }))
    expect(state.status).toBe('cancelled')
    expect(state.partial).toBe(true)
    expect(state.assistantText).toBe('正在查询')
  })

  it('必测7: cancel 后迟到事件不污染 UI', () => {
    const state = createRunState('run-1')
    seq = 0
    applyAgentEvent(state, envelope('run.cancelled', { status: 'CANCELLED', errorCode: 'RUN_CANCELLED' }))
    const before = state.steps.length
    applyAgentEvent(state, envelope('tool.completed', { toolCallId: 'late', toolName: 'sql.explain' }))
    applyAgentEvent(state, envelope('message.completed', { content: '迟到内容' }))
    applyAgentEvent(state, envelope('run.completed', { status: 'COMPLETED' }))
    expect(state.steps).toHaveLength(before)
    expect(state.assistantText).toBe('')
    expect(state.status).toBe('cancelled')
  })

  it('流断开且无终止事件时落到 failed，不当成完成', () => {
    const state = createRunState('run-1')
    seq = 0
    applyAgentEvent(state, envelope('run.started', { maxTurns: 8 }))
    failRunState(state, 'INTERNAL_ERROR', '连接已中断')
    expect(state.status).toBe('failed')
    expect(state.errorMessage).toBe('连接已中断')
    // 已终止后再调不覆盖既有结论
    failRunState(state, 'RUN_TIMEOUT', '另一个错误')
    expect(state.errorCode).toBe('INTERNAL_ERROR')
  })
})

describe('展示映射', () => {
  it('4 个只读工具都有中文名，未知工具回落原名', () => {
    expect(toolLabel('metadata.tables')).toBe('查询表列表')
    expect(toolLabel('metadata.table_detail')).toBe('查询表结构')
    expect(toolLabel('sql.execute_select')).toBe('执行查询')
    expect(toolLabel('sql.explain')).toBe('分析执行计划')
    expect(toolLabel('unknown.tool')).toBe('unknown.tool')
    expect(toolLabel(undefined)).toBe('调用工具')
  })

  it('14 个错误码都有中文文案，未知码不吞信息', () => {
    const codes = [
      'INVALID_REQUEST', 'PROVIDER_AUTH', 'PROVIDER_RATE_LIMIT', 'PROVIDER_TIMEOUT',
      'CONTEXT_LENGTH', 'TOOL_NOT_FOUND', 'TOOL_ARGUMENT_INVALID', 'TOOL_TIMEOUT',
      'TOOL_EXECUTION_FAILED', 'TOOL_LOOP_DETECTED', 'MAX_TURNS_EXCEEDED',
      'RUN_TIMEOUT', 'RUN_CANCELLED', 'INTERNAL_ERROR'
    ]
    for (const code of codes) {
      expect(errorCodeText(code)).not.toBe(code)
      expect(errorCodeText(code).length).toBeGreaterThan(0)
    }
    expect(errorCodeText('WEIRD_CODE')).toBe('WEIRD_CODE')
    expect(errorCodeText(undefined)).toBe('未知错误')
  })

  it('truncated 的成功卡走 warning 色调', () => {
    const step = agentEventToStep(
      { eventId: 1, event: 'tool.completed', runId: 'r', data: { toolCallId: 'a', toolName: 'sql.execute_select', truncated: true } },
      1
    )
    expect(step?.tone).toBe('warning')
    expect(step?.status).toBe('success')
  })

  it('context.compacted 生成 muted 信息卡；model/turn 事件不生成卡片', () => {
    const compacted = agentEventToStep(
      { eventId: 2, event: 'context.compacted', runId: 'r', data: { droppedMessages: 4, remainingMessages: 6 } },
      2
    )
    expect(compacted?.tone).toBe('muted')
    expect(compacted?.label).toContain('丢弃 4 条')
    expect(agentEventToStep({ eventId: 3, event: 'model.started', runId: 'r', data: {} }, 3)).toBeNull()
    expect(agentEventToStep({ eventId: 4, event: 'turn.started', runId: 'r', data: {} }, 4)).toBeNull()
  })

  it('toolCallId 缺失或属于复用 id 时退化为独立键', () => {
    expect(toolCallStepKey('abc', 1, 'tool')).toBe('tool-abc')
    expect(toolCallStepKey('', 1, 'tool')).toBe('tool-tool-1')
    expect(toolCallStepKey(undefined, 2, 'tool')).toBe('tool-tool-2')
    // 复用 id 若按 id 合并，多次调用会挤在同一张卡上
    expect(toolCallStepKey('cli-tool-call', 3, 'tool')).toBe('tool-tool-3')
  })

  it('upsertAgentStep 合并时保留旧字段并维持原顺序', () => {
    const steps: AiAgentStepItem[] = []
    upsertAgentStep(steps, { key: 'a', label: '执行查询', status: 'running', tone: 'active', argsSummary: 'sql=...', seq: 1 })
    upsertAgentStep(steps, { key: 'b', label: '分析执行计划', status: 'running', tone: 'active', seq: 2 })
    upsertAgentStep(steps, { key: 'a', label: '执行查询', status: 'success', tone: 'success', resultSummary: '5 行', seq: 9 })
    expect(steps.map((s) => s.key)).toEqual(['a', 'b'])
    expect(steps[0].argsSummary).toBe('sql=...')
    expect(steps[0].seq).toBe(1)
  })

  it('formatDuration 在 ms/s 之间切换', () => {
    expect(formatDuration(0)).toBe('0ms')
    expect(formatDuration(999)).toBe('999ms')
    expect(formatDuration(1500)).toBe('1.5s')
    expect(formatDuration(undefined)).toBe('')
  })
})
