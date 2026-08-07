import { ref } from 'vue'
import { storageGetString, storageSetString, storageSet, storageRemove } from '../utils/storage'
import type { AiAgentRunStatus, AiAgentStepItem } from '../lib/ai/aiAgentTypes'
import {
  AI_RESPONSE_VERSION,
  sanitizeAiPersistenceText,
  trimAiResponseForPersistence,
  type AiResponseDocument
} from '../lib/ai/aiResponse'
import type { AskTurn } from '../utils/askDataConversation'

export interface ChatMessage {
  /** 稳定标识。老数据没有这个字段，读取时会补上（见 normalizeMessage）。 */
  id?: string
  role: 'user' | 'ai'
  text: string
  sql?: string
  /** 新结构化响应与旧 text/sql 双写；老会话不要求补生成该字段。 */
  response?: AiResponseDocument
  usage?: {
    promptTokens?: number
    completionTokens?: number
    totalTokens?: number
  }
  risk?: { level: 'none' | 'medium' | 'high'; reason?: string }
  execResult?: { ok: boolean; rowCount: number; elapsedMs: number; error?: string }
  ts: number
  pending?: boolean
  sqlExpanded?: boolean
  /* --- Agent Runtime（阶段 D） --- */
  /** 关联的 run。用于会话切换后仍能对上步骤归属。 */
  runId?: string
  /** run 终态。持久化里不会出现 running/creating/cancelling —— 落盘前一律收敛。 */
  status?: AiAgentRunStatus
  /** 工具步骤。只存后端已截断的摘要，绝不存原始工具结果。 */
  steps?: AiAgentStepItem[]
  /* --- AI 问数（轻量 SQLBot） --- */
  /** 问数页的轮次负载：一个会话对应一条合成消息，整段对话放在这里。 */
  askTurns?: AskTurn[]
}

export interface AiSession {
  id: string
  title: string
  createdAt: number
  updatedAt: number
  messages: ChatMessage[]
  context?: {
    connectionId?: number
    connectionName?: string
    database?: string
    schemaName?: string
    tableName?: string
    dbType?: string
  }
}

const MAX_SESSIONS = 30
const MAX_MESSAGES_PER_SESSION = 100
const MAX_MESSAGE_TEXT_LENGTH = 8000
const UNTITLED_SESSION_TITLE = '未命名会话'
/** 单条消息保留的步骤数上限：一次 run 的工具卡有限，超出的直接丢，避免 localStorage 膨胀。 */
const MAX_STEPS_PER_MESSAGE = 30
/** 步骤内摘要字段的长度上限。后端已截断，这里再兜一道，防止 provider 异常回大串。 */
const MAX_STEP_SUMMARY_LENGTH = 400

let msgIdSeq = 0

function nextMessageId(): string {
  msgIdSeq += 1
  return `msg-${Date.now().toString(36)}-${msgIdSeq.toString(36)}`
}

/** 步骤落盘前的瘦身：只保留展示摘要字段，原始 tool data / artifact 一律不进入会话。 */
function sanitizeSteps(steps: unknown): AiAgentStepItem[] | undefined {
  if (!Array.isArray(steps) || steps.length === 0) return undefined
  const clip = (v: unknown) => {
    if (typeof v !== 'string') return v as string | undefined
    const sanitized = sanitizeAiPersistenceText(v)
    return sanitized.length > MAX_STEP_SUMMARY_LENGTH
      ? sanitized.slice(0, MAX_STEP_SUMMARY_LENGTH) + '…'
      : sanitized
  }
  return steps.slice(0, MAX_STEPS_PER_MESSAGE).map((raw) => {
    const s = (raw ?? {}) as AiAgentStepItem
    return {
      key: s.key,
      label: s.label,
      // 运行中状态不该被持久化：重新加载会话时不可能还有在跑的工具
      status: s.status === 'running' ? 'info' : s.status,
      tone: s.status === 'running' ? 'muted' : s.tone,
      toolName: s.toolName,
      argsSummary: clip(s.argsSummary),
      resultSummary: clip(s.resultSummary),
      truncated: s.truncated,
      durationMs: s.durationMs,
      errorCode: s.errorCode,
      errorMessage: clip(s.errorMessage),
      seq: s.seq
    }
  })
}

function trimResponse(response: unknown): AiResponseDocument | undefined {
  if (!response || typeof response !== 'object') return undefined
  const document = response as Partial<AiResponseDocument>
  if (
    document.version !== AI_RESPONSE_VERSION ||
    document.role !== 'ai' ||
    !Array.isArray(document.blocks)
  ) return undefined
  try {
    return trimAiResponseForPersistence(document as AiResponseDocument)
  } catch {
    return undefined
  }
}

/**
 * 老 localStorage 数据的兼容入口。
 *
 * 老消息没有 id / runId / status / steps / response，缺字段只能补默认值，绝不能抛异常——
 * 一次解析失败会让用户丢掉全部历史会话。旧 text/sql 保持原样，不强制迁移成 response。
 */
function normalizeMessage(raw: unknown): ChatMessage {
  const m = (raw ?? {}) as Partial<ChatMessage> & Record<string, unknown>
  const normalized: ChatMessage = {
    ...m,
    id: typeof m.id === 'string' && m.id ? m.id : nextMessageId(),
    role: m.role === 'user' ? 'user' : 'ai',
    text: typeof m.text === 'string' ? m.text : '',
    ts: typeof m.ts === 'number' ? m.ts : Date.now(),
    pending: false
  }
  // 不写可选字段的 undefined —— 老消息凭空多键会让落盘 JSON 变大
  const steps = sanitizeSteps(m.steps)
  if (steps) normalized.steps = steps
  else delete normalized.steps
  const response = trimResponse(m.response)
  if (response) normalized.response = response
  else delete normalized.response
  return normalized
}

export function useAiSession(storageKey = 'ai.sessions.workbench.v1') {
  const SESSIONS_KEY = storageKey
  const CURRENT_KEY = `${storageKey}.current`

  function loadAllSessions(): AiSession[] {
    try {
      const raw = storageGetString(SESSIONS_KEY)
      if (!raw) return []
      const arr = JSON.parse(raw)
      if (!Array.isArray(arr)) return []
      return arr
        .filter((s): s is AiSession => Boolean(s) && typeof s === 'object')
        .map((s) => {
          const messages = Array.isArray(s.messages) ? s.messages.map(normalizeMessage) : []
          // 兼容旧数据：空消息同步曾把兜底文案"未命名会话"锁进 title，
          // 这里把仍停留在兜底文案的会话重新从首条用户消息提取标题。
          const title = !s.title || s.title === UNTITLED_SESSION_TITLE
            ? deriveSessionTitle(messages)
            : s.title
          return { ...s, title, messages }
        })
    } catch {
      return []
    }
  }

  const sessions = ref<AiSession[]>(loadAllSessions())
  const currentSessionId = ref<string | null>(storageGetString(CURRENT_KEY))
  const initialSession = sessions.value.find(session => session.id === currentSessionId.value)
  const messages = ref<ChatMessage[]>(initialSession ? [...initialSession.messages] : [])
  let messagesSessionId = initialSession?.id ?? null

  function trimMessageText(msg: ChatMessage): ChatMessage {
    const clip = (v: string) => {
      const sanitized = sanitizeAiPersistenceText(v)
      return sanitized.length > MAX_MESSAGE_TEXT_LENGTH
        ? sanitized.slice(0, MAX_MESSAGE_TEXT_LENGTH) + '…'
        : sanitized
    }
    const text = clip(msg.text ?? '')
    const sql = msg.sql ? clip(msg.sql) : msg.sql
    const response = trimResponse(msg.response)
    if (text === msg.text && sql === msg.sql && response === undefined && msg.response === undefined) {
      return msg
    }
    const trimmed = { ...msg, text, sql }
    if (response) trimmed.response = response
    else delete trimmed.response
    return trimmed
  }

  function trimSessionsForStorage(input: AiSession[]): AiSession[] {
    let list = [...input].sort((a, b) => b.updatedAt - a.updatedAt)
    if (list.length > MAX_SESSIONS) {
      list = list.slice(0, MAX_SESSIONS)
    }
    return list.map(s => {
      let msgs = s.messages.map(trimMessageText)
      if (msgs.length > MAX_MESSAGES_PER_SESSION) {
        msgs = msgs.slice(msgs.length - MAX_MESSAGES_PER_SESSION)
      }
      return { ...s, title: sanitizeAiPersistenceText(s.title), messages: msgs }
    })
  }

  function persistSessions() {
    const trimmed = trimSessionsForStorage(sessions.value)
    const ok = storageSet(SESSIONS_KEY, trimmed, {
      silent: true,
      fallbackCleanupKeys: ['workbench.tabs']
    })
    if (!ok) {
      const sorted = [...sessions.value].sort((a, b) => b.updatedAt - a.updatedAt)
      const halved = sorted.slice(0, Math.max(1, Math.floor(MAX_SESSIONS / 2)))
      sessions.value = halved.map(s => {
        const msgs = s.messages.slice(-Math.floor(MAX_MESSAGES_PER_SESSION / 2)).map(trimMessageText)
        return { ...s, title: sanitizeAiPersistenceText(s.title), messages: msgs }
      })
      storageSet(SESSIONS_KEY, sessions.value, { silent: true })
    }
  }

  function ensureCurrentSession(): AiSession {
    let s = sessions.value.find(x => x.id === currentSessionId.value)
    if (!s) {
      s = {
        id: `sess-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        title: '',
        createdAt: Date.now(),
        updatedAt: Date.now(),
        messages: []
      }
      sessions.value.push(s)
      currentSessionId.value = s.id
      storageSetString(CURRENT_KEY, s.id, { silent: true })
    } else if (messagesSessionId !== s.id) {
      messages.value = [...s.messages]
    }
    messagesSessionId = s.id
    return s
  }

  function newSession(context?: AiSession['context']) {
    const s: AiSession = {
      id: `sess-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      title: '',
      createdAt: Date.now(),
      updatedAt: Date.now(),
      messages: [],
      context
    }
    sessions.value.push(s)
    currentSessionId.value = s.id
    storageSetString(CURRENT_KEY, s.id, { silent: true })
    messages.value = []
    messagesSessionId = s.id
    persistSessions()
    return s
  }

  function loadSession(id: string) {
    const s = sessions.value.find(x => x.id === id)
    if (!s) return
    currentSessionId.value = id
    storageSetString(CURRENT_KEY, id, { silent: true })
    messages.value = [...s.messages]
    messagesSessionId = id
  }

  function deleteSession(id: string) {
    sessions.value = sessions.value.filter(x => x.id !== id)
    if (currentSessionId.value === id) {
      currentSessionId.value = null
      storageRemove(CURRENT_KEY)
      messages.value = []
      messagesSessionId = null
    }
    persistSessions()
  }

  function deriveSessionTitle(msgs: ChatMessage[]): string {
    const firstUser = msgs.find(m => m.role === 'user' && m.text)
    if (!firstUser) return UNTITLED_SESSION_TITLE
    const sanitized = sanitizeAiPersistenceText(firstUser.text).trim()
    return sanitized.length > 24 ? sanitized.slice(0, 22) + '…' : sanitized
  }

  function syncCurrentSession() {
    if (!currentSessionId.value && messages.value.length === 0) return
    const s = ensureCurrentSession()
    s.messages = messages.value.map(m => ({
      ...m,
      id: m.id ?? nextMessageId(),
      pending: false,
      // 落盘时收敛未终结的状态：重新打开会话不该看到"推理中"
      status: m.status && (m.status === 'creating' || m.status === 'running' || m.status === 'cancelling')
        ? 'failed'
        : m.status,
      steps: sanitizeSteps(m.steps)
    }))
    s.updatedAt = Date.now()
    // 空消息时不能定标题：deriveSessionTitle 的兜底文案"未命名会话"是真值，
    // 一旦写入会挡住后续首条用户消息的自动提取。
    if (!s.title && s.messages.length) {
      s.title = deriveSessionTitle(s.messages)
    }
    persistSessions()
  }

  function updateSessionContext(context: AiSession['context']) {
    if (!currentSessionId.value) return
    const s = sessions.value.find(x => x.id === currentSessionId.value)
    if (s) {
      s.context = { ...s.context, ...context }
      persistSessions()
    }
  }

  function exportSession(id: string): string {
    const s = sessions.value.find(x => x.id === id)
    if (!s) return ''
    return JSON.stringify(s, null, 2)
  }

  function formatSessionTime(ts: number): string {
    const d = new Date(ts)
    const pad = (n: number) => String(n).padStart(2, '0')
    const now = new Date()
    if (d.toDateString() === now.toDateString()) {
      return `今天 ${pad(d.getHours())}:${pad(d.getMinutes())}`
    }
    const yesterday = new Date(now)
    yesterday.setDate(yesterday.getDate() - 1)
    if (d.toDateString() === yesterday.toDateString()) {
      return `昨天 ${pad(d.getHours())}:${pad(d.getMinutes())}`
    }
    return `${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`
  }

  return {
    sessions,
    currentSessionId,
    messages,
    ensureCurrentSession,
    newSession,
    loadSession,
    deleteSession,
    syncCurrentSession,
    updateSessionContext,
    exportSession,
    formatSessionTime
  }
}
