import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { DataSource } from '../../api/datasource'
import { useDataSourceStore } from '../../stores/datasource'

const mocks = vi.hoisted(() => ({
  getDataSourceList: vi.fn(),
  duplicateDataSource: vi.fn(),
  batchTestDataSources: vi.fn(),
  batchMoveDataSources: vi.fn(),
  batchDeleteDataSources: vi.fn()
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
  getDbObjects: vi.fn(async () => [])
}))

vi.mock('../../api/datasource', () => ({
  getDataSourceList: mocks.getDataSourceList,
  duplicateDataSource: mocks.duplicateDataSource,
  batchTestDataSources: mocks.batchTestDataSources,
  batchMoveDataSources: mocks.batchMoveDataSources,
  batchDeleteDataSources: mocks.batchDeleteDataSources,
  createDataSource: vi.fn(),
  updateDataSource: vi.fn(),
  deleteDataSource: vi.fn(),
  importBatchConnections: vi.fn(),
  testConnection: vi.fn()
}))

const refreshed: DataSource[] = [{
  id: 20,
  name: 'refreshed',
  dbType: 'POSTGRESQL',
  databaseName: 'app'
}]

describe('datasource store duplicate and batch actions', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setActivePinia(createPinia())
    mocks.getDataSourceList.mockResolvedValue(refreshed)
  })

  it('duplicate returns the created datasource and refreshes exactly once after success', async () => {
    const created = { id: 20, name: 'orders-copy', dbType: 'MYSQL', databaseName: 'orders' }
    mocks.duplicateDataSource.mockResolvedValue(created)
    const store = useDataSourceStore()

    await expect(store.duplicate(7)).resolves.toBe(created)

    expect(mocks.duplicateDataSource).toHaveBeenCalledTimes(1)
    expect(mocks.duplicateDataSource).toHaveBeenCalledWith(7)
    expect(mocks.getDataSourceList).toHaveBeenCalledTimes(1)
    expect(mocks.duplicateDataSource.mock.invocationCallOrder[0])
      .toBeLessThan(mocks.getDataSourceList.mock.invocationCallOrder[0])
    expect(store.dataSources).toEqual(refreshed)
  })

  it('testMany returns aggregate and per-id results without refreshing the datasource list', async () => {
    const result = {
      total: 2,
      success: 1,
      failed: 1,
      items: [
        { id: 7, name: 'orders', success: true, message: '连接成功' },
        { id: 9, name: 'archive', success: false, message: 'timeout' }
      ]
    }
    mocks.batchTestDataSources.mockResolvedValue(result)
    const store = useDataSourceStore()

    await expect(store.testMany([7, 9, 7])).resolves.toBe(result)

    expect(mocks.batchTestDataSources).toHaveBeenCalledTimes(1)
    expect(mocks.batchTestDataSources).toHaveBeenCalledWith([7, 9, 7])
    expect(mocks.getDataSourceList).not.toHaveBeenCalled()
  })

  it('moveMany preserves the folder argument and refreshes exactly once after success', async () => {
    const result = {
      total: 2,
      success: 1,
      failed: 1,
      items: [
        { id: 7, name: 'orders', success: true, message: '文件夹已更新' },
        { id: 404, name: null, success: false, message: '数据源不存在' }
      ]
    }
    mocks.batchMoveDataSources.mockResolvedValue(result)
    const store = useDataSourceStore()

    await expect(store.moveMany([7, 404], '核心业务库')).resolves.toBe(result)

    expect(mocks.batchMoveDataSources).toHaveBeenCalledTimes(1)
    expect(mocks.batchMoveDataSources).toHaveBeenCalledWith([7, 404], '核心业务库')
    expect(mocks.getDataSourceList).toHaveBeenCalledTimes(1)
    expect(mocks.batchMoveDataSources.mock.invocationCallOrder[0])
      .toBeLessThan(mocks.getDataSourceList.mock.invocationCallOrder[0])
  })

  it('removeMany clears only successful local states and refreshes exactly once', async () => {
    const result = {
      total: 2,
      success: 1,
      failed: 1,
      items: [
        { id: 7, name: 'orders', success: true, message: '数据源已删除' },
        { id: 404, name: null, success: false, message: '数据源不存在' }
      ]
    }
    mocks.batchDeleteDataSources.mockResolvedValue(result)
    const store = useDataSourceStore()
    const current: DataSource = { id: 7, name: 'orders', dbType: 'MYSQL', databaseName: 'orders' }
    store.setCurrent(current)
    store.getConnectionState(7)
    store.getConnectionState(404)
    store.getConnectionState(9)

    await expect(store.removeMany([7, 404, 7])).resolves.toBe(result)

    expect(mocks.batchDeleteDataSources).toHaveBeenCalledTimes(1)
    expect(mocks.batchDeleteDataSources).toHaveBeenCalledWith([7, 404, 7])
    expect(mocks.getDataSourceList).toHaveBeenCalledTimes(1)
    expect(mocks.batchDeleteDataSources.mock.invocationCallOrder[0])
      .toBeLessThan(mocks.getDataSourceList.mock.invocationCallOrder[0])
    expect(store.currentDataSource).toBeNull()
    expect(store.connectionStates.has(7)).toBe(false)
    expect(store.connectionStates.has(404)).toBe(true)
    expect(store.connectionStates.has(9)).toBe(true)
  })

  it('does not refresh when a batch mutation fails', async () => {
    mocks.batchMoveDataSources.mockRejectedValue(new Error('request failed'))
    const store = useDataSourceStore()

    await expect(store.moveMany([7], '核心业务库')).rejects.toThrow('request failed')

    expect(mocks.getDataSourceList).not.toHaveBeenCalled()
  })
})
