import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import ConnectionsView from '../views/ConnectionsView.vue'
import {
  CONNECTION_CENTER_EVENT,
  requestConnectionCenter,
  type ConnectionCenterRequest
} from '../utils/connectionCenterEvents'

// 回归覆盖：工作台侧栏「新建连接 / 导入连接」入口。
// 链路为 WorkbenchView -> requestConnectionCenter(mode) -> window 事件
//        -> MainLayout 打开连接中心对话框并透传 initial-action
//        -> ConnectionsView 按 mode 打开新建表单或复用既有导入入口。
// 导入逻辑不在工作台重复实现，必须落到连接中心原有的 5 个导入通道上。

const hoisted = vi.hoisted(() => ({
  fetchDataSourcesMock: vi.fn(),
  markUsedMock: vi.fn(),
  getConnectionStateMock: vi.fn(() => ({ status: 'online' })),
  getDbTypesMock: vi.fn().mockResolvedValue([])
}))

const routeMock = reactive<{ path: string; query: Record<string, string> }>({
  path: '/workspace',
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

vi.mock('../modules/kafka/api', () => ({ kafkaTestConnection: vi.fn() }))
vi.mock('../api/ai', () => ({ explainSql: vi.fn() }))
vi.mock('../utils/fileDownload', () => ({ saveBlob: vi.fn(), textBlob: vi.fn() }))

// modelValue=true 才渲染插槽，复刻真实 el-dialog 的可见性语义
const ElDialogStub = defineComponent({
  name: 'ElDialog',
  props: { modelValue: { type: Boolean, default: false }, title: { type: String, default: '' } },
  setup(props, { slots }) {
    return () => props.modelValue
      ? h('div', { class: 'el-dialog-stub', 'data-title': props.title }, [
        slots.header?.(),
        slots.default?.(),
        slots.footer?.()
      ])
      : null
  }
})

const stubs = {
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
} as const

function mountView(props: Record<string, unknown> = {}) {
  return mount(ConnectionsView, { props, global: { stubs } })
}

const wrappers: VueWrapper[] = []
function mountTracked(props: Record<string, unknown> = {}) {
  const wrapper = mountView(props)
  wrappers.push(wrapper)
  return wrapper
}

/** 记录本次挂载期间被 .click() 的隐藏 file input 的 accept 值 */
function trackFileInputClicks() {
  const accepts: string[] = []
  const spy = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(function (this: HTMLInputElement) {
    accepts.push(this.getAttribute('accept') || '')
  })
  return { accepts, restore: () => spy.mockRestore() }
}

describe('requestConnectionCenter 事件协议', () => {
  it('派发 CONNECTION_CENTER_EVENT，携带 mode 与递增可辨识的 requestId', () => {
    const received: ConnectionCenterRequest[] = []
    const listener = (e: Event) => received.push((e as CustomEvent<ConnectionCenterRequest>).detail)
    window.addEventListener(CONNECTION_CENTER_EVENT, listener)
    try {
      requestConnectionCenter('create')
      requestConnectionCenter('import-json')
      requestConnectionCenter()
    } finally {
      window.removeEventListener(CONNECTION_CENTER_EVENT, listener)
    }

    expect(received.map(r => r.mode)).toEqual(['create', 'import-json', 'list'])
    for (const r of received) expect(r.requestId).toBeGreaterThan(0)
  })
})

describe('ConnectionsView 消费 initialAction（工作台侧栏入口）', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    hoisted.fetchDataSourcesMock.mockResolvedValue([])
    hoisted.getDbTypesMock.mockResolvedValue([])
    routeMock.path = '/workspace'
    routeMock.query = {}
  })

  afterEach(() => {
    while (wrappers.length) wrappers.pop()!.unmount()
  })

  it('默认 initialAction=list：不打开任何弹窗、不触发文件选择', async () => {
    const tracker = trackFileInputClicks()
    const wrapper = mountTracked()
    await flushPromises()

    expect(wrapper.find('.conn-dialog').exists()).toBe(false)
    expect(tracker.accepts).toEqual([])
    tracker.restore()
  })

  it('initialAction=create：直接以新建模式打开连接表单', async () => {
    const wrapper = mountTracked({ initialAction: 'create', actionRequestId: 1 })
    await flushPromises()

    expect(wrapper.find('.conn-dialog').exists(), '应打开连接表单').toBe(true)
    expect(wrapper.find('.dlg-hd-title').text()).toBe('新建连接')
    // 新建模式不应把某条已有连接标记为最近使用
    expect(hoisted.markUsedMock).not.toHaveBeenCalled()
  })

  it.each([
    ['import-json', 'application/json,.json'],
    ['import-navicat', '.ncx,application/xml,text/xml'],
    ['import-dbeaver', '.dbp,application/zip,application/octet-stream']
  ])('initialAction=%s：唤起连接中心原有的隐藏 file input（accept=%s）', async (mode, accept) => {
    const tracker = trackFileInputClicks()
    mountTracked({ initialAction: mode, actionRequestId: 1 })
    await flushPromises()

    expect(tracker.accepts, `${mode} 应复用既有导入入口`).toEqual([accept])
    tracker.restore()
  })

  it('initialAction=import-url：打开「从 JDBC URL 导入」弹窗', async () => {
    const wrapper = mountTracked({ initialAction: 'import-url', actionRequestId: 1 })
    await flushPromises()

    expect(wrapper.find('.import-url-dialog').exists()).toBe(true)
    // 走的是独立导入（importUrlTarget='new'），而不是"填充到已打开表单"那条路径
    expect(wrapper.find('.conn-dialog').exists(), '不应顺带打开连接表单').toBe(false)
  })

  it('initialAction=import-datagrip：打开 DataGrip 文本导入弹窗', async () => {
    const wrapper = mountTracked({ initialAction: 'import-datagrip', actionRequestId: 1 })
    await flushPromises()

    const titles = wrapper.findAll('.el-dialog-stub').map(d => d.attributes('data-title'))
    expect(titles).toContain('导入 DataGrip 连接')
  })

  it('actionRequestId 变化可重复触发同一 mode（连续点击两次导入）', async () => {
    const tracker = trackFileInputClicks()
    const wrapper = mountTracked({ initialAction: 'import-json', actionRequestId: 1 })
    await flushPromises()
    expect(tracker.accepts).toHaveLength(1)

    await wrapper.setProps({ actionRequestId: 2 })
    await flushPromises()
    expect(tracker.accepts, '同一 mode 再次请求应再次唤起文件选择').toHaveLength(2)
    tracker.restore()
  })

  it('/workspace 内嵌实例不会因为 initialAction 而误消费 ?connectionId=（仍不进编辑模式）', async () => {
    hoisted.fetchDataSourcesMock.mockResolvedValue([
      { id: 7, name: 'pg-orders', dbType: 'PostgreSQL', host: 'pg.internal', port: 5432, databaseName: 'orders', username: 'ro' }
    ])
    routeMock.query = { connectionId: '7' }
    const wrapper = mountTracked({ initialAction: 'create', actionRequestId: 1 })
    await flushPromises()

    expect(wrapper.find('.dlg-hd-title').text()).toBe('新建连接')
    expect(hoisted.markUsedMock).not.toHaveBeenCalled()
  })
})

// 复刻 MainLayout 的接线：监听事件 -> 打开对话框 -> 透传 initial-action。
// 用于覆盖"事件 -> 对话框挂载 -> nextTick -> 唤起 file input"这条异步链，
// 直接给 ConnectionsView 传 props 的用例覆盖不到这一段。
const LayoutHarness = defineComponent({
  name: 'LayoutHarness',
  components: { ConnectionsView },
  setup() {
    const show = ref(false)
    const action = ref('list')
    const requestId = ref(0)
    const onRequest = (e: Event) => {
      const detail = (e as CustomEvent<ConnectionCenterRequest>).detail
      action.value = detail?.mode || 'list'
      requestId.value = detail?.requestId || Date.now()
      show.value = true
    }
    onMounted(() => window.addEventListener(CONNECTION_CENTER_EVENT, onRequest))
    onBeforeUnmount(() => window.removeEventListener(CONNECTION_CENTER_EVENT, onRequest))
    return { show, action, requestId }
  },
  template: `
    <div>
      <ConnectionsView v-if="show" :initial-action="action" :action-request-id="requestId" />
    </div>
  `
})

describe('事件到导入入口的完整异步链', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    hoisted.fetchDataSourcesMock.mockResolvedValue([])
    hoisted.getDbTypesMock.mockResolvedValue([])
    routeMock.path = '/workspace'
    routeMock.query = {}
  })

  afterEach(() => {
    while (wrappers.length) wrappers.pop()!.unmount()
  })

  it('派发 import-json 事件后，连接中心挂载并唤起原有 JSON file input', async () => {
    const tracker = trackFileInputClicks()
    const wrapper = mount(LayoutHarness, { global: { stubs } })
    wrappers.push(wrapper)
    await flushPromises()
    expect(tracker.accepts, '未点击前不应唤起文件选择').toEqual([])

    requestConnectionCenter('import-json')
    await flushPromises()

    expect(tracker.accepts).toEqual(['application/json,.json'])
    tracker.restore()
  })

  it('派发 create 事件后，连接中心挂载并打开新建连接表单', async () => {
    const wrapper = mount(LayoutHarness, { global: { stubs } })
    wrappers.push(wrapper)
    await flushPromises()

    requestConnectionCenter('create')
    await flushPromises()

    expect(wrapper.find('.conn-dialog').exists()).toBe(true)
    expect(wrapper.find('.dlg-hd-title').text()).toBe('新建连接')
  })
})

describe('MainLayout / WorkbenchView 侧栏接线', () => {
  const read = (rel: string) => readFileSync(resolve(__dirname, rel), 'utf-8')

  it('MainLayout 监听事件并把 mode 透传给连接中心实例', () => {
    const src = read('../layouts/MainLayout.vue')
    expect(src).toContain('CONNECTION_CENTER_EVENT')
    expect(src).toMatch(/addEventListener\(CONNECTION_CENTER_EVENT/)
    expect(src).toMatch(/removeEventListener\(CONNECTION_CENTER_EVENT/)
    expect(src).toMatch(/<ConnectionsView[^>]*:initial-action="connectionCenterAction"/)
    expect(src).toMatch(/<ConnectionsView[^>]*:action-request-id="connectionCenterRequestId"/)
  })

  it('连接中心弹窗只由表格持有水平滚动，外层卡片与工具栏允许收缩', () => {
    const layout = read('../layouts/MainLayout.vue')
    const connections = read('../views/ConnectionsView.vue')

    expect(layout).toMatch(/\.connections-dialog \.list-card\s*\{[\s\S]*?overflow-x:\s*hidden;/)
    expect(layout).toMatch(/\.connections-dialog \.connection-toolbar\s*\{\s*min-width:\s*0;/)
    expect(layout).not.toContain('.connections-dialog .connection-toolbar { min-width: 1010px; }')
    expect(layout).toMatch(/\.connections-dialog \.filters\s*\{[\s\S]*?min-width:\s*0;[\s\S]*?grid-template-columns:\s*minmax\(160px, 1fr\) 100px 100px;/)

    expect(connections).toMatch(/<el-table[\s\S]*?class="table"/)
    expect(connections).toContain('min-width="180"')
    expect(connections).toContain('width="214" fixed="right"')
  })

  it('WorkbenchView 侧栏提供新建连接与 5 个导入入口，且不自行实现导入逻辑', () => {
    const src = read('../views/WorkbenchView.vue')
    expect(src).toContain('requestConnectionCenter')
    // i18n 迁移后使用 translateOr('workbench.navNewConnection', '新建连接')
    expect(src).toMatch(/translateOr\('workbench\.navNewConnection'/)
    expect(src).toMatch(/aria-label="translateOr\('workbench\.navNewConnection'|:aria-label="translateOr\('workbench\.navNewConnection'/)
    expect(src).toMatch(/translateOr\('workbench\.navImportConnection'/)
    expect(src).toMatch(/aria-label="translateOr\('workbench\.navImportConnection'|:aria-label="translateOr\('workbench\.navImportConnection'/)
    for (const cmd of ['import-url', 'import-navicat', 'import-dbeaver', 'import-datagrip', 'import-json']) {
      expect(src, `侧栏应提供 ${cmd} 入口`).toContain(`command="${cmd}"`)
    }
    // 导入实现只在连接中心，工作台不得直接调导入 API
    expect(src).not.toMatch(/importNavicatConnections|importDBeaverConnections|importDataGripConnections/)
  })

  it('导入下拉的触发器不得被 el-tooltip 包裹（否则点击无响应）', () => {
    const src = read('../views/WorkbenchView.vue')
    const dropdown = src.match(/<el-dropdown[^>]*@command="openImportConnection"[^>]*>([\s\S]*?)<template #dropdown>/)
    expect(dropdown, '未找到导入下拉').not.toBeNull()
    const triggerSlot = dropdown![1]
    // ElDropdown 取默认插槽首个子节点的元素 ref 绑定点击；中间套 el-tooltip 会断掉这条链
    expect(triggerSlot).not.toMatch(/<el-tooltip/)
    expect(triggerSlot).toMatch(/<el-button/)
  })
})
