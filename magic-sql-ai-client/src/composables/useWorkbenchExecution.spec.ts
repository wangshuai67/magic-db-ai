import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { useWorkbenchExecution } from './useWorkbenchExecution'
import type { SqlRunToken } from '../utils/workbench/sqlExecution'

function makeToken(): SqlRunToken {
  return {
    executionId: 'test-1',
    cancelled: false,
    abortController: new AbortController()
  }
}

describe('useWorkbenchExecution', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('resolveQueryTimeoutSecs - 每次都重读 getter，设置改了立刻生效', () => {
    let configured: number | string | undefined = 30
    const { resolveQueryTimeoutSecs } = useWorkbenchExecution(() => configured)

    expect(resolveQueryTimeoutSecs()).toBe(30)
    // 关键行为：composable 拿的是 getter 而不是初始值的快照
    configured = 90
    expect(resolveQueryTimeoutSecs()).toBe(90)
    configured = 0
    expect(resolveQueryTimeoutSecs()).toBeUndefined()
  })

  it('createSqlRunTimeout - 超时未配置时不建定时器', () => {
    const { createSqlRunTimeout } = useWorkbenchExecution(() => 0)
    expect(createSqlRunTimeout(makeToken())).toBeUndefined()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('createSqlRunTimeout - 比服务端超时多等 5 秒宽限期才 abort', () => {
    const { createSqlRunTimeout } = useWorkbenchExecution(() => 10)
    const token = makeToken()
    const timer = createSqlRunTimeout(token)
    // 只断言「建了句柄」：句柄的具体类型取决于宿主（浏览器是 number，
    // fake timers 下是 Timeout 对象），不是本模块的契约
    expect(timer).toBeDefined()
    expect(vi.getTimerCount()).toBe(1)

    // 走到服务端超时点（10s）时还不能动手：服务端要有机会回 status=timed_out
    vi.advanceTimersByTime(10_000)
    expect(token.timedOut).toBeFalsy()
    expect(token.abortController.signal.aborted).toBe(false)

    // 宽限期满（10s + 5s）才判定客户端兜底超时
    vi.advanceTimersByTime(5_000)
    expect(token.timedOut).toBe(true)
    expect(token.abortController.signal.aborted).toBe(true)
  })

  it('clearSqlRunTimeout - 清掉后不再 abort，传 undefined 也不炸', () => {
    const { createSqlRunTimeout, clearSqlRunTimeout } = useWorkbenchExecution(() => 10)
    const token = makeToken()
    const timer = createSqlRunTimeout(token)

    clearSqlRunTimeout(timer)
    vi.advanceTimersByTime(60_000)
    expect(token.timedOut).toBeFalsy()
    expect(token.abortController.signal.aborted).toBe(false)

    expect(() => clearSqlRunTimeout(undefined)).not.toThrow()
  })
})
