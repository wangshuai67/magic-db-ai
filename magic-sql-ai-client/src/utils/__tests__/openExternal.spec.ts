import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import { openExternal } from '../openExternal'

describe('openExternal', () => {
  beforeEach(() => {
    vi.stubGlobal('window', { open: vi.fn() } as unknown as Window & typeof globalThis)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('非 Electron 环境回退到 window.open', async () => {
    await openExternal('https://example.com')
    expect(window.open).toHaveBeenCalledWith('https://example.com', '_blank', 'noopener,noreferrer')
  })

  it('Electron 环境调用 electronAPI.openExternal', async () => {
    const electronOpenExternal = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('window', {
      open: vi.fn(),
      electronAPI: { openExternal: electronOpenExternal },
    } as unknown as Window & typeof globalThis)

    await openExternal('https://example.com')
    expect(electronOpenExternal).toHaveBeenCalledWith('https://example.com')
    expect(window.open).not.toHaveBeenCalled()
  })

  it('electronAPI 不存在时回退到 window.open', async () => {
    vi.stubGlobal('window', {
      open: vi.fn(),
      electronAPI: {},
    } as unknown as Window & typeof globalThis)

    await openExternal('https://example.com')
    expect(window.open).toHaveBeenCalledWith('https://example.com', '_blank', 'noopener,noreferrer')
  })
})
