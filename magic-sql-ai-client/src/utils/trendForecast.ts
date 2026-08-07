/**
 * 趋势预测（AI 问数「预测未来趋势」卡）。
 *
 * 刻意用本地最小二乘线性回归而不是调 LLM：
 * - 数值外推是确定性计算，交给模型只会更慢、更贵，还可能算错；
 * - 本地算无网络往返，切换预测步数是即时的；
 * - 与项目"效率、性能、稳定性优先"的口径一致。
 * 需要文字解读时再走既有 /api/ai/analyze-result，不在这里发请求。
 */

import type { ChartPoint } from './chartData'
import { formatChartValue } from './chartData'

export interface ForecastPoint {
  label: string
  value: number
  displayValue: string
  /** 预测点恒为 true，用于图表区分实线/虚线。 */
  predicted: boolean
}

export interface ForecastResult {
  /** 拟合斜率，>0 上升、<0 下降。 */
  slope: number
  intercept: number
  /** 决定系数 R²，0-1，作为置信度来源。 */
  r2: number
  /** 置信度百分比（R² 取整），无法拟合时为 0。 */
  confidence: number
  /** 趋势方向。 */
  direction: 'up' | 'down' | 'flat'
  /** 预测点序列，长度等于 steps（数据不足时为空）。 */
  points: ForecastPoint[]
  /** 是否成功拟合。少于 3 个点直接放弃，避免两点定一线的假精度。 */
  ok: boolean
  /** 不可预测时的原因 key，供 UI 出文案。 */
  reason?: 'insufficient-data' | 'no-variance'
}

/** 少于该点数不做预测：两点必然 R²=1，是虚假的确定性。 */
export const MIN_FORECAST_POINTS = 3

export interface ForecastOptions {
  /** 预测步数，默认 3。 */
  steps?: number
  /** 预测点标签模板，{n} 替换为序号。 */
  labelTemplate?: string
  /** 是否对预测值加千分位。 */
  thousands?: boolean
  /** 斜率绝对值小于该阈值（相对均值的比例）视为持平，默认 0.01。 */
  flatThreshold?: number
}

/**
 * 对一组图表点做线性外推。
 *
 * x 取点的序号（0..n-1），因此要求输入点在时间/序数上等距——对
 * "按月/按天分组"的查询结果成立，这也是预测卡只在有序数值序列上出现的原因。
 */
export function forecastTrend(
  points: readonly Pick<ChartPoint, 'label' | 'value'>[],
  options: ForecastOptions = {}
): ForecastResult {
  const steps = Math.max(1, options.steps ?? 3)
  const labelTemplate = options.labelTemplate ?? 'T+{n}'
  const flatThreshold = options.flatThreshold ?? 0.01

  const empty: ForecastResult = {
    slope: 0,
    intercept: 0,
    r2: 0,
    confidence: 0,
    direction: 'flat',
    points: [],
    ok: false
  }

  const values = points.map(point => point.value).filter(value => Number.isFinite(value))
  if (values.length < MIN_FORECAST_POINTS) {
    return { ...empty, reason: 'insufficient-data' }
  }

  const n = values.length
  const meanX = (n - 1) / 2
  const meanY = values.reduce((sum, value) => sum + value, 0) / n

  let sxy = 0
  let sxx = 0
  let syy = 0
  values.forEach((y, x) => {
    const dx = x - meanX
    const dy = y - meanY
    sxy += dx * dy
    sxx += dx * dx
    syy += dy * dy
  })

  if (sxx === 0) {
    return { ...empty, reason: 'insufficient-data' }
  }
  // 所有 y 相同：斜率为 0 但 R² 无定义。这是"完全持平"，按 100% 置信度的平线处理。
  if (syy === 0) {
    const flatPoints = Array.from({ length: steps }, (_, index) => ({
      label: labelTemplate.replace('{n}', String(index + 1)),
      value: meanY,
      displayValue: formatChartValue(meanY, { thousands: options.thousands }),
      predicted: true as const
    }))
    return {
      slope: 0,
      intercept: meanY,
      r2: 1,
      confidence: 100,
      direction: 'flat',
      points: flatPoints,
      ok: true,
      reason: 'no-variance'
    }
  }

  const slope = sxy / sxx
  const intercept = meanY - slope * meanX
  const r2 = Math.max(0, Math.min(1, (sxy * sxy) / (sxx * syy)))

  const forecastPoints = Array.from({ length: steps }, (_, index) => {
    const x = n + index
    const value = slope * x + intercept
    return {
      label: labelTemplate.replace('{n}', String(index + 1)),
      value,
      displayValue: formatChartValue(value, { thousands: options.thousands }),
      predicted: true as const
    }
  })

  const scale = Math.abs(meanY) > 1e-9 ? Math.abs(meanY) : 1
  const direction: ForecastResult['direction'] =
    Math.abs(slope) / scale < flatThreshold ? 'flat' : slope > 0 ? 'up' : 'down'

  return {
    slope,
    intercept,
    r2,
    confidence: Math.round(r2 * 100),
    direction,
    points: forecastPoints,
    ok: true
  }
}
