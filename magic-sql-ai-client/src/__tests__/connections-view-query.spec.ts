import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, reactive } from 'vue'
import ConnectionsView from '../views/ConnectionsView.vue'

// 回归覆盖：ConnectionsView 通过 openConnectionFromQuery() 消费 ?connectionId=N。
// 仅当 route.path === '/connections' 且列表中存在 id=N 的行时才以编辑模式打开弹窗；
// MainLayout 内嵌的"连接中心"实例（路由停留在 /workspace）不得误弹。

const hoisted = vi.hoisted(() => ({
  fetchDataSourcesMock: vi.fn(),
  markUsedMock: vi.fn(),
  getConnectionStateMock: vi.fn(() => ({ status: 'online' })),
  getDbTypesMock: vi.fn().mockResolvedValue([])
}))

// 每个用例在挂载前改写该对象即可控制 useRoute() 的返回值
const routeMock = reactive<{ path: string; query: Record<string, string> }>({
  path: '/connections',
  query: {}
})

vi.mock('vue-router', () => ({
  useRoute: () => routeMock,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() })
}))

vi.mock('../stores/datasource', () => ({
  useDataSourceStore: () => ({
    dataSourceList: [],
    fetchDataSources: hoisted.fetchDataSourcesMock,
    getConnectionState: hoisted.getConnectionStateMock,
    setConnectionStatus: vi.fn(),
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
    markUsed: hoisted.markUsedMock,
    purge: vi.fn(),
    setGroup: vi.fn(),
    setTags: vi.fn()
  })
}))

vi.mock('../api/datasource', () => ({
  getDataSourceDetail: vi.fn(),
  getDbTypes: hoisted.getDbTypesMock,
  importDataGripConnections: vi.fn(),
  importDBeaverConnections: vi.fn(),
  importNavicatConnections: vi.fn(),
  testConnection: vi.fn(),
  testConnectionWithoutSave: vi.fn()
}))

vi.mock('../api/nosql', () => ({
  mongoTestConnection: vi.fn(),
  redisTestConnection: vi.fn()
}))

vi.mock('../modules/kafka/api', () => ({
  kafkaTestConnection: vi.fn()
}))

vi.mock('../api/ai', () => ({
  explainSql: vi.fn()
}))

vi.mock('../utils/fileDownload', () => ({
  saveBlob: vi.fn(),
  textBlob: vi.fn()
}))

// ElDialog stub：modelValue 为 true 时才渲染插槽（真实 el-dialog 的可见性语义），
// 从而可以从 DOM 断言弹窗是否打开、标题是否为编辑模式。
const ElDialogStub = defineComponent({
  name: 'ElDialog',
  props: { modelValue: { type: Boolean, default: false } },
  setup(props, { slots }) {
    return () => props.modelValue
      ? h('div', { class: 'el-dialog-stub' }, [
        slots.header?.(),
        slots.default?.(),
        slots.footer?.()
      ])
      : null
  }
})

const connectionList = [
  { id: 7, name: 'pg-orders', dbType: 'PostgreSQL', host: 'pg.internal', port: 5432, databaseName: 'orders', username: 'ro' },
  { id: 8, name: 'mysql-shop', dbType: 'MySQL', host: 'mysql.internal', port: 3306, databaseName: 'shop', username: 'root' }
]

function mountView() {
  return mount(ConnectionsView, {
    global: {
      stubs: {
        DIcon: defineComponent({ name: 'DIcon', setup: () => () => h('span', { class: 'd-icon-stub' }) }),
        DbIcon: defineComponent({ name: 'DbIcon', props: ['dbType', 'size'], setup: () => () => h('i', { class: 'db-icon-stub' }) }),
        ElDialog: ElDialogStub,
        ElAlert: true,
        ElButton: true,
        ElDropdown: true,
        ElDropdownItem: true,
        ElDropdownMenu: true,
        ElEmpty: true,
        ElForm: true,
        ElFormItem: true,
        ElInput: true,
        ElInputNumber: true,
        ElOption: true,
        ElRadio: true,
        ElRadioGroup: true,
        ElSegmented: true,
        ElSelect: true,
        ElSkeleton: true,
        ElSwitch: true,
        ElTabPane: true,
        ElTable: true,
        ElTableColumn: true,
        ElTabs: true,
        ElTooltip: true
      }
    }
  })
}

describe('ConnectionsView 消费 ?connectionId= 自动打开编辑弹窗', () => {
  const wrappers: VueWrapper[] = []

  beforeEach(() => {
    vi.clearAllMocks()
    hoisted.fetchDataSourcesMock.mockResolvedValue(connectionList)
    hoisted.getDbTypesMock.mockResolvedValue([])
    routeMock.path = '/connections'
    routeMock.query = {}
  })

  afterEach(() => {
    while (wrappers.length) wrappers.pop()!.unmount()
  })

  function mountTracked() {
    const wrapper = mountView()
    wrappers.push(wrapper)
    return wrapper
  }

  it('/connections?connectionId=7 且列表含 id=7：加载后以编辑模式打开弹窗', async () => {
    routeMock.query = { connectionId: '7' }
    const wrapper = mountTracked()
    await flushPromises()

    // 弹窗打开（dialogVisible=true）
    const dialog = wrapper.find('.conn-dialog')
    expect(dialog.exists(), '连接编辑弹窗应打开').toBe(true)

    // 编辑模式（editing=true）：标题为「编辑连接」
    expect(wrapper.find('.dlg-hd-title').text()).toBe('编辑连接')

    // 命中的是 id=7 的行（editingId=7）：
    // 1) openDialog(row) 会调 connStore.markUsed(row.id)
    expect(hoisted.markUsedMock).toHaveBeenCalledWith(7)
    // 2) 表单载入该行的 dbType（两行中唯一为 PostgreSQL 的行）
    expect(wrapper.find('.dlg-hd-sub').text()).toContain('PostgreSQL')
  })

  it('/connections 无 query：不弹窗', async () => {
    const wrapper = mountTracked()
    await flushPromises()

    expect(wrapper.find('.conn-dialog').exists()).toBe(false)
    expect(hoisted.markUsedMock).not.toHaveBeenCalled()
  })

  it('/connections?connectionId=999（列表中不存在）：不弹窗', async () => {
    routeMock.query = { connectionId: '999' }
    const wrapper = mountTracked()
    await flushPromises()

    expect(wrapper.find('.conn-dialog').exists()).toBe(false)
    expect(hoisted.markUsedMock).not.toHaveBeenCalled()
  })

  it('route.path 为 /workspace（MainLayout 内嵌实例）即使带 connectionId 也不弹窗', async () => {
    routeMock.path = '/workspace'
    routeMock.query = { connectionId: '7' }
    const wrapper = mountTracked()
    await flushPromises()

    expect(wrapper.find('.conn-dialog').exists()).toBe(false)
    expect(hoisted.markUsedMock).not.toHaveBeenCalled()
  })

  it('keeps Greenplum in create dialog when /db-types response is missing it', async () => {
    hoisted.getDbTypesMock.mockResolvedValue([
      { name: 'MYSQL', displayName: 'MySQL', driverClass: 'com.mysql.cj.jdbc.Driver' },
      { name: 'POSTGRESQL', displayName: 'PostgreSQL', driverClass: 'org.postgresql.Driver' },
      { name: 'ORACLE', displayName: 'Oracle', driverClass: 'oracle.jdbc.OracleDriver' }
    ])
    const wrapper = mountTracked()
    await flushPromises()

    await wrapper.find('.new-btn').trigger('click')
    await flushPromises()

    expect(wrapper.find('.conn-dialog').text()).toContain('Greenplum')
  })

  it('uses /db-types name↔displayName mapping when datasource stores enum name', async () => {
    routeMock.query = { connectionId: '19' }
    hoisted.fetchDataSourcesMock.mockResolvedValue([{
      id: 19,
      name: 'search-node',
      dbType: 'MANTICORE',
      host: 'search.internal',
      port: 9306,
      databaseName: '',
      username: ''
    }])
    hoisted.getDbTypesMock.mockResolvedValue([
      { name: 'MANTICORE', displayName: 'Manticore Search', driverClass: 'com.mysql.cj.jdbc.Driver' }
    ])

    const wrapper = mountTracked()
    await flushPromises()

    expect(wrapper.find('.conn-dialog').exists()).toBe(true)
    expect(wrapper.find('.dlg-hd-sub').text()).toContain('Manticore Search')
  })

})
