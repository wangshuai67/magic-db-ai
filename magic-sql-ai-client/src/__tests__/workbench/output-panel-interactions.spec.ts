import { defineComponent, h } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import OutputPanel from '../../components/workbench/OutputPanel.vue'

const mocks = vi.hoisted(() => ({
  searchSqlHistory: vi.fn(),
}))

vi.mock('vue-router', () => ({
  useRouter: () => ({ push: vi.fn() }),
}))

vi.mock('../../stores/databaseCapabilities', () => ({
  useDatabaseCapabilitiesStore: () => ({
    hasSnapshot: false,
    supports: vi.fn(() => true),
  }),
}))

vi.mock('../../stores/ui', () => ({
  useUiStore: () => ({ fontSize: 14, editorTabSize: 2 }),
}))

vi.mock('../../api/sql', () => ({
  searchSqlHistory: mocks.searchSqlHistory,
}))

const ElTabsStub = defineComponent({
  name: 'ElTabs',
  props: { modelValue: { type: String, default: '' } },
  setup(_, { slots }) {
    return () => h('div', { 'data-testid': 'result-tabs' }, slots.default?.())
  },
})

const ElTabPaneStub = defineComponent({
  name: 'ElTabPane',
  props: {
    name: { type: String, required: true },
    label: { type: String, required: true },
  },
  setup(props, { slots }) {
    return () => h('section', { 'data-tab': props.name }, [
      h('h2', props.label),
      slots.default?.(),
    ])
  },
})

const DataGridStub = defineComponent({
  name: 'DataGrid',
  props: {
    rows: { type: Array, default: () => [] },
    columns: { type: Array, default: () => [] },
    persistenceKey: { type: String, default: '' },
  },
  setup(props) {
    return () => h('div', {
      'data-testid': 'data-grid',
      'data-persistence-key': props.persistenceKey,
    }, JSON.stringify(props.rows))
  },
})

const ElEmptyStub = defineComponent({
  name: 'ElEmpty',
  props: { description: { type: String, default: '' } },
  setup(props) {
    return () => h('div', { 'data-testid': 'empty' }, props.description)
  },
})

function baseProps() {
  const tableRows = [
    { name: 'v_orders', type: '视图', schema: 'public' },
    { name: 'v_customers', type: '视图', schema: 'public' },
  ]
  return {
    running: false,
    resultState: {
      breadcrumb: 'analytics / public / 视图',
      subtitle: '共 2 个视图',
      kind: 'grid' as const,
      columns: [
        { prop: 'name', label: '名称' },
        { prop: 'type', label: '类型' },
        { prop: 'schema', label: 'Schema' },
      ],
      rows: tableRows,
    },
    modelValue: 'tables',
    showDataTab: false,
    showTableListTab: true,
    search: '',
    displayedRowTotal: tableRows.length,
    rawRowTotal: tableRows.length,
    pagedRows: [],
    gridColumns: [
      { key: 'name', title: '名称' },
      { key: 'type', title: '类型' },
      { key: 'schema', title: 'Schema' },
    ],
    persistenceKey: 'workbench:objects:6:analytics:public:views',
    filteredTotal: tableRows.length,
    page: 1,
    pageSize: 100,
    tableRows,
    dataViewMode: 'grid' as const,
    dataSourceId: 6,
    databaseName: 'analytics',
    schemaName: 'public',
  }
}

function mountPanel(overrides: Record<string, unknown> = {}) {
  return mount(OutputPanel, {
    props: { ...baseProps(), ...overrides },
    global: {
      stubs: {
        ElTabs: ElTabsStub,
        ElTabPane: ElTabPaneStub,
        ElEmpty: ElEmptyStub,
        DataGrid: DataGridStub,
        ElInput: true,
        ElSelect: true,
        ElOption: true,
        ElDatePicker: true,
        ElSegmented: true,
        ElDropdown: true,
        ElDropdownMenu: true,
        ElDropdownItem: true,
        ElButton: true,
        ElIcon: true,
        ElPagination: true,
        ElDrawer: true,
        ElDialog: true,
        ElTable: true,
        ElTableColumn: true,
        ElTooltip: true,
        ElCollapseTransition: true,
        MonacoSqlEditor: true,
        ResultAiDrawer: true,
        RowCompareDialog: true,
        DIcon: true,
      },
    },
  })
}

describe('OutputPanel 对象列表与控制台入口', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    mocks.searchSqlHistory.mockResolvedValue({ records: [], total: 0 })
  })

  it('渲染对象目录真实数据，同时保留控制台且不提前加载历史', () => {
    const wrapper = mountPanel()

    const objectsPane = wrapper.get('[data-tab="tables"]')
    expect(objectsPane.text()).toContain('analytics / public / 视图')
    expect(objectsPane.text()).toContain('共 2 个视图')
    expect(objectsPane.text()).toContain('v_orders')
    expect(objectsPane.text()).toContain('v_customers')
    expect(objectsPane.get('[data-testid="data-grid"]').attributes('data-persistence-key'))
      .toBe('workbench:objects:6:analytics:public:views:objects')

    expect(wrapper.get('[data-tab="console"]').text()).toContain('暂无执行历史')
    expect(mocks.searchSqlHistory).not.toHaveBeenCalled()
  })

  it('对象目录为空时显示明确的对象类型空态', () => {
    const wrapper = mountPanel({
      tableRows: [],
      displayedRowTotal: 0,
      rawRowTotal: 0,
      filteredTotal: 0,
      resultState: {
        ...baseProps().resultState,
        subtitle: '暂无视图',
        rows: [],
      },
    })

    expect(wrapper.get('[data-tab="tables"] [data-testid="empty"]').text()).toBe('暂无视图')
  })

  it('仅切换到控制台后按当前连接上下文懒加载历史', async () => {
    const wrapper = mountPanel()
    expect(mocks.searchSqlHistory).not.toHaveBeenCalled()

    await wrapper.setProps({ modelValue: 'console' })
    await flushPromises()

    expect(mocks.searchSqlHistory).toHaveBeenCalledTimes(1)
    expect(mocks.searchSqlHistory).toHaveBeenCalledWith({
      page: 1,
      pageSize: 20,
      dataSourceId: 6,
      databaseName: 'analytics',
    })
    expect(wrapper.get('[data-tab="console"]').text()).toContain('暂无执行历史')
  })
})
