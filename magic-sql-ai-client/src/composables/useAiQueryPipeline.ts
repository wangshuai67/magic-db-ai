import type { AiSqlGenerateParams } from '../api/ai'
import type { SqlResult } from '../api/sql'
import type { AiContextSnapshot } from '../types/ai-context'

export const DEFAULT_AI_QUERY_MAX_ROWS = 200
export const DEFAULT_AI_QUERY_SAMPLE_ROWS = 20

export interface AiQueryRequestContextInput {
  dataSourceId: number
  question: string
  databaseName?: string
  schemaContext?: string
  dbType?: string
  selectedTableName?: string
  followUp?: boolean
  previousQuestion?: string
  previousSql?: string
  maxResultRows?: number
}

export interface AiQueryExecutionSnapshotInput {
  dataSourceId: number
  databaseName?: string
  schemaName?: string
  dbType?: string
  executedSql: string
  question: string
  tableName?: string
  result: SqlResult
  connectionLabel: string
  elapsedMs: number
  maxSampleRows?: number
}

export type AiQueryExecutionErrorKind =
  | 'cancelled'
  | 'timeout'
  | 'permission'
  | 'connection'
  | 'syntax'
  | 'object-not-found'
  | 'unknown'

export interface AiQueryExecutionError {
  kind: AiQueryExecutionErrorKind
  message: string
}

export interface AiQueryRequestGeneration {
  readonly signal: AbortSignal
  isCurrent: () => boolean
  finish: () => boolean
}

export interface AiQueryScope {
  readonly dataSourceId: number
  readonly databaseName: string
  readonly schemaName: string
  readonly dbType: string
  readonly selectedTableName: string
  readonly connectionLabel: string
  readonly schemaContext: string
}

/** 捕获一次问数的完整作用域；后续 UI 切换不能改变已提交请求。 */
export function freezeAiQueryScope(input: Omit<AiQueryScope, 'schemaContext'> & { schemaContext?: string }): Readonly<AiQueryScope> {
  return Object.freeze({
    dataSourceId: input.dataSourceId,
    databaseName: input.databaseName,
    schemaName: input.schemaName,
    dbType: input.dbType,
    selectedTableName: input.selectedTableName,
    connectionLabel: input.connectionLabel,
    schemaContext: input.schemaContext ?? ''
  })
}

/** 为数据库/schema 等列表加载提供独立序号，迟到响应只能丢弃，不能覆盖新作用域。 */
export function createLatestAsyncRequestGuard() {
  let sequence = 0
  return {
    start() {
      const id = ++sequence
      return { id, isCurrent: () => id === sequence }
    },
    invalidate() {
      sequence += 1
    }
  }
}

/**
 * 为 AskData 串行请求分配 generation；旧请求只能结束自己的 generation，
 * 不能清理或提交后来启动的请求。
 */
export function createAiQueryRequestLifecycle() {
  let generation = 0
  let activeController: AbortController | null = null

  return {
    start(): AiQueryRequestGeneration {
      activeController?.abort()
      const requestGeneration = ++generation
      const controller = new AbortController()
      activeController = controller
      const isCurrent = () => generation === requestGeneration && activeController === controller

      return {
        signal: controller.signal,
        isCurrent,
        finish() {
          if (!isCurrent()) return false
          activeController = null
          return true
        }
      }
    },
    cancel() {
      generation += 1
      const controller = activeController
      activeController = null
      controller?.abort()
    }
  }
}

const READ_ONLY_ENTRY_PATTERN = /^(SELECT|WITH|SHOW|DESC|DESCRIBE|EXPLAIN|VALUES|TABLE)\b/i
const WRITE_KEYWORD_PATTERN = /\b(INSERT|UPDATE|DELETE|MERGE|UPSERT|DROP|TRUNCATE|ALTER|CREATE|REPLACE|GRANT|REVOKE|CALL|EXEC(?:UTE)?)\b/i
const LOCK_CLAUSE_PATTERN = /\bFOR\s+(?:(?:NO\s+)?KEY\s+)?(?:UPDATE|SHARE)\b|\bLOCK\s+IN\s+SHARE\s+MODE\b|\b(?:UPDLOCK|XLOCK|HOLDLOCK|TABLOCKX|SKIP\s+LOCKED|NOWAIT)\b/i
const SIDE_EFFECT_FUNCTION_PATTERN = /\b(?:NEXTVAL|SETVAL|SET_CONFIG|PG_SLEEP|PG_(?:TRY_)?ADVISORY_(?:XACT_)?(?:LOCK|UNLOCK)(?:_SHARED)?|PG_NOTIFY|PG_TERMINATE_BACKEND|PG_CANCEL_BACKEND|DBLINK_EXEC|LO_(?:IMPORT|EXPORT)|GET_LOCK|RELEASE_LOCK|SLEEP|BENCHMARK|XP_CMDSHELL|SYS_EXEC)\s*\(|\b(?:DBMS_LOCK|UTL_FILE)\s*\.\s*[A-Za-z_][\w$#]*\s*\(|\.\s*NEXTVAL\b|\bNEXT\s+VALUE\s+FOR\b/i

/**
 * AskData 只执行可证明为无副作用的单条查询。
 * 无法可靠识别的引号、注释或危险方言结构一律 fail-closed。
 */
export function isReadOnlySql(sql: string): boolean {
  const normalized = stripSqlCommentsAndLiterals(sql)
  if (normalized === null) return false
  const trimmed = normalized.trim()
  if (!trimmed) return false
  if (/;\s*\S/.test(trimmed)) return false
  if (!READ_ONLY_ENTRY_PATTERN.test(trimmed)) return false
  if (WRITE_KEYWORD_PATTERN.test(trimmed)) return false
  if (/\bINTO\b|\b(?:OUTFILE|DUMPFILE)\b/i.test(trimmed)) return false
  if (LOCK_CLAUSE_PATTERN.test(trimmed)) return false
  if (SIDE_EFFECT_FUNCTION_PATTERN.test(trimmed)) return false
  if (/:=|(?:^|[^\w])@[A-Za-z_$][\w$]*\s*=/i.test(trimmed)) return false
  return true
}

function stripSqlCommentsAndLiterals(sql: string): string | null {
  let output = ''
  let index = 0

  while (index < sql.length) {
    const char = sql[index]
    const next = sql[index + 1]

    if (char === '-' && next === '-') {
      output += '  '
      index += 2
      while (index < sql.length && sql[index] !== '\n' && sql[index] !== '\r') {
        output += ' '
        index += 1
      }
      continue
    }

    if (char === '/' && next === '*') {
      if (sql[index + 2] === '!' || /^M!/i.test(sql.slice(index + 2, index + 4))) return null
      output += '  '
      index += 2
      let closed = false
      while (index < sql.length) {
        if (sql[index] === '*' && sql[index + 1] === '/') {
          output += '  '
          index += 2
          closed = true
          break
        }
        output += /[\r\n]/.test(sql[index]) ? sql[index] : ' '
        index += 1
      }
      if (!closed) return null
      continue
    }

    if (char === "'" || char === '"' || char === '`') {
      const quote = char
      output += ' '
      index += 1
      let closed = false
      while (index < sql.length) {
        const current = sql[index]
        if (current === '\\') {
          output += ' '
          index += 1
          if (index < sql.length) {
            output += /[\r\n]/.test(sql[index]) ? sql[index] : ' '
            index += 1
          }
          continue
        }
        if (current === quote) {
          output += ' '
          index += 1
          if (sql[index] === quote) {
            output += ' '
            index += 1
            continue
          }
          closed = true
          break
        }
        output += /[\r\n]/.test(current) ? current : ' '
        index += 1
      }
      if (!closed) return null
      continue
    }

    if (char === '[') {
      output += ' '
      index += 1
      let closed = false
      while (index < sql.length) {
        if (sql[index] === ']') {
          output += ' '
          index += 1
          if (sql[index] === ']') {
            output += ' '
            index += 1
            continue
          }
          closed = true
          break
        }
        output += /[\r\n]/.test(sql[index]) ? sql[index] : ' '
        index += 1
      }
      if (!closed) return null
      continue
    }

    if (char === '$') {
      const marker = sql.slice(index).match(/^\$(?:[A-Za-z_][A-Za-z0-9_]*)?\$/)?.[0]
      if (marker) {
        const end = sql.indexOf(marker, index + marker.length)
        if (end < 0) return null
        const length = end + marker.length - index
        output += sql.slice(index, index + length).replace(/[^\r\n]/g, ' ')
        index += length
        continue
      }
    }

    output += char
    index += 1
  }

  return output
}

/** 组装生成 SQL 的稳定请求上下文，不包含网络调用和页面状态。 */
export function buildAiQueryRequestContext(input: AiQueryRequestContextInput): AiSqlGenerateParams {
  const tableScope = input.selectedTableName
    ? `\n\n当前用户选中的表：${input.selectedTableName}。请优先只基于该表回答，除非问题明确需要关联其他表。`
    : ''
  const followUpScope = input.followUp && input.previousSql
    ? `\n\n这是追问。上一次问题：${input.previousQuestion || ''}\n上一次 SQL：\n${input.previousSql}\n请继承上一次 SQL、结果字段和筛选条件来生成下一步只读查询。`
    : ''
  const maxResultRows = input.maxResultRows ?? DEFAULT_AI_QUERY_MAX_ROWS

  return {
    dataSourceId: input.dataSourceId,
    databaseName: input.databaseName,
    description: `${input.question}${tableScope}${followUpScope}\n\n要求：只生成用于查询数据的只读 SQL，必须限制最多 ${maxResultRows} 行。`,
    schemaContext: input.schemaContext,
    dbType: input.dbType,
    temperature: 0.1
  }
}

/** 将 SQL 执行结果规范化为 AI 问数快照，并在出页面前裁剪、脱敏样例。 */
export function normalizeAiQueryExecutionSnapshot(input: AiQueryExecutionSnapshotInput): AiContextSnapshot {
  const rows = input.result.data || []
  const maxSampleRows = input.maxSampleRows ?? DEFAULT_AI_QUERY_SAMPLE_ROWS
  const rowCount = input.result.totalRows ?? input.result.rowCount ?? rows.length
  const sampleRows = maskSensitiveRows(rows.slice(0, maxSampleRows))

  return {
    dataSourceId: input.dataSourceId,
    databaseName: input.databaseName,
    schemaName: input.schemaName,
    dbType: input.dbType,
    executedSql: input.executedSql,
    question: input.question,
    tableName: input.tableName,
    rowCount,
    columns: (input.result.columns || []).map(name => ({
      name,
      dataType: inferColumnType(rows, name)
    })),
    sampleRows,
    summary: [
      input.connectionLabel,
      `结果 ${rowCount} 行`,
      `样例 ${sampleRows.length} 行`,
      `SQL 耗时 ${input.elapsedMs} ms`
    ].filter(Boolean).join(' / ')
  }
}

/** 把不同请求库和数据库返回的错误归为 Workbench 可复用的稳定类别。 */
export function classifyAiQueryExecutionError(error: unknown): AiQueryExecutionError {
  const detail = readErrorDetail(error)
  const message = detail.message

  if (detail.name === 'AbortError'
    || detail.name === 'CanceledError'
    || detail.code === 'ERR_CANCELED'
    || /cancell?ed|abort/i.test(message)) {
    return { kind: 'cancelled', message }
  }
  if (/timeout|timed out|超时/i.test(message)) {
    return { kind: 'timeout', message }
  }
  if (detail.status === 401
    || detail.status === 403
    || /permission|forbidden|access denied|无权限|没有.*权限/i.test(message)) {
    return { kind: 'permission', message }
  }
  if (/communications link failure|connection refused|connection reset|could not connect|无法连接|连接失败/i.test(message)) {
    return { kind: 'connection', message }
  }
  if (/syntax error|sql syntax|parse error|语法错误|语法.*不正确/i.test(message)) {
    return { kind: 'syntax', message }
  }
  if (/table .* (?:does not exist|not found)|unknown column|invalid object name|relation .* does not exist|表.*不存在|字段.*不存在/i.test(message)) {
    return { kind: 'object-not-found', message }
  }
  return { kind: 'unknown', message }
}

function maskSensitiveRows(rows: Record<string, unknown>[]) {
  return rows.map(row => {
    const masked: Record<string, unknown> = {}
    for (const [key, value] of Object.entries(row)) {
      if (/(password|passwd|pwd|secret|token|api[_-]?key|phone|mobile|email|idcard|身份证|手机号|电话|邮箱|密钥|令牌)/i.test(key)) {
        masked[key] = maskValue(value)
      } else if (typeof value === 'string' && value.length > 160) {
        masked[key] = value.slice(0, 160) + '...'
      } else {
        masked[key] = value
      }
    }
    return masked
  })
}

function maskValue(value: unknown) {
  if (value === null || value === undefined) return value
  const text = String(value)
  if (text.length <= 4) return '****'
  return `${text.slice(0, 2)}****${text.slice(-2)}`
}

function inferColumnType(rows: Record<string, unknown>[], key: string) {
  const value = rows.find(row => row[key] !== null && row[key] !== undefined)?.[key]
  if (value === undefined) return undefined
  if (value instanceof Date) return 'date'
  return typeof value
}

function readErrorDetail(error: unknown) {
  if (typeof error === 'string') {
    return { message: error, name: '', code: '', status: undefined as number | undefined }
  }
  const detail = error as {
    message?: unknown
    name?: unknown
    code?: unknown
    status?: unknown
    response?: { status?: unknown; data?: { message?: unknown } }
  } | null
  return {
    message: String(detail?.message ?? detail?.response?.data?.message ?? ''),
    name: String(detail?.name ?? ''),
    code: String(detail?.code ?? ''),
    status: typeof detail?.status === 'number'
      ? detail.status
      : typeof detail?.response?.status === 'number'
        ? detail.response.status
        : undefined
  }
}
