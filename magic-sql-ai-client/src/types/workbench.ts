/** 工作台共享类型 */

import type { TotalState } from '../api/sql'

export type { TotalState }

export interface TablePreviewColumn {
  prop: string
  label: string
  width?: number
  minWidth?: number
  /** 列数据类型，用于单元格编辑器选择 */
  dataType?: string
  jdbcType?: number
  typeName?: string
}

export type WorkbenchResultKind = 'grid' | 'code'

export type WorkbenchResultViewType = 'data' | 'meta' | 'dbObject'

export type WorkbenchResultDataKind = 'relational' | 'mongo' | 'redis' | 'nosql'

export type ResultQueryMode = 'current-page' | 'database'

export interface ResultDatabaseFilter {
  id: string
  column: string
  operator: import('../api/sql').ResultQueryOperator
  conjunction: 'AND' | 'OR'
  value?: unknown
  endValue?: unknown
  values?: unknown[]
}

export interface ResultDatabaseSort {
  column: string
  direction: 'ASC' | 'DESC'
}

export interface ResultQueryContext {
  mode: ResultQueryMode
  baseSql: string
  filters: ResultDatabaseFilter[]
  sorts: ResultDatabaseSort[]
  filteredSql?: string
  sortedSql?: string
  pageSql?: string
  previewSql?: string
  supported?: boolean
  reason?: string
}

export type WorkbenchTableMetaKey = 'columns' | 'indexes' | 'foreign keys' | 'partitions'

export interface WorkbenchBatchItem {
  index: number
  sql: string
  sqlType: string
  updateCount?: number
  success: boolean
  message?: string
  columns?: string[]
  data?: Record<string, unknown>[]
  rowCount?: number
  truncated?: boolean
  maxRows?: number
}

export interface WorkbenchBrowserResult {
  breadcrumb: string
  subtitle?: string
  truncated?: boolean
  maxRows?: number
  kind: WorkbenchResultKind
  viewType?: WorkbenchResultViewType
  dataKind?: WorkbenchResultDataKind
  dbName?: string
  tableKey?: string
  metaKey?: WorkbenchTableMetaKey
  objectKind?: 'view' | 'function' | 'procedure' | 'trigger' | 'query'
  objectName?: string
  columns: TablePreviewColumn[]
  rows: Record<string, unknown>[]
  code?: string
  /**
   * 服务端分页：总行数（含未加载的行）。
   * 允许为空 —— 第一页不等 COUNT，未知时看 `totalState`，不要用 0 当未知。
   */
  totalRows?: number
  /** 总数状态：unknown / calculating / exact / estimated */
  totalState?: TotalState
  /** 统计总数失败（区别于用户主动取消统计），结果栏据此显示可重试提示 */
  countFailed?: boolean
  /** 正在进行的统计执行标识，用于单独取消统计和丢弃过期统计响应 */
  countExecutionId?: string
  /** 是否为服务端分页模式 */
  serverPaginated?: boolean
  /**
   * 服务端分页：已加载行数的高水位（历次翻页里 offset + 本页行数 的最大值）。
   * 总数未知时分页器 total 用「高水位 + 1」，翻回前面的页页码不会回缩；
   * 不能用「当前页偏移 + 当前页行数」，那在回翻时会把分页器 total 算小。
   */
  loadedHighWater?: number
  /** 服务端分页：当前使用的SQL（翻页时重新执行） */
  paginationSql?: string
  /** 当前页/数据库筛选排序的分层查询上下文，随当前结果保留。 */
  queryContext?: ResultQueryContext
  /** 当前结果集来源的表名（用于DML生成） */
  tableName?: string
  /** 导出时使用的数据库方言，避免切换连接后引用符错乱 */
  dbType?: string
  /** 导出 INSERT 时的 database/schema/table 限定名 */
  exportQualifiedName?: string[]
  /** 主键列名列表（用于DML生成WHERE子句） */
  primaryKeyColumns?: string[]
  /** 列元数据（nullable、maxLength、autoIncrement 等，用于提交前校验） */
  columnMeta?: Record<string, { nullable?: boolean; maxLength?: number; dataType?: string; comment?: string; autoIncrement?: boolean }>
  /** 结果集只读（SHOW/DESC/EXPLAIN 等非表数据不可编辑） */
  readOnly?: boolean
  /** 批量执行明细（多条 SQL 时返回） */
  batchItems?: WorkbenchBatchItem[]
  /** 是否存在执行错误（部分失败时返回） */
  hasErrors?: boolean
  /**
   * 后端判定的语句类型（QUERY / INSERT / UPDATE / DDL …）。
   * `batchResults.ts` 的三个分支都会写它，`OutputPanel.vue` 的结果集页签在没有
   * subtitle 时拿它当标签文案。之前靠 `as WorkbenchBrowserResult` 断言绕过声明，
   * 读侧只能 any，写侧拼错字段名也不会报错。
   */
  sqlType?: string
}

/** 多语句脚本里每条语句的执行反馈（结果栏「消息」页签） */
export interface ExecutionMessage {
  index: number
  sql: string
  sqlType: string
  success: boolean
  message: string
  updateCount?: number
  rowCount?: number
}

/** 一次执行的终态；`running` 是它的中间态 */
export type SqlRunStatus = 'running' | 'success' | 'error' | 'cancelled' | 'timed_out'

/**
 * 结果标签自己的 UI 快照。
 *
 * 分页 / 搜索 / 排序都是「这一份结果」的属性而不是 tab 的属性：切回上一次执行时
 * 如果沿用当前标签的第 3 页，用户看到的会是另一个结果集的页码。
 */
export interface ResultRunUiState {
  resultPage: number
  resultPageSize: number
  resultSearch: string
  resultSort: { prop: string; order: 'ascending' | 'descending' } | null
  activeResultTab: string
  dataViewMode: 'grid' | 'tree' | 'json' | 'form'
  showDataTab: boolean
  showTableListTab: boolean
}

/**
 * 一次 SQL 执行的结果归档。
 *
 * 一次执行 = 一个 run；多语句脚本的「结果 1/2/3」留在同一个 run 的 `resultSets` 里，
 * 不各自开标签。归档只活在内存里（`PersistedTab` 不含它），刷新后不恢复。
 */
export interface QueryResultRun {
  id: string
  /** 展示用序号，只增不减：关掉中间的结果不会让后面的标签改名 */
  sequence: number
  title: string
  /** 本次执行的后端标识；迟到的旧响应靠它被丢弃 */
  executionId?: string
  sql: string
  /** 单行 SQL 摘要，供标签 tooltip 使用 */
  sqlPreview: string
  database?: string
  startedAt: number
  finishedAt?: number
  status: SqlRunStatus
  elapsedMs?: number
  rowCount?: number
  result?: WorkbenchBrowserResult
  resultSets: WorkbenchBrowserResult[]
  activeResultSetIndex: number
  executionMessages: ExecutionMessage[]
  error?: string
  ui?: ResultRunUiState
  /** 固定的结果不参与 LRU 淘汰，也不被「关闭其他」带走 */
  pinned?: boolean
  /** 正在导出 / 编辑提交中；与固定同样受淘汰保护 */
  busy?: boolean
}

/** Monaco / 编辑器 SQL 补全：库名、表名、列名与程序对象 */
export interface SqlHintTable {
  name: string
  columns: string[]
}

export interface SqlHintRoutine {
  name: string
  schemaName?: string
  kind: 'procedure' | 'function'
  /** 可展示的调用签名；未知时不伪造空括号 */
  signature?: string
  packageName?: string
}

export interface SqlHintRoutineScope {
  routines: SqlHintRoutine[]
  /** Oracle Package 名；成员继续按 Package 懒加载 */
  packages: string[]
}

export interface SqlHintSchema {
  databases: string[]
  tables: SqlHintTable[]
}
