/**
 * Agent run 的前端驱动层。
 *
 * 职责边界：本文件只负责"发起 / 归约 / 取消"，所有解析和状态迁移规则都在
 * `lib/ai/aiEvents.ts` 里，组件只读 computed。这样 UI 换皮不影响协议正确性。
 */
import { computed, ref, shallowRef } from 'vue'
import { agentRunStream, cancelAgentRun } from '../api/ai'
import {
  applyAgentEvent,
  createRunState,
  failRunState,
  markCancelFailed,
  markCancelling,
  resumeAfterCancelRequest,
  skipAgentEventId,
  type AgentRunState
} from '../lib/ai/aiEvents'
import {
  isRunningStatus,
  type AiAgentArtifactSnapshot,
  type AiAgentEventEnvelope,
  type AiAgentRunRequest,
  type AiAgentRunStats,
  type AiAgentRunStatus,
  type AiAgentStepItem
} from '../lib/ai/aiAgentTypes'
import { errorCodeText } from '../lib/ai/aiToolPresentation'

export interface UseAiAgentRunOptions {
  /** 每次事件应用后回调，用于让宿主把步骤写回消息、滚动到底部等。 */
  onUpdate?: (state: AgentRunState) => void
  /** 抵达终止状态时回调一次。 */
  onFinish?: (state: AgentRunState) => void
}

interface ActiveTransport {
  controller: AbortController | null
  closed: boolean
  cancelDispatched: boolean
}

export function useAiAgentRun(options: UseAiAgentRunOptions = {}) {
  const state = shallowRef<AgentRunState>(createRunState())
  const version = ref(0)
  const events = ref<AiAgentEventEnvelope[]>([])
  let activeTransport: ActiveTransport | null = null
  let finishNotified = false

  const bump = () => {
    version.value += 1
    options.onUpdate?.(state.value)
  }

  const runId = computed(() => (version.value, state.value.runId))
  const status = computed<AiAgentRunStatus>(() => (version.value, state.value.status))
  const steps = computed<AiAgentStepItem[]>(() => (version.value, state.value.steps))
  const artifacts = computed<AiAgentArtifactSnapshot[]>(() => (version.value, state.value.artifacts))
  const assistantText = computed(() => (version.value, state.value.assistantText))
  const partial = computed(() => (version.value, state.value.partial))
  const stats = computed<AiAgentRunStats>(() => (version.value, state.value.stats))
  const turn = computed(() => (version.value, state.value.turn))
  const maxTurns = computed(() => (version.value, state.value.maxTurns))
  const cancelRequested = computed(() => (version.value, state.value.cancelRequested))
  const isRunning = computed(() => isRunningStatus(status.value))
  const error = computed(() => {
    void version.value
    const s = state.value
    if (s.status === 'failed') return s.errorMessage || errorCodeText(s.errorCode)
    return s.cancelErrorMessage || ''
  })

  function notifyFinish() {
    if (finishNotified || isRunningStatus(state.value.status) || state.value.status === 'idle') return
    finishNotified = true
    options.onFinish?.(state.value)
  }

  /** 会话切换/销毁时调用：使旧回调失效、断开 transport，并清空当前 run 快照。 */
  function resetRun() {
    abortTransport()
    state.value = createRunState()
    events.value = []
    finishNotified = false
    bump()
  }

  function abortTransport(keepCallbacks = false) {
    const transport = activeTransport
    if (!transport) return
    if (!keepCallbacks) activeTransport = null
    const controller = transport.controller
    transport.controller = null
    if (!controller) return
    try {
      controller.abort()
    } catch {
      /* ignore */
    }
  }

  async function dispatchCancel(transport: ActiveTransport, id: string): Promise<void> {
    if (activeTransport !== transport || transport.cancelDispatched) return
    transport.cancelDispatched = true
    try {
      const res = await cancelAgentRun(id)
      if (activeTransport !== transport || state.value.runId !== id || state.value.terminated) return
      if (!res?.accepted && res?.status === 'NOT_RUNNING') {
        // NOT_RUNNING 不是 cancelled 证明；保留 SSE，等待 completed/failed/cancelled 的真实终态。
        transport.cancelDispatched = false
        resumeAfterCancelRequest(state.value)
        bump()
      } else if (!res?.accepted) {
        transport.cancelDispatched = false
        markCancelFailed(state.value, '取消失败')
        bump()
      }
    } catch (e) {
      if (activeTransport !== transport || state.value.runId !== id || state.value.terminated) return
      transport.cancelDispatched = false
      markCancelFailed(state.value, (e as Error)?.message || '取消失败')
      bump()
    }
  }

  function startRun(request: AiAgentRunRequest) {
    // transport 身份而非 runId 负责隔离：新 run 首帧前 runId 为空，不能让旧回调抢占。
    resetRun()
    const fresh = createRunState()
    fresh.status = 'creating'
    state.value = fresh
    finishNotified = false
    bump()

    const transport: ActiveTransport = { controller: null, closed: false, cancelDispatched: false }
    activeTransport = transport
    const controller = agentRunStream(request, {
      onEvent(envelope) {
        if (activeTransport !== transport) return
        const applied = applyAgentEvent(state.value, envelope)
        if (!applied) return
        if (envelope.event === 'artifact.completed') {
          // artifact 只在 state.artifacts 保留一份；事件历史仅留元数据，避免重复占用大内存。
          const data = { ...((envelope.data ?? {}) as Record<string, unknown>) }
          delete data.artifact
          events.value.push({ ...envelope, data })
        } else {
          events.value.push(envelope)
        }
        bump()
        if (state.value.cancelRequested && state.value.runId) {
          void dispatchCancel(transport, state.value.runId)
        }
        notifyFinish()
      },
      onInvalidEvent(eventId) {
        if (activeTransport !== transport) return
        if (skipAgentEventId(state.value, eventId)) bump()
      },
      onError(message) {
        if (activeTransport !== transport) return
        failRunState(state.value, 'INTERNAL_ERROR', message)
        bump()
        notifyFinish()
      },
      onClose() {
        transport.closed = true
        transport.controller = null
        if (activeTransport !== transport) return
        if (state.value.cancelRequested && !state.value.runId) {
          // 未分配 runId 就结束，后端没有可 DELETE 的身份；必须退出 cancelling，避免 UI 永久卡住。
          failRunState(state.value, 'RUN_CANCELLED', '运行在创建完成前已停止')
          state.value.status = 'cancelled'
          bump()
        } else if (isRunningStatus(state.value.status)) {
          failRunState(state.value, 'INTERNAL_ERROR', '连接已中断，本次运行未正常结束')
          bump()
        }
        notifyFinish()
        activeTransport = null
      }
    })
    if (activeTransport === transport && !transport.closed) transport.controller = controller
    else controller.abort()
    return controller
  }

  /**
   * 停止。creating 阶段必须保留 transport，最小读取到 run.created 才有身份调用 DELETE；
   * 已有 runId 时同样保持 SSE，真正终态只接受后端事件。
   */
  async function cancelRun() {
    if (!isRunningStatus(state.value.status) || state.value.cancelRequested) return
    const transport = activeTransport
    if (!transport) return
    markCancelling(state.value)
    bump()
    const id = state.value.runId
    if (!id) return
    await dispatchCancel(transport, id)
  }

  return {
    runId,
    status,
    steps,
    artifacts,
    events,
    assistantText,
    partial,
    stats,
    turn,
    maxTurns,
    cancelRequested,
    error,
    isRunning,
    startRun,
    cancelRun,
    resetRun
  }
}
