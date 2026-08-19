/**
 * 服务端分页（表数据 Tab）的总数与翻页回归。
 *
 * 三个修复点：
 *  1. 高水位 loadedRows —— 总数未知时从后面的页跳回第 1 页，分页器 total 不回缩；
 *  2. 翻页不打断在飞的 COUNT —— 同一查询翻页不改变总数，calculating 状态不被冲掉；
 *  3. 幻影页越界回收 —— 点到「+1」幻影页拿到空页/不满页推导出精确总数后，
 *     当前页超出真实页数时自动跳回最后一页。
 *
 * 挂载 DataTab、stub OutputPanel，与 data-tab-database-query.spec.ts 同一套路。
 */
import { shallowMount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import DataTab from '../../components/workbench/tabs/DataTab.vue'
import { useDataSourceStore } from '../../stores/datasource'
import { useTabStore } from '../../stores/tabs'
import { useUiStore } from '../../stores/ui'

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
const PAGE_SIZE = 100
const fullPage = (offset: number) => Array.from({ length: PAGE_SIZE }, (_, i) => ({ id: offset + i + 1 }))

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

describe('表数据服务端分页：总数与翻页', () => {
  let pinia: ReturnType<typeof createPinia>

  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    pinia = createPinia()
    setActivePinia(pinia)
    mocks.getDataSourceList.mockResolvedValue([])
    mocks.getTableDetail.mockResolvedValue({ columns: [] })
    // 首次加载：满页、总数未知（后端不回 totalState/totalRows 时前端也无法推导）
    mocks.runSqlForTab.mockResolvedValue({
      ok: true,
      result: {
        breadcrumb: '',
        kind: 'grid',
        viewType: 'data',
        columns: [{ prop: 'id', label: 'id' }],
        rows: fullPage(0),
        serverPaginated: true,
        paginationSql: BASE_SQL,
        totalRows: undefined,
        totalState: 'unknown',
      },
      elapsedMs: 1,
      rowCount: PAGE_SIZE,
      finishedAt: Date.now(),
    })
    // 翻页：默认满页且不带总数（保持未知）；offset 400 起返回空页（模拟幻影页之外）。
    // 必须回显 offset/limit —— 真后端一定回显，前端靠它推导"空页 = 精确总数"。
    mocks.executeSelect.mockImplementation((params: { offset?: number; limit?: number }) => Promise.resolve({
      success: true,
      sqlType: 'QUERY',
      columns: ['id'],
      data: (params.offset ?? 0) >= 400 ? [] : fullPage(params.offset ?? 0),
      offset: params.offset ?? 0,
      limit: params.limit ?? PAGE_SIZE,
    }))
    mocks.queryResultPage.mockResolvedValue({ supported: false, reason: 'unused' })
    mocks.countSqlRows.mockResolvedValue({
      success: true, totalRows: 450, totalState: 'exact', status: 'success'
    })
    mocks.countResultRows.mockResolvedValue({
      supported: true,
      result: { success: true, totalRows: 3, totalState: 'exact', status: 'success' }
    })
  })

  it('高水位：翻到第 3 页再跳回第 1 页，分页器 total 不回缩', async () => {
    // 关掉自动统计，让总数全程保持未知，隔离高水位逻辑。
    // 直接写 store：localStorage 要在 store 的异步 init 里才生效，测试里等不到。
    useUiStore().autoCalculateTotalRows = false
    const wrapper = await mountLoadedDataTab(pinia)
    const panel = wrapper.findComponent({ name: 'OutputPanel' })

    expect(panel.props('totalLabelState')).toMatchObject({ totalState: 'unknown', loadedRows: 100 })

    await panel.vm.$emit('update:page', 3)
    await flushPromises()
    expect(mocks.executeSelect).toHaveBeenLastCalledWith(expect.objectContaining({ offset: 200, limit: 100 }))
    expect(panel.props('totalLabelState')).toMatchObject({ totalState: 'unknown', loadedRows: 300 })

    await panel.vm.$emit('update:page', 1)
    await flushPromises()
    // 修复前这里会回缩成 100（当前页偏移 + 当前页行数），页码瞬间只剩 2 页
    expect(panel.props('totalLabelState')).toMatchObject({ totalState: 'unknown', loadedRows: 300 })
  })

  it('翻页不打断在飞的统计：calculating 不被冲掉，COUNT 不重复发', async () => {
    // 自动统计默认开启；让 COUNT 永远挂着，模拟大表慢统计
    mocks.countSqlRows.mockImplementation(() => new Promise(() => { /* 永不返回 */ }))
    const wrapper = await mountLoadedDataTab(pinia)
    const panel = wrapper.findComponent({ name: 'OutputPanel' })

    expect(mocks.countSqlRows).toHaveBeenCalledTimes(1)
    expect(panel.props('countingTotal')).toBe(true)

    await panel.vm.$emit('update:page', 2)
    await flushPromises()

    // 修复前：翻页 discard + 重启统计，COUNT 被反复取消重发，大表上永远跑不完
    expect(mocks.countSqlRows).toHaveBeenCalledTimes(1)
    expect(panel.props('countingTotal')).toBe(true)
    expect(panel.props('totalLabelState')).toMatchObject({ totalState: 'calculating', loadedRows: 200 })

    await panel.vm.$emit('update:page', 1)
    await flushPromises()
    expect(mocks.countSqlRows).toHaveBeenCalledTimes(1)
    expect(panel.props('totalLabelState')).toMatchObject({ totalState: 'calculating', loadedRows: 200 })
  })

  it('幻影页越界回收：点到空页推导出精确总数后自动跳回最后一页', async () => {
    useUiStore().autoCalculateTotalRows = false
    const wrapper = await mountLoadedDataTab(pinia)
    const panel = wrapper.findComponent({ name: 'OutputPanel' })

    // 第 5 页（offset 400）是幻影页之外：返回空页 → 精确总数 = 400，共 4 页
    await panel.vm.$emit('update:page', 5)
    await flushPromises()

    // 自动回收：跳到第 4 页并补取数（offset 300）
    expect(mocks.executeSelect).toHaveBeenCalledWith(expect.objectContaining({ offset: 400, limit: 100 }))
    expect(mocks.executeSelect).toHaveBeenLastCalledWith(expect.objectContaining({ offset: 300, limit: 100 }))
    expect(panel.props('page')).toBe(4)
    expect(panel.props('totalLabelState')).toMatchObject({ totalState: 'exact', totalRows: 400 })
  })

  it('统计完成时当前页越界：自动跳回最后一页并补取数', async () => {
    // 慢统计：等用户翻到后面再返回总数 250（共 3 页）
    let releaseCount: (() => void) | null = null
    mocks.countSqlRows.mockImplementation((params: { executionId?: string }) =>
      new Promise(resolve => {
        releaseCount = () => resolve({
          success: true, executionId: params.executionId, totalRows: 250, totalState: 'exact', status: 'success'
        })
      })
    )
    const wrapper = await mountLoadedDataTab(pinia)
    const panel = wrapper.findComponent({ name: 'OutputPanel' })
    expect(panel.props('countingTotal')).toBe(true)

    // 统计还在跑，用户翻到第 4 页（满页，总数仍未知，calculating 不被翻页冲掉）
    await panel.vm.$emit('update:page', 4)
    await flushPromises()
    expect(panel.props('page')).toBe(4)
    expect(panel.props('totalLabelState').totalState).toBe('calculating')

    // 统计落地：250 行只有 3 页，第 4 页越界 → 自动回收并补取第 3 页
    releaseCount!()
    await flushPromises()
    expect(panel.props('page')).toBe(3)
    expect(mocks.executeSelect).toHaveBeenLastCalledWith(expect.objectContaining({ offset: 200, limit: 100 }))
    expect(panel.props('totalLabelState')).toMatchObject({ totalState: 'exact', totalRows: 250 })
  })
})
