import request from '../utils/request'

export interface SqlExecuteParams {
  dataSourceId: number
  databaseName?: string
  schemaName?: string
  sql: string
  maxRows?: number
  /** 服务端分页偏移量（从0开始） */
  offset?: number
  /** 服务端分页每页行数 */
  limit?: number
  /** 是否仅查询总行数 */
  countOnly?: boolean
  /** 批量执行时遇到错误是否停止后续语句 */
  stopOnError?: boolean
  /** 批量执行时是否使用事务包裹 */
  transactional?: boolean
  /** 本次执行的唯一标识，用于服务端取消和丢弃过期响应 */
  executionId?: string
  /** 服务端查询超时（秒），服务端会按 max-timeout-secs 收敛 */
  timeoutSecs?: number
  /** JDBC fetchSize，服务端会按 max-fetch-size 收敛 */
  fetchSize?: number
  /**
   * 是否在分页查询内同步统计总数。默认 false —— 第一页不等 COUNT，
   * 总数由 `countSqlRows` 单独统计。只有确实需要一次拿全的场景才传 true。
   */
  includeTotal?: boolean
}

/** 总数状态。`unknown` 与 `totalRows === 0`（空表）是两件事，不能混用。 */
export type TotalState = 'unknown' | 'calculating' | 'exact' | 'estimated'

export interface SqlColumnType {
  jdbcType?: number
  typeName?: string
}

export interface SqlBatchItem {
  index: number
  sql: string
  sqlType: string
  updateCount?: number
  success: boolean
  message?: string
  columns?: string[]
  columnTypes?: Record<string, SqlColumnType>
  data?: Record<string, any>[]
  rowCount?: number
  truncated?: boolean
  maxRows?: number
}

export interface SqlResult {
  success: boolean
  message: string
  columns: string[]
  columnTypes?: Record<string, SqlColumnType>
  data: Record<string, any>[]
  updateCount?: number
  rowCount?: number
  executionTime: number
  truncated?: boolean
  maxRows?: number
  sqlType: string
  /**
   * 服务端分页：总行数。允许缺省 —— 第一页不再等 COUNT，总数未知时后端不返回这个字段。
   * 要判断"总数是否已知"看 `totalState`，不要用 `totalRows === 0`（那是空表）。
   */
  totalRows?: number
  /** 总数状态：unknown / calculating / exact / estimated */
  totalState?: TotalState
  /** 当前页偏移量 */
  offset?: number
  /** 当前页行数限制 */
  limit?: number
  /** 批量执行明细（多条 SQL 时返回） */
  batchItems?: SqlBatchItem[]
  /** 是否存在执行错误（部分失败时返回） */
  hasErrors?: boolean
  /** 服务端回显的执行标识，用于丢弃过期响应 */
  executionId?: string
  /** 执行终态：success / error / cancelled / timed_out */
  status?: string
}

export type ResultQueryOperator =
  | 'EQ' | 'NE' | 'GT' | 'GTE' | 'LT' | 'LTE'
  | 'CONTAINS' | 'STARTS_WITH' | 'ENDS_WITH'
  | 'BETWEEN' | 'IN' | 'IS_NULL' | 'IS_NOT_NULL'

export interface ResultQueryFilter {
  column: string
  operator: ResultQueryOperator
  conjunction?: 'AND' | 'OR'
  value?: unknown
  endValue?: unknown
  values?: unknown[]
}

export interface ResultQuerySort {
  column: string
  direction: 'ASC' | 'DESC'
}

export interface ResultQueryParams {
  dataSourceId: number
  databaseName?: string
  schemaName?: string
  baseSql: string
  columns: string[]
  columnTypes?: Record<string, SqlColumnType>
  filters: ResultQueryFilter[]
  sorts: ResultQuerySort[]
  offset?: number
  limit?: number
  executionId?: string
  timeoutSecs?: number
  fetchSize?: number
}

export interface ResultQueryResponse {
  supported: boolean
  reason?: string
  baseSql: string
  filteredSql?: string
  sortedSql?: string
  pageSql?: string
  /** 只含 ? 占位符，服务端不回显筛选值。 */
  previewSql?: string
  result?: SqlResult
}

export interface ResultQueryCountResponse {
  supported: boolean
  reason?: string
  previewSql?: string
  result?: SqlCountResult
}

/** 工作台数据库级结构化筛选/排序，不复用通用 executeSelect 契约。 */
export function queryResultPage(params: ResultQueryParams, signal?: AbortSignal) {
  return request.post<ResultQueryResponse>('/sql/result-query/page', params, { signal })
}

/** 对结构化筛选结果独立统计总数。 */
export function countResultRows(params: ResultQueryParams, signal?: AbortSignal) {
  return request.post<ResultQueryCountResponse>('/sql/result-query/count', params, { signal })
}

export interface SqlHistoryItem {
  id: number
  dataSourceId: number
  dataSourceName?: string
  databaseName?: string
  sqlContent: string
  executionTime: number
  rowCount: number
  status: number
  errorMessage?: string
  createTime?: string
}

export function executeSql(params: SqlExecuteParams, signal?: AbortSignal) {
  return request.post<SqlResult>('/sql/execute', params, { signal })
}

export function executeSelect(params: SqlExecuteParams, signal?: AbortSignal) {
  return request.post<SqlResult>('/sql/execute/select', params, { signal })
}

export interface SqlCancelResult {
  executionId: string
  /** cancelled / pending / already_finished / unsupported / failed / not_found */
  status: string
  found: boolean
  cancelRequested: boolean
  message?: string
}

/**
 * 请求服务端取消一次正在执行的 SQL。
 *
 * 这里刻意不接受调用方的 AbortSignal：取消请求必须用一个全新的连接发出，
 * 复用已经 abort 的 controller 会让取消请求自己先被掐死，数据库那边的语句
 * 就永远收不到 cancel。
 */
export function cancelSqlExecution(executionId: string) {
  return request.post<SqlCancelResult>(`/sql/executions/${encodeURIComponent(executionId)}/cancel`)
}

export interface SqlCountResult {
  success: boolean
  message?: string
  /**
   * 服务端回显的统计执行标识，用于丢弃过期统计。
   * 声明为可选是为了兼容不回显该字段的老服务端（此时无法判过期，只能接受响应）。
   */
  executionId?: string
  /** 总行数；统计失败或被取消时缺省 */
  totalRows?: number
  totalState?: TotalState
  /** success / error / cancelled / timed_out */
  status?: string
  executionTime?: number
}

/**
 * 单独统计查询总行数。
 *
 * 和主查询分开发：COUNT 在大表上常比取第一页慢一到两个数量级，绑在一起就是让首屏
 * 等统计。统计有自己的 executionId，可以用 `cancelSqlExecution` 单独取消而不影响
 * 已经显示出来的结果。
 */
export function countSqlRows(params: SqlExecuteParams, signal?: AbortSignal) {
  return request.post<SqlCountResult>('/sql/count', params, { signal })
}

export function getSqlHistory(dataSourceId?: number, limit = 50) {
  return request.get<SqlHistoryItem[]>('/sql/history', {
    params: {
      dataSourceId,
      limit
    }
  })
}

export interface SqlHistorySearchParams {
  dataSourceId?: number
  databaseName?: string
  keyword?: string
  status?: number
  startTime?: string
  endTime?: string
  page?: number
  pageSize?: number
}

export interface SqlHistoryPageResult {
  records: SqlHistoryItem[]
  total: number
  page: number
  pageSize: number
}

export function searchSqlHistory(params: SqlHistorySearchParams) {
  return request.get<SqlHistoryPageResult>('/sql/history/search', { params })
}

export function explainSqlPlan(params: SqlExecuteParams) {
  return request.post<SqlResult>('/sql/explain', params)
}
