import { beforeEach, describe, expect, expectTypeOf, it, vi } from 'vitest'

const request = vi.hoisted(() => ({
  get: vi.fn(),
}))

vi.mock('../utils/request', () => ({
  default: request,
}))

import { getDbTypes, type DbTypeMeta } from '../api/datasource'

describe('datasource database type API', () => {
  beforeEach(() => vi.clearAllMocks())

  it('returns the typed shared database type catalog', async () => {
    const dbTypes: DbTypeMeta[] = [
      { name: 'MYSQL', displayName: 'MySQL', driverClass: 'com.mysql.cj.jdbc.Driver' },
      { name: 'NEO4J', displayName: 'Neo4j', driverClass: 'org.neo4j.jdbc.Neo4jDriver' },
    ]
    request.get.mockResolvedValue(dbTypes)

    const response = getDbTypes()
    expectTypeOf(response).toEqualTypeOf<Promise<DbTypeMeta[]>>()
    await expect(response).resolves.toBe(dbTypes)
    expect(request.get).toHaveBeenCalledOnce()
    expect(request.get).toHaveBeenCalledWith('/db-types')
  })
})
