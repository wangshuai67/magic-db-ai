import { beforeEach, describe, expect, it, vi } from 'vitest'

const { post } = vi.hoisted(() => ({ post: vi.fn() }))

vi.mock('../utils/request', () => ({
  default: { post }
}))

import { importBatchConnections } from '../api/datasource'
import type { BatchImportRequest } from '../api/datasource'

describe('datasource batch import API', () => {
  beforeEach(() => post.mockReset())

  it('posts connections with their environment to the batch endpoint and returns ImportResult', async () => {
    const request: BatchImportRequest = {
      version: 1,
      source: 'json',
      connections: [{
        name: 'prod-orders',
        dbType: 'MYSQL',
        host: 'db.internal',
        port: 3306,
        databaseName: 'orders',
        username: 'reader',
        environment: 'PROD'
      }]
    }
    const result = { success: 1, failed: 0, errors: [], names: ['prod-orders'] }
    post.mockResolvedValue(result)

    await expect(importBatchConnections(request)).resolves.toBe(result)

    expect(post).toHaveBeenCalledTimes(1)
    expect(post).toHaveBeenCalledWith('/datasource/import/batch', request)
  })
})
