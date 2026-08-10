import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { defineComponent, h, nextTick } from 'vue'
import { useAiAgentRun } from '../../composables/useAiAgentRun'
import { useAiSession, type ChatMessage } from '../../composables/useAiSession'
import AiAgentStepCard from '../../components/workbench/AiAgentStepCard.vue'
import AiRunStatusBar from '../../components/workbench/AiRunStatusBar.vue'
import type { AiAgentEventEnvelope, AiAgentStepItem } from '../../lib/ai/aiAgentTypes'

const apiMocks = vi.hoisted(() => ({
  agentRunStream: vi.fn(),
  cancelAgentRun: vi.fn()
}))

vi.mock('../../api/ai', () => ({
  agentRunStream: apiMocks.agentRunStream,
  cancelAgentRun: apiMocks.cancelAgentRun
}))

/**
 * el-tooltip 用 `true` 打桩会把默认插槽一起吞掉，SQL 操作按钮就全不见了。
 * 这里必须用保留插槽的桩组件。
 */
const TooltipStub = defineComponent({
  name: 'ElTooltip',
  setup: (_, { slots }) => () => h('span', slots.default?.())
})
const IconStub = defineComponent({
  name: 'ElIcon',
  setup: (_, { slots }) => () => h('i', { class: 'el-icon-stub' }, slots.default?.())
})
const InputStub = defineComponent({
  name: 'ElInput',
  props: ['modelValue'],
  setup: () => () => h('textarea', { class: 'el-input-stub' })
})

function chatStubs() {
  return { stubs: { ElTooltip: TooltipStub, ElIcon: IconStub, ElInput: InputStub } }
}

/** 捕获 agentRunStream 的回调，让测试自己驱动事件流。 */
interface Harness {
  emit: (event: string, data?: Record<string, unknown>, overrides?: Partial<AiAgentEventEnvelope>) => void
  fail: (message: string) => void
  close: () => void
  abort: () => void
  aborted: () => boolean
}

function harness(runId = 'run-1'): Harness {
  const calls = apiMocks.agentRunStream.mock.calls
  const cb = calls[calls.length - 1][1]
  const ctrl = apiMocks.agentRunStream.mock.results[apiMocks.agentRunStream.mock.results.length - 1]
    .value as AbortController
  let seq = 0
  return {
    emit(event, data = {}, overrides = {}) {
      seq += 1
      cb.onEvent({ eventId: seq, event, runId, data, ...overrides })
    },
    fail: (message: string) => cb.onError(message),
    close: () => cb.onClose?.(),
    abort: () => ctrl.abort(),
    aborted: () => ctrl.signal.aborted
  }
}

beforeEach(() => {
  localStorage.clear()
  apiMocks.agentRunStream.mockReset()
  apiMocks.cancelAgentRun.mockReset()
  apiMocks.agentRunStream.mockImplementation(() => new AbortController())
  apiMocks.cancelAgentRun.mockResolvedValue({ runId: 'run-1', accepted: true, status: 'CANCELLING' })
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('useAiAgentRun', () => {
  it('必测4: 完整一轮后 status/steps/文本/统计都正确', async () => {
    const run = useAiAgentRun()
    run.startRun({ prompt: '有哪些表' })
    const h = harness()
    expect(run.status.value).toBe('creating')

    h.emit('run.created', { maxTurns: 10, toolCount: 4 })
    expect(run.status.value).toBe('running')
    expect(run.isRunning.value).toBe(true)

    h.emit('turn.started', { turn: 1 })
    h.emit('tool.started', { toolCallId: 't1', toolName: 'metadata.tables', argumentsSummary: 'db=demo' })
    expect(run.steps.value[0].status).toBe('running')
    h.emit('tool.completed', { toolCallId: 't1', toolName: 'metadata.tables', durationMs: 20, resultSummary: '3 张表' })
    expect(run.steps.value).toHaveLength(1)
    expect(run.steps.value[0].status).toBe('success')

    h.emit('message.completed', { role: 'assistant', content: '共 3 张表' })
    h.emit('run.completed', { status: 'COMPLETED', turns: 1, toolCalls: 1, totalTokens: 130, durationMs: 900 })

    expect(run.status.value).toBe('completed')
    expect(run.isRunning.value).toBe(false)
    expect(run.assistantText.value).toBe('共 3 张表')
    expect(run.stats.value.totalTokens).toBe(130)
    expect(run.error.value).toBe('')
  })

  it('artifact.completed 保留结构化 query_result 快照到终态', () => {
    const run = useAiAgentRun()
    run.startRun({ prompt: '统计订单' })
    const h = harness()
    h.emit('run.created', { maxTurns: 8 })
    h.emit('artifact.completed', {
      toolCallId: 'query-1',
      toolName: 'sql.execute_select',
      artifactType: 'query_result',
      artifact: {
        type: 'query_result',
        columns: ['total'],
        rows: [{ total: 3 }],
        rowCount: 1,
        executionTimeMs: 12,
        truncated: false
      }
    })
    h.emit('run.completed', { status: 'COMPLETED', turns: 1, toolCalls: 1 })

    expect(run.status.value).toBe('completed')
    expect(run.artifacts.value).toHaveLength(1)
    expect(run.artifacts.value[0]).toEqual(expect.objectContaining({
      artifactType: 'query_result',
      artifact: expect.objectContaining({ rows: [{ total: 3 }], rowCount: 1, executionTimeMs: 12 })
    }))
  })

  it('必测5: run.failed 后保留步骤并暴露错误文案', () => {
    const run = useAiAgentRun()
    run.startRun({ prompt: 'x' })
    const h = harness()
    h.emit('run.created', { maxTurns: 8 })
    h.emit('tool.completed', { toolCallId: 't1', toolName: 'metadata.tables', resultSummary: '3 张表' })
    h.emit('run.failed', { status: 'FAILED', errorCode: 'PROVIDER_TIMEOUT' })
    expect(run.status.value).toBe('failed')
    expect(run.steps.value).toHaveLength(1)
    expect(run.error.value).toBe('AI 服务响应超时')
  })

  it('必测6: stop 调用后端 cancel，先 cancelling 再由终止事件落到 cancelled', async () => {
    const run = useAiAgentRun()
    run.startRun({ prompt: 'x' })
    const h = harness()
    h.emit('run.created', { maxTurns: 8 })

    const p = run.cancelRun()
    // 后端 cancel 必须被真正调用——只 abort 本地连接后端会继续跑
    expect(apiMocks.cancelAgentRun).toHaveBeenCalledWith('run-1')
    expect(run.status.value).toBe('cancelling')
    await p

    h.emit('run.cancelled', { status: 'CANCELLED', errorCode: 'RUN_CANCELLED', turns: 1 })
    expect(run.status.value).toBe('cancelled')
    // 取消不是失败，不该在 UI 上显示为错误
    expect(run.error.value).toBe('')
  })

  it('creating 阶段立即停止会保持 transport，读取 run.created 后补发后端取消且不恢复 running', async () => {
    const run = useAiAgentRun()
    run.startRun({ prompt: 'x' })
    const h = harness()

    await run.cancelRun()
    expect(h.aborted()).toBe(false)
    expect(run.cancelRequested.value).toBe(true)
    expect(run.status.value).toBe('cancelling')
    expect(apiMocks.cancelAgentRun).not.toHaveBeenCalled()

    h.emit('run.created', { maxTurns: 8 })
    expect(apiMocks.cancelAgentRun).toHaveBeenCalledWith('run-1')
    expect(run.runId.value).toBe('run-1')
    expect(run.status.value).toBe('cancelling')
  })

  it('creating 阶段停止后流在 runId 前结束也会进入可靠终态', async () => {
    const run = useAiAgentRun()
    run.startRun({ prompt: 'x' })
    const h = harness()

    await run.cancelRun()
    h.close()

    expect(run.status.value).toBe('cancelled')
    expect(run.isRunning.value).toBe(false)
    expect(run.error.value).toBe('')
    expect(apiMocks.cancelAgentRun).not.toHaveBeenCalled()
  })

  it('NOT_RUNNING 不伪造 cancelled，继续接收 SSE 的真实终态', async () => {
    apiMocks.cancelAgentRun.mockResolvedValue({ runId: 'run-1', accepted: false, status: 'NOT_RUNNING' })
    const run = useAiAgentRun()
    run.startRun({ prompt: 'x' })
    const h = harness()
    h.emit('run.created', { maxTurns: 8 })
    await run.cancelRun()
    expect(run.status.value).toBe('running')
    expect(h.aborted()).toBe(false)

    h.emit('run.completed', { status: 'COMPLETED' })
    expect(run.status.value).toBe('completed')
  })

  it('DELETE 失败显示取消错误但不断流，后续真实 completed 可正常收尾', async () => {
    apiMocks.cancelAgentRun.mockRejectedValue(new Error('network down'))
    const run = useAiAgentRun()
    run.startRun({ prompt: 'x' })
    const h = harness()
    h.emit('run.created', { maxTurns: 8 })
    await run.cancelRun()
    expect(run.status.value).toBe('running')
    expect(run.error.value).toBe('network down')
    expect(run.steps.value).toEqual([
      expect.objectContaining({ label: '取消失败，运行仍在继续', status: 'failed', errorMessage: 'network down' })
    ])
    expect(h.aborted()).toBe(false)

    h.emit('message.completed', { content: '真实结果' })
    h.emit('run.completed', { status: 'COMPLETED' })
    expect(run.status.value).toBe('completed')
    expect(run.assistantText.value).toBe('真实结果')
    expect(run.error.value).toBe('')
  })

  it('迟到的 DELETE 失败不能覆盖已经收到的真实终态', async () => {
    let rejectCancel!: (reason: Error) => void
    apiMocks.cancelAgentRun.mockImplementation(() => new Promise((_, reject) => { rejectCancel = reject }))
    const run = useAiAgentRun()
    run.startRun({ prompt: 'x' })
    const h = harness()
    h.emit('run.created', { maxTurns: 8 })
    const pendingCancel = run.cancelRun()
    h.emit('run.completed', { status: 'COMPLETED' })
    rejectCancel(new Error('late network error'))
    await pendingCancel

    expect(run.status.value).toBe('completed')
    expect(run.error.value).toBe('')
    expect(h.aborted()).toBe(false)
  })

  it('必测7: 取消后迟到事件不改变状态与步骤', async () => {
    const run = useAiAgentRun()
    run.startRun({ prompt: 'x' })
    const h = harness()
    h.emit('run.created', { maxTurns: 8 })
    await run.cancelRun()
    h.emit('run.cancelled', { status: 'CANCELLED', errorCode: 'RUN_CANCELLED' })
    h.emit('tool.completed', { toolCallId: 'late', toolName: 'sql.explain', resultSummary: '迟到' })
    h.emit('message.completed', { content: '迟到文本' })
    expect(run.status.value).toBe('cancelled')
    expect(run.steps.value).toHaveLength(0)
    expect(run.assistantText.value).toBe('')
  })

  it('旧 run 的 onError/onClose/首帧前事件都不能污染新 run 或清掉新 controller', () => {
    const run = useAiAgentRun()
    run.startRun({ prompt: 'a' })
    const first = harness('run-1')

    run.startRun({ prompt: 'b' })
    const second = harness('run-2')
    first.fail('迟到错误')
    first.close()
    first.emit('run.created', { maxTurns: 99 })
    expect(run.status.value).toBe('creating')
    expect(run.runId.value).toBe('')
    expect(run.error.value).toBe('')

    second.emit('run.created', { maxTurns: 8 })
    second.emit('tool.started', { toolCallId: 'new', toolName: 'sql.explain' })
    run.resetRun()
    expect(second.aborted()).toBe(true)
    expect(run.status.value).toBe('idle')
  })

  it('必测7: 上一轮 run 的迟到事件不会污染新 run', () => {
    const run = useAiAgentRun()
    run.startRun({ prompt: 'a' })
    const first = harness('run-1')
    first.emit('run.created', { maxTurns: 8 })

    run.startRun({ prompt: 'b' })
    const second = harness('run-2')
    second.emit('run.created', { maxTurns: 8 })
    second.emit('tool.started', { toolCallId: 'new', toolName: 'sql.explain' })

    first.emit('tool.completed', { toolCallId: 'old', toolName: 'metadata.tables' })
    expect(run.steps.value).toHaveLength(1)
    expect(run.steps.value[0].toolName).toBe('sql.explain')
  })

  it('流断开且无终止事件时落 failed，不当成完成', () => {
    const run = useAiAgentRun()
    run.startRun({ prompt: 'x' })
    const h = harness()
    h.emit('run.created', { maxTurns: 8 })
    h.close()
    expect(run.status.value).toBe('failed')
    expect(run.error.value).toContain('连接已中断')
  })

  it('HTTP 层错误进入 failed 并透出后端消息', () => {
    const run = useAiAgentRun()
    run.startRun({ prompt: 'x' })
    const h = harness()
    h.fail('HTTP 503')
    expect(run.status.value).toBe('failed')
    expect(run.error.value).toBe('HTTP 503')
  })

  it('创建被拒绝时接受 runId 为空的 run.failed，并保留后端原始错误', () => {
    const run = useAiAgentRun()
    run.startRun({ prompt: 'x' })
    const h = harness()
    h.emit('run.failed', { errorCode: 'INVALID_REQUEST', errorMessage: '缺少数据源上下文' }, { runId: '' })
    h.close()

    expect(run.runId.value).toBe('')
    expect(run.status.value).toBe('failed')
    expect(run.error.value).toBe('缺少数据源上下文')
  })

  it('onFinish 只在终止时回调一次', () => {
    const onFinish = vi.fn()
    const run = useAiAgentRun({ onFinish })
    run.startRun({ prompt: 'x' })
    const h = harness()
    h.emit('run.created', { maxTurns: 8 })
    expect(onFinish).not.toHaveBeenCalled()
    h.emit('run.completed', { status: 'COMPLETED', turns: 1 })
    h.close()
    expect(onFinish).toHaveBeenCalledTimes(1)
  })

  it('resetRun 清空状态并断开旧连接', () => {
    const run = useAiAgentRun()
    run.startRun({ prompt: 'x' })
    const h = harness()
    h.emit('run.created', { maxTurns: 8 })
    h.emit('tool.started', { toolCallId: 't', toolName: 'sql.explain' })
    run.resetRun()
    expect(h.aborted()).toBe(true)
    expect(run.status.value).toBe('idle')
    expect(run.steps.value).toHaveLength(0)
    expect(run.events.value).toHaveLength(0)
  })

  it('events 只保留信封，不保留原始工具结果', () => {
    const run = useAiAgentRun()
    run.startRun({ prompt: 'x' })
    const h = harness()
    h.emit('tool.completed', { toolCallId: 't', toolName: 'sql.execute_select', resultSummary: '2 行' })
    expect(run.events.value).toHaveLength(1)
    expect(Object.keys(run.events.value[0])).toEqual(
      expect.arrayContaining(['eventId', 'event', 'runId', 'data'])
    )
  })
})

describe('会话持久化', () => {
  const KEY = 'ai.sessions.agent.spec'

  function step(over: Partial<AiAgentStepItem> = {}): AiAgentStepItem {
    return {
      key: 'tool-1',
      label: '执行查询',
      status: 'success',
      tone: 'success',
      toolName: 'sql.execute_select',
      argsSummary: 'sql=select 1',
      resultSummary: '1 行',
      seq: 1,
      ...over
    }
  }

  it('必测8: 切换会话不串消息，步骤各归其主', () => {
    const s = useAiSession(KEY)
    const a = s.newSession()
    s.messages.value = [
      { role: 'user', text: '会话A提问', ts: 1 },
      { role: 'ai', text: 'A答', ts: 2, runId: 'run-a', status: 'completed', steps: [step({ key: 'a-1' })] }
    ]
    s.syncCurrentSession()

    const b = s.newSession()
    expect(s.messages.value).toHaveLength(0)
    s.messages.value = [
      { role: 'user', text: '会话B提问', ts: 3 },
      { role: 'ai', text: 'B答', ts: 4, runId: 'run-b', status: 'failed', steps: [step({ key: 'b-1' })] }
    ]
    s.syncCurrentSession()

    s.loadSession(a.id)
    expect(s.messages.value.map(m => m.text)).toEqual(['会话A提问', 'A答'])
    expect(s.messages.value[1].steps?.[0].key).toBe('a-1')
    expect(s.messages.value[1].runId).toBe('run-a')

    s.loadSession(b.id)
    expect(s.messages.value[1].steps?.[0].key).toBe('b-1')
    expect(s.messages.value[1].runId).toBe('run-b')
  })

  it('必测9: 老 localStorage 数据（无 id/runId/status/steps）不抛异常且补齐默认值', () => {
    // 模拟阶段 D 之前写入的历史数据
    localStorage.setItem(
      KEY,
      JSON.stringify([
        {
          id: 'sess-old',
          title: '旧会话',
          createdAt: 1,
          updatedAt: 2,
          messages: [
            { role: 'user', text: '旧提问', ts: 10 },
            { role: 'ai', text: '旧回答', ts: 11, pending: true }
          ]
        }
      ])
    )
    const s = useAiSession(KEY)
    expect(s.sessions.value).toHaveLength(1)
    s.loadSession('sess-old')
    const [first, second] = s.messages.value
    expect(first.id).toBeTruthy()
    expect(first.runId).toBeUndefined()
    expect(first.steps).toBeUndefined()
    // pending 必须被清掉，否则重新打开会话会看到永久闪烁的光标
    expect(second.pending).toBe(false)
  })

  it('必测9: 脏数据（null 会话 / messages 非数组 / 坏 JSON）不导致整体丢历史', () => {
    localStorage.setItem(
      KEY,
      JSON.stringify([null, { id: 'x', title: '', createdAt: 1, updatedAt: 1, messages: 'oops' }])
    )
    const recovered = useAiSession(KEY)
    expect(recovered.sessions.value).toHaveLength(1)
    expect(recovered.sessions.value[0].messages).toEqual([])

    localStorage.setItem(KEY, '{not json')
    expect(useAiSession(KEY).sessions.value).toEqual([])
  })

  it('必测10: 大结果不进 localStorage —— 摘要被截断、步骤数被限、running 状态被收敛', () => {
    const s = useAiSession(KEY)
    s.newSession()
    const huge = 'x'.repeat(20000)
    s.messages.value = [
      {
        role: 'ai',
        text: '答',
        ts: 1,
        runId: 'run-big',
        status: 'running',
        steps: Array.from({ length: 60 }, (_, i) =>
          step({ key: `k-${i}`, seq: i, status: 'running', tone: 'active', resultSummary: huge, argsSummary: huge })
        )
      }
    ]
    s.syncCurrentSession()

    const raw = localStorage.getItem(KEY) ?? ''
    expect(raw).not.toContain(huge)
    const stored = JSON.parse(raw)[0].messages[0]
    expect(stored.steps.length).toBeLessThanOrEqual(30)
    expect(stored.steps[0].resultSummary.length).toBeLessThanOrEqual(401)
    expect(stored.steps[0].status).toBe('info')
    // 未终结的 run 状态落盘要收敛，否则重开会话会看到假的"推理中"
    expect(stored.status).toBe('failed')
    expect(raw.length).toBeLessThan(200000)
  })

  it('必测10: 消息落盘时补齐 id 且不落 pending', () => {
    const s = useAiSession(KEY)
    s.newSession()
    s.messages.value = [{ role: 'ai', text: '答', ts: 1, pending: true }]
    s.syncCurrentSession()
    const stored = JSON.parse(localStorage.getItem(KEY) ?? '[]')[0].messages[0]
    expect(stored.id).toBeTruthy()
    expect(stored.pending).toBe(false)
  })
})

describe('AiAgentStepCard', () => {
  it('默认折叠，点击后展开参数与结果摘要', async () => {
    const wrapper = mount(AiAgentStepCard, {
      props: {
        step: {
          key: 'k1',
          label: '执行查询',
          status: 'success',
          tone: 'success',
          toolName: 'sql.execute_select',
          argsSummary: 'sql=select 1',
          resultSummary: '1 行',
          durationMs: 1200,
          seq: 1
        }
      }
    })
    expect(wrapper.text()).toContain('执行查询')
    expect(wrapper.text()).toContain('sql.execute_select')
    expect(wrapper.text()).toContain('1.2s')
    expect(wrapper.text()).not.toContain('select 1')
    await wrapper.find('.ai-step-head').trigger('click')
    expect(wrapper.text()).toContain('select 1')
    expect(wrapper.text()).toContain('1 行')
  })

  it('失败卡显示错误文案并带 danger 色调类', async () => {
    const wrapper = mount(AiAgentStepCard, {
      props: {
        step: {
          key: 'k2',
          label: '执行查询',
          status: 'failed',
          tone: 'danger',
          toolName: 'sql.execute_select',
          errorCode: 'TOOL_TIMEOUT',
          seq: 1
        }
      }
    })
    expect(wrapper.classes()).toContain('tone-danger')
    await wrapper.find('.ai-step-head').trigger('click')
    expect(wrapper.text()).toContain('工具执行超时')
  })

  it('截断结果显示"已截断"标记并走 warning 色调', () => {
    const wrapper = mount(AiAgentStepCard, {
      props: {
        step: { key: 'k3', label: '执行查询', status: 'success', tone: 'warning', truncated: true, seq: 1 }
      }
    })
    expect(wrapper.classes()).toContain('tone-warning')
    expect(wrapper.text()).toContain('已截断')
  })

  it('无可展开内容时不渲染展开箭头且按钮禁用', () => {
    const wrapper = mount(AiAgentStepCard, {
      props: { step: { key: 'k4', label: '上下文已压缩', status: 'info', tone: 'muted', seq: 1 } }
    })
    expect(wrapper.find('.ai-step-chevron').exists()).toBe(false)
    expect(wrapper.find('.ai-step-head').attributes('disabled')).toBeDefined()
  })
})

describe('AiRunStatusBar', () => {
  it('运行中显示轮次与停止按钮，点击后发出 cancel', async () => {
    const wrapper = mount(AiRunStatusBar, {
      props: { status: 'running', turn: 2, maxTurns: 10, stats: { promptTokens: 100, completionTokens: 30 } }
    })
    expect(wrapper.text()).toContain('推理中')
    expect(wrapper.text()).toContain('第 2/10 轮')
    expect(wrapper.text()).toContain('↑100 ↓30')
    await wrapper.find('.ai-run-stop').trigger('click')
    expect(wrapper.emitted('cancel')).toHaveLength(1)
  })

  it('cancelling 时按钮禁用并显示"正在停止…"', () => {
    const wrapper = mount(AiRunStatusBar, { props: { status: 'cancelling' } })
    const btn = wrapper.find('.ai-run-stop')
    expect(btn.attributes('disabled')).toBeDefined()
    expect(btn.text()).toContain('正在停止')
  })

  it('终态不显示停止按钮，失败态透出错误文案与总耗时', () => {
    const done = mount(AiRunStatusBar, { props: { status: 'completed', stats: { durationMs: 2500, toolCalls: 3 } } })
    expect(done.find('.ai-run-stop').exists()).toBe(false)
    expect(done.text()).toContain('已完成')
    expect(done.text()).toContain('3 次工具调用')
    expect(done.text()).toContain('2.5s')

    const failed = mount(AiRunStatusBar, { props: { status: 'failed', errorText: 'AI 服务限流，请稍后重试' } })
    expect(failed.text()).toContain('AI 服务限流，请稍后重试')
    expect(failed.classes()).toContain('is-failed')
  })
})

describe('AiChatMain 步骤渲染', () => {
  it('必测11: 步骤卡与多 SQL 块共存时按钮绑定仍正确', async () => {
    const AiChatMain = (await import('../../components/workbench/AiChatMain.vue')).default
    const messages: ChatMessage[] = [
      {
        role: 'ai',
        text: '结果如下',
        ts: 1,
        runId: 'run-1',
        status: 'completed',
        steps: [
          { key: 's1', label: '查询表列表', status: 'success', tone: 'success', toolName: 'metadata.tables', seq: 1 },
          { key: 's2', label: '执行查询', status: 'failed', tone: 'danger', toolName: 'sql.execute_select', seq: 2 }
        ],
        sql: 'select 1'
      },
      { role: 'ai', text: '第二条', ts: 2, sql: 'select 2' }
    ]
    const wrapper = mount(AiChatMain, {
      props: {
        messages,
        contextSummary: { primary: 'demo', secondary: '' },
        prompt: '',
        generating: false,
        currentSessionId: 'sess-1'
      },
      global: chatStubs()
    })
    await nextTick()
    const cards = wrapper.findAllComponents(AiAgentStepCard)
    expect(cards).toHaveLength(2)
    // 顺序即执行顺序，不能被 completed 事件晚到打乱
    expect(cards[0].props('step').key).toBe('s1')
    expect(cards[1].props('step').key).toBe('s2')

    // 每条消息各自的 SQL 按钮必须绑到自己的 SQL 上
    const bodies = wrapper.findAll('.ai-msg-body')
    const insertBtns = bodies[0].findAll('.sql-link-btn')
    await insertBtns[1].trigger('click')
    expect(wrapper.emitted('insert-sql')?.[0]).toEqual(['select 1'])
    const second = bodies[1].findAll('.sql-link-btn')
    await second[1].trigger('click')
    expect(wrapper.emitted('insert-sql')?.[1]).toEqual(['select 2'])
  })

  it('没有 steps 的消息不渲染步骤区（老会话回归）', async () => {
    const AiChatMain = (await import('../../components/workbench/AiChatMain.vue')).default
    const wrapper = mount(AiChatMain, {
      props: {
        messages: [{ role: 'ai', text: '普通回答', ts: 1 }] as ChatMessage[],
        contextSummary: { primary: 'demo', secondary: '' },
        prompt: '',
        generating: false,
        currentSessionId: 'sess-1'
      },
      global: chatStubs()
    })
    expect(wrapper.find('.ai-msg-steps').exists()).toBe(false)
    expect(wrapper.text()).toContain('普通回答')
  })
})
