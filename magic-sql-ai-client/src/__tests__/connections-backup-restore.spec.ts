import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, reactive } from 'vue'
import ConnectionsView from '../views/ConnectionsView.vue'

// 阶段 4 回归覆盖：连接中心「更多」菜单的加密备份/恢复接线。
// 契约（ConnectionBackupDialog.vue 实际实现）：v-model:visible 控制显隐；
// 弹窗内部自行收集/应用 clientMetadata（utils/connectionBackupMetadata.ts），
// 恢复成功后抛出 @restored(result: BackupRestoreResult)，视图只负责刷新数据源列表。

const hoisted = vi.hoisted(() => ({
  fetchDataSources: vi.fn(),
  getDbTypes: vi.fn().mockResolvedValue([]),
  sshProfileList: vi.fn().mockResolvedValue([])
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
    ElMessage: { success: vi.fn(), warning: vi.fn(), error: vi.fn() },
    ElMessageBox: { prompt: vi.fn(), confirm: vi.fn() },
    ElNotification: vi.fn()
  }
})

vi.mock('../stores/datasource', () => ({
  useDataSourceStore: () => ({
    dataSourceList: [],
    fetchDataSources: hoisted.fetchDataSources,
    importBatch: vi.fn(),
    getConnectionState: vi.fn(() => ({ status: 'unknown' })),
    setConnectionStatus: vi.fn(),
    update: vi.fn(),
    create: vi.fn(),
    remove: vi.fn()
  })
}))

vi.mock('../stores/connections', () => ({
  useConnectionsStore: () => ({
    favorites: new Set<number>(),
    groups: {} as Record<number, string>,
    tags: {} as Record<number, string[]>,
    recent: [] as number[],
    isFavorite: vi.fn(() => false),
    toggleFavorite: vi.fn(),
    markUsed: vi.fn(),
    purge: vi.fn(),
    setGroup: vi.fn(),
    setTags: vi.fn()
  })
}))

vi.mock('../api/datasource', () => ({
  getDataSourceDetail: vi.fn().mockResolvedValue({}),
  getDbTypes: hoisted.getDbTypes,
  importDataGripConnections: vi.fn(),
  importDBeaverConnections: vi.fn(),
  importNavicatConnections: vi.fn(),
  testConnection: vi.fn(),
  testConnectionWithoutSave: vi.fn()
}))

vi.mock('../api/ssh-profile', () => ({
  sshProfileApi: { list: hoisted.sshProfileList }
}))

vi.mock('../api/nosql', () => ({ mongoTestConnection: vi.fn(), redisTestConnection: vi.fn() }))
vi.mock('../modules/kafka/api', () => ({ kafkaTestConnection: vi.fn() }))
vi.mock('../api/ai', () => ({ explainSql: vi.fn() }))
vi.mock('../utils/fileDownload', () => ({ saveBlob: vi.fn(), textBlob: vi.fn() }))

const ConnectionBackupDialogStub = defineComponent({
  name: 'ConnectionBackupDialog',
  props: { visible: Boolean },
  emits: ['update:visible', 'restored'],
  setup(props) {
    return () => props.visible ? h('div', { 'data-testid': 'backup-dialog' }) : null
  }
})

// 视图按需异步加载弹窗组件，这里以替身钉死 v-model:visible + @restored 契约。
// __esModule 必须有：defineAsyncComponent 据此从模块命名空间取 default。
vi.mock('../components/connection/ConnectionBackupDialog.vue', () => ({
  __esModule: true,
  default: ConnectionBackupDialogStub
}))

const ElDropdownStub = defineComponent({
  name: 'ElDropdown',
  emits: ['command'],
  setup(_props, { slots }) {
    return () => h('div', { class: 'el-dropdown-stub' }, [slots.default?.(), slots.dropdown?.()])
  }
})

const ElDropdownMenuStub = defineComponent({
  name: 'ElDropdownMenu',
  setup(_props, { slots }) {
    return () => h('ul', slots.default?.())
  }
})

const ElDropdownItemStub = defineComponent({
  name: 'ElDropdownItem',
  props: { command: String, disabled: Boolean },
  setup(props, { slots }) {
    return () => h('li', { 'data-command': props.command }, slots.default?.())
  }
})

const SlotStub = defineComponent({
  name: 'SlotStub',
  setup(_props, { slots }) {
    return () => h('div', slots.default?.())
  }
})

const DIconStub = defineComponent({
  name: 'DIcon',
  props: { name: String },
  setup(props) {
    return () => h('i', { 'data-icon': props.name })
  }
})

const stubs = {
  DIcon: DIconStub,
  DbIcon: true,
  ElAlert: true,
  ElButton: SlotStub,
  ElDialog: true,
  ElDropdown: ElDropdownStub,
  ElDropdownItem: ElDropdownItemStub,
  ElDropdownMenu: ElDropdownMenuStub,
  ElEmpty: true,
  ElForm: true,
  ElFormItem: SlotStub,
  ElInput: true,
  ElInputNumber: true,
  ElOption: true,
  ElSegmented: true,
  ElSelect: true,
  ElSkeleton: true,
  ElSwitch: true,
  ElTabPane: SlotStub,
  ElTable: true,
  ElTableColumn: true,
  ElTabs: SlotStub,
  ElTooltip: SlotStub,
  SshProfileManagerDialog: true
} as const

const wrappers: VueWrapper[] = []

function mountView() {
  const wrapper = mount(ConnectionsView, { global: { stubs } })
  wrappers.push(wrapper)
  return wrapper
}

async function openBackupDialog(wrapper: VueWrapper) {
  wrapper.findComponent(ElDropdownStub).vm.$emit('command', 'backup')
  await flushPromises()
  const dialog = wrapper.findComponent(ConnectionBackupDialogStub)
  expect(dialog.exists()).toBe(true)
  return dialog
}

describe('ConnectionsView 阶段 4 加密备份/恢复接线', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    routeMock.path = '/connections'
    routeMock.query = {}
    hoisted.getDbTypes.mockResolvedValue([])
    hoisted.fetchDataSources.mockResolvedValue([])
    hoisted.sshProfileList.mockResolvedValue([])
  })

  afterEach(() => {
    while (wrappers.length) wrappers.pop()!.unmount()
  })

  it('更多菜单包含「加密备份/恢复」入口，明文导出保留且文案为「导出连接 JSON（不含凭据）」', async () => {
    const wrapper = mountView()
    await flushPromises()

    const backupItem = wrapper.find('li[data-command="backup"]')
    expect(backupItem.exists()).toBe(true)
    expect(backupItem.text()).toContain('加密备份/恢复')

    const exportItem = wrapper.find('li[data-command="export-json"]')
    expect(exportItem.exists()).toBe(true)
    expect(exportItem.text()).toContain('导出连接 JSON（不含凭据）')
    // 旧文案不得残留
    expect(exportItem.text()).not.toContain('导出连接配置')
  })

  it('挂载时不加载弹窗；触发 backup 命令后以 visible=true 打开', async () => {
    const wrapper = mountView()
    await flushPromises()
    expect(wrapper.findComponent(ConnectionBackupDialogStub).exists()).toBe(false)

    const dialog = await openBackupDialog(wrapper)
    expect(dialog.props('visible')).toBe(true)
    expect(wrapper.find('[data-testid="backup-dialog"]').exists()).toBe(true)
  })

  it('restored 后刷新数据源列表（fetchDataSources 再次调用）', async () => {
    const wrapper = mountView()
    await flushPromises()
    const dialog = await openBackupDialog(wrapper)
    // 挂载时 refreshRows 已拉取一次
    expect(hoisted.fetchDataSources).toHaveBeenCalledTimes(1)

    dialog.vm.$emit('restored', { created: 2, failed: 0, dataSourceIdMap: { 1: 101, 2: 102 } })
    await flushPromises()

    expect(hoisted.fetchDataSources).toHaveBeenCalledTimes(2)
  })

  it('restored 结果为空对象也照常刷新（视图不依赖结果字段）', async () => {
    const wrapper = mountView()
    await flushPromises()
    const dialog = await openBackupDialog(wrapper)

    dialog.vm.$emit('restored', {})
    await flushPromises()

    expect(hoisted.fetchDataSources).toHaveBeenCalledTimes(2)
  })

  it('弹窗 update:visible=false 后随 v-if 卸载；再次触发 backup 命令可重新打开', async () => {
    const wrapper = mountView()
    await flushPromises()
    const dialog = await openBackupDialog(wrapper)

    dialog.vm.$emit('update:visible', false)
    await flushPromises()
    expect(wrapper.findComponent(ConnectionBackupDialogStub).exists()).toBe(false)

    const reopened = await openBackupDialog(wrapper)
    expect(reopened.props('visible')).toBe(true)
    // 同一时刻只存在一个弹窗实例
    expect(wrapper.findAllComponents(ConnectionBackupDialogStub)).toHaveLength(1)
  })
})
