import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, reactive } from 'vue'
import ConnectionsView from '../views/ConnectionsView.vue'

const hoisted = vi.hoisted(() => ({
  createMock: vi.fn(),
  fetchDataSourcesMock: vi.fn(),
  getConnectionStateMock: vi.fn(() => ({ status: 'unknown' })),
  getDbTypesMock: vi.fn(),
  markUsedMock: vi.fn()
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
    update: vi.fn(),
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
  setup(props, { attrs }) {
    return () => h('input', { ...attrs, value: props.value ?? props.modelValue ?? '' })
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
