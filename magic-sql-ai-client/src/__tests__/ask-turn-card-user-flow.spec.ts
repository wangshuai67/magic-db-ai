import { mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick } from 'vue'
import AskTurnCard from '../components/askdata/AskTurnCard.vue'
import { i18n } from '../i18n'
import type { SqlResult } from '../api/sql'
import type { AskTurn } from '../utils/askDataConversation'

const mocks = vi.hoisted(() => ({
  saveBlob: vi.fn(),
  messages: {
    success: vi.fn(),
    error: vi.fn(),
    warning: vi.fn(),
    info: vi.fn()
  }
}))

vi.mock('../utils/fileDownload', () => ({
  saveBlob: mocks.saveBlob,
  textBlob: (content: string, mime = 'text/plain') => new Blob([content], { type: mime })
}))
vi.mock('element-plus', () => ({ ElMessage: mocks.messages }))

const ButtonStub = defineComponent({
  name: 'ElButton',
  inheritAttrs: false,
  props: ['disabled', 'loading'],
  emits: ['click'],
  setup(props, { attrs, emit, slots }) {
    return () => h('button', {
      ...attrs,
      disabled: Boolean(props.disabled),
      'data-loading': String(Boolean(props.loading)),
      onClick: (event: MouseEvent) => emit('click', event)
    }, slots.default?.())
  }
})

const Passthrough = defineComponent({
  name: 'Passthrough',
  setup(_, { slots }) {
    return () => h('div', slots.default?.())
  }
})

const DropdownStub = defineComponent({
  name: 'ElDropdown',
  emits: ['command'],
  setup(_, { slots }) {
    return () => h('div', { class: 'dropdown-stub' }, [slots.default?.(), slots.dropdown?.()])
  }
})

const DataGridStub = defineComponent({
  name: 'DataGrid',
  props: ['columns', 'rows', 'height', 'rowSelection', 'persistenceKey'],
  setup(props) {
    return () => h('div', { class: 'data-grid-stub' }, JSON.stringify(props.rows))
  }
})

const ChartToolbarStub = defineComponent({
  name: 'ChartToolbar',
  props: ['chartMode', 'columns', 'data', 'sql'],
  emits: ['update:chart-mode', 'add-to-dashboard', 'open-workbench', 'quick-question'],
  setup(_, { emit }) {
    return () => h('div', { class: 'chart-toolbar-stub' }, [
      h('button', { class: 'toolbar-dashboard', onClick: () => emit('add-to-dashboard') }, '工具栏加入看板'),
      h('button', { class: 'toolbar-question', onClick: () => emit('quick-question', '只看华东') }, '工具栏追问')
    ])
  }
})

function makeTurn(overrides: Partial<AskTurn> = {}): AskTurn {
  return {
    id: 'turn-user-flow',
    question: '各地区销售额',
    sql: 'SELECT region, amount FROM orders',
    explanation: '按地区统计销售额',
    answer: '**华东**最高',
    followUps: ['只看最近 7 天'],
    chartSuggestion: '柱状图对比',
    chartMode: 'column',
    status: 'done',
    elapsedMs: 18,
    answerMeta: {
      usedTables: ['orders'],
      usedColumns: ['region', 'amount'],
      rowCount: 3,
      sampleRange: '前 3 行',
      aiElapsedMs: 35,
      confidence: '高'
    },
    createdAt: 1700000000000,
    ...overrides
  }
}

function makeResult(): SqlResult {
  return {
    success: true,
    message: 'ok',
    columns: ['region', 'amount'],
    data: [
      { region: '华东', amount: 120 },
      { region: '华南,总部', amount: 80 },
      { region: '华北"分部', amount: null }
    ],
    rowCount: 3,
    totalRows: 9,
    executionTime: 18,
    sqlType: 'SELECT'
  }
}

function mountCard(turn: AskTurn = makeTurn(), result: SqlResult | null = makeResult(), busy = false) {
  return mount(AskTurnCard, {
    props: { turn, result, busy },
    global: {
      plugins: [i18n],
      stubs: {
        ElButton: ButtonStub,
        ElDropdown: DropdownStub,
        ElDropdownMenu: Passthrough,
        ElDropdownItem: Passthrough,
        ElIcon: Passthrough,
        ElSkeleton: true,
        ElTabs: Passthrough,
        ElTabPane: Passthrough,
        DataGrid: DataGridStub,
        ChartToolbar: ChartToolbarStub,
        AnalysisCard: true,
        PredictionCard: true,
        Teleport: true
      }
    }
  })
}

function buttonByText(wrapper: ReturnType<typeof mountCard>, text: string) {
  const button = wrapper.findAll('button').find(item => item.text().trim() === text)
  expect(button, `button ${text}`).toBeDefined()
  return button!
}

describe('AskTurnCard 结果、导出与动作契约', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    i18n.global.locale.value = 'zh-CN'
    mocks.saveBlob.mockResolvedValue(true)
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('把回答、证据、结果元数据和原始行精确映射到真实 UI 与 DataGrid', () => {
    const turn = makeTurn()
    const result = makeResult()
    const wrapper = mountCard(turn, result)

    expect(wrapper.find('.question-bubble').text()).toBe('各地区销售额')
    expect(wrapper.find('.markdown-content').html()).toContain('<strong>华东</strong>最高')
    expect(wrapper.findAll('.evidence-grid span').map(item => item.text())).toEqual([
      '表：orders',
      '字段：region、amount',
      '行数：3',
      '样例：前 3 行',
      'SQL 耗时：18 ms',
      'AI 耗时：35 ms'
    ])
    expect(wrapper.find('.evidence-note').text()).toBe('高')
    expect(wrapper.find('.panel-meta').text()).toBe('9 行 · 18 ms')
    expect(wrapper.find('.sql-block pre').text()).toBe('SELECT region, amount FROM orders')
    expect(wrapper.find('.explain-text').text()).toBe('按地区统计销售额')

    const grid = wrapper.findComponent(DataGridStub)
    expect(grid.props()).toMatchObject({
      columns: [
        { key: 'region', title: 'region', minWidth: 120, sortable: true },
        { key: 'amount', title: 'amount', minWidth: 120, sortable: true }
      ],
      rows: result.data,
      height: '280px',
      rowSelection: 'none',
      persistenceKey: 'ask-data-result-turn-user-flow'
    })
    expect(wrapper.findComponent(ChartToolbarStub).props()).toMatchObject({
      chartMode: 'column',
      columns: ['region', 'amount'],
      data: result.data,
      sql: 'SELECT region, amount FROM orders'
    })
    wrapper.unmount()
  })

  it('错误轮次显示后端错误；结果丢失的完成轮次以原对象派发重跑', async () => {
    const failed = makeTurn({ status: 'error', error: '数据库权限不足', answer: undefined, answerMeta: undefined })
    const failedWrapper = mountCard(failed, null)
    expect(failedWrapper.find('.turn-error strong').text()).toBe('执行失败')
    expect(failedWrapper.find('.turn-error p').text()).toBe('数据库权限不足')
    expect(failedWrapper.find('.turn-result').exists()).toBe(false)
    failedWrapper.unmount()

    const stale = makeTurn()
    const staleWrapper = mountCard(stale, null)
    expect(staleWrapper.find('.stale-result').text()).toContain('结果已失效，点击重新执行')
    await buttonByText(staleWrapper, '重新执行').trigger('click')
    expect(staleWrapper.emitted('rerun')).toEqual([[stale]])
    staleWrapper.unmount()
  })

  it('追问、SQL、分析、预测、继续提问与加入看板均携带精确事件参数', async () => {
    const turn = makeTurn()
    const wrapper = mountCard(turn, makeResult())

    await wrapper.find('.follow-up-chip').trigger('click')
    await buttonByText(wrapper, '打开到工作台').trigger('click')
    await buttonByText(wrapper, '保存查询').trigger('click')
    await buttonByText(wrapper, 'AI 深度分析').trigger('click')
    await buttonByText(wrapper, '趋势预测').trigger('click')
    await buttonByText(wrapper, '基于此结果继续提问').trigger('click')
    await wrapper.find('.toolbar-question').trigger('click')
    await wrapper.find('.toolbar-dashboard').trigger('click')

    expect(wrapper.emitted('follow-up')).toEqual([
      ['只看最近 7 天'],
      ['只看华东']
    ])
    expect(wrapper.emitted('open-workbench')).toEqual([['SELECT region, amount FROM orders']])
    expect(wrapper.emitted('save-sql')).toEqual([[turn]])
    expect(wrapper.emitted('analyze-result')).toEqual([[turn]])
    expect(wrapper.emitted('forecast-trend')).toEqual([[turn]])
    expect(wrapper.emitted('ask-again')).toEqual([[turn]])
    expect(wrapper.emitted('add-to-dashboard')).toEqual([['turn-user-flow', 'column']])
    wrapper.unmount()
  })

  it('表格 CSV 导出逐字节保留 BOM、NULL、逗号和双引号转义', async () => {
    const wrapper = mountCard()
    const resultDropdown = wrapper.findComponent(DropdownStub)
    resultDropdown.vm.$emit('command', 'csv')

    await vi.waitFor(() => expect(mocks.saveBlob).toHaveBeenCalledTimes(1))
    const [filename, blob] = mocks.saveBlob.mock.calls[0] as [string, Blob]
    expect(filename).toMatch(/^各地区销售额-\d+\.csv$/)
    expect(blob.type).toBe('text/csv')
    expect(await blob.text()).toBe(
      '﻿region,amount\n' +
      '华东,120\n' +
      '"华南,总部",80\n' +
      '"华北""分部",\\N'
    )
    expect(mocks.messages.success).toHaveBeenCalledWith(expect.stringMatching(/^已导出 各地区销售额-\d+\.csv（CSV，3 行，/))
    wrapper.unmount()
  })

  it('表格 JSON 导出只包含结果列和值，并保持 null 与数值类型', async () => {
    const wrapper = mountCard()
    const resultDropdown = wrapper.findComponent(DropdownStub)
    resultDropdown.vm.$emit('command', 'json')

    await vi.waitFor(() => expect(mocks.saveBlob).toHaveBeenCalledTimes(1))
    const [filename, blob] = mocks.saveBlob.mock.calls[0] as [string, Blob]
    expect(filename).toMatch(/^各地区销售额-\d+\.json$/)
    expect(blob.type).toBe('application/json;charset=utf-8')
    expect(JSON.parse(await blob.text())).toEqual(makeResult().data)
    expect(JSON.parse(await blob.text())[2].amount).toBeNull()
    wrapper.unmount()
  })

  it('busy 状态精确禁用重跑、分析和预测动作', async () => {
    const staleWrapper = mountCard(makeTurn(), null, true)
    expect(buttonByText(staleWrapper, '重新执行').attributes('disabled')).toBeDefined()
    await buttonByText(staleWrapper, '重新执行').trigger('click')
    expect(staleWrapper.emitted('rerun')).toBeUndefined()
    staleWrapper.unmount()

    const resultWrapper = mountCard(makeTurn(), makeResult(), true)
    expect(buttonByText(resultWrapper, 'AI 深度分析').attributes('disabled')).toBeDefined()
    expect(buttonByText(resultWrapper, '趋势预测').attributes('disabled')).toBeDefined()
    await nextTick()
    resultWrapper.unmount()
  })
})
