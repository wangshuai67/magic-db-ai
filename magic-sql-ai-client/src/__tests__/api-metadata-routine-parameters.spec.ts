import { describe, it, expect, vi, beforeEach } from 'vitest'

// mock 底层 request，捕获 URL 与 query params
const getMock = vi.fn()
vi.mock('../utils/request', () => ({
  default: {
    get: (...args: any[]) => getMock(...args),
    post: vi.fn()
  }
}))

import { exportObjectDdl, getPackageMembers, getRoutineParameters } from '../api/metadata'

describe('getRoutineParameters', () => {
  beforeEach(() => {
    getMock.mockReset()
    // request 拦截器已剥掉 Result 外壳，get<T> 直接 resolve 成 T
    getMock.mockResolvedValue([])
  })

  it('GET 到 /metadata/routine-parameters，定位参数全部走 query', async () => {
    await getRoutineParameters(7, 'ADD_EMP', 'ORCL', 'HR', 'EMP_PKG')

    expect(getMock).toHaveBeenCalledTimes(1)
    const [url, config] = getMock.mock.calls[0]
    expect(url).toBe('/metadata/routine-parameters')
    expect(config?.params).toEqual({
      dataSourceId: 7,
      routineName: 'ADD_EMP',
      databaseName: 'ORCL',
      schemaName: 'HR',
      packageName: 'EMP_PKG',
      subprogramId: undefined,
      overload: undefined,
      objectKind: undefined,
      argSignature: undefined
    })
  })

  it('databaseName/schemaName/packageName 可选，独立过程调用时为 undefined', async () => {
    await getRoutineParameters(3, 'usp_add')

    const [, config] = getMock.mock.calls[0]
    expect(config?.params).toEqual({
      dataSourceId: 3,
      routineName: 'usp_add',
      databaseName: undefined,
      schemaName: undefined,
      packageName: undefined,
      subprogramId: undefined,
      overload: undefined,
      objectKind: undefined,
      argSignature: undefined
    })
  })

  it('Oracle Package 成员透传 subprogramId / overload 以精确定位重载', async () => {
    await getRoutineParameters(7, 'ADD_EMP', 'ORCL', 'HR', 'EMP_PKG', 3, '2')

    const [, config] = getMock.mock.calls[0]
    expect(config?.params).toEqual({
      dataSourceId: 7,
      routineName: 'ADD_EMP',
      databaseName: 'ORCL',
      schemaName: 'HR',
      packageName: 'EMP_PKG',
      subprogramId: 3,
      overload: '2',
      objectKind: undefined,
      argSignature: undefined
    })
  })

  it('PostgreSQL 透传对象类型与 identity signature', async () => {
    await getRoutineParameters(
      12, 'sync_orders', 'application', 'audit', undefined, undefined, undefined,
      'function', 'integer, text'
    )

    const [, config] = getMock.mock.calls[0]
    expect(config?.params).toMatchObject({
      dataSourceId: 12,
      routineName: 'sync_orders',
      databaseName: 'application',
      schemaName: 'audit',
      objectKind: 'function',
      argSignature: 'integer, text'
    })
  })

  it('SQL Server 用 databaseName 承载 catalog，不需要 packageName', async () => {
    await getRoutineParameters(9, 'usp_add', 'ShopDb', 'dbo')

    const [, config] = getMock.mock.calls[0]
    expect(config?.params).toMatchObject({
      dataSourceId: 9,
      routineName: 'usp_add',
      databaseName: 'ShopDb',
      schemaName: 'dbo',
      packageName: undefined,
      subprogramId: undefined,
      overload: undefined
    })
  })

  it('透传后端返回的强类型参数列表', async () => {
    getMock.mockResolvedValue([
      { name: 'P_NAME', dataType: 'VARCHAR2', mode: 'IN', ordinal: 1, defaultKnowledge: 'NO' },
      { name: 'P_TOTAL', dataType: 'NUMBER', mode: 'INOUT', ordinal: 2, defaultKnowledge: 'UNKNOWN' }
    ])

    const res = await getRoutineParameters(7, 'ADD_EMP')
    expect(res).toHaveLength(2)
    expect(res[1]).toMatchObject({ mode: 'INOUT', defaultKnowledge: 'UNKNOWN' })
  })
})

describe('exportObjectDdl', () => {
  it('PostgreSQL trigger 透传 parentTableName 精确定位所属表', async () => {
    getMock.mockResolvedValue('CREATE TRIGGER trg_changed ...')

    await exportObjectDdl(12, 'trigger', 'trg_changed', 'application', 'audit', 'orders')

    expect(getMock).toHaveBeenCalledWith('/metadata/ddl/object', {
      params: {
        dataSourceId: 12,
        objectKind: 'trigger',
        objectName: 'trg_changed',
        databaseName: 'application',
        schemaName: 'audit',
        parentTableName: 'orders'
      }
    })
  })
})

describe('getPackageMembers', () => {
  beforeEach(() => {
    getMock.mockReset()
    getMock.mockResolvedValue([])
  })

  it('GET 到 /metadata/package-members，packageName 与定位参数走 query', async () => {
    await getPackageMembers(7, 'ORDER_PKG', 'ORCL', 'HR')

    expect(getMock).toHaveBeenCalledTimes(1)
    const [url, config] = getMock.mock.calls[0]
    expect(url).toBe('/metadata/package-members')
    expect(config?.params).toEqual({
      dataSourceId: 7,
      packageName: 'ORDER_PKG',
      databaseName: 'ORCL',
      schemaName: 'HR'
    })
  })

  it('省略可选定位参数时不编造默认值', async () => {
    await getPackageMembers(7, 'ORDER_PKG')

    const [, config] = getMock.mock.calls[0]
    expect(config?.params).toEqual({
      dataSourceId: 7,
      packageName: 'ORDER_PKG',
      databaseName: undefined,
      schemaName: undefined
    })
  })

  it('透传成员的重载身份与签名', async () => {
    getMock.mockResolvedValue([
      { name: 'CREATE_ORDER', objectType: 'procedure', packageName: 'ORDER_PKG',
        subprogramId: 2, overload: '1', signature: '(NUMBER, VARCHAR2)' },
      { name: 'CREATE_ORDER', objectType: 'procedure', packageName: 'ORDER_PKG',
        subprogramId: 3, overload: '2', signature: '(NUMBER)' }
    ])

    const res = await getPackageMembers(7, 'ORDER_PKG')
    expect(res).toHaveLength(2)
    expect(res[0]).toMatchObject({ subprogramId: 2, overload: '1' })
    expect(res[1]).toMatchObject({ subprogramId: 3, overload: '2' })
  })

  it('非 Oracle 数据源返回空数组而不是报错', async () => {
    const res = await getPackageMembers(9, 'ANY', 'SalesDb', 'dbo')
    expect(res).toEqual([])
  })
})
