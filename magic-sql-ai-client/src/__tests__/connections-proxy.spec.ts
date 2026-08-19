import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, reactive } from 'vue'
import ConnectionsView from '../views/ConnectionsView.vue'

const hoisted = vi.hoisted(() => ({
  detectSystemProxy: vi.fn(),
  fetchDataSources: vi.fn(),
  create: vi.fn(),
  getDbTypes: vi.fn(),
  messageSuccess: vi.fn(),
  messageWarning: vi.fn(),
  messageError: vi.fn()
}))

const routeMock = reactive({ path: '/workspace', query: {} as Record<string, string> })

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
      error: hoisted.messageError
    },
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
    create: hoisted.create,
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
    purge: vi.fn(),
    setGroup: vi.fn(),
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
vi.mock('../api/ssh-profile', () => ({ sshProfileApi: { list: vi.fn() } }))
vi.mock('../api/nosql', () => ({ mongoTestConnection: vi.fn(), redisTestConnection: vi.fn() }))
vi.mock('../modules/kafka/api', () => ({ kafkaTestConnection: vi.fn() }))
vi.mock('../api/ai', () => ({ explainSql: vi.fn() }))
vi.mock('../utils/fileDownload', () => ({ saveBlob: vi.fn(), textBlob: vi.fn() }))
vi.mock('../api/system-proxy', () => ({ detectSystemProxy: hoisted.detectSystemProxy }))

const ElDialogStub = defineComponent({
  name: 'ElDialog',
  inheritAttrs: false,
  props: { modelValue: Boolean, title: String },
  setup(props, { attrs, slots }) {
    return () => props.modelValue
      ? h('section', { ...attrs, class: ['el-dialog-stub', attrs.class], 'data-title': props.title }, [
        slots.header?.(),
        slots.default?.(),
        slots.footer?.()
      ])
      : null
  }
})

const ElInputStub = defineComponent({
  name: 'ElInput',
  inheritAttrs: false,
  props: { modelValue: [String, Number], value: [String, Number], type: String },
  emits: ['update:modelValue'],
  setup(props, { attrs, emit }) {
    return () => h(props.type === 'textarea' ? 'textarea' : 'input', {
      ...attrs,
      value: props.modelValue ?? props.value ?? '',
      onInput: (event: Event) => emit('update:modelValue', (event.target as HTMLInputElement).value)
    })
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

const ElFormStub = defineComponent({
  name: 'ElForm',
  setup(_props, { expose, slots }) {
    expose({ validate: vi.fn().mockResolvedValue(true), clearValidate: vi.fn() })
    return () => h('form', slots.default?.())
  }
})

const ElSwitchStub = defineComponent({
  name: 'ElSwitch',
  inheritAttrs: false,
  props: { modelValue: [Boolean, Number], disabled: Boolean },
  emits: ['update:modelValue'],
  setup(props, { attrs, emit }) {
    return () => h('input', {
      ...attrs,
      type: 'checkbox',
      checked: Boolean(props.modelValue),
      disabled: props.disabled,
      onChange: (event: Event) => emit('update:modelValue', (event.target as HTMLInputElement).checked)
    })
  }
})

const SlotStub = defineComponent({
  name: 'SlotStub',
  props: { label: String },
  setup(props, { slots }) {
    return () => h('div', { 'data-label': props.label }, slots.default?.())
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
  ElDialog: ElDialogStub,
  ElInput: ElInputStub,
  ElButton: ElButtonStub,
  ElForm: ElFormStub,
  ElSwitch: ElSwitchStub,
  SshProfileManagerDialog: true,
  ElAlert: SlotStub,
  ElDropdown: true,
  ElDropdownItem: true,
  ElDropdownMenu: true,
  ElEmpty: true,
  ElFormItem: SlotStub,
  ElInputNumber: true,
  ElOption: true,
  ElRadio: true,
  ElRadioGroup: SlotStub,
  ElSegmented: true,
  ElSelect: true,
  ElSkeleton: true,
  ElTabPane: SlotStub,
  ElTable: true,
  ElTableColumn: true,
  ElTabs: SlotStub,
  ElTooltip: SlotStub
} as const

const wrappers: VueWrapper[] = []

async function mountCreateView() {
  const wrapper = mount(ConnectionsView, {
    props: { initialAction: 'create', actionRequestId: 1 },
    global: { stubs }
  })
  wrappers.push(wrapper)
  await flushPromises()
  return wrapper
}

function findButton(wrapper: VueWrapper, text: string) {
  const button = wrapper.findAll('button').find(item => item.text().includes(text))
  if (!button) throw new Error(`button not found: ${text}`)
  return button
}

async function selectDbType(wrapper: VueWrapper, dbType: string) {
  const item = wrapper.findAll('.db-type-item').find(candidate => candidate.text().includes(dbType))
  if (!item) throw new Error(`database type not found: ${dbType}`)
  await item.trigger('click')
  await flushPromises()
}

async function importProxy(wrapper: VueWrapper) {
  await findButton(wrapper, '导入系统代理').trigger('click')
  await flushPromises()
}

async function save(wrapper: VueWrapper) {
  await findButton(wrapper, '保存').trigger('click')
  await flushPromises()
  expect(hoisted.create).toHaveBeenCalledTimes(1)
  return hoisted.create.mock.calls[0][0]
}

describe('ConnectionsView - HTTP Proxy Feature', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    routeMock.path = '/workspace'
    routeMock.query = {}
    hoisted.fetchDataSources.mockResolvedValue([])
    hoisted.getDbTypes.mockResolvedValue([
      { name: 'MYSQL', displayName: 'MySQL', driverClass: 'com.mysql.cj.jdbc.Driver' },
      { name: 'POSTGRESQL', displayName: 'PostgreSQL', driverClass: 'org.postgresql.Driver' },
      { name: 'CLICKHOUSE', displayName: 'ClickHouse', driverClass: 'com.clickhouse.jdbc.ClickHouseDriver' },
      { name: 'SELECTDB', displayName: 'SelectDB', driverClass: 'com.mysql.cj.jdbc.Driver' },
      { name: 'GOLDENDB', displayName: 'GoldenDB', driverClass: 'com.mysql.cj.jdbc.Driver' },
      { name: 'TDSQL', displayName: 'TDSQL', driverClass: 'com.mysql.cj.jdbc.Driver' },
      { name: 'POLARDB', displayName: 'PolarDB', driverClass: 'com.mysql.cj.jdbc.Driver' },
      { name: 'GREATSQL', displayName: 'GreatSQL', driverClass: 'com.mysql.cj.jdbc.Driver' },
      { name: 'MANTICORE', displayName: 'Manticore Search', driverClass: 'com.mysql.cj.jdbc.Driver' }
    ])
    hoisted.create.mockResolvedValue({})
  })

  afterEach(() => {
    while (wrappers.length) wrappers.pop()!.unmount()
  })

  it('MySQL 真实导入路径将不兼容的 HTTP 调整为 SOCKS4 并写入保存 payload', async () => {
    hoisted.detectSystemProxy.mockResolvedValue({
      detected: true,
      host: '127.0.0.1',
      port: 7890,
      type: 'HTTP',
      source: 'env_variable:HTTPS_PROXY'
    })
    const wrapper = await mountCreateView()

    await importProxy(wrapper)

    expect(hoisted.messageWarning).toHaveBeenCalledWith('MySQL 不支持 HTTP 代理类型，已调整为 SOCKS4')
    expect(hoisted.messageSuccess).toHaveBeenCalledWith('已从环境变量导入代理：127.0.0.1:7890 (SOCKS4)')
    expect((wrapper.find('input[placeholder="例如 proxy.example.com 或 127.0.0.1"]').element as HTMLInputElement).value).toBe('127.0.0.1')
    expect((wrapper.find('input[placeholder="8080"]').element as HTMLInputElement).value).toBe('7890')

    const payload = await save(wrapper)
    expect(payload).toEqual(expect.objectContaining({
      dbType: 'MySQL',
      httpProxyEnabled: 1,
      httpProxyHost: '127.0.0.1',
      httpProxyPort: 7890,
      httpProxyType: 'SOCKS4',
      httpProxyUsername: '',
      httpProxyPassword: ''
    }))
  })

  it.each(['SelectDB', 'GoldenDB', 'TDSQL', 'PolarDB', 'GreatSQL', 'Manticore Search'])(
    '%s 真实组件路径允许导入并保存 SOCKS5 代理',
    async dbType => {
      hoisted.detectSystemProxy.mockResolvedValue({
        detected: true,
        host: '127.0.0.1',
        port: 1080,
        type: 'SOCKS5',
        source: 'system_config'
      })
      const wrapper = await mountCreateView()
      await selectDbType(wrapper, dbType)

      await importProxy(wrapper)

      expect(await save(wrapper)).toEqual(expect.objectContaining({
        dbType,
        httpProxyEnabled: 1,
        httpProxyHost: '127.0.0.1',
        httpProxyPort: 1080,
        httpProxyType: 'SOCKS5'
      }))
    }
  )

  it('ClickHouse 真实导入路径保留 HTTP 代理类型', async () => {
    hoisted.detectSystemProxy.mockResolvedValue({
      detected: true,
      host: 'proxy.internal',
      port: 8080,
      type: 'HTTP',
      source: 'windows_registry'
    })
    const wrapper = await mountCreateView()
    await selectDbType(wrapper, 'ClickHouse')

    await importProxy(wrapper)

    expect(hoisted.messageWarning).not.toHaveBeenCalled()
    expect(hoisted.messageSuccess).toHaveBeenCalledWith('已从Windows 注册表导入代理：proxy.internal:8080 (HTTP)')
    expect(await save(wrapper)).toEqual(expect.objectContaining({
      dbType: 'ClickHouse',
      httpProxyEnabled: 1,
      httpProxyType: 'HTTP'
    }))
  })

  it('不支持代理的 PostgreSQL 不提供导入入口并禁用开关', async () => {
    const wrapper = await mountCreateView()
    await selectDbType(wrapper, 'PostgreSQL')

    expect(wrapper.findAll('button').some(button => button.text().includes('导入系统代理'))).toBe(false)
    expect(wrapper.find('[data-label="启用 HTTP 代理"] input[type="checkbox"]').attributes('disabled')).toBeDefined()
    expect(hoisted.detectSystemProxy).not.toHaveBeenCalled()
  })

  it('切换到不支持代理的数据库时通过真实 preset 路径关闭已导入代理', async () => {
    hoisted.detectSystemProxy.mockResolvedValue({
      detected: true,
      host: '127.0.0.1',
      port: 7890,
      type: 'SOCKS5',
      source: 'system_config'
    })
    const wrapper = await mountCreateView()
    await importProxy(wrapper)

    await selectDbType(wrapper, 'PostgreSQL')

    expect(await save(wrapper)).toEqual(expect.objectContaining({
      dbType: 'PostgreSQL',
      httpProxyEnabled: 0
    }))
  })

  it('未检测到系统代理时发布精确 warning 且不展开代理表单', async () => {
    hoisted.detectSystemProxy.mockResolvedValue({
      detected: false,
      host: '',
      port: 0,
      type: 'HTTP',
      source: 'not_detected'
    })
    const wrapper = await mountCreateView()

    await importProxy(wrapper)

    expect(hoisted.messageWarning).toHaveBeenCalledTimes(1)
    expect(hoisted.messageWarning).toHaveBeenCalledWith('未检测到系统代理配置')
    expect(wrapper.find('input[placeholder="例如 proxy.example.com 或 127.0.0.1"]').exists()).toBe(false)
  })

  it('系统代理 API 失败时通过真实 catch 路径发布精确错误', async () => {
    hoisted.detectSystemProxy.mockRejectedValue(new Error('Network error'))
    const wrapper = await mountCreateView()

    await importProxy(wrapper)

    expect(hoisted.messageError).toHaveBeenCalledTimes(1)
    expect(hoisted.messageError).toHaveBeenCalledWith('导入系统代理失败：Network error')
  })
})
