import { mount, flushPromises } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick } from 'vue'
import AskDataView from '../views/AskDataView.vue'
import AskTurnCard from '../components/askdata/AskTurnCard.vue'
import { i18n } from '../i18n'

const mocks = vi.hoisted(() => ({
  generateSql: vi.fn(),
  askDataWithSnapshot: vi.fn(),
  fixSql: vi.fn(),
  analyzeResult: vi.fn(),
  executeSelect: vi.fn(),
  getSmartSchemaContext: vi.fn(),
  getTableDetail: vi.fn(),
  createSavedQuery: vi.fn(),
  createDashboard: vi.fn(),
  routerPush: vi.fn(),
  fetchDataSources: vi.fn(),
  loadDatabasesForConnection: vi.fn(),
  loadSchemasForDatabase: vi.fn(),
  loadTablesForDatabase: vi.fn(),
  messages: {
    success: vi.fn(),
    error: vi.fn(),
    warning: vi.fn(),
    info: vi.fn()
  }
}))

vi.mock('../api/ai', () => ({
  generateSql: mocks.generateSql,
  askDataWithSnapshot: mocks.askDataWithSnapshot,
  fixSql: mocks.fixSql,
  analyzeResult: mocks.analyzeResult
}))
vi.mock('../api/sql', () => ({ executeSelect: mocks.executeSelect }))
vi.mock('../api/metadata', () => ({
  getSmartSchemaContext: mocks.getSmartSchemaContext,
  getTableDetail: mocks.getTableDetail
}))
vi.mock('../api/saved-queries', () => ({ createSavedQuery: mocks.createSavedQuery }))
vi.mock('../api/bi-dashboard', () => ({ createDashboard: mocks.createDashboard }))
vi.mock('vue-router', () => ({ useRouter: () => ({ push: mocks.routerPush }) }))
vi.mock('element-plus', () => ({
  ElMessage: mocks.messages,
  ElMessageBox: { prompt: vi.fn(), confirm: vi.fn() }
}))
vi.mock('../stores/datasource', () => ({
  useDataSourceStore: () => ({
    dataSourceList: [{ id: 7, name: '主库', dbType: 'MYSQL', databaseName: 'salesdb' }],
    fetchDataSources: mocks.fetchDataSources,
    loadDatabasesForConnection: mocks.loadDatabasesForConnection,
    loadSchemasForDatabase: mocks.loadSchemasForDatabase,
    loadTablesForDatabase: mocks.loadTablesForDatabase
  })
}))

const ButtonStub = defineComponent({
  name: 'ElButton',
  inheritAttrs: false,
  props: ['loading', 'disabled'],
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

const InputStub = defineComponent({
  name: 'ElInput',
  inheritAttrs: false,
  props: ['modelValue', 'type', 'disabled', 'placeholder'],
  emits: ['update:modelValue'],
  setup(props, { attrs, emit }) {
    return () => h(props.type === 'textarea' ? 'textarea' : 'input', {
      ...attrs,
      value: props.modelValue,
      disabled: Boolean(props.disabled),
      placeholder: props.placeholder,
      onInput: (event: Event) => emit('update:modelValue', (event.target as HTMLInputElement).value)
    })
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

const PopoverStub = defineComponent({
  name: 'ElPopover',
  setup(_, { slots }) {
    return () => h('div', { class: 'popover-stub' }, [slots.reference?.(), slots.default?.()])
  }
})

const DataGridStub = defineComponent({
  name: 'DataGrid',
  props: ['columns', 'rows'],
  setup(props) {
    return () => h('div', { class: 'data-grid-stub' }, JSON.stringify(props.rows))
  }
})

const ChartToolbarStub = defineComponent({
  name: 'ChartToolbar',
  emits: ['update:chart-mode', 'add-to-dashboard', 'quick-question'],
  setup(_, { emit }) {
    return () => h('div', { class: 'chart-toolbar-stub' }, [
      h('button', { class: 'chart-mode-action', onClick: () => emit('update:chart-mode', 'line') }, '切换折线'),
      h('button', { class: 'dashboard-action', onClick: () => emit('add-to-dashboard') }, '加入看板'),
      h('button', { class: 'quick-question', onClick: () => emit('quick-question', '只看最近 7 天') }, '快捷追问')
    ])
  }
})

const ChartSelectionDrawerStub = defineComponent({
  name: 'ChartSelectionDrawer',
  props: ['visible', 'sessions'],
  emits: ['update:visible', 'confirm'],
  setup(props, { emit }) {
    return () => props.visible
      ? h('div', { class: 'chart-selection-drawer-stub' }, [
          h('button', {
            class: 'confirm-dashboard',
            onClick: () => emit('confirm', props.sessions?.[0]?.charts || [])
          }, '确认加入看板')
        ])
      : null
  }
})

const tableDetail = {
  tableName: 'orders',
  tableComment: '订单表',
  columns: [
    { columnName: 'region', dataType: 'varchar', columnSize: 32, decimalDigits: null, nullable: false, defaultValue: '', columnComment: '地区', primaryKey: false, autoIncrement: false },
    { columnName: 'amount', dataType: 'decimal', columnSize: 10, decimalDigits: 2, nullable: false, defaultValue: '', columnComment: '金额', primaryKey: false, autoIncrement: false }
  ],
  indices: []
}

const firstResult = {
  success: true,
  message: 'ok',
  columns: ['region', 'amount'],
  data: [
    { region: '华东', amount: 120 },
    { region: '华南', amount: 80 }
  ],
  rowCount: 2,
  executionTime: 18,
  sqlType: 'SELECT'
}

function answer(overrides: Record<string, unknown> = {}) {
  return {
    answer: '华东销售额最高',
    rawResponse: '',
    usedTables: ['orders'],
    usedColumns: ['region', 'amount'],
    rowCount: 2,
    sampleRowCount: 2,
    sampleRange: '前 2 行',
    elapsedMs: 35,
    confidence: '高',
    followUps: ['只看最近 7 天'],
    chartSuggestion: '柱状图对比',
    ...overrides
  }
}

function mountView() {
  return mount(AskDataView, {
    global: {
      plugins: [i18n],
      stubs: {
        ElButton: ButtonStub,
        ElInput: InputStub,
        ElSelect: Passthrough,
        ElOption: true,
        ElOptionGroup: Passthrough,
        ElDropdown: DropdownStub,
        ElDropdownMenu: Passthrough,
        ElDropdownItem: Passthrough,
        ElPopover: PopoverStub,
        ElIcon: Passthrough,
        ElSkeleton: true,
        ElTabs: Passthrough,
        ElTabPane: Passthrough,
        DataGrid: DataGridStub,
        ChartToolbar: ChartToolbarStub,
        ChartSelectionDrawer: ChartSelectionDrawerStub,
        AnalysisCard: true,
        PredictionCard: true,
        Teleport: true
      }
    }
  })
}

async function readyView() {
  const wrapper = mountView()
  await vi.waitFor(() => expect(mocks.loadTablesForDatabase).toHaveBeenCalledWith(7, 'salesdb', 'public'))
  await flushPromises()
  return wrapper
}

function composer(wrapper: ReturnType<typeof mountView>) {
  return wrapper.find('.composer textarea')
}

async function submit(wrapper: ReturnType<typeof mountView>, question: string) {
  await composer(wrapper).setValue(question)
  const send = wrapper.findAll('.composer button').find(button => button.text() === '发送')
  expect(send).toBeDefined()
  await send!.trigger('click')
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

describe('AskDataView 真实用户流程', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    sessionStorage.clear()
    i18n.global.locale.value = 'zh-CN'
    mocks.fetchDataSources.mockResolvedValue([{ id: 7, name: '主库', dbType: 'MYSQL', databaseName: 'salesdb' }])
    mocks.loadDatabasesForConnection.mockResolvedValue(['salesdb'])
    mocks.loadSchemasForDatabase.mockResolvedValue(['public'])
    mocks.loadTablesForDatabase.mockResolvedValue(['orders'])
    mocks.getTableDetail.mockResolvedValue(tableDetail)
    mocks.getSmartSchemaContext.mockResolvedValue({
      tables: ['orders'],
      columns: { orders: ['region', 'amount'] },
      columnDetails: { orders: ['region varchar', 'amount decimal'] }
    })
    mocks.generateSql.mockResolvedValue({
      sql: 'SELECT region, amount FROM orders',
      explanation: '按地区汇总',
      rawResponse: ''
    })
    mocks.executeSelect.mockResolvedValue(firstResult)
    mocks.askDataWithSnapshot.mockResolvedValue(answer())
    mocks.createDashboard.mockResolvedValue({ id: 99 })
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  it('页面标题随语言切换更新', async () => {
    const wrapper = mountView()

    expect(wrapper.find('h1').text()).toBe('AI 问数')

    i18n.global.locale.value = 'en-US'
    await wrapper.vm.$nextTick()

    expect(wrapper.find('h1').text()).toBe('Ask Data')
  })

  it('会话列表收进头部历史会话入口，侧栏不再内嵌，标题自动提取首个问题', async () => {
    const wrapper = await readyView()

    // 侧栏不再内嵌会话列表，入口在头部按钮
    expect(wrapper.find('.ask-side .session-history').exists()).toBe(false)
    const headerActions = wrapper.find('.ask-header-actions')
    expect(headerActions.text()).toContain('历史会话')
    expect(headerActions.text()).toContain('新会话')

    await submit(wrapper, '各地区销售额')
    await vi.waitFor(() => expect(wrapper.findComponent(AskTurnCard).props('turn').status).toBe('done'))

    // 历史会话弹层列出会话，标题取首个问题而非"未命名会话"
    await vi.waitFor(() => expect(wrapper.find('.session-item').exists()).toBe(true))
    expect(wrapper.find('.session-item .session-title').text()).toBe('各地区销售额')
    wrapper.unmount()
  })

  it('输入框回车直接发送，Shift+Enter 换行不发送', async () => {
    const wrapper = await readyView()
    await composer(wrapper).setValue('各地区销售额')

    await composer(wrapper).trigger('keydown', { key: 'Enter', shiftKey: true })
    await flushPromises()
    expect(mocks.generateSql).not.toHaveBeenCalled()

    await composer(wrapper).trigger('keydown', { key: 'Enter' })
    await vi.waitFor(() => expect(wrapper.findComponent(AskTurnCard).props('turn').status).toBe('done'))
    expect(mocks.generateSql).toHaveBeenCalledTimes(1)
    wrapper.unmount()
  })

  it('首轮请求冻结完整作用域，并把 SQL 结果与回答逐项映射到真实卡片 UI', async () => {
    const wrapper = await readyView()
    await submit(wrapper, '各地区销售额')

    await vi.waitFor(() => expect(wrapper.text()).toContain('华东销售额最高'))

    expect(mocks.generateSql).toHaveBeenCalledTimes(1)
    const [generatePayload, generateSignal] = mocks.generateSql.mock.calls[0]
    expect(generatePayload).toEqual({
      dataSourceId: 7,
      databaseName: 'salesdb',
      description: '各地区销售额\n\n要求：只生成用于查询数据的只读 SQL，必须限制最多 200 行。',
      schemaContext: 'Table: orders\n  - region varchar\n  - amount decimal',
      dbType: 'MYSQL',
      temperature: 0.1
    })
    expect(generateSignal).toBeInstanceOf(AbortSignal)
    expect(generateSignal.aborted).toBe(false)

    const limitedSql = 'SELECT region, amount FROM orders\nLIMIT 200'
    expect(mocks.executeSelect).toHaveBeenCalledWith({
      dataSourceId: 7,
      databaseName: 'salesdb',
      schemaName: 'public',
      sql: limitedSql,
      limit: 200,
      maxRows: 200
    }, generateSignal)
    expect(mocks.askDataWithSnapshot).toHaveBeenCalledWith({
      dataSourceId: 7,
      databaseName: 'salesdb',
      schemaName: 'public',
      dbType: 'MYSQL',
      executedSql: limitedSql,
      question: '各地区销售额',
      tableName: undefined,
      rowCount: 2,
      columns: [
        { name: 'region', dataType: 'string' },
        { name: 'amount', dataType: 'number' }
      ],
      sampleRows: firstResult.data,
      summary: '主库 / salesdb / public / 结果 2 行 / 样例 2 行 / SQL 耗时 18 ms'
    }, generateSignal)

    const cards = wrapper.findAllComponents(AskTurnCard)
    expect(cards).toHaveLength(1)
    expect(cards[0].props('turn')).toMatchObject({
      question: '各地区销售额',
      sql: limitedSql,
      answer: '华东销售额最高',
      explanation: '按地区汇总',
      followUps: ['只看最近 7 天'],
      chartMode: 'column',
      status: 'done',
      elapsedMs: 18,
      answerMeta: {
        usedTables: ['orders'],
        usedColumns: ['region', 'amount'],
        rowCount: 2,
        sampleRange: '前 2 行',
        aiElapsedMs: 35,
        confidence: '高'
      }
    })
    expect(cards[0].props('result')).toEqual(firstResult)
    expect(wrapper.findComponent(DataGridStub).props('rows')).toEqual(firstResult.data)
    expect(wrapper.text()).toContain('2 行 · 18 ms')
    expect(wrapper.text()).toContain('表：orders')
    expect(wrapper.text()).toContain('字段：region、amount')
    wrapper.unmount()
  })

  it('点击真实回答追问会携带最近轮次、previousQuestion/previousSql，并产生第二轮结果', async () => {
    mocks.generateSql
      .mockResolvedValueOnce({ sql: 'SELECT region, amount FROM orders', explanation: '首轮', rawResponse: '' })
      .mockResolvedValueOnce({ sql: "SELECT region, amount FROM orders WHERE day >= CURRENT_DATE - 7", explanation: '追问', rawResponse: '' })
    mocks.executeSelect
      .mockResolvedValueOnce(firstResult)
      .mockResolvedValueOnce({ ...firstResult, data: [{ region: '华东', amount: 50 }], rowCount: 1, executionTime: 9 })
    mocks.askDataWithSnapshot
      .mockResolvedValueOnce(answer())
      .mockResolvedValueOnce(answer({ answer: '最近 7 天华东为 50', rowCount: 1, sampleRowCount: 1, sampleRange: '前 1 行', followUps: [] }))

    const wrapper = await readyView()
    await submit(wrapper, '各地区销售额')
    await vi.waitFor(() => expect(wrapper.find('.follow-up-chip').exists()).toBe(true))
    await wrapper.find('.follow-up-chip').trigger('click')
    await vi.waitFor(() => expect(wrapper.text()).toContain('最近 7 天华东为 50'))

    expect(mocks.generateSql).toHaveBeenCalledTimes(2)
    const firstSql = 'SELECT region, amount FROM orders\nLIMIT 200'
    expect(mocks.generateSql.mock.calls[1][0]).toEqual({
      dataSourceId: 7,
      databaseName: 'salesdb',
      description: [
        '前几轮对话:',
        'Q1: 各地区销售额',
        `SQL1: ${firstSql}`,
        '',
        '本轮问题：只看最近 7 天',
        '',
        '这是追问。上一次问题：各地区销售额',
        '上一次 SQL：',
        firstSql,
        '请继承上一次 SQL、结果字段和筛选条件来生成下一步只读查询。',
        '',
        '要求：只生成用于查询数据的只读 SQL，必须限制最多 200 行。'
      ].join('\n'),
      schemaContext: 'Table: orders\n  - region varchar\n  - amount decimal',
      dbType: 'MYSQL',
      temperature: 0.1
    })
    expect(mocks.askDataWithSnapshot.mock.calls[1][0]).toMatchObject({
      question: '只看最近 7 天',
      executedSql: "SELECT region, amount FROM orders WHERE day >= CURRENT_DATE - 7\nLIMIT 200",
      rowCount: 1,
      sampleRows: [{ region: '华东', amount: 50 }]
    })
    expect(wrapper.findAllComponents(AskTurnCard).map(card => card.props('turn').status)).toEqual(['done', 'done'])
    expect(wrapper.findAll('.question-bubble').map(node => node.text())).toEqual(['各地区销售额', '只看最近 7 天'])
    wrapper.unmount()
  })

  it('SQL 业务成功时直接生成回答，不调用自动修复', async () => {
    const wrapper = await readyView()
    await submit(wrapper, '各地区销售额')

    await vi.waitFor(() => expect(wrapper.findComponent(AskTurnCard).props('turn').status).toBe('done'))
    expect(mocks.executeSelect).toHaveBeenCalledTimes(1)
    expect(mocks.fixSql).not.toHaveBeenCalled()
    expect(mocks.askDataWithSnapshot).toHaveBeenCalledTimes(1)
    wrapper.unmount()
  })

  it('SQL 业务失败时调用 fix-sql，并用修复后的 SQL 重试成功', async () => {
    const initialSql = 'SELECT region, amount FROM orders\nLIMIT 200'
    const fixedSql = 'SELECT region, amount FROM orders ORDER BY region\nLIMIT 200'
    const errorMessage = "Unknown column 'missing_amount' in 'field list'"
    mocks.executeSelect
      .mockResolvedValueOnce({ ...firstResult, success: false, message: errorMessage, columns: [], data: [], rowCount: 0 })
      .mockResolvedValueOnce(firstResult)
    mocks.fixSql.mockResolvedValueOnce({
      originalSql: initialSql,
      fixedSql: 'SELECT region, amount FROM orders ORDER BY region',
      reason: '使用真实存在的字段',
      rawResponse: ''
    })

    const wrapper = await readyView()
    await submit(wrapper, '各地区销售额')

    await vi.waitFor(() => expect(wrapper.findComponent(AskTurnCard).props('turn').status).toBe('done'))
    const signal = mocks.executeSelect.mock.calls[0][1] as AbortSignal
    expect(mocks.fixSql).toHaveBeenCalledTimes(1)
    expect(mocks.fixSql).toHaveBeenCalledWith({
      sql: initialSql,
      errorMessage,
      dbType: 'MYSQL',
      schemaContext: 'Table: orders\n  - region varchar\n  - amount decimal'
    }, signal)
    expect(mocks.executeSelect).toHaveBeenCalledTimes(2)
    expect(mocks.executeSelect.mock.calls.map(call => call[0].sql)).toEqual([initialSql, fixedSql])
    expect(mocks.askDataWithSnapshot).toHaveBeenCalledWith(
      expect.objectContaining({ executedSql: fixedSql, rowCount: 2, sampleRows: firstResult.data }),
      signal
    )
    expect(wrapper.findComponent(AskTurnCard).props('turn')).toMatchObject({
      status: 'done',
      sql: fixedSql,
      originalSql: initialSql,
      autoFixed: true,
      autoFixReason: '使用真实存在的字段'
    })
    wrapper.unmount()
  })

  it('修复后的 SQL 再次业务失败时停止重试，保留修复建议且不生成回答', async () => {
    const initialSql = 'SELECT region, amount FROM orders\nLIMIT 200'
    const retryError = 'You have an error in your SQL syntax'
    mocks.executeSelect
      .mockResolvedValueOnce({ ...firstResult, success: false, message: "Unknown column 'missing_amount' in 'field list'", columns: [], data: [], rowCount: 0 })
      .mockResolvedValueOnce({ ...firstResult, success: false, message: retryError, columns: [], data: [], rowCount: 0 })
    mocks.fixSql.mockResolvedValueOnce({
      originalSql: initialSql,
      fixedSql: 'SELECT broken FROM orders',
      reason: '尝试替换字段',
      rawResponse: ''
    })

    const wrapper = await readyView()
    await submit(wrapper, '各地区销售额')

    await vi.waitFor(() => expect(wrapper.findComponent(AskTurnCard).props('turn').status).toBe('error'))
    expect(mocks.executeSelect).toHaveBeenCalledTimes(2)
    expect(mocks.fixSql).toHaveBeenCalledTimes(1)
    expect(mocks.askDataWithSnapshot).not.toHaveBeenCalled()
    expect(wrapper.findComponent(AskTurnCard).props('turn')).toMatchObject({
      status: 'error',
      error: retryError,
      repairFixedSql: 'SELECT broken FROM orders',
      repairReason: '尝试替换字段'
    })
    wrapper.unmount()
  })

  it('请求失败时把原始错误写入轮次并显示，不继续执行 SQL 或生成回答', async () => {
    mocks.generateSql.mockRejectedValueOnce(new Error('模型网关不可用'))
    const wrapper = await readyView()
    await submit(wrapper, '查询异常')

    await vi.waitFor(() => expect(wrapper.find('.turn-error').exists()).toBe(true))
    expect(wrapper.find('.turn-error').text()).toContain('执行失败')
    expect(wrapper.find('.turn-error').text()).toContain('模型网关不可用')
    expect(wrapper.findComponent(AskTurnCard).props('turn')).toMatchObject({
      question: '查询异常',
      status: 'error',
      error: '模型网关不可用'
    })
    expect(mocks.messages.error).toHaveBeenCalledWith('模型网关不可用')
    expect(mocks.executeSelect).not.toHaveBeenCalled()
    expect(mocks.askDataWithSnapshot).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('停止会中止同一 AbortSignal、把当前轮收敛为取消错误并丢弃迟到响应', async () => {
    const pending = deferred<{ sql: string; explanation: string; rawResponse: string }>()
    mocks.generateSql.mockReturnValueOnce(pending.promise)
    const wrapper = await readyView()
    await submit(wrapper, '慢查询')
    await vi.waitFor(() => expect(mocks.generateSql).toHaveBeenCalledTimes(1))

    const signal = mocks.generateSql.mock.calls[0][1] as AbortSignal
    const stop = wrapper.findAll('.composer button').find(button => button.text() === '停止')
    expect(stop).toBeDefined()
    await stop!.trigger('click')
    expect(signal.aborted).toBe(true)
    expect(mocks.messages.info).toHaveBeenCalledWith('已停止问数')

    pending.resolve({ sql: 'SELECT late_response FROM orders', explanation: '迟到', rawResponse: '' })
    await flushPromises()
    await nextTick()

    expect(mocks.executeSelect).not.toHaveBeenCalled()
    expect(mocks.askDataWithSnapshot).not.toHaveBeenCalled()
    expect(wrapper.text()).not.toContain('late_response')
    expect(wrapper.findComponent(AskTurnCard).props('turn')).toMatchObject({
      question: '慢查询',
      status: 'error',
      error: '问数已取消'
    })
    expect(wrapper.find('.turn-running').exists()).toBe(false)
    expect(wrapper.find('.turn-error p').text()).toBe('问数已取消')
    wrapper.unmount()
  })

  it('新完成轮次首次加入看板立即可选，并在切换图表后生成精确 widget payload', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(1700000000000)
    const wrapper = await readyView()
    await submit(wrapper, '各地区销售额')
    await vi.waitFor(() => expect(wrapper.find('.dashboard-action').exists()).toBe(true))

    const cardTurn = wrapper.findComponent(AskTurnCard).props('turn')
    expect(cardTurn).toMatchObject({ status: 'done', chartMode: 'column' })
    await wrapper.find('.dashboard-action').trigger('click')
    const drawer = wrapper.findComponent(ChartSelectionDrawerStub)
    expect(drawer.props('visible')).toBe(true)
    expect(drawer.props('sessions')).toEqual([{
      id: expect.stringMatching(/^sess-/),
      title: '各地区销售额',
      chartCount: 1,
      time: expect.any(String),
      charts: [{
        id: expect.stringMatching(/^turn-/),
        title: '各地区销售额',
        sql: 'SELECT region, amount FROM orders\nLIMIT 200',
        mode: 'column',
        dataSourceId: 7,
        databaseName: 'salesdb',
        schemaName: 'public'
      }]
    }])

    await wrapper.find('.chart-mode-action').trigger('click')
    await vi.waitFor(() => expect(drawer.props('sessions')).toHaveLength(1))
    expect(drawer.props('sessions')).toEqual([{
      id: expect.stringMatching(/^sess-/),
      title: '各地区销售额',
      chartCount: 1,
      time: expect.any(String),
      charts: [{
        id: expect.stringMatching(/^turn-/),
        title: '各地区销售额',
        sql: 'SELECT region, amount FROM orders\nLIMIT 200',
        mode: 'line',
        dataSourceId: 7,
        databaseName: 'salesdb',
        schemaName: 'public'
      }]
    }])

    await wrapper.find('.confirm-dashboard').trigger('click')
    await vi.waitFor(() => expect(mocks.createDashboard).toHaveBeenCalledTimes(1))
    const payload = mocks.createDashboard.mock.calls[0][0]
    expect(payload.description).toBe('从 AI 问数会话创建，包含 1 个图表')
    expect(payload.name).toMatch(/^各地区销售额 - /)
    expect(JSON.parse(payload.layout)).toEqual([{
      i: 'widget-1700000000000-0',
      x: 0,
      y: 0,
      w: 6,
      h: 4,
      title: '各地区销售额',
      sql: 'SELECT region, amount FROM orders\nLIMIT 200',
      dataSourceId: 7,
      databaseName: 'salesdb',
      schemaName: 'public',
      chartMode: 'line',
      showLabel: true,
      thousandsColumns: []
    }])
    expect(mocks.messages.success).toHaveBeenCalledWith(expect.stringMatching(/^已创建看板：各地区销售额 - /))
    expect(drawer.props('visible')).toBe(false)
    wrapper.unmount()
  })

  it('首轮懒创建会话保留完整作用域，导出立即包含完成问答且不泄漏结果行', async () => {
    const createObjectURL = vi.fn((_blob: Blob) => 'blob:session-export')
    const revokeObjectURL = vi.fn((_url: string) => undefined)
    Object.assign(URL, { createObjectURL, revokeObjectURL })
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined)

    const wrapper = await readyView()
    await wrapper.findAll('.table-item')[1].trigger('click')
    await submit(wrapper, '各地区销售额')
    await vi.waitFor(() => expect(wrapper.findComponent(AskTurnCard).props('turn').status).toBe('done'))
    expect(wrapper.find('.session-item').exists()).toBe(true)

    await vi.waitFor(() => {
      const storedSessions = JSON.parse(localStorage.getItem('ai.sessions.askdata.v1') || '[]')
      expect(storedSessions).toHaveLength(1)
      expect(storedSessions[0].context).toEqual({
        connectionId: 7,
        connectionName: '主库',
        database: 'salesdb',
        schemaName: 'public',
        tableName: 'orders',
        dbType: 'MYSQL'
      })
      expect(storedSessions[0].messages[0].askTurns[0]).toMatchObject({
        question: '各地区销售额',
        status: 'done',
        sql: 'SELECT region, amount FROM orders\nLIMIT 200',
        answer: '华东销售额最高'
      })
    })

    const sessionDropdown = wrapper.find('.session-item').findComponent(DropdownStub)
    sessionDropdown.vm.$emit('command', 'export')
    await nextTick()

    expect(createObjectURL).toHaveBeenCalledTimes(1)
    const exported = JSON.parse(await (createObjectURL.mock.calls[0][0] as Blob).text())
    expect(exported.version).toBe('1.0')
    expect(exported.session).toEqual({
      id: expect.stringMatching(/^sess-/),
      title: '各地区销售额',
      createdAt: expect.any(Number)
    })
    expect(exported.turns).toEqual([{
      question: '各地区销售额',
      sql: 'SELECT region, amount FROM orders\nLIMIT 200',
      answer: '华东销售额最高',
      explanation: '按地区汇总',
      chartMode: 'column',
      status: 'done',
      elapsedMs: 18
    }])
    expect(JSON.stringify(exported)).not.toContain('华南')
    expect(click).toHaveBeenCalledTimes(1)
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:session-export')
    expect(mocks.messages.success).toHaveBeenCalledWith('会话已导出')
    wrapper.unmount()
  })
})
