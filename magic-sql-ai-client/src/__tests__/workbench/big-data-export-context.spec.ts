import { defineComponent, h, reactive } from 'vue'
import { flushPromises, mount, shallowMount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import BigDataExport from '../../components/tools/BigDataExport.vue'
import ToolLauncherDialog from '../../components/tools/ToolLauncherDialog.vue'

const mocks = vi.hoisted(() => ({
  getDatabases: vi.fn(),
  getSchemas: vi.fn(),
  getTables: vi.fn(),
  listInstalledPluginTools: vi.fn(),
}))

const browserContext = reactive<any>({
  connectionId: 6,
  connectionName: 'pg-analytics',
  dbType: 'POSTGRESQL',
  database: 'analytics',
  schemaName: 'public',
  objectName: 'v_orders',
  objectKind: 'view',
  source: 'tree',
})

vi.mock('vue-router', () => ({
  useRoute: () => ({ query: {} }),
  useRouter: () => ({ push: vi.fn() }),
}))

vi.mock('../../stores/workbench', () => ({
  useWorkbenchStore: () => ({ browserContext }),
}))

vi.mock('../../stores/tabs', () => ({
  useTabStore: () => ({
    activeTab: {
      id: 'sql-1',
      mode: 'query',
      connectionId: 1,
      database: 'fallback_db',
      schemaName: 'fallback_schema',
    },
    updateTabConnection: vi.fn(),
  }),
}))

vi.mock('../../stores/datasource', () => ({
  useDataSourceStore: () => ({
    dataSourceList: [
      { id: 1, name: 'mysql-main', dbType: 'MYSQL' },
      { id: 6, name: 'pg-analytics', dbType: 'POSTGRESQL' },
    ],
    fetchDataSources: vi.fn().mockResolvedValue(undefined),
  }),
}))

vi.mock('../../api/metadata', () => ({
  getDatabases: mocks.getDatabases,
  getSchemas: mocks.getSchemas,
  getTables: mocks.getTables,
  exportDatabaseDdl: vi.fn(),
  getTableDetail: vi.fn(),
}))

vi.mock('../../api/plugins', () => ({
  listInstalledPluginTools: mocks.listInstalledPluginTools,
  listPluginMarket: vi.fn().mockResolvedValue([]),
  installMarketPlugin: vi.fn(),
  togglePluginStatus: vi.fn(),
  uninstallPlugin: vi.fn(),
}))

vi.mock('../../api/sql', () => ({ executeSql: vi.fn() }))

const Passthrough = defineComponent({
  name: 'Passthrough',
  setup(_, { slots }) {
    return () => h('div', slots.default?.())
  },
})

const BigDataExportStub = defineComponent({
  name: 'BigDataExport',
  props: {
    initialDataSourceId: Number,
    initialDatabase: String,
    initialSchemaName: String,
    initialTableName: String,
  },
  setup(props) {
    return () => h('div', {
      'data-testid': 'big-data-export',
      'data-source-id': String(props.initialDataSourceId ?? ''),
      'data-database': props.initialDatabase,
      'data-schema': props.initialSchemaName,
      'data-table': props.initialTableName,
    })
  },
})

function mountLauncher() {
  return shallowMount(ToolLauncherDialog, {
    props: { visible: true },
    global: {
      renderStubDefaultSlot: true,
      stubs: {
        ElDialog: Passthrough,
        ToolHostDialog: Passthrough,
        BigDataExport: BigDataExportStub,
      },
    },
  })
}

describe('高级导出上下文', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    sessionStorage.clear()
    Object.assign(browserContext, {
      connectionId: 6,
      connectionName: 'pg-analytics',
      dbType: 'POSTGRESQL',
      database: 'analytics',
      schemaName: 'public',
      objectName: 'v_orders',
      objectKind: 'view',
      source: 'tree',
    })
    mocks.getDatabases.mockResolvedValue(['analytics'])
    mocks.getSchemas.mockResolvedValue(['public', 'audit'])
    mocks.getTables.mockResolvedValue(['v_orders'])
    mocks.listInstalledPluginTools.mockResolvedValue([])
  })

  it('ToolLauncherDialog 将树中视图作为 TABLE 来源完整传给 BigDataExport', async () => {
    const wrapper = mountLauncher()
    await flushPromises()

    const exportTool = wrapper.get('[data-testid="big-data-export"]')
    expect(exportTool.attributes()).toMatchObject({
      'data-source-id': '6',
      'data-database': 'analytics',
      'data-schema': 'public',
      'data-table': 'v_orders',
    })
  })

  it('BigDataExport 保持挂载时响应同名对象的 schema 上下文变化', async () => {
    const wrapper = mount(BigDataExport, {
      props: {
        initialDataSourceId: 6,
        initialDatabase: 'analytics',
        initialSchemaName: 'public',
        initialTableName: 'v_orders',
      },
      global: {
        stubs: {
          ElForm: true,
          ElFormItem: true,
          ElSelect: true,
          ElOption: true,
          ElRadioGroup: true,
          ElRadioButton: true,
          ElInput: true,
          ElInputNumber: true,
          ElCheckbox: true,
          ElButton: true,
          ElTag: true,
          ElAlert: true,
          ElProgress: true,
          DataExportTaskList: true,
        },
      },
    })
    await flushPromises()

    expect((wrapper.vm as any).form).toMatchObject({
      dataSourceId: 6,
      databaseName: 'analytics',
      schemaName: 'public',
      sourceType: 'TABLE',
      tableName: 'v_orders',
    })

    await wrapper.setProps({
      initialDataSourceId: 6,
      initialDatabase: 'analytics',
      initialSchemaName: 'audit',
      initialTableName: 'v_orders',
    })
    await flushPromises()

    expect((wrapper.vm as any).form).toMatchObject({
      dataSourceId: 6,
      databaseName: 'analytics',
      schemaName: 'audit',
      sourceType: 'TABLE',
      tableName: 'v_orders',
    })
  })
})
