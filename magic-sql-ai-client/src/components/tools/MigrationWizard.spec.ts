import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, h, nextTick } from 'vue'
import MigrationWizard from './MigrationWizard.vue'
import type { MigrationExecuteRequest, MigrationExecuteResult } from '@/api/migration'

const mocks = vi.hoisted(() => ({
  fetchDataSources: vi.fn(),
  getDatabases: vi.fn(),
  getSchemas: vi.fn(),
  getTables: vi.fn(),
  executeMigration: vi.fn(),
  message: {
    success: vi.fn(),
    error: vi.fn(),
    warning: vi.fn()
  },
  dataSources: [
    { id: 1, name: 'MySQL源', dbType: 'MYSQL' },
    { id: 2, name: 'DM目标', dbType: 'DM' },
    { id: 3, name: 'PostgreSQL源', dbType: 'POSTGRESQL' },
    { id: 4, name: 'PostgreSQL目标', dbType: 'POSTGRESQL' }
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
  getSchemas: mocks.getSchemas,
  getTables: mocks.getTables
}))
vi.mock('@/api/migration', () => ({ executeMigration: mocks.executeMigration }))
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
const AlertStub = defineComponent({
  props: { title: String },
  setup(props, { slots }) {
    return () => h('div', { class: 'alert-stub' }, [props.title, slots.default?.()])
  }
})
const TableStub = defineComponent({
  props: { data: { type: Array, default: () => [] } },
  setup(props, { slots }) {
    return () => h('div', { class: 'table-stub' }, [JSON.stringify(props.data), slots.default?.()])
  }
})

const elementStubs = {
  ElSteps: PassThroughStub,
  ElStep: PassThroughStub,
  ElForm: PassThroughStub,
  ElFormItem: PassThroughStub,
  ElSelect: PassThroughStub,
  ElOption: OptionStub,
  ElButton: ButtonStub,
  ElCheckboxGroup: PassThroughStub,
  ElCheckbox: PassThroughStub,
  ElInputNumber: PassThroughStub,
  ElRadioGroup: PassThroughStub,
  ElRadio: PassThroughStub,
  ElInput: PassThroughStub,
  ElProgress: PassThroughStub,
  ElAlert: AlertStub,
  ElTable: TableStub,
  ElTableColumn: PassThroughStub
}

function mountWizard() {
  return mount(MigrationWizard, { global: { stubs: elementStubs } }) as any
}

function optionLabels(wrapper: ReturnType<typeof mountWizard>) {
  return wrapper.findAll('.option-stub').map((option: any) => option.text())
}

function baseForm(overrides: Partial<MigrationExecuteRequest> = {}): MigrationExecuteRequest {
  return {
    sourceConnectionId: 1,
    sourceDatabase: 'source_db',
    targetConnectionId: 2,
    targetDatabase: 'target_db',
    targetVersion: '8.1',
    tables: ['users', 'orders'],
    migrateStructure: true,
    migrateData: true,
    migrateIndexes: true,
    migrateForeignKeys: false,
    batchSize: 1000,
    conflictStrategy: 'FAIL',
    ...overrides
  }
}

function completedResult(overrides: Partial<MigrationExecuteResult> = {}): MigrationExecuteResult {
  return {
    phase: 'COMPLETED',
    totalTables: 2,
    completedTables: 2,
    overallProgress: 100,
    successTables: ['users', 'orders'],
    failedTables: [],
    logs: ['开始迁移', '迁移完成'],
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

describe('MigrationWizard.vue', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.getDatabases.mockResolvedValue([])
    mocks.getSchemas.mockResolvedValue([])
    mocks.getTables.mockResolvedValue([])
  })

  it('挂载时只通过 mock store 加载数据源并渲染首步', () => {
    const wrapper = mountWizard()

    expect(mocks.fetchDataSources).toHaveBeenCalledTimes(1)
    expect(wrapper.find('h3').text()).toBe('迁移执行向导')
    expect(wrapper.find('.wizard-subtitle').text()).toContain('支持断点续传')
    expect(optionLabels(wrapper)).toEqual(expect.arrayContaining(['MySQL源', 'DM目标']))
    expect(wrapper.vm.currentStep).toBe(0)
    expect(wrapper.vm.canProceed).toBeFalsy()
  })

  it('按裸 string[] 契约渲染源库、目标库和目标版本选项', async () => {
    mocks.getDatabases
      .mockResolvedValueOnce(['source_db', 'archive_db'])
      .mockResolvedValueOnce(['target_db'])
    const wrapper = mountWizard()

    wrapper.vm.form.sourceConnectionId = 1
    await wrapper.vm.onSourceConnectionChange()
    wrapper.vm.form.targetVersion = 'old'
    wrapper.vm.form.targetConnectionId = 2
    await wrapper.vm.onTargetConnectionChange()
    await nextTick()

    expect(mocks.getDatabases).toHaveBeenNthCalledWith(1, 1)
    expect(mocks.getDatabases).toHaveBeenNthCalledWith(2, 2)
    expect(wrapper.vm.sourceDatabases).toEqual(['source_db', 'archive_db'])
    expect(wrapper.vm.targetDatabases).toEqual(['target_db'])
    expect(wrapper.vm.form.targetVersion).toBe('')
    expect(optionLabels(wrapper)).toEqual(expect.arrayContaining([
      'source_db', 'archive_db', 'target_db', 'DM8', 'DM7'
    ]))
  })

  it('PostgreSQL 双 schema 贯通门禁、表列表和特殊标识符执行 payload', async () => {
    const sourceSchema = 'Source "Odd"'
    const targetSchema = 'Target "Odd"'
    const specialTable = 'Same "Table"'
    mocks.getSchemas
      .mockResolvedValueOnce(['public', sourceSchema])
      .mockResolvedValueOnce(['public', targetSchema])
    mocks.getTables.mockResolvedValue([specialTable])
    mocks.executeMigration.mockResolvedValue(completedResult({
      totalTables: 1,
      completedTables: 1,
      successTables: [specialTable]
    }))
    const wrapper = mountWizard()
    wrapper.vm.form = baseForm({
      sourceConnectionId: 3,
      sourceDatabase: 'postgres',
      sourceSchema: '',
      targetConnectionId: 4,
      targetDatabase: 'postgres',
      targetSchema: '',
      tables: []
    })

    expect(wrapper.vm.sourceSchemaRequired).toBe(true)
    expect(wrapper.vm.targetSchemaRequired).toBe(true)
    expect(wrapper.vm.canProceed).toBe(false)
    await wrapper.vm.loadSourceTables()
    expect(mocks.getTables).not.toHaveBeenCalled()
    expect(mocks.message.warning).toHaveBeenCalledWith('请先选择源 Schema')

    await wrapper.vm.onSourceDatabaseChange()
    await wrapper.vm.onTargetDatabaseChange()
    expect(mocks.getSchemas).toHaveBeenNthCalledWith(1, 3, 'postgres')
    expect(mocks.getSchemas).toHaveBeenNthCalledWith(2, 4, 'postgres')
    expect(wrapper.vm.form.sourceSchema).toBe('public')
    expect(wrapper.vm.form.targetSchema).toBe('public')

    wrapper.vm.form.sourceSchema = sourceSchema
    wrapper.vm.form.targetSchema = targetSchema
    expect(wrapper.vm.canProceed).toBe(true)
    await wrapper.vm.loadSourceTables()
    expect(mocks.getTables).toHaveBeenCalledWith(3, 'postgres', sourceSchema)
    wrapper.vm.selectAllTables()

    await wrapper.vm.startMigration()
    expect(mocks.executeMigration).toHaveBeenCalledWith(expect.objectContaining({
      sourceConnectionId: 3,
      sourceDatabase: 'postgres',
      sourceSchema,
      targetConnectionId: 4,
      targetDatabase: 'postgres',
      targetSchema,
      tables: [specialTable]
    }))
  })

  it('按裸 string[] 契约加载表，并支持全选和取消全选', async () => {
    mocks.getTables.mockResolvedValue(['users', 'orders'])
    const wrapper = mountWizard()
    wrapper.vm.form = baseForm({ tables: [] })

    await wrapper.vm.loadSourceTables()
    await nextTick()

    expect(mocks.getTables).toHaveBeenCalledWith(1, 'source_db', '')
    expect(wrapper.vm.availableTables).toEqual(['users', 'orders'])
    expect(wrapper.text()).toContain('users')
    expect(wrapper.text()).toContain('orders')
    expect(mocks.message.success).toHaveBeenCalledWith('加载到 2 个表')

    wrapper.vm.selectAllTables()
    await nextTick()
    expect(wrapper.vm.form.tables).toEqual(['users', 'orders'])
    expect(wrapper.find('.table-count').text()).toContain('已选 2 / 2 个表')

    wrapper.vm.unselectAllTables()
    await nextTick()
    expect(wrapper.vm.form.tables).toEqual([])
    expect(wrapper.find('.table-count').text()).toContain('已选 0 / 2 个表')
  })

  it('缺少源库时阻止加载，重复加载点击不产生并发请求且复位 loading', async () => {
    const wrapper = mountWizard()
    await wrapper.vm.loadSourceTables()
    expect(mocks.getTables).not.toHaveBeenCalled()
    expect(mocks.message.warning).toHaveBeenCalledWith('请先选择源数据库')

    const pending = deferred<string[]>()
    mocks.getTables.mockReturnValue(pending.promise)
    wrapper.vm.form = baseForm({ tables: [] })
    const first = wrapper.vm.loadSourceTables()
    const second = wrapper.vm.loadSourceTables()

    expect(wrapper.vm.loadingTables).toBe(true)
    expect(mocks.getTables).toHaveBeenCalledTimes(1)
    pending.resolve(['users'])
    await Promise.all([first, second])
    expect(wrapper.vm.loadingTables).toBe(false)
  })

  it('精确执行四步门禁并在进入选表步时自动加载表', async () => {
    mocks.getTables.mockResolvedValue(['users'])
    const wrapper = mountWizard()

    await wrapper.vm.nextStep()
    expect(wrapper.vm.currentStep).toBe(0)
    expect(mocks.getTables).not.toHaveBeenCalled()

    wrapper.vm.form = baseForm({ tables: [] })
    await wrapper.vm.nextStep()
    expect(wrapper.vm.currentStep).toBe(1)
    expect(mocks.getTables).toHaveBeenCalledTimes(1)
    expect(wrapper.vm.canProceed).toBe(false)

    wrapper.vm.form.tables = ['users']
    await wrapper.vm.nextStep()
    expect(wrapper.vm.currentStep).toBe(2)

    wrapper.vm.form.migrateStructure = false
    wrapper.vm.form.migrateData = false
    await wrapper.vm.nextStep()
    expect(wrapper.vm.currentStep).toBe(2)

    wrapper.vm.form.migrateData = true
    await wrapper.vm.nextStep()
    expect(wrapper.vm.currentStep).toBe(3)
    wrapper.vm.prevStep()
    expect(wrapper.vm.currentStep).toBe(2)
  })

  it('提交完整 payload，消费裸成功对象并渲染成功结果', async () => {
    const response = completedResult()
    mocks.executeMigration.mockResolvedValue(response)
    const wrapper = mountWizard()
    wrapper.vm.form = baseForm()

    await wrapper.vm.startMigration()
    await nextTick()

    expect(mocks.executeMigration).toHaveBeenCalledWith(expect.objectContaining(baseForm()))
    expect(wrapper.vm.result).toEqual(response)
    expect(wrapper.vm.executing).toBe(false)
    expect(mocks.message.success).toHaveBeenCalledWith('迁移完成')
    expect(wrapper.find('.execute-result').text()).toContain('迁移完成')
    expect(wrapper.find('.execute-result').text()).toContain('成功：2 个表')
  })

  it('渲染部分失败明细并提示迁移失败', async () => {
    const response = completedResult({
      phase: 'FAILED',
      completedTables: 1,
      overallProgress: 50,
      successTables: ['users'],
      failedTables: [{ tableName: 'orders', phase: 'DATA', reason: '连接超时' }],
      resumeTable: 'orders',
      resumeOffset: 500,
      logs: ['users 完成', 'orders 失败']
    })
    mocks.executeMigration.mockResolvedValue(response)
    const wrapper = mountWizard()
    wrapper.vm.form = baseForm()

    await wrapper.vm.startMigration()
    await nextTick()

    expect(mocks.message.error).toHaveBeenCalledWith('迁移失败')
    expect(wrapper.find('.execute-result').text()).toContain('成功：1 个表')
    expect(wrapper.find('.execute-result').text()).toContain('失败：1 个表')
    expect(wrapper.find('.table-stub').text()).toContain('orders')
    expect(wrapper.find('.table-stub').text()).toContain('连接超时')
  })

  it('执行异常和重复点击都只发一个请求，并在失败后复位 loading', async () => {
    const pending = deferred<MigrationExecuteResult>()
    mocks.executeMigration.mockReturnValue(pending.promise)
    const wrapper = mountWizard()
    wrapper.vm.form = baseForm()

    const first = wrapper.vm.startMigration()
    const second = wrapper.vm.startMigration()
    expect(wrapper.vm.executing).toBe(true)
    expect(mocks.executeMigration).toHaveBeenCalledTimes(1)

    pending.reject(new Error('网络错误'))
    await Promise.all([first, second])
    expect(wrapper.vm.executing).toBe(false)
    expect(wrapper.vm.result).toBeNull()
    expect(mocks.message.error).toHaveBeenCalledWith('网络错误')
  })

  it('断点续传把服务端断点写入下一次裸请求 payload', async () => {
    mocks.executeMigration.mockResolvedValue(completedResult({ totalTables: 1, completedTables: 1 }))
    const wrapper = mountWizard()
    wrapper.vm.form = baseForm()
    wrapper.vm.result = completedResult({
      phase: 'FAILED',
      resumeTable: 'orders',
      resumeOffset: 500
    })

    wrapper.vm.resumeMigration()
    await flushPromises()

    expect(mocks.executeMigration).toHaveBeenCalledWith(expect.objectContaining({
      resumeFromTable: 'orders',
      resumeFromOffset: 500
    }))
    expect(wrapper.vm.result?.phase).toBe('COMPLETED')
    expect(wrapper.vm.executing).toBe(false)
  })
})
