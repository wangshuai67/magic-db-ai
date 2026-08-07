/**
 * 图表配色与主题读取。
 *
 * 颜色一律先读 CSS 变量、再回退硬编码值：主题切换（深/浅色）时图表随之变化，
 * 而 SVG 导出场景下拿到的是当前主题的实际色值，导出的图和屏幕上一致。
 */

/** [CSS 变量名, 回退色]。顺序即系列配色顺序。 */
export const CHART_COLOR_TOKENS: ReadonlyArray<readonly [string, string]> = [
  ['--accent', '#5B8FF9'],
  ['--success', '#61DDAA'],
  ['--warning', '#F6BD16'],
  ['--accent-secondary', '#7262FD'],
  ['--ai-primary', '#9661BC'],
  ['--danger', '#F08BB4'],
  ['--accent-strong', '#3B73DE'],
  ['--ai-secondary', '#6366F1']
]

/** 读取 CSS 变量。SSR / 单测无 document 时直接回退，不抛错。 */
export function getCssToken(name: string, fallback: string): string {
  if (typeof document === 'undefined' || typeof getComputedStyle !== 'function') return fallback
  try {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback
  } catch {
    return fallback
  }
}

export function getChartColors(): string[] {
  return CHART_COLOR_TOKENS.map(([token, fallback]) => getCssToken(token, fallback))
}

export function getChartColor(index: number): string {
  const colors = getChartColors()
  return colors[index % colors.length]
}

export interface ChartExportTheme {
  bg: string
  panel: string
  panelAlt: string
  text: string
  secondary: string
  muted: string
  border: string
  colors: string[]
}

export function getChartExportTheme(): ChartExportTheme {
  return {
    bg: getCssToken('--bg-app', '#111827'),
    panel: getCssToken('--bg-elevated', '#1F2937'),
    panelAlt: getCssToken('--bg-panel', '#182233'),
    text: getCssToken('--text-primary', '#F8FAFC'),
    secondary: getCssToken('--text-secondary', '#CBD5E1'),
    muted: getCssToken('--text-muted', '#94A3B8'),
    border: getCssToken('--border-color', '#334155'),
    colors: getChartColors()
  }
}
