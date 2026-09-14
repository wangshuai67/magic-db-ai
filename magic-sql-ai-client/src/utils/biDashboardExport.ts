import type { BiDashboard, DashboardWidget } from '../api/bi-dashboard'
import type { ChartData } from './chartData'

export type DashboardExportWidget = {
  widget: DashboardWidget
  data?: ChartData
  error?: string
}

export function buildDashboardHtmlReport(
  dashboard: BiDashboard,
  widgets: readonly DashboardExportWidget[],
  refreshedAt?: string,
): string {
  const title = escapeHtml(dashboard.name || 'BI 仪表盘')
  const sections = widgets.map(({ widget, data, error }) => {
    const heading = escapeHtml(widget.title || '未命名部件')
    const meta = `${escapeHtml(widget.chartMode)} · ${escapeHtml(widget.dbType || '')} · ${escapeHtml(widget.databaseName || '')}`
    if (error) return `<section><h2>${heading}</h2><p class="meta">${meta}</p><p class="error">${escapeHtml(error)}</p></section>`
    if (!data?.points?.length) return `<section><h2>${heading}</h2><p class="meta">${meta}</p><p>暂无数据</p></section>`
    const rows = data.points.map(point => `<tr><td>${escapeHtml(point.label)}</td><td>${escapeHtml(point.displayValue)}</td><td>${point.percent}%</td></tr>`).join('')
    return `<section><h2>${heading}</h2><p class="meta">${meta}</p><table><thead><tr><th>${escapeHtml(data.categoryLabel)}</th><th>${escapeHtml(data.metricLabel)}</th><th>占比</th></tr></thead><tbody>${rows}</tbody></table></section>`
  }).join('')
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><style>body{font-family:Arial,"Microsoft YaHei",sans-serif;margin:32px;color:#1f2937}h1{margin:0 0 8px}header{border-bottom:2px solid #111827;padding-bottom:16px}section{margin-top:24px;break-inside:avoid}table{border-collapse:collapse;width:100%}th,td{border:1px solid #d1d5db;padding:8px;text-align:left}.meta,.time{color:#6b7280}.error{color:#b91c1c}</style></head><body><header><h1>${title}</h1>${dashboard.description ? `<p>${escapeHtml(dashboard.description)}</p>` : ''}<p class="time">刷新时间：${escapeHtml(refreshedAt || '未刷新')}</p></header>${sections}</body></html>`
}

function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}
