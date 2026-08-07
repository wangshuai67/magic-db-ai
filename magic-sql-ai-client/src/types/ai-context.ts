/**
 * AI 上下文快照 —— 统一的 AI 任务上下文结构
 *
 * 包含连接、库表、SQL、结果集、错误、执行计划等全量上下文，
 * 用于替代各处分散的上下文构建逻辑，为所有 AI 任务提供一致的结构化输入。
 *
 * 所有字段均为可选，具体 AI 任务根据需要从快照中提取所需字段。
 */

// ==================== 连接与数据库上下文 ====================

/** 数据源连接信息 */
export interface ConnectionContext {
  dataSourceId?: number
  databaseName?: string
  schemaName?: string
  dbType?: string
}

// ==================== SQL 编辑器上下文 ====================

/** SQL 编辑器上下文 */
export interface EditorContext {
  /** 当前编辑器中的完整 SQL 内容 */
  editorSql?: string
  /** 用户选中的 SQL 片段 */
  selectedSql?: string
  /** 自然语言描述（用于生成 SQL、设计表等） */
  description?: string
  /** 表结构上下文（如 CREATE TABLE 语句、字段列表等） */
  schemaContext?: string
}

// ==================== 执行结果上下文 ====================

/** 列统计信息 */
export interface ColumnStats {
  name: string
  dataType?: string
  min?: unknown
  max?: unknown
  avg?: number
  nullCount?: number
  distinctCount?: number
  topValues?: Record<string, unknown>[]
}

/** 执行结果上下文 */
export interface ResultContext {
  /** 最近一次执行的 SQL */
  executedSql?: string
  /** 执行错误信息 */
  errorMessage?: string
  /** 执行计划（EXPLAIN 结果） */
  explainPlan?: string
  /** 结果集总行数 */
  rowCount?: number
  /** 结果集列统计信息 */
  columns?: ColumnStats[]
  /** 结果集样例数据（默认不超过 20 行） */
  sampleRows?: Record<string, unknown>[]
}

// ==================== 表结构上下文 ====================

/** 表列信息 */
export interface TableColumn {
  name: string
  dataType?: string
  comment?: string
  nullable?: boolean
  primaryKey?: boolean
  defaultValue?: string
}

/** 表索引信息 */
export interface TableIndex {
  name: string
  columns: string[]
  unique?: boolean
  type?: string
}

/** 表结构上下文 */
export interface TableContext {
  /** 当前选中的表名 */
  tableName?: string
  /** 表列信息 */
  tableColumns?: TableColumn[]
  /** 表索引信息 */
  tableIndexes?: TableIndex[]
}

// ==================== 上下文模式 ====================

export type ContextMode = 'FULL' | 'STRUCTURE_ONLY'

// ==================== 统一快照 ====================

/**
 * AI 上下文快照 —— 统一结构
 *
 * 这是前后端共享的完整上下文结构，前端构建后可通过 API 传递给后端。
 */
export interface AiContextSnapshot {
  // 连接与数据库上下文
  dataSourceId?: number
  databaseName?: string
  schemaName?: string
  dbType?: string

  // SQL 编辑器上下文
  editorSql?: string
  selectedSql?: string
  description?: string
  schemaContext?: string

  // 执行结果上下文
  executedSql?: string
  errorMessage?: string
  explainPlan?: string
  rowCount?: number
  columns?: ColumnStats[]
  sampleRows?: Record<string, unknown>[]

  /**
   * 用户针对结果集提出的问题（仅 AI 结果集问数场景使用）。
   * 与 columns + executedSql 同时出现时，后端会路由到结果集问答任务（analyzeResult），
   * 而不是把问题当成"生成 SQL 的自然语言描述"。
   */
  question?: string

  // 表结构上下文
  tableName?: string
  tableColumns?: TableColumn[]
  tableIndexes?: TableIndex[]

  // 通用配置
  modelProvider?: string
  contextMode?: ContextMode
  /** 上下文摘要（用于前端展示） */
  summary?: string
}

// ==================== 构建工具 ====================

const DEFAULT_MAX_SAMPLE_ROWS = 20
const DEFAULT_MAX_FIELD_LENGTH = 128

export interface BuildAiContextOptions {
  /** 样例数据行数上限，默认 20 */
  maxSampleRows?: number
  /** 字段长度上限，默认 128 */
  maxFieldLength?: number
  /** 上下文模式，默认 FULL */
  contextMode?: ContextMode
  /** 模型提供商 */
  modelProvider?: string
}

/**
 * 构建 AI 上下文快照
 *
 * @param connection 连接上下文
 * @param editor 编辑器上下文
 * @param result 执行结果上下文
 * @param table 表结构上下文
 * @param options 构建选项
 * @returns 完整的 AI 上下文快照
 */
export function buildAiContextSnapshot(
  connection: ConnectionContext = {},
  editor: EditorContext = {},
  result: ResultContext = {},
  table: TableContext = {},
  options: BuildAiContextOptions = {}
): AiContextSnapshot {
  const {
    maxSampleRows = DEFAULT_MAX_SAMPLE_ROWS,
    maxFieldLength = DEFAULT_MAX_FIELD_LENGTH,
    contextMode = 'FULL'
  } = options

  // 处理样例数据：行数限制 + 字段截断
  let sampleRows = result.sampleRows
  if (sampleRows && sampleRows.length > 0) {
    sampleRows = sampleRows.slice(0, maxSampleRows).map(row => {
      const newRow: Record<string, unknown> = {}
      for (const [key, value] of Object.entries(row)) {
        if (typeof value === 'string' && value.length > maxFieldLength) {
          newRow[key] = value.substring(0, maxFieldLength) + '...'
        } else {
          newRow[key] = value
        }
      }
      return newRow
    })
  }

  // STRUCTURE_ONLY 模式下清空样例数据
  if (contextMode === 'STRUCTURE_ONLY') {
    sampleRows = undefined
  }

  const snapshot: AiContextSnapshot = {
    // 连接上下文
    dataSourceId: connection.dataSourceId,
    databaseName: connection.databaseName,
    schemaName: connection.schemaName,
    dbType: connection.dbType,

    // 编辑器上下文
    editorSql: editor.editorSql,
    selectedSql: editor.selectedSql,
    description: editor.description,
    schemaContext: editor.schemaContext,

    // 执行结果上下文
    executedSql: result.executedSql,
    errorMessage: result.errorMessage,
    explainPlan: result.explainPlan,
    rowCount: result.rowCount,
    columns: result.columns,
    sampleRows,

    // 表结构上下文
    tableName: table.tableName,
    tableColumns: table.tableColumns,
    tableIndexes: table.tableIndexes,

    // 通用配置
    modelProvider: options.modelProvider,
    contextMode,
  }

  snapshot.summary = buildSummary(snapshot)
  return snapshot
}

/**
 * 从现有 API 参数构建 AI 上下文快照（兼容现有调用方式）
 */
export function buildAiContextFromGenerateParams(
  params: { dataSourceId: number; databaseName?: string; description: string; schemaContext?: string; dbType?: string; modelProvider?: string }
): AiContextSnapshot {
  return buildAiContextSnapshot(
    { dataSourceId: params.dataSourceId, databaseName: params.databaseName, dbType: params.dbType },
    { description: params.description, schemaContext: params.schemaContext },
    {},
    {},
    { contextMode: 'FULL' }
  )
}

/**
 * 从修复参数构建 AI 上下文快照
 */
export function buildAiContextFromFixParams(
  params: { sql: string; errorMessage: string; dbType?: string; modelProvider?: string }
): AiContextSnapshot {
  return buildAiContextSnapshot(
    { dbType: params.dbType },
    { selectedSql: params.sql },
    { errorMessage: params.errorMessage },
    {},
    { contextMode: 'FULL' }
  )
}

/**
 * 从优化参数构建 AI 上下文快照
 */
export function buildAiContextFromOptimizeParams(
  params: { sql: string; dbType?: string; explainPlan?: string; modelProvider?: string }
): AiContextSnapshot {
  return buildAiContextSnapshot(
    { dbType: params.dbType },
    { selectedSql: params.sql },
    { explainPlan: params.explainPlan },
    {},
    { contextMode: 'FULL' }
  )
}

/**
 * 从分析结果参数构建 AI 上下文快照
 */
export function buildAiContextFromAnalyzeParams(
  params: { sql: string; dbType?: string; rowCount: number; columns: ColumnStats[]; modelProvider?: string }
): AiContextSnapshot {
  return buildAiContextSnapshot(
    { dbType: params.dbType },
    {},
    { executedSql: params.sql, rowCount: params.rowCount, columns: params.columns },
    {},
    { contextMode: 'FULL' }
  )
}

/**
 * 构建上下文摘要（用于前端展示）
 */
function buildSummary(snapshot: AiContextSnapshot): string {
  const parts: string[] = []

  if (snapshot.dbType) {
    parts.push(`数据库: ${snapshot.dbType}`)
  }
  if (snapshot.databaseName) {
    parts.push(`库: ${snapshot.databaseName}`)
  }
  if (snapshot.tableName) {
    parts.push(`表: ${snapshot.tableName}`)
  }

  const sql = snapshot.selectedSql || snapshot.executedSql
  if (sql) {
    const trimmed = sql.trim()
    parts.push(`SQL: ${trimmed.length > 30 ? trimmed.substring(0, 30) + '...' : trimmed}`)
  }

  if (snapshot.rowCount !== undefined) {
    parts.push(`结果: ${snapshot.rowCount} 行`)
  }
  if (snapshot.sampleRows && snapshot.sampleRows.length > 0) {
    parts.push(`样例: ${snapshot.sampleRows.length} 行`)
  }
  if (snapshot.errorMessage) {
    parts.push(`错误: ${snapshot.errorMessage.substring(0, Math.min(30, snapshot.errorMessage.length))}`)
  }
  if (snapshot.contextMode === 'STRUCTURE_ONLY') {
    parts.push('(仅结构信息)')
  }

  return parts.join(' | ')
}

/**
 * 获取上下文摘要的简短版本（用于 UI 标签）
 */
export function getShortSummary(snapshot: AiContextSnapshot): string {
  if (snapshot.summary) {
    return snapshot.summary
  }
  const parts: string[] = []
  if (snapshot.dbType) parts.push(snapshot.dbType)
  if (snapshot.tableName) parts.push(snapshot.tableName)
  if (snapshot.selectedSql) {
    const trimmed = snapshot.selectedSql.trim()
    parts.push(trimmed.length > 20 ? trimmed.substring(0, 20) + '...' : trimmed)
  }
  return parts.join(' · ') || '无上下文'
}
