import type { AiContextSnapshot } from '../types/ai-context'

export interface ResultAiRequest {
  readonly id: number
  readonly targetKey: string
  readonly context: Readonly<AiContextSnapshot>
}

export interface ResultAiRequestState {
  readonly answer: string
  readonly error: string
  readonly loading: boolean
  readonly submittedContext?: Readonly<AiContextSnapshot>
}

interface MutableResultAiRequestState {
  answer: string
  error: string
  loading: boolean
  activeRequestId?: number
  submittedContext?: Readonly<AiContextSnapshot>
}

const EMPTY_STATE: ResultAiRequestState = Object.freeze({ answer: '', error: '', loading: false })

/** 捕获结果集 AI 提交时的上下文，避免 tab/连接切换后请求参数漂移。 */
export function freezeResultAiContext(context: AiContextSnapshot): Readonly<AiContextSnapshot> {
  return deepFreeze(cloneValue(context))
}

export function resultAiResponseText(response: unknown): string {
  if (typeof response === 'string') return response || 'AI 未返回内容'
  const record = response as Record<string, unknown> | null
  const candidate = record?.answer || record?.overview || record?.findings || record?.rawResponse
  if (typeof candidate === 'string') return candidate || 'AI 未返回内容'
  if (candidate !== undefined) return JSON.stringify(candidate, null, 2)
  return response == null ? 'AI 未返回内容' : JSON.stringify(response, null, 2) || 'AI 未返回内容'
}

/**
 * 按结果目标隔离请求状态。同一目标只接受最新请求，不同目标的迟到响应仍归还原目标。
 */
export function createResultAiRequestRegistry() {
  let sequence = 0
  const states = new Map<string, MutableResultAiRequestState>()

  function start(targetKey: string, context: AiContextSnapshot): ResultAiRequest {
    const request: ResultAiRequest = Object.freeze({
      id: ++sequence,
      targetKey,
      context: freezeResultAiContext(context)
    })
    states.set(targetKey, {
      answer: '',
      error: '',
      loading: true,
      activeRequestId: request.id,
      submittedContext: request.context
    })
    return request
  }

  function resolve(request: ResultAiRequest, answer: string): boolean {
    const state = states.get(request.targetKey)
    if (!state || state.activeRequestId !== request.id) return false
    state.answer = answer
    state.error = ''
    state.loading = false
    state.activeRequestId = undefined
    return true
  }

  function reject(request: ResultAiRequest, error: string): boolean {
    const state = states.get(request.targetKey)
    if (!state || state.activeRequestId !== request.id) return false
    state.answer = ''
    state.error = error
    state.loading = false
    state.activeRequestId = undefined
    return true
  }

  function get(targetKey: string): ResultAiRequestState {
    return states.get(targetKey) || EMPTY_STATE
  }

  return { start, resolve, reject, get }
}

function cloneValue<T>(value: T): T {
  if (value instanceof Date) return new Date(value.getTime()) as T
  if (Array.isArray(value)) return value.map(item => cloneValue(item)) as T
  if (value && typeof value === 'object') {
    const cloned: Record<string, unknown> = {}
    for (const [key, item] of Object.entries(value)) cloned[key] = cloneValue(item)
    return cloned as T
  }
  return value
}

function deepFreeze<T>(value: T): T {
  if (!value || typeof value !== 'object' || Object.isFrozen(value)) return value
  Object.freeze(value)
  for (const item of Object.values(value)) deepFreeze(item)
  return value
}
