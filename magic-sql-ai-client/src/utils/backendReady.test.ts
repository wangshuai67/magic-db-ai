import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  ensureBackendReady,
  isElectronRuntime,
  __resetBackendReadyCache,
} from './backendReady'

function setElectronApi(getBackendStatus: unknown) {
  ;(window as unknown as { electronAPI?: unknown }).electronAPI = getBackendStatus
    ? { getBackendStatus }
    : undefined
}

describe('backendReady', () => {
  beforeEach(() => {
    __resetBackendReadyCache()
    setElectronApi(undefined)
  })

  afterEach(() => {
    setElectronApi(undefined)
    __resetBackendReadyCache()
    vi.useRealTimers()
  })

  it('非 Electron 环境立即放行', async () => {
    expect(isElectronRuntime()).toBe(false)
    await expect(ensureBackendReady()).resolves.toBeUndefined()
  })

  it('Electron 环境后端已就绪时立即 resolve', async () => {
    const getBackendStatus = vi.fn().mockResolvedValue({ running: true, port: 18080 })
    setElectronApi(getBackendStatus)
    expect(isElectronRuntime()).toBe(true)
    await ensureBackendReady({ pollIntervalMs: 1, timeoutMs: 1000 })
    expect(getBackendStatus).toHaveBeenCalled()
  })

  it('轮询直到 running=true 才 resolve', async () => {
    const getBackendStatus = vi
      .fn()
      .mockResolvedValueOnce({ running: false, port: 18080 })
      .mockResolvedValueOnce({ running: false, port: 18080 })
      .mockResolvedValue({ running: true, port: 18080 })
    setElectronApi(getBackendStatus)
    await ensureBackendReady({ pollIntervalMs: 1, timeoutMs: 1000 })
    expect(getBackendStatus.mock.calls.length).toBeGreaterThanOrEqual(3)
  })

  it('轮询期间 getBackendStatus 抛错也会重试', async () => {
    const getBackendStatus = vi
      .fn()
      .mockRejectedValueOnce(new Error('ipc not ready'))
      .mockResolvedValue({ running: true, port: 18080 })
    setElectronApi(getBackendStatus)
    await ensureBackendReady({ pollIntervalMs: 1, timeoutMs: 1000 })
    expect(getBackendStatus.mock.calls.length).toBeGreaterThanOrEqual(2)
  })

  it('超时后放行（避免永久卡住）', async () => {
    const getBackendStatus = vi.fn().mockResolvedValue({ running: false, port: 18080 })
    setElectronApi(getBackendStatus)
    await expect(
      ensureBackendReady({ pollIntervalMs: 5, timeoutMs: 20 }),
    ).resolves.toBeUndefined()
  })

  it('结果被缓存：多次调用复用同一 Promise', async () => {
    const getBackendStatus = vi.fn().mockResolvedValue({ running: true, port: 18080 })
    setElectronApi(getBackendStatus)
    const p1 = ensureBackendReady({ pollIntervalMs: 1, timeoutMs: 1000 })
    const p2 = ensureBackendReady({ pollIntervalMs: 1, timeoutMs: 1000 })
    expect(p1).toBe(p2)
    await Promise.all([p1, p2])
  })
})
