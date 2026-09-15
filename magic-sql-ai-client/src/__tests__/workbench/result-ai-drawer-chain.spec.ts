import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h } from 'vue'
import OutputPanel from '../../components/workbench/OutputPanel.vue'
import ResultAiDrawer from '../../components/workbench/ResultAiDrawer.vue'

/**
 * 隔离复现（配合 e2e/tests/24-result-ai-workbench-chain.spec.ts）：
 * OutputPanel 的 result-ai-submit → resultAiQuestionHandler → 注册表 resolve →
 * 抽屉 answer/loading props 更新这条链，在组件层是否闭环。
 * E2E 现象：请求已返回 code=200 但抽屉永远停留在「正在分析」。
 */

// ElDrawer 直通渲染：把插槽内容平铺，避免 teleport 影响断言
const ElDrawerPassthrough = defineComponent({
  name: 'ElDrawer',
  inheritAttrs: false,
  props: { modelValue: { type: Boolean, default: false } },
  setup(props, { slots }) {
    return () => h('div', { class: 'drawer-passthrough', 'data-open': String(props.modelValue) }, slots.default?.())
  },
})

function baseProps() {
  const rows = [
    { region: 'north', amount: 12.5 },
    { region: 'south', amount: 25.75 },
  ]
  return {
    running: false,
    resultState: {
      breadcrumb: 'sales / orders',
      subtitle: '共 2 行',
      kind: 'grid' as const,
      columns: [
        { prop: 'region', label: 'region' },
        { prop: 'amount', label: 'amount' },
      ],
      rows,
    },
    modelValue: 'result',
    showDataTab: false,
    showTableListTab: false,
    search: '',
    displayedRowTotal: rows.length,
    rawRowTotal: rows.length,
    pagedRows: rows,
    gridColumns: [
      { key: 'region', title: 'region' },
      { key: 'amount', title: 'amount' },
    ],
    persistenceKey: 'workbench-result:1:tab-1',
    dataSourceId: 4601,
    databaseName: 'sales',
    dbType: 'MYSQL',
    runningLog: { sql: 'SELECT region, amount FROM orders', sqlPreview: 'SELECT region, amount FROM orders', startedAt: Date.now() },
    filteredTotal: rows.length,
    page: 1,
    pageSize: 100,
    tableRows: rows,
    dataViewMode: 'grid' as const,
  }
}

describe('结果集 AI 提交链（OutputPanel ↔ ResultAiDrawer）', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('handler resolve 后抽屉 answer 更新、loading 清除', async () => {
    const handler = vi.fn().mockResolvedValue('E2E-RESULT-AI-OVERVIEW-4601')
    const wrapper = mount(OutputPanel, {
      props: { ...baseProps(), resultAiQuestionHandler: handler },
      global: {
        stubs: {
          ElDrawer: ElDrawerPassthrough,
          DataGrid: true, ElInput: true, ElSelect: true, ElOption: true,
          ElButton: true, ElIcon: true, ElPagination: true, ElDialog: true,
          ElTable: true, ElTableColumn: true, ElTooltip: true, ElTag: true,
          ElDropdown: true, ElDropdownMenu: true, ElDropdownItem: true,
          ElDatePicker: true, ElSegmented: true, ElEmpty: true,
          MonacoSqlEditor: true, CellValueViewer: true, RowCompareDialog: true,
          ImportPreviewConfirmDialog: true,
        },
      },
    })

    const drawer = wrapper.findComponent(ResultAiDrawer)
    expect(drawer.exists(), '结果面板必须渲染 ResultAiDrawer').toBe(true)

    await drawer.vm.$emit('result-ai-submit', {
      question: '哪个区域金额更高？',
      context: {
        executedSql: 'SELECT region, amount FROM orders',
        rowCount: 2,
        columns: [{ name: 'region', dataType: 'string' }, { name: 'amount', dataType: 'number' }],
        sampleRows: rows2(),
      } as never,
    })
    await flushPromises()

    expect(handler, 'handler 必须被调用一次').toHaveBeenCalledTimes(1)
    expect(drawer.props('loading'), 'resolve 后 loading 必须清除').toBe(false)
    expect(drawer.props('answer'), 'answer 必须写入抽屉').toBe('E2E-RESULT-AI-OVERVIEW-4601')
  })

  it('下一步 SQL：handler 返回候选渲染进抽屉，打开候选转发 open-sql', async () => {
    const nextHandler = vi.fn().mockResolvedValue([
      { sql: 'SELECT region, SUM(amount) FROM orders GROUP BY region', explanation: '按区域汇总金额' },
    ])
    const wrapper = mount(OutputPanel, {
      props: { ...baseProps(), resultAiNextQueryHandler: nextHandler },
      global: {
        stubs: {
          ElDrawer: ElDrawerPassthrough,
          DataGrid: true, ElInput: true, ElSelect: true, ElOption: true,
          ElButton: true, ElIcon: true, ElPagination: true, ElDialog: true,
          ElTable: true, ElTableColumn: true, ElTooltip: true, ElTag: true,
          ElDropdown: true, ElDropdownMenu: true, ElDropdownItem: true,
          ElDatePicker: true, ElSegmented: true, ElEmpty: true,
          MonacoSqlEditor: true, CellValueViewer: true, RowCompareDialog: true,
          ImportPreviewConfirmDialog: true,
        },
      },
    })

    const drawer = wrapper.findComponent(ResultAiDrawer)
    await drawer.vm.$emit('generate-next-query', {
      intent: '按区域汇总',
      context: {
        executedSql: 'SELECT region, amount FROM orders',
        rowCount: 2,
        columns: [{ name: 'region', dataType: 'string' }, { name: 'amount', dataType: 'number' }],
        sampleRows: rows2(),
      } as never,
    })
    await flushPromises()

    expect(nextHandler).toHaveBeenCalledTimes(1)
    expect(nextHandler.mock.calls[0][0].intent).toBe('按区域汇总')
    expect(drawer.props('nextQueryLoading')).toBe(false)
    expect(drawer.props('nextQueryCandidates')).toEqual([
      { sql: 'SELECT region, SUM(amount) FROM orders GROUP BY region', explanation: '按区域汇总金额' },
    ])

    // 打开候选 → OutputPanel 以当前结果上下文转发 open-sql 并关闭抽屉
    await drawer.vm.$emit('open-next-sql', 'SELECT region, SUM(amount) FROM orders GROUP BY region')
    const openEvents = wrapper.emitted('open-sql')
    expect(openEvents, '必须转发 open-sql').toBeTruthy()
    const [sql, context] = (openEvents![0] as unknown[])
    expect(sql).toBe('SELECT region, SUM(amount) FROM orders GROUP BY region')
    expect((context as { dataSourceId?: number }).dataSourceId).toBe(4601)
  })
})

function rows2() {
  return [
    { region: 'north', amount: 12.5 },
    { region: 'south', amount: 25.75 },
  ]
}
