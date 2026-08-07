import request from '../utils/request'
import type { ChartMode } from '../utils/chartData'

/**
 * BI 看板部件。
 *
 * 部件只存"怎么取数 + 怎么画 + 摆在哪"，不存结果行：看板每次打开按 sql 重跑，
 * 保证看到的是当前库状态，也不会把大结果集写进 H2。
 */
export interface DashboardWidget {
  /** 部件唯一 id（前端生成，布局与数据用它对齐）。 */
  i: string
  x: number
  y: number
  w: number
  h: number
  title: string
  sql: string
  dataSourceId: number
  databaseName?: string
  schemaName?: string
  dbType?: string
  chartMode: ChartMode
  /** 展示数值标签。 */
  showLabel?: boolean
  /** 需要千分位的列名。 */
  thousandsColumns?: string[]
}

export interface BiDashboard {
  id?: number
  name: string
  description?: string
  /** 后端存 JSON 字符串；前端读写统一走 parseLayout/stringifyLayout。 */
  layout?: string
  createTime?: string
  updateTime?: string
}

/** 布局解析容错优先：脏数据退回空看板，不让用户对着报错页发呆。 */
export function parseLayout(layout: string | undefined): DashboardWidget[] {
  if (!layout) return []
  try {
    const parsed = JSON.parse(layout)
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
      .map((item, index) => ({
        i: typeof item.i === 'string' && item.i ? item.i : `w-${index}`,
        x: Number(item.x) || 0,
        y: Number(item.y) || 0,
        w: Number(item.w) > 0 ? Number(item.w) : 6,
        h: Number(item.h) > 0 ? Number(item.h) : 4,
        title: typeof item.title === 'string' ? item.title : '未命名部件',
        sql: typeof item.sql === 'string' ? item.sql : '',
        dataSourceId: Number(item.dataSourceId) || 0,
        databaseName: typeof item.databaseName === 'string' ? item.databaseName : undefined,
        schemaName: typeof item.schemaName === 'string' ? item.schemaName : undefined,
        dbType: typeof item.dbType === 'string' ? item.dbType : undefined,
        chartMode: isChartMode(item.chartMode) ? item.chartMode : 'bar',
        showLabel: item.showLabel !== false,
        thousandsColumns: Array.isArray(item.thousandsColumns)
          ? item.thousandsColumns.filter((v): v is string => typeof v === 'string')
          : []
      }))
      .filter(widget => widget.sql && widget.dataSourceId)
  } catch {
    return []
  }
}

export function stringifyLayout(widgets: readonly DashboardWidget[]): string {
  return JSON.stringify(widgets)
}

function isChartMode(value: unknown): value is ChartMode {
  return value === 'bar' || value === 'column' || value === 'line' || value === 'pie' || value === 'table'
}

export function listDashboards(keyword?: string) {
  return request.get<BiDashboard[]>('/bi/dashboard/list', { params: keyword ? { keyword } : undefined } as any)
}

export function getDashboard(id: number) {
  return request.get<BiDashboard>(`/bi/dashboard/${id}`)
}

export function createDashboard(dashboard: BiDashboard) {
  return request.post<BiDashboard>('/bi/dashboard', dashboard)
}

export function updateDashboard(id: number, dashboard: BiDashboard) {
  return request.put<BiDashboard>(`/bi/dashboard/${id}`, dashboard)
}

export function deleteDashboard(id: number) {
  return request.delete<void>(`/bi/dashboard/${id}`)
}
