import { flushPromises, shallowMount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import DataTab from '../../components/workbench/tabs/DataTab.vue'
import { useDatabaseCapabilitiesStore } from '../../stores/databaseCapabilities'
import { useDataSourceStore } from '../../stores/datasource'
import { useTabStore } from '../../stores/tabs'
import { DATABASE_CAPABILITY_FEATURE_KEYS } from '../../types/databaseCapability'

const mocks = vi.hoisted(() => ({
  getDataSourceList: vi.fn(),
  runSqlForTab: vi.fn(),
  executeSql: vi.fn(),
  getTableDetail: vi.fn(),
}))

vi.mock('../../api/datasource', () => ({
  getDataSourceList: mocks.getDataSourceList,
}))

vi.mock('../../utils/workbench/sqlRunner', () => ({
  runSqlForTab: mocks.runSqlForTab,
}))

vi.mock('../../api/metadata', () => ({
  getTableDetail: mocks.getTableDetail,
}))

vi.mock('../../api/sql', () => ({
  executeSelect: vi.fn(),
  executeSql: mocks.executeSql,
  queryResultPage: vi.fn(),
  countSqlRows: vi.fn().mockResolvedValue({
    success: true, totalRows: 0, totalState: 'exact', status: 'success'
  }),
  countResultRows: vi.fn().mockResolvedValue({ supported: true, result: {
    success: true, totalRows: 0, totalState: 'exact', status: 'success'
  } }),
  cancelSqlExecution: vi.fn().mockResolvedValue({ status: 'cancelled', found: true }),
}))

vi.mock('../../api/ai', () => ({
  analyzeResult: vi.fn(),
  executeWithSnapshot: vi.fn(),
}))

vi.mock('../../utils/resultExport', () => ({
  useResultExport: () => ({
    exportCsv: vi.fn(),
    exportTsv: vi.fn(),
    exportMarkdown: vi.fn(),
    exportJson: vi.fn(),
    exportInsert: vi.fn(),
    exportXls: vi.fn(),
    buildInsertForRow: vi.fn(() => 'INSERT'),
    buildUpdateForRow: vi.fn(() => 'UPDATE'),
  }),
}))

describe('P1 数据库工作台 · IoTDB 数据预览', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    mocks.getTableDetail.mockResolvedValue({ columns: [] })
    mocks.executeSql.mockResolvedValue({ success: true })
    mocks.runSqlForTab.mockResolvedValue({
      ok: true,
      result: {
        breadcrumb: 'root.factory.line1.device1',
        kind: 'grid',
        viewType: 'data',
        tableName: 'root.factory.line1.device1',
        columns: [{ prop: 'temperature', label: 'temperature' }],
        rows: [{ temperature: 21.5 }],
      },
      elapsedMs: 1,
      rowCount: 1,
      finishedAt: Date.now(),
    })
  })

  it('首次加载和刷新都用未引用的完整 path，并把结果面板设为只读', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const tabStore = useTabStore()
    const dsStore = useDataSourceStore()
    const tab = tabStore.createTab({
      mode: 'data',
      connectionId: 80,
      database: 'root.factory',
      title: 'line1.device1',
    })
    dsStore.dataSources = [{ id: 80, name: 'iotdb', dbType: 'Apache IoTDB', databaseName: 'root.factory' }]

    const wrapper = shallowMount(DataTab, {
      props: { tabId: tab.id },
      global: {
        plugins: [pinia],
        stubs: { OutputPanel: true, CellValueViewer: true, ElIcon: true, ElButton: true },
      },
    })
    await flushPromises()

    expect(mocks.runSqlForTab).toHaveBeenCalledWith(expect.objectContaining({
      dataSourceId: 80,
      databaseName: 'root.factory',
      dbType: 'Apache IoTDB',
      sql: 'SELECT *\nFROM root.factory.line1.device1',
    }))
    const output = wrapper.findComponent({ name: 'OutputPanel' })
    expect(output.props('dbType')).toBe('Apache IoTDB')
    expect(output.props('databaseName')).toBe('root.factory')
    expect(output.props('readOnly')).toBe(true)

    dsStore.dataSources[0].dbType = 'MYSQL'
    await nextTick()
    expect(output.props('dbType')).toBe('Apache IoTDB')
    expect(output.props('databaseName')).toBe('root.factory')
    expect(output.props('readOnly')).toBe(true)

    output.vm.$emit('refresh')
    await flushPromises()
    expect(mocks.runSqlForTab).toHaveBeenCalledTimes(2)
    expect(mocks.runSqlForTab.mock.calls[1][0]).toEqual(expect.objectContaining({
      databaseName: 'root.factory',
      dbType: 'Apache IoTDB',
      sql: 'SELECT *\nFROM root.factory.line1.device1',
    }))
  })

  it.each([
    ['SelectDB', 'analytics', undefined, 'SELECT *\nFROM `analytics`.`orders`'],
    ['KWDB', 'analytics', 'public', 'SELECT *\nFROM "public"."orders"'],
  ])('%s 结果在连接元数据切换后仍保留创建时的只读快照', async (initialDbType, initialDatabase, initialSchema, expectedSql) => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const tabStore = useTabStore()
    const dsStore = useDataSourceStore()
    const tab = tabStore.createTab({
      mode: 'data',
      connectionId: 82,
      database: initialDatabase,
      schemaName: initialSchema,
      title: 'orders',
    })
    dsStore.dataSources = [{
      id: 82,
      name: initialDbType.toLowerCase(),
      dbType: initialDbType,
      databaseName: initialDatabase,
    }]
    mocks.runSqlForTab.mockResolvedValue({
      ok: true,
      result: {
        breadcrumb: 'orders',
        kind: 'grid',
        viewType: 'data',
        tableName: 'orders',
        columns: [{ prop: 'id', label: 'id' }],
        rows: [{ id: 1 }],
      },
      elapsedMs: 1,
      rowCount: 1,
      finishedAt: Date.now(),
    })

    const wrapper = shallowMount(DataTab, {
      props: { tabId: tab.id },
      global: {
        plugins: [pinia],
        stubs: { OutputPanel: true, CellValueViewer: true, ElIcon: true, ElButton: true },
      },
    })
    await flushPromises()

    expect(mocks.runSqlForTab).toHaveBeenCalledWith(expect.objectContaining({
      dataSourceId: 82,
      databaseName: initialDatabase,
      schemaName: initialSchema,
      dbType: initialDbType,
      sql: expectedSql,
    }))
    const output = wrapper.findComponent({ name: 'OutputPanel' })
    expect(output.props('dbType')).toBe(initialDbType)
    expect(output.props('readOnly')).toBe(true)

    dsStore.dataSources[0].dbType = 'Cloudberry'
    await nextTick()
    expect(output.props('dbType')).toBe(initialDbType)
    expect(output.props('databaseName')).toBe(initialDatabase)
    expect(output.props('schemaName')).toBe(initialSchema)
    expect(output.props('readOnly')).toBe(true)

    output.vm.$emit('delete-rows', [{ id: 1 }])
    output.vm.$emit('commit-changes', { updates: [], inserts: [{ id: 2 }], deletes: [] })
    output.vm.$emit('refresh')
    await flushPromises()

    expect(mocks.executeSql).not.toHaveBeenCalled()
    expect(mocks.runSqlForTab.mock.calls.at(-1)?.[0]).toEqual(expect.objectContaining({
      dbType: initialDbType,
      databaseName: initialDatabase,
      schemaName: initialSchema,
      sql: expectedSql,
    }))
  })

  it('服务端快照可把静态可写方言降级为只读，程序化写事件也被拦截', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const capabilityStore = useDatabaseCapabilitiesStore()
    capabilityStore.capabilityIndex = new Map([['CLOUDBERRY', {
      databaseType: 'CLOUDBERRY',
      displayName: 'Cloudberry',
      knownType: true,
      schemaStrategy: 'CATALOG_THEN_SCHEMA',
      dialectFamily: 'POSTGRESQL',
      identifierQuote: 'DOUBLE_QUOTE',
      unquotedIdentifierCase: 'LOWER',
      features: Object.fromEntries(DATABASE_CAPABILITY_FEATURE_KEYS.map(key => [key, {
        supported: key !== 'tableDataEdit',
        reason: key === 'tableDataEdit' ? 'Cloudberry result editing is disabled.' : null,
      }])) as any,
    }]])
    const tabStore = useTabStore()
    const dsStore = useDataSourceStore()
    const tab = tabStore.createTab({
      mode: 'data', connectionId: 83, database: 'analytics', schemaName: 'public', title: 'orders'
    })
    dsStore.dataSources = [{ id: 83, name: 'cloudberry', dbType: 'Cloudberry', databaseName: 'analytics' }]

    const wrapper = shallowMount(DataTab, {
      props: { tabId: tab.id },
      global: {
        plugins: [pinia],
        stubs: { OutputPanel: true, CellValueViewer: true, ElIcon: true, ElButton: true },
      },
    })
    await flushPromises()

    const output = wrapper.findComponent({ name: 'OutputPanel' })
    expect(output.props('readOnly')).toBe(true)
    output.vm.$emit('delete-rows', [{ id: 1 }])
    output.vm.$emit('commit-changes', { updates: [], inserts: [{ id: 2 }], deletes: [] })
    await flushPromises()
    expect(mocks.executeSql).not.toHaveBeenCalled()
  })

  it('隐藏右键 DML，双击查看不可编辑，程序化写事件也不会执行 SQL', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const tabStore = useTabStore()
    const dsStore = useDataSourceStore()
    const tab = tabStore.createTab({
      mode: 'data', connectionId: 81, database: '', title: 'root.sg.device'
    })
    dsStore.dataSources = [{ id: 81, name: 'iotdb', dbType: 'IOTDB', databaseName: '' }]

    const wrapper = shallowMount(DataTab, {
      props: { tabId: tab.id },
      global: {
        plugins: [pinia],
        stubs: { OutputPanel: true, CellValueViewer: true, ElIcon: true, ElButton: true },
      },
    })
    await flushPromises()

    const output = wrapper.findComponent({ name: 'OutputPanel' })
    const row = { temperature: 21.5 }
    output.vm.$emit(
      'cell-contextmenu',
      row,
      { property: 'temperature', label: 'temperature' },
      document.createElement('td'),
      new MouseEvent('contextmenu', { clientX: 10, clientY: 10 }),
    )
    await nextTick()

    const labels = wrapper.findAll('.ctx-item-label').map(item => item.text())
    for (const forbidden of ['复制为 INSERT', '复制为 UPDATE', '设置为 NULL', '删除行', '克隆行', '导出已加载数据 → INSERT SQL']) {
      expect(labels, forbidden).not.toContain(forbidden)
    }
    expect(labels).toContain('刷新数据')
    expect(labels).toContain('导出已加载数据 → CSV')

    output.vm.$emit('cell-dblclick', {
      rowIndex: 0,
      row,
      colProp: 'temperature',
      colLabel: 'temperature',
      value: 21.5,
    })
    await nextTick()
    expect(wrapper.findComponent({ name: 'CellValueViewer' }).props('editable')).toBe(false)

    output.vm.$emit('delete-rows', [row])
    output.vm.$emit('commit-changes', { updates: [], inserts: [{ temperature: 30 }], deletes: [] })
    await flushPromises()
    expect(mocks.executeSql).not.toHaveBeenCalled()
  })
})
