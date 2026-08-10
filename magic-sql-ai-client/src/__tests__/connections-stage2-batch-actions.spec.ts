import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, inject, nextTick, provide, reactive, ref, toRef, type Ref } from 'vue'
import ConnectionsView from '../views/ConnectionsView.vue'

const hoisted = vi.hoisted(() => ({
  dataSourceList: [] as any[],
  fetchDataSources: vi.fn(),
  duplicate: vi.fn(),
  testMany: vi.fn(),
  moveMany: vi.fn(),
  removeMany: vi.fn(),
  setConnectionStatus: vi.fn(),
  prompt: vi.fn(),
  confirm: vi.fn(),
  purge: vi.fn(),
  setGroup: vi.fn(),
  messageSuccess: vi.fn(),
  messageWarning: vi.fn(),
  notification: vi.fn(),
  getDbTypes: vi.fn().mockResolvedValue([])
}))

const routeMock = reactive({ path: '/connections', query: {} as Record<string, string> })

vi.mock('vue-router', () => ({
  useRoute: () => routeMock,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() })
}))

vi.mock('element-plus', async importOriginal => {
  const actual = await importOriginal<typeof import('element-plus')>()
  return {
    ...actual,
    ElMessage: {
      success: hoisted.messageSuccess,
      warning: hoisted.messageWarning,
      error: vi.fn()
    },
    ElMessageBox: {
      prompt: hoisted.prompt,
      confirm: hoisted.confirm
    },
    ElNotification: hoisted.notification
  }
})

vi.mock('../stores/datasource', () => ({
  useDataSourceStore: () => ({
    dataSourceList: hoisted.dataSourceList,
    fetchDataSources: hoisted.fetchDataSources,
    duplicate: hoisted.duplicate,
    testMany: hoisted.testMany,
    moveMany: hoisted.moveMany,
    removeMany: hoisted.removeMany,
    importBatch: vi.fn(),
    getConnectionState: vi.fn(() => ({ status: 'unknown' })),
    setConnectionStatus: hoisted.setConnectionStatus,
    update: vi.fn(),
    create: vi.fn(),
    remove: vi.fn()
  })
}))

vi.mock('../stores/connections', () => ({
  useConnectionsStore: () => ({
    groups: {} as Record<number, string>,
    tags: {} as Record<number, string[]>,
    isFavorite: vi.fn(() => false),
    toggleFavorite: vi.fn(),
    markUsed: vi.fn(),
    purge: hoisted.purge,
    setGroup: hoisted.setGroup,
    setTags: vi.fn()
  })
}))

vi.mock('../api/datasource', () => ({
  getDataSourceDetail: vi.fn(),
  getDbTypes: hoisted.getDbTypes,
  importDataGripConnections: vi.fn(),
  importDBeaverConnections: vi.fn(),
  importNavicatConnections: vi.fn(),
  testConnection: vi.fn(),
  testConnectionWithoutSave: vi.fn()
}))

vi.mock('../api/nosql', () => ({ mongoTestConnection: vi.fn(), redisTestConnection: vi.fn() }))
vi.mock('../modules/kafka/api', () => ({ kafkaTestConnection: vi.fn() }))
vi.mock('../api/ai', () => ({ explainSql: vi.fn() }))
vi.mock('../utils/fileDownload', () => ({ saveBlob: vi.fn(), textBlob: vi.fn() }))

const tableRowsKey = Symbol('tableRows')

const ElTableStub = defineComponent({
  name: 'ElTable',
  props: { data: { type: Array, default: () => [] } },
  emits: ['selection-change'],
  setup(props, { expose, slots }) {
    provide(tableRowsKey, toRef(props, 'data') as Ref<any[]>)
    expose({ clearSelection: vi.fn(), toggleRowSelection: vi.fn() })
    return () => h('div', { class: 'el-table-stub' }, slots.default?.())
  }
})

const ElTableColumnStub = defineComponent({
  name: 'ElTableColumn',
  props: { type: String, label: String },
  setup(props, { slots }) {
    const rows = inject<Ref<any[]>>(tableRowsKey, ref([]))
    return () => h('div', { class: 'el-table-column-stub', 'data-label': props.label },
      props.type ? [] : rows.value.flatMap(row => slots.default?.({ row }) || []))
  }
})

const ElButtonStub = defineComponent({
  name: 'ElButton',
  inheritAttrs: false,
  props: { disabled: Boolean, loading: Boolean },
  setup(props, { attrs, slots }) {
    return () => h('button', {
      ...attrs,
      disabled: props.disabled || props.loading
    }, slots.default?.())
  }
})

const SlotStub = defineComponent({
  name: 'SlotStub',
  setup(_props, { slots }) {
    return () => h('div', slots.default?.())
  }
})

const ElDialogStub = defineComponent({
  name: 'ElDialog',
  props: { modelValue: Boolean },
  setup(props, { slots }) {
    return () => props.modelValue ? h('section', slots.default?.()) : null
  }
})

const stubs = {
  DIcon: defineComponent({ name: 'DIcon', props: { name: String }, setup: props => () => h('i', { 'data-icon': props.name }) }),
  DbIcon: true,
  ElAlert: true,
  ElButton: ElButtonStub,
  ElDialog: ElDialogStub,
  ElDropdown: SlotStub,
  ElDropdownItem: SlotStub,
  ElDropdownMenu: SlotStub,
  ElEmpty: true,
  ElForm: SlotStub,
  ElFormItem: SlotStub,
  ElInput: true,
  ElInputNumber: true,
  ElOption: true,
  ElRadio: true,
  ElRadioGroup: true,
  ElSegmented: true,
  ElSelect: true,
  ElSkeleton: true,
  ElSwitch: true,
  ElTabPane: SlotStub,
  ElTable: ElTableStub,
  ElTableColumn: ElTableColumnStub,
  ElTabs: SlotStub,
  ElTooltip: SlotStub
} as const

const initialConnections = [
  {
    id: 1,
    name: '测试订单库',
    dbType: 'MySQL',
    host: 'test-db.internal',
    port: 3306,
    databaseName: 'orders',
    username: 'reader',
    environment: 'TEST',
    folderPath: '旧分组'
  },
  {
    id: 2,
    name: '生产主库',
    dbType: 'PostgreSQL',
    host: 'prod-db.internal',
    port: 5432,
    databaseName: 'orders',
    username: 'reader',
    environment: 'PROD',
    folderPath: '核心'
  }
]

const wrappers: VueWrapper[] = []

function mountView() {
  const wrapper = mount(ConnectionsView, { global: { stubs } })
  wrappers.push(wrapper)
  return wrapper
}

async function selectRows(wrapper: VueWrapper, rows = initialConnections) {
  wrapper.findComponent(ElTableStub).vm.$emit('selection-change', rows)
  await nextTick()
}

function button(wrapper: VueWrapper, testId: string) {
  const target = wrapper.find(`[data-testid="${testId}"]`)
  if (!target.exists()) throw new Error(`button not found: ${testId}`)
  return target
}

function batchResult(items: Array<{ id: number; success: boolean; message?: string; name?: string | null }>) {
  const normalizedItems = items.map(item => ({ name: null, message: '', ...item }))
  return {
    total: normalizedItems.length,
    success: normalizedItems.filter(item => item.success).length,
    failed: normalizedItems.filter(item => !item.success).length,
    items: normalizedItems
  }
}

describe('ConnectionsView 阶段 2 批量操作', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    routeMock.path = '/connections'
    routeMock.query = {}
    hoisted.dataSourceList.splice(0, hoisted.dataSourceList.length, ...initialConnections.map(item => ({ ...item })))
    hoisted.fetchDataSources.mockImplementation(async () => hoisted.dataSourceList)
    hoisted.getDbTypes.mockResolvedValue([])
    hoisted.prompt.mockResolvedValue({ value: '' })
    hoisted.confirm.mockResolvedValue('confirm')
  })

  afterEach(() => {
    while (wrappers.length) wrappers.pop()!.unmount()
  })

  it('选择后启用主工具栏批量按钮，批量测试精确展示部分成功/失败且不额外 fetch', async () => {
    hoisted.testMany.mockResolvedValue(batchResult([
      { id: 1, success: true },
      { id: 2, success: false, message: '连接超时' }
    ]))
    const wrapper = mountView()
    await flushPromises()

    await selectRows(wrapper)
    expect(wrapper.find('[data-testid="connection-batch-actions"]').exists()).toBe(true)
    expect(button(wrapper, 'batch-test').attributes('disabled')).toBeUndefined()

    await button(wrapper, 'batch-test').trigger('click')
    await flushPromises()

    expect(hoisted.testMany).toHaveBeenCalledWith([1, 2])
    expect(hoisted.setConnectionStatus).toHaveBeenCalledWith(1, 'online')
    expect(hoisted.setConnectionStatus).toHaveBeenCalledWith(2, 'offline')
    expect(hoisted.fetchDataSources).toHaveBeenCalledTimes(1)
    const feedback = wrapper.get('[data-testid="batch-feedback"]')
    expect(feedback.attributes('data-type')).toBe('warning')
    expect(feedback.text()).toContain('成功 1 项，失败 1 项')
    expect(feedback.text()).toContain('生产主库：连接超时')
    expect(wrapper.find('[data-testid="connection-batch-actions"]').exists()).toBe(true)
    expect(button(wrapper, 'batch-test').attributes('disabled')).toBeUndefined()
  })

  it('批量移动只更新成功项，失败项保持选择，并使用 store 已刷新的列表', async () => {
    hoisted.prompt.mockResolvedValue({ value: '新分组' })
    hoisted.moveMany.mockImplementation(async () => {
      hoisted.dataSourceList[0].folderPath = '新分组'
      return batchResult([
        { id: 1, success: true },
        { id: 2, success: false, message: '后端拒绝移动' }
      ])
    })
    const wrapper = mountView()
    await flushPromises()
    await selectRows(wrapper)

    await button(wrapper, 'batch-move').trigger('click')
    await flushPromises()

    expect(hoisted.moveMany).toHaveBeenCalledWith([1, 2], '新分组')
    expect(hoisted.setGroup).toHaveBeenCalledTimes(1)
    expect(hoisted.setGroup).toHaveBeenCalledWith(1, '新分组')
    expect(hoisted.fetchDataSources).toHaveBeenCalledTimes(1)
    expect(wrapper.get('[data-testid="batch-feedback"]').text()).toContain('生产主库：后端拒绝移动')
    expect(wrapper.find('[data-testid="connection-batch-actions"]').exists()).toBe(true)
    expect(button(wrapper, 'batch-test').attributes('disabled')).toBeUndefined()
    expect(wrapper.text()).toContain('新分组')
  })

  it('PROD 批量删除列出生产连接并要求输入加强确认短语，部分失败只保留失败项', async () => {
    hoisted.prompt.mockResolvedValue({ value: 'DELETE PROD 1' })
    hoisted.removeMany.mockImplementation(async () => {
      hoisted.dataSourceList.splice(0, 1)
      return batchResult([
        { id: 1, success: true },
        { id: 2, success: false, message: '生产保护策略拒绝删除' }
      ])
    })
    const wrapper = mountView()
    await flushPromises()
    await selectRows(wrapper)

    await button(wrapper, 'batch-delete').trigger('click')
    await flushPromises()

    expect(hoisted.prompt).toHaveBeenCalledTimes(1)
    const [message, title, options] = hoisted.prompt.mock.calls[0]
    expect(title).toBe('批量删除生产环境连接')
    expect(message).toContain('「生产主库」')
    expect(message).toContain('DELETE PROD 1')
    expect(options.inputValidator('DELETE PROD 1')).toBe(true)
    expect(options.inputValidator('DELETE')).toBe('请输入 DELETE PROD 1 以确认')
    expect(hoisted.removeMany).toHaveBeenCalledWith([1, 2])
    expect(hoisted.purge).toHaveBeenCalledTimes(1)
    expect(hoisted.purge).toHaveBeenCalledWith(1)
    expect(hoisted.fetchDataSources).toHaveBeenCalledTimes(1)
    expect(wrapper.get('[data-testid="batch-feedback"]').text()).toContain('生产主库：生产保护策略拒绝删除')
    expect(wrapper.find('[data-testid="connection-batch-actions"]').exists()).toBe(true)
    expect(button(wrapper, 'batch-test').attributes('disabled')).toBeUndefined()
    expect(wrapper.text()).not.toContain('测试订单库')
    expect(wrapper.text()).toContain('生产主库')
  })

  it('单行复制通过 store 刷新本地行且不额外 fetch，失败时不污染 rows/selection', async () => {
    hoisted.duplicate.mockImplementationOnce(async () => {
      hoisted.dataSourceList.push({ ...initialConnections[0], id: 3, name: '测试订单库 - 副本' })
      return hoisted.dataSourceList[2]
    })
    const wrapper = mountView()
    await flushPromises()
    await selectRows(wrapper, [initialConnections[0]])

    const duplicateButton = wrapper.findAll('button[aria-label="复制连接"]')[0]
    expect(duplicateButton).toBeDefined()
    await duplicateButton.trigger('click')
    await flushPromises()

    expect(hoisted.duplicate).toHaveBeenCalledWith(1)
    expect(hoisted.fetchDataSources).toHaveBeenCalledTimes(1)
    expect(wrapper.text()).toContain('测试订单库 - 副本')
    expect(wrapper.find('[data-testid="connection-batch-actions"]').exists()).toBe(true)
    expect(button(wrapper, 'batch-test').attributes('disabled')).toBeUndefined()

    hoisted.duplicate.mockRejectedValueOnce(new Error('duplicate failed'))
    const namesBeforeFailure = hoisted.dataSourceList.map(item => item.name)
    await wrapper.findAll('button[aria-label="复制连接"]')[0].trigger('click')
    await flushPromises()

    expect(hoisted.dataSourceList.map(item => item.name)).toEqual(namesBeforeFailure)
    expect(wrapper.find('[data-testid="connection-batch-actions"]').exists()).toBe(true)
    expect(button(wrapper, 'batch-test').attributes('disabled')).toBeUndefined()
    expect(hoisted.fetchDataSources).toHaveBeenCalledTimes(1)
  })

  it('批量请求整体失败时不修改 rows、selection 或本地元数据', async () => {
    hoisted.testMany.mockRejectedValue(new Error('network down'))
    const wrapper = mountView()
    await flushPromises()
    await selectRows(wrapper)
    const rowNamesBefore = hoisted.dataSourceList.map(item => item.name)

    await button(wrapper, 'batch-test').trigger('click')
    await flushPromises()

    expect(hoisted.dataSourceList.map(item => item.name)).toEqual(rowNamesBefore)
    expect(hoisted.setConnectionStatus).not.toHaveBeenCalled()
    expect(hoisted.purge).not.toHaveBeenCalled()
    expect(wrapper.find('[data-testid="batch-feedback"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="connection-batch-actions"]').exists()).toBe(true)
    expect(button(wrapper, 'batch-test').attributes('disabled')).toBeUndefined()
    expect(hoisted.fetchDataSources).toHaveBeenCalledTimes(1)
  })

  it('前端与后端一致限制单次最多 50 个连接', async () => {
    const wrapper = mountView()
    await flushPromises()
    const oversizedSelection = Array.from({ length: 51 }, (_, index) => ({
      ...initialConnections[0],
      id: index + 1,
      name: `连接-${index + 1}`
    }))
    await selectRows(wrapper, oversizedSelection)

    await button(wrapper, 'batch-test').trigger('click')
    await flushPromises()

    expect(hoisted.messageWarning).toHaveBeenCalledWith('单次最多操作 50 个连接')
    expect(hoisted.testMany).not.toHaveBeenCalled()
  })
})
