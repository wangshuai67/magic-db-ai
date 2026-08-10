import { describe, it, expect, vi, beforeEach } from 'vitest'

// mock 底层 request，捕获 URL/body/params
const postMock = vi.fn()
vi.mock('../utils/request', () => ({
  default: {
    post: (...args: any[]) => postMock(...args),
    get: vi.fn()
  }
}))

import { getSchemaContextForSql } from '../api/metadata'

describe('getSchemaContextForSql', () => {
  beforeEach(() => {
    postMock.mockReset()
    postMock.mockResolvedValue({ tables: ['orders'], columns: {}, columnDetails: {} })
  })

  it('POST 到 /metadata/sql-schema-context，SQL 走 body、定位参数走 params', async () => {
    await getSchemaContextForSql(7, 'SELECT * FROM orders', 'shop', 'public')

    expect(postMock).toHaveBeenCalledTimes(1)
    const [url, body, config] = postMock.mock.calls[0]
    expect(url).toBe('/metadata/sql-schema-context')
    // SQL 放 body，避免超长 SQL 撑爆 query string
    expect(body).toEqual({ sql: 'SELECT * FROM orders' })
    expect(config?.params).toEqual({
      dataSourceId: 7,
      databaseName: 'shop',
      schemaName: 'public'
    })
    expect(config?.errorMode).toBe('silent')
  })

  it('databaseName/schemaName 可选，缺省时为 undefined', async () => {
    await getSchemaContextForSql(3, 'SELECT 1')

    const [, body, config] = postMock.mock.calls[0]
    expect(body).toEqual({ sql: 'SELECT 1' })
    expect(config?.params).toEqual({
      dataSourceId: 3,
      databaseName: undefined,
      schemaName: undefined
    })
  })
})
