import { describe, it, expect } from 'vitest'
import {
  toNumber,
  detectNumericColumns,
  hasNumericColumn,
  formatChartValue,
  buildChartData
} from '@/utils/chartData'

describe('toNumber', () => {
  it('解析普通数字与数字字符串', () => {
    expect(toNumber(42)).toBe(42)
    expect(toNumber('42')).toBe(42)
    expect(toNumber('3.14')).toBeCloseTo(3.14)
    expect(toNumber('-7')).toBe(-7)
  })

  it('解析带千分位的字符串', () => {
    expect(toNumber('1,234')).toBe(1234)
    expect(toNumber('1,234,567')).toBe(1234567)
  })

  it('无法解析时返回 null', () => {
    expect(toNumber('N/A')).toBeNull()
    expect(toNumber('abc')).toBeNull()
    expect(toNumber(null)).toBeNull()
    expect(toNumber(undefined)).toBeNull()
    expect(toNumber('')).toBeNull()
    expect(toNumber('   ')).toBeNull()
  })

  it('拒绝 NaN 与 Infinity，不当作可用数值', () => {
    expect(toNumber(NaN)).toBeNull()
    expect(toNumber(Infinity)).toBeNull()
    expect(toNumber(-Infinity)).toBeNull()
  })

  it('非数字非字符串类型返回 null', () => {
    expect(toNumber({})).toBeNull()
    expect(toNumber([])).toBeNull()
    expect(toNumber(true)).toBeNull()
  })
})

describe('detectNumericColumns', () => {
  it('纯数值列判定为数值列', () => {
    const rows = [{ amount: 100 }, { amount: 200 }, { amount: 300 }]
    const result = detectNumericColumns(rows, ['amount'])
    expect(result).toHaveLength(1)
    expect(result[0].name).toBe('amount')
    expect(result[0].isNumeric).toBe(true)
  })

  it('混合列不判定为数值列——这是千分位开关的关键防线', () => {
    // '1,234' 可解析、'N/A' 不可解析。若判成数值列，
    // 开千分位会把 N/A 一起送进格式化，产出错误显示
    const rows = [{ v: '1,234' }, { v: 'N/A' }, { v: '5,678' }]
    const result = detectNumericColumns(rows, ['v'])
    expect(result[0].isNumeric).toBe(false)
  })

  it('空值被跳过，不破坏数值列判定', () => {
    const rows = [{ v: 100 }, { v: null }, { v: '' }, { v: undefined }, { v: 200 }]
    const result = detectNumericColumns(rows, ['v'])
    expect(result[0].isNumeric).toBe(true)
  })

  it('全空列不是数值列——没有任何可解析值', () => {
    const rows = [{ v: null }, { v: '' }, { v: undefined }]
    const result = detectNumericColumns(rows, ['v'])
    expect(result[0].isNumeric).toBe(false)
  })

  it('多列各自独立判定', () => {
    const rows = [
      { name: 'Alice', score: 90 },
      { name: 'Bob', score: 85 }
    ]
    const result = detectNumericColumns(rows, ['name', 'score'])
    expect(result.find(c => c.name === 'name')?.isNumeric).toBe(false)
    expect(result.find(c => c.name === 'score')?.isNumeric).toBe(true)
  })

  it('空行集时所有列都不是数值列', () => {
    const result = detectNumericColumns([], ['a', 'b'])
    expect(result).toHaveLength(2)
    expect(result.every(c => !c.isNumeric)).toBe(true)
  })

  it('返回结果与入参列顺序一致', () => {
    const result = detectNumericColumns([{ a: 1, b: 'x' }], ['b', 'a'])
    expect(result.map(c => c.name)).toEqual(['b', 'a'])
  })
})

describe('hasNumericColumn', () => {
  it('存在数值列时为 true', () => {
    expect(hasNumericColumn([{ a: 'x', b: 1 }], ['a', 'b'])).toBe(true)
  })

  it('无数值列时为 false', () => {
    expect(hasNumericColumn([{ a: 'x', b: 'y' }], ['a', 'b'])).toBe(false)
  })

  it('空数据为 false', () => {
    expect(hasNumericColumn([], ['a'])).toBe(false)
  })

  it('口径比 detectNumericColumns 宽松——混合列也算有数值可画', () => {
    // 只要有一个能画的数就返回 true，与千分位的严格口径刻意不同
    const rows = [{ v: '1,234' }, { v: 'N/A' }]
    expect(hasNumericColumn(rows, ['v'])).toBe(true)
    expect(detectNumericColumns(rows, ['v'])[0].isNumeric).toBe(false)
  })
})

describe('formatChartValue', () => {
  it('万级以下整数原样输出，避免 id 类数字被加逗号', () => {
    expect(formatChartValue(1234)).toBe('1234')
    expect(formatChartValue(9999)).toBe('9999')
  })

  it('万级及以上默认就带千分位（沿用既有口径）', () => {
    expect(formatChartValue(10000)).toBe('10,000')
    expect(formatChartValue(1234567)).toBe('1,234,567')
  })

  it('thousands=true 时无论量级都加分组符', () => {
    expect(formatChartValue(1234, { thousands: true })).toBe('1,234')
  })

  it('限制小数位数', () => {
    expect(formatChartValue(3.14159, { maximumFractionDigits: 2 })).toBe('3.14')
  })

  it('小数默认保留 2 位', () => {
    expect(formatChartValue(3.14159)).toBe('3.14')
  })

  it('整数不会被补出多余小数位', () => {
    expect(formatChartValue(100, { maximumFractionDigits: 2 })).toBe('100')
  })

  it('负数保留符号', () => {
    expect(formatChartValue(-1234, { thousands: true })).toBe('-1,234')
  })

  it('零正常显示', () => {
    expect(formatChartValue(0)).toBe('0')
  })

  it('非有限数原样字符串化，不抛异常', () => {
    expect(formatChartValue(NaN)).toBe('NaN')
    expect(formatChartValue(Infinity)).toBe('Infinity')
  })
})

describe('buildChartData', () => {
  it('数值列作 metric、另一列作 category', () => {
    const rows = [
      { region: '华东', sales: 300 },
      { region: '华北', sales: 200 },
      { region: '华南', sales: 100 }
    ]
    const data = buildChartData(rows, ['region', 'sales'])
    expect(data.categoryLabel).toBe('region')
    expect(data.metricLabel).toBe('sales')
    expect(data.points).toHaveLength(3)
    expect(data.points[0].label).toBe('华东')
    expect(data.points[0].value).toBe(300)
  })

  it('percent 相对最大值计算，最低 4 保证零值可见', () => {
    const rows = [{ k: 'a', v: 100 }, { k: 'b', v: 50 }, { k: 'c', v: 0 }]
    const data = buildChartData(rows, ['k', 'v'])
    expect(data.points[0].percent).toBe(100)
    expect(data.points[1].percent).toBe(50)
    // 零值不能是 0%，否则条形完全消失、用户以为漏渲染
    expect(data.points[2].percent).toBeGreaterThanOrEqual(4)
  })

  it('全零数据不除零，percent 兜底为 4', () => {
    const data = buildChartData([{ k: 'a', v: 0 }, { k: 'b', v: 0 }], ['k', 'v'])
    expect(data.points.every(p => p.percent === 4)).toBe(true)
  })

  it('负值按绝对值算 percent', () => {
    const data = buildChartData([{ k: 'a', v: -100 }, { k: 'b', v: 50 }], ['k', 'v'])
    expect(data.points[0].percent).toBe(100)
    expect(data.points[0].value).toBe(-100)
  })

  it('不可解析的数值单元格降级为 0', () => {
    const rows = [{ k: 'a', v: 10 }, { k: 'b', v: 'N/A' }]
    const data = buildChartData(rows, ['k', 'v'])
    expect(data.points[1].value).toBe(0)
  })

  it('无数值列时对首列做计数聚合', () => {
    const rows = [{ status: 'ok' }, { status: 'ok' }, { status: 'fail' }]
    const data = buildChartData(rows, ['status'], { countLabel: '数量' })
    expect(data.categoryLabel).toBe('status')
    expect(data.metricLabel).toBe('数量')
    expect(data.points.find(p => p.label === 'ok')?.value).toBe(2)
    expect(data.points.find(p => p.label === 'fail')?.value).toBe(1)
  })

  it('计数聚合默认轴文案为「记录数」', () => {
    const data = buildChartData([{ s: 'x' }], ['s'])
    expect(data.metricLabel).toBe('记录数')
  })

  it('计数聚合按数量降序取 Top-N', () => {
    const rows = [
      ...Array(5).fill({ t: 'high' }),
      ...Array(3).fill({ t: 'mid' }),
      ...Array(1).fill({ t: 'low' })
    ]
    const data = buildChartData(rows, ['t'])
    expect(data.points.map(p => p.label)).toEqual(['high', 'mid', 'low'])
    expect(data.points[0].value).toBe(5)
  })

  it('计数聚合把空值归到 emptyLabel', () => {
    const rows = [{ s: '' }, { s: null }, { s: 'ok' }]
    const data = buildChartData(rows, ['s'], { emptyLabel: '(空)' })
    expect(data.points.find(p => p.label === '(空)')?.value).toBe(2)
  })

  it('超出 maxPoints 时截断', () => {
    const rows = Array.from({ length: 50 }, (_, i) => ({ k: `k${i}`, v: i + 1 }))
    const data = buildChartData(rows, ['k', 'v'], { maxPoints: 5 })
    expect(data.points).toHaveLength(5)
  })

  it('默认上限 12 个数据点', () => {
    const rows = Array.from({ length: 100 }, (_, i) => ({ k: `k${i}`, v: i + 1 }))
    expect(buildChartData(rows, ['k', 'v']).points).toHaveLength(12)
  })

  it('空行集返回空点集但保留兜底轴文案', () => {
    const data = buildChartData([], [], {
      categoryFallback: '无分类',
      metricFallback: '无数值'
    })
    expect(data.points).toEqual([])
    expect(data.categoryLabel).toBe('无分类')
    expect(data.metricLabel).toBe('无数值')
  })

  it('有列无行同样走兜底', () => {
    expect(buildChartData([], ['a', 'b']).points).toEqual([])
  })

  it('数值路径下空分类值用行号模板占位', () => {
    // 分类列取值为空时才用行号，而不是所有单列场景
    const rows = [{ k: '', v: 10 }, { k: null, v: 20 }]
    const data = buildChartData(rows, ['k', 'v'], { rowLabelTemplate: '第{n}行' })
    expect(data.points[0].label).toBe('第1行')
    expect(data.points[1].label).toBe('第2行')
  })

  it('单列纯数值时分类轴退化为该列自身取值', () => {
    // 没有第二列可做分类，labelColumn 回落到数值列本身
    const data = buildChartData([{ v: 10 }, { v: 20 }], ['v'])
    expect(data.categoryLabel).toBe('v')
    expect(data.points.map(p => p.label)).toEqual(['10', '20'])
  })

  it('千分位列参与 displayValue 格式化', () => {
    // 用万级以下的数才能区分开关效果——万级以上默认就带分组符
    const rows = [{ k: 'a', v: 1234 }]
    expect(buildChartData(rows, ['k', 'v']).points[0].displayValue).toBe('1234')
    expect(
      buildChartData(rows, ['k', 'v'], { thousandsColumns: ['v'] }).points[0].displayValue
    ).toBe('1,234')
  })

  it('千分位只对被勾选的列生效', () => {
    const rows = [{ k: 'a', v: 1234 }]
    const data = buildChartData(rows, ['k', 'v'], { thousandsColumns: ['other'] })
    expect(data.points[0].displayValue).toBe('1234')
  })

  it('容忍稀疏行，不因缺字段抛异常', () => {
    const rows = [{ k: 'a', v: 10 }, {}, { k: 'c' }]
    expect(() => buildChartData(rows, ['k', 'v'])).not.toThrow()
  })
})
