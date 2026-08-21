import { afterEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn() }))
vi.mock('../utils/request', () => ({ default: {
  get: mocks.get,
  post: mocks.post,
  put: mocks.put,
} }))

import { createDriver, getDriverList, updateDriver } from '../api/driver'

afterEach(() => {
  vi.unstubAllGlobals()
  mocks.get.mockReset()
  mocks.post.mockReset()
  mocks.put.mockReset()
})

describe('driver API explicit contract', () => {
  it('驱动中心接口失败时原样失败，不请求 /db-types 猜测驱动', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 404 }))

    await expect(getDriverList()).rejects.toThrow('HTTP 404')
    expect(mocks.get).not.toHaveBeenCalled()
  })

  it('保存时优先把 canonical 主分类转换为旧后端分类', async () => {
    const driver = {
      id: 'custom-analytics', name: 'Custom Analytics', description: '', category: 'sql',
      primaryCategory: 'analytics' as const, driverClass: 'example.Driver', sampleUrl: 'jdbc:example:',
      defaultPort: 0, defaultDatabase: '', defaultUser: '', webUrl: '', icon: '', embedded: false,
      promoted: false, custom: true, libraries: [], connectionProperties: {},
    }
    mocks.post.mockResolvedValue({ ...driver, category: 'analytic' })
    mocks.put.mockResolvedValue({ ...driver, category: 'analytic' })

    await createDriver(driver)
    await updateDriver(driver)

    expect(mocks.post).toHaveBeenCalledWith('/drivers', expect.objectContaining({
      category: 'analytic', primaryCategory: 'analytics', defaultPort: 0,
    }))
    expect(mocks.put).toHaveBeenCalledWith('/drivers/custom-analytics', expect.objectContaining({
      category: 'analytic', primaryCategory: 'analytics', defaultPort: 0,
    }))
  })

  it.each([
    ['relational', 'sql'],
    ['analytics', 'analytic'],
    ['embedded', 'embedded'],
    ['document-search', 'nosql'],
    ['timeseries', 'timeseries'],
    ['mq', 'mq'],
    ['graph', 'graph'],
    ['vector', 'vector'],
    ['other', 'nosql'],
  ] as const)('转换 canonical 分类 %s 为旧值 %s', async (primaryCategory, legacyCategory) => {
    const driver = {
      id: `custom-${primaryCategory}`, name: 'Custom', description: '', category: 'stale',
      primaryCategory, driverClass: 'example.Driver', sampleUrl: 'jdbc:example:', defaultPort: 1,
      defaultDatabase: '', defaultUser: '', webUrl: '', icon: '', embedded: false, promoted: false,
      custom: true, libraries: [], connectionProperties: {},
    }
    mocks.put.mockResolvedValue(driver)

    await updateDriver(driver)

    expect(mocks.put).toHaveBeenCalledWith(`/drivers/custom-${primaryCategory}`, expect.objectContaining({
      category: legacyCategory,
    }))
  })

  it('保留后端显式字段，并只补齐缺失的向量兼容卡片', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        code: 200,
        data: [
          {
            id: 'redis', name: 'Redis', description: '', category: 'nosql', driverClass: '', sampleUrl: '',
            defaultPort: 6379, defaultDatabase: '', defaultUser: '', webUrl: '', icon: '', embedded: false,
            promoted: true, custom: false, distribution: 'BUNDLED', runtimeKind: 'NATIVE',
            registryManaged: true, availability: 'BUILT_IN', registryRevision: 3,
            libraries: [], connectionProperties: {},
          },
          {
            id: 'milvus', name: '后端 Milvus', description: '', category: 'vector', primaryCategory: 'vector',
            driverClass: '', sampleUrl: '', defaultPort: 19530, defaultDatabase: '', defaultUser: '', webUrl: '',
            icon: '', embedded: false, promoted: false, custom: false, distribution: 'BUNDLED',
            runtimeKind: 'NATIVE', registryManaged: true, availability: 'BUILT_IN', libraries: [],
            connectionProperties: {},
          },
        ],
      }),
    }))

    const result = await getDriverList()
    expect(result).toHaveLength(5)
    expect(result.find(driver => driver.id === 'redis')).toEqual(expect.objectContaining({
      distribution: 'BUNDLED', runtimeKind: 'NATIVE', registryManaged: true,
      availability: 'BUILT_IN', registryRevision: 3,
    }))
    expect(result.filter(driver => driver.id === 'milvus')).toEqual([
      expect.objectContaining({ name: '后端 Milvus' }),
    ])
    expect(result.find(driver => driver.id === 'milvus')).not.toHaveProperty('degradedCatalog')
    expect(result.filter(driver => driver.degradedCatalog).map(driver => driver.id).sort())
      .toEqual(['chroma', 'qdrant', 'weaviate'])
    expect(result.find(driver => driver.id === 'chroma')).toEqual(expect.objectContaining({
      primaryCategory: 'vector', distribution: 'BUNDLED', runtimeKind: 'NATIVE',
      registryManaged: false, availability: 'UNKNOWN', defaultPort: 8000,
    }))
  })
})
