import { describe, expect, it } from 'vitest'
// @ts-expect-error CommonJS 模块无类型声明
import { createCloseGuard, DEFAULT_QUERY_TIMEOUT_MS } from '../../electron/closeGuard.cjs'

describe('createCloseGuard（关闭确认守卫，防白屏渲染器导致窗口关不掉）', () => {
  it('首次关闭被阻止并转入询问', () => {
    const guard = createCloseGuard()
    expect(guard.tryClose()).toBe(false)
    expect(guard.isQuerying).toBe(true)
  })

  it('渲染器回复可以关闭后放行', () => {
    const guard = createCloseGuard()
    guard.tryClose()
    expect(guard.reply(true)).toBe(true)
    expect(guard.isQuerying).toBe(false)
    expect(guard.tryClose()).toBe(true)
  })

  it('渲染器回复不可关闭后回到初始状态，下次关闭重新询问', () => {
    const guard = createCloseGuard()
    guard.tryClose()
    expect(guard.reply(false)).toBe(false)
    expect(guard.isQuerying).toBe(false)
    expect(guard.isConfirmed).toBe(false)
    // 再次关闭仍应重新进入询问（被阻止）
    expect(guard.tryClose()).toBe(false)
  })

  it('超时兜底：渲染器无回复时强制放行关闭', () => {
    const guard = createCloseGuard()
    guard.tryClose()
    expect(guard.timeoutExpired()).toBe(true)
    expect(guard.isQuerying).toBe(false)
    expect(guard.isConfirmed).toBe(true)
    // 超时后关闭流程畅通
    expect(guard.tryClose()).toBe(true)
  })

  it('已回复后超时不重复触发（定时器晚到无害）', () => {
    const guard = createCloseGuard()
    guard.tryClose()
    guard.reply(false)
    expect(guard.timeoutExpired()).toBe(false)
  })

  it('询问中重复关闭直接放行（不重复阻止）', () => {
    const guard = createCloseGuard()
    expect(guard.tryClose()).toBe(false)
    expect(guard.tryClose()).toBe(true)
  })

  it('默认超时时间为 2.5 秒', () => {
    expect(DEFAULT_QUERY_TIMEOUT_MS).toBe(2500)
  })
})
