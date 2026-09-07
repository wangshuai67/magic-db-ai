import type { SqlBatchItem, SqlResult } from '../../api/sql'
import type { WorkbenchBrowserResult } from '../../types/workbench'
import { extractEditableSelectTableName, isEditableSelect } from './editableSelect'
import { splitSqlScriptTexts } from './sqlScriptSplitter'

/**
 * 多语句批量执行的结果集构建。
 *
 * 从 `WorkbenchView.vue` 抽出来的纯函数 —— 它们原先是组件内的局部函数，
 * 不能 import 也就不能单测，而「多条查询 / 多条插入 / 有插入有查询」这三个
 * 场景全部经过它们，是执行主路径上最缺覆盖的一段。
 */

/** 服务端把 tinyint / boolean 之类包成 `{type, value}`，拆出裸值；Date 转成本地可读串。 */
export function normalizeSqlRowValue(v: unknown): unknown {
  if (v != null && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Date)
    && 'value' in (v as Record<string, unknown>) && 'type' in (v as Record<string, unknown>)) {
    return (v as Record<string, unknown>).value
  }
  if (v instanceof Date) return v.toISOString().replace('T', ' ').replace(/\.\d{3}Z$/, '')
  return v
}

export function normalizeSqlRows(rows: Record<string, unknown>[] = []): Record<string, unknown>[] {
  return rows.map(row => {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(row)) out[k] = normalizeSqlRowValue(v)
    return out
  })
}

/** 单条批次项 → 一个结果集。QUERY 出网格，其余出文本。 */
export function batchItemToWorkbenchResult(
  item: SqlBatchItem,
  index: number,
  fullSql: string,
  dbType?: string
): WorkbenchBrowserResult {
  const sql = item.sql || fullSql
  if (!item.success) {
    return {
      breadcrumb: `结果 ${index + 1} · 执行失败`,
      subtitle: item.message || '执行失败',
      kind: 'code',
      viewType: 'data',
      columns: [],
      rows: [],
      code: item.message || '执行失败',
      sqlType: item.sqlType,
      paginationSql: sql
    } as WorkbenchBrowserResult
  }
  if (String(item.sqlType || '').toUpperCase() === 'QUERY') {
    const data = normalizeSqlRows((item.data || []) as Record<string, unknown>[])
    const rowCount = Number(item.rowCount ?? data.length ?? 0) || 0
    const isReadOnly = !isEditableSelect(sql, dbType)
    return {
      breadcrumb: `结果 ${index + 1}`,
      subtitle: item.truncated
        ? `返回 ${rowCount.toLocaleString('zh-CN')} 行，已按服务端上限 ${Number(item.maxRows || rowCount).toLocaleString('zh-CN')} 行截断`
        : `共 ${rowCount.toLocaleString('zh-CN')} 行`,
      truncated: Boolean(item.truncated),
      maxRows: item.maxRows,
      kind: 'grid',
      viewType: 'data',
      columns: (item.columns || []).map(c => {
        const key = String(c)
        const type = item.columnTypes?.[key]
        return {
          prop: key,
          label: key,
          minWidth: 120,
          dataType: type?.typeName,
          jdbcType: type?.jdbcType,
          typeName: type?.typeName
        }
      }),
      rows: data,
      totalRows: rowCount,
      paginationSql: sql,
      tableName: isReadOnly ? undefined : extractEditableSelectTableName(sql, dbType),
      readOnly: isReadOnly,
      sqlType: item.sqlType
    } as WorkbenchBrowserResult
  }
  return {
    breadcrumb: `结果 ${index + 1}`,
    subtitle: item.message || '执行成功',
    kind: 'code',
    viewType: 'data',
    columns: [],
    rows: [],
    code: item.message || `影响 ${Number(item.updateCount ?? 0).toLocaleString('zh-CN')} 行`,
    sqlType: item.sqlType,
    paginationSql: sql
  } as WorkbenchBrowserResult
}

/**
 * 纯写批次（没有任何 QUERY）的汇总文本。
 *
 * 失败项排在成功项前面并带上原 SQL —— 20 条插入里第 13 条失败时，用户要的是
 * 「哪条错了、错在哪」，不是从头数到 13。
 */
export function buildBatchSummaryResult(res: SqlResult): WorkbenchBrowserResult {
  const items = res.batchItems || []
  const successCount = items.filter(item => item.success).length
  const failedCount = items.length - successCount
  const failedItems = items.filter(item => !item.success)
  const successItems = items.filter(item => item.success)

  const summaryLine = failedCount > 0
    ? `执行完成：${successCount} 条成功，${failedCount} 条失败`
    : `执行完成：${successCount}/${items.length} 条成功`

  const lines: string[] = [res.message || summaryLine, '']

  if (failedItems.length > 0) {
    lines.push('【失败】')
    failedItems.forEach(item => {
      const type = item.sqlType || 'SQL'
      const message = item.message || '执行失败'
      lines.push(`${item.index}. [失败] ${type} - ${message}`)
      lines.push(`   ${item.sql}`)
    })
  }

  if (successItems.length > 0) {
    if (failedItems.length > 0) lines.push('', '【成功】')
    successItems.forEach(item => {
      const type = item.sqlType || 'SQL'
      const message = item.message || '执行成功'
      lines.push(`${item.index}. [成功] ${type} - ${message}`)
    })
  }

  const breadcrumb = failedCount === 0
    ? '执行完成'
    : failedCount === items.length
      ? '执行失败'
      : '部分执行失败'

  return {
    breadcrumb,
    subtitle: res.message || summaryLine,
    kind: 'code',
    viewType: 'data',
    columns: [],
    rows: [],
    code: lines.join('\n'),
    batchItems: items,
    hasErrors: Boolean(res.hasErrors),
    sqlType: res.sqlType
  } as WorkbenchBrowserResult
}

/**
 * 批次 → 结果集数组。分两种形态：
 *
 * - **一条 QUERY 都没有**（纯 INSERT/UPDATE 脚本）→ 单个汇总结果。
 *   逐条出一个空网格没有意义，用户要的是一份「哪几条成功」的清单。
 * - **含 QUERY**（混合脚本）→ 每条一个结果集，让用户按标签翻。
 *   写语句在这个形态下也各自出一个文本结果集，保持标签序号和脚本语句顺序一致。
 */
export function buildBatchResultSets(
  res: SqlResult,
  fullSql: string,
  dbType?: string
): WorkbenchBrowserResult[] {
  const items = res.batchItems || []
  if (!items.some(item => String(item.sqlType || '').toUpperCase() === 'QUERY')) {
    return items.length ? [buildBatchSummaryResult(res)] : []
  }
  return items
    .map((item, index) => batchItemToWorkbenchResult(item, index, fullSql, dbType))
    .filter(item => item.kind === 'grid' || item.kind === 'code')
}

/** 首个失败项 —— 喂给 AI 自动修复，要的是最先出错的那条而不是最后一条。 */
export function findFirstFailedBatchItem(res: SqlResult): SqlBatchItem | undefined {
  return (res.batchItems || []).find(item => item && item.success === false)
}

/**
 * 能否走服务端分页的只读接口。
 *
 * 两个条件：**方言感知切分后只有一条语句**，且这条语句是读语句。
 *
 * 方言感知是关键 —— Oracle 的 `/`、SQL Server 的 `GO`、MySQL 的 `DELIMITER`
 * 都会改变「这是几条语句」的结论。拿单一规则去切，`SELECT ... GO SELECT ...`
 * 在 SQL Server 上会被当成一条送去分页接口，服务器直接语法错误。
 */
export function canUseServerPagedQuery(sql: string, dbType?: string): boolean {
  const statements = splitSqlScriptTexts(dbType, sql).filter(s => s.trim())
  if (statements.length !== 1) return false
  const s = statements[0].replace(/\/\*[\s\S]*?\*\//g, '').replace(/--[^\n]*/g, '').trim()
  return /^(SELECT|SHOW|DESC|DESCRIBE|EXPLAIN|WITH|VALUES|TABLE)\b/i.test(s)
}
