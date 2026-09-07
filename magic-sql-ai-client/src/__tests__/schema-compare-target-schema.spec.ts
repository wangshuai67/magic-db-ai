import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const metadataMocks = vi.hoisted(() => ({
  getDatabases: vi.fn(),
  getSchemas: vi.fn(),
  compareSchema: vi.fn(),
}))
const datasourceMocks = vi.hoisted(() => ({ fetchDataSources: vi.fn() }))

vi.mock('../api/metadata', () => metadataMocks)
vi.mock('../stores/datasource', () => ({
  useDataSourceStore: () => ({
    dataSources: [
      { id: 1, name: 'source', dbType: 'POSTGRESQL' },
      { id: 2, name: 'target', dbType: 'POSTGRESQL' },
    ],
    fetchDataSources: datasourceMocks.fetchDataSources,
  }),
}))
vi.mock('element-plus', () => ({
  ElMessage: { success: vi.fn(), warning: vi.fn(), error: vi.fn() },
}))

async function mountView() {
  const SchemaCompare = (await import('../views/SchemaCompare.vue')).default
  const wrapper = mount(SchemaCompare, {
    global: {
      stubs: {
        'el-tabs': { template: '<div><slot /></div>' },
        'el-tab-pane': { template: '<div><slot /></div>' },
        'el-select': { template: '<select v-bind="$attrs"><slot /></select>' },
        'el-option': true,
        'el-button': true,
        'el-tag': true,
        'el-collapse': true,
        'el-collapse-item': true,
        'el-table': true,
        'el-table-column': true,
        ToolUsageRecordList: true,
        DIcon: true,
      },
    },
  })
  await flushPromises()
  return wrapper
}

describe('SchemaCompare PostgreSQL schema contract', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    metadataMocks.getDatabases.mockImplementation(async (id: number) =>
      id === 1 ? ['source_db'] : ['target_db'])
    metadataMocks.getSchemas.mockImplementation(async (id: number) =>
      id === 1 ? ['Source "Schema"'] : ['Target "Schema"'])
    metadataMocks.compareSchema.mockResolvedValue({ tableDiffs: [], syncSql: '' })
  })

  it('loads independent schemas and sends both in the compare payload', async () => {
    const wrapper = await mountView()
    const vm = wrapper.vm as any

    vm.srcDsId = 1
    await vm.onSrcDsChange(1)
    vm.srcDb = 'source_db'
    await vm.onSrcDbChange('source_db')

    vm.tgtDsId = 2
    await vm.onTgtDsChange(2)
    vm.tgtDb = 'target_db'
    await vm.onTgtDbChange('target_db')
    await flushPromises()

    expect(metadataMocks.getSchemas).toHaveBeenNthCalledWith(1, 1, 'source_db')
    expect(metadataMocks.getSchemas).toHaveBeenNthCalledWith(2, 2, 'target_db')
    expect(vm.srcSchema).toBe('Source "Schema"')
    expect(vm.tgtSchema).toBe('Target "Schema"')
    expect(wrapper.find('[data-testid="schema-compare-source-schema"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="schema-compare-target-schema"]').exists()).toBe(true)

    await vm.runCompare()

    expect(metadataMocks.compareSchema).toHaveBeenCalledWith({
      sourceDataSourceId: 1,
      sourceDatabaseName: 'source_db',
      sourceSchemaName: 'Source "Schema"',
      targetDataSourceId: 2,
      targetDatabaseName: 'target_db',
      targetSchemaName: 'Target "Schema"',
    })
  })
})
