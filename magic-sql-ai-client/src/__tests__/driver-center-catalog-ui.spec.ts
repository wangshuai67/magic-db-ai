import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick } from 'vue'
import DriverCenter from '../views/DriverCenter.vue'

const mocks = vi.hoisted(() => ({
  getDriverList: vi.fn(),
  listTrackedDriverDownloadTasks: vi.fn(() => []),
}))

vi.mock('vue-router', () => ({
  useRoute: () => ({ query: {} }),
}))

vi.mock('../api/driver', async importOriginal => ({
  ...(await importOriginal<typeof import('../api/driver')>()),
  getDriverList: mocks.getDriverList,
  listTrackedDriverDownloadTasks: mocks.listTrackedDriverDownloadTasks,
}))

const SlotStub = defineComponent({
  name: 'SlotStub',
  setup(_props, { slots }) {
    return () => h('div', slots.default?.())
  },
})

const EmptyStub = defineComponent({
  name: 'EmptyStub',
  setup() {
    return () => h('div')
  },
})

const ButtonStub = defineComponent({
  name: 'ElButton',
  inheritAttrs: false,
  props: { disabled: Boolean, loading: Boolean, type: String },
  emits: ['click'],
  setup(props, { attrs, emit, slots }) {
    return () => h('button', {
      ...attrs,
      type: 'button',
      disabled: props.disabled || props.loading,
      'data-type': props.type,
      onClick: (event: MouseEvent) => emit('click', event),
    }, slots.default?.())
  },
})

const DbIconStub = defineComponent({
  name: 'DbIcon',
  props: { dbType: String, iconKey: String, size: Number },
  setup(props) {
    return () => h('i', {
      class: 'db-icon-stub',
      'data-db-type': props.dbType,
      'data-icon-key': props.iconKey,
    })
  },
})

const stubs = {
  DIcon: true,
  DbIcon: DbIconStub,
  ElButton: ButtonStub,
  ElCol: SlotStub,
  ElDialog: SlotStub,
  ElForm: SlotStub,
  ElFormItem: SlotStub,
  ElIcon: SlotStub,
  ElRow: SlotStub,
  ElTabPane: SlotStub,
  ElTabs: SlotStub,
  ElTag: defineComponent({
    name: 'ElTag',
    setup(_props, { slots }) {
      return () => h('span', { class: 'el-tag-stub' }, slots.default?.())
    },
  }),
  ElCheckbox: true,
  ElDivider: true,
  ElInput: true,
  ElOption: true,
  ElProgress: true,
  ElSelect: true,
  ElTable: SlotStub,
  ElTableColumn: EmptyStub,
}

function driver(overrides: Record<string, unknown>) {
  return {
    id: 'mysql',
    name: 'MySQL',
    description: '关系事务处理',
    category: 'sql',
    driverClass: 'com.mysql.cj.jdbc.Driver',
    sampleUrl: 'jdbc:mysql://localhost:3306/test',
    defaultPort: 3306,
    defaultDatabase: '',
    defaultUser: 'root',
    webUrl: '',
    icon: 'icon-database',
    embedded: false,
    promoted: false,
    custom: false,
    distribution: 'BUNDLED',
    runtimeKind: 'JDBC',
    registryManaged: true,
    availability: 'BUILT_IN',
    libraries: [],
    connectionProperties: {},
    driverParameters: {},
    ...overrides,
  }
}

const drivers = [
  driver({}),
  driver({
    id: 'clickhouse',
    name: 'ClickHouse',
    category: 'analytic',
    driverClass: 'com.clickhouse.jdbc.ClickHouseDriver',
    description: '实时分析数仓',
  }),
  driver({
    id: 'mongodb-native',
    name: 'MongoDB',
    category: 'nosql',
    driverClass: '',
    description: '文档存储',
    runtimeKind: 'NATIVE',
  }),
  driver({
    id: 'kafka',
    name: 'Apache Kafka',
    category: 'nosql',
    driverClass: 'org.apache.kafka.clients.admin.AdminClient',
    description: '事件流平台',
  }),
  driver({
    id: 'neo4j',
    name: 'Neo4j',
    category: 'graph',
    driverClass: 'org.neo4j.jdbc.Neo4jDriver',
    description: '属性图数据库',
  }),
  driver({
    id: 'milvus',
    name: 'Milvus',
    category: 'vector',
    driverClass: '',
    description: '向量数据库 Native 客户端',
    runtimeKind: 'NATIVE',
  }),
  driver({
    id: 'dm',
    name: 'DM 达梦',
    category: 'sql',
    driverClass: 'dm.jdbc.driver.DmDriver',
    description: '国产关系数据库',
  }),
]

function mountView() {
  return mount(DriverCenter, {
    global: {
      stubs,
      directives: { loading: () => undefined },
    },
  })
}

function cardNames(wrapper: ReturnType<typeof mountView>): string[] {
  return wrapper.findAll('.driver-card').map(card => card.find('.card-name').text())
}

describe('DriverCenter shared catalog UI', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.getDriverList.mockResolvedValue(drivers.map(item => ({
      ...item,
      libraries: [],
      connectionProperties: {},
      driverParameters: {},
    })))
    mocks.listTrackedDriverDownloadTasks.mockReturnValue([])
  })

  it('uses shared catalog groups, hides empty groups, and passes stable iconKey', async () => {
    const wrapper = mountView()
    await flushPromises()

    const labels = wrapper.findAll('.cat-tab').map(tab => tab.text().replace(/\d+$/, '').trim())
    expect(labels).toEqual(['全部', '常用', '关系型', '分析型', '文档与搜索', '消息队列', '图数据库', '向量数据库'])
    expect(labels).not.toContain('嵌入式')
    expect(labels).not.toContain('时序')
    expect(labels).not.toContain('其他')

    const kafkaIcon = wrapper.find('.db-icon-stub[data-db-type="kafka"]')
    expect(kafkaIcon.attributes('data-icon-key')).toBe('kafka')
  })

  it('searches ID, driver class, description and shared category label', async () => {
    const wrapper = mountView()
    await flushPromises()
    const vm = wrapper.vm as any

    for (const [query, expected] of [
      ['kafka', ['Apache Kafka']],
      ['DmDriver', ['DM 达梦']],
      ['事件流平台', ['Apache Kafka']],
      ['文档与搜索', ['MongoDB']],
    ] as const) {
      vm.searchText = query
      await nextTick()
      expect(cardNames(wrapper)).toEqual(expected)
    }
  })

  it('keeps detail selection synchronized and presents domestic as a neutral status-level facet', async () => {
    const wrapper = mountView()
    await flushPromises()

    const mqTab = wrapper.findAll('.cat-tab').find(tab => tab.text().startsWith('消息队列'))
    expect(mqTab).toBeDefined()
    await mqTab?.trigger('click')
    await nextTick()
    expect(cardNames(wrapper)).toEqual(['Apache Kafka'])
    expect(wrapper.find('.detail-title-area h3').text()).toBe('Apache Kafka')

    const domesticButton = wrapper.find('.domestic-filter')
    await domesticButton.trigger('click')
    await nextTick()
    expect(domesticButton.attributes('aria-pressed')).toBe('true')
    expect(cardNames(wrapper)).toEqual(['DM 达梦'])
    expect(wrapper.find('.detail-title-area h3').text()).toBe('DM 达梦')
    expect(wrapper.find('.driver-card .card-title [data-facet="domestic"]').text()).toBe('国产')
    expect(wrapper.find('.driver-card .card-meta [data-facet="domestic"]').exists()).toBe(false)
    expect(wrapper.find('.detail-tags [data-facet="domestic"]').text()).toBe('国产')
    const categoryRow = wrapper.findAll('.info-row').find(row => row.find('.info-label').text() === '分类')
    expect(categoryRow?.find('[data-facet="domestic"]').exists()).toBe(false)
    expect(wrapper.findAll('.cat-tab').map(tab => tab.text())).toHaveLength(2)
  })

  it('shows one built-in detail status and removes the restore affordance', async () => {
    const wrapper = mountView()
    await flushPromises()

    const builtInTags = wrapper.find('.detail-tags').findAll('.el-tag-stub')
      .filter(tag => tag.text() === '内置')
    expect(builtInTags).toHaveLength(1)
    expect(wrapper.find('.list-toolbar').text()).not.toContain('恢复')

    const source = readFileSync(resolve(__dirname, '../views/DriverCenter.vue'), 'utf8')
    expect(source).not.toContain('恢复已删除驱动')
    expect(source).not.toContain('onShowRestore')
    expect(source).not.toContain('restoreDialogVisible')
  })

  it('keeps a compact three-column library table with one-line primary metadata', () => {
    const source = readFileSync(resolve(__dirname, '../views/DriverCenter.vue'), 'utf8')
    const libraryStart = source.indexOf('<!-- 驱动库 -->')
    const libraryEnd = source.indexOf('<!-- 连接属性 -->', libraryStart)
    const libraryTemplate = source.slice(libraryStart, libraryEnd)

    expect(libraryTemplate.match(/<el-table-column/g)).toHaveLength(3)
    expect(libraryTemplate).toContain('label="驱动库信息" min-width="230"')
    expect(libraryTemplate).toContain("'状态 / 进度')\" min-width=\"130\"")
    expect(libraryTemplate).toContain("'操作')\" min-width=\"110\"")
    expect(libraryTemplate).toContain('class="library-name" :title="row.name"')
    expect(libraryTemplate).toContain('class="library-version"')
    expect(libraryTemplate).toContain('class="library-size"')
    expect(libraryTemplate).toContain('<summary>诊断信息</summary>')
    expect(libraryTemplate).toContain(':percentage="getLibraryDownloadTask(selectedDriver.id, $index)?.progress ?? 0"')
    expect(libraryTemplate).toContain(':indeterminate="getLibraryDownloadTask(selectedDriver.id, $index)?.progress == null"')
    expect(source).toMatch(/\.library-info \{[\s\S]*?white-space: nowrap;/)
    expect(source).toMatch(/\.library-name \{[\s\S]*?text-overflow: ellipsis;[\s\S]*?white-space: nowrap;/)
    expect(source).toMatch(/\.library-meta \{[\s\S]*?white-space: nowrap;/)
    expect(source).toContain('driverLibraryTaskKey(task.driverKey, task.libraryIndex, task.libraryId)')
    expect(source).toContain("task.status === 'COMPLETED' || task.status === 'COMPLETED_WITH_ERRORS'")
    expect(source).toContain('@media (max-width: 1180px)')
  })
})
