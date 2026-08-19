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
  executeSelect: vi.fn(),
  queryResultPage: vi.fn(),
  countSqlRows: vi.fn(),
  countResultRows: vi.fn(),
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
  executeSelect: mocks.executeSelect,
  executeSql: vi.fn(),
  queryResultPage: mocks.queryResultPage,
  // DataTab 经 useResultTotalCount 引用这三个导出，工厂 mock 必须补齐。
  countSqlRows: mocks.countSqlRows,
  countResultRows: mocks.countResultRows,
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

const BASE_SQL = 'SELECT *\nFROM `orders`'

async function mountLoadedDataTab(pinia: ReturnType<typeof createPinia>) {
  const tabStore = useTabStore()
  const dsStore = useDataSourceStore()
  const tab = tabStore.createTab({
    mode: 'data',
    connectionId: 2,
    database: 'testdb',
    title: 'orders',
  })
  dsStore.dataSources = [{
    id: 2,
    name: 'mysql-test',
    dbType: 'MYSQL',
    databaseName: 'testdb',
  }] as any

  const wrapper = shallowMount(DataTab, {
    props: { tabId: tab.id },
    global: {
      plugins: [pinia],
      stubs: { OutputPanel: true, CellValueViewer: true, ElIcon: true, ElButton: true },
    },
  })
  await flushPromises()
  return wrapper
}

describe('DataTab 数据库筛选模式接线', () => {
  let pinia: ReturnType<typeof createPinia>

  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    pinia = createPinia()
    setActivePinia(pinia)
    mocks.getDataSourceList.mockResolvedValue([])
    mocks.getTableDetail.mockResolvedValue({ columns: [] })
    mocks.runSqlForTab.mockResolvedValue({
      ok: true,
      result: {
        breadcrumb: '',
        kind: 'grid',
        viewType: 'data',
        columns: [{ prop: 'id', label: 'id' }],
        rows: [{ id: 1 }],
        serverPaginated: true,
        paginationSql: BASE_SQL,
        totalRows: undefined,
        totalState: 'unknown',
      },
      elapsedMs: 1,
      rowCount: 1,
      finishedAt: Date.now(),
    })
    mocks.executeSelect.mockResolvedValue({
      success: true,
      sqlType: 'QUERY',
      columns: ['id'],
      data: [{ id: 1 }],
    })
    mocks.queryResultPage.mockResolvedValue({
      supported: true,
      baseSql: BASE_SQL,
      previewSql: 'SELECT * FROM (SELECT * FROM `orders`) WHERE id = ?',
      result: {
        success: true,
        sqlType: 'QUERY',
        columns: ['id'],
        data: [{ id: 7 }],
      },
    })
    mocks.countSqlRows.mockResolvedValue({
      success: true, totalRows: 100, totalState: 'exact', status: 'success'
    })
    mocks.countResultRows.mockResolvedValue({
      supported: true,
      // 总数要大于测试里翻到的页码范围（100/页 翻到第 3 页），否则精确总数一落地
      // 越界回收会把页码拉回最后一页、多补一次分页查询，干扰翻页断言。
      result: { success: true, totalRows: 100000, totalState: 'exact', status: 'success' }
    })
  })

  it('queryMode 双向接线：切换数据库筛选后 OutputPanel 收到新模式', async () => {
    const wrapper = await mountLoadedDataTab(pinia)
    const panel = wrapper.findComponent({ name: 'OutputPanel' })

    // 回归点：修复前 queryMode 没传也没监听，切换后 prop 永远是 undefined。
    expect(panel.props('queryMode')).toBe('current-page')

    await panel.vm.$emit('update:queryMode', 'database')
    await flushPromises()

    expect(panel.props('queryMode')).toBe('database')
    // 只是切模式，不发数据库查询
    expect(mocks.queryResultPage).not.toHaveBeenCalled()
  })

  it('应用数据库筛选：走分层查询接口，剥掉规则 id，从第 1 页重新查', async () => {
    const wrapper = await mountLoadedDataTab(pinia)
    const panel = wrapper.findComponent({ name: 'OutputPanel' })

    await panel.vm.$emit('update:queryMode', 'database')
    await panel.vm.$emit('apply-database-query', {
      filters: [{ id: 'f1', column: 'id', operator: 'EQ', conjunction: 'AND', value: '7' }],
      sorts: [{ column: 'id', direction: 'DESC' }],
    })
    await flushPromises()

    expect(mocks.queryResultPage).toHaveBeenCalledTimes(1)
    expect(mocks.queryResultPage).toHaveBeenCalledWith(expect.objectContaining({
      dataSourceId: 2,
      databaseName: 'testdb',
      baseSql: BASE_SQL,
      columns: ['id'],
      filters: [{ column: 'id', operator: 'EQ', conjunction: 'AND', value: '7' }],
      sorts: [{ column: 'id', direction: 'DESC' }],
      offset: 0,
      limit: 100,
    }))
    expect(mocks.executeSelect).not.toHaveBeenCalled()
    // 筛选条件同步回传给 OutputPanel 的条件面板
    expect(panel.props('databaseFilters')).toEqual([
      expect.objectContaining({ column: 'id', operator: 'EQ' }),
    ])
    expect(panel.props('queryPreviewSql')).toContain('WHERE id = ?')
  })

  it('数据库模式下翻页仍走分层查询并带正确 offset', async () => {
    const wrapper = await mountLoadedDataTab(pinia)
    const panel = wrapper.findComponent({ name: 'OutputPanel' })

    await panel.vm.$emit('update:queryMode', 'database')
    await panel.vm.$emit('apply-database-query', {
      filters: [{ id: 'f1', column: 'id', operator: 'EQ', conjunction: 'AND', value: '7' }],
      sorts: [],
    })
    await flushPromises()

    await panel.vm.$emit('update:page', 3)
    await flushPromises()

    expect(mocks.queryResultPage).toHaveBeenCalledTimes(2)
    expect(mocks.queryResultPage).toHaveBeenLastCalledWith(expect.objectContaining({
      baseSql: BASE_SQL,
      filters: [{ column: 'id', operator: 'EQ', conjunction: 'AND', value: '7' }],
      offset: 200,
      limit: 100,
    }))
    expect(mocks.executeSelect).not.toHaveBeenCalled()
  })

  it('清空数据库筛选：回到当前页模式并按原始 SQL 重新取数', async () => {
    const wrapper = await mountLoadedDataTab(pinia)
    const panel = wrapper.findComponent({ name: 'OutputPanel' })

    await panel.vm.$emit('update:queryMode', 'database')
    await panel.vm.$emit('apply-database-query', { filters: [], sorts: [] })
    await flushPromises()

    await panel.vm.$emit('clear-database-query')
    await flushPromises()

    expect(panel.props('queryMode')).toBe('current-page')
    expect(panel.props('databaseFilters')).toEqual([])
    expect(mocks.executeSelect).toHaveBeenCalledWith(expect.objectContaining({
      dataSourceId: 2,
      sql: BASE_SQL,
      offset: 0,
      limit: 100,
    }))
  })

  it('数据库模式下统计总数带筛选条件，不再是未过滤的全表行数', async () => {
    const wrapper = await mountLoadedDataTab(pinia)
    const panel = wrapper.findComponent({ name: 'OutputPanel' })

    await panel.vm.$emit('update:queryMode', 'database')
    await panel.vm.$emit('apply-database-query', {
      filters: [{ id: 'f1', column: 'id', operator: 'EQ', conjunction: 'AND', value: '7' }],
      sorts: [],
    })
    await flushPromises()

    await panel.vm.$emit('count-total')
    await flushPromises()

    expect(mocks.countResultRows).toHaveBeenCalledWith(expect.objectContaining({
      dataSourceId: 2,
      baseSql: BASE_SQL,
      filters: [{ column: 'id', operator: 'EQ', conjunction: 'AND', value: '7' }],
      sorts: [],
    }), expect.anything())
  })

  it('重新加载表数据后筛选状态复位到当前页模式', async () => {
    const wrapper = await mountLoadedDataTab(pinia)
    const panel = wrapper.findComponent({ name: 'OutputPanel' })

    await panel.vm.$emit('update:queryMode', 'database')
    await panel.vm.$emit('apply-database-query', {
      filters: [{ id: 'f1', column: 'id', operator: 'EQ', conjunction: 'AND', value: '7' }],
      sorts: [],
    })
    await flushPromises()

    await panel.vm.$emit('refresh')
    await flushPromises()

    expect(mocks.runSqlForTab).toHaveBeenCalledTimes(2)
    // 刷新期间 status 经历 loading → loaded，OutputPanel 是重建的新实例，要重新查找。
    const reloadedPanel = wrapper.findComponent({ name: 'OutputPanel' })
    expect(reloadedPanel.props('queryMode')).toBe('current-page')
    expect(reloadedPanel.props('databaseFilters')).toEqual([])
  })
})
