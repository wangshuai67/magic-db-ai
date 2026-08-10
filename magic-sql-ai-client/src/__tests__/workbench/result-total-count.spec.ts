/**
 * 结果集总数异步统计。
 *
 * 覆盖实施指导 §6.5 的七条验收：慢 COUNT 不阻塞第一页、不完整页免费推导精确总数、
 * COUNT 失败不清空结果、旧 COUNT 不覆盖新 SQL 的总数、COUNT 可独立取消、
 * 关闭 Tab 后不再更新 UI、`totalRows = 0` 与"未知"严格区分。
 */
import { describe, expect, it, vi } from 'vitest'
import {
  exactTotalFromPage,
  formatTotalLabel,
  isStaleCount,
  isTotalKnown,
  paginationTotal,
  resolveCountResult,
  resolvePageTotal,
  shouldRequestCount
} from '../../utils/workbench/resultTotal'
import { useResultTotalCount, type TotalPatch } from '../../composables/useResultTotalCount'
import { runSqlForTab } from '../../utils/workbench/sqlRunner'
import { executeSelect, type SqlCountResult, type SqlResult, type TotalState } from '../../api/sql'

vi.mock('../../api/sql', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/sql')>()
  return { ...actual, executeSelect: vi.fn(), executeSql: vi.fn(), countSqlRows: vi.fn(), cancelSqlExecution: vi.fn() }
})

const mockedExecuteSelect = vi.mocked(executeSelect)

function pageRes(partial: Partial<SqlResult>): SqlResult {
  return {
    success: true,
    sqlType: 'QUERY',
    columns: ['id'],
    data: [],
    ...partial
  } as SqlResult
}

function countRes(partial: Partial<SqlCountResult>): SqlCountResult {
  return { success: true, executionId: 'count-1', ...partial } as SqlCountResult
}

/**
 * 造一个会回显 executionId 的统计 mock。
 *
 * 真服务端一定回显请求里的 executionId，前端也是靠它判断响应是否过期；mock 里
 * 写死一个 ID 会让所有响应都被当成过期的，测不到真实路径。
 */
function echoingCount(partial: Partial<SqlCountResult>) {
  return vi.fn().mockImplementation(async (params: { executionId?: string }) =>
    countRes({ executionId: params.executionId, ...partial })
  )
}

/** 一个最小的结果状态壳子，模拟组件里的 resultState。 */
function makeHarness(init: {
  totalState?: TotalState
  totalRows?: number
  sql?: string
  auto?: boolean
  current?: boolean
}) {
  const state: {
    totalRows?: number
    totalState: TotalState
    countFailed?: boolean
    countExecutionId?: string
    rows: number[]
  } = {
    totalRows: init.totalRows,
    totalState: init.totalState ?? 'unknown',
    rows: [1, 2, 3]
  }
  let current = init.current ?? true
  const patches: TotalPatch[] = []
  return {
    state,
    patches,
    setCurrent: (v: boolean) => { current = v },
    build: (deps: Parameters<typeof useResultTotalCount>[0]['deps']) => useResultTotalCount({
      buildRequest: () => ({ dataSourceId: 1, sql: init.sql ?? 'SELECT * FROM t' }),
      currentTotalState: () => state.totalState,
      applyTotal: patch => {
        patches.push(patch)
        Object.assign(state, patch)
      },
      isStillCurrent: () => current,
      autoEnabled: () => init.auto ?? true,
      deps
    })
  }
}

describe('总数状态判定', () => {
  it('totalRows = 0 与"总数未知"严格区分：空表的总数就是 0', () => {
    const empty = resolvePageTotal({ totalRows: 0, totalState: 'exact', offset: 0, limit: 100 }, 0)
    expect(empty.totalRows).toBe(0)
    expect(empty.totalState).toBe('exact')
    expect(isTotalKnown(empty.totalState)).toBe(true)
    expect(formatTotalLabel({ ...empty, loadedRows: 0 })).toBe('共 0 行')

    const unknown = resolvePageTotal({ totalRows: null as unknown as undefined, totalState: 'unknown', offset: 0, limit: 100 }, 100)
    expect(unknown.totalRows).toBeUndefined()
    expect(unknown.totalState).toBe('unknown')
    expect(isTotalKnown(unknown.totalState)).toBe(false)
    // 未知不能显示成"共 0 行"
    expect(formatTotalLabel({ ...unknown, loadedRows: 100 })).toBe('已加载 100 行，总数未知')
  })

  it('不完整页直接推导精确总数，不需要 COUNT', () => {
    // 第一页取 100 行只回来 37 行，说明后面没有了
    expect(exactTotalFromPage(37, 100, 0)).toBe(37)
    // 第三页：偏移量要算进去
    expect(exactTotalFromPage(20, 100, 200)).toBe(220)
    // 装满一页无法判断
    expect(exactTotalFromPage(100, 100, 0)).toBeUndefined()

    const resolved = resolvePageTotal({ totalRows: undefined, totalState: 'unknown', offset: 200, limit: 100 }, 20)
    expect(resolved).toEqual({ totalRows: undefined, totalState: 'unknown' })

    // 后端没给 totalState 时前端自己推导
    const derived = resolvePageTotal({ totalRows: undefined, totalState: undefined, offset: 200, limit: 100 }, 20)
    expect(derived).toEqual({ totalRows: 220, totalState: 'exact' })
  })

  it('总数未知时分页器 total 多报一行，保证"下一页"可点', () => {
    expect(paginationTotal({ totalState: 'unknown', loadedRows: 100 })).toBe(101)
    expect(paginationTotal({ totalState: 'calculating', loadedRows: 200 })).toBe(201)
    expect(paginationTotal({ totalState: 'exact', totalRows: 1283491, loadedRows: 100 })).toBe(1283491)
    // 空表：精确的 0 就该是 0，不能多报
    expect(paginationTotal({ totalState: 'exact', totalRows: 0, loadedRows: 0 })).toBe(0)
  })

  it('四种页脚文案与实施指导一致', () => {
    expect(formatTotalLabel({ totalState: 'unknown', loadedRows: 100 })).toBe('已加载 100 行，总数未知')
    expect(formatTotalLabel({ totalState: 'calculating', loadedRows: 100 })).toBe('已加载 100 行，正在统计总数…')
    expect(formatTotalLabel({ totalState: 'exact', totalRows: 1283491, loadedRows: 100 })).toBe('共 1,283,491 行')
    expect(formatTotalLabel({ totalState: 'estimated', totalRows: 100000, loadedRows: 100 })).toBe('共 100,000+ 行')
    expect(formatTotalLabel({ totalState: 'unknown', loadedRows: 100, countFailed: true })).toBe('已加载 100 行，统计失败')
    // 单位跟着结果类型走
    expect(formatTotalLabel({ totalState: 'exact', totalRows: 12, loadedRows: 12 }, '条文档')).toBe('共 12 条文档')
  })

  it('只在总数确实未知时才发统计请求', () => {
    expect(shouldRequestCount({ totalState: 'unknown' }, { auto: true })).toBe(true)
    expect(shouldRequestCount({ totalState: 'unknown' }, { auto: false })).toBe(false)
    // 手动点"统计总数"绕过自动开关
    expect(shouldRequestCount({ totalState: 'unknown' }, { auto: false, manual: true })).toBe(true)
    // 已经精确（含从不完整页推导出来的）就不必再统计
    expect(shouldRequestCount({ totalState: 'exact' }, { auto: true, manual: true })).toBe(false)
    expect(shouldRequestCount({ totalState: 'estimated' }, { auto: true, manual: true })).toBe(false)
    // 正在统计不要重复发
    expect(shouldRequestCount({ totalState: 'calculating' }, { auto: true, manual: true })).toBe(false)
  })

  it('统计取消不算失败，不显示"统计失败，点击重试"', () => {
    expect(resolveCountResult(countRes({ success: false, status: 'cancelled' })))
      .toEqual({ totalRows: undefined, totalState: 'unknown', failed: false })
    expect(resolveCountResult(countRes({ success: false, status: 'error' })))
      .toEqual({ totalRows: undefined, totalState: 'unknown', failed: true })
    expect(resolveCountResult(countRes({ success: true, totalRows: 0, totalState: 'exact' })))
      .toEqual({ totalRows: 0, totalState: 'exact', failed: false })
    expect(resolveCountResult(countRes({ success: true, totalRows: 100000, totalState: 'estimated' })))
      .toEqual({ totalRows: 100000, totalState: 'estimated', failed: false })
  })

  it('executionId 不一致的统计响应判为过期', () => {
    expect(isStaleCount('count-1', { executionId: 'count-1' })).toBe(false)
    expect(isStaleCount('count-1', { executionId: 'count-2' })).toBe(true)
    // 已经没有在飞的统计，任何响应都是过期的
    expect(isStaleCount(null, { executionId: 'count-1' })).toBe(true)
    // 老服务端不回显 executionId 时保持兼容
    expect(isStaleCount('count-1', { executionId: undefined })).toBe(false)
  })
})

describe('第一页不等 COUNT', () => {
  it('慢 COUNT 不阻塞第一页：总数为空也照样渲染成分页结果', async () => {
    mockedExecuteSelect.mockResolvedValueOnce(pageRes({
      columns: ['id'],
      data: Array.from({ length: 100 }, (_, i) => ({ id: i })),
      rowCount: 100,
      offset: 0,
      limit: 100,
      totalRows: undefined,
      totalState: 'unknown'
    }))

    const outcome = await runSqlForTab({ dataSourceId: 1, sql: 'SELECT * FROM big', pageSize: 100, mode: 'all' })

    expect(outcome.ok).toBe(true)
    expect(outcome.result.rows).toHaveLength(100)
    // 关键：总数没到也不能把分页结果误判成非分页
    expect(outcome.result.serverPaginated).toBe(true)
    expect(outcome.result.totalState).toBe('unknown')
    expect(outcome.result.totalRows).toBeUndefined()
    expect(outcome.result.subtitle).toBe('已加载 100 行，总数未知')
  })

  it('不足一页时后端直接给出精确总数，前端不再发统计', async () => {
    mockedExecuteSelect.mockResolvedValueOnce(pageRes({
      columns: ['id'],
      data: Array.from({ length: 37 }, (_, i) => ({ id: i })),
      rowCount: 37,
      offset: 0,
      limit: 100,
      totalRows: 37,
      totalState: 'exact'
    }))

    const outcome = await runSqlForTab({ dataSourceId: 1, sql: 'SELECT * FROM small', pageSize: 100, mode: 'all' })

    expect(outcome.result.totalState).toBe('exact')
    expect(outcome.result.totalRows).toBe(37)
    expect(outcome.result.subtitle).toBe('共 37 行')
    expect(shouldRequestCount({ totalState: 'exact' }, { auto: true })).toBe(false)
  })
})

describe('统计编排', () => {
  it('统计成功后写回精确总数', async () => {
    const h = makeHarness({ totalState: 'unknown' })
    const countRows = echoingCount({ totalRows: 1283491, totalState: 'exact' })
    const count = h.build({ countRows })

    await count.start()

    // 先置 calculating 让页脚显示"正在统计总数…"，再写回结果
    expect(h.patches[0].totalState).toBe('calculating')
    expect(h.state.totalRows).toBe(1283491)
    expect(h.state.totalState).toBe('exact')
    expect(h.state.countFailed).toBe(false)
    expect(h.state.countExecutionId).toBeUndefined()
  })

  it('COUNT 失败只把总数打回未知，不清空结果集', async () => {
    const h = makeHarness({ totalState: 'unknown' })
    const countRows = vi.fn().mockRejectedValue(new Error('count timeout'))
    const count = h.build({ countRows })

    await count.start()

    expect(h.state.totalState).toBe('unknown')
    expect(h.state.countFailed).toBe(true)
    // 结果集一行没少
    expect(h.state.rows).toEqual([1, 2, 3])
  })

  it('服务端返回失败时同样不带数字，页脚给重试入口', async () => {
    const h = makeHarness({ totalState: 'unknown' })
    const countRows = echoingCount({ success: false, status: 'error', message: 'boom' })
    const count = h.build({ countRows })

    await count.start()

    expect(h.state.totalRows).toBeUndefined()
    expect(h.state.countFailed).toBe(true)
    expect(h.state.rows).toEqual([1, 2, 3])
  })

  it('旧 COUNT 的迟到响应不覆盖新 SQL 的总数', async () => {
    const h = makeHarness({ totalState: 'unknown' })
    let releaseFirst: ((v: SqlCountResult) => void) | null = null
    const countRows = vi.fn()
      .mockImplementationOnce(() => new Promise<SqlCountResult>(resolve => { releaseFirst = resolve }))
      .mockImplementationOnce(async (params: { executionId?: string }) =>
        countRes({ executionId: params.executionId, totalRows: 42, totalState: 'exact' })
      )
    const count = h.build({ countRows })

    const first = count.start()
    // 换了 SQL：旧统计作废
    count.discard()
    h.state.totalState = 'unknown'
    await count.start()
    expect(h.state.totalRows).toBe(42)

    // 旧统计现在才回来
    releaseFirst!(countRes({ executionId: 'count-old', totalRows: 999999, totalState: 'exact' }))
    await first

    expect(h.state.totalRows).toBe(42)
  })

  it('COUNT 可独立取消：先请求服务端 cancel，再断 HTTP', async () => {
    const h = makeHarness({ totalState: 'unknown' })
    const order: string[] = []
    let signal: AbortSignal | null = null
    const countRows = vi.fn().mockImplementation((_p: unknown, s: AbortSignal) => {
      signal = s
      return new Promise<SqlCountResult>(() => { /* 永不 resolve，模拟慢 COUNT */ })
    })
    const cancelExecution = vi.fn().mockImplementation(async (id: string) => {
      order.push(`server-cancel:${id}`)
      return { executionId: id, status: 'cancelled', found: true, cancelRequested: true }
    })
    const count = h.build({ countRows, cancelExecution })

    void count.start()
    await Promise.resolve()
    expect(h.state.totalState).toBe('calculating')

    await count.cancel()

    // 顺序不能反：abort 在前的话数据库那边的 COUNT 还在跑，没人能再取消它
    expect(order).toHaveLength(1)
    expect(order[0].startsWith('server-cancel:count-')).toBe(true)
    expect(signal!.aborted).toBe(true)
    // 取消不是失败，页脚显示"统计总数"而不是"统计失败，点击重试"
    expect(h.state.totalState).toBe('unknown')
    expect(h.state.countFailed).toBe(false)
    expect(count.isRunning()).toBe(false)
  })

  it('用户取消导致的 abort 不标记统计失败', async () => {
    const h = makeHarness({ totalState: 'unknown' })
    const abortErr = Object.assign(new Error('canceled'), { name: 'AbortError' })
    const countRows = vi.fn().mockRejectedValue(abortErr)
    const count = h.build({ countRows })

    await count.start()

    expect(h.state.countFailed).toBe(false)
    expect(h.state.totalState).toBe('unknown')
  })

  it('关闭 Tab 后统计响应不再更新 UI', async () => {
    const h = makeHarness({ totalState: 'unknown' })
    let release: ((v: SqlCountResult) => void) | null = null
    let sentExecutionId = ''
    const countRows = vi.fn().mockImplementation((params: { executionId?: string }) => {
      sentExecutionId = params.executionId ?? ''
      return new Promise<SqlCountResult>(r => { release = r })
    })
    const count = h.build({ countRows })

    const pending = count.start()
    await Promise.resolve()
    const patchesBeforeClose = h.patches.length

    // Tab 关掉了。响应带的是当前 executionId，所以这里拦住它的只能是"Tab 已关闭"，
    // 不是过期判断 —— 否则这条用例会因为错误的原因通过。
    h.setCurrent(false)
    release!(countRes({ executionId: sentExecutionId, totalRows: 123, totalState: 'exact' }))
    await pending

    expect(h.patches).toHaveLength(patchesBeforeClose)
    expect(h.state.totalRows).toBeUndefined()
  })

  it('自动统计关闭时不发请求，手动点击才发', async () => {
    const h = makeHarness({ totalState: 'unknown', auto: false })
    const countRows = echoingCount({ totalRows: 7, totalState: 'exact' })
    const count = h.build({ countRows })

    await count.start()
    expect(countRows).not.toHaveBeenCalled()
    expect(h.patches).toHaveLength(0)

    await count.start({ manual: true })
    expect(countRows).toHaveBeenCalledTimes(1)
    expect(h.state.totalRows).toBe(7)
  })

  it('总数已知时即使手动点击也不重复统计', async () => {
    const h = makeHarness({ totalState: 'exact', totalRows: 37 })
    const countRows = vi.fn()
    const count = h.build({ countRows })

    await count.start({ manual: true })

    expect(countRows).not.toHaveBeenCalled()
    expect(h.state.totalRows).toBe(37)
  })
})
