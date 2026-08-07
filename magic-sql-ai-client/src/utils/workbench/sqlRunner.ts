import type { WorkbenchBrowserResult } from '../../types/workbench'
import { normalizeSqlRows } from './batchResults'
import { isEditableSelect } from './editableSelect'
import { executeSelectWithFallback } from './readOnlyFallback'
import { formatTotalLabel, resolvePageTotal } from './resultTotal'

export type RunMode = 'all' | 'current' | 'selection'

export interface RunSqlOpts {
  dataSourceId: number
  databaseName?: string
  schemaName?: string
  sql: string
  pageSize: number
  mode?: RunMode
  signal?: AbortSignal
  /** 本次执行标识，服务端用它注册 Statement 以支持真正的取消 */
  executionId?: string
  /** 服务端查询超时（秒） */
  timeoutSecs?: number
  /** JDBC fetchSize */
  fetchSize?: number
  /**
   * 目标库类型。只用于「结果集能不能改」的判定：NoSQL 直接判只读，
   * 各方言的引用标识符（反引号 / 双引号 / 方括号）也靠它区分。
   * 不传时退化为方言无关判定，行为与之前一致。
   */
  dbType?: string
}

export interface RunSqlOutcome {
  ok: boolean
  result: WorkbenchBrowserResult
  elapsedMs: number
  startedAt: number
  finishedAt: number
  rowCount: number
  error?: string
  truncated?: boolean
  maxRows?: number
  isQuery: boolean
  /** 服务端回显的执行标识，调用方用它丢弃过期响应 */
  executionId?: string
  /** 服务端终态：success / error / cancelled / timed_out */
  status?: string
}

/**
 * Pure-ish SQL execution helper. Calls /sql/execute, maps the response
 * into a WorkbenchBrowserResult and metadata. No reactive state, no UI side
 * effects — caller is responsible for storing the result wherever it makes
 * sense (per-tab ref, store, etc.) and showing toasts.
 */
export async function runSqlForTab(opts: RunSqlOpts): Promise<RunSqlOutcome> {
  const {
    dataSourceId, databaseName, schemaName, sql, pageSize, mode = 'all', signal,
    executionId, timeoutSecs, fetchSize, dbType
  } = opts
  const startedAt = Date.now()

  // 只读分页接口误判合法查询时回退到通用接口，见 readOnlyFallback 的说明。
  const { result: res } = await executeSelectWithFallback({
    dataSourceId,
    databaseName: databaseName || undefined,
    schemaName: schemaName || undefined,
    sql,
    offset: 0,
    limit: pageSize,
    executionId,
    timeoutSecs,
    fetchSize
  }, signal)

  const finishedAt = Date.now()
  const elapsedMs = Number(res.executionTime || 0) || finishedAt - startedAt

  if (!res.success) {
    const err = res.message || '执行失败'
    return {
      ok: false,
      result: {
        breadcrumb: '执行失败',
        subtitle: '后端返回错误',
        kind: 'code',
        viewType: 'data',
        columns: [],
        rows: [],
        code: err
      },
      elapsedMs,
      startedAt,
      finishedAt,
      rowCount: 0,
      error: err,
      isQuery: false,
      executionId: res.executionId,
      status: res.status
    }
  }

  const isQuery = String(res.sqlType || '').toUpperCase() === 'QUERY'

  if (isQuery) {
    const cols = (res.columns || []).map(c => ({ prop: String(c), label: String(c), minWidth: 120 }))
    // 后端 typed wrapper（{type, value, null}）和 Date 的归一化统一走 batchResults，
    // 免得这里和批次结果两套逻辑各自漂移。
    const rawRows = (res.data || []) as Record<string, unknown>[]
    const data = normalizeSqlRows(rawRows)
    const rowCount = Number(res.rowCount ?? rawRows.length ?? 0) || 0
    // 服务端分页看 offset/limit 是否回显，不能再看 totalRows —— 总数现在允许为空
    // （第一页不等 COUNT），拿它判断分页会把分页结果误判成非分页。
    const isServerPaginated = res.offset != null && res.limit != null
    const { totalRows, totalState } = resolvePageTotal(res, rowCount)
    const isReadOnly = !isEditableSelect(sql, dbType)
    const subtitle = isServerPaginated
      ? formatTotalLabel({ totalRows, totalState, loadedRows: rowCount })
      : res.truncated
        ? `返回 ${rowCount.toLocaleString('zh-CN')} 行,已按服务端上限 ${Number(res.maxRows || rowCount).toLocaleString('zh-CN')} 行截断`
        : `共 ${rowCount.toLocaleString('zh-CN')} 行`
    return {
      ok: true,
      result: {
        breadcrumb: mode === 'current' ? '当前语句结果' : mode === 'selection' ? '选中语句结果' : '查询结果',
        subtitle,
        truncated: Boolean(res.truncated),
        maxRows: res.maxRows,
        kind: 'grid',
        viewType: 'data',
        columns: cols,
        rows: data,
        totalRows,
        totalState,
        serverPaginated: isServerPaginated,
        paginationSql: sql,
        readOnly: isReadOnly
      },
      elapsedMs,
      startedAt,
      finishedAt,
      rowCount,
      truncated: Boolean(res.truncated),
      maxRows: res.maxRows,
      isQuery: true,
      executionId: res.executionId,
      status: res.status
    }
  }

  const updateCount = Number(res.updateCount ?? 0) || 0
  return {
    ok: true,
    result: {
      breadcrumb: '执行完成',
      subtitle: res.message || '执行成功',
      kind: 'code',
      viewType: 'data',
      columns: [],
      rows: [],
      code: res.message || '执行成功'
    },
    elapsedMs,
    startedAt,
    finishedAt,
    rowCount: updateCount,
    isQuery: false,
    executionId: res.executionId,
    status: res.status
  }
}

/**
 * 「结果集能不能改」的判定已统一到 `editableSelect.ts`。
 *
 * 这里原来有一份宽松版：不拦 `WITH` / `OVER(` / 表达式投影，于是
 * `SELECT COUNT(*) FROM users` 走 DataTab 判可编辑、走工作台判只读 —— 同一句 SQL
 * 两条路径两种结果。现在两边共用严格版，这里只做 re-export 保持导入路径不变。
 */
export { isEditableSelect } from './editableSelect'

/**
 * Returns true when a statement is "explainable" — used to decide whether to
 * fire EXPLAIN automatically after a successful run.
 */
export function isExplainable(sql: string): boolean {
  return /^\s*(SELECT|INSERT|UPDATE|DELETE|REPLACE|MERGE|WITH)\b/i.test(sql)
}
