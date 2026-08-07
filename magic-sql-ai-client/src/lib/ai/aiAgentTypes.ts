/**
 * Agent Runtime 前端类型定义（阶段 D）。
 *
 * 这里的字段名严格对齐后端 `AiAgentEventSink` 实际写出的 `data` 键，
 * 不做重命名也不加驼峰/下划线转换——一旦两边漂移，UI 会静默显示空白而不是报错，
 * 所以宁可让类型和后端逐字一致。
 */

/** 后端定义的 14 种事件，顺序与 `AiAgentEventType` 一致。 */
export type AiAgentEventName =
  | 'run.created'
  | 'run.started'
  | 'turn.started'
  | 'model.started'
  | 'model.completed'
  | 'tool.started'
  | 'tool.completed'
  | 'tool.failed'
  | 'artifact.completed'
  | 'context.compacted'
  | 'message.completed'
  | 'run.completed'
  | 'run.failed'
  | 'run.cancelled'

/** 终止事件：一次 run 恰好出现一个。 */
export const TERMINAL_EVENTS: readonly AiAgentEventName[] = [
  'run.completed',
  'run.failed',
  'run.cancelled'
]

export function isTerminalEvent(event: string): boolean {
  return (TERMINAL_EVENTS as readonly string[]).includes(event)
}

/** 后端 `AiAgentErrorCode` 的 14 个取值。 */
export type AiAgentErrorCode =
  | 'INVALID_REQUEST'
  | 'PROVIDER_AUTH'
  | 'PROVIDER_RATE_LIMIT'
  | 'PROVIDER_TIMEOUT'
  | 'CONTEXT_LENGTH'
  | 'TOOL_NOT_FOUND'
  | 'TOOL_ARGUMENT_INVALID'
  | 'TOOL_TIMEOUT'
  | 'TOOL_EXECUTION_FAILED'
  | 'TOOL_LOOP_DETECTED'
  | 'MAX_TURNS_EXCEEDED'
  | 'RUN_TIMEOUT'
  | 'RUN_CANCELLED'
  | 'INTERNAL_ERROR'

/** SSE 信封。后端每个事件都包一层，前端靠 `runId + eventId` 去重。 */
export interface AiAgentEventEnvelope<T = Record<string, unknown>> {
  eventId: number
  event: AiAgentEventName | string
  conversationId?: string
  runId: string
  turn?: number
  timestamp?: number
  data?: T
}

/* ---------------- 各事件 data 载荷 ---------------- */

export interface RunCreatedData {
  maxTurns?: number
  dataSourceId?: number | null
  databaseName?: string | null
  schemaName?: string | null
  workbenchTabId?: string | null
  toolCount?: number
}

export interface TurnStartedData {
  turn?: number
}

export interface ContextCompactedData {
  droppedMessages?: number
  remainingMessages?: number
}

export interface ModelStartedData {
  messageCount?: number
  toolCount?: number
}

export interface ModelCompletedData {
  finishReason?: string
  provider?: string
  model?: string
  toolCallCount?: number
  hasContent?: boolean
  promptTokens?: number
  completionTokens?: number
}

export interface MessageCompletedData {
  role?: string
  content?: string
  /** 取消时后端会把已生成的片段标为 partial。 */
  partial?: boolean
}

export interface ToolEventData {
  toolCallId?: string
  toolName?: string
  argumentsSummary?: string
  durationMs?: number
  resultSummary?: string
  errorCode?: AiAgentErrorCode | string
  errorMessage?: string
  truncated?: boolean
}

/** artifact.completed 的 data；artifact 是后端限量、脱敏后的结构化结果。 */
export interface AiAgentArtifactCompletedData {
  toolCallId?: string
  toolName?: string
  artifactType?: string
  artifact?: unknown
  truncated?: boolean
}

/** 未知 artifact 也按对象保留，便于后端新增类型时前端继续接收。 */
export interface AiAgentArtifactPayload {
  type?: string
  truncated?: boolean
  [key: string]: unknown
}

export interface AiAgentTableListArtifact extends AiAgentArtifactPayload {
  type: 'table_list'
  tables: string[]
  count: number
  matchedTotal?: number | null
  databaseName?: string | null
  schemaName?: string | null
  truncated: boolean
}

export interface AiAgentTableColumnArtifact {
  name?: string | null
  type?: string | null
  nullable?: boolean
  default?: string | null
  primaryKey?: boolean
  autoIncrement?: boolean
  comment?: string | null
}

export interface AiAgentTableIndexArtifact {
  indexName?: string | null
  unique?: boolean
  columns?: string[]
}

export interface AiAgentForeignKeyArtifact {
  column?: string | null
  referencedTable?: string | null
  referencedColumn?: string | null
}

export interface AiAgentTableDetailArtifact extends AiAgentArtifactPayload {
  type: 'table_detail'
  tableName?: string | null
  tableComment?: string | null
  columns: AiAgentTableColumnArtifact[]
  columnCount?: number | null
  primaryKeys: string[]
  indexes: AiAgentTableIndexArtifact[]
  foreignKeys: AiAgentForeignKeyArtifact[]
  truncated: boolean
}

export interface AiAgentQueryResultArtifact extends AiAgentArtifactPayload {
  type: 'query_result'
  columns: string[]
  rows: Array<Record<string, unknown>>
  rowCount: number
  offset?: number | null
  limit?: number | null
  totalRows?: number | null
  executionTimeMs?: number | null
  truncated: boolean
}

export interface AiAgentExplainNodeArtifact {
  depth?: number | null
  operation?: string | null
  table?: string | null
  accessType?: string | null
  rows?: number | null
  cost?: number | null
  extra?: string | null
  warn?: boolean
}

export interface AiAgentExplainPlanArtifact extends AiAgentArtifactPayload {
  type: 'explain_plan'
  dbType?: string | null
  nodes: AiAgentExplainNodeArtifact[]
  nodeCount: number
  rawText?: string | null
  truncated: boolean
}

export type AiAgentKnownArtifact =
  | AiAgentTableListArtifact
  | AiAgentTableDetailArtifact
  | AiAgentQueryResultArtifact
  | AiAgentExplainPlanArtifact

/**
 * 仅存在于当前 run 内存中的稳定快照，不写入步骤摘要或会话 localStorage。
 * `artifactType` 未知时仍保留原始对象，确保协议可前向扩展。
 */
export interface AiAgentArtifactSnapshot {
  readonly key: string
  readonly eventId: number
  readonly runId: string
  readonly turn?: number
  readonly timestamp?: number
  readonly toolCallId?: string
  readonly toolName?: string
  readonly artifactType: string
  readonly artifact: AiAgentKnownArtifact | AiAgentArtifactPayload
  readonly truncated: boolean
}

export interface RunFinishedData {
  status?: string
  turns?: number
  toolCalls?: number
  promptTokens?: number
  completionTokens?: number
  totalTokens?: number
  durationMs?: number
  errorCode?: AiAgentErrorCode | string
  errorMessage?: string
}

/* ---------------- 请求 ---------------- */

export interface AiAgentRunContext {
  dataSourceId?: number | null
  databaseName?: string | null
  schemaName?: string | null
  workbenchTabId?: string | null
  /** 以下字段必须由工作台在发送瞬间冻结，不能在流式回调中重新读取活动标签。 */
  currentSql?: string | null
  resultSummary?: string | null
  errorSummary?: string | null
  selectedObject?: string | null
}

export interface AiAgentRunRequest {
  conversationId?: string
  prompt: string
  context?: AiAgentRunContext
  provider?: string
  /** 后端会 clamp 到 [5, 30]，前端不重复校验，只做透传。 */
  maxTurns?: number
}

export interface AiAgentCancelResult {
  runId: string
  accepted: boolean
  status: 'CANCELLING' | 'NOT_RUNNING' | string
}

/* ---------------- 前端展示模型 ---------------- */

/** 前端展示使用的 5 档色调，直接决定卡片边框/底色/图标。 */
export type AiAgentStepTone = 'success' | 'active' | 'warning' | 'danger' | 'muted'

export type AiAgentStepStatus = 'running' | 'success' | 'failed' | 'info'

/**
 * 一条 Agent 步骤卡片。
 * `key` 是合并键：同一个 toolCallId 的 started / completed 事件必须落到同一张卡上，
 * 否则 UI 会先出现一张"执行中"再多出一张"已完成"。
 */
export interface AiAgentStepItem {
  key: string
  /** 中文标题，如「查询表结构」。 */
  label: string
  status: AiAgentStepStatus
  tone: AiAgentStepTone
  /** 原始工具名，如 `sql.execute_select`，作为副标题显示。 */
  toolName?: string
  /** 参数摘要（后端已脱敏并截断），不是原始 JSON。 */
  argsSummary?: string
  /** 结果摘要（后端已截断）。 */
  resultSummary?: string
  /** 结果是否被后端裁剪过。 */
  truncated?: boolean
  durationMs?: number
  errorCode?: string
  errorMessage?: string
  /** 排序用：首次出现时的 eventId，保证卡片顺序 = 事件顺序。 */
  seq: number
}

/** run 在前端的生命周期状态。 */
export type AiAgentRunStatus =
  | 'idle'
  | 'creating'
  | 'running'
  | 'cancelling'
  | 'completed'
  | 'failed'
  | 'cancelled'

export function isRunningStatus(status: AiAgentRunStatus): boolean {
  return status === 'creating' || status === 'running' || status === 'cancelling'
}

/** run 统计，用于状态条与 token 页脚。 */
export interface AiAgentRunStats {
  turns?: number
  toolCalls?: number
  promptTokens?: number
  completionTokens?: number
  totalTokens?: number
  durationMs?: number
}
