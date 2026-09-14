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

  it('失败不写入成功缓存，修复后可重试且区分真实空列表', async () => {
    const store = useDataSourceStore()
    mocks.getTables.mockRejectedValueOnce(new Error('暂时失败')).mockResolvedValueOnce([])

    expect(await store.loadTablesForDatabase(7, 'postgres', 'public')).toEqual([])
    const firstState = store.getConnectionState(7)
    expect(firstState.tablesMap).not.toHaveProperty('postgres/public')
    expect(firstState.tablesErrors['postgres/public']).toBe('暂时失败')

    expect(await store.loadTablesForDatabase(7, 'postgres', 'public')).toEqual([])
    const secondState = store.getConnectionState(7)
    expect(mocks.getTables).toHaveBeenCalledTimes(2)
    expect(secondState.tablesMap['postgres/public']).toEqual([])
    expect(secondState.tablesErrors).not.toHaveProperty('postgres/public')
  })
  it('deduplicates concurrent table loads and exposes loading state', async () => {
    const store = useDataSourceStore()
    let resolve!: (value: string[]) => void
    mocks.getTables.mockReturnValueOnce(new Promise<string[]>(r => { resolve = r }))
    const first = store.loadTablesForDatabase(11, 'db', 'public')
    expect(store.getConnectionState(11).tablesLoading?.['db/public']).toBe(true)
    const second = store.loadTablesForDatabase(11, 'db', 'public')
    expect(mocks.getTables).toHaveBeenCalledTimes(1)
    resolve(['orders'])
    await expect(Promise.all([first, second])).resolves.toEqual([['orders'], ['orders']])
    expect(store.getConnectionState(11).tablesLoading?.['db/public']).toBeUndefined()
  })

  it('does not let a removed connection promise recreate or update state', async () => {
    const store = useDataSourceStore()
    let resolve!: (value: string[]) => void
    mocks.getTables.mockReturnValueOnce(new Promise<string[]>(r => { resolve = r }))
    const pending = store.loadTablesForDatabase(12, 'db')
    store.removeConnectionState(12)
    resolve(['stale'])
    await pending
    expect(store.getConnectionState(12).tablesMap).not.toHaveProperty('db', ['stale'])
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
