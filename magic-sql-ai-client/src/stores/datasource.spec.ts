import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useDataSourceStore } from './datasource'
import * as datasourceApi from '../api/datasource'

vi.mock('../api/datasource')
vi.mock('../api/metadata', () => ({
  getDatabases: vi.fn(),
  getMetadataStrategy: vi.fn(),
  getSchemas: vi.fn(),
  getTables: vi.fn(),
  getViews: vi.fn(),
  getFunctions: vi.fn(),
  getProcedures: vi.fn(),
  getTriggers: vi.fn()
}))

describe('datasource store', () => {
  beforeEach(() => {
    localStorage.clear()
    setActivePinia(createPinia())
    vi.resetAllMocks()
  })

  it('initial state is empty', () => {
    const store = useDataSourceStore()
    expect(store.dataSources).toEqual([])
    expect(store.current).toBeNull()
    expect(store.loading).toBe(false)
  })

  it('fetchDataSources populates list', async () => {
    const store = useDataSourceStore()
    vi.mocked(datasourceApi.getDataSourceList).mockResolvedValue([
      { id: 1, name: 'SQLite', dbType: 'SQLITE' }
    ] as any)

    const result = await store.fetchDataSources()

    expect(result).toHaveLength(1)
    expect(store.dataSources).toHaveLength(1)
    expect(store.loading).toBe(false)
  })

  it('setCurrent updates current datasource', () => {
    const store = useDataSourceStore()
    const ds = { id: 1, name: 'SQLite', dbType: 'SQLITE' } as any
    store.setCurrent(ds)
    expect(store.current).toEqual(ds)
  })
})
