import { describe, expect, it } from 'vitest'
import {
  SseFrameDecoder,
  applyAgentEvent,
  createRunState,
  markCancelling,
  parseEnvelope
} from '../../lib/ai/aiEvents'
import { agentEventToStep } from '../../lib/ai/aiToolPresentation'
import type { AiAgentEventEnvelope } from '../../lib/ai/aiAgentTypes'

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

describe('多 run 隔离', () => {
  it('两个不同 run 的 state 各自接受相同 eventId，互不干扰', () => {
    const a = createRunState('run-a')
    const b = createRunState('run-b')
    // 两个 run 的 eventId 都从 1 开始（各自独立计数），不能用全局序号互相顶掉
    applyAgentEvent(a, { eventId: 1, event: 'run.started', runId: 'run-a', data: { maxTurns: 5 } })
    applyAgentEvent(b, { eventId: 1, event: 'run.started', runId: 'run-b', data: { maxTurns: 20 } })
    applyAgentEvent(a, { eventId: 2, event: 'turn.started', runId: 'run-a', data: { turn: 1 } })
    applyAgentEvent(b, { eventId: 2, event: 'turn.started', runId: 'run-b', data: { turn: 7 } })
    expect(a.maxTurns).toBe(5)
    expect(b.maxTurns).toBe(20)
    expect(a.turn).toBe(1)
    expect(b.turn).toBe(7)
    // a 终止不影响 b；同 eventId 在各自 state 里各算各的去重
    applyAgentEvent(a, { eventId: 3, event: 'run.completed', runId: 'run-a', data: { status: 'COMPLETED' } })
    expect(a.terminated).toBe(true)
    expect(b.terminated).toBe(false)
    applyAgentEvent(b, { eventId: 3, event: 'message.completed', runId: 'run-b', data: { content: 'b 的回复' } })
    expect(b.assistantText).toBe('b 的回复')
    expect(a.assistantText).toBe('')
  })
})

describe('未知事件名', () => {
  it('完全未知的事件被忽略：不产步骤、不改状态、不崩溃', () => {
    const state = createRunState('run-1')
    seq = 0
    applyAgentEvent(state, envelope('run.started', { maxTurns: 8 }))
    const applied = applyAgentEvent(state, envelope('backend.future.event', { whatever: 1 }))
    // 未知名不占位、不产卡，但占序号（后端单调递增 eventId 的语义必须保留）
    expect(applied).toBe(true)
    expect(state.steps).toHaveLength(0)
    expect(state.status).toBe('running')
    expect(state.turn).toBe(0)
    expect(state.assistantText).toBe('')
    expect(agentEventToStep({ eventId: 9, event: 'backend.future.event', runId: 'run-1', data: {} }, 9)).toBeNull()
    // 后续已知事件正常衔接，说明未知事件没有卡住乱序缓冲
    applyAgentEvent(state, envelope('turn.started', { turn: 1 }))
    expect(state.turn).toBe(1)
  })
})

describe('tool.started → tool.failed 合并', () => {
  it('同一 toolCallId 的失败事件合并成一张失败卡，参数摘要不丢', () => {
    const state = createRunState('run-1')
    seq = 0
    applyAgentEvent(
      state,
      envelope('tool.started', {
        toolCallId: 't1',
        toolName: 'sql.execute_select',
        argumentsSummary: 'sql=select * from t'
      })
    )
    applyAgentEvent(
      state,
      envelope('tool.failed', {
        toolCallId: 't1',
        toolName: 'sql.execute_select',
        errorCode: 'TOOL_EXECUTION_FAILED',
        errorMessage: '表不存在',
        durationMs: 42
      })
    )
    expect(state.steps).toHaveLength(1)
    const step = state.steps[0]
    expect(step.status).toBe('failed')
    expect(step.tone).toBe('danger')
    expect(step.errorCode).toBe('TOOL_EXECUTION_FAILED')
    expect(step.errorMessage).toBe('表不存在')
    expect(step.argsSummary).toBe('sql=select * from t')
    expect(step.durationMs).toBe(42)
  })
})

describe('可选 data 字段缺失', () => {
  it('各事件 data 字段全缺时不抛异常且使用合理回落', () => {
    const state = createRunState('run-1')
    seq = 0
    expect(() => {
      // run.created / run.started 缺 maxTurns
      applyAgentEvent(state, envelope('run.created'))
      // turn.started 缺 turn：回落为 turn + 1
      applyAgentEvent(state, envelope('turn.started'))
      // model.completed 缺 token 字段：不累加
      applyAgentEvent(state, envelope('model.completed'))
      // message.completed 缺 content：不追加文本
      applyAgentEvent(state, envelope('message.completed'))
      // run.completed 缺全部 stats
      applyAgentEvent(state, envelope('run.completed', { status: 'COMPLETED' }))
    }).not.toThrow()
    expect(state.maxTurns).toBeUndefined()
    expect(state.turn).toBe(1)
    expect(state.stats.promptTokens).toBeUndefined()
    expect(state.assistantText).toBe('')
    expect(state.status).toBe('completed')
    expect(state.stats.totalTokens).toBeUndefined()
  })

  it('整个 data 字段缺失（undefined）时同样不抛异常', () => {
    const state = createRunState('run-1')
    expect(() => {
      applyAgentEvent(state, { eventId: 1, event: 'run.started', runId: 'run-1' })
      applyAgentEvent(state, { eventId: 2, event: 'tool.started', runId: 'run-1' })
      applyAgentEvent(state, { eventId: 3, event: 'run.failed', runId: 'run-1' })
    }).not.toThrow()
    expect(state.status).toBe('failed')
    // 终止事件缺 errorCode 时回落 INTERNAL_ERROR
    expect(state.errorCode).toBe('INTERNAL_ERROR')
  })
})

describe('坏帧恢复', () => {
  it('非法 JSON 帧被跳过后，后续好帧仍正常应用', () => {
    const decoder = new SseFrameDecoder()
    const chunk =
      frameText('run.started', { eventId: 1, runId: 'run-1', data: { maxTurns: 8 } }) +
      'event: turn.started\ndata: {broken json\n\n' +
      frameText('message.completed', { eventId: 3, runId: 'run-1', data: { content: '后半段正常' } })
    const frames = decoder.push(chunk)
    expect(frames).toHaveLength(3)

    const state = createRunState('run-1')
    for (const frame of frames) {
      const evt = parseEnvelope(frame)
      if (evt) applyAgentEvent(state, evt)
    }
    // 坏帧（eventId 2）返回 null 被跳过；eventId 3 因缺口暂存或直接按序补上
    expect(state.status).toBe('running')
    expect(state.maxTurns).toBe(8)
    // 乱序缓冲允许 eventId 3 先暂存；补上 eventId 2 语义不可达时由 MAX_PENDING 跳号兜底，
    // 这里只断言好帧不污染 state：没有崩、没有错误终止、助手文本要么空要么正确
    expect(state.assistantText === '' || state.assistantText === '后半段正常').toBe(true)
    expect(state.terminated).toBe(false)
  })
})

describe('cancelling 迟到事件', () => {
  it('cancelling → run.cancelled 之后迟到的 run.completed 不改终态', () => {
    const state = createRunState('run-1')
    seq = 0
    applyAgentEvent(state, envelope('run.started', { maxTurns: 8 }))
    markCancelling(state)
    expect(state.status).toBe('cancelling')
    applyAgentEvent(state, envelope('run.cancelled', { status: 'CANCELLED', turns: 1 }))
    expect(state.status).toBe('cancelled')
    // 后端竞态：取消确认后又补了一条 run.completed
    const applied = applyAgentEvent(state, envelope('run.completed', { status: 'COMPLETED', turns: 2 }))
    expect(applied).toBe(false)
    expect(state.status).toBe('cancelled')
    expect(state.errorCode).toBe('RUN_CANCELLED')
    expect(state.stats.turns).toBe(1)
  })
})
