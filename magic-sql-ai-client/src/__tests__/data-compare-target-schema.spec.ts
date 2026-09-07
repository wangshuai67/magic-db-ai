import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'

const dataCompareMocks = vi.hoisted(() => ({
  compareData: vi.fn(),
  compareMultipleTables: vi.fn(),
  generateDataSyncScripts: vi.fn(),
  executeDataSyncScripts: vi.fn(),
}))
const metadataMocks = vi.hoisted(() => ({
  getDatabases: vi.fn(),
  getSchemas: vi.fn(),
  getTables: vi.fn(),
}))
const datasourceMocks = vi.hoisted(() => ({ getDataSourceList: vi.fn() }))
const profileMocks = vi.hoisted(() => ({ listSyncProfiles: vi.fn(), saveSyncProfile: vi.fn() }))

vi.mock('../api/data-compare', () => dataCompareMocks)
vi.mock('../api/metadata', () => metadataMocks)
vi.mock('../api/datasource', () => datasourceMocks)
vi.mock('../api/profile', () => profileMocks)
vi.mock('../notifications/events', () => ({ publishAppNotification: vi.fn() }))
vi.mock('element-plus', () => ({
  ElMessage: { success: vi.fn(), warning: vi.fn(), error: vi.fn() },
}))

const compareResult = {
  sourceDbType: 'POSTGRESQL', targetDbType: 'POSTGRESQL', tableName: 'users',
  hasPrimaryKey: true, primaryKeyColumns: ['id'], sourceColumns: ['id'], targetColumns: ['id'],
  sourceRowCount: 1, targetRowCount: 0,
  summary: { addedRows: 1, deletedRows: 0, modifiedRows: 0, unchangedRows: 0 },
  diffs: [], truncated: false,
}

async function mountDialog(extraProps: Record<string, unknown> = {}) {
  const DataCompareDialog = (await import('../components/workbench/DataCompareDialog.vue')).default
  const wrapper = mount(DataCompareDialog, {
    props: {
      visible: false,
      connectionId: 1,
      database: 'source_db',
      schemaName: 'source_schema',
      dbType: 'POSTGRESQL',
      ...extraProps,
    },
    global: {
      stubs: {
        'el-dialog': { template: '<div><slot /><slot name="footer" /></div>' },
        'el-steps': true, 'el-step': true,
        'el-form': { template: '<div><slot /></div>' },
        'el-form-item': { template: '<div><slot /></div>' },
        'el-select': { template: '<select v-bind="$attrs"><slot /></select>' },
        'el-option': true, 'el-input': true, 'el-input-number': true, 'el-checkbox': true,
        'el-descriptions': true, 'el-descriptions-item': true, 'el-alert': true,
        'el-tabs': true, 'el-tab-pane': true, 'el-table': true, 'el-table-column': true,
        'el-tag': true, 'el-button': true, 'el-icon': true,
        'el-collapse': true, 'el-collapse-item': true,
        ToolUsageRecordList: true,
      },
    },
  })
  await wrapper.setProps({ visible: true })
  await flushPromises()
  return wrapper
}

describe('DataCompareDialog target schema contract', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    datasourceMocks.getDataSourceList.mockResolvedValue({ data: [
      { id: 1, name: 'source', dbType: 'POSTGRESQL' },
      { id: 2, name: 'target', dbType: 'POSTGRESQL' },
    ] })
    metadataMocks.getTables.mockResolvedValue({ data: ['users', 'orders'] })
    metadataMocks.getDatabases.mockResolvedValue({ data: ['target_db'] })
    metadataMocks.getSchemas.mockResolvedValue({ data: ['target_schema', 'other_schema'] })
    profileMocks.listSyncProfiles.mockResolvedValue({ data: [] })
    profileMocks.saveSyncProfile.mockResolvedValue({ data: {} })
    dataCompareMocks.compareData.mockResolvedValue({ data: compareResult })
    dataCompareMocks.compareMultipleTables.mockResolvedValue({ data: { results: [
      { tableName: 'users', result: compareResult },
      { tableName: 'orders', result: { ...compareResult, tableName: 'orders' } },
    ] } })
    dataCompareMocks.generateDataSyncScripts.mockResolvedValue({ data: {
      scripts: [{ type: 'DATA_INSERT', label: 'insert', sql: 'INSERT' }], fullScript: 'INSERT;',
    } })
    dataCompareMocks.executeDataSyncScripts.mockResolvedValue({ data: {
      total: 1, success: 1, failed: 0, results: [{ index: 0, success: true, sql: 'INSERT' }],
    } })
  })

  it('preselects the right-click table after loading source metadata', async () => {
    const wrapper = await mountDialog({ initialTableName: 'orders' })
    const vm = wrapper.vm as any

    expect(metadataMocks.getTables).toHaveBeenCalledWith(1, 'source_db', 'source_schema')
    expect(vm.sourceTables).toEqual(['users', 'orders'])
    expect(vm.selectedTableNames).toEqual(['orders'])
  })

  it('loads target schemas and ignores stale schema responses', async () => {
    metadataMocks.getDatabases.mockResolvedValue({ data: [] })
    let resolveFirst!: (value: unknown) => void
    let resolveSecond!: (value: unknown) => void
    metadataMocks.getSchemas
      .mockImplementationOnce(() => new Promise(resolve => { resolveFirst = resolve }))
      .mockImplementationOnce(() => new Promise(resolve => { resolveSecond = resolve }))

    const wrapper = await mountDialog()
    const vm = wrapper.vm as any
    vm.targetDsId = 2
    await flushPromises()
    vm.targetDb = 'db_a'
    await flushPromises()
    vm.targetDb = 'db_b'
    await flushPromises()

    resolveSecond({ data: ['schema_b'] })
    await flushPromises()
    resolveFirst({ data: ['schema_a'] })
    await flushPromises()

    expect(metadataMocks.getSchemas).toHaveBeenNthCalledWith(1, 2, 'db_a')
    expect(metadataMocks.getSchemas).toHaveBeenNthCalledWith(2, 2, 'db_b')
    expect(vm.targetSchemaOptions).toEqual(['schema_b'])
    expect(vm.targetSchema).toBe('schema_b')
    expect(wrapper.find('[data-testid="data-compare-target-schema"]').exists()).toBe(true)
  })

  it('sends both schemas in single compare, scripts, and execute payloads', async () => {
    const wrapper = await mountDialog()
    const vm = wrapper.vm as any
    vm.targetDsId = 2
    await flushPromises()
    vm.targetDb = 'target_db'
    vm.targetSchema = 'target_schema'
    vm.selectedTableNames = ['users']
    await vm.doCompare()

    expect(dataCompareMocks.compareData).toHaveBeenCalledWith(expect.objectContaining({
      sourceSchemaName: 'source_schema', targetSchemaName: 'target_schema',
    }))

    vm.tableName = 'users'
    vm.selectedRows = [{ diffType: 'ADDED', pkValues: { id: 1 }, sourceValues: { id: 1 } }]
    await vm.doGenerateScripts()
    expect(dataCompareMocks.generateDataSyncScripts).toHaveBeenCalledWith(expect.objectContaining({
      sourceSchemaName: 'source_schema', targetSchemaName: 'target_schema',
    }))

    await vm.doExecute()
    expect(dataCompareMocks.executeDataSyncScripts).toHaveBeenCalledWith(expect.objectContaining({
      targetSchemaName: 'target_schema', scripts: ['INSERT'],
    }))
  })

  it('sends both schemas in batch compare payload', async () => {
    const wrapper = await mountDialog()
    const vm = wrapper.vm as any
    vm.targetDsId = 2
    await flushPromises()
    vm.targetDb = 'target_db'
    vm.targetSchema = 'target_schema'
    vm.selectedTableNames = ['users', 'orders']
    await vm.doCompare()

    expect(dataCompareMocks.compareMultipleTables).toHaveBeenCalledWith(expect.objectContaining({
      sourceSchemaName: 'source_schema', targetSchemaName: 'target_schema',
      tableNames: ['users', 'orders'],
    }))
  })

  it('saves and restores source and target schemas in sync profiles', async () => {
    const wrapper = await mountDialog()
    const vm = wrapper.vm as any
    vm.targetDsId = 2
    await flushPromises()
    vm.targetDb = 'target_db'
    vm.targetSchema = 'target_schema'
    vm.selectedTableNames = ['users']
    vm.profileName = 'pg compare'
    await vm.doSaveSyncProfile()

    expect(profileMocks.saveSyncProfile).toHaveBeenCalledWith(expect.objectContaining({
      sourceSchemaName: 'source_schema', targetSchemaName: 'target_schema',
    }))

    vm.syncProfiles = [{
      id: 7, name: 'saved', sourceDatasourceId: 1, sourceDatabase: 'source_db',
      sourceSchemaName: 'source_schema', targetDatasourceId: 2, targetDatabase: 'target_db',
      targetSchemaName: 'saved_schema', tableNames: ['users'], options: '', createTime: '',
    }]
    vm.onLoadSyncProfile(7)
    await flushPromises()
    expect(vm.targetSchema).toBe('saved_schema')
    expect(vm.selectedTableNames).toEqual(['users'])
  })
})
