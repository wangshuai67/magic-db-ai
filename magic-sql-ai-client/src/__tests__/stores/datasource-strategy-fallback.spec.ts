import { describe, it, expect, beforeEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'

const mocks = vi.hoisted(() => ({
  getMetadataStrategy: vi.fn()
}))

vi.mock('../../api/metadata', () => ({
  getDatabases: vi.fn(async () => []),
  getMetadataStrategy: mocks.getMetadataStrategy,
  getSchemas: vi.fn(async () => []),
  getTables: vi.fn(async () => []),
  getViews: vi.fn(async () => []),
  getFunctions: vi.fn(async () => []),
  getProcedures: vi.fn(async () => []),
  getTriggers: vi.fn(async () => []),
  getDbObjects: vi.fn(async () => [])
}))

vi.mock('../../api/datasource', () => ({
  getDataSources: vi.fn(async () => []),
  createDataSource: vi.fn(),
  updateDataSource: vi.fn(),
  deleteDataSource: vi.fn(),
  testConnection: vi.fn()
}))

import { useDataSourceStore } from '../../stores/datasource'

function seedConn(store: ReturnType<typeof useDataSourceStore>, id: number, dbType: string) {
  ;(store as any).dataSources = [{
    id, name: `conn-${id}`, dbType, host: 'h', port: 1521, username: 'u', databaseName: ''
  }]
}

describe('loadStrategyForConnection 失败兜底', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    mocks.getMetadataStrategy.mockReset()
  })

  it('成功时缓存后端策略，不再重复请求', async () => {
    const store = useDataSourceStore()
    seedConn(store, 7, 'POSTGRESQL')
    mocks.getMetadataStrategy.mockResolvedValue('CATALOG_THEN_SCHEMA')

    expect(await store.loadStrategyForConnection(7)).toBe('CATALOG_THEN_SCHEMA')
    expect(await store.loadStrategyForConnection(7)).toBe('CATALOG_THEN_SCHEMA')
    expect(mocks.getMetadataStrategy).toHaveBeenCalledTimes(1)
  })

  it('失败时按 dbType 本地兜底，而不是一律 CATALOG_ONLY', async () => {
    const store = useDataSourceStore()
    seedConn(store, 9, 'SQLSERVER')
    mocks.getMetadataStrategy.mockRejectedValue(new Error('timeout'))

    // 回归：以前失败会钉死 CATALOG_ONLY，导致 SQLServer 树整个会话缺 schema 层
    expect(await store.loadStrategyForConnection(9)).toBe('CATALOG_THEN_SCHEMA')
    expect(store.getConnectionState(9).strategy).toBe('CATALOG_THEN_SCHEMA')
  })

  it('Oracle 失败时兜底为 SCHEMA_ONLY', async () => {
    const store = useDataSourceStore()
    seedConn(store, 5284, 'ORACLE')
    mocks.getMetadataStrategy.mockRejectedValue(new Error('connection refused'))
    expect(await store.loadStrategyForConnection(5284)).toBe('SCHEMA_ONLY')
  })

  it('失败不置 strategyLoaded，下次会重试并采用后端结果', async () => {
    const store = useDataSourceStore()
    seedConn(store, 3, 'POSTGRESQL')
    mocks.getMetadataStrategy.mockRejectedValueOnce(new Error('boom'))
    await store.loadStrategyForConnection(3)
    expect(store.getConnectionState(3).strategyLoaded).toBe(false)

    mocks.getMetadataStrategy.mockResolvedValueOnce('CATALOG_THEN_SCHEMA')
    expect(await store.loadStrategyForConnection(3)).toBe('CATALOG_THEN_SCHEMA')
    expect(store.getConnectionState(3).strategyLoaded).toBe(true)
    expect(mocks.getMetadataStrategy).toHaveBeenCalledTimes(2)
  })

  it('失败原因记录到 lastError，可被取出提示一次', async () => {
    const store = useDataSourceStore()
    seedConn(store, 11, 'POSTGRESQL')
    mocks.getMetadataStrategy.mockRejectedValue(new Error('策略接口 500'))
    await store.loadStrategyForConnection(11)
    expect(store.takeConnectionError(11)).toContain('策略接口 500')
    expect(store.takeConnectionError(11)).toBeUndefined()
  })
})
