import { describe, it, expect, vi } from 'vitest'
// @ts-expect-error CommonJS 模块无类型声明
import { createStartupGate } from '../../electron/startupGate.cjs'

describe('createStartupGate', () => {
  it('两个条件都未满足时不显示', () => {
    const onShow = vi.fn()
    createStartupGate(onShow)
    expect(onShow).not.toHaveBeenCalled()
  })

  it('仅窗口就绪不显示', () => {
    const onShow = vi.fn()
    const gate = createStartupGate(onShow)
    gate.markWindowReady()
    expect(onShow).not.toHaveBeenCalled()
  })

  it('仅后端就绪不显示', () => {
    const onShow = vi.fn()
    const gate = createStartupGate(onShow)
    gate.markBackendReady()
    expect(onShow).not.toHaveBeenCalled()
  })

  it('窗口先就绪、后端后就绪 → 显示一次', () => {
    const onShow = vi.fn()
    const gate = createStartupGate(onShow)
    gate.markWindowReady()
    gate.markBackendReady()
    expect(onShow).toHaveBeenCalledTimes(1)
  })

  it('后端先就绪、窗口后就绪 → 显示一次', () => {
    const onShow = vi.fn()
    const gate = createStartupGate(onShow)
    gate.markBackendReady()
    gate.markWindowReady()
    expect(onShow).toHaveBeenCalledTimes(1)
  })

  it('重复触发就绪信号只显示一次', () => {
    const onShow = vi.fn()
    const gate = createStartupGate(onShow)
    gate.markWindowReady()
    gate.markWindowReady()
    gate.markBackendReady()
    gate.markBackendReady()
    expect(onShow).toHaveBeenCalledTimes(1)
    expect(gate.state.shown).toBe(true)
  })
})
