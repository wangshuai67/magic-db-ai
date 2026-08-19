import { shallowMount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import DataTab from '../../components/workbench/tabs/DataTab.vue'
import { useDataSourceStore } from '../../stores/datasource'
import { useTabStore } from '../../stores/tabs'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '../../..')
const read = (relativePath: string) => readFileSync(resolve(root, relativePath), 'utf8')

const mocks = vi.hoisted(() => ({
  getDataSourceList: vi.fn(),
  runSqlForTab: vi.fn(),
  getTableDetail: vi.fn(),
  executeWithSnapshot: vi.fn(),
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
  executeWithSnapshot: mocks.executeWithSnapshot,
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

describe('DataTab 结果集 AI 问数', () => {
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
        columns: [{ name: 'id' }],
        rows: [{ id: 1 }],
      },
      elapsedMs: 1,
      rowCount: 1,
      finishedAt: Date.now(),
    })
  })

  it('把 resultAiQuestionHandler 传给 OutputPanel，抽屉提交不再无人接收', async () => {
    const wrapper = await mountLoadedDataTab(pinia)
    const panel = wrapper.findComponent({ name: 'OutputPanel' })

    expect(panel.exists()).toBe(true)
    expect(typeof panel.props('resultAiQuestionHandler')).toBe('function')
  })

  it('提交后调用 executeWithSnapshot，把问题合并进冻结快照并返回回答', async () => {
    mocks.executeWithSnapshot.mockResolvedValue({ answer: '共 1 行数据' })

    const wrapper = await mountLoadedDataTab(pinia)
    const panel = wrapper.findComponent({ name: 'OutputPanel' })
    const handler = panel.props('resultAiQuestionHandler') as (p: any) => Promise<string>

    const answer = await handler({
      question: '这批数据有多少行',
      context: { dbType: 'MYSQL', rowCount: 1 },
    })
    await flushPromises()

    expect(answer).toBe('共 1 行数据')
    expect(mocks.executeWithSnapshot).toHaveBeenCalledTimes(1)
    expect(mocks.executeWithSnapshot).toHaveBeenCalledWith(expect.objectContaining({
      dbType: 'MYSQL',
      rowCount: 1,
      question: '这批数据有多少行',
    }))
  })

  it('AI 报错时不吞掉异常，由 OutputPanel 写回对应目标', async () => {
    mocks.executeWithSnapshot.mockRejectedValue(new Error('网关超时'))

    const wrapper = await mountLoadedDataTab(pinia)
    const panel = wrapper.findComponent({ name: 'OutputPanel' })
    const handler = panel.props('resultAiQuestionHandler') as (p: any) => Promise<string>

    await expect(handler({ question: '汇总一下', context: {} })).rejects.toThrow('网关超时')
    await flushPromises()
  })

  it('打开 AI SQL 时使用提交时的连接、库和 schema', async () => {
    const wrapper = await mountLoadedDataTab(pinia)
    const panel = wrapper.findComponent({ name: 'OutputPanel' })
    panel.vm.$emit('open-sql', 'SELECT * FROM archived_orders', {
      dataSourceId: 9,
      databaseName: 'archive',
      schemaName: 'history'
    })
    await flushPromises()

    const opened = useTabStore().tabs.at(-1)
    expect(opened).toMatchObject({
      mode: 'query',
      title: 'AI SQL',
      sql: 'SELECT * FROM archived_orders',
      connectionId: 9,
      database: 'archive',
      schemaName: 'history'
    })
  })
})

describe('AI 问数事件链路的静态约束', () => {
  it('OutputPanel 监听抽屉的 result-ai-submit（不是原生 submit）', () => {
    const outputPanel = read('src/components/workbench/OutputPanel.vue')
    expect(outputPanel).toContain('@result-ai-submit="onResultAiSubmit"')
    expect(outputPanel).not.toContain('@submit="onResultAiSubmit"')
  })

  it('每个渲染带 AI 问数工具栏的 OutputPanel 的宿主都接上了 handler 或 ai-question', () => {
    const dataTab = read('src/components/workbench/tabs/DataTab.vue')
    const workbench = read('src/views/WorkbenchView.vue')

    expect(dataTab).toContain(':result-ai-question-handler="handleAiQuestion"')
    expect(dataTab).toContain('@ai-question="handleAiQuestion"')
    expect(workbench).toContain(':result-ai-question-handler="handleAiQuestionFromOutput"')
    expect(workbench).toContain('@ai-question="handleAiQuestionFromOutput"')
  })

  it('不再残留 AI 问数诊断日志', () => {
    expect(read('src/components/workbench/ResultAiDrawer.vue')).not.toContain('AI问数诊断')
    expect(read('src/components/workbench/OutputPanel.vue')).not.toContain('AI问数诊断')
    expect(read('src/views/WorkbenchView.vue')).not.toContain('AI问数诊断')
    expect(read('src/components/workbench/tabs/DataTab.vue')).not.toContain('AI问数诊断')
  })
})
