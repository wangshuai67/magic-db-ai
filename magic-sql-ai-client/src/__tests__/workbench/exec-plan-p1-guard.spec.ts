import { flushPromises, shallowMount } from '@vue/test-utils'
import { ElMessage } from 'element-plus'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { defineComponent, h } from 'vue'
import ExecPlan from '../../components/tools/ExecPlan.vue'
import { useDatabaseCapabilitiesStore } from '../../stores/databaseCapabilities'
import { DATABASE_CAPABILITY_FEATURE_KEYS } from '../../types/databaseCapability'

const mocks = vi.hoisted(() => ({
  getDataSourceList: vi.fn(),
  getDatabases: vi.fn(),
  explainSqlPlan: vi.fn(),
}))

vi.mock('../../api/datasource', () => ({
  getDataSourceList: mocks.getDataSourceList,
}))

vi.mock('../../api/metadata', () => ({
  getDatabases: mocks.getDatabases,
}))

vi.mock('../../api/sql', () => ({
  explainSqlPlan: mocks.explainSqlPlan,
}))

vi.mock('../../api/ai', () => ({
  explainSql: vi.fn(),
  optimizeSql: vi.fn(),
  explainPlanAi: vi.fn(),
  generateIndex: vi.fn(),
}))

const SelectStub = defineComponent({
  name: 'ElSelect',
  props: ['modelValue'],
  emits: ['update:modelValue'],
  setup(_props, { slots }) {
    return () => h('div', { class: 'select-stub' }, slots.default?.())
  },
})

const InputStub = defineComponent({
  name: 'ElInput',
  props: ['modelValue'],
  emits: ['update:modelValue'],
  setup() {
    return () => h('textarea', { class: 'input-stub' })
  },
})

const ButtonStub = defineComponent({
  name: 'ElButton',
  props: { disabled: Boolean, loading: Boolean },
  emits: ['click'],
  setup(props, { emit, slots }) {
    return () => h('button', {
      class: 'button-stub',
      disabled: props.disabled,
      onClick: () => emit('click'),
    }, slots.default?.())
  },
})

function mountExecPlan(pinia = createPinia()) {
  setActivePinia(pinia)
  return shallowMount(ExecPlan, {
    global: {
      plugins: [pinia],
      stubs: {
        ElSelect: SelectStub,
        ElOption: true,
        ElInput: InputStub,
        ElButton: ButtonStub,
        ElIcon: true,
        DIcon: true,
      },
    },
  })
}

describe('执行计划 P1 方言保护', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setActivePinia(createPinia())
    mocks.getDataSourceList.mockResolvedValue([
      { id: 1, name: 'manticore', dbType: 'Manticore Search' },
      { id: 2, name: 'mysql', dbType: 'MYSQL' },
      { id: 3, name: 'selectdb', dbType: 'SelectDB' },
      { id: 4, name: 'kwdb', dbType: 'KWDB' },
      { id: 5, name: 'cloudberry', dbType: 'Cloudberry' },
      { id: 6, name: 'goldendb', dbType: 'GoldenDB' },
      { id: 7, name: 'tdsql', dbType: 'TDSQL' },
      { id: 8, name: 'polardb', dbType: 'PolarDB' },
      { id: 9, name: 'greatsql', dbType: 'GreatSQL' },
      { id: 10, name: 'spark', dbType: 'Apache Spark' },
      { id: 11, name: 'percona', dbType: 'Percona Server for MySQL' },
      { id: 12, name: 'scylla', dbType: 'ScyllaDB' },
    ])
    mocks.getDatabases.mockResolvedValue(['demo'])
    mocks.explainSqlPlan.mockResolvedValue({ rawText: 'ok', nodes: [] })
  })

  it.each([
    [12, 'ScyllaDB'],
  ])('%s / %s 不加载数据库列表，按钮禁用且程序化点击也不请求 EXPLAIN', async (dataSourceId) => {
    const warning = vi.spyOn(ElMessage, 'warning')
    const wrapper = mountExecPlan()
    await flushPromises()

    const selects = wrapper.findAllComponents(SelectStub)
    selects[0].vm.$emit('update:modelValue', dataSourceId)
    await flushPromises()

    expect(mocks.getDatabases).not.toHaveBeenCalled()
    expect(warning).toHaveBeenCalledWith('当前数据库类型尚未验证执行计划，仅开放已验证的工作台动作')

    wrapper.findComponent(InputStub).vm.$emit('update:modelValue', 'SELECT * FROM products')
    await flushPromises()
    const button = wrapper.findComponent(ButtonStub)
    expect(button.props('disabled')).toBe(true)
    button.vm.$emit('click')
    await flushPromises()
    expect(mocks.explainSqlPlan).not.toHaveBeenCalled()
  })

  it.each([
    [2, 'MySQL'],
    [5, 'Cloudberry'],
    [6, 'GoldenDB'],
    [7, 'TDSQL'],
    [8, 'PolarDB'],
    [9, 'GreatSQL'],
    [10, 'Apache Spark'],
    [11, 'Percona Server for MySQL'],
  ])('%s / %s 保持数据库加载与静态 EXPLAIN 调用', async (dataSourceId) => {
    const wrapper = mountExecPlan()
    await flushPromises()

    const selects = wrapper.findAllComponents(SelectStub)
    selects[0].vm.$emit('update:modelValue', dataSourceId)
    await flushPromises()
    expect(mocks.getDatabases).toHaveBeenCalledWith(dataSourceId)

    wrapper.findComponent(InputStub).vm.$emit('update:modelValue', 'SELECT * FROM orders')
    await flushPromises()
    const button = wrapper.findComponent(ButtonStub)
    expect(button.props('disabled')).toBe(false)
    button.vm.$emit('click')
    await flushPromises()

    expect(mocks.explainSqlPlan).toHaveBeenCalledWith({
      dataSourceId,
      databaseName: undefined,
      sql: 'SELECT * FROM orders',
    })
  })

  it('服务端能力快照覆盖静态 EXPLAIN 回退', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useDatabaseCapabilitiesStore()
    store.capabilityIndex = new Map([['SPARK', {
      databaseType: 'SPARK',
      displayName: 'Apache Spark',
      knownType: true,
      schemaStrategy: 'CATALOG_THEN_SCHEMA',
      dialectFamily: 'ANSI',
      identifierQuote: 'BACKTICK',
      unquotedIdentifierCase: 'PRESERVE',
      features: Object.fromEntries(DATABASE_CAPABILITY_FEATURE_KEYS.map(key => [key, {
        supported: key !== 'explain',
        reason: key === 'explain' ? 'disabled by server' : null,
      }])) as any,
    }]])
    const wrapper = mountExecPlan(pinia)
    await flushPromises()

    wrapper.findAllComponents(SelectStub)[0].vm.$emit('update:modelValue', 10)
    await flushPromises()

    expect(mocks.getDatabases).not.toHaveBeenCalled()
    expect(wrapper.findComponent(ButtonStub).props('disabled')).toBe(true)
    wrapper.findComponent(InputStub).vm.$emit('update:modelValue', 'SELECT 1')
    wrapper.findComponent(ButtonStub).vm.$emit('click')
    await flushPromises()
    expect(mocks.explainSqlPlan).not.toHaveBeenCalled()
  })
})
