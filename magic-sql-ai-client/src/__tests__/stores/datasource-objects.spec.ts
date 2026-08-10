import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useDataSourceStore } from '../../stores/datasource'
import type { DbObjectInfo } from '../../types/databaseObject'

const mocks = vi.hoisted(() => ({
  getDbObjects: vi.fn(),
}))

vi.mock('../../api/metadata', () => ({
  getDatabases: vi.fn(async () => []),
  getMetadataStrategy: vi.fn(async () => ({})),
  getSchemas: vi.fn(async () => []),
  getTables: vi.fn(async () => []),
  getViews: vi.fn(async () => []),
  getFunctions: vi.fn(async () => []),
  getProcedures: vi.fn(async () => []),
  getTriggers: vi.fn(async () => []),
  getDbObjects: mocks.getDbObjects,
}))

vi.mock('../../api/datasource', () => ({
  getDataSourceList: vi.fn(async () => []),
  createDataSource: vi.fn(),
  updateDataSource: vi.fn(),
  deleteDataSource: vi.fn(),
  testConnection: vi.fn(),
}))

const pkg: DbObjectInfo = {
  name: 'ORDER_PKG',
  objectType: 'package',
  schemaName: 'HR',
  valid: true,
  signature: 'PACKAGE',
}

/**
 * 强类型对象缓存与旧 string[] 缓存并存：缓存命中不重复请求，
 * 失败不写缓存以保留可重试状态，且不产生未处理 Promise。
 */
describe('datasource store strongly-typed object cache', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setActivePinia(createPinia())
  })

  it('caches objects per database/schema/kind and reuses the cache', async () => {
    mocks.getDbObjects.mockResolvedValue([pkg])
    const store = useDataSourceStore()

    const first = await store.loadObjectsForDatabase(7, 'XE', 'HR', 'package')
    const second = await store.loadObjectsForDatabase(7, 'XE', 'HR', 'package')

    expect(first).toEqual([pkg])
    expect(second).toEqual([pkg])
    expect(mocks.getDbObjects).toHaveBeenCalledTimes(1)
    expect(mocks.getDbObjects).toHaveBeenCalledWith(7, 'XE', 'HR', 'package')
    const state = store.getConnectionState(7)
    expect(state.objectsMap[store.buildObjectsKey('XE', 'HR', 'package')]).toEqual([pkg])
  })

  it('keys different object kinds separately', async () => {
    mocks.getDbObjects.mockResolvedValue([])
    const store = useDataSourceStore()

    await store.loadObjectsForDatabase(7, 'XE', 'HR', 'package')
    await store.loadObjectsForDatabase(7, 'XE', 'HR', 'package_body')

    expect(mocks.getDbObjects).toHaveBeenCalledTimes(2)
    expect(store.buildObjectsKey('XE', 'HR', 'package'))
      .not.toBe(store.buildObjectsKey('XE', 'HR', 'package_body'))
  })

  it('returns an empty list on failure, records the reason and stays retryable', async () => {
    mocks.getDbObjects.mockRejectedValueOnce({ response: { data: { message: 'ORA-00942' } } })
    const store = useDataSourceStore()

    const failed = await store.loadObjectsForDatabase(7, 'XE', 'HR', 'package')

    expect(failed).toEqual([])
    const state = store.getConnectionState(7)
    expect(state.lastError).toBe('ORA-00942')
    // 失败没有写入缓存，下一次仍会真正请求
    expect(state.objectsMap[store.buildObjectsKey('XE', 'HR', 'package')]).toBeUndefined()

    mocks.getDbObjects.mockResolvedValueOnce([pkg])
    const retried = await store.loadObjectsForDatabase(7, 'XE', 'HR', 'package')
    expect(retried).toEqual([pkg])
    expect(mocks.getDbObjects).toHaveBeenCalledTimes(2)
  })

  it('clears the object cache on refreshConnection', async () => {
    mocks.getDbObjects.mockResolvedValue([pkg])
    const store = useDataSourceStore()
    await store.loadObjectsForDatabase(7, 'XE', 'HR', 'package')

    await store.refreshConnection(7)

    expect(store.getConnectionState(7).objectsMap).toEqual({})
  })
})
