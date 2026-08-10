import { describe, it, expect, beforeEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'

const mocks = vi.hoisted(() => ({
  getDatabases: vi.fn()
}))

vi.mock('../../api/metadata', () => ({
  getDatabases: mocks.getDatabases,
  getMetadataStrategy: vi.fn(async () => 'SCHEMA_ONLY'),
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

function seedConn(
  store: ReturnType<typeof useDataSourceStore>,
  id: number,
  dbType: string,
  databaseName: string
) {
  ;(store as any).dataSources = [{
    id, name: `conn-${id}`, dbType, host: 'h', port: 1521, username: 'u', databaseName
  }]
}

/** 手动控制的 Promise，用来把「请求在飞」这个状态定住 */
function deferred<T>() {
  let resolve!: (v: T) => void
  let reject!: (e: unknown) => void
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

describe('loadDatabasesForConnection 并发去重', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    mocks.getDatabases.mockReset()
  })

  /**
   * 回归：并发调用曾经命中 `if (state.loading) return state.databases`，
   * 拿到的是 fallback（databaseName）这个乐观占位值。
   * el-tree 懒加载的 resolve() 只会调用一次，占位值会把整棵子树永久钉死。
   * Oracle 最致命：fallback 是 SID（XE），而库节点该显示 schema 列表，SID 永远不在其中，
   * 表现为「连接展开后只有一个 XE 节点，MAGIC_TEST 消失」，只能手动折叠重展开。
   */
  it('第二个并发调用拿到真实库列表，而不是 fallback 占位值', async () => {
    const store = useDataSourceStore()
    seedConn(store, 8, 'ORACLE', 'XE')

    const d = deferred<string[]>()
    mocks.getDatabases.mockReturnValue(d.promise)

    // 调用 1：挂载时的 watch（immediate: true）
    const first = store.loadDatabasesForConnection(8)
    // 调用 2：用户展开连接节点 → loadTreeNode
    const second = store.loadDatabasesForConnection(8)

    d.resolve(['CTXSYS', 'MAGIC_TEST', 'SYSTEM'])

    expect(await first).toEqual(['CTXSYS', 'MAGIC_TEST', 'SYSTEM'])
    expect(await second).toEqual(['CTXSYS', 'MAGIC_TEST', 'SYSTEM'])
    // 去重生效：只打一次后端
    expect(mocks.getDatabases).toHaveBeenCalledTimes(1)
  })

  it('并发失败时两个调用都拿到 fallback，且状态标记为 offline', async () => {
    const store = useDataSourceStore()
    seedConn(store, 8, 'ORACLE', 'XE')

    const d = deferred<string[]>()
    mocks.getDatabases.mockReturnValue(d.promise)

    const first = store.loadDatabasesForConnection(8)
    const second = store.loadDatabasesForConnection(8)
    d.reject(new Error('ORA-12541 no listener'))

    expect(await first).toEqual(['XE'])
    expect(await second).toEqual(['XE'])
    expect(store.getConnectionState(8).status).toBe('offline')
  })

  it('请求结束后释放去重槽位，refresh 能真正重新请求', async () => {
    const store = useDataSourceStore()
    seedConn(store, 8, 'ORACLE', 'XE')

    mocks.getDatabases.mockResolvedValueOnce(['MAGIC_TEST'])
    expect(await store.loadDatabasesForConnection(8)).toEqual(['MAGIC_TEST'])

    mocks.getDatabases.mockResolvedValueOnce(['MAGIC_TEST', 'NEW_SCHEMA'])
    await store.refreshConnection(8)
    expect(store.getConnectionState(8).databases).toEqual(['MAGIC_TEST', 'NEW_SCHEMA'])
    expect(mocks.getDatabases).toHaveBeenCalledTimes(2)
  })

  /**
   * ClickHouse 保留「先返回占位、后台补齐」的行为（库列表查询慢，阻塞展开会卡住树），
   * 但并发调用方必须等到真实结果，不能也拿占位值。
   */
  it('ClickHouse 首个调用返回占位值，并发调用仍等到真实结果', async () => {
    const store = useDataSourceStore()
    seedConn(store, 9, 'CLICKHOUSE', 'default')

    const d = deferred<string[]>()
    mocks.getDatabases.mockReturnValue(d.promise)

    const first = await store.loadDatabasesForConnection(9)
    expect(first).toEqual(['default'])

    const second = store.loadDatabasesForConnection(9)
    d.resolve(['default', 'system'])
    expect(await second).toEqual(['default', 'system'])
    expect(mocks.getDatabases).toHaveBeenCalledTimes(1)
  })
})
