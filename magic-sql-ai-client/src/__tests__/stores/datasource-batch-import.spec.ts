import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { BatchImportRequest, DataSource, ImportResult } from '../../api/datasource'
import { useDataSourceStore } from '../../stores/datasource'

const mocks = vi.hoisted(() => ({
  getDataSourceList: vi.fn(),
  importBatchConnections: vi.fn()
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
  importBatchConnections: mocks.importBatchConnections,
  createDataSource: vi.fn(),
  updateDataSource: vi.fn(),
  deleteDataSource: vi.fn(),
  testConnection: vi.fn()
}))

describe('datasource store batch import', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setActivePinia(createPinia())
  })

  it('returns ImportResult and refreshes the datasource list exactly once after import', async () => {
    const request: BatchImportRequest = {
      version: 1,
      source: 'json',
      connections: [{
        name: 'staging-orders',
        dbType: 'POSTGRESQL',
        databaseName: 'orders',
        environment: 'STAGING'
      }]
    }
    const result: ImportResult = {
      success: 1,
      failed: 0,
      errors: [],
      names: ['staging-orders']
    }
    const refreshed: DataSource[] = [{
      id: 9,
      name: 'staging-orders',
      dbType: 'POSTGRESQL',
      databaseName: 'orders',
      environment: 'STAGING'
    }]
    mocks.importBatchConnections.mockResolvedValue(result)
    mocks.getDataSourceList.mockResolvedValue(refreshed)
    const store = useDataSourceStore()

    await expect(store.importBatch(request)).resolves.toBe(result)

    expect(mocks.importBatchConnections).toHaveBeenCalledTimes(1)
    expect(mocks.importBatchConnections).toHaveBeenCalledWith(request)
    expect(mocks.getDataSourceList).toHaveBeenCalledTimes(1)
    expect(mocks.importBatchConnections.mock.invocationCallOrder[0])
      .toBeLessThan(mocks.getDataSourceList.mock.invocationCallOrder[0])
    expect(store.dataSources).toEqual(refreshed)
  })
})
