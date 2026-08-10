import { describe, it, expect, vi, beforeEach } from 'vitest'

// mock 底层 request + fetch，捕获各 AI 接口的 payload
const postMock = vi.fn()
vi.mock('../utils/request', () => ({
  default: {
    post: (...args: any[]) => postMock(...args),
    get: vi.fn()
  }
}))

import {
  optimizeSql,
  rewriteSql,
  fixSql,
  riskCheckSql,
  explainSql,
  explainSqlStream
} from '../api/ai'

describe('AI 接口 schemaContext 契约', () => {
  beforeEach(() => {
    postMock.mockReset()
    postMock.mockResolvedValue({ rawResponse: '' })
  })

  it('optimizeSql 把 schemaContext 放进 body', async () => {
    await optimizeSql({ sql: 'SELECT 1', dbType: 'MYSQL', schemaContext: '{"tables":["orders"]}' })
    const [url, body] = postMock.mock.calls[0]
    expect(url).toBe('/ai/optimize-sql')
    expect(body.schemaContext).toBe('{"tables":["orders"]}')
    expect(body.sql).toBe('SELECT 1')
  })

  it('rewriteSql 把 schemaContext 放进 body', async () => {
    await rewriteSql({ sql: 'SELECT 1', rewriteType: 'FORMAT', schemaContext: '{"tables":["users"]}' })
    const [url, body] = postMock.mock.calls[0]
    expect(url).toBe('/ai/rewrite-sql')
    expect(body.schemaContext).toBe('{"tables":["users"]}')
  })

  it('fixSql 把 schemaContext 放进 body', async () => {
    await fixSql({ sql: 'SELECT 1', errorMessage: 'boom', schemaContext: '{"tables":["orders"]}' })
    const [url, body] = postMock.mock.calls[0]
    expect(url).toBe('/ai/fix-sql')
    expect(body.schemaContext).toBe('{"tables":["orders"]}')
  })

  it('riskCheckSql 把 schemaContext 放进 body', async () => {
    await riskCheckSql({ sql: 'DELETE FROM orders', schemaContext: '{"tables":["orders"]}' })
    const [url, body] = postMock.mock.calls[0]
    expect(url).toBe('/ai/risk-check-sql')
    expect(body.schemaContext).toBe('{"tables":["orders"]}')
  })

  it('explainSql 把 schemaContext 放进 body', async () => {
    await explainSql('SELECT 1', 'openai', undefined, '{"tables":["orders"]}')
    const [url, body] = postMock.mock.calls[0]
    expect(url).toBe('/ai/explain-sql')
    expect(body.schemaContext).toBe('{"tables":["orders"]}')
    expect(body.sql).toBe('SELECT 1')
    expect(body.modelProvider).toBe('openai')
  })
})

describe('explainSqlStream schemaContext 契约（SSE）', () => {
  it('把 schemaContext 放进 fetch body', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      body: { getReader: () => ({ read: () => Promise.resolve({ done: true, value: undefined }) }) }
    })
    global.fetch = fetchMock as unknown as typeof fetch

    explainSqlStream('SELECT 1', 'openai', {
      onToken: () => {},
      onDone: () => {},
      onError: () => {}
    }, '{"tables":["orders"]}')

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [, init] = fetchMock.mock.calls[0]
    const body = JSON.parse(init.body)
    expect(body.sql).toBe('SELECT 1')
    expect(body.modelProvider).toBe('openai')
    expect(body.schemaContext).toBe('{"tables":["orders"]}')
  })
})
