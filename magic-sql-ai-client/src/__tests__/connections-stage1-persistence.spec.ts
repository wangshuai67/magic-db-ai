import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, reactive } from 'vue'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import ConnectionsView from '../views/ConnectionsView.vue'

const hoisted = vi.hoisted(() => ({
  fetchDataSources: vi.fn(),
  importBatch: vi.fn(),
  update: vi.fn(),
  getDataSourceDetail: vi.fn(),
  setTags: vi.fn(),
  setGroup: vi.fn(),
  toggleFavorite: vi.fn(),
  isFavorite: vi.fn(() => false),
  messageSuccess: vi.fn(),
  messageWarning: vi.fn(),
  messageError: vi.fn(),
  getDbTypes: vi.fn().mockResolvedValue([])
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
    importBatch: hoisted.importBatch,
    getConnectionState: vi.fn(() => ({ status: 'unknown' })),
    setConnectionStatus: vi.fn(),
    update: hoisted.update,
    create: vi.fn(),
    remove: vi.fn()
  })
}))

vi.mock('../stores/connections', () => ({
  useConnectionsStore: () => ({
    groups: {} as Record<number, string>,
    tags: {} as Record<number, string[]>,
    isFavorite: hoisted.isFavorite,
    toggleFavorite: hoisted.toggleFavorite,
    markUsed: vi.fn(),
    purge: vi.fn(),
    setGroup: hoisted.setGroup,
    setTags: hoisted.setTags
  })
}))

vi.mock('../api/datasource', () => ({
  getDataSourceDetail: hoisted.getDataSourceDetail,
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
  ElDialog: ElDialogStub,
  ElInput: ElInputStub,
  ElButton: ElButtonStub,
  ElForm: ElFormStub,
  ElAlert: true,
  ElDropdown: true,
  ElDropdownItem: true,
  ElDropdownMenu: true,
  ElEmpty: true,
  ElFormItem: SlotStub,
  ElInputNumber: true,
  ElOption: true,
  ElRadio: true,
  ElRadioGroup: true,
  ElSegmented: true,
  ElSelect: true,
  ElSkeleton: true,
  ElSwitch: true,
  ElTabPane: SlotStub,
  ElTable: true,
  ElTableColumn: true,
  ElTabs: SlotStub,
  ElTooltip: SlotStub
} as const

const wrappers: VueWrapper[] = []

function mountView(props: Record<string, unknown> = {}) {
  const wrapper = mount(ConnectionsView, { props, global: { stubs } })
  wrappers.push(wrapper)
  return wrapper
}

function setInputFiles(wrapper: VueWrapper, file: File) {
  const input = wrapper.find('input[type="file"][accept*=".json"]')
  Object.defineProperty(input.element, 'files', { value: [file], configurable: true })
  return input.trigger('change')
}

function findButton(wrapper: VueWrapper, text: string) {
  const button = wrapper.findAll('button').find(item => item.text().includes(text))
  if (!button) throw new Error(`button not found: ${text}`)
  return button
}

describe('ConnectionsView 阶段 1 持久化契约', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    routeMock.path = '/workspace'
    routeMock.query = {}
    hoisted.getDbTypes.mockResolvedValue([])
    hoisted.importBatch.mockResolvedValue({ success: 1, failed: 0, errors: [], names: [] })
    hoisted.update.mockResolvedValue({})
    hoisted.getDataSourceDetail.mockResolvedValue({})
    hoisted.isFavorite.mockReturnValue(false)
  })

  afterEach(() => {
    while (wrappers.length) wrappers.pop()!.unmount()
  })

  it('JSON 导入规范化环境、拦截重复提交，并把元数据绑定到后端真实 ID', async () => {
    let resolveImport!: (value: unknown) => void
    hoisted.importBatch.mockImplementation(() => new Promise(resolve => { resolveImport = resolve }))
    hoisted.fetchDataSources
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{
        id: 401,
        name: '生产报表库',
        dbType: 'PostgreSQL',
        host: 'prod-db.internal',
        port: 5432,
        databaseName: 'reports',
        username: 'reader',
        environment: 'UAT'
      }])
    const wrapper = mountView()
    await flushPromises()

    const payload = {
      version: 1,
      source: 'magic-sql-ai-client',
      connections: [{
        name: '生产报表库',
        dbType: 'PostgreSQL',
        host: 'prod-db.internal',
        port: 5432,
        databaseName: 'reports',
        username: 'reader',
        environment: 'uat',
        tags: ['reporting', 'readonly'],
        group: '报表',
        favorite: true
      }]
    }
    const file = { text: vi.fn().mockResolvedValue(JSON.stringify(payload)) } as unknown as File
    const firstImport = setInputFiles(wrapper, file)
    await nextTick()
    await setInputFiles(wrapper, file)

    expect(hoisted.importBatch).toHaveBeenCalledTimes(1)
    expect(hoisted.importBatch).toHaveBeenCalledWith({
      version: 1,
      source: 'json',
      connections: [{
        name: '生产报表库',
        dbType: 'PostgreSQL',
        host: 'prod-db.internal',
        port: 5432,
        databaseName: 'reports',
        username: 'reader',
        url: undefined,
        environment: 'UAT'
      }]
    })

    resolveImport({ success: 1, failed: 0, errors: [], names: ['生产报表库'] })
    await firstImport
    await flushPromises()

    expect(hoisted.fetchDataSources).toHaveBeenCalledTimes(2)
    expect(hoisted.setTags).toHaveBeenCalledWith(401, ['reporting', 'readonly'])
    expect(hoisted.setGroup).toHaveBeenCalledWith(401, '报表')
    expect(hoisted.toggleFavorite).toHaveBeenCalledWith(401)
    expect(hoisted.setTags).not.toHaveBeenCalledWith(expect.any(Number), expect.arrayContaining(['timestamp']))
  })

  it('独立 JDBC URL 以单元素 batch 持久化原始 URL，并用 loading 拦截重复提交', async () => {
    let resolveImport!: (value: unknown) => void
    hoisted.importBatch.mockImplementation(() => new Promise(resolve => { resolveImport = resolve }))
    hoisted.fetchDataSources
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{
        id: 902,
        name: 'MySQL-db.internal-orders',
        dbType: 'MySQL',
        host: 'db.internal',
        port: 3307,
        databaseName: 'orders',
        environment: 'TEST'
      }])
    const wrapper = mountView({ initialAction: 'import-url', actionRequestId: 1 })
    await flushPromises()

    const rawUrl = 'jdbc:mysql://db.internal:3307/orders?useSSL=false&characterEncoding=utf8'
    await wrapper.find('.import-url-dialog textarea').setValue(rawUrl)
    await flushPromises()
    const submit = findButton(wrapper, '导入并新建连接')

    void submit.trigger('click')
    void submit.trigger('click')
    await nextTick()

    expect(hoisted.importBatch).toHaveBeenCalledTimes(1)
    expect(hoisted.importBatch).toHaveBeenCalledWith({
      version: 1,
      source: 'jdbc-url',
      connections: [{
        name: 'MySQL-db.internal-orders',
        dbType: 'MySQL',
        host: 'db.internal',
        port: 3307,
        databaseName: 'orders',
        username: undefined,
        password: undefined,
        environment: 'TEST',
        url: rawUrl
      }]
    })
    expect(submit.attributes('disabled')).toBeDefined()

    resolveImport({ success: 1, failed: 0, errors: [], names: [] })
    await flushPromises()
    expect(hoisted.fetchDataSources).toHaveBeenCalledTimes(2)
    expect(wrapper.find('.import-url-dialog').exists()).toBe(false)
  })

  it('表单内 JDBC URL 导入只回填当前表单，不调用 batch', async () => {
    hoisted.fetchDataSources.mockResolvedValue([])
    const wrapper = mountView({ initialAction: 'create', actionRequestId: 1 })
    await flushPromises()

    const importIcon = wrapper.findAll('.conn-dialog button').find(button => button.find('[data-icon="import"]').exists())
    expect(importIcon).toBeDefined()
    await importIcon!.trigger('click')
    await wrapper.find('.import-url-dialog textarea').setValue('jdbc:postgresql://pg.internal:5432/app')
    await flushPromises()
    await findButton(wrapper, '填充到表单').trigger('click')
    await flushPromises()

    expect(hoisted.importBatch).not.toHaveBeenCalled()
    expect(wrapper.find('.import-url-dialog').exists()).toBe(false)
    expect(wrapper.find('.conn-dialog').exists()).toBe(true)
    expect(hoisted.messageSuccess).toHaveBeenCalledWith('已填充到表单')
  })

  it('编辑保存优先沿用后端 environment，连接名称推断不得覆盖', async () => {
    const backendRow = {
      id: 77,
      name: 'PROD 命名但实际为开发库',
      dbType: 'MySQL',
      host: 'dev-db.internal',
      port: 3306,
      databaseName: 'app',
      username: 'developer',
      environment: 'dev'
    }
    routeMock.path = '/connections'
    routeMock.query = { connectionId: '77' }
    hoisted.fetchDataSources.mockResolvedValue([backendRow])

    const wrapper = mountView()
    await flushPromises()
    expect(wrapper.find('.conn-dialog').exists()).toBe(true)

    await findButton(wrapper, '保存').trigger('click')
    await flushPromises()

    expect(hoisted.getDataSourceDetail).toHaveBeenCalledWith(77)
    expect(hoisted.update).toHaveBeenCalledWith(77, expect.objectContaining({
      name: backendRow.name,
      environment: 'DEV'
    }))
  })

  it('Workbench 透传后端 environment，导入分支不构造临时 ID 行', () => {
    const connectionsSource = readFileSync(resolve(__dirname, '../views/ConnectionsView.vue'), 'utf-8')
    const workbenchSource = readFileSync(resolve(__dirname, '../views/WorkbenchView.vue'), 'utf-8')
    const importSection = connectionsSource.slice(
      connectionsSource.indexOf('async function onImportFileSelected'),
      connectionsSource.indexOf('onUnmounted(() =>')
    )

    expect(workbenchSource).toMatch(/status: dsStore\.getConnectionState\(Number\(x\.id\)\)\.status,\s+environment: x\.environment/)
    expect(importSection).not.toContain('Date.now()')
    expect(importSection).not.toContain('rows.value.unshift')
  })
})
