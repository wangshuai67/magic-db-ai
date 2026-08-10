import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { defineComponent, h, nextTick } from 'vue'
import MigrationValidation from './MigrationValidation.vue'
import type { MigrationValidationRequest, MigrationValidationResult } from '@/api/migration'

const mocks = vi.hoisted(() => ({
  fetchDataSources: vi.fn(),
  getDatabases: vi.fn(),
  getTables: vi.fn(),
  validateMigration: vi.fn(),
  message: {
    success: vi.fn(),
    error: vi.fn(),
    warning: vi.fn()
  },
  dataSources: [
    { id: 1, name: 'MySQL源', dbType: 'MYSQL' },
    { id: 2, name: 'DM目标', dbType: 'DM' }
  ]
}))

vi.mock('@/stores/datasource', () => ({
  useDataSourceStore: () => ({
    dataSources: mocks.dataSources,
    fetchDataSources: mocks.fetchDataSources
  })
}))
vi.mock('@/api/metadata', () => ({
  getDatabases: mocks.getDatabases,
  getTables: mocks.getTables
}))
vi.mock('@/api/migration', () => ({ validateMigration: mocks.validateMigration }))
vi.mock('element-plus', () => ({ ElMessage: mocks.message }))

const PassThroughStub = defineComponent({
  setup(_, { slots }) {
    return () => h('div', slots.default?.())
  }
})
const ButtonStub = defineComponent({
  props: { loading: Boolean, disabled: Boolean },
  emits: ['click'],
  setup(props, { emit, slots }) {
    return () => h('button', {
      disabled: props.disabled,
      'data-loading': String(props.loading),
      onClick: () => emit('click')
    }, slots.default?.())
  }
})
const OptionStub = defineComponent({
  props: { label: [String, Number], value: [String, Number] },
  setup(props) {
    return () => h('span', { class: 'option-stub', 'data-value': String(props.value ?? '') }, String(props.label ?? ''))
  }
})
const TableStub = defineComponent({
  props: { data: { type: Array, default: () => [] } },
  setup(props, { slots }) {
    return () => h('div', { class: 'table-stub' }, [JSON.stringify(props.data), slots.default?.()])
  }
})

const elementStubs = {
  ElForm: PassThroughStub,
  ElFormItem: PassThroughStub,
  ElSelect: PassThroughStub,
  ElOption: OptionStub,
  ElButton: ButtonStub,
  ElCheckboxGroup: PassThroughStub,
  ElCheckbox: PassThroughStub,
  ElSlider: PassThroughStub,
  ElTable: TableStub,
  ElTableColumn: true,
  ElTag: PassThroughStub
}

function mountValidation() {
  return mount(MigrationValidation, { global: { stubs: elementStubs } }) as any
}

function optionLabels(wrapper: ReturnType<typeof mountValidation>) {
  return wrapper.findAll('.option-stub').map((option: any) => option.text())
}

function validForm(overrides: Partial<MigrationValidationRequest> = {}): MigrationValidationRequest {
  return {
    sourceConnectionId: 1,
    sourceDatabase: 'source_db',
    targetConnectionId: 2,
    targetDatabase: 'target_db',
    tables: ['users', 'orders'],
    samplingRate: 1,
    ...overrides
  }
}

function consistentResult(overrides: Partial<MigrationValidationResult> = {}): MigrationValidationResult {
  return {
    totalTables: 2,
    consistentTables: 2,
    inconsistentTables: 0,
    tableResults: [
      { tableName: 'users', consistent: true, sourceRowCount: 10, targetRowCount: 10, rowCountDiff: 0 },
      { tableName: 'orders', consistent: true, sourceRowCount: 5, targetRowCount: 5, rowCountDiff: 0 }
    ],
    ...overrides
  }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

describe('MigrationValidation.vue', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.getDatabases.mockResolvedValue([])
    mocks.getTables.mockResolvedValue([])
  })

  it('挂载时只通过 mock store 获取数据源并呈现禁用门禁', () => {
    const wrapper = mountValidation()

    expect(mocks.fetchDataSources).toHaveBeenCalledTimes(1)
    expect(wrapper.find('h3').text()).toBe('迁移一致性校验')
    expect(wrapper.find('.validation-subtitle').text()).toContain('数据一致性')
    expect(optionLabels(wrapper)).toEqual(expect.arrayContaining(['MySQL源', 'DM目标']))
    expect(wrapper.vm.canValidate).toBeFalsy()
    const validateButton = wrapper.findAll('button').find((button: any) => button.text() === '开始校验')
    expect(validateButton?.attributes('disabled')).toBeDefined()
  })

  it('按裸 string[] 契约渲染源库和目标库选项', async () => {
    mocks.getDatabases
      .mockResolvedValueOnce(['source_db', 'archive_db'])
      .mockResolvedValueOnce(['target_db', 'backup_db'])
    const wrapper = mountValidation()

    wrapper.vm.form.sourceConnectionId = 1
    await wrapper.vm.onSourceConnectionChange()
    wrapper.vm.form.targetConnectionId = 2
    await wrapper.vm.onTargetConnectionChange()
    await nextTick()

    expect(mocks.getDatabases).toHaveBeenNthCalledWith(1, 1)
    expect(mocks.getDatabases).toHaveBeenNthCalledWith(2, 2)
    expect(wrapper.vm.sourceDatabases).toEqual(['source_db', 'archive_db'])
    expect(wrapper.vm.targetDatabases).toEqual(['target_db', 'backup_db'])
    expect(optionLabels(wrapper)).toEqual(expect.arrayContaining([
      'source_db', 'archive_db', 'target_db', 'backup_db'
    ]))
  })

  it('按裸 string[] 契约加载表并支持全选、取消全选', async () => {
    mocks.getTables.mockResolvedValue(['users', 'orders', 'products'])
    const wrapper = mountValidation()
    wrapper.vm.form = validForm({ tables: [] })

    await wrapper.vm.loadSourceTables()
    await nextTick()

    expect(mocks.getTables).toHaveBeenCalledWith(1, 'source_db', '')
    expect(wrapper.vm.availableTables).toEqual(['users', 'orders', 'products'])
    expect(wrapper.text()).toContain('products')
    expect(mocks.message.success).toHaveBeenCalledWith('加载到 3 个表')

    wrapper.vm.selectAllTables()
    await nextTick()
    expect(wrapper.vm.form.tables).toEqual(['users', 'orders', 'products'])
    expect(wrapper.find('.table-count').text()).toContain('已选 3 / 3 个表')

    wrapper.vm.unselectAllTables()
    await nextTick()
    expect(wrapper.vm.form.tables).toEqual([])
    expect(wrapper.find('.table-count').text()).toContain('已选 0 / 3 个表')
  })

  it('缺少源库时阻止加载，重复加载点击不并发且最终复位 loading', async () => {
    const wrapper = mountValidation()
    await wrapper.vm.loadSourceTables()
    expect(mocks.getTables).not.toHaveBeenCalled()
    expect(mocks.message.warning).toHaveBeenCalledWith('请先选择源数据库')

    const pending = deferred<string[]>()
    mocks.getTables.mockReturnValue(pending.promise)
    wrapper.vm.form = validForm({ tables: [] })
    const first = wrapper.vm.loadSourceTables()
    const second = wrapper.vm.loadSourceTables()

    expect(wrapper.vm.loadingTables).toBe(true)
    expect(mocks.getTables).toHaveBeenCalledTimes(1)
    pending.resolve(['users'])
    await Promise.all([first, second])
    expect(wrapper.vm.loadingTables).toBe(false)
  })

  it('表单不完整时不请求，完整后按抽样比例提交精确 payload', async () => {
    mocks.validateMigration.mockResolvedValue(consistentResult())
    const wrapper = mountValidation()

    await wrapper.vm.runValidation()
    expect(mocks.validateMigration).not.toHaveBeenCalled()

    wrapper.vm.form = validForm()
    wrapper.vm.samplingPercent = 50
    await wrapper.vm.runValidation()

    expect(mocks.validateMigration).toHaveBeenCalledWith({
      sourceConnectionId: 1,
      sourceDatabase: 'source_db',
      targetConnectionId: 2,
      targetDatabase: 'target_db',
      tables: ['users', 'orders'],
      samplingRate: 0.5
    })
    expect(wrapper.vm.form.samplingRate).toBe(0.5)
  })

  it('消费裸成功对象并渲染所有表一致结果', async () => {
    const response = consistentResult()
    mocks.validateMigration.mockResolvedValue(response)
    const wrapper = mountValidation()
    wrapper.vm.form = validForm()

    await wrapper.vm.runValidation()
    await nextTick()

    expect(wrapper.vm.result).toEqual(response)
    expect(wrapper.vm.validating).toBe(false)
    expect(mocks.message.success).toHaveBeenCalledWith('所有表校验一致')
    expect(wrapper.find('.validation-result').text()).toContain('总表数')
    expect(wrapper.find('.validation-result').text()).toContain('一致')
    expect(wrapper.find('.table-stub').text()).toContain('users')
  })

  it('渲染部分不一致结果及精确返回值', async () => {
    const response = consistentResult({
      consistentTables: 1,
      inconsistentTables: 1,
      tableResults: [
        { tableName: 'users', consistent: true, sourceRowCount: 10, targetRowCount: 10, rowCountDiff: 0 },
        {
          tableName: 'orders',
          consistent: false,
          sourceRowCount: 8,
          targetRowCount: 5,
          rowCountDiff: 3,
          diffSummary: '源表多 3 行'
        }
      ]
    })
    mocks.validateMigration.mockResolvedValue(response)
    const wrapper = mountValidation()
    wrapper.vm.form = validForm()

    await wrapper.vm.runValidation()
    await nextTick()

    expect(mocks.message.warning).toHaveBeenCalledWith('1 个表不一致')
    expect(wrapper.find('.summary-card.danger').text()).toContain('1')
    expect(wrapper.find('.table-stub').text()).toContain('源表多 3 行')
    expect(wrapper.vm.result?.tableResults[1]).toEqual(response.tableResults[1])
  })

  it('重复校验不并发，请求失败后复位 loading 并保留空结果', async () => {
    const pending = deferred<MigrationValidationResult>()
    mocks.validateMigration.mockReturnValue(pending.promise)
    const wrapper = mountValidation()
    wrapper.vm.form = validForm()

    const first = wrapper.vm.runValidation()
    const second = wrapper.vm.runValidation()
    expect(wrapper.vm.validating).toBe(true)
    expect(mocks.validateMigration).toHaveBeenCalledTimes(1)

    pending.reject(new Error('连接失败'))
    await Promise.all([first, second])
    expect(wrapper.vm.validating).toBe(false)
    expect(wrapper.vm.result).toBeNull()
    expect(mocks.message.error).toHaveBeenCalledWith('连接失败')
  })

  it('重置清空表单、结果及所有数据库和表选项', async () => {
    const wrapper = mountValidation()
    wrapper.vm.form = validForm({ samplingRate: 0.5 })
    wrapper.vm.samplingPercent = 50
    wrapper.vm.sourceDatabases = ['source_db']
    wrapper.vm.targetDatabases = ['target_db']
    wrapper.vm.availableTables = ['users']
    wrapper.vm.result = consistentResult()

    wrapper.vm.resetForm()
    await nextTick()

    expect(wrapper.vm.form).toEqual({
      sourceConnectionId: 0,
      sourceDatabase: '',
      targetConnectionId: 0,
      targetDatabase: '',
      tables: [],
      samplingRate: 1
    })
    expect(wrapper.vm.samplingPercent).toBe(100)
    expect(wrapper.vm.sourceDatabases).toEqual([])
    expect(wrapper.vm.targetDatabases).toEqual([])
    expect(wrapper.vm.availableTables).toEqual([])
    expect(wrapper.vm.result).toBeNull()
    expect(wrapper.find('.validation-result').exists()).toBe(false)
  })
})
