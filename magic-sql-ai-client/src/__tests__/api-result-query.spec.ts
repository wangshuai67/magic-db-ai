import { beforeEach, describe, expect, it, vi } from 'vitest'

const { post } = vi.hoisted(() => ({ post: vi.fn() }))
vi.mock('../utils/request', () => ({
  default: { post }
}))

import { countResultRows, queryResultPage } from '../api/sql'

const params = {
  dataSourceId: 7,
  baseSql: 'SELECT id, name FROM users',
  columns: ['id', 'name'],
  filters: [{ column: 'name', operator: 'CONTAINS' as const, value: "x' OR 1=1 --" }],
  sorts: [{ column: 'id', direction: 'DESC' as const }],
  offset: 0,
  limit: 100,
  executionId: 'result-query-1'
}

describe('结构化结果查询 API', () => {
  beforeEach(() => post.mockReset())

  it('分页请求走专用端点并透传结构化规则和 AbortSignal', async () => {
    const signal = new AbortController().signal
    post.mockResolvedValue({ supported: true })

    await queryResultPage(params, signal)

    expect(post).toHaveBeenCalledWith('/sql/result-query/page', params, { signal })
    expect(post.mock.calls[0][1]).not.toHaveProperty('sql')
  })

  it('总数请求走独立端点，不复用普通 SQL count', async () => {
    const signal = new AbortController().signal
    post.mockResolvedValue({ supported: true })

    await countResultRows(params, signal)

    expect(post).toHaveBeenCalledWith('/sql/result-query/count', params, { signal })
  })
})
