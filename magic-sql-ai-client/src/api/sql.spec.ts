import { beforeEach, describe, expect, it, vi } from 'vitest'
import { executeSql, getSqlHistory, searchSqlHistory, explainSqlPlan } from './sql'

const { mockPost, mockGet } = vi.hoisted(() => ({
  mockPost: vi.fn(),
  mockGet: vi.fn()
}))

vi.mock('../utils/request', () => ({
  default: {
    post: (...args: any[]) => mockPost(...args),
    get: (...args: any[]) => mockGet(...args)
  }
}))

describe('sql api', () => {
  beforeEach(() => {
    vi.resetAllMocks()
  })

  it('executeSql posts to /sql/execute', async () => {
    mockPost.mockResolvedValue({ success: true })
    const result = await executeSql({ dataSourceId: 1, sql: 'SELECT 1' })
    expect(mockPost).toHaveBeenCalledWith('/sql/execute', { dataSourceId: 1, sql: 'SELECT 1' }, { signal: undefined })
    expect(result.success).toBe(true)
  })

  it('executeSql passes abort signal', async () => {
    mockPost.mockResolvedValue({ success: true })
    const controller = new AbortController()
    await executeSql({ dataSourceId: 1, sql: 'SELECT 1' }, controller.signal)
    expect(mockPost).toHaveBeenCalledWith('/sql/execute', { dataSourceId: 1, sql: 'SELECT 1' }, { signal: controller.signal })
  })

  it('getSqlHistory gets with params', async () => {
    mockGet.mockResolvedValue([])
    await getSqlHistory(1, 20)
    expect(mockGet).toHaveBeenCalledWith('/sql/history', { params: { dataSourceId: 1, limit: 20 } })
  })

  it('searchSqlHistory gets with search params', async () => {
    mockGet.mockResolvedValue({ records: [], total: 0 })
    await searchSqlHistory({ dataSourceId: 1, keyword: 'user' })
    expect(mockGet).toHaveBeenCalledWith('/sql/history/search', { params: { dataSourceId: 1, keyword: 'user' } })
  })

  it('explainSqlPlan posts to /sql/explain', async () => {
    mockPost.mockResolvedValue({ success: true })
    await explainSqlPlan({ dataSourceId: 1, sql: 'EXPLAIN SELECT 1' })
    expect(mockPost).toHaveBeenCalledWith('/sql/explain', { dataSourceId: 1, sql: 'EXPLAIN SELECT 1' })
  })
})
