/**
 * 图表数据构建与格式化（AI 问数 / BI 看板共用）。
 *
 * 这里刻意保持纯函数、不依赖 Vue 与 i18n：AskTurnCard、看板部件、全屏预览
 * 三处都要用同一套取数逻辑，抽成纯函数后才能被单测直接覆盖。
 * 落地标签文案由调用方通过 options 传入，避免把 t() 拖进工具层。
 */

export type ChartMode = 'bar' | 'column' | 'line' | 'pie' | 'table'

export interface ChartPoint {
  label: string
  value: number
  displayValue: string
  /** 相对最大值的百分比，最低 4 保证零值也有可见条形。 */
  percent: number
  /** 趋势预测卡中的未来点，用虚线与历史实线区分。 */
  predicted?: boolean
}

export interface ChartData {
  categoryLabel: string
  metricLabel: string
  points: ChartPoint[]
}

export interface BuildChartDataOptions {
  /** 无数据时的分类轴兜底文案。 */
  categoryFallback?: string
  /** 无数据时的数值轴兜底文案。 */
  metricFallback?: string
  /** 计数聚合时的数值轴文案。 */
  countLabel?: string
  /** 空标签的占位文案。 */
  emptyLabel?: string
  /** 行标签模板，{n} 替换为行号。 */
  rowLabelTemplate?: string
  /** 最多取多少个数据点，默认 12。 */
  maxPoints?: number
  /** 需要千分位格式化的列名集合。 */
  thousandsColumns?: readonly string[]
}

const DEFAULT_MAX_POINTS = 12

/** 表格列的数值判定结果，供千分位开关按列渲染复选框。 */
export interface ColumnNumericInfo {
  name: string
  isNumeric: boolean
}

export function toNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string') {
    const normalized = value.trim().replace(/,/g, '')
    if (!normalized) return null
    const parsed = Number(normalized)
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
}

/**
 * 判定每一列是否为数值列。
 *
 * 口径：该列至少有一个可解析为有限数的值，且不存在"非空但不可解析"的值。
 * 后者是关键——只要有一个 'N/A' 之类的脏值就不算数值列，避免把混合列
 * 当数字做千分位，出现 '1,234' 与 'N/A' 混排。
 */
export function detectNumericColumns(
  rows: readonly Record<string, unknown>[],
  columns: readonly string[]
): ColumnNumericInfo[] {
  return columns.map(name => {
    let hasNumber = false
    let hasNonNumber = false
    for (const row of rows) {
      const raw = row?.[name]
      if (raw === null || raw === undefined || raw === '') continue
      if (toNumber(raw) === null) hasNonNumber = true
      else hasNumber = true
    }
    return { name, isNumeric: hasNumber && !hasNonNumber }
  })
}

/** 结果集里是否存在可用于画图的数值列。 */
export function hasNumericColumn(
  rows: readonly Record<string, unknown>[],
  columns: readonly string[]
): boolean {
  return columns.some(column => rows.some(row => toNumber(row?.[column]) !== null))
}

export interface FormatValueOptions {
  /** 开启千分位分组。关闭时整数原样输出，避免 id 类数字被加逗号。 */
  thousands?: boolean
  maximumFractionDigits?: number
}

/**
 * 图表数值文案化。
 *
 * 默认沿用既有口径：万级以上走 toLocaleString（带千分位），整数原样输出。
 * thousands=true 时无论量级都加分组符，这是工具栏"千分位"开关的语义。
 */
export function formatChartValue(value: number, options: FormatValueOptions = {}): string {
  if (!Number.isFinite(value)) return String(value)
  const digits = options.maximumFractionDigits ?? (Number.isInteger(value) ? 0 : 2)
  if (options.thousands) {
    return value.toLocaleString('zh-CN', { maximumFractionDigits: digits })
  }
  if (Math.abs(value) >= 10000) {
    return value.toLocaleString('zh-CN', { maximumFractionDigits: 0 })
  }
  if (Number.isInteger(value)) return String(value)
  return value.toLocaleString('zh-CN', { maximumFractionDigits: 2 })
}

function normalizeChartPoints(
  categoryLabel: string,
  metricLabel: string,
  points: Array<{ label: string; value: number }>,
  thousands: boolean
): ChartData {
  const max = Math.max(...points.map(item => Math.abs(item.value)), 0)
  return {
    categoryLabel,
    metricLabel,
    points: points.map(item => ({
      ...item,
      displayValue: formatChartValue(item.value, { thousands }),
      percent: max > 0 ? Math.max(4, Math.round((Math.abs(item.value) / max) * 100)) : 4
    }))
  }
}

/**
 * 从结果集推断图表数据。
 *
 * 策略与原 AskTurnCard 保持一致：优先取第一个数值列做度量、另一列做分类；
 * 完全没有数值列时退化为对首列做计数聚合（Top N 排序）。
 */
export function buildChartData(
  rows: readonly Record<string, unknown>[],
  columns: readonly string[],
  options: BuildChartDataOptions = {}
): ChartData {
  const categoryFallback = options.categoryFallback ?? '分类'
  const metricFallback = options.metricFallback ?? '数值'
  const countLabel = options.countLabel ?? '记录数'
  const emptyLabel = options.emptyLabel ?? '空值'
  const rowLabelTemplate = options.rowLabelTemplate ?? '第 {n} 行'
  const maxPoints = options.maxPoints ?? DEFAULT_MAX_POINTS
  const thousandsColumns = options.thousandsColumns ?? []

  const fallback: ChartData = {
    categoryLabel: categoryFallback,
    metricLabel: metricFallback,
    points: []
  }
  if (!rows.length || !columns.length) return fallback

  const numericColumn = columns.find(column => rows.some(row => toNumber(row?.[column]) !== null))
  if (numericColumn) {
    const labelColumn = columns.find(column => column !== numericColumn) || numericColumn
    const points = rows
      .slice(0, maxPoints)
      .map((row, index) => {
        const value = toNumber(row?.[numericColumn]) ?? 0
        const rawLabel = row?.[labelColumn]
        const label = rawLabel === null || rawLabel === undefined || rawLabel === ''
          ? rowLabelTemplate.replace('{n}', String(index + 1))
          : String(rawLabel)
        return { label, value }
      })
    return normalizeChartPoints(
      labelColumn,
      numericColumn,
      points,
      thousandsColumns.includes(numericColumn)
    )
  }

  const categoryColumn = columns[0]
  const grouped = new Map<string, number>()
  for (const row of rows) {
    const raw = row?.[categoryColumn]
    const label = raw === null || raw === undefined || raw === '' ? emptyLabel : String(raw)
    grouped.set(label, (grouped.get(label) || 0) + 1)
  }
  const points = Array.from(grouped, ([label, value]) => ({ label, value }))
    .sort((a, b) => b.value - a.value)
    .slice(0, maxPoints)
  return normalizeChartPoints(categoryColumn, countLabel, points, thousandsColumns.includes(countLabel))
}
