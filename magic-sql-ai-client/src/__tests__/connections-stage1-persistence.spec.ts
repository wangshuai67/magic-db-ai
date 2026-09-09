import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, reactive } from 'vue'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import ConnectionsView from '../views/ConnectionsView.vue'

const hoisted = vi.hoisted(() => ({
  fetchDataSources: vi.fn(),
  importBatch: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  getDataSourceDetail: vi.fn(),
  setTags: vi.fn(),
  setGroup: vi.fn(),
  toggleFavorite: vi.fn(),
  isFavorite: vi.fn(() => false),
  messageSuccess: vi.fn(),
  messageWarning: vi.fn(),
  messageError: vi.fn(),
  testConnectionWithoutSave: vi.fn(),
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
    create: hoisted.create,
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
  testConnectionWithoutSave: hoisted.testConnectionWithoutSave
}))

vi.mock('../api/nosql', () => ({ mongoTestConnection: vi.fn(), redisTestConnection: vi.fn() }))
vi.mock('../modules/kafka/api', () => ({ kafkaTestConnection: vi.fn() }))
vi.mock('../api/ai', () => ({ explainSql: vi.fn() }))
vi.mock('../utils/fileDownload', () => ({ saveBlob: vi.fn(), textBlob: vi.fn() }))
vi.mock('../composables/useDriverInstallStatus', () => ({
  findMissingDriverForDbType: vi.fn().mockResolvedValue(null),
  invalidateDriverStatusCache: vi.fn(),
  isDriverMissingError: vi.fn().mockResolvedValue(false),
}))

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

const ElFormStub = defineComponent({
  name: 'ElForm',
  setup(_props, { expose, slots }) {
    expose({ validate: vi.fn().mockResolvedValue(true), clearValidate: vi.fn() })
    return () => h('form', slots.default?.())
  }
})

const ElSelectStub = defineComponent({
  name: 'ElSelect',
  inheritAttrs: false,
  props: { modelValue: [String, Number] },
  emits: ['update:modelValue'],
  setup(props, { attrs, emit, slots }) {
    return () => h('select', {
      ...attrs,
      value: props.modelValue ?? '',
      onChange: (event: Event) => emit('update:modelValue', (event.target as HTMLSelectElement).value)
    }, [h('option', { value: '' }, '请选择'), slots.default?.()])
  }
})

const ElOptionStub = defineComponent({
  name: 'ElOption',
  props: { value: [String, Number], label: String },
  setup(props) {
    return () => h('option', { value: props.value }, props.label || String(props.value ?? ''))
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
  ElOption: ElOptionStub,
  ElRadio: true,
  ElRadioGroup: true,
  ElSegmented: true,
  ElSelect: ElSelectStub,
  ElSkeleton: true,
  ElSwitch: ElSwitchStub,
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
    hoisted.create.mockResolvedValue({})
    hoisted.update.mockResolvedValue({})
    hoisted.getDataSourceDetail.mockResolvedValue({})
    hoisted.testConnectionWithoutSave.mockResolvedValue(true)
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

    expect(submit.attributes('disabled')).toBeDefined()
    await submit.trigger('click')
    expect(hoisted.importBatch).not.toHaveBeenCalled()

    await wrapper.find('.import-url-dialog select').setValue('MySQL')
    await nextTick()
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
    const submit = findButton(wrapper, '填充到表单')
    expect(submit.attributes('disabled')).toBeDefined()
    await wrapper.find('.import-url-dialog select').setValue('PostgreSQL')
    await submit.trigger('click')
    await flushPromises()

    expect(hoisted.importBatch).not.toHaveBeenCalled()
    expect(wrapper.find('.import-url-dialog').exists()).toBe(false)
    expect(wrapper.find('.conn-dialog').exists()).toBe(true)
    expect(hoisted.messageSuccess).toHaveBeenCalledWith('已填充到表单')
  })

  it('未知 JDBC scheme 禁止按 MySQL 静默导入', async () => {
    hoisted.fetchDataSources.mockResolvedValue([])
    const wrapper = mountView({ initialAction: 'import-url', actionRequestId: 1 })
    await flushPromises()

    await wrapper.find('.import-url-dialog textarea').setValue('jdbc:futuredb://future.internal:15432/app')
    await flushPromises()
    const submit = findButton(wrapper, '导入并新建连接')

    expect(submit.attributes('disabled')).toBeDefined()
    await submit.trigger('click')
    expect(hoisted.importBatch).not.toHaveBeenCalled()
  })

  it('Kafka 多 Broker Bootstrap Servers 完整持久化且首节点映射 host/port', async () => {
    hoisted.fetchDataSources.mockResolvedValue([])
    hoisted.getDbTypes.mockResolvedValue([
      { name: 'MYSQL', displayName: 'MySQL' },
      { name: 'KAFKA', displayName: 'Kafka' }
    ])
    const wrapper = mountView({ initialAction: 'create', actionRequestId: 1 })
    await flushPromises()

    const kafkaType = wrapper.findAll('.db-type-item').find(button => button.text().includes('Kafka'))
    expect(kafkaType).toBeDefined()
    await kafkaType!.trigger('click')
    await flushPromises()

    const bootstrap = wrapper.find('textarea[placeholder*="多个地址用逗号分隔"]')
    expect(bootstrap.exists()).toBe(true)
    await bootstrap.setValue('broker-a:19092, broker-b:29092')
    await findButton(wrapper, '保存').trigger('click')
    await flushPromises()

    const payload = hoisted.create.mock.calls[0][0]
    expect(payload.host).toBe('broker-a')
    expect(payload.port).toBe(19092)
    expect(JSON.parse(payload.properties)).toMatchObject({
      bootstrapServers: 'broker-a:19092, broker-b:29092',
      securityProtocol: 'PLAINTEXT'
    })
  })

  it('MySQL URL 用户 query 参数按 key 覆盖默认值且不重复', async () => {
    hoisted.fetchDataSources.mockResolvedValue([])
    const wrapper = mountView({ initialAction: 'create', actionRequestId: 1 })
    await flushPromises()

    const importIcon = wrapper.findAll('.conn-dialog button').find(button => button.find('[data-icon="import"]').exists())!
    await importIcon.trigger('click')
    await wrapper.find('.import-url-dialog textarea').setValue(
      'jdbc:mysql://mysql.internal:3306/app?useSSL=true&serverTimezone=Asia%2FShanghai&allowPublicKeyRetrieval=false'
    )
    await flushPromises()
    await wrapper.find('.import-url-dialog select').setValue('MySQL')
    await findButton(wrapper, '填充到表单').trigger('click')
    await findButton(wrapper, '保存').trigger('click')
    await flushPromises()

    const payload = hoisted.create.mock.calls[0][0]
    const query = String(payload.url).split('?')[1].split('&')
    const byKey = new Map(query.map((pair: string) => [pair.split('=')[0].toLowerCase(), pair]))
    expect(query).toHaveLength(byKey.size)
    expect(byKey.get('usessl')).toBe('useSSL=true')
    expect(byKey.get('servertimezone')).toBe('serverTimezone=Asia%2FShanghai')
    expect(byKey.get('allowpublickeyretrieval')).toBe('allowPublicKeyRetrieval=false')
  })

  it('Manticore URL 用户 query 参数覆盖专用默认值且不重复', async () => {
    hoisted.fetchDataSources.mockResolvedValue([])
    const wrapper = mountView({ initialAction: 'create', actionRequestId: 1 })
    await flushPromises()

    const importIcon = wrapper.findAll('.conn-dialog button').find(button => button.find('[data-icon="import"]').exists())!
    await importIcon.trigger('click')
    await wrapper.find('.import-url-dialog textarea').setValue(
      'jdbc:mysql://search.internal:9306/?serverTimezone=Asia%2FShanghai&maxAllowedPacket=1024'
    )
    await flushPromises()
    await wrapper.find('.import-url-dialog select').setValue('Manticore Search')
    await findButton(wrapper, '填充到表单').trigger('click')
    await findButton(wrapper, '保存').trigger('click')
    await flushPromises()

    const payload = hoisted.create.mock.calls[0][0]
    const query = String(payload.url).split('?')[1].split('&')
    const byKey = new Map(query.map((pair: string) => [pair.split('=')[0].toLowerCase(), pair]))
    expect(query).toHaveLength(byKey.size)
    expect(byKey.get('characterencoding')).toBe('characterEncoding=utf8')
    expect(byKey.get('maxallowedpacket')).toBe('maxAllowedPacket=1024')
    expect(byKey.get('servertimezone')).toBe('serverTimezone=Asia%2FShanghai')
  })

  it('IoTDB 预览 URL 永不拼 databaseName，保存时仍保留树路径上下文', async () => {
    hoisted.fetchDataSources.mockResolvedValue([])
    const wrapper = mountView({ initialAction: 'create', actionRequestId: 1 })
    await flushPromises()

    const importIcon = wrapper.findAll('.conn-dialog button').find(button => button.find('[data-icon="import"]').exists())!
    await importIcon.trigger('click')
    await wrapper.find('.import-url-dialog textarea').setValue('jdbc:iotdb://iotdb.internal:6667/root.factory')
    await flushPromises()
    await findButton(wrapper, '填充到表单').trigger('click')
    await flushPromises()

    expect((wrapper.find('.jdbc-input').element as HTMLInputElement).value).toBe('jdbc:iotdb://iotdb.internal:6667/')
    await findButton(wrapper, '保存').trigger('click')
    await flushPromises()
    const payload = hoisted.create.mock.calls[0][0]
    expect(payload).toMatchObject({
      dbType: 'Apache IoTDB',
      databaseName: 'root.factory',
    })
    expect(payload).not.toHaveProperty('url')
  })

  it('KWDB 显示 schema 字段，默认 public 并写入 properties', async () => {
    hoisted.fetchDataSources.mockResolvedValue([])
    const wrapper = mountView({ initialAction: 'create', actionRequestId: 1 })
    await flushPromises()

    const importIcon = wrapper.findAll('.conn-dialog button').find(button => button.find('[data-icon="import"]').exists())!
    await importIcon.trigger('click')
    await wrapper.find('.import-url-dialog textarea').setValue('jdbc:kaiwudb://kwdb.internal:26257/defaultdb')
    await flushPromises()
    await findButton(wrapper, '填充到表单').trigger('click')
    await flushPromises()
    const schemaInput = wrapper.find('input[placeholder="默认 public"]')
    expect(schemaInput.exists()).toBe(true)
    expect((schemaInput.element as HTMLInputElement).value).toBe('public')

    await findButton(wrapper, '保存').trigger('click')
    await flushPromises()
    const properties = JSON.parse(hoisted.create.mock.calls[0][0].properties)
    expect(properties.schema).toBe('public')
  })

  it('QuestDB 禁用 SSL 开关并拒绝导入任何 SSL 配置', async () => {
    hoisted.fetchDataSources.mockResolvedValue([])
    const wrapper = mountView({ initialAction: 'create', actionRequestId: 1 })
    await flushPromises()

    const importButton = () => wrapper.findAll('.conn-dialog button').find(button => button.find('[data-icon="import"]').exists())!
    await importButton().trigger('click')
    await wrapper.find('.import-url-dialog textarea').setValue('jdbc:postgresql://quest.internal:8812/qdb')
    await flushPromises()
    await wrapper.find('.import-url-dialog select').setValue('QuestDB')
    await findButton(wrapper, '填充到表单').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="ssl-switch"]').attributes('disabled')).toBeDefined()

    await importButton().trigger('click')
    await wrapper.find('.import-url-dialog textarea').setValue('jdbc:postgresql://quest.internal:8812/qdb?ssl=true')
    await flushPromises()
    await wrapper.find('.import-url-dialog select').setValue('QuestDB')
    await findButton(wrapper, '填充到表单').trigger('click')
    await flushPromises()

    expect(hoisted.messageError).toHaveBeenCalledWith('QuestDB 不支持 SSL 连接配置，请移除 SSL 参数后重试')
    expect(wrapper.find('.import-url-dialog').exists()).toBe(true)
    expect(hoisted.create).not.toHaveBeenCalled()
    expect(hoisted.importBatch).not.toHaveBeenCalled()
  })

  it('Spark 预览使用 Hive session SSL 语法并保留 query 参数', async () => {
    hoisted.fetchDataSources.mockResolvedValue([])
    const wrapper = mountView({ initialAction: 'create', actionRequestId: 1 })
    await flushPromises()

    const importIcon = wrapper.findAll('.conn-dialog button').find(button => button.find('[data-icon="import"]').exists())!
    await importIcon.trigger('click')
    await wrapper.find('.import-url-dialog textarea').setValue(
      'jdbc:hive2://spark.internal:10000/default;ssl=true?transportMode=http'
    )
    await flushPromises()
    await wrapper.find('.import-url-dialog select').setValue('Apache Spark')
    await findButton(wrapper, '填充到表单').trigger('click')
    await flushPromises()

    expect((wrapper.find('.jdbc-input').element as HTMLInputElement).value).toBe(
      'jdbc:hive2://spark.internal:10000/default;ssl=true?transportMode=http'
    )
  })

  it('独立 Trino URL 导入持久化 schema、SSL 和 extra params，刷新编辑后不丢失', async () => {
    const rawUrl = 'jdbc:trino://trino.internal:8080/hive/analytics?SSL=true&clientTags=magicdb'
    const persistedProperties = JSON.stringify({
      schema: 'analytics',
      ssl: true,
      sslSkipVerify: false,
      extraParams: 'clientTags=magicdb'
    })
    const backendRow = {
      id: 120,
      name: 'Trino-trino.internal-hive',
      dbType: 'Trino',
      host: 'trino.internal',
      port: 8080,
      databaseName: 'hive',
      username: undefined,
      environment: 'TEST',
      properties: persistedProperties
    }
    hoisted.fetchDataSources
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([backendRow])

    const wrapper = mountView({ initialAction: 'import-url', actionRequestId: 1 })
    await flushPromises()
    await wrapper.find('.import-url-dialog textarea').setValue(rawUrl)
    await flushPromises()
    // trino 子协议与 Starburst Enterprise 共用，属歧义子协议，必须显式选型才能导入
    await wrapper.find('.import-url-dialog select').setValue('Trino')
    await findButton(wrapper, '导入并新建连接').trigger('click')
    await flushPromises()

    const imported = hoisted.importBatch.mock.calls[0][0].connections[0]
    expect(imported).toMatchObject({
      dbType: 'Trino',
      databaseName: 'hive',
      url: rawUrl,
    })
    expect(JSON.parse(imported.properties)).toEqual(JSON.parse(persistedProperties))

    routeMock.path = '/connections'
    routeMock.query = { connectionId: '120' }
    hoisted.fetchDataSources.mockResolvedValue([backendRow])
    const editingWrapper = mountView()
    await flushPromises()
    expect(editingWrapper.find('.conn-dialog').exists()).toBe(true)

    await findButton(editingWrapper, '保存').trigger('click')
    await flushPromises()
    const updatedProperties = JSON.parse(hoisted.update.mock.calls[0][1].properties)
    expect(updatedProperties).toMatchObject({
      schema: 'analytics',
      ssl: true,
      sslSkipVerify: false,
      extraParams: 'clientTags=magicdb'
    })
  })

  it('连续 URL 导入原子清理旧认证和参数并保留 Trino schema', async () => {
    hoisted.fetchDataSources.mockResolvedValue([])
    const wrapper = mountView({ initialAction: 'create', actionRequestId: 1 })
    await flushPromises()

    const importButton = () => wrapper.findAll('.conn-dialog button').find(button => button.find('[data-icon="import"]').exists())!
    await importButton().trigger('click')
    await wrapper.find('.import-url-dialog textarea').setValue(
      'jdbc:mysql://mysql.internal:3306/app?password=secret&useSSL=true&serverTimezone=Asia%2FShanghai'
    )
    await flushPromises()
    await wrapper.find('.import-url-dialog select').setValue('MySQL')
    await findButton(wrapper, '填充到表单').trigger('click')

    await importButton().trigger('click')
    await wrapper.find('.import-url-dialog textarea').setValue('jdbc:trino://trino.internal:8080/hive/analytics')
    await flushPromises()
    // 同上：trino 属歧义子协议，第二次导入也要显式选型
    await wrapper.find('.import-url-dialog select').setValue('Trino')
    await findButton(wrapper, '填充到表单').trigger('click')
    await findButton(wrapper, '保存').trigger('click')
    await flushPromises()

    const payload = hoisted.create.mock.calls[0][0]
    const properties = JSON.parse(payload.properties)
    expect(payload).toMatchObject({
      dbType: 'Trino',
      host: 'trino.internal',
      port: 8080,
      databaseName: 'hive',
      password: undefined,
    })
    expect(payload).not.toHaveProperty('url')
    expect(properties).toMatchObject({ ssl: false, sslSkipVerify: false, schema: 'analytics' })
    expect(properties.extraParams).toBeUndefined()
    expect(properties.driverProps).toBeUndefined()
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

  it('Elasticsearch 仅在对应表单顶部显示双语版本兼容 warning', async () => {
    hoisted.fetchDataSources.mockResolvedValue([])
    const wrapper = mountView({ initialAction: 'create', actionRequestId: 1 })
    await flushPromises()

    // 歧义子协议（如 clickhouse 与 ByConity 共用）必须显式选型，否则填充按钮不可用
    const importCurrentUrl = async (url: string, ambiguousChoice?: string) => {
      const importIcon = wrapper.findAll('.conn-dialog button').find(button => button.find('[data-icon="import"]').exists())!
      await importIcon.trigger('click')
      await wrapper.find('.import-url-dialog textarea').setValue(url)
      await flushPromises()
      if (ambiguousChoice) {
        await wrapper.find('.import-url-dialog select').setValue(ambiguousChoice)
      }
      await findButton(wrapper, '填充到表单').trigger('click')
      await flushPromises()
    }

    expect(wrapper.find('[data-testid="elasticsearch-version-warning"]').exists()).toBe(false)
    await importCurrentUrl('jdbc:es://elastic.internal:9200')

    const warning = wrapper.find('[data-testid="elasticsearch-version-warning"]')
    expect(warning.exists()).toBe(true)
    expect(warning.attributes('title')).toContain('8.11.3')

    await importCurrentUrl('jdbc:clickhouse://clickhouse.internal:8123/default', 'ClickHouse')
    expect(wrapper.find('[data-testid="elasticsearch-version-warning"]').exists()).toBe(false)

    const zh = readFileSync(resolve(__dirname, '../i18n/locales/parts/connections.zh-CN.ts'), 'utf-8')
    const en = readFileSync(resolve(__dirname, '../i18n/locales/parts/connections.en-US.ts'), 'utf-8')
    expect(zh).toContain("elasticsearchVersionWarning: '内置 Elasticsearch 驱动版本为 8.11.3，驱动版本不能高于服务端；服务端版本需为 8.11.3 或更高。'")
    expect(en).toContain("elasticsearchVersionWarning: 'The bundled Elasticsearch driver is 8.11.3. The driver must not be newer than the server, and the server must be version 8.11.3 or later.'")
  })

  it('BigQuery ADC payload 使用 Google endpoint、始终发送 URL 并无损合并未知属性', async () => {
    hoisted.fetchDataSources.mockResolvedValue([])
    const wrapper = mountView({ initialAction: 'create', actionRequestId: 1 })
    await flushPromises()

    const importIcon = wrapper.findAll('.conn-dialog button').find(button => button.find('[data-icon="import"]').exists())!
    await importIcon.trigger('click')
    await wrapper.find('.import-url-dialog textarea').setValue(
      'jdbc:bigquery://https://www.googleapis.com/bigquery/v2:443;ProjectId=project-one;DefaultDataset=analytics;OAuthType=3;ImportedOnly=keep;customflag=from-url'
    )
    await flushPromises()
    await findButton(wrapper, '填充到表单').trigger('click')
    await flushPromises()

    expect((wrapper.find('[data-testid="bigquery-auth-mode"]').element as HTMLSelectElement).value).toBe('adc')
    expect(wrapper.find('[data-testid="generic-username-field"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="generic-password-field"]').exists()).toBe(false)

    await findButton(wrapper, '添加属性').trigger('click')
    const propertyInputs = wrapper.findAll('.driver-props-table .dp-row input')
    await propertyInputs[0].setValue('CustomFlag')
    await propertyInputs[1].setValue('from-ui')
    await findButton(wrapper, '保存').trigger('click')
    await flushPromises()

    const payload = hoisted.create.mock.calls[0][0]
    expect(payload).toMatchObject({
      dbType: 'BigQuery',
      host: undefined,
      port: undefined,
      databaseName: 'project-one',
      username: undefined,
      password: undefined,
      url: 'jdbc:bigquery://https://www.googleapis.com/bigquery/v2:443;ProjectId=project-one;DefaultDataset=analytics;OAuthType=3;CustomFlag=from-ui;ImportedOnly=keep'
    })
    expect(JSON.parse(payload.properties)).toEqual({
      ssl: false,
      sslSkipVerify: false,
      bigQueryDataset: 'analytics',
      bigQueryAuthMode: 'adc',
      extraParams: 'CustomFlag=from-ui&ImportedOnly=keep',
      autoCommit: true,
      connectTimeout: 30,
      authMethod: 'native',
      driverProps: [{ key: 'CustomFlag', value: 'from-ui' }]
    })
  })

  it('BigQuery 独立 URL 导入、编辑恢复和保存均保留服务账号与未知属性', async () => {
    const rawUrl = 'jdbc:bigquery://https://www.googleapis.com/bigquery/v2:443;ProjectId=service-project;DefaultDataset=warehouse;OAuthType=0;OAuthPvtKeyPath=C:/path/to/service-account.json;VendorFlag=keep'
    const persistedProperties = JSON.stringify({
      bigQueryDataset: 'warehouse',
      bigQueryAuthMode: 'service-account',
      bigQueryServiceAccountKeyPath: 'C:/path/to/service-account.json',
      extraParams: 'VendorFlag=keep'
    })
    const backendRow = {
      id: 180,
      name: 'BigQuery-导入连接',
      dbType: 'BigQuery',
      host: '',
      port: 443,
      databaseName: 'service-project',
      environment: 'TEST',
      properties: persistedProperties
    }
    hoisted.fetchDataSources
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([backendRow])

    const wrapper = mountView({ initialAction: 'import-url', actionRequestId: 1 })
    await flushPromises()
    await wrapper.find('.import-url-dialog textarea').setValue(rawUrl)
    await flushPromises()
    await findButton(wrapper, '导入并新建连接').trigger('click')
    await flushPromises()

    const imported = hoisted.importBatch.mock.calls[0][0].connections[0]
    expect(imported).toEqual({
      name: 'BigQuery-导入连接',
      dbType: 'BigQuery',
      host: undefined,
      port: 443,
      databaseName: 'service-project',
      username: undefined,
      password: undefined,
      environment: 'TEST',
      url: rawUrl,
      properties: persistedProperties
    })

    routeMock.path = '/connections'
    routeMock.query = { connectionId: '180' }
    hoisted.fetchDataSources.mockResolvedValue([backendRow])
    const editingWrapper = mountView()
    await flushPromises()

    expect((editingWrapper.find('[data-testid="bigquery-auth-mode"]').element as HTMLSelectElement).value).toBe('service-account')
    expect((editingWrapper.find('[data-testid="bigquery-service-account-key-path"]').element as HTMLInputElement).value)
      .toBe('C:/path/to/service-account.json')
    await findButton(editingWrapper, '保存').trigger('click')
    await flushPromises()

    const payload = hoisted.update.mock.calls[0][1]
    expect(payload.url).toBe(
      'jdbc:bigquery://https://www.googleapis.com/bigquery/v2:443;ProjectId=service-project;DefaultDataset=warehouse;OAuthType=0;OAuthPvtKeyPath=C:/path/to/service-account.json;VendorFlag=keep'
    )
    expect(JSON.parse(payload.properties)).toMatchObject({
      bigQueryDataset: 'warehouse',
      bigQueryAuthMode: 'service-account',
      bigQueryServiceAccountKeyPath: 'C:/path/to/service-account.json',
      extraParams: 'VendorFlag=keep',
      driverProps: [{ key: 'VendorFlag', value: 'keep' }]
    })
  })

  it('BigQuery token 与精确 OAuthPvtKey 高级属性不进入 URL，并明确阻止测试和保存', async () => {
    hoisted.fetchDataSources.mockResolvedValue([])
    const wrapper = mountView({ initialAction: 'create', actionRequestId: 1 })
    await flushPromises()
    const importIcon = wrapper.findAll('.conn-dialog button').find(button => button.find('[data-icon="import"]').exists())!
    await importIcon.trigger('click')
    await wrapper.find('.import-url-dialog textarea').setValue(
      'jdbc:bigquery://https://www.googleapis.com/bigquery/v2:443;ProjectId=unsafe-project;OAuthType=3'
    )
    await flushPromises()
    await findButton(wrapper, '填充到表单').trigger('click')
    await flushPromises()

    await findButton(wrapper, '添加属性').trigger('click')
    const propertyInputs = wrapper.findAll('.driver-props-table .dp-row input')
    const blockedProperties = ['OAuthAccessToken', 'OAuthRefreshToken', 'OAuthClientSecret', 'OAuthPvtKey']
    for (const property of blockedProperties) {
      await propertyInputs[0].setValue(property)
      await propertyInputs[1].setValue(property === 'OAuthPvtKey' ? '{"private_key":"raw-secret"}' : `secret-${property}`)
      await flushPromises()

      const preview = (wrapper.find('.jdbc-input').element as HTMLInputElement).value
      expect(preview).toBe('jdbc:bigquery://https://www.googleapis.com/bigquery/v2:443;ProjectId=unsafe-project;OAuthType=3')
      expect(preview).not.toContain('secret-')
      expect(preview).not.toContain('raw-secret')
      await findButton(wrapper, '测试连接').trigger('click')
    }
    await findButton(wrapper, '保存').trigger('click')
    await flushPromises()

    expect(hoisted.testConnectionWithoutSave).not.toHaveBeenCalled()
    expect(hoisted.create).not.toHaveBeenCalled()
    expect(hoisted.messageError).toHaveBeenCalledTimes(5)
    for (const property of blockedProperties) {
      expect(hoisted.messageError.mock.calls.some(([message]) => String(message).includes(property))).toBe(true)
    }
  })

  it('Workbench 透传后端 environment，导入分支不构造临时 ID 行', () => {
    const connectionsSource = readFileSync(resolve(__dirname, '../views/ConnectionsView.vue'), 'utf-8')
    const workbenchSource = readFileSync(resolve(__dirname, '../views/WorkbenchView.vue'), 'utf-8')
    const importSection = connectionsSource.slice(
      connectionsSource.indexOf('async function onImportFileSelected'),
      connectionsSource.indexOf('onUnmounted(() =>')
    )

    // 2026-09-08：status 从 connections computed 移除（树数据随状态流转重建会折叠
    // 已展开连接），改为 toActiveConnection 调用时实时读取；environment 仍透传。
    expect(workbenchSource).toMatch(/environment: x\.environment/)
    expect(workbenchSource).toMatch(/status: dsStore\.getConnectionState\(c\.id\)\.status/)
    expect(workbenchSource).not.toMatch(/status: dsStore\.getConnectionState\(Number\(x\.id\)\)\.status,/)
    expect(importSection).not.toContain('Date.now()')
    expect(importSection).not.toContain('rows.value.unshift')
  })
})
