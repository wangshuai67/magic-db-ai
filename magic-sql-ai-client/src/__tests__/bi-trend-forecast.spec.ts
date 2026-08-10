import { describe, it, expect } from 'vitest'
import { forecastTrend, MIN_FORECAST_POINTS } from '@/utils/trendForecast'

describe('trendForecast', () => {
  it('少于 3 个点拒绝预测，避免两点必然 R²=1 的假精度', () => {
    const result = forecastTrend([{ label: 'a', value: 10 }])
    expect(result.ok).toBe(false)
    expect(result.reason).toBe('insufficient-data')
    expect(result.points).toEqual([])

    const twoPoints = forecastTrend([
      { label: 'a', value: 10 },
      { label: 'b', value: 20 }
    ])
    expect(twoPoints.ok).toBe(false)
    expect(twoPoints.reason).toBe('insufficient-data')
  })

  it('恰好 3 个点可以拟合', () => {
    const result = forecastTrend([
      { label: 'a', value: 10 },
      { label: 'b', value: 20 },
      { label: 'c', value: 30 }
    ])
    expect(result.ok).toBe(true)
    expect(result.points.length).toBeGreaterThan(0)
  })

  it('完美线性数据的 R² 接近 1', () => {
    const result = forecastTrend([
      { label: 'a', value: 10 },
      { label: 'b', value: 20 },
      { label: 'c', value: 30 },
      { label: 'd', value: 40 }
    ])
    expect(result.ok).toBe(true)
    expect(result.r2).toBeGreaterThan(0.99)
    expect(result.confidence).toBeGreaterThanOrEqual(99)
  })

  it('上升趋势识别为 up', () => {
    const result = forecastTrend([
      { label: 't1', value: 10 },
      { label: 't2', value: 20 },
      { label: 't3', value: 30 }
    ])
    expect(result.direction).toBe('up')
    expect(result.slope).toBeGreaterThan(0)
  })

  it('下降趋势识别为 down', () => {
    const result = forecastTrend([
      { label: 't1', value: 30 },
      { label: 't2', value: 20 },
      { label: 't3', value: 10 }
    ])
    expect(result.direction).toBe('down')
    expect(result.slope).toBeLessThan(0)
  })

  it('零方差特例：所有值相同时返回 100% 置信平线', () => {
    const result = forecastTrend([
      { label: 'a', value: 100 },
      { label: 'b', value: 100 },
      { label: 'c', value: 100 }
    ])
    expect(result.ok).toBe(true)
    expect(result.direction).toBe('flat')
    expect(result.slope).toBe(0)
    expect(result.r2).toBe(1)
    expect(result.confidence).toBe(100)
    expect(result.reason).toBe('no-variance')
    expect(result.points.every(p => p.value === 100)).toBe(true)
  })

  it('微小波动触发 flatThreshold 判定为 flat', () => {
    const result = forecastTrend(
      [
        { label: 'a', value: 1000 },
        { label: 'b', value: 1001 },
        { label: 'c', value: 1002 }
      ],
      { flatThreshold: 0.01 }
    )
    // 斜率 1，均值 1001，比例 1/1001 < 0.01
    expect(result.direction).toBe('flat')
  })

  it('默认预测 3 步', () => {
    const result = forecastTrend([
      { label: 'a', value: 10 },
      { label: 'b', value: 20 },
      { label: 'c', value: 30 }
    ])
    expect(result.points).toHaveLength(3)
  })

  it('可指定预测步数', () => {
    const result = forecastTrend(
      [
        { label: 'a', value: 10 },
        { label: 'b', value: 20 },
        { label: 'c', value: 30 }
      ],
      { steps: 5 }
    )
    expect(result.points).toHaveLength(5)
  })

  it('预测点从历史最后一点外推', () => {
    const result = forecastTrend([
      { label: 'M1', value: 100 },
      { label: 'M2', value: 110 },
      { label: 'M3', value: 120 }
    ])
    // 斜率约 10，下一步预测约 130
    expect(result.points[0].value).toBeCloseTo(130, 1)
  })

  it('预测点标签用模板生成', () => {
    const result = forecastTrend(
      [
        { label: 'a', value: 10 },
        { label: 'b', value: 20 },
        { label: 'c', value: 30 }
      ],
      { labelTemplate: '第{n}期' }
    )
    expect(result.points.map(p => p.label)).toEqual(['第1期', '第2期', '第3期'])
  })

  it('默认标签模板为 T+n', () => {
    const result = forecastTrend([
      { label: 'a', value: 10 },
      { label: 'b', value: 20 },
      { label: 'c', value: 30 }
    ])
    expect(result.points.map(p => p.label)).toEqual(['T+1', 'T+2', 'T+3'])
  })

  it('所有预测点的 predicted 字段为 true', () => {
    const result = forecastTrend([
      { label: 'a', value: 10 },
      { label: 'b', value: 20 },
      { label: 'c', value: 30 }
    ])
    expect(result.points.every(p => p.predicted === true)).toBe(true)
  })

  it('displayValue 按 formatChartValue 规则生成', () => {
    const result = forecastTrend([
      { label: 'a', value: 10000 },
      { label: 'b', value: 20000 },
      { label: 'c', value: 30000 }
    ])
    // 万级以上默认带千分位
    expect(result.points[0].displayValue).toContain(',')
  })

  it('thousands 选项控制千分位', () => {
    const withThousands = forecastTrend(
      [
        { label: 'a', value: 1000 },
        { label: 'b', value: 2000 },
        { label: 'c', value: 3000 }
      ],
      { thousands: true }
    )
    const withoutThousands = forecastTrend([
      { label: 'a', value: 1000 },
      { label: 'b', value: 2000 },
      { label: 'c', value: 3000 }
    ])
    expect(withThousands.points[0].displayValue).toContain(',')
    expect(withoutThousands.points[0].displayValue).not.toContain(',')
  })

  it('负值序列正常预测', () => {
    const result = forecastTrend([
      { label: 'a', value: -10 },
      { label: 'b', value: -20 },
      { label: 'c', value: -30 }
    ])
    expect(result.ok).toBe(true)
    expect(result.direction).toBe('down')
    expect(result.points[0].value).toBeLessThan(-30)
  })

  it('跳过 NaN/Infinity 等非有限值', () => {
    const result = forecastTrend([
      { label: 'a', value: 10 },
      { label: 'b', value: NaN },
      { label: 'c', value: 20 },
      { label: 'd', value: Infinity },
      { label: 'e', value: 30 }
    ])
    expect(result.ok).toBe(true)
    // 只计入 3 个有限值
    expect(result.points.length).toBeGreaterThan(0)
  })

  it('过滤后少于 MIN_FORECAST_POINTS 则放弃', () => {
    const result = forecastTrend([
      { label: 'a', value: 10 },
      { label: 'b', value: NaN },
      { label: 'c', value: Infinity }
    ])
    expect(result.ok).toBe(false)
    expect(result.reason).toBe('insufficient-data')
  })

  it('R² clamp 到 [0, 1]，避免数值误差产出非法置信度', () => {
    // 构造一个 R² 计算可能略超 1 的边界情况（虽然理论上不可能，防御性编程）
    const result = forecastTrend([
      { label: 'a', value: 10 },
      { label: 'b', value: 20 },
      { label: 'c', value: 30 }
    ])
    expect(result.r2).toBeGreaterThanOrEqual(0)
    expect(result.r2).toBeLessThanOrEqual(1)
    expect(result.confidence).toBeGreaterThanOrEqual(0)
    expect(result.confidence).toBeLessThanOrEqual(100)
  })

  it('MIN_FORECAST_POINTS 常量值为 3', () => {
    expect(MIN_FORECAST_POINTS).toBe(3)
  })

  it('空数组返回 insufficient-data', () => {
    const result = forecastTrend([])
    expect(result.ok).toBe(false)
    expect(result.reason).toBe('insufficient-data')
  })

  it('真实场景：5 个月销售额上涨', () => {
    const result = forecastTrend([
      { label: '1月', value: 100 },
      { label: '2月', value: 120 },
      { label: '3月', value: 140 },
      { label: '4月', value: 160 },
      { label: '5月', value: 180 }
    ])
    expect(result.ok).toBe(true)
    expect(result.direction).toBe('up')
    expect(result.confidence).toBeGreaterThan(95)
    expect(result.points[0].value).toBeCloseTo(200, 1)
  })
})
