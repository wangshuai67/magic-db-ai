import { afterEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ get: vi.fn() }))
vi.mock('../utils/request', () => ({ default: { get: mocks.get } }))

import { getDriverList } from '../api/driver'

afterEach(() => {
  vi.unstubAllGlobals()
  mocks.get.mockReset()
})

describe('driver API explicit contract', () => {
  it('驱动中心接口失败时原样失败，不请求 /db-types 猜测驱动', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 404 }))

    await expect(getDriverList()).rejects.toThrow('HTTP 404')
    expect(mocks.get).not.toHaveBeenCalled()
  })

  it('保留后端显式 bundled/native/availability 字段', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        code: 200,
        data: [{
          id: 'redis', name: 'Redis', description: '', category: 'nosql', driverClass: '', sampleUrl: '',
          defaultPort: 6379, defaultDatabase: '', defaultUser: '', webUrl: '', icon: '', embedded: false,
          promoted: true, custom: false, distribution: 'BUNDLED', runtimeKind: 'NATIVE',
          registryManaged: true, availability: 'BUILT_IN', registryRevision: 3,
          libraries: [], connectionProperties: {},
        }],
      }),
    }))

    await expect(getDriverList()).resolves.toEqual([
      expect.objectContaining({
        id: 'redis', distribution: 'BUNDLED', runtimeKind: 'NATIVE',
        registryManaged: true, availability: 'BUILT_IN', registryRevision: 3,
      }),
    ])
  })
})
