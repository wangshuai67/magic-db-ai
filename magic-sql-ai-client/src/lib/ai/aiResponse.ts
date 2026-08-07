/**
 * SQL AI 助手统一响应协议。
 *
 * 文档保留现有消息模型的 `role: 'ai'`，同时把可展示内容拆成有穷的 block 联合，
 * 让渲染、动作分发和持久化都不再依赖模型生成的 Markdown 结构。
 */

import { sanitizeDiagnosticText } from '../../utils/appError'

export const AI_RESPONSE_VERSION = 1 as const

export type AiResponseIntent =
  | 'answer'
  | 'inspect-objects'
  | 'compose-sql'
  | 'explain-sql'
  | 'analyze-result'
  | 'clarify'
  | 'diagnose'
  | 'review-write'
  | 'suggest-next'

export type AiExecutionPolicy =
  | { mode: 'none' }
  | { mode: 'read-only'; allowAutoExecute?: boolean }
  | { mode: 'confirm-write'; confirmationRequired: true }

/**
 * UI 只分发这些动作标识，不接受模型返回函数名、URL 或任意 command。
 * SQL 内容通过 `targetBlockId` 引用对应 block，不放进 action payload 重复落盘。
 */
export const AI_RESPONSE_ACTION_IDS = [
  'copy-sql',
  'insert-sql',
  'append-sql',
  'replace-sql',
  'open-sql-tab',
  'execute-sql',
  'confirm-write',
  'cancel-write',
  'open-object',
  'retry',
  'submit-clarification'
] as const

export type AiResponseActionId = (typeof AI_RESPONSE_ACTION_IDS)[number]

const AI_RESPONSE_ACTION_ID_SET: ReadonlySet<string> = new Set(AI_RESPONSE_ACTION_IDS)

export function isAiResponseActionId(value: unknown): value is AiResponseActionId {
  return typeof value === 'string' && AI_RESPONSE_ACTION_ID_SET.has(value)
}

export interface AiResponseAction {
  id: AiResponseActionId
  label: string
  targetBlockId?: string
  /** 澄清选项或对象名等短值；不承载 SQL、结果集或任意 JSON。 */
  value?: string
  disabled?: boolean
}

interface AiResponseBlockBase {
  id?: string
}

export interface AiNarrativeBlock extends AiResponseBlockBase {
  type: 'narrative'
  markdown: string
}

export interface AiObjectListItem {
  name: string
  objectType: string
  database?: string
  schema?: string
  description?: string
  status?: string
}

export interface AiObjectListBlock extends AiResponseBlockBase {
  type: 'object-list'
  title?: string
  items: AiObjectListItem[]
  total?: number
  truncated?: boolean
}

export type AiSqlStatementType = 'query' | 'dml' | 'ddl' | 'transaction' | 'unknown'

export interface AiSqlBlock extends AiResponseBlockBase {
  type: 'sql'
  sql: string
  dialect?: string
  title?: string
  explanation?: string
  statementType?: AiSqlStatementType
  readOnly?: boolean
}

export interface AiResultColumn {
  key: string
  label?: string
  dataType?: string
}

export interface AiResultBlock extends AiResponseBlockBase {
  type: 'result'
  columns: AiResultColumn[]
  rows: Array<Record<string, unknown>>
  rowCount?: number
  elapsedMs?: number
  summary?: string
  truncated?: boolean
}

export interface AiClarificationOption {
  value: string
  label: string
  description?: string
}

export interface AiClarificationBlock extends AiResponseBlockBase {
  type: 'clarification'
  question: string
  context?: string
  options?: AiClarificationOption[]
  allowFreeText?: boolean
  /** 用于完成选择后重放原问题；自由文本只能作为补充信息，不能替代原问题。 */
  originalPrompt?: string
}

export interface AiDiagnosisBlock extends AiResponseBlockBase {
  type: 'diagnosis'
  summary: string
  cause?: string
  errorCode?: string
  evidence?: string[]
  recommendations?: string[]
}

export type AiWriteRisk = 'low' | 'medium' | 'high'
export type AiWriteOperation = 'insert' | 'update' | 'delete' | 'ddl' | 'other'

export interface AiWriteReviewBlock extends AiResponseBlockBase {
  type: 'write-review'
  operation: AiWriteOperation
  risk: AiWriteRisk
  summary: string
  target?: string
  sqlBlockId?: string
  estimatedAffectedRows?: number
  warnings?: string[]
}

export interface AiSuggestionItem {
  title: string
  description?: string
  action?: AiResponseAction
}

export interface AiSuggestionsBlock extends AiResponseBlockBase {
  type: 'suggestions'
  title?: string
  items: AiSuggestionItem[]
}

export type AiResponseBlock =
  | AiNarrativeBlock
  | AiObjectListBlock
  | AiSqlBlock
  | AiResultBlock
  | AiClarificationBlock
  | AiDiagnosisBlock
  | AiWriteReviewBlock
  | AiSuggestionsBlock

/** 响应动作所需的最小工作台作用域，会随响应持久化以支持历史会话恢复。 */
export interface AiResponseScope {
  connectionId?: number
  database?: string
  /** 空字符串是明确的“无 Schema”，不得回退到之后切换出的活动 Schema。 */
  schemaName?: string
  dbType?: string
  workbenchTabId?: string
}

export interface AiResponseDocument {
  version: typeof AI_RESPONSE_VERSION
  /** 与现有 `ChatMessage.role === 'ai'` 完全兼容。 */
  role: 'ai'
  intent: AiResponseIntent
  executionPolicy: AiExecutionPolicy
  blocks: AiResponseBlock[]
  actions?: AiResponseAction[]
  runId?: string
  partial?: boolean
  scope?: AiResponseScope
}

export interface LegacyAiResponse {
  role?: 'ai'
  text?: string | null
  sql?: string | null
}

export interface AdaptLegacyAiResponseOptions {
  intent?: AiResponseIntent
  executionPolicy?: AiExecutionPolicy
  dialect?: string
  actions?: AiResponseAction[]
  runId?: string
  partial?: boolean
}

/** SQL 方言标签统一成通用 `sql` 围栏，兼容现有只识别 `lang === 'sql'` 的 UI。 */
const SQL_FENCE_LANGUAGES: ReadonlySet<string> = new Set([
  'sql',
  'mysql',
  'mariadb',
  'tidb',
  'oceanbase',
  'postgres',
  'postgresql',
  'pgsql',
  'oracle',
  'plsql',
  'sqlserver',
  'mssql',
  'tsql',
  'sqlite',
  'clickhouse',
  'duckdb',
  'db2',
  'h2',
  'dm',
  'dameng'
])

export function isSqlFenceLanguage(value: unknown): value is string {
  return typeof value === 'string' && SQL_FENCE_LANGUAGES.has(value.trim().toLowerCase())
}

/**
 * 把 Markdown 中已明确标注为 SQL 方言的 fenced code block 统一为 `sql`。
 * 未知语言和无语言围栏保持原样，避免把普通代码误判成 SQL。
 */
export function normalizeSqlDialectFences(markdown: string): string {
  return markdown.replace(
    /(^|\r?\n)([\t ]*)(`{3,}|~{3,})[\t ]*([a-zA-Z0-9_.+-]+)[\t ]*(?=\r?\n|$)/g,
    (whole, lineStart: string, indent: string, fence: string, language: string) =>
      isSqlFenceLanguage(language) ? `${lineStart}${indent}${fence}sql` : whole
  )
}

export interface AiExtractedSqlFence {
  sql: string
  dialect: string
}

/**
 * 从叙述中提取明确标注 SQL 方言的完整 fenced block。
 * 未闭合、无语言或未知语言围栏原样保留，避免流式半包和普通代码被误判。
 */
export function extractSqlFencesFromNarrative(markdown: string): {
  narrative: string
  sqlBlocks: AiExtractedSqlFence[]
} {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n')
  const narrativeLines: string[] = []
  const sqlBlocks: AiExtractedSqlFence[] = []
  for (let index = 0; index < lines.length; index += 1) {
    const opening = lines[index].match(/^[\t ]*(`{3,}|~{3,})[\t ]*([a-zA-Z0-9_.+-]+)[\t ]*$/)
    if (!opening || !isSqlFenceLanguage(opening[2])) {
      narrativeLines.push(lines[index])
      continue
    }
    const fence = opening[1]
    let closingIndex = -1
    for (let candidate = index + 1; candidate < lines.length; candidate += 1) {
      const closing = lines[candidate].trim().match(/^(`{3,}|~{3,})$/)
      if (closing && closing[1][0] === fence[0] && closing[1].length >= fence.length) {
        closingIndex = candidate
        break
      }
    }
    if (closingIndex < 0) {
      narrativeLines.push(lines[index])
      continue
    }
    const sql = lines.slice(index + 1, closingIndex).join('\n').trim()
    if (sql) sqlBlocks.push({ sql, dialect: opening[2].trim().toLowerCase() })
    index = closingIndex
  }
  return {
    narrative: narrativeLines.join('\n').replace(/\n{3,}/g, '\n\n').trim(),
    sqlBlocks
  }
}

/**
 * 去掉包裹整段 SQL 的 Markdown 围栏。只接受无语言或已知 SQL 方言，未知语言不动。
 */
export function unwrapSqlFence(value: string): string {
  const trimmed = value.trim()
  const match = trimmed.match(/^(`{3,}|~{3,})[\t ]*([^\r\n]*)\r?\n([\s\S]*?)\r?\n?\1[\t ]*$/)
  if (!match) return trimmed
  const language = match[2].trim()
  if (language && !isSqlFenceLanguage(language)) return trimmed
  return match[3].trim()
}

/**
 * 把旧 `text/sql` 消息转换为统一文档。
 *
 * - 显式 `sql` 优先；只有 fenced SQL 文本时也能识别。
 * - `text` 与 SQL 相同（含围栏形态）时不生成重复 narrative。
 * - 默认执行策略为 `none`，旧消息不会因为升级协议而自动执行。
 */
export function adaptLegacyAiResponse(
  legacy: LegacyAiResponse | string,
  options: AdaptLegacyAiResponseOptions = {}
): AiResponseDocument {
  const rawText = typeof legacy === 'string' ? legacy : legacy.text ?? ''
  const rawSql = typeof legacy === 'string' ? '' : legacy.sql ?? ''
  const text = rawText.trim()
  const explicitSql = rawSql.trim() ? unwrapSqlFence(rawSql) : ''
  const textAsSql = text ? unwrapSqlFence(text) : ''
  const textIsFencedSql = Boolean(text && textAsSql !== text)
  const sql = explicitSql || (textIsFencedSql ? textAsSql : '')
  const blocks: AiResponseBlock[] = []

  if (text && (!sql || textAsSql !== sql)) {
    blocks.push({ id: 'legacy-narrative', type: 'narrative', markdown: normalizeSqlDialectFences(text) })
  }
  if (sql) {
    blocks.push({
      id: 'legacy-sql',
      type: 'sql',
      sql,
      dialect: options.dialect,
      statementType: 'unknown'
    })
  }

  const document: AiResponseDocument = {
    version: AI_RESPONSE_VERSION,
    role: 'ai',
    intent: options.intent ?? (sql ? 'compose-sql' : 'answer'),
    executionPolicy: options.executionPolicy ?? { mode: 'none' },
    blocks
  }
  if (options.actions?.length) document.actions = sanitizeAiResponseActions(options.actions)
  if (options.runId) document.runId = options.runId
  if (options.partial !== undefined) document.partial = options.partial
  return document
}

export interface AiResponsePersistenceOptions {
  maxBlocks?: number
  maxTextLength?: number
  maxItemsPerBlock?: number
  maxResultRows?: number
  maxResultColumns?: number
  maxActions?: number
  maxValueDepth?: number
}

export const DEFAULT_AI_RESPONSE_PERSISTENCE_OPTIONS: Required<AiResponsePersistenceOptions> = {
  maxBlocks: 24,
  maxTextLength: 8000,
  maxItemsPerBlock: 100,
  maxResultRows: 20,
  maxResultColumns: 100,
  maxActions: 12,
  maxValueDepth: 4
}

function normalizeLimit(value: number | undefined, fallback: number): number {
  if (value === undefined || !Number.isFinite(value)) return fallback
  return Math.max(0, Math.floor(value))
}

function resolvePersistenceOptions(
  options: AiResponsePersistenceOptions
): Required<AiResponsePersistenceOptions> {
  const defaults = DEFAULT_AI_RESPONSE_PERSISTENCE_OPTIONS
  return {
    maxBlocks: normalizeLimit(options.maxBlocks, defaults.maxBlocks),
    maxTextLength: normalizeLimit(options.maxTextLength, defaults.maxTextLength),
    maxItemsPerBlock: normalizeLimit(options.maxItemsPerBlock, defaults.maxItemsPerBlock),
    maxResultRows: normalizeLimit(options.maxResultRows, defaults.maxResultRows),
    maxResultColumns: normalizeLimit(options.maxResultColumns, defaults.maxResultColumns),
    maxActions: normalizeLimit(options.maxActions, defaults.maxActions),
    maxValueDepth: normalizeLimit(options.maxValueDepth, defaults.maxValueDepth)
  }
}

export function sanitizeAiPersistenceText(text: string): string {
  const sanitized = sanitizeDiagnosticText(String(text || ''))
  return sanitized.replace(/\bjdbc:[^\s<>"'`]+/gi, 'jdbc:***')
}

function clip(value: string | undefined, maxLength: number): string | undefined {
  if (value === undefined) return undefined
  const sanitized = sanitizeAiPersistenceText(value)
  return sanitized.length <= maxLength ? sanitized : `${sanitized.slice(0, maxLength)}…`
}

function clipList(values: string[] | undefined, maxItems: number, maxTextLength: number): string[] | undefined {
  return values?.slice(0, maxItems).map(value => clip(value, maxTextLength) ?? '')
}

/** 运行时也执行 action allowlist，防止服务端或旧缓存通过类型断言塞入未知命令。 */
export function sanitizeAiResponseActions(
  actions: readonly unknown[],
  options: Pick<Required<AiResponsePersistenceOptions>, 'maxActions' | 'maxTextLength'> = {
    maxActions: DEFAULT_AI_RESPONSE_PERSISTENCE_OPTIONS.maxActions,
    maxTextLength: DEFAULT_AI_RESPONSE_PERSISTENCE_OPTIONS.maxTextLength
  }
): AiResponseAction[] {
  const sanitized: AiResponseAction[] = []
  for (const raw of actions) {
    if (sanitized.length >= options.maxActions) break
    if (!raw || typeof raw !== 'object') continue
    const action = raw as Partial<AiResponseAction>
    if (!isAiResponseActionId(action.id) || typeof action.label !== 'string') continue
    sanitized.push({
      id: action.id,
      label: clip(action.label, options.maxTextLength) ?? '',
      ...(typeof action.targetBlockId === 'string'
        ? { targetBlockId: clip(action.targetBlockId, options.maxTextLength) }
        : {}),
      ...(typeof action.value === 'string' ? { value: clip(action.value, options.maxTextLength) } : {}),
      ...(typeof action.disabled === 'boolean' ? { disabled: action.disabled } : {})
    })
  }
  return sanitized
}

function trimBlock(
  block: AiResponseBlock,
  config: Required<AiResponsePersistenceOptions>
): AiResponseBlock {
  switch (block.type) {
    case 'narrative':
      return { ...block, markdown: clip(block.markdown, config.maxTextLength) ?? '' }
    case 'object-list': {
      const wasTrimmed = block.items.length > config.maxItemsPerBlock
      return {
        ...block,
        title: clip(block.title, config.maxTextLength),
        items: block.items.slice(0, config.maxItemsPerBlock).map(item => ({
          ...item,
          name: clip(item.name, config.maxTextLength) ?? '',
          objectType: clip(item.objectType, config.maxTextLength) ?? '',
          database: clip(item.database, config.maxTextLength),
          schema: clip(item.schema, config.maxTextLength),
          description: clip(item.description, config.maxTextLength),
          status: clip(item.status, config.maxTextLength)
        })),
        truncated: block.truncated || wasTrimmed || undefined
      }
    }
    case 'sql':
      return {
        ...block,
        sql: clip(unwrapSqlFence(block.sql), config.maxTextLength) ?? '',
        dialect: clip(block.dialect, config.maxTextLength),
        title: clip(block.title, config.maxTextLength),
        explanation: clip(block.explanation, config.maxTextLength)
      }
    case 'result': {
      const rowsOmitted = block.rows.length > 0
      const columnsTrimmed = block.columns.length > config.maxResultColumns
      return {
        ...block,
        columns: block.columns.slice(0, config.maxResultColumns).map(column => ({
          ...column,
          key: clip(column.key, config.maxTextLength) ?? '',
          label: clip(column.label, config.maxTextLength),
          dataType: clip(column.dataType, config.maxTextLength)
        })),
        // 结果行仅供当前运行时展示，localStorage 只保留列与统计元数据。
        rows: [],
        summary: clip(block.summary, config.maxTextLength),
        truncated: block.truncated || rowsOmitted || columnsTrimmed || undefined
      }
    }
    case 'clarification':
      return {
        ...block,
        question: clip(block.question, config.maxTextLength) ?? '',
        context: clip(block.context, config.maxTextLength),
        originalPrompt: clip(block.originalPrompt, config.maxTextLength),
        options: block.options?.slice(0, config.maxItemsPerBlock).map(option => ({
          value: clip(option.value, config.maxTextLength) ?? '',
          label: clip(option.label, config.maxTextLength) ?? '',
          description: clip(option.description, config.maxTextLength)
        }))
      }
    case 'diagnosis':
      return {
        ...block,
        summary: clip(block.summary, config.maxTextLength) ?? '',
        cause: clip(block.cause, config.maxTextLength),
        errorCode: clip(block.errorCode, config.maxTextLength),
        evidence: clipList(block.evidence, config.maxItemsPerBlock, config.maxTextLength),
        recommendations: clipList(block.recommendations, config.maxItemsPerBlock, config.maxTextLength)
      }
    case 'write-review':
      return {
        ...block,
        summary: clip(block.summary, config.maxTextLength) ?? '',
        target: clip(block.target, config.maxTextLength),
        sqlBlockId: clip(block.sqlBlockId, config.maxTextLength),
        warnings: clipList(block.warnings, config.maxItemsPerBlock, config.maxTextLength)
      }
    case 'suggestions':
      return {
        ...block,
        title: clip(block.title, config.maxTextLength),
        items: block.items.slice(0, config.maxItemsPerBlock).map(item => ({
          title: clip(item.title, config.maxTextLength) ?? '',
          description: clip(item.description, config.maxTextLength),
          ...(item.action
            ? { action: sanitizeAiResponseActions([item.action], { maxActions: 1, maxTextLength: config.maxTextLength })[0] }
            : {})
        })).map(item => item.action ? item : { title: item.title, description: item.description })
      }
  }
}

/**
 * 生成适合 localStorage 的非破坏性副本：限制 block、列表、列与全部长文本，
 * 结果行完全不落盘，并统一脱敏、过滤未知 action。原文档不会被修改。
 */
export function trimAiResponseForPersistence(
  document: AiResponseDocument,
  options: AiResponsePersistenceOptions = {}
): AiResponseDocument {
  const config = resolvePersistenceOptions(options)
  const trimmed: AiResponseDocument = {
    ...document,
    blocks: document.blocks.slice(0, config.maxBlocks).map(block => trimBlock(block, config)),
    runId: clip(document.runId, config.maxTextLength),
    ...(document.scope
      ? {
          scope: {
            ...(typeof document.scope.connectionId === 'number' && Number.isFinite(document.scope.connectionId)
              ? { connectionId: document.scope.connectionId }
              : {}),
            ...(typeof document.scope.database === 'string' ? { database: clip(document.scope.database, config.maxTextLength) } : {}),
            ...(typeof document.scope.schemaName === 'string' ? { schemaName: clip(document.scope.schemaName, config.maxTextLength) } : {}),
            ...(typeof document.scope.dbType === 'string' ? { dbType: clip(document.scope.dbType, config.maxTextLength) } : {}),
            ...(typeof document.scope.workbenchTabId === 'string'
              ? { workbenchTabId: clip(document.scope.workbenchTabId, config.maxTextLength) }
              : {})
          }
        }
      : {})
  }
  const actions = sanitizeAiResponseActions(document.actions ?? [], {
    maxActions: config.maxActions,
    maxTextLength: config.maxTextLength
  })
  if (actions.length) trimmed.actions = actions
  else delete trimmed.actions
  return trimmed
}
