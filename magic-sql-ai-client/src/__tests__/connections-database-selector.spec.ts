import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, reactive } from 'vue'
import ConnectionsView from '../views/ConnectionsView.vue'

const hoisted = vi.hoisted(() => ({
  createMock: vi.fn(),
  updateMock: vi.fn(),
  fetchDataSourcesMock: vi.fn(),
  getConnectionStateMock: vi.fn(() => ({ status: 'unknown' })),
  getDataSourceDetailMock: vi.fn(),
  getDbTypesMock: vi.fn(),
  markUsedMock: vi.fn(),
  testConnectionMock: vi.fn(),
  testConnectionWithoutSaveMock: vi.fn(),
  mongoTestConnectionMock: vi.fn(),
  vectorTestConnectionMock: vi.fn(),
  rabbitMqTestConnectionMock: vi.fn(),
  rocketMqTestConnectionMock: vi.fn(),
  pulsarTestConnectionMock: vi.fn(),
  zooKeeperTestConnectionMock: vi.fn()
}))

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
    create: hoisted.createMock,
    update: hoisted.updateMock,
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
  getDataSourceDetail: hoisted.getDataSourceDetailMock,
  getDbTypes: hoisted.getDbTypesMock,
  importDataGripConnections: vi.fn(),
  importDBeaverConnections: vi.fn(),
  importNavicatConnections: vi.fn(),
  testConnection: hoisted.testConnectionMock,
  testConnectionWithoutSave: hoisted.testConnectionWithoutSaveMock
}))

vi.mock('../api/nosql', () => ({
  mongoTestConnection: hoisted.mongoTestConnectionMock,
  redisTestConnection: vi.fn()
}))
vi.mock('../api/vector', () => ({ vectorTestConnection: hoisted.vectorTestConnectionMock }))

vi.mock('../modules/kafka/api', () => ({ kafkaTestConnection: vi.fn() }))
vi.mock('../api/native', () => ({
  rabbitMqTestConnection: hoisted.rabbitMqTestConnectionMock,
  rocketMqTestConnection: hoisted.rocketMqTestConnectionMock,
  pulsarTestConnection: hoisted.pulsarTestConnectionMock
}))
vi.mock('../modules/zookeeper/api', () => ({ zooKeeperTestConnection: hoisted.zooKeeperTestConnectionMock }))
vi.mock('../api/ai', () => ({ explainSql: vi.fn() }))
vi.mock('../utils/fileDownload', () => ({ saveBlob: vi.fn(), textBlob: vi.fn() }))
vi.mock('../composables/useDriverInstallStatus', () => ({
  findMissingDriverForDbType: vi.fn().mockResolvedValue(null),
  invalidateDriverStatusCache: vi.fn(),
  isDriverMissingError: vi.fn().mockResolvedValue(false)
}))

const ElDialogStub = defineComponent({
  name: 'ElDialog',
  props: { modelValue: { type: Boolean, default: false } },
  setup(props, { slots }) {
    return () => props.modelValue
      ? h('div', { class: 'el-dialog-stub' }, [slots.header?.(), slots.default?.(), slots.footer?.()])
      : null
  }
})

const ElButtonStub = defineComponent({
  name: 'ElButton',
  setup(_, { attrs, slots }) {
    return () => h('button', attrs, slots.default?.())
  }
})

const ElInputStub = defineComponent({
  name: 'ElInput',
  inheritAttrs: false,
  props: ['modelValue', 'value'],
  emits: ['update:modelValue'],
  setup(props, { attrs, emit }) {
    return () => h('input', {
      ...attrs,
      value: props.value ?? props.modelValue ?? '',
      onInput: (event: Event) => emit('update:modelValue', (event.target as HTMLInputElement).value)
    })
  }
})

const ElFormStub = defineComponent({
  name: 'ElForm',
  setup(_, { expose, slots }) {
    expose({ validate: vi.fn().mockResolvedValue(true), clearValidate: vi.fn() })
    return () => h('form', slots.default?.())
  }
})

const SlotStub = defineComponent({
  setup(_, { slots }) {
    return () => h('div', slots.default?.())
  }
})

const DbIconStub = defineComponent({
  name: 'DbIcon',
  props: ['dbType', 'iconKey', 'size'],
  setup(props) {
    return () => h('i', {
      class: 'db-icon-stub',
      'data-db-type': props.dbType,
      'data-icon-key': props.iconKey
    })
  }
})

function mountView(): VueWrapper {
  return mount(ConnectionsView, {
    global: {
      stubs: {
        DIcon: true,
        DbIcon: DbIconStub,
        ElAlert: SlotStub,
        ElButton: ElButtonStub,
        ElDialog: ElDialogStub,
        ElDropdown: SlotStub,
        ElDropdownItem: SlotStub,
        ElDropdownMenu: SlotStub,
        ElEmpty: true,
        ElForm: ElFormStub,
        ElFormItem: SlotStub,
        ElInput: ElInputStub,
        ElInputNumber: true,
        ElOption: true,
        ElRadio: true,
        ElRadioGroup: SlotStub,
        ElSegmented: true,
        ElSelect: SlotStub,
        ElSkeleton: true,
        ElSwitch: true,
        ElTabPane: SlotStub,
        ElTable: true,
        ElTableColumn: true,
        ElTabs: SlotStub,
        ElTooltip: SlotStub,
        SshProfileManagerDialog: true
      }
    }
  })
}

const dbTypes = [
  { name: 'MYSQL', displayName: 'MySQL', driverClass: 'com.mysql.cj.jdbc.Driver' },
  { name: 'OPENGAUSS', displayName: 'openGauss', driverClass: 'org.opengauss.Driver' },
  { name: 'NEO4J', displayName: 'Neo4j', driverClass: 'org.neo4j.jdbc.Neo4jDriver' },
  { name: 'ORIENTDB', displayName: 'OrientDB', driverClass: 'com.orientechnologies.orient.jdbc.OrientJdbcDriver' },
  { name: 'DATABRICKS', displayName: 'Databricks', driverClass: 'com.databricks.client.jdbc.Driver' },
  { name: 'MILVUS', displayName: 'Milvus', driverClass: '' },
  { name: 'WEAVIATE', displayName: 'Weaviate', driverClass: '' },
  { name: 'CHROMA', displayName: 'ChromaDB', driverClass: '' },
  { name: 'RABBITMQ', displayName: 'RabbitMQ', driverClass: '' },
  { name: 'ROCKETMQ', displayName: 'Apache RocketMQ', driverClass: '' },
  { name: 'PULSAR', displayName: 'Apache Pulsar', driverClass: '' },
  { name: 'ATHENA', displayName: 'Amazon Athena', driverClass: 'com.amazon.athena.jdbc.AthenaDriver' },
  { name: 'KAFKA', displayName: 'Kafka', driverClass: '' },
  { name: 'REDIS', displayName: 'Redis', driverClass: '' },
  { name: 'MONGODB_NATIVE', displayName: 'MongoDB', driverClass: '' },
  { name: 'SQLITE', displayName: 'SQLite', driverClass: 'org.sqlite.JDBC' },
  { name: 'H2', displayName: 'H2', driverClass: 'org.h2.Driver' },
  { name: 'ZOOKEEPER', displayName: 'Apache ZooKeeper', driverClass: '' },
  { name: 'FUTURE_VECTOR', displayName: 'Future Vector', driverClass: 'example.FutureDriver' }
]

describe('ConnectionsView database selector catalog', () => {
  const wrappers: VueWrapper[] = []

  beforeEach(() => {
    vi.clearAllMocks()
    routeMock.path = '/connections'
    routeMock.query = {}
    hoisted.fetchDataSourcesMock.mockResolvedValue([])
    hoisted.getDbTypesMock.mockResolvedValue(dbTypes)
    hoisted.createMock.mockResolvedValue({ id: 1 })
    hoisted.updateMock.mockResolvedValue({ id: 1 })
    hoisted.getDataSourceDetailMock.mockResolvedValue({})
    hoisted.testConnectionMock.mockResolvedValue(true)
    hoisted.testConnectionWithoutSaveMock.mockResolvedValue(true)
    hoisted.mongoTestConnectionMock.mockResolvedValue(true)
    hoisted.vectorTestConnectionMock.mockResolvedValue(true)
    hoisted.rabbitMqTestConnectionMock.mockResolvedValue(true)
    hoisted.rocketMqTestConnectionMock.mockResolvedValue(true)
    hoisted.pulsarTestConnectionMock.mockResolvedValue(true)
    hoisted.zooKeeperTestConnectionMock.mockResolvedValue(true)
  })

  afterEach(() => {
    while (wrappers.length) wrappers.pop()!.unmount()
  })

  async function openCreateDialog() {
    const wrapper = mountView()
    wrappers.push(wrapper)
    await flushPromises()
    await wrapper.find('.new-btn').trigger('click')
    await flushPromises()
    return wrapper
  }

  it('uses exclusive catalog categories, domestic facets, and stable icon keys', async () => {
    const wrapper = await openCreateDialog()

    const graph = wrapper.find('.db-type-group[data-category="graph"]')
    expect(graph.exists()).toBe(true)
    expect(graph.findAll('.db-type-item').map(item => item.attributes('data-db-type-name'))).toEqual(['NEO4J', 'ORIENTDB'])

    const vector = wrapper.find('.db-type-group[data-category="vector"]')
    expect(vector.findAll('.db-type-item').map(item => item.attributes('data-db-type-name')))
      .toEqual(['MILVUS', 'WEAVIATE', 'CHROMA', 'QDRANT'])

    const unknown = wrapper.find('.db-type-group[data-category="other"] [data-db-type-name="FUTURE_VECTOR"]')
    expect(unknown.exists()).toBe(true)
    expect(unknown.attributes('data-driver-class')).toBe('example.FutureDriver')

    const domestic = wrapper.findAll('[data-db-type-name="OPENGAUSS"]')
    expect(domestic).toHaveLength(1)
    expect(domestic[0].find('[data-facet="domestic"]').text()).toBe('国产')

    expect(graph.find('[data-db-type-name="NEO4J"] .db-icon-stub').attributes('data-icon-key')).toBe('neo4j')
    expect(graph.find('[data-db-type-name="ORIENTDB"] .db-icon-stub').attributes('data-icon-key')).toBe('orientdb')
  })

  it('searches metadata and filters domestic databases without duplicating categories', async () => {
    const wrapper = await openCreateDialog()
    await wrapper.find('[data-testid="db-type-search"]').setValue('orient')

    expect(wrapper.findAll('.db-type-item').map(item => item.attributes('data-db-type-name'))).toEqual(['ORIENTDB'])

    await wrapper.find('[data-testid="db-type-search"]').setValue('')
    await wrapper.find('.db-facet-filter[data-facet="domestic"]').trigger('click')
    expect(wrapper.findAll('.db-type-item').map(item => item.attributes('data-db-type-name'))).toEqual(['OPENGAUSS'])
    expect(wrapper.find('.db-type-group').attributes('data-category')).toBe('relational')
  })

  it('routes the single MongoDB entry through its native test and save contract', async () => {
    const wrapper = await openCreateDialog()

    expect(wrapper.findAll('[data-db-type-name="MONGODB"]')).toHaveLength(0)
    expect(wrapper.findAll('[data-db-type-name="MONGODB_NATIVE"]')).toHaveLength(1)
    expect(wrapper.find('[data-db-type-name="MONGODB_NATIVE"]').attributes('data-driver-class')).toBe('')

    await wrapper.find('[data-db-type-name="MONGODB_NATIVE"]').trigger('click')
    await flushPromises()
    expect((wrapper.vm as any).form).toMatchObject({ dbType: 'MongoDB', port: 27017, authDatabase: 'admin' })
    expect(wrapper.find('.jdbc-input').attributes('value')).toMatch(/^mongodb:\/\//)

    const testButton = wrapper.findAll('button').find(button => button.text() === '测试连接')!
    await testButton.trigger('click')
    await flushPromises()
    expect(hoisted.mongoTestConnectionMock).toHaveBeenCalledWith(expect.objectContaining({
      dbType: 'MONGODB_NATIVE',
      port: 27017,
      properties: expect.stringContaining('"authDatabase":"admin"'),
    }))
    expect(hoisted.testConnectionWithoutSaveMock).not.toHaveBeenCalled()

    const saveButton = wrapper.findAll('button').find(button => button.text() === '保存')!
    await saveButton.trigger('click')
    await flushPromises()
    const payload = hoisted.createMock.mock.calls.at(-1)?.[0]
    expect(payload).toEqual(expect.objectContaining({ dbType: 'MONGODB_NATIVE', port: 27017 }))
    expect(payload).not.toHaveProperty('url')
    expect(payload).not.toHaveProperty('driverClass')
    expect(payload).not.toHaveProperty('driverKey')
  })

  it('canonicalizes a historical MongoDB Native row and legacy auth property while editing', async () => {
    routeMock.query = { connectionId: '92' }
    hoisted.fetchDataSourcesMock.mockResolvedValue([{
      id: 92,
      name: 'legacy-mongo',
      dbType: 'MongoDB Native',
      host: 'mongo.internal',
      port: 27017,
      databaseName: 'admin',
      username: 'legacy',
      properties: '{"authenticationDatabase":"legacy-auth"}'
    }])

    const wrapper = mountView()
    wrappers.push(wrapper)
    await flushPromises()

    const vm = wrapper.vm as any
    expect(vm.form.dbType).toBe('MongoDB')
    expect(vm.form.authDatabase).toBe('legacy-auth')
    const saveButton = wrapper.findAll('button').find(button => button.text() === '保存')
    await saveButton!.trigger('click')
    await flushPromises()

    const payload = hoisted.updateMock.mock.calls.at(-1)?.[1]
    expect(payload).toEqual(expect.objectContaining({ dbType: 'MONGODB_NATIVE' }))
    expect(payload).not.toHaveProperty('url')
    expect(payload).not.toHaveProperty('driverClass')
    expect(payload).not.toHaveProperty('driverKey')
  })

  it('uses Databricks HTTP Path in the preview and saved JDBC URL', async () => {
    const wrapper = await openCreateDialog()

    await wrapper.find('[data-db-type-name="DATABRICKS"]').trigger('click')
    expect((wrapper.vm as any).form).toMatchObject({
      dbType: 'Databricks',
      host: 'dbc.example.cloud.databricks.com',
      port: 443,
      databaseName: ''
    })
    expect((wrapper.vm as any).form.databricksHttpPath).toBe('/sql/1.0/warehouses/<warehouse_id>')
    expect(wrapper.find('[data-testid="databricks-http-path"]').exists()).toBe(true)
    expect(wrapper.find('.jdbc-input').attributes('value'))
      .toBe('jdbc:databricks://dbc.example.cloud.databricks.com:443;httpPath=/sql/1.0/warehouses/<warehouse_id>')

    const saveButton = wrapper.findAll('button').find(button => button.text() === '保存')
    await saveButton!.trigger('click')
    await flushPromises()
    expect(hoisted.createMock).toHaveBeenCalledWith(expect.objectContaining({
      dbType: 'Databricks',
      databaseName: '',
      url: 'jdbc:databricks://dbc.example.cloud.databricks.com:443;httpPath=/sql/1.0/warehouses/<warehouse_id>',
      properties: expect.stringContaining('"databricksHttpPath":"/sql/1.0/warehouses/<warehouse_id>"')
    }))
  })

  it('round-trips Athena parameters and includes the optional database in the JDBC URL', async () => {
    const wrapper = await openCreateDialog()

    await wrapper.find('[data-db-type-name="ATHENA"]').trigger('click')
    expect((wrapper.vm as any).form).toMatchObject({
      dbType: 'Amazon Athena',
      athenaRegion: 'us-east-1',
      athenaWorkGroup: 'primary',
      athenaCatalog: 'AwsDataCatalog'
    })
    await wrapper.find('[data-testid="athena-region"]').setValue('eu-west-1')
    await wrapper.find('[data-testid="athena-workgroup"]').setValue('analytics')
    await wrapper.find('[data-testid="athena-catalog"]').setValue('CustomCatalog')
    await wrapper.find('[data-testid="athena-database"]').setValue('warehouse')
    await wrapper.find('[data-testid="athena-output-location"]').setValue('s3://bucket/results/')
    await flushPromises()

    expect(wrapper.find('.jdbc-input').attributes('value')).toContain('Region=eu-west-1;WorkGroup=analytics;Catalog=CustomCatalog;Database=warehouse;S3OutputLocation=s3://bucket/results/')
    const saveButton = wrapper.findAll('button').find(button => button.text() === '保存')
    await saveButton!.trigger('click')
    await flushPromises()
    expect(hoisted.createMock).toHaveBeenCalledWith(expect.objectContaining({
      dbType: 'Amazon Athena',
      databaseName: 'warehouse',
      properties: expect.stringContaining('"athenaOutputLocation":"s3://bucket/results/"')
    }))
  })

  it('rejects a non-S3 Athena output location during form validation', async () => {
    const wrapper = await openCreateDialog()
    await wrapper.find('[data-db-type-name="ATHENA"]').trigger('click')
    const form = (wrapper.vm as any).form
    form.athenaOutputLocation = 'https://bucket/results/'
    const validator = (wrapper.vm as any).formRules.athenaOutputLocation[0].validator
    await new Promise<void>((resolve, reject) => {
      validator({}, form.athenaOutputLocation, (error?: Error) => {
        try {
          expect(error?.message).toBe('Output Location 必须是有效的 s3:// 路径')
          resolve()
        } catch (assertionError) {
          reject(assertionError)
        }
      })
    })
  })
  it('shows credentials only for the selected authentication shape', async () => {
    const wrapper = await openCreateDialog()
    const vm = wrapper.vm as any

    await wrapper.find('[data-db-type-name="ATHENA"]').trigger('click')
    expect(wrapper.find('[data-testid="ssh-enabled-switch"]').exists()).toBe(false)

    await wrapper.find('[data-db-type-name="SQLITE"]').trigger('click')
    expect(wrapper.find('[data-testid="ssl-switch"]').attributes('disabled')).toBeDefined()
    expect(wrapper.find('[data-testid="generic-username-field"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="generic-password-field"]').exists()).toBe(false)

    await wrapper.find('[data-db-type-name="ATHENA"]').trigger('click')
    expect(wrapper.find('[data-testid="generic-username-field"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="generic-password-field"]').exists()).toBe(false)

    await wrapper.find('[data-db-type-name="REDIS"]').trigger('click')
    expect(wrapper.find('[data-testid="ssl-switch"]').attributes('disabled')).toBeDefined()
    expect(wrapper.find('[data-testid="ssh-enabled-switch"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="generic-username-field"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="generic-password-field"]').exists()).toBe(true)

    await wrapper.find('[data-db-type-name="KAFKA"]').trigger('click')
    expect(wrapper.find('[data-testid="ssl-switch"]').attributes('disabled')).toBeDefined()
    expect(wrapper.find('[data-testid="ssh-enabled-switch"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="generic-password-field"]').exists()).toBe(false)
    vm.form.kafkaSecurityProtocol = 'SASL_SSL'
    await flushPromises()
    expect(wrapper.find('[data-testid="generic-username-field"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="generic-password-field"]').exists()).toBe(true)
    vm.form.username = 'kafka-user'
    vm.form.password = 'kafka-secret'
    vm.onKafkaSecurityProtocolChange('PLAINTEXT')
    expect(vm.form.username).toBe('')
    expect(vm.form.password).toBe('')

    await wrapper.find('[data-db-type-name="PULSAR"]').trigger('click')
    expect(wrapper.find('[data-testid="ssh-enabled-switch"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="generic-username-field"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="generic-password-field"]').exists()).toBe(false)
    vm.form.nativeAuthMode = 'BASIC'
    await flushPromises()
    expect(wrapper.find('[data-testid="generic-username-field"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="generic-password-field"]').exists()).toBe(true)
    vm.form.username = 'pulsar-user'
    vm.form.password = 'pulsar-secret'
    vm.onPulsarAuthModeChange('BEARER')
    expect(vm.form.username).toBe('')
    expect(vm.form.password).toBe('pulsar-secret')
    vm.form.nativeAuthMode = 'BEARER'
    await flushPromises()
    expect(wrapper.find('[data-testid="generic-username-field"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="generic-password-field"]').exists()).toBe(true)
    vm.onPulsarAuthModeChange('NONE')
    expect(vm.form.password).toBe('')

    await wrapper.find('[data-db-type-name="MONGODB_NATIVE"]').trigger('click')
    expect(wrapper.find('[data-testid="ssl-switch"]').attributes('disabled')).toBeDefined()
    expect(wrapper.find('[data-testid="generic-username-field"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="generic-password-field"]').exists()).toBe(true)

    await wrapper.find('[data-db-type-name="H2"]').trigger('click')
    expect((wrapper.vm as any).supportsSsl).toBe(true)
  })

  it('keeps H2 credentials only in server mode and uses neutral unknown presets', async () => {
    const wrapper = await openCreateDialog()
    const vm = wrapper.vm as any

    await wrapper.find('[data-db-type-name="H2"]').trigger('click')
    vm.onH2ModeChange('file')
    vm.form.h2Mode = 'file'
    await flushPromises()
    expect(vm.form.username).toBe('')
    expect(vm.form.password).toBe('')
    expect(wrapper.find('[data-testid="generic-username-field"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="generic-password-field"]').exists()).toBe(false)

    await wrapper.find('[data-db-type-name="FUTURE_VECTOR"]').trigger('click')
    expect(vm.form.port).toBe(0)
    expect(vm.form.username).toBe('')
    expect(vm.form.databaseName).toBe('')
  })

  it('covers H2 server, file, and memory modes with correct URLs and save payloads', async () => {
    const wrapper = await openCreateDialog()
    const vm = wrapper.vm as any

    await wrapper.find('[data-db-type-name="H2"]').trigger('click')
    vm.form.name = 'h2-server'
    vm.form.host = 'localhost'
    vm.form.port = 9092
    vm.form.databaseName = '~/test'
    vm.form.username = 'sa'
    vm.form.password = 'secret'
    await flushPromises()
    expect(wrapper.find('.jdbc-input').attributes('value')).toBe('jdbc:h2:tcp://localhost:9092/~/test')
    expect(vm.form.h2Mode).toBe('server')

    vm.onH2ModeChange('file')
    vm.form.h2Mode = 'file'
    vm.form.filePath = 'C:/tmp/magicdb-h2'
    await flushPromises()
    expect(vm.form.username).toBe('')
    expect(vm.form.password).toBe('')
    expect(wrapper.find('.jdbc-input').attributes('value')).toBe('jdbc:h2:file:C:/tmp/magicdb-h2')
    await wrapper.findAll('button').find(button => button.text() === '保存')!.trigger('click')
    await flushPromises()
    expect(hoisted.createMock.mock.calls.at(-1)?.[0]).toEqual(expect.objectContaining({
      dbType: 'H2', databaseName: 'C:/tmp/magicdb-h2', url: 'jdbc:h2:file:C:/tmp/magicdb-h2',
      properties: expect.stringContaining('"h2Mode":"file"')
    }))

    const memoryWrapper = await openCreateDialog()
    const memoryVm = memoryWrapper.vm as any
    await memoryWrapper.find('[data-db-type-name="H2"]').trigger('click')
    memoryVm.form.name = 'h2-memory'
    memoryVm.onH2ModeChange('memory')
    memoryVm.form.h2Mode = 'memory'
    memoryVm.form.databaseName = 'test_memory'
    await flushPromises()
    expect(memoryWrapper.find('.jdbc-input').attributes('value')).toBe('jdbc:h2:mem:test_memory')
    expect(memoryWrapper.find('[data-testid="generic-username-field"]').exists()).toBe(false)
    expect(memoryWrapper.find('[data-testid="generic-password-field"]').exists()).toBe(false)
    await memoryWrapper.findAll('button').find(button => button.text() === '保存')!.trigger('click')
    await flushPromises()
    expect(hoisted.createMock.mock.calls.at(-1)?.[0]).toEqual(expect.objectContaining({
      dbType: 'H2', databaseName: 'test_memory', url: 'jdbc:h2:mem:test_memory',
      properties: expect.stringContaining('"h2Mode":"memory"')
    }))
  })

  it('applies graph presets, previews vendor URLs, and saves displayName-compatible payloads', async () => {
    const wrapper = await openCreateDialog()

    await wrapper.find('[data-db-type-name="ORIENTDB"]').trigger('click')
    expect(wrapper.find('.dlg-hd-sub').text()).toContain('OrientDB')
    expect(wrapper.find('.jdbc-input').attributes('value')).toBe('jdbc:orient:remote:localhost:2424/demodb')

    await wrapper.find('[data-db-type-name="NEO4J"]').trigger('click')
    expect(wrapper.find('.dlg-hd-sub').text()).toContain('Neo4j')
    expect(wrapper.find('.jdbc-input').attributes('value')).toBe('jdbc:neo4j://localhost:7687/neo4j')

    const saveButton = wrapper.findAll('button').find(button => button.text() === '保存')
    expect(saveButton).toBeDefined()
    await saveButton!.trigger('click')
    await flushPromises()
    expect(hoisted.createMock).toHaveBeenCalledWith(expect.objectContaining({
      dbType: 'Neo4j',
      port: 7687,
      databaseName: 'neo4j',
      username: 'neo4j'
    }))
  })


  it('applies vector presets, authentication fields, and native test routing', async () => {
    const wrapper = await openCreateDialog()

    await wrapper.find('[data-db-type-name="MILVUS"]').trigger('click')
    expect(wrapper.find('.jdbc-input').attributes('value')).toBe('milvus://localhost:19530')
    expect((wrapper.vm as any).form).toMatchObject({ dbType: 'Milvus', port: 19530, username: '' })
    expect(wrapper.find('[data-testid="generic-username-field"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="vector-ssl-switch"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="ssl-switch"]').exists()).toBe(true)

    const testButton = wrapper.findAll('button').find(button => button.text() === '测试连接')
    await testButton!.trigger('click')
    await flushPromises()
    expect(hoisted.vectorTestConnectionMock).toHaveBeenCalledWith(expect.objectContaining({
      dbType: 'Milvus',
      port: 19530
    }))

    await wrapper.find('[data-db-type-name="CHROMA"]').trigger('click')
    expect((wrapper.vm as any).form).toMatchObject({ dbType: 'ChromaDB', port: 8000, username: '' })
    expect(wrapper.find('[data-testid="generic-username-field"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="ssh-enabled-switch"]').exists()).toBe(false)
    expect((wrapper.vm as any).credentialLabel).toBe('API Token')
  })

  it('routes native messaging and coordination types through their endpoints', async () => {
    const wrapper = await openCreateDialog()
    for (const [selector, mock] of [
      ['RABBITMQ', hoisted.rabbitMqTestConnectionMock],
      ['ROCKETMQ', hoisted.rocketMqTestConnectionMock],
      ['PULSAR', hoisted.pulsarTestConnectionMock],
      ['ZOOKEEPER', hoisted.zooKeeperTestConnectionMock]
    ] as const) {
      await wrapper.find(`[data-db-type-name="${selector}"]`).trigger('click')
      const testButton = wrapper.findAll('button').find(button => button.text() === '测试连接')
      await testButton!.trigger('click')
      await flushPromises()
      expect(mock).toHaveBeenCalledWith(expect.objectContaining({ dbType: (wrapper.vm as any).form.dbType }))
    }
  })

  it('keeps an editable historical displayName visible when it is absent from /db-types', async () => {
    routeMock.query = { connectionId: '91' }
    hoisted.fetchDataSourcesMock.mockResolvedValue([{
      id: 91,
      name: 'legacy-graph',
      dbType: 'Legacy Graph',
      host: 'legacy.internal',
      port: 8182,
      databaseName: 'graph',
      username: 'legacy'
    }])

    const wrapper = mountView()
    wrappers.push(wrapper)
    await flushPromises()

    const historical = wrapper.find('.db-type-group[data-category="other"] [data-db-type-name="Legacy Graph"]')
    expect(historical.exists()).toBe(true)
    expect(historical.classes()).toContain('active')
    expect(wrapper.find('.dlg-hd-sub').text()).toContain('Legacy Graph')
  })
})
