import { afterEach, describe, expect, it, vi } from 'vitest'
import { EventEmitter } from 'events'
// @ts-expect-error CommonJS Electron module has no declaration file
import { registerRendererRecovery } from '../../electron/rendererRecovery.cjs'

function makeWebContents() {
  const emitter = new EventEmitter()
  return emitter as unknown as EventEmitter & { on: (ch: string, cb: (...args: unknown[]) => void) => void }
}

afterEach(() => {
  vi.useRealTimers()
})

describe('registerRendererRecovery', () => {
  it('waits for Chromium cleanup before reloading the application entry', async () => {
    vi.useFakeTimers()
    const webContents = makeWebContents()
    const recover = vi.fn().mockResolvedValue(undefined)
    registerRendererRecovery(webContents, { isAlive: () => true, recover, log: vi.fn() })

    webContents.emit('render-process-gone', {}, { reason: 'killed', exitCode: 1 })

    expect(recover).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(249)
    expect(recover).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(recover).toHaveBeenCalledTimes(1)
  })

  it('does not reload after the window has been destroyed', async () => {
    vi.useFakeTimers()
    const webContents = makeWebContents()
    const recover = vi.fn()
    let alive = true
    registerRendererRecovery(webContents, { isAlive: () => alive, recover, log: vi.fn() })

    webContents.emit('render-process-gone', {}, { reason: 'crashed', exitCode: 1 })
    alive = false
    await vi.runAllTimersAsync()

    expect(recover).not.toHaveBeenCalled()
  })

  it('escalates when loading the fixed application entry rejects', async () => {
    vi.useFakeTimers()
    const webContents = makeWebContents()
    const error = new Error('ERR_FAILED')
    const fallback = vi.fn().mockResolvedValue(undefined)
    registerRendererRecovery(webContents, {
      isAlive: () => true,
      recover: vi.fn().mockRejectedValue(error),
      fallback,
      log: vi.fn(),
    })

    const details = { reason: 'killed', exitCode: 1 }
    webContents.emit('render-process-gone', {}, details)
    await vi.runAllTimersAsync()

    expect(fallback).toHaveBeenCalledTimes(1)
    expect(fallback).toHaveBeenCalledWith(error, details)
  })

  it('ignores clean exits and coalesces duplicate crash events', async () => {
    vi.useFakeTimers()
    const webContents = makeWebContents()
    const recover = vi.fn().mockResolvedValue(undefined)
    registerRendererRecovery(webContents, { isAlive: () => true, recover, log: vi.fn() })

    webContents.emit('render-process-gone', {}, { reason: 'clean-exit', exitCode: 0 })
    webContents.emit('render-process-gone', {}, { reason: 'killed', exitCode: 1 })
    webContents.emit('render-process-gone', {}, { reason: 'killed', exitCode: 1 })
    await vi.runAllTimersAsync()

    expect(recover).toHaveBeenCalledTimes(1)
  })
})
