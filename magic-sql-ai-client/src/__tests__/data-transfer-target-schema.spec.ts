import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'

const apiMocks = vi.hoisted(() => ({
  executeTransfer: vi.fn(),
  getTransferProgress: vi.fn(),
  precheckMigration: vi.fn(),
}))
const metadataMocks = vi.hoisted(() => ({ getTables: vi.fn(), getDatabases: vi.fn(), getSchemas: vi.fn() }))
const datasourceMocks = vi.hoisted(() => ({ getDataSourceList: vi.fn() }))
const profileMocks = vi.hoisted(() => ({ listTransferProfiles: vi.fn(), saveTransferProfile: vi.fn() }))

vi.mock('../api/data-transfer', () => apiMocks)
vi.mock('../api/metadata', () => metadataMocks)
vi.mock('../api/datasource', () => datasourceMocks)
vi.mock('../api/profile', () => profileMocks)
vi.mock('../notifications/events', () => ({ publishAppNotification: vi.fn() }))
vi.mock('element-plus', () => ({
  ElMessage: { success: vi.fn(), warning: vi.fn(), error: vi.fn(), info: vi.fn() },
}))

async function mountDialog() {
  const DataTransferDialog = (await import('../components/workbench/DataTransferDialog.vue')).default
  const wrapper = mount(DataTransferDialog, {
    props: { visible: true, connectionId: 1, database: 'source_db', schemaName: 'source_schema', dbType: 'POSTGRESQL' },
    global: {
      stubs: {
        'el-dialog': { template: '<div><slot /><slot name="footer" /></div>' },
        'el-steps': true, 'el-step': true, 'el-form': { template: '<div><slot /></div>' },
        'el-form-item': { template: '<div><slot /></div>' },
        'el-select': { template: '<select v-bind="$attrs"><slot /></select>' },
        'el-option': true, 'el-input': true, 'el-input-number': true,
        'el-table': true, 'el-table-column': true, 'el-tag': true, 'el-button': true,
        'el-radio-group': true, 'el-radio': true, 'el-progress': true, 'el-alert': true,
        'el-descriptions': true, 'el-descriptions-item': true, 'el-collapse': true,
        'el-collapse-item': true, 'el-icon': true,
      },
    },
  })
  await nextTick()
  return wrapper
}

describe('DataTransferDialog target schema contract', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    datasourceMocks.getDataSourceList.mockResolvedValue({ data: [{ id: 1, name: 'PG', dbType: 'POSTGRESQL' }] })
    metadataMocks.getDatabases.mockResolvedValue({ data: ['target_db'] })
    metadataMocks.getSchemas.mockResolvedValue({ data: ['target_schema', 'other_schema'] })
    metadataMocks.getTables.mockResolvedValue({ data: ['users'] })
    profileMocks.listTransferProfiles.mockResolvedValue({ data: [] })
    profileMocks.saveTransferProfile.mockResolvedValue({ data: {} })
    apiMocks.precheckMigration.mockResolvedValue({ data: { status: 'OK', blocked: false, tables: [] } })
    apiMocks.executeTransfer.mockResolvedValue({ data: { taskId: '' } })
  })

  it('loads schemas when target database changes and uses selected target schema for metadata', async () => {
    const wrapper = await mountDialog()
    const vm = wrapper.vm as any
    vm.dataSources = [{ id: 1, name: 'PG', dbType: 'POSTGRESQL' }]
    vm.targetDsId = 1
    vm.targetDb = 'target_db'
    await vm.onTargetDbChange()
    await nextTick()

    expect(metadataMocks.getSchemas).toHaveBeenCalledWith(1, 'target_db')
    expect(vm.targetSchemas).toEqual(['target_schema', 'other_schema'])
    expect(wrapper.find('[data-testid="data-transfer-target-schema"]').exists()).toBe(true)
    vm.targetSchema = 'target_schema'
    await vm.doPreview()

    expect(metadataMocks.getTables).toHaveBeenCalledWith(1, 'target_db', 'target_schema')
    expect(apiMocks.precheckMigration).not.toHaveBeenCalled()
  })

  it('sends source and target schemas in migration precheck and execute payloads', async () => {
    const wrapper = await mountDialog()
    const vm = wrapper.vm as any
    vm.targetDsId = 1
    vm.targetDb = 'target_db'
    vm.targetSchema = 'target_schema'
    await vm.runMigrationPrecheck([{ sourceTableName: 'users', targetTableName: 'users', createTargetTable: false }])

    const precheckPayload = apiMocks.precheckMigration.mock.calls.at(-1)?.[0]
    expect(precheckPayload).toEqual(expect.objectContaining({
      sourceSchemaName: 'source_schema',
      targetSchemaName: 'target_schema',
    }))

    vm.selectedTables = [{ sourceTableName: 'users', targetTableName: 'users', exists: true }]
    await vm.doExecute()
    const executePayload = apiMocks.executeTransfer.mock.calls.at(-1)?.[0]
    expect(executePayload).toEqual(expect.objectContaining({
      sourceSchemaName: 'source_schema',
      targetSchemaName: 'target_schema',
    }))
  })

  it('saves and restores target schema in transfer profiles', async () => {
    const wrapper = await mountDialog()
    const vm = wrapper.vm as any
    vm.targetDsId = 1
    vm.targetDb = 'target_db'
    vm.targetSchema = 'target_schema'
    vm.profileName = 'pg transfer'
    await vm.doSaveTransferProfile()

    expect(profileMocks.saveTransferProfile).toHaveBeenCalledWith(expect.objectContaining({
      sourceSchemaName: 'source_schema',
      targetSchemaName: 'target_schema',
    }))

    profileMocks.listTransferProfiles.mockResolvedValue({ data: [{
      id: 9, name: 'saved', sourceDatasourceId: 1, sourceDatabase: 'source_db',
      sourceSchemaName: 'source_schema', targetDatasourceId: 1, targetDatabase: 'target_db',
      targetSchemaName: 'saved_schema', transferStructure: true, transferData: true, batchSize: 1000,
    }] })
    const loadedWrapper = await mountDialog()
    const loadedVm = loadedWrapper.vm as any
    loadedVm.dataSources = [{ id: 1, name: 'PG', dbType: 'POSTGRESQL' }]
    loadedVm.transferProfiles = [{
      id: 9, name: 'saved', sourceDatasourceId: 1, sourceDatabase: 'source_db',
      sourceSchemaName: 'source_schema', targetDatasourceId: 1, targetDatabase: 'target_db',
      targetSchemaName: 'saved_schema', transferStructure: true, transferData: true, batchSize: 1000,
    }]
    await nextTick()
    await loadedVm.onLoadTransferProfile(9)
    expect(loadedVm.targetSchema).toBe('saved_schema')
  })
})
