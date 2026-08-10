import { describe, expect, it } from 'vitest'
import {
  buildPackageNodes,
  buildRoutineNodes,
  routineNodeLabel,
} from '../../utils/workbench/routineObjectTree'
import { groupPackages, dbObjectIdentity } from '../../types/databaseObject'
import type { DbObjectInfo } from '../../types/databaseObject'

const ctx = { connId: 3, dbType: 'ORACLE', dbName: 'XE', schemaName: 'HR', idPrefix: '3-XE-HR' }

function obj(partial: Partial<DbObjectInfo> & Pick<DbObjectInfo, 'name' | 'objectType'>): DbObjectInfo {
  return { schemaName: 'HR', ...partial }
}

describe('routine object tree nodes', () => {
  it('carries schema, objectType and full metadata on routine nodes', () => {
    const nodes = buildRoutineNodes(
      [obj({ name: 'CALC_TAX', objectType: 'function', valid: true, signature: 'FUNCTION' })],
      'function',
      ctx,
    )

    expect(nodes).toHaveLength(1)
    expect(nodes[0].nodeKind).toBe('dbObject')
    expect(nodes[0].objectKind).toBe('function')
    expect(nodes[0].schemaName).toBe('HR')
    expect(nodes[0].objectInfo?.signature).toBe('FUNCTION')
    expect(nodes[0].isLeaf).toBe(true)
  })

  it('prefers the schema returned by the database over the requested one', () => {
    const nodes = buildRoutineNodes(
      [obj({ name: 'P1', objectType: 'procedure', schemaName: 'SALES' })],
      'procedure',
      { ...ctx, schemaName: undefined },
    )
    expect(nodes[0].schemaName).toBe('SALES')
  })

  it('filters by object type and excludes package members', () => {
    const nodes = buildRoutineNodes(
      [
        obj({ name: 'F1', objectType: 'function' }),
        obj({ name: 'P1', objectType: 'procedure' }),
        obj({ name: 'INNER_F', objectType: 'function', packageName: 'ORDER_PKG' }),
      ],
      'function',
      ctx,
    )
    expect(nodes.map(n => n.name)).toEqual(['F1'])
  })

  it('marks invalid objects but never claims unknown status is valid', () => {
    expect(routineNodeLabel(obj({ name: 'BAD_PKG', objectType: 'package', valid: false }))).toBe('BAD_PKG（失效）')
    expect(routineNodeLabel(obj({ name: 'OK_PKG', objectType: 'package', valid: true }))).toBe('OK_PKG')
    // valid 为 null / undefined 表示数据库未提供，不加任何标记
    expect(routineNodeLabel(obj({ name: 'UNK_PKG', objectType: 'package', valid: null }))).toBe('UNK_PKG')
    expect(routineNodeLabel(obj({ name: 'UNK2', objectType: 'package' }))).toBe('UNK2')
  })

  it('renders 程序包 → 包规范 / 包体 with the group node not being a db object', () => {
    const nodes = buildPackageNodes([
      obj({ name: 'ORDER_PKG', objectType: 'package', signature: 'PACKAGE' }),
      obj({ name: 'ORDER_PKG', objectType: 'package_body', signature: 'PACKAGE BODY' }),
    ], ctx)

    expect(nodes).toHaveLength(1)
    expect(nodes[0].name).toBe('ORDER_PKG')
    expect(nodes[0].nodeKind).toBe('packageGroup')
    expect(nodes[0].objectKind).toBeUndefined()
    expect(nodes[0].children?.map(c => c.name)).toEqual(['包规范', '包体'])
    expect(nodes[0].children?.map(c => c.objectKind)).toEqual(['package', 'package_body'])
    // 子节点保留真实对象名，供 DDL 标签与导出使用
    expect(nodes[0].children?.map(c => c.objectInfo?.name)).toEqual(['ORDER_PKG', 'ORDER_PKG'])
  })

  it('omits the body node when the package has no body', () => {
    const nodes = buildPackageNodes([obj({ name: 'SPEC_ONLY', objectType: 'package' })], ctx)
    expect(nodes[0].children?.map(c => c.name)).toEqual(['包规范'])
  })

  it('keeps same-named packages in different schemas apart', () => {
    const nodes = buildPackageNodes([
      obj({ name: 'ORDER_PKG', objectType: 'package', schemaName: 'HR' }),
      obj({ name: 'ORDER_PKG', objectType: 'package', schemaName: 'SALES' }),
    ], ctx)

    expect(nodes).toHaveLength(2)
    expect(new Set(nodes.map(n => n.id)).size).toBe(2)
  })

  it('gives spec and body distinct identities and node ids', () => {
    const spec = obj({ name: 'ORDER_PKG', objectType: 'package' })
    const body = obj({ name: 'ORDER_PKG', objectType: 'package_body' })
    expect(dbObjectIdentity(spec)).not.toBe(dbObjectIdentity(body))

    const children = buildPackageNodes([spec, body], ctx)[0].children || []
    expect(new Set(children.map(c => c.id)).size).toBe(2)
  })

  it('groups packages by name in stable order and ignores other object types', () => {
    const groups = groupPackages([
      obj({ name: 'B_PKG', objectType: 'package' }),
      obj({ name: 'A_PKG', objectType: 'package' }),
      obj({ name: 'A_FUNC', objectType: 'function' }),
    ])
    expect(groups.map(g => g.name)).toEqual(['A_PKG', 'B_PKG'])
  })
})
