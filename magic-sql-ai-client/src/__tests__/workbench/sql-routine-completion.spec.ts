import { describe, expect, it, vi } from 'vitest'

import { createSqlRoutineResolver } from '../../utils/workbench/sqlRoutineCompletion'
import type { DbObjectInfo } from '../../types/databaseObject'

function object(name: string, objectType: string, patch: Partial<DbObjectInfo> = {}): DbObjectInfo {
  return { name, objectType, schemaName: 'APP', ...patch }
}

describe('createSqlRoutineResolver', () => {
  it('顶层函数/过程/Package 并发加载一次并缓存', async () => {
    const loadObjects = vi.fn(async (kind: 'function' | 'procedure' | 'package') => {
      if (kind === 'function') return [object('GET_EMP', 'function')]
      if (kind === 'procedure') return [object('ADD_EMP', 'procedure')]
      return [object('ORDER_PKG', 'package'), object('ORDER_PKG', 'package')]
    })
    const resolver = createSqlRoutineResolver({
      loadObjects,
      loadPackageMembers: vi.fn(),
    })

    const [first, second] = await Promise.all([resolver.getScope(), resolver.getScope()])

    expect(first).toEqual(second)
    expect(loadObjects).toHaveBeenCalledTimes(3)
    expect(first.routines.map(r => r.name)).toEqual(['GET_EMP', 'ADD_EMP'])
    expect(first.packages).toEqual(['ORDER_PKG'])
  })

  it('Package 成员只在显式请求时加载，并按 Package 缓存', async () => {
    const loadPackageMembers = vi.fn().mockResolvedValue([
      object('CREATE_ORDER', 'procedure', {
        packageName: 'ORDER_PKG', signature: '(NUMBER)', subprogramId: 2, overload: '1',
      }),
    ])
    const resolver = createSqlRoutineResolver({
      loadObjects: vi.fn().mockResolvedValue([]),
      loadPackageMembers,
    })

    await resolver.getScope()
    expect(loadPackageMembers).not.toHaveBeenCalled()

    const first = await resolver.getPackageMembers('ORDER_PKG')
    const second = await resolver.getPackageMembers('order_pkg')
    expect(loadPackageMembers).toHaveBeenCalledTimes(1)
    expect(first).toEqual(second)
    expect(first[0]).toMatchObject({
      name: 'CREATE_ORDER', kind: 'procedure', packageName: 'ORDER_PKG', signature: '(NUMBER)',
    })
  })

  it('失败不写缓存，下一次补全允许重试', async () => {
    const loadPackageMembers = vi.fn()
      .mockRejectedValueOnce(new Error('temporary'))
      .mockResolvedValueOnce([object('RESET', 'procedure', { packageName: 'ORDER_PKG' })])
    const resolver = createSqlRoutineResolver({
      loadObjects: vi.fn().mockResolvedValue([]),
      loadPackageMembers,
    })

    await expect(resolver.getPackageMembers('ORDER_PKG')).rejects.toThrow('temporary')
    await expect(resolver.getPackageMembers('ORDER_PKG')).resolves.toHaveLength(1)
    expect(loadPackageMembers).toHaveBeenCalledTimes(2)
  })
})
