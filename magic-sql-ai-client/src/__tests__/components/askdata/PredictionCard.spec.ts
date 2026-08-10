import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import { defineComponent, h } from 'vue'
import PredictionCard from '@/components/askdata/cards/PredictionCard.vue'
import type { ForecastResult } from '@/utils/trendForecast'

const TagStub = defineComponent({
  props: ['type'],
  setup(props, { slots }) {
    return () => h('span', { class: 'el-tag-stub', 'data-type': props.type }, slots.default?.())
  }
})

const AlertStub = defineComponent({
  setup(_, { slots }) {
    return () => h('div', { class: 'el-alert-stub' }, slots.title?.())
  }
})

const ChartCanvasStub = defineComponent({
  name: 'ChartCanvas',
  props: ['data', 'mode', 'showLabel', 'prediction', 'emptyLabel', 'ariaLabel'],
  setup(props) {
    return () => h('div', {
      class: 'chart-canvas-stub',
      'aria-label': props.ariaLabel
    })
  }
})

function forecast(overrides: Partial<ForecastResult> = {}): ForecastResult {
  return {
    slope: 1.25,
    intercept: 8,
    r2: 0.98,
    confidence: 100,
    direction: 'up',
    points: [
      { label: '一月', value: 10, displayValue: '10', predicted: false },
      { label: 'T+1', value: 15, displayValue: '15', predicted: true }
    ],
    ok: true,
    ...overrides
  }
}

function mountCard(value: ForecastResult, props: Record<string, unknown> = {}) {
  return mount(PredictionCard, {
    props: { forecast: value, ...props },
    global: {
      stubs: {
        ElTag: TagStub,
        ElAlert: AlertStub,
        ChartCanvas: ChartCanvasStub
      }
    }
  })
}

describe('PredictionCard', () => {
  it.each([
    [100, '100%'],
    [0, '0%'],
    [87.6, '88%']
  ])('直接按 0–100 百分比展示置信度 %s', (confidence, expected) => {
    const wrapper = mountCard(forecast({ confidence }))

    expect(wrapper.find('.confidence-value').text()).toBe(expected)
    expect(wrapper.find('.chart-canvas-stub').attributes('aria-label')).toBe(`趋势预测图表，置信度 ${expected}`)
  })

  it.each([
    ['up', '上升', 'success', 'el-icon-top'],
    ['down', '下降', 'danger', 'el-icon-bottom'],
    ['flat', '平稳', 'info', 'el-icon-minus']
  ] as const)('展示 %s 趋势的文案、颜色和图标', (direction, text, tagType, iconClass) => {
    const wrapper = mountCard(forecast({ direction }))
    const directionTag = wrapper.findAll('.card-header .el-tag-stub')[1]

    expect(directionTag.text()).toContain(text)
    expect(directionTag.attributes('data-type')).toBe(tagType)
    expect(directionTag.find(`.${iconClass}`).exists()).toBe(true)
    expect(wrapper.find('.stats-section').text()).toContain(text)
  })

  it('将无方差原因转换为用户文案，无原因时不渲染说明区', () => {
    const noVariance = mountCard(forecast({
      direction: 'flat',
      reason: 'no-variance'
    }))
    expect(noVariance.find('.reason-text').text()).toContain('历史数据无变化，预测值保持恒定')

    const noReason = mountCard(forecast())
    expect(noReason.find('.reason-section').exists()).toBe(false)
  })

  it('渲染预测点和统计值，并逐项传递图表数据与配置', () => {
    const points: ForecastResult['points'] = [
      { label: '一月', value: 10, displayValue: '10 件', predicted: false },
      { label: 'T+1', value: 0, displayValue: '0 件', predicted: true },
      { label: 'T+2', value: -20, displayValue: '-20 件', predicted: true }
    ]
    const wrapper = mountCard(forecast({
      slope: -1.23456,
      r2: 0.87654,
      confidence: 87.6,
      direction: 'down',
      points
    }), {
      chartMode: 'column',
      categoryLabel: '月份',
      metricLabel: '销量'
    })

    const rows = wrapper.findAll('.prediction-row')
    expect(rows).toHaveLength(2)
    expect(rows[0].text()).toContain('T+1')
    expect(rows[0].text()).toContain('0 件')
    expect(rows[1].text()).toContain('T+2')
    expect(rows[1].text()).toContain('-20 件')
    expect(wrapper.find('.stats-section').text()).toContain('-1.2346')
    expect(wrapper.find('.stats-section').text()).toContain('0.8765')

    const chart = wrapper.findComponent(ChartCanvasStub)
    expect(chart.props('mode')).toBe('column')
    expect(chart.props('showLabel')).toBe(true)
    expect(chart.props('prediction')).toEqual(points.filter(point => point.predicted))
    expect(chart.props('emptyLabel')).toBe('暂无数据')
    expect(chart.props('ariaLabel')).toBe('趋势预测图表，置信度 88%')
    expect(chart.props('data')).toEqual({
      categoryLabel: '月份',
      metricLabel: '销量',
      points: [
        { label: '一月', value: 10, displayValue: '10 件', percent: 50 },
        { label: 'T+1', value: 0, displayValue: '0 件', percent: 4 },
        { label: 'T+2', value: -20, displayValue: '-20 件', percent: 100 }
      ]
    })
  })
})
