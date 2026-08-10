import { beforeEach, describe, expect, it, vi } from 'vitest'
import request from '../../utils/request'
import {
  getDatabaseCapabilities,
  getDatabaseCapability,
} from '../../api/databaseCapabilities'

vi.mock('../../utils/request', () => ({
  default: {
    get: vi.fn(),
  },
}))

const mockedGet = vi.mocked(request.get)

describe('database capability API', () => {
  beforeEach(() => {
    mockedGet.mockReset()
  })

  it('uses the server-owned manifest endpoint', async () => {
    mockedGet.mockResolvedValueOnce([{ databaseType: 'MYSQL' }])

    await expect(getDatabaseCapabilities()).resolves.toEqual([{ databaseType: 'MYSQL' }])
    expect(mockedGet).toHaveBeenCalledWith('/db-types/capabilities')
  })

  it('rejects a blank database type without issuing a request', async () => {
    await expect(getDatabaseCapability('   ')).rejects.toThrow('Database type is required')
    expect(mockedGet).not.toHaveBeenCalled()
  })

  it('encodes a single database type as a path segment', async () => {
    mockedGet.mockResolvedValueOnce({ databaseType: 'SQL SERVER' })

    await getDatabaseCapability(' SQL SERVER ')

    expect(mockedGet).toHaveBeenCalledWith('/db-types/capabilities/SQL%20SERVER')
  })
})
