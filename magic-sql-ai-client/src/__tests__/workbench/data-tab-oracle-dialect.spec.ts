import { shallowMount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import DataTab from '../../components/workbench/tabs/DataTab.vue'
import { useDataSourceStore } from '../../stores/datasource'
import { useTabStore } from '../../stores/tabs'

const mocks = vi.hoisted(() => ({
  getDataSourceList: vi.fn(),
  runSqlForTab: vi.fn(),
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
  executeSql: vi.fn(),
  queryResultPage: vi.fn(),
  // DataTab 经 useResultTotalCount 引用这三个导出，工厂 mock 必须补齐。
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
}))

vi.mock('../../utils/resultExport', () => ({
  useResultExport: () => ({
    exportCsv: vi.fn(),
    exportJson: vi.fn(),
    exportInsert: vi.fn(),
    exportXls: vi.fn(),
    buildInsertForRow: vi.fn(),
    buildUpdateForRow: vi.fn(),
  }),
}))

describe('DataTab Oracle dialect loading', () => {
  let pinia: ReturnType<typeof createPinia>

  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    pinia = createPinia()
    setActivePinia(pinia)
    mocks.getTableDetail.mockResolvedValue({ columns: [] })
    mocks.runSqlForTab.mockResolvedValue({
      ok: true,
      result: { breadcrumb: '', kind: 'grid', columns: [], rows: [] },
      elapsedMs: 1,
      rowCount: 0,
      finishedAt: Date.now(),
    })
  })

  it('waits for the target Oracle data source instead of falling back to MySQL backticks', async () => {
    const tabStore = useTabStore()
    const dsStore = useDataSourceStore()
    const tab = tabStore.createTab({
      mode: 'data',
      connectionId: 25,
      database: 'XE',
      schemaName: 'SYSTEM',
      title: 'ORDERS',
    })

    // Reproduce the race: the store is non-empty, but the clicked Oracle connection is not loaded yet.
    dsStore.dataSources = [{
      id: 1,
      name: 'existing-mysql',
      dbType: 'MYSQL',
      databaseName: 'test',
    }]
    mocks.getDataSourceList.mockResolvedValue([
      ...dsStore.dataSources,
      {
        id: 25,
        name: 'oracle-xe',
        dbType: 'ORACLE',
        databaseName: 'XE',
        url: 'jdbc:oracle:thin:@//127.0.0.1:1521/XE',
      },
    ])

    shallowMount(DataTab, {
      props: { tabId: tab.id },
      global: {
        plugins: [pinia],
        stubs: {
          OutputPanel: true,
          CellValueViewer: true,
          ElIcon: true,
          ElButton: true,
        },
      },
    })

    await flushPromises()

    expect(mocks.getDataSourceList).toHaveBeenCalledTimes(1)
    expect(mocks.runSqlForTab).toHaveBeenCalledTimes(1)
    expect(mocks.runSqlForTab).toHaveBeenCalledWith(expect.objectContaining({
      dataSourceId: 25,
      databaseName: 'XE',
      schemaName: 'SYSTEM',
      sql: 'SELECT *\nFROM "SYSTEM"."ORDERS"',
    }))
  })

  it('qualifies SQLServer tables with their schema so non-default schemas resolve', async () => {
    const tabStore = useTabStore()
    const dsStore = useDataSourceStore()
    const tab = tabStore.createTab({
      mode: 'data',
      connectionId: 9,
      database: 'testdb',
      schemaName: 'sys',
      title: 'trace_xe_action_map',
    })

    dsStore.dataSources = [{
      id: 9,
      name: 'SQLServer-测试服务器',
      dbType: 'SQLSERVER',
      databaseName: 'master',
    }]

    shallowMount(DataTab, {
      props: { tabId: tab.id },
      global: {
        plugins: [pinia],
        stubs: { OutputPanel: true, CellValueViewer: true, ElIcon: true, ElButton: true },
      },
    })

    await flushPromises()

    // 后端对 SQLServer 不做 schema 切换，未限定的表名会报 Invalid object name
    expect(mocks.getDataSourceList).not.toHaveBeenCalled()
    expect(mocks.runSqlForTab).toHaveBeenCalledWith(expect.objectContaining({
      dataSourceId: 9,
      databaseName: 'testdb',
      schemaName: 'sys',
      sql: 'SELECT *\nFROM [sys].[trace_xe_action_map]',
    }))
  })

  it('reports an error instead of running MySQL-quoted SQL when the connection cannot be resolved', async () => {
    const tabStore = useTabStore()
    const dsStore = useDataSourceStore()
    const tab = tabStore.createTab({
      mode: 'data',
      connectionId: 999,
      database: 'testdb',
      schemaName: 'dbo',
      title: 'user',
    })

    dsStore.dataSources = []
    // 连接列表拉回来了，但目标连接已被删除
    mocks.getDataSourceList.mockResolvedValue([])

    const wrapper = shallowMount(DataTab, {
      props: { tabId: tab.id },
      global: {
        plugins: [pinia],
        stubs: { OutputPanel: true, CellValueViewer: true, ElIcon: true, ElButton: true },
      },
    })

    await flushPromises()

    expect(mocks.runSqlForTab).not.toHaveBeenCalled()
    expect(wrapper.text()).toContain('无法确定数据库类型')
  })
})
