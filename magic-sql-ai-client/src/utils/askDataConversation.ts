/**
 * AI 问数（轻量 SQLBot）对话数据模型与纯逻辑。
 *
 * 一页之内的问答以 AskTurn 为单位持久化（不含结果行——结果行只存内存，
 * 刷新后由用户按持久化的 SQL 重新执行）。多轮上下文由前端拼进既有
 * generate-sql 请求的 description 前缀，后端无感。
 */

export type AskChartMode = 'bar' | 'column' | 'line' | 'pie' | 'table'

export type AskTurnStatus = 'running' | 'done' | 'error'

export interface AskTurnAnalysis {
  overview: string
  findings: string
  anomalies: string
  visualizationSuggestions: string
  rawResponse: string
}

export interface AskTurnForecastPoint {
  label: string
  value: number
  displayValue: string
  predicted: boolean
}

export interface AskTurnForecast {
  slope: number
  intercept: number
  r2: number
  confidence: number
  direction: 'up' | 'down' | 'flat'
  points: AskTurnForecastPoint[]
  ok: boolean
  reason?: 'insufficient-data' | 'no-variance'
}

/** 单轮问答的可持久化部分。结果行（SqlResult）刻意不在这里。 */
export interface AskTurn {
  id: string
  question: string
  sql?: string
  explanation?: string
  answer?: string
  analysis?: AskTurnAnalysis
  forecast?: AskTurnForecast
  analysisLoading?: boolean
  followUps: string[]
  chartSuggestion?: string
  chartMode?: AskChartMode
  /** 用户手动切过图表后，chartSuggestion 不再覆盖 chartMode。 */
  chartModeLocked?: boolean
  status: AskTurnStatus
  error?: string
  elapsedMs?: number
  /** 自动修复重试成功：展示原因与原始 SQL 对比。 */
  autoFixed?: boolean
  autoFixReason?: string
  originalSql?: string
  /** 自动修复仍失败时回退的修复建议卡。 */
  repairFixedSql?: string
  repairReason?: string
  answerMeta?: {
    usedTables: string[]
    usedColumns: string[]
    rowCount: number
    sampleRange: string
    aiElapsedMs: number
    confidence: string
  }
  createdAt: number
}

/** 多轮上下文里单条 SQL 的长度上限，超出的部分以省略号截断。 */
export const CONVERSATION_SQL_MAX_LENGTH = 500

/** 拼进请求的多轮上下文默认只取最近 4 轮已完成问答。 */
export const CONVERSATION_MAX_TURNS = 4

let turnIdSeq = 0

export function createAskTurn(question: string): AskTurn {
  turnIdSeq += 1
  return {
    id: `turn-${Date.now().toString(36)}-${turnIdSeq.toString(36)}`,
    question,
    followUps: [],
    status: 'running',
    createdAt: Date.now()
  }
}

function truncateSql(sql: string): string {
  if (sql.length <= CONVERSATION_SQL_MAX_LENGTH) return sql
  return `${sql.slice(0, CONVERSATION_SQL_MAX_LENGTH)}…`
}

/**
 * 取最近 maxTurns 轮已完成且有 SQL 的 turn，拼成 SQLBot 式上下文块。
 * 顺序保持时间正序（旧 → 新），方便模型按轮次理解；无可用轮次时返回空串。
 */
export function buildConversationContext(turns: AskTurn[], maxTurns = CONVERSATION_MAX_TURNS): string {
  const usable = turns.filter(turn => turn.status === 'done' && Boolean(turn.sql))
  if (!usable.length) return ''
  const recent = usable.slice(-maxTurns)
  const lines = ['前几轮对话:']
  recent.forEach((turn, index) => {
    lines.push(`Q${index + 1}: ${turn.question}`)
    lines.push(`SQL${index + 1}: ${truncateSql(turn.sql || '')}`)
  })
  return lines.join('\n')
}

const CHART_MODE_RULES: Array<[RegExp, AskChartMode]> = [
  [/折线|趋势|走势/, 'line'],
  [/占比|构成|饼/, 'pie'],
  [/柱状|对比|排名/, 'column'],
  [/表格|明细/, 'table']
]

/**
 * 把后端 chartSuggestion 文案映射到现有五种手写图表。
 * 无数值列时图表无从谈起，直接回退现有默认 bar；未命中关键词同样回退 bar。
 */
export function resolveChartMode(suggestion: string | undefined, hasNumeric: boolean): AskChartMode {
  if (!hasNumeric) return 'bar'
  const text = String(suggestion || '')
  if (text) {
    for (const [pattern, mode] of CHART_MODE_RULES) {
      if (pattern.test(text)) return mode
    }
  }
  return 'bar'
}

export function appendTurn(turns: AskTurn[], turn: AskTurn): AskTurn[] {
  return [...turns, turn]
}

/** 落盘前收敛：进行中的 turn 不可能跨刷新存活，统一记为 error。 */
export function toPersistableTurns(turns: AskTurn[]): AskTurn[] {
  return turns.map(turn => turn.status === 'running'
    ? { ...turn, status: 'error' as AskTurnStatus, error: turn.error || '会话已刷新，本轮执行中断' }
    : turn)
}

export function serializeTurns(turns: AskTurn[]): string {
  return JSON.stringify(toPersistableTurns(turns))
}

/** 读取时容错优先：任何脏数据都退回空会话，绝不让用户丢整个列表。 */
export function deserializeTurns(raw: unknown): AskTurn[] {
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter((item): item is Partial<AskTurn> & Record<string, unknown> => Boolean(item) && typeof item === 'object')
      .map(item => ({
        id: typeof item.id === 'string' && item.id ? item.id : createAskTurn('').id,
        question: typeof item.question === 'string' ? item.question : '',
        sql: typeof item.sql === 'string' ? item.sql : undefined,
        explanation: typeof item.explanation === 'string' ? item.explanation : undefined,
        answer: typeof item.answer === 'string' ? item.answer : undefined,
        analysis: isAskTurnAnalysis(item.analysis) ? item.analysis : undefined,
        forecast: isAskTurnForecast(item.forecast) ? item.forecast : undefined,
        analysisLoading: false,
        followUps: Array.isArray(item.followUps) ? item.followUps.filter(v => typeof v === 'string') : [],
        chartSuggestion: typeof item.chartSuggestion === 'string' ? item.chartSuggestion : undefined,
        chartMode: isAskChartMode(item.chartMode) ? item.chartMode : undefined,
        chartModeLocked: item.chartModeLocked === true,
        status: item.status === 'done' || item.status === 'error' ? item.status : 'error',
        error: typeof item.error === 'string' ? item.error : (item.status === 'done' ? undefined : (item.error ? String(item.error) : undefined)),
        elapsedMs: typeof item.elapsedMs === 'number' ? item.elapsedMs : undefined,
        autoFixed: item.autoFixed === true,
        autoFixReason: typeof item.autoFixReason === 'string' ? item.autoFixReason : undefined,
        originalSql: typeof item.originalSql === 'string' ? item.originalSql : undefined,
        repairFixedSql: typeof item.repairFixedSql === 'string' ? item.repairFixedSql : undefined,
        repairReason: typeof item.repairReason === 'string' ? item.repairReason : undefined,
        answerMeta: item.answerMeta && typeof item.answerMeta === 'object' ? item.answerMeta as AskTurn['answerMeta'] : undefined,
        createdAt: typeof item.createdAt === 'number' ? item.createdAt : Date.now()
      }))
      .filter(turn => turn.question || turn.sql)
  } catch {
    return []
  }
}

function isAskChartMode(value: unknown): value is AskChartMode {
  return value === 'bar' || value === 'column' || value === 'line' || value === 'pie' || value === 'table'
}

function isAskTurnAnalysis(value: unknown): value is AskTurnAnalysis {
  if (!value || typeof value !== 'object') return false
  const analysis = value as Record<string, unknown>
  return ['overview', 'findings', 'anomalies', 'visualizationSuggestions', 'rawResponse']
    .every(key => typeof analysis[key] === 'string')
}

function isAskTurnForecast(value: unknown): value is AskTurnForecast {
  if (!value || typeof value !== 'object') return false
  const forecast = value as Record<string, unknown>
  return typeof forecast.slope === 'number'
    && typeof forecast.intercept === 'number'
    && typeof forecast.r2 === 'number'
    && typeof forecast.confidence === 'number'
    && (forecast.direction === 'up' || forecast.direction === 'down' || forecast.direction === 'flat')
    && Array.isArray(forecast.points)
    && typeof forecast.ok === 'boolean'
}
