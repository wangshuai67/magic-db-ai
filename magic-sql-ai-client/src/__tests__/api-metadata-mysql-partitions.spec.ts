import { describe, expect, it, vi, beforeEach } from 'vitest'

const getMock = vi.fn()
vi.mock('../utils/request', () => ({
  default: {
    get: (...args: any[]) => getMock(...args)
  }
}))

import { getMySqlPartitions } from '../api/mysqlPartitions'

describe('getMySqlPartitions', () => {
  beforeEach(() => getMock.mockReset())

  it('requests the scoped MySQL partition metadata endpoint', async () => {
    const response = { data: [{ partitionName: 'p0', subpartitions: [] }] }
    getMock.mockResolvedValue(response)

    await expect(getMySqlPartitions(7, 'shop', 'orders')).resolves.toBe(response)
    expect(getMock).toHaveBeenCalledWith('/mysql/partitions', {
      params: {
        dataSourceId: 7,
        databaseName: 'shop',
        tableName: 'orders'
      }
    })
  })
})
