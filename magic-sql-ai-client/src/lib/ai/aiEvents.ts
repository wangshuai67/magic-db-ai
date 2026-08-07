/**
 * SSE 帧解析 + run 状态归约。
 *
 * 两部分都是纯类 / 纯函数：跨 chunk 解析、eventId 去重、卡片顺序、终止后不再污染
 * 状态这几条都能在 Vitest 里直接断言，不需要挂载组件、不需要真实网络。
 */
import {
  type AiAgentArtifactSnapshot,
  type AiAgentEventEnvelope,
  type AiAgentRunStats,
  type AiAgentRunStatus,
  type AiAgentStepItem,
  type MessageCompletedData,
  type ModelCompletedData,
  type RunCreatedData,
  type RunFinishedData,
  type TurnStartedData
} from './aiAgentTypes'
import { agentEventToArtifactSnapshot, agentEventToStep, upsertAgentStep } from './aiToolPresentation'

export interface SseFrame {
  event: string
  data: string
  /** 后端同时把 eventId 写入 SSE id；JSON 损坏时仍可据此越过该序号。 */
  id?: number
}

/**
 * 增量 SSE 解析器。
 *
 * 实时丢字符的根因是把 `currentEvent` 按网络 chunk 重置：一个 chunk 完全可能切在
 * `event:` 与 `data:` 两行之间，chunk 边界不等于事件边界。帧字段只能在
 * 遇到空行（SSE 规定的事件分隔符）时才清空。
 */
export class SseFrameDecoder {
  private buffer = ''
  private currentEvent = ''
  private currentId?: number
  private dataLines: string[] = []

  push(chunk: string): SseFrame[] {
    this.buffer += chunk
    const frames: SseFrame[] = []
    const lines = this.buffer.split('\n')
    // 最后一段可能是半行，留在 buffer 里等下一个 chunk
    this.buffer = lines.pop() ?? ''
    for (const raw of lines) {
      const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw
      if (line === '') {
        const frame = this.take()
        if (frame) frames.push(frame)
        continue
      }
      if (line.startsWith(':')) continue // 注释 / 心跳
      if (line.startsWith('event:')) {
        this.currentEvent = line.slice(6).trim()
        continue
      }
      if (line.startsWith('id:')) {
        const id = Number(line.slice(3).trim())
        this.currentId = Number.isSafeInteger(id) && id > 0 ? id : undefined
        continue
      }
      if (line.startsWith('data:')) {
        this.dataLines.push(line.slice(5).replace(/^ /, ''))
      }
    }
    return frames
  }
  /** 流结束时调用：把 buffer 里剩下的内容当成最后一帧交出去。 */
  flush(): SseFrame[] {
    if (this.buffer) {
      const rest = this.buffer
      this.buffer = ''
      const line = rest.endsWith('\r') ? rest.slice(0, -1) : rest
      if (line.startsWith('event:')) this.currentEvent = line.slice(6).trim()
      else if (line.startsWith('id:')) {
        const id = Number(line.slice(3).trim())
        this.currentId = Number.isSafeInteger(id) && id > 0 ? id : undefined
      } else if (line.startsWith('data:')) this.dataLines.push(line.slice(5).replace(/^ /, ''))
    }
    const frame = this.take()
    return frame ? [frame] : []
  }

  private take(): SseFrame | null {
    if (this.dataLines.length === 0) {
      this.currentEvent = ''
      this.currentId = undefined
      return null
    }
    const frame: SseFrame = {
      event: this.currentEvent,
      data: this.dataLines.join('\n'),
      ...(this.currentId === undefined ? {} : { id: this.currentId })
    }
    this.currentEvent = ''
    this.currentId = undefined
    this.dataLines = []
    return frame
  }
}

/** 解析一帧的 JSON 信封。坏帧返回 null，不让单条脏数据打断整条流。 */
export function parseEnvelope(frame: SseFrame): AiAgentEventEnvelope | null {
  if (!frame.data) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(frame.data)
  } catch {
    return null
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
  const obj = parsed as Record<string, unknown>
  const bodyEventId = Number(obj.eventId)
  const eventId = Number.isSafeInteger(bodyEventId) && bodyEventId > 0 ? bodyEventId : frame.id
  const event = (typeof obj.event === 'string' ? obj.event : frame.event) || frame.event
  const runId = typeof obj.runId === 'string' ? obj.runId : ''
  // 创建请求可能在分配 runId 前以 run.failed 拒绝；这个终态仍必须保留原始错误。
  if (!eventId || (!runId && event !== 'run.failed')) return null
  return {
    eventId,
    event,
    conversationId: typeof obj.conversationId === 'string' ? obj.conversationId : undefined,
    runId,
    turn: typeof obj.turn === 'number' ? obj.turn : undefined,
    timestamp: typeof obj.timestamp === 'number' ? obj.timestamp : undefined,
    data: (obj.data ?? {}) as Record<string, unknown>
  }
}
/* ---------------- run 状态归约 ---------------- */

/** 乱序缓冲上限。超过就直接按序号应用，不无限攒着等一个可能永远不来的事件。 */
const MAX_PENDING = 32

export interface AgentRunState {
  runId: string
  status: AiAgentRunStatus
  turn: number
  maxTurns?: number
  steps: AiAgentStepItem[]
  /** 结构化大结果只保留在当前 run 内存，不混入 steps 或会话持久化。 */
  artifacts: AiAgentArtifactSnapshot[]
  assistantText: string
  /** 助手文本是否是取消时的半成品。 */
  partial: boolean
  stats: AiAgentRunStats
  errorCode?: string
  errorMessage?: string
  /** 用户已请求取消；runId 迟到时 transport 据此补发后端 DELETE。 */
  cancelRequested: boolean
  /** DELETE 失败只作为可恢复提示，不伪造 run.failed/run.cancelled。 */
  cancelErrorMessage?: string
  /** 已抵达终止事件；此后所有事件都忽略。 */
  terminated: boolean
  /** 已应用的最大 eventId，去重基线。 */
  lastEventId: number
  /** 乱序暂存：eventId -> 信封。 */
  pending: Map<number, AiAgentEventEnvelope>
  /** 累计收到的事件数，用于 step key 兜底序号。 */
  received: number
}

export function createRunState(runId = ''): AgentRunState {
  return {
    runId,
    status: runId ? 'creating' : 'idle',
    turn: 0,
    steps: [],
    artifacts: [],
    assistantText: '',
    partial: false,
    stats: {},
    cancelRequested: false,
    terminated: false,
    lastEventId: 0,
    pending: new Map(),
    received: 0
  }
}

/**
 * 应用一个事件。返回是否真的被应用（false = 重复 / 跨 run / 已终止 / 暂存待序）。
 *
 * 去重键是 `runId + eventId`：state 本身是 per-run 的，所以 runId 不匹配直接丢。
 * 这条同时挡住了"取消后迟到的事件污染 UI"——取消会开启新 run 或复位 state，
 * 旧 run 的事件 runId 不再匹配。
 */
export function applyAgentEvent(state: AgentRunState, envelope: AiAgentEventEnvelope): boolean {
  if (!state.runId) {
    if (envelope.runId) state.runId = envelope.runId
    else if (envelope.event !== 'run.failed') return false
  }
  // 空 runId 只允许创建阶段的 run.failed；已有 run 绝不能被无身份事件终结。
  if (envelope.runId !== state.runId) return false
  if (state.terminated) return false
  if (envelope.eventId <= state.lastEventId) return false

  const expected = state.lastEventId + 1
  if (envelope.eventId > expected) {
    state.pending.set(envelope.eventId, envelope)
    if (isTerminalEnvelope(envelope)) {
      // 终态是该 run 的最终权威结论：按现有序号应用已收到事件，并越过不可恢复缺口。
      drainThroughTerminal(state)
      return true
    }
    if (state.pending.size < MAX_PENDING) return false
  }

  applyInOrder(state, envelope)
  drainPending(state)
  return true
}

/** JSON 损坏但 SSE id 可读时推进序号，避免后续合法事件永久滞留。 */
export function skipAgentEventId(state: AgentRunState, eventId: number): boolean {
  if (state.terminated || !Number.isSafeInteger(eventId) || eventId <= state.lastEventId) return false
  state.lastEventId = eventId
  for (const id of Array.from(state.pending.keys())) {
    if (id <= eventId) state.pending.delete(id)
  }
  drainPending(state)
  return true
}

function isTerminalEnvelope(envelope: AiAgentEventEnvelope): boolean {
  return envelope.event === 'run.completed' || envelope.event === 'run.failed' || envelope.event === 'run.cancelled'
}

function drainThroughTerminal(state: AgentRunState): void {
  const pending = Array.from(state.pending.values()).sort((a, b) => a.eventId - b.eventId)
  state.pending.clear()
  for (const envelope of pending) {
    if (state.terminated || envelope.eventId <= state.lastEventId) continue
    applyInOrder(state, envelope)
  }
}

function drainPending(state: AgentRunState): void {
  while (state.pending.size > 0) {
    const next = state.pending.get(state.lastEventId + 1)
    if (!next) break
    state.pending.delete(next.eventId)
    if (state.terminated) return
    applyInOrder(state, next)
  }
}
function applyInOrder(state: AgentRunState, envelope: AiAgentEventEnvelope): void {
  state.lastEventId = Math.max(state.lastEventId, envelope.eventId)
  state.received += 1
  // 缓冲满时会跳号应用，这里顺手清掉已经不可能再补上的旧号，避免 pending 常驻
  for (const id of Array.from(state.pending.keys())) {
    if (id <= state.lastEventId) state.pending.delete(id)
  }

  const data = (envelope.data ?? {}) as Record<string, unknown>

  switch (envelope.event) {
    case 'run.created': {
      const d = data as RunCreatedData
      state.maxTurns = d.maxTurns ?? state.maxTurns
      if (!state.cancelRequested) state.status = 'running'
      break
    }
    case 'run.started': {
      const d = data as RunCreatedData
      state.maxTurns = d.maxTurns ?? state.maxTurns
      if (!state.cancelRequested) state.status = 'running'
      break
    }
    case 'turn.started': {
      const d = data as TurnStartedData
      state.turn = d.turn ?? envelope.turn ?? state.turn + 1
      break
    }
    case 'model.completed': {
      const d = data as ModelCompletedData
      // 逐轮累加：run.completed 才有总量，但状态条要在跑的过程中就能显示
      if (typeof d.promptTokens === 'number') {
        state.stats.promptTokens = (state.stats.promptTokens ?? 0) + d.promptTokens
      }
      if (typeof d.completionTokens === 'number') {
        state.stats.completionTokens = (state.stats.completionTokens ?? 0) + d.completionTokens
      }
      break
    }
    case 'message.completed': {
      const d = data as MessageCompletedData
      if (d.content) {
        state.assistantText = state.assistantText ? `${state.assistantText}\n\n${d.content}` : d.content
      }
      if (d.partial) state.partial = true
      break
    }
    case 'run.completed':
    case 'run.failed':
    case 'run.cancelled': {
      applyTerminal(state, envelope.event, data as RunFinishedData)
      break
    }
    default:
      break
  }

  const artifact = agentEventToArtifactSnapshot(envelope)
  if (artifact) state.artifacts.push(artifact)

  const step = agentEventToStep(envelope, state.received)
  if (step) upsertAgentStep(state.steps, step)
}
function applyTerminal(state: AgentRunState, event: string, d: RunFinishedData): void {
  state.terminated = true
  state.cancelRequested = false
  state.cancelErrorMessage = undefined
  state.pending.clear()
  state.stats = {
    turns: d.turns ?? state.stats.turns,
    toolCalls: d.toolCalls ?? state.stats.toolCalls,
    promptTokens: d.promptTokens ?? state.stats.promptTokens,
    completionTokens: d.completionTokens ?? state.stats.completionTokens,
    totalTokens: d.totalTokens ?? state.stats.totalTokens,
    durationMs: d.durationMs ?? state.stats.durationMs
  }
  if (event === 'run.completed') {
    state.status = 'completed'
  } else if (event === 'run.cancelled') {
    state.status = 'cancelled'
    state.errorCode = d.errorCode ?? 'RUN_CANCELLED'
  } else {
    state.status = 'failed'
    state.errorCode = d.errorCode ?? 'INTERNAL_ERROR'
    state.errorMessage = d.errorMessage
  }
  // 终止时还挂在"执行中"的工具卡不能一直转圈：run 已经结束了，它不可能再完成
  for (let i = 0; i < state.steps.length; i += 1) {
    const s = state.steps[i]
    if (s.status !== 'running') continue
    state.steps[i] = {
      ...s,
      status: event === 'run.completed' ? 'info' : 'failed',
      tone: event === 'run.completed' ? 'muted' : 'danger',
      errorMessage: s.errorMessage ?? (event === 'run.cancelled' ? '已取消' : '运行结束时未返回结果')
    }
  }
}

/**
 * 流断了但没收到终止事件时调用。
 *
 * 网络中断不等于成功完成——必须显式落到 failed，否则用户会以为结果是完整的。
 */
export function failRunState(state: AgentRunState, errorCode: string, errorMessage?: string): void {
  if (state.terminated) return
  applyTerminal(state, 'run.failed', { errorCode, errorMessage })
}

/** 用户点停止：先进入 cancelling，真正的 cancelled 由后端终止事件确认。 */
export function markCancelling(state: AgentRunState): void {
  if (state.terminated) return
  state.cancelRequested = true
  state.cancelErrorMessage = undefined
  state.status = 'cancelling'
}

/** 取消 DELETE 失败后恢复接收；提示落成步骤，但不伪造业务终态。 */
export function markCancelFailed(state: AgentRunState, errorMessage: string): void {
  if (state.terminated) return
  state.cancelRequested = false
  state.cancelErrorMessage = errorMessage
  state.status = state.runId ? 'running' : 'creating'
  upsertAgentStep(state.steps, {
    key: 'cancel-request-failed',
    label: '取消失败，运行仍在继续',
    status: 'failed',
    tone: 'danger',
    errorMessage,
    seq: state.lastEventId + 1
  })
}

/** NOT_RUNNING 也不是取消终态，恢复流状态等待 SSE 的真实结论。 */
export function resumeAfterCancelRequest(state: AgentRunState): void {
  if (state.terminated) return
  state.cancelRequested = false
  state.status = state.runId ? 'running' : 'creating'
}
