import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  cancelRunToken,
  createRunToken,
  isAbortError,
  isCancelledResult,
  isStaleResult,
  isSupersededToken,
  isTimedOutResult,
  newExecutionId
} from '../../utils/workbench/sqlExecution'
import { runSqlForTab } from '../../utils/workbench/sqlRunner'
import { executeSelect, type SqlCancelResult, type SqlResult } from '../../api/sql'

vi.mock('../../api/sql', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/sql')>()
  return { ...actual, executeSelect: vi.fn(), executeSql: vi.fn() }
})

const mockedExecuteSelect = vi.mocked(executeSelect)

function cancelRes(partial: Partial<SqlCancelResult>): SqlCancelResult {
  return {
    executionId: 'x',
    status: 'cancelled',
    found: true,
    cancelRequested: true,
    ...partial
  }
}

describe('执行标识', () => {
  it('每次执行的 executionId 都不重复（服务端靠它区分并发执行）', () => {
    const ids = new Set(Array.from({ length: 500 }, () => newExecutionId()))
    expect(ids.size).toBe(500)
  })

  it('createRunToken 给出可用的初始句柄', () => {
    const token = createRunToken('ui')
    expect(token.executionId.startsWith('ui-')).toBe(true)
    expect(token.cancelled).toBe(false)
    expect(token.abortController.signal.aborted).toBe(false)
  })
})

describe('过期响应判定', () => {
  it('服务端回显的 executionId 对不上就是过期响应，必须丢弃', () => {
    const token = createRunToken()
    expect(isStaleResult(token, { executionId: 'someone-else' })).toBe(true)
    expect(isStaleResult(token, { executionId: token.executionId })).toBe(false)
  })

  it('老服务端不回显 executionId 时不判过期（保持向后兼容）', () => {
    const token = createRunToken()
    expect(isStaleResult(token, { executionId: undefined })).toBe(false)
    expect(isStaleResult(token, {})).toBe(false)
    expect(isStaleResult(null, { executionId: 'a' })).toBe(false)
  })

  it('Tab 又发起新执行后，旧句柄立刻被认定为已被取代', () => {
    const first = createRunToken()
    const second = createRunToken()
    expect(isSupersededToken(first, second)).toBe(true)
    expect(isSupersededToken(second, second)).toBe(false)
  })
})

describe('取消编排', () => {
  it('先请求服务端 cancel，再 abort HTTP（顺序反了数据库那条语句就没人管了）', async () => {
    const order: string[] = []
    const token = createRunToken()
    token.abortController.signal.addEventListener('abort', () => order.push('abort'))
    const cancelFn = vi.fn(async (id: string) => {
      order.push(`server-cancel:${id}`)
      return cancelRes({ executionId: id })
    })

    const outcome = await cancelRunToken(token, cancelFn)

    expect(order).toEqual([`server-cancel:${token.executionId}`, 'abort'])
    expect(outcome.cancelRequested).toBe(true)
    expect(outcome.aborted).toBe(true)
    expect(token.cancelled).toBe(true)
  })

  it('取消请求带的是本次执行的 executionId', async () => {
    const token = createRunToken()
    const cancelFn = vi.fn(async () => cancelRes({}))
    await cancelRunToken(token, cancelFn)
    expect(cancelFn).toHaveBeenCalledWith(token.executionId)
  })

  it('服务端说已执行完成时不 abort：那份结果是完整的，丢掉等于骗用户', async () => {
    const token = createRunToken()
    const cancelFn = vi.fn(async () => cancelRes({ status: 'already_finished', cancelRequested: false }))

    const outcome = await cancelRunToken(token, cancelFn)

    expect(outcome.alreadyFinished).toBe(true)
    expect(outcome.aborted).toBe(false)
    expect(token.cancelled).toBe(false)
    expect(token.abortController.signal.aborted).toBe(false)
  })

  it('服务端没找到这次执行时仍然 abort，否则 UI 会一直停在执行中', async () => {
    const token = createRunToken()
    const cancelFn = vi.fn(async () => cancelRes({ status: 'not_found', found: false, cancelRequested: false }))

    const outcome = await cancelRunToken(token, cancelFn)

    expect(outcome.status).toBe('not_found')
    expect(outcome.cancelRequested).toBe(false)
    expect(outcome.aborted).toBe(true)
    expect(token.cancelled).toBe(true)
  })

  it('取消请求自己失败（网络断了）也要 abort 并如实报 failed', async () => {
    const token = createRunToken()
    const cancelFn = vi.fn(async () => { throw new Error('Network Error') })

    const outcome = await cancelRunToken(token, cancelFn)

    expect(outcome.status).toBe('failed')
    expect(outcome.aborted).toBe(true)
    expect(outcome.message).toContain('Network Error')
  })

  it('重复点「停止」不会打出第二个取消请求', async () => {
    const token = createRunToken()
    let release: (v: SqlCancelResult) => void = () => {}
    const cancelFn = vi.fn(() => new Promise<SqlCancelResult>(resolve => { release = resolve }))

    const first = cancelRunToken(token, cancelFn)
    const second = await cancelRunToken(token, cancelFn)
    expect(second.duplicate).toBe(true)
    expect(cancelFn).toHaveBeenCalledTimes(1)

    release(cancelRes({}))
    await first
    expect(cancelFn).toHaveBeenCalledTimes(1)
  })

  it('已取消的句柄再点停止也不重复请求', async () => {
    const token = createRunToken()
    const cancelFn = vi.fn(async () => cancelRes({}))
    await cancelRunToken(token, cancelFn)
    const again = await cancelRunToken(token, cancelFn)
    expect(again.duplicate).toBe(true)
    expect(cancelFn).toHaveBeenCalledTimes(1)
  })

  it('驱动不支持取消时如实透出 unsupported，不冒充成功取消', async () => {
    const token = createRunToken()
    const cancelFn = vi.fn(async () => cancelRes({ status: 'unsupported' }))
    const outcome = await cancelRunToken(token, cancelFn)
    expect(outcome.status).toBe('unsupported')
    expect(outcome.aborted).toBe(true)
  })

  it('语句还没开始执行时服务端登记 pending，前端照常 abort', async () => {
    const token = createRunToken()
    const cancelFn = vi.fn(async () => cancelRes({ status: 'pending' }))
    const outcome = await cancelRunToken(token, cancelFn)
    expect(outcome.status).toBe('pending')
    expect(outcome.cancelRequested).toBe(true)
    expect(outcome.aborted).toBe(true)
  })
})

describe('runSqlForTab 透传执行标识', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  function queryOk(extra: Partial<SqlResult> = {}): SqlResult {
    return {
      success: true,
      message: 'ok',
      columns: ['id'],
      data: [{ id: 1 }],
      rowCount: 1,
      executionTime: 5,
      sqlType: 'QUERY',
      ...extra
    }
  }

  it('把 executionId / timeoutSecs / fetchSize 一起发给服务端', async () => {
    mockedExecuteSelect.mockResolvedValueOnce(queryOk({ executionId: 'ui-1', status: 'success' }))

    await runSqlForTab({
      dataSourceId: 1,
      sql: 'SELECT 1',
      pageSize: 100,
      executionId: 'ui-1',
      timeoutSecs: 30,
      fetchSize: 500
    })

    expect(mockedExecuteSelect).toHaveBeenCalledWith(
      expect.objectContaining({ executionId: 'ui-1', timeoutSecs: 30, fetchSize: 500 }),
      undefined
    )
  })

  it('把服务端回显的 executionId 和终态透出给调用方（用于丢弃过期响应）', async () => {
    mockedExecuteSelect.mockResolvedValueOnce(queryOk({ executionId: 'ui-2', status: 'success' }))
    const okOutcome = await runSqlForTab({ dataSourceId: 1, sql: 'SELECT 1', pageSize: 100, executionId: 'ui-2' })
    expect(okOutcome.executionId).toBe('ui-2')
    expect(okOutcome.status).toBe('success')

    mockedExecuteSelect.mockResolvedValueOnce({
      success: false, message: '查询已取消', columns: [], data: [],
      executionTime: 9, sqlType: 'QUERY', executionId: 'ui-3', status: 'cancelled'
    })
    const cancelledOutcome = await runSqlForTab({ dataSourceId: 1, sql: 'SELECT 1', pageSize: 100, executionId: 'ui-3' })
    expect(cancelledOutcome.ok).toBe(false)
    expect(cancelledOutcome.executionId).toBe('ui-3')
    expect(isCancelledResult({ status: cancelledOutcome.status })).toBe(true)
  })
})

describe('服务端终态映射', () => {
  it('cancelled / timed_out 从服务端 status 读，不再靠 HTTP abort 猜', () => {
    expect(isCancelledResult({ status: 'cancelled' })).toBe(true)
    expect(isCancelledResult({ status: 'timed_out' })).toBe(false)
    expect(isTimedOutResult({ status: 'timed_out' })).toBe(true)
    expect(isTimedOutResult({ status: 'error' })).toBe(false)
    // 老服务端不回 status 时两者都为 false，走原来的客户端兜底分支。
    expect(isCancelledResult({})).toBe(false)
    expect(isTimedOutResult(undefined)).toBe(false)
  })

  it('识别 abort 类错误（axios 用 CanceledError / ERR_CANCELED）', () => {
    expect(isAbortError(Object.assign(new Error('canceled'), { name: 'AbortError' }))).toBe(true)
    expect(isAbortError(Object.assign(new Error('canceled'), { name: 'CanceledError' }))).toBe(true)
    expect(isAbortError(Object.assign(new Error('canceled'), { code: 'ERR_CANCELED' }))).toBe(true)
    expect(isAbortError(new Error('Table does not exist'))).toBe(false)
    expect(isAbortError(null)).toBe(false)
  })
})
