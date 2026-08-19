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
  /** 阶段 4：当前页/数据库筛选排序的分层查询上下文，随结果运行一同归档。 */
  queryContext?: ResultQueryContext
  /** 当前结果集来源的表名（用于DML生成） */
  tableName?: string
  /** 导出时使用的数据库方言，避免切换连接后引用符错乱 */
  dbType?: string
  /** 导出 INSERT 时的 database/schema/table 限定名 */
  exportQualifiedName?: string[]
  /** 主键列名列表（用于DML生成WHERE子句） */
  primaryKeyColumns?: string[]
  /** 列元数据（nullable、maxLength 等，用于提交前校验） */
  columnMeta?: Record<string, { nullable?: boolean; maxLength?: number; dataType?: string; comment?: string }>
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

/**
 * 一次执行的终态。`running` 是前端本地态（请求还没回来），
 * 其余四个与后端 `SqlResultVO.status` 对齐。
 */
export type SqlRunStatus = 'running' | 'success' | 'error' | 'cancelled' | 'timed_out'

/**
 * 结果区随运行一起归档的 UI 片段。
 *
 * 分页/排序/搜索必须跟着运行走：归档下来的行是「某一页」的行，
 * 切回来时如果把页码重置成 1，页脚会和实际展示的数据对不上。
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
 * 一次执行 = 一个结果运行（result run）。
 *
 * 结果运行是「按执行归档」的一层，和多语句的「结果 1/2/3」是两个不同维度：
 * 一次执行里的多个结果集都放在同一个 run 的 `resultSets` 里，切换结果集不会新建 run。
 *
 * 只保存在内存里，不进 localStorage —— 结果集可能很大，持久化会拖慢整个 tab 的保存路径。
 */
export interface QueryResultRun {
  id: string
  /** 递增序号，用于生成标签标题并支持「关闭右侧结果」 */
  sequence: number
  /** 标签标题，默认 `结果 N` */
  title: string
  /** 服务端回显的执行标识，用于丢弃过期响应 */
  executionId?: string
  /** 本次执行的完整 SQL（仅内存，不持久化） */
  sql: string
  /** SQL 摘要，用于标签 tooltip */
  sqlPreview: string
  /** 执行时所在的数据库/schema，切换连接后 tooltip 仍能说明来源 */
  database?: string
  startedAt: number
  finishedAt?: number
  status: SqlRunStatus
  elapsedMs?: number
  rowCount?: number
  /** 当前展示的结果（单语句时就是全部） */
  result?: WorkbenchBrowserResult
  /** 多语句执行时的结果集列表；单结果时保持为空，与 tab 上的扁平字段语义一致 */
  resultSets: WorkbenchBrowserResult[]
  activeResultSetIndex: number
  executionMessages: ExecutionMessage[]
  error?: string
  /** 结果区 UI 快照（分页/排序/搜索/视图），切回该运行时一起恢复 */
  ui?: ResultRunUiState
  /** 用户固定的结果不参与 LRU 淘汰 */
  pinned?: boolean
  /** 正在导出/编辑中，不参与 LRU 淘汰 */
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
