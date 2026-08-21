import { beforeEach, describe, expect, it, vi } from 'vitest'
import request from '@/utils/request'
import {
  vectorCollections,
  vectorCollectionDetail,
  vectorQuery,
  vectorTestConnection,
} from '@/api/vector'

vi.mock('@/utils/request')

/**
 * 钉住与后端的 API 契约（docs/vector-db-support/qdrant接入方案-2026-08-19.md）：
 * 全部 POST + Result 包装；collections/collection-detail/query 的 body 与 NoSQL 一致用 { dataSourceId }。
 */
describe('Vector API（Qdrant）契约', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('test-connection 透传数据源表单 DTO', async () => {
    vi.mocked(request.post).mockResolvedValue(true)
    const dto = { name: 'q', dbType: 'Qdrant', host: '127.0.0.1', port: 6333, password: 'api-key' }

    const ok = await vectorTestConnection(dto)

    expect(request.post).toHaveBeenCalledWith('/vector/test-connection', dto)
    expect(ok).toBe(true)
  })

  it('collections 以 { dataSourceId } 为 body', async () => {
    vi.mocked(request.post).mockResolvedValue([{ name: 'docs', dimension: 128 }])

    const list = await vectorCollections(7)

    expect(request.post).toHaveBeenCalledWith('/vector/collections', { dataSourceId: 7 })
    expect(list[0]).toEqual({ name: 'docs', dimension: 128 })
  })

  it('collection-detail 以 { dataSourceId, collection } 为 body', async () => {
    vi.mocked(request.post).mockResolvedValue({ name: 'docs', dimension: null })

    const detail = await vectorCollectionDetail(7, 'docs')

    expect(request.post).toHaveBeenCalledWith('/vector/collection-detail', { dataSourceId: 7, collection: 'docs' })
    expect(detail.dimension).toBeNull()
  })

  it('query 以 { dataSourceId, query } 为 body，结果与 NoSqlResultVO 同构', async () => {
    vi.mocked(request.post).mockResolvedValue({
      success: true,
      message: '',
      columns: ['id', 'score'],
      data: [{ id: 1, score: 0.9 }],
      executionTime: 12,
      rowCount: 1,
    })

    const result = await vectorQuery(7, 'POST /collections/docs/points/scroll\n{"limit":50}')

    expect(request.post).toHaveBeenCalledWith('/vector/query', {
      dataSourceId: 7,
      query: 'POST /collections/docs/points/scroll\n{"limit":50}',
    })
    expect(result.success).toBe(true)
    expect(result.columns).toEqual(['id', 'score'])
    expect(result.rowCount).toBe(1)
  })
})
