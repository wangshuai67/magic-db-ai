import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import ChartCanvas from '@/components/charts/ChartCanvas.vue'
import type { ChartData } from '@/utils/chartData'

const chartData: ChartData = {
  categoryLabel: '地区',
  metricLabel: '销售额',
  points: [
    { label: '华东', value: 1200, displayValue: '1,200', percent: 100 },
    { label: '华南', value: 600, displayValue: '600', percent: 50 },
    { label: '西北', value: 0, displayValue: '0', percent: 4 }
  ]
}

describe('ChartCanvas 深层组件渲染', () => {
  it('条形图精确映射标签、格式化指标和百分比宽度', () => {
    const wrapper = mount(ChartCanvas, { props: { data: chartData, mode: 'bar' } })

    expect(wrapper.findAll('.chart-row').map(row => row.text())).toEqual([
      '华东1,200',
      '华南600',
      '西北0'
    ])
    expect(wrapper.findAll('.chart-bar').map(bar => bar.attributes('style'))).toEqual([
      'width: 100%;',
      'width: 50%;',
      'width: 4%;'
    ])
    expect(wrapper.findAll('.chart-label').map(label => label.attributes('title'))).toEqual([
      '华东',
      '华南',
      '西北'
    ])
  })

  it('showLabel=false 同时隐藏条形、柱状和饼图的数值标签', async () => {
    const wrapper = mount(ChartCanvas, {
      props: { data: chartData, mode: 'bar', showLabel: false }
    })
    expect(wrapper.findAll('.chart-value')).toHaveLength(0)

    await wrapper.setProps({ mode: 'column' })
    expect(wrapper.findAll('.chart-column-item strong')).toHaveLength(0)
    expect(wrapper.findAll('.chart-column-bar').map(bar => bar.attributes('style'))).toEqual([
      'height: 100%;',
      'height: 50%;',
      'height: 4%;'
    ])

    await wrapper.setProps({ mode: 'pie' })
    expect(wrapper.findAll('.chart-pie-legend-item strong')).toHaveLength(0)
    expect(wrapper.find('.chart-pie-hole').text()).toBe('3项')
  })

  it('表格模式展示真实轴标题、格式化值与占比', () => {
    const wrapper = mount(ChartCanvas, { props: { data: chartData, mode: 'table' } })

    expect(wrapper.findAll('th').map(cell => cell.text())).toEqual(['地区', '销售额', '占比'])
    expect(wrapper.findAll('tbody tr').map(row => row.findAll('td').map(cell => cell.text()))).toEqual([
      ['华东', '1,200', '100%'],
      ['华南', '600', '50%'],
      ['西北', '0', '4%']
    ])
  })

  it('折线图把预测点接到最后一个历史点，并在 UI 区分预测数据', () => {
    const wrapper = mount(ChartCanvas, {
      props: {
        data: {
          ...chartData,
          points: chartData.points.slice(0, 2)
        },
        mode: 'line',
        ariaLabel: '地区销售趋势',
        prediction: [
          { label: '下月', value: 900, displayValue: '900', predicted: true }
        ]
      }
    })

    expect(wrapper.find('svg').attributes('aria-label')).toBe('地区销售趋势')
    expect(wrapper.findAll('.chart-line-dot')).toHaveLength(3)
    expect(wrapper.findAll('.chart-line-dot.is-predicted')).toHaveLength(1)
    expect(wrapper.findAll('.chart-line-legend span').map(item => item.text())).toEqual([
      '华东：1,200',
      '华南：600',
      '下月：900'
    ])

    const historyPoints = wrapper.find('.chart-line:not(.is-predicted)').attributes('points')?.trim().split(' ')
    const predictionPoints = wrapper.find('.chart-line.is-predicted').attributes('points')?.trim().split(' ')
    expect(historyPoints).toHaveLength(2)
    expect(predictionPoints).toHaveLength(2)
    expect(predictionPoints?.[0]).toBe(historyPoints?.at(-1))
  })

  it('饼图按绝对值生成稳定扇区，并映射图例颜色与数值', () => {
    const wrapper = mount(ChartCanvas, {
      props: {
        data: {
          categoryLabel: '损益项',
          metricLabel: '金额',
          points: [
            { label: '收入', value: 75, displayValue: '75', percent: 100 },
            { label: '退款', value: -25, displayValue: '-25', percent: 33 }
          ]
        },
        mode: 'pie',
        pieItemLabel: '分类'
      }
    })

    expect(wrapper.find('.chart-pie').attributes('style')).toContain('0.00% 75.00%')
    expect(wrapper.find('.chart-pie').attributes('style')).toContain('75.00% 100.00%')
    expect(wrapper.find('.chart-pie-hole').text()).toBe('2分类')
    expect(wrapper.findAll('.chart-pie-legend-item').map(item => item.text())).toEqual([
      '收入75',
      '退款-25'
    ])
    const legendColors = wrapper.findAll('.chart-pie-legend-item i').map(item => item.attributes('style'))
    expect(legendColors[0]).not.toBe(legendColors[1])
  })

  it('空数据对所有模式统一显示可定制空状态，随后新数据可恢复图表', async () => {
    const wrapper = mount(ChartCanvas, {
      props: {
        data: { categoryLabel: '地区', metricLabel: '销售额', points: [] },
        mode: 'table',
        emptyLabel: '查询没有返回记录'
      }
    })

    expect(wrapper.find('.empty-result').text()).toBe('查询没有返回记录')
    expect(wrapper.find('table').exists()).toBe(false)

    await wrapper.setProps({ data: chartData })
    expect(wrapper.find('.empty-result').exists()).toBe(false)
    expect(wrapper.findAll('tbody tr')).toHaveLength(3)
  })
})
