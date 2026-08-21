import { readFileSync } from 'node:fs'
import { beforeEach, describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useTabStore } from '../../stores/tabs'
import type { WorkbenchBrowserResult } from '../../types/workbench'
import {
  DEFAULT_MAX_RESULT_RUNS,
  buildSqlPreview,
  isResultRunEvictable,
  selectEvictableResultRunIds
} from '../../utils/workbench/resultRuns'
import type { QueryResultRun } from '../../types/workbench'

function result(label: string, rows: Record<string, unknown>[] = [{ id: 1 }]): WorkbenchBrowserResult {
  return {
    breadcrumb: label,
    kind: 'grid',
    viewType: 'data',
    columns: [{ prop: 'id', label: 'id' }],
    rows
  }
}

/** 造一个最小的归档运行，只填 LRU 判定需要的字段 */
function run(id: string, patch: Partial<QueryResultRun> = {}): QueryResultRun {
  return {
    id,
    sequence: Number(id.replace(/\D/g, '')) || 1,
    title: `结果 ${id}`,
    sql: 'SELECT 1',
    sqlPreview: 'SELECT 1',
    startedAt: Number(id.replace(/\D/g, '')) || 1,
    status: 'success',
    resultSets: [],
    activeResultSetIndex: 0,
    executionMessages: [],
    ...patch
  }
}

describe('结果运行标签（resultRuns）', () => {
  beforeEach(() => {
    localStorage.clear()
    setActivePinia(createPinia())
  })

  it('普通执行替换当前结果运行，不新增标签', () => {
    const store = useTabStore()
    const tabId = store.activeTab!.id

    const first = store.beginResultRun(tabId, { sql: 'SELECT 1', executionId: 'e1' })!
    store.finishResultRun(tabId, first.id, { status: 'success', result: result('第一次'), executionId: 'e1' })
    expect(store.activeTab!.resultRuns).toHaveLength(1)

    const second = store.beginResultRun(tabId, { sql: 'SELECT 2', executionId: 'e2' })!
    // 同一个标签在刷新：id / 序号 / 标题都不变
    expect(second.id).toBe(first.id)
    expect(second.title).toBe(first.title)
    expect(second.status).toBe('running')
    expect(store.activeTab!.resultRuns).toHaveLength(1)

    store.finishResultRun(tabId, second.id, { status: 'success', result: result('第二次'), executionId: 'e2' })
    expect(store.activeTab!.resultRuns).toHaveLength(1)
    expect(store.activeTab!.resultState.breadcrumb).toBe('第二次')
  })

  it('在新结果标签执行保留旧运行的数据', () => {
    const store = useTabStore()
    const tabId = store.activeTab!.id

    const first = store.beginResultRun(tabId, { sql: 'SELECT 1', executionId: 'e1' })!
    store.finishResultRun(tabId, first.id, { status: 'success', result: result('旧结果'), executionId: 'e1' })

    const second = store.beginResultRun(tabId, { sql: 'SELECT 2', executionId: 'e2', newTab: true })!
    expect(second.id).not.toBe(first.id)
    expect(store.activeTab!.resultRuns).toHaveLength(2)
    expect(store.activeTab!.activeResultRunId).toBe(second.id)
    store.finishResultRun(tabId, second.id, { status: 'success', result: result('新结果'), executionId: 'e2' })

    // 旧运行的数据还在归档里，切回去就能恢复
    expect(store.activeTab!.resultRuns[0].result?.breadcrumb).toBe('旧结果')
    expect(store.activeTab!.resultState.breadcrumb).toBe('新结果')

    store.setActiveResultRun(tabId, first.id)
    expect(store.activeTab!.resultState.breadcrumb).toBe('旧结果')
  })

  it('新标签执行途中切回旧结果，结果回来不写坏旧运行', () => {
    const store = useTabStore()
    const tabId = store.activeTab!.id

    const first = store.beginResultRun(tabId, { sql: 'SELECT 1', executionId: 'e1' })!
    store.finishResultRun(tabId, first.id, { status: 'success', result: result('旧结果'), executionId: 'e1' })

    // 「在新结果标签执行」：run2 开始执行后用户切回旧结果标签边看边等
    const second = store.beginResultRun(tabId, { sql: 'SELECT 2', executionId: 'e2', newTab: true })!
    store.setActiveResultRun(tabId, first.id)

    // run2 的结果回来了：必须写进 run2 的归档，不能盖掉用户正在看的旧结果
    store.updateTabResult(tabId, result('新结果'), undefined, undefined, second.id)
    const tab = store.activeTab!
    expect(tab.resultRuns.find(r => r.id === first.id)?.result?.breadcrumb).toBe('旧结果')
    expect(tab.resultRuns.find(r => r.id === second.id)?.result?.breadcrumb).toBe('新结果')
    expect(tab.resultState.breadcrumb).toBe('旧结果')

    // 多结果集场景同理：归档更新，扁平字段不动
    store.updateTabResult(tabId, result('新结果-集1'), [result('新结果-集1'), result('新结果-集2')], undefined, second.id)
    const run2 = store.activeTab!.resultRuns.find(r => r.id === second.id)!
    expect(run2.resultSets).toHaveLength(2)
    expect(run2.activeResultSetIndex).toBe(0)
    expect(store.activeTab!.resultState.breadcrumb).toBe('旧结果')
    expect(store.activeTab!.resultSets).toHaveLength(0)

    // 切到 run2 后能看到新结果
    store.setActiveResultRun(tabId, second.id)
    expect(store.activeTab!.resultState.breadcrumb).toBe('新结果-集1')
  })

  it('后台运行收尾保留自己的结果，不回读前台的 resultState', () => {
    const store = useTabStore()
    const tabId = store.activeTab!.id

    const first = store.beginResultRun(tabId, { sql: 'SELECT 1', executionId: 'e1' })!
    store.finishResultRun(tabId, first.id, { status: 'success', result: result('旧结果'), executionId: 'e1' })

    const second = store.beginResultRun(tabId, { sql: 'SELECT 2', executionId: 'e2', newTab: true })!
    store.setActiveResultRun(tabId, first.id)

    // WorkbenchView 的成功路径就是这两步：先 updateTabResult 落归档，再 finishResultRun 补终态。
    // 第二步不能带 result —— 后台运行时 tab.resultState 还是前台那份。
    store.updateTabResult(tabId, result('新结果'), undefined, undefined, second.id)
    expect(store.finishResultRun(tabId, second.id, {
      status: 'success', preservePayload: true, rowCount: 7, elapsedMs: 12, executionId: 'e2'
    })).toBe(true)

    const run2 = store.activeTab!.resultRuns.find(r => r.id === second.id)!
    expect(run2.result?.breadcrumb).toBe('新结果')
    expect(run2.status).toBe('success')
    expect(run2.rowCount).toBe(7)
    // 前台仍然是用户正在看的旧结果
    expect(store.activeTab!.resultState.breadcrumb).toBe('旧结果')
    expect(store.activeTab!.resultRuns.find(r => r.id === first.id)?.result?.breadcrumb).toBe('旧结果')
  })

  it('指定 runId 且该运行在前台时，扁平字段同步刷新（与旧行为一致）', () => {
    const store = useTabStore()
    const tabId = store.activeTab!.id

    const first = store.beginResultRun(tabId, { sql: 'SELECT 1', executionId: 'e1' })!
    store.finishResultRun(tabId, first.id, { status: 'success', result: result('旧结果'), executionId: 'e1' })
    const second = store.beginResultRun(tabId, { sql: 'SELECT 2', executionId: 'e2', newTab: true })!

    // 用户没有切走：run2 就是前台运行，结果要照常显示
    store.updateTabResult(tabId, result('新结果'), undefined, undefined, second.id)
    expect(store.activeTab!.resultState.breadcrumb).toBe('新结果')
    expect(store.activeTab!.resultRuns.find(r => r.id === second.id)?.result?.breadcrumb).toBe('新结果')
  })

  it('失败与取消只改状态，不删除已归档的结果', () => {
    const store = useTabStore()
    const tabId = store.activeTab!.id

    const first = store.beginResultRun(tabId, { sql: 'SELECT 1', executionId: 'e1' })!
    store.finishResultRun(tabId, first.id, { status: 'success', result: result('可用结果'), executionId: 'e1' })

    // 原地重跑失败：结果区继续显示上一次的数据
    const retry = store.beginResultRun(tabId, { sql: 'SELECT bad', executionId: 'e2' })!
    store.finishResultRun(tabId, retry.id, {
      status: 'error', error: '语法错误', preservePayload: true, executionId: 'e2'
    })
    expect(store.activeTab!.resultRuns[0].status).toBe('error')
    expect(store.activeTab!.resultRuns[0].result?.breadcrumb).toBe('可用结果')
    expect(store.activeTab!.resultState.breadcrumb).toBe('可用结果')

    // 取消同理
    const cancelled = store.beginResultRun(tabId, { sql: 'SELECT slow', executionId: 'e3' })!
    store.finishResultRun(tabId, cancelled.id, { status: 'cancelled', preservePayload: true, executionId: 'e3' })
    expect(store.activeTab!.resultRuns[0].status).toBe('cancelled')
    expect(store.activeTab!.resultRuns[0].result?.breadcrumb).toBe('可用结果')
    expect(store.activeTab!.resultState.breadcrumb).toBe('可用结果')
  })

  it('多语句的结果 1/2/3 切换仍在同一个结果运行内部', () => {
    const store = useTabStore()
    const tabId = store.activeTab!.id

    const batch = store.beginResultRun(tabId, { sql: 'SELECT 1; SELECT 2;', executionId: 'e1' })!
    store.finishResultRun(tabId, batch.id, {
      status: 'success',
      resultSets: [result('语句一'), result('语句二')],
      executionId: 'e1'
    })
    expect(store.activeTab!.resultRuns).toHaveLength(1)
    expect(store.activeTab!.resultState.breadcrumb).toBe('语句一')

    store.setActiveResultSetIndex(tabId, 1)
    // 没有新建运行，只是同一个运行内部换了展示的结果集
    expect(store.activeTab!.resultRuns).toHaveLength(1)
    expect(store.activeTab!.activeResultSetIndex).toBe(1)
    expect(store.activeTab!.resultState.breadcrumb).toBe('语句二')
    expect(store.activeTab!.resultRuns[0].activeResultSetIndex).toBe(1)
    // 换结果集要把分页/搜索/排序归位，否则第 2 个结果会带着第 1 个的第 3 页
    expect(store.activeTab!.resultPage).toBe(1)
    expect(store.activeTab!.resultSearch).toBe('')
    expect(store.activeTab!.resultSort).toBeNull()
  })

  it('分页或数据库规则更新同步写回活动运行，切换后恢复各自查询上下文', () => {
    const store = useTabStore()
    const tabId = store.activeTab!.id

    const first = store.beginResultRun(tabId, { sql: 'SELECT id FROM a', executionId: 'e1' })!
    store.finishResultRun(tabId, first.id, {
      status: 'success',
      executionId: 'e1',
      result: {
        ...result('A'),
        serverPaginated: true,
        paginationSql: 'SELECT id FROM a',
        queryContext: {
          mode: 'current-page',
          baseSql: 'SELECT id FROM a',
          filters: [],
          sorts: [],
          supported: true
        }
      }
    })

    store.updateTabResult(tabId, {
      ...store.activeTab!.resultState,
      rows: [{ id: 2 }],
      queryContext: {
        mode: 'database',
        baseSql: 'SELECT id FROM a',
        filters: [{ id: 'f1', column: 'id', operator: 'GT', conjunction: 'AND', value: 1 }],
        sorts: [{ column: 'id', direction: 'DESC' }],
        filteredSql: 'SELECT * FROM (SELECT id FROM a) magic_result WHERE id > ?',
        previewSql: 'SELECT * FROM (SELECT id FROM a) magic_result WHERE id > ? LIMIT ? OFFSET ?',
        supported: true
      }
    })

    const second = store.beginResultRun(tabId, { sql: 'SELECT id FROM b', executionId: 'e2', newTab: true })!
    store.finishResultRun(tabId, second.id, {
      status: 'success',
      executionId: 'e2',
      result: {
        ...result('B'),
        queryContext: { mode: 'current-page', baseSql: 'SELECT id FROM b', filters: [], sorts: [] }
      }
    })

    store.setActiveResultRun(tabId, first.id)
    expect(store.activeTab!.resultState.rows).toEqual([{ id: 2 }])
    expect(store.activeTab!.resultState.queryContext?.mode).toBe('database')
    expect(store.activeTab!.resultState.queryContext?.filters[0].value).toBe(1)
    expect(store.activeTab!.resultState.queryContext?.previewSql).toContain('?')

    store.setActiveResultRun(tabId, second.id)
    expect(store.activeTab!.resultState.queryContext?.baseSql).toBe('SELECT id FROM b')
  })

  it('切换运行还原各自的分页、搜索、排序、视图模式与输出页签', () => {
    const store = useTabStore()
    const tabId = store.activeTab!.id

    const first = store.beginResultRun(tabId, { sql: 'SELECT id FROM a', executionId: 'e1' })!
    store.finishResultRun(tabId, first.id, { status: 'success', result: result('A'), executionId: 'e1' })
    store.updateTabResultUi(tabId, {
      resultPage: 3,
      resultPageSize: 200,
      resultSearch: 'abc',
      resultSort: { prop: 'id', order: 'descending' },
      activeResultTab: 'messages',
      dataViewMode: 'json',
      showDataTab: true,
      showTableListTab: false
    })

    const second = store.beginResultRun(tabId, { sql: 'SELECT id FROM b', executionId: 'e2', newTab: true })!
    store.finishResultRun(tabId, second.id, { status: 'success', result: result('B'), executionId: 'e2' })
    // 新运行从干净状态开始，不继承上一个运行的第 3 页与搜索词
    expect(store.activeTab!.resultPage).toBe(1)
    expect(store.activeTab!.resultSearch).toBe('')
    store.updateTabResultUi(tabId, { resultPage: 2, dataViewMode: 'grid', activeResultTab: 'data' })

    store.setActiveResultRun(tabId, first.id)
    expect(store.activeTab!.resultState.breadcrumb).toBe('A')
    expect(store.activeTab!.resultPage).toBe(3)
    expect(store.activeTab!.resultPageSize).toBe(200)
    expect(store.activeTab!.resultSearch).toBe('abc')
    expect(store.activeTab!.resultSort).toEqual({ prop: 'id', order: 'descending' })
    expect(store.activeTab!.activeResultTab).toBe('messages')
    expect(store.activeTab!.dataViewMode).toBe('json')
    expect(store.activeTab!.showTableListTab).toBe(false)

    store.setActiveResultRun(tabId, second.id)
    expect(store.activeTab!.resultState.breadcrumb).toBe('B')
    expect(store.activeTab!.resultPage).toBe(2)
    expect(store.activeTab!.resultSearch).toBe('')
    expect(store.activeTab!.dataViewMode).toBe('grid')
    expect(store.activeTab!.activeResultTab).toBe('data')
  })

  it('超时收尾只改状态，不删除已归档的结果', () => {
    const store = useTabStore()
    const tabId = store.activeTab!.id

    const first = store.beginResultRun(tabId, { sql: 'SELECT 1', executionId: 'e1' })!
    store.finishResultRun(tabId, first.id, { status: 'success', result: result('可用结果'), executionId: 'e1' })

    const slow = store.beginResultRun(tabId, { sql: 'SELECT SLEEP(99)', executionId: 'e2' })!
    store.finishResultRun(tabId, slow.id, {
      status: 'timed_out', error: '查询超时（30 秒）', preservePayload: true, executionId: 'e2'
    })
    expect(store.activeTab!.resultRuns[0].status).toBe('timed_out')
    expect(store.activeTab!.resultRuns[0].error).toContain('超时')
    expect(store.activeTab!.resultRuns[0].result?.breadcrumb).toBe('可用结果')
    expect(store.activeTab!.resultState.breadcrumb).toBe('可用结果')
  })

  it('关闭活动结果标签后选中相邻的结果，运行中的不能关闭', () => {
    const store = useTabStore()
    const tabId = store.activeTab!.id

    const a = store.beginResultRun(tabId, { sql: 'SELECT 1', executionId: 'e1' })!
    store.finishResultRun(tabId, a.id, { status: 'success', result: result('A'), executionId: 'e1' })
    const b = store.beginResultRun(tabId, { sql: 'SELECT 2', executionId: 'e2', newTab: true })!
    store.finishResultRun(tabId, b.id, { status: 'success', result: result('B'), executionId: 'e2' })
    const c = store.beginResultRun(tabId, { sql: 'SELECT 3', executionId: 'e3', newTab: true })!
    store.finishResultRun(tabId, c.id, { status: 'success', result: result('C'), executionId: 'e3' })

    // 关掉中间的活动标签，选相邻的（原位置被后一个补上）
    store.setActiveResultRun(tabId, b.id)
    expect(store.removeResultRun(tabId, b.id)).toBe(true)
    expect(store.activeTab!.activeResultRunId).toBe(c.id)
    expect(store.activeTab!.resultState.breadcrumb).toBe('C')

    // 关掉末尾的活动标签，回落到前一个
    expect(store.removeResultRun(tabId, c.id)).toBe(true)
    expect(store.activeTab!.activeResultRunId).toBe(a.id)
    expect(store.activeTab!.resultState.breadcrumb).toBe('A')

    // 运行中的不能关
    const running = store.beginResultRun(tabId, { sql: 'SELECT 4', executionId: 'e4', newTab: true })!
    expect(store.removeResultRun(tabId, running.id)).toBe(false)
    expect(store.activeTab!.resultRuns.some(r => r.id === running.id)).toBe(true)
  })

  it('LRU 不清理活动、运行中与编辑中的结果', () => {
    const store = useTabStore()
    const tabId = store.activeTab!.id
    store.setMaxResultRuns(2)

    const ids: string[] = []
    for (let i = 1; i <= 4; i++) {
      const r = store.beginResultRun(tabId, { sql: `SELECT ${i}`, executionId: `e${i}`, newTab: true })!
      store.finishResultRun(tabId, r.id, { status: 'success', result: result(`R${i}`), executionId: `e${i}` })
      ids.push(r.id)
    }
    // 上限 2：最旧的两个被淘汰，活动的（最后一个）必然还在
    expect(store.activeTab!.resultRuns).toHaveLength(2)
    expect(store.activeTab!.resultRuns.map(r => r.id)).toEqual([ids[2], ids[3]])
    expect(store.activeTab!.activeResultRunId).toBe(ids[3])

    // 纯函数层面：活动 / 运行中 / 固定 / 忙碌都不可淘汰
    expect(isResultRunEvictable(run('1'), { activeRunId: '1' })).toBe(false)
    expect(isResultRunEvictable(run('2', { status: 'running' }), { activeRunId: '9' })).toBe(false)
    expect(isResultRunEvictable(run('3', { pinned: true }), { activeRunId: '9' })).toBe(false)
    expect(isResultRunEvictable(run('4', { busy: true }), { activeRunId: '9' })).toBe(false)
    expect(isResultRunEvictable(run('5'), { activeRunId: '9' })).toBe(true)

    // 受保护的运行占着额度也不会被挑走，最旧的可淘汰项优先
    const runs = [run('1', { busy: true }), run('2'), run('3', { status: 'running' }), run('4')]
    expect(selectEvictableResultRunIds(runs, 2, { activeRunId: '4' })).toEqual(['2'])
  })

  it('旧 execution 的响应不能更新其他 resultRun', () => {
    const store = useTabStore()
    const tabId = store.activeTab!.id

    const first = store.beginResultRun(tabId, { sql: 'SELECT 1', executionId: 'old' })!
    // 用户取消后重跑，同一个标签换了 executionId
    const rerun = store.beginResultRun(tabId, { sql: 'SELECT 1', executionId: 'new' })!
    expect(rerun.id).toBe(first.id)

    // 迟到的旧响应必须被丢弃
    expect(store.finishResultRun(tabId, first.id, {
      status: 'success', result: result('迟到的旧结果'), executionId: 'old'
    })).toBe(false)
    expect(store.activeTab!.resultRuns[0].status).toBe('running')
    expect(store.activeTab!.resultState.breadcrumb).not.toBe('迟到的旧结果')

    // 新响应正常落地
    expect(store.finishResultRun(tabId, first.id, {
      status: 'success', result: result('新结果'), executionId: 'new'
    })).toBe(true)
    expect(store.activeTab!.resultState.breadcrumb).toBe('新结果')

    // 运行已被关闭时整条丢弃
    expect(store.finishResultRun(tabId, 'gone-run', { status: 'success', result: result('孤儿') })).toBe(false)
  })

  it('关闭其他 / 关闭右侧保留运行中与固定的结果', () => {
    const store = useTabStore()
    const tabId = store.activeTab!.id

    const made: string[] = []
    for (let i = 1; i <= 4; i++) {
      const r = store.beginResultRun(tabId, { sql: `SELECT ${i}`, executionId: `e${i}`, newTab: true })!
      store.finishResultRun(tabId, r.id, { status: 'success', result: result(`R${i}`), executionId: `e${i}` })
      made.push(r.id)
    }
    store.toggleResultRunPinned(tabId, made[0])

    store.removeRightResultRuns(tabId, made[1])
    expect(store.activeTab!.resultRuns.map(r => r.id)).toEqual([made[0], made[1]])

    store.removeOtherResultRuns(tabId, made[1])
    // 固定的运行不跟着关
    expect(store.activeTab!.resultRuns.map(r => r.id)).toEqual([made[0], made[1]])
    expect(store.activeTab!.activeResultRunId).toBe(made[1])
  })

  it('SQL 摘要不换行且长语句截断，标签 tooltip 不含连接串', () => {
    expect(buildSqlPreview('SELECT\n  a,\n  b\nFROM t')).toBe('SELECT a, b FROM t')
    const long = buildSqlPreview('SELECT ' + 'x'.repeat(400))
    expect(long.length).toBeLessThanOrEqual(121)
    expect(long.endsWith('…')).toBe(true)

    const source = readFileSync('src/components/workbench/OutputPanel.vue', 'utf8')
    const tooltip = source.match(/function resultRunTooltip[\s\S]*?\n}/)?.[0] ?? ''
    expect(tooltip).toBeTruthy()
    expect(tooltip).toContain('run.sqlPreview')
    expect(tooltip).not.toMatch(/jdbc|password|token/i)
  })

  it('结果运行归档只在内存里，不写入持久化快照', () => {
    const store = useTabStore()
    const tabId = store.activeTab!.id
    const r = store.beginResultRun(tabId, { sql: 'SELECT secret_col FROM t', executionId: 'e1' })!
    store.finishResultRun(tabId, r.id, { status: 'success', result: result('R'), executionId: 'e1' })

    store.persistToLocalStorage()
    const raw = localStorage.getItem('workbench.tabs') || ''
    expect(raw).toContain('"version":4')
    expect(raw).not.toContain('resultRuns')
    // SQL 全文本身仍按既有行为持久化，但结果集与归档不落盘
    expect(raw).not.toContain('"result"')
    expect(raw).not.toContain('"resultState"')
  })

  it('默认上限是一个可见但有界的数量', () => {
    expect(DEFAULT_MAX_RESULT_RUNS).toBeGreaterThanOrEqual(2)
    expect(DEFAULT_MAX_RESULT_RUNS).toBeLessThanOrEqual(10)
  })
})
