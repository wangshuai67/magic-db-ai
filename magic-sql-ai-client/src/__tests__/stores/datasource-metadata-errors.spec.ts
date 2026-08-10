import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useDataSourceStore } from '../../stores/datasource'

const mocks = vi.hoisted(() => ({
  getDatabases: vi.fn(),
  getSchemas: vi.fn(),
  getTables: vi.fn(),
  getMetadataStrategy: vi.fn(),
}))

vi.mock('../../api/metadata', () => ({
  getDatabases: mocks.getDatabases,
  getSchemas: mocks.getSchemas,
  getTables: mocks.getTables,
  getMetadataStrategy: mocks.getMetadataStrategy,
  getViews: vi.fn().mockResolvedValue([]),
  getFunctions: vi.fn().mockResolvedValue([]),
  getProcedures: vi.fn().mockResolvedValue([]),
  getTriggers: vi.fn().mockResolvedValue([]),
  getDbObjects: vi.fn().mockResolvedValue([]),
}))

vi.mock('../../api/datasource', () => ({
  getDataSourceList: vi.fn().mockResolvedValue([]),
  createDataSource: vi.fn(),
  updateDataSource: vi.fn(),
  deleteDataSource: vi.fn(),
  testConnection: vi.fn(),
}))

/**
 * 回归背景：树的元数据 loader 为了不让 el-tree 炸掉会吞掉异常并返回 []，
 * 结果"库连不上"和"库里真没表"在界面上完全一样（Oracle 连不上时表现为空树）。
 * 失败原因必须留在 ConnectionState 上，供上层提示一次。
 */
describe('datasource store surfaces swallowed metadata errors', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setActivePinia(createPinia())
  })

  it('records the reason when loading tables fails', async () => {
    const store = useDataSourceStore()
    mocks.getTables.mockRejectedValue({
      response: { data: { message: '连接测试失败: Connection refused: connect' } },
    })

    const tables = await store.loadTablesForDatabase(5284, 'XE')

    expect(tables).toEqual([])
    const state = store.getConnectionState(5284)
    expect(state.status).toBe('offline')
    expect(state.lastError).toBe('连接测试失败: Connection refused: connect')
  })

  it('records the reason when loading schemas fails', async () => {
    const store = useDataSourceStore()
    mocks.getSchemas.mockRejectedValue(new Error('元数据查询失败'))

    await store.loadSchemasForDatabase(9, 'testdb')

    expect(store.getConnectionState(9).lastError).toBe('元数据查询失败')
  })

  it('records the reason when loading databases fails', async () => {
    const store = useDataSourceStore()
    store.dataSources = [{ id: 5284, name: 'Oracle-测试服务器', dbType: 'ORACLE', databaseName: '' }]
    mocks.getDatabases.mockRejectedValue(new Error('Connection refused: connect'))

    await store.loadDatabasesForConnection(5284)

    const state = store.getConnectionState(5284)
    expect(state.status).toBe('offline')
    expect(state.lastError).toBe('Connection refused: connect')
  })

  it('takeConnectionError returns the reason once and then clears it', async () => {
    const store = useDataSourceStore()
    mocks.getTables.mockRejectedValue(new Error('boom'))
    await store.loadTablesForDatabase(7, 'postgres', 'public')

    expect(store.takeConnectionError(7)).toBe('boom')
    expect(store.takeConnectionError(7)).toBeUndefined()
  })

  it('clears a stale error after databases load successfully', async () => {
    const store = useDataSourceStore()
    store.dataSources = [{ id: 3, name: 'PostgreSQL-测试', dbType: 'POSTGRESQL', databaseName: '' }]
    store.getConnectionState(3).lastError = 'previous failure'
    mocks.getDatabases.mockResolvedValue(['postgres'])

    await store.loadDatabasesForConnection(3)

    const state = store.getConnectionState(3)
    expect(state.status).toBe('online')
    expect(state.lastError).toBeUndefined()
  })
})
