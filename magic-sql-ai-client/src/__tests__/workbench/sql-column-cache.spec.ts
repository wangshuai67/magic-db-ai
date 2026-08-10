import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { getTableDetail } = vi.hoisted(() => ({
  getTableDetail: vi.fn()
}))

vi.mock('../../api/metadata', () => ({
  getTableDetail
}))

import { createColumnResolver, clearColumnCache } from '../../utils/workbench/sqlColumnCache'

function detail(columns: string[]) {
  return { tableName: 't', tableComment: '', columns: columns.map(c => ({ columnName: c })), indices: [] }
}

describe('sqlColumnCache — lazy per-table resolver', () => {
  beforeEach(() => {
    clearColumnCache()
    getTableDetail.mockReset()
  })
  afterEach(() => clearColumnCache())

  it('loads columns via getTableDetail and maps columnName', async () => {
    getTableDetail.mockResolvedValueOnce(detail(['id', 'name']))
    const resolver = createColumnResolver({ dataSourceId: 1, database: 'shop' })
    const cols = await resolver.load('users')
    expect(cols).toEqual(['id', 'name'])
    expect(getTableDetail).toHaveBeenCalledWith(1, 'users', 'shop', undefined)
  })

  it('caches after first load — second load does not call getTableDetail again', async () => {
    getTableDetail.mockResolvedValueOnce(detail(['id']))
    const resolver = createColumnResolver({ dataSourceId: 1, database: 'shop' })
    await resolver.load('users')
    await resolver.load('users')
    expect(getTableDetail).toHaveBeenCalledTimes(1)
    expect(resolver.getCached('users')).toEqual(['id'])
  })

  it('de-duplicates concurrent loads of the same table into one request', async () => {
    let resolveFn: (v: unknown) => void = () => {}
    getTableDetail.mockReturnValueOnce(new Promise(res => { resolveFn = res }))
    const resolver = createColumnResolver({ dataSourceId: 1 })
    const p1 = resolver.load('users')
    const p2 = resolver.load('users')
    resolveFn(detail(['id', 'x']))
    const [a, b] = await Promise.all([p1, p2])
    expect(a).toEqual(['id', 'x'])
    expect(b).toEqual(['id', 'x'])
    expect(getTableDetail).toHaveBeenCalledTimes(1)
  })

  it('getCached returns undefined before load, columns after', async () => {
    getTableDetail.mockResolvedValueOnce(detail(['id']))
    const resolver = createColumnResolver({ dataSourceId: 1 })
    expect(resolver.getCached('users')).toBeUndefined()
    await resolver.load('users')
    expect(resolver.getCached('users')).toEqual(['id'])
  })

  it('cache key includes database — same table in different db is separate', async () => {
    getTableDetail.mockResolvedValueOnce(detail(['a'])).mockResolvedValueOnce(detail(['b']))
    const r1 = createColumnResolver({ dataSourceId: 1, database: 'db1' })
    const r2 = createColumnResolver({ dataSourceId: 1, database: 'db2' })
    expect(await r1.load('t')).toEqual(['a'])
    expect(await r2.load('t')).toEqual(['b'])
    expect(getTableDetail).toHaveBeenCalledTimes(2)
  })

  it('clearColumnCache(dataSourceId) drops only that data source', async () => {
    getTableDetail.mockResolvedValue(detail(['id']))
    const r1 = createColumnResolver({ dataSourceId: 1 })
    const r2 = createColumnResolver({ dataSourceId: 2 })
    await r1.load('users')
    await r2.load('users')
    clearColumnCache(1)
    expect(r1.getCached('users')).toBeUndefined()
    expect(r2.getCached('users')).toEqual(['id'])
  })

  it('clearColumnCache() with no arg drops everything', async () => {
    getTableDetail.mockResolvedValue(detail(['id']))
    const r1 = createColumnResolver({ dataSourceId: 1 })
    const r2 = createColumnResolver({ dataSourceId: 2 })
    await r1.load('users')
    await r2.load('users')
    clearColumnCache()
    expect(r1.getCached('users')).toBeUndefined()
    expect(r2.getCached('users')).toBeUndefined()
  })

  it('failed getTableDetail resolves to empty and does not poison the cache', async () => {
    getTableDetail.mockRejectedValueOnce(new Error('boom'))
    const resolver = createColumnResolver({ dataSourceId: 1 })
    const cols = await resolver.load('users')
    expect(cols).toEqual([])
    // Not cached → a subsequent call retries.
    expect(resolver.getCached('users')).toBeUndefined()
    getTableDetail.mockResolvedValueOnce(detail(['id']))
    expect(await resolver.load('users')).toEqual(['id'])
  })
})
