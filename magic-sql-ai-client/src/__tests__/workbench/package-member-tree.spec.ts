import { describe, expect, it, vi } from 'vitest'

import {
  buildPackageMemberNodes,
  buildPackageNodes,
  loadPackageMemberNodes,
  packageMemberLabel,
} from '../../utils/workbench/routineObjectTree'
import type { DbObjectInfo } from '../../types/databaseObject'

const CTX = {
  connId: 1,
  dbType: 'ORACLE',
  dbName: 'ORCL',
  schemaName: 'HR',
  idPrefix: 'p',
}

function member(patch: Partial<DbObjectInfo>): DbObjectInfo {
  return {
    name: 'CREATE_ORDER',
    objectType: 'procedure',
    schemaName: 'HR',
    packageName: 'ORDER_PKG',
    ...patch,
  } as DbObjectInfo
}

describe('Package 成员标签', () => {
  it('过程与函数分别带 PROCEDURE / FUNCTION 前缀和签名', () => {
    expect(packageMemberLabel(member({ signature: '(NUMBER, VARCHAR2)' })))
      .toBe('PROCEDURE CREATE_ORDER(NUMBER, VARCHAR2)')
    expect(packageMemberLabel(member({
      name: 'GET_TOTAL', objectType: 'function', signature: '(NUMBER) RETURN NUMBER',
    }))).toBe('FUNCTION GET_TOTAL(NUMBER) RETURN NUMBER')
  })

  it('签名缺失只显示名称，不伪造空括号', () => {
    // 空括号会把「签名未知」说成「无参」，属于不诚实降级
    expect(packageMemberLabel(member({ signature: null }))).toBe('PROCEDURE CREATE_ORDER')
    expect(packageMemberLabel(member({ signature: undefined }))).toBe('PROCEDURE CREATE_ORDER')
  })

  it('无参成员的空括号签名照实显示', () => {
    expect(packageMemberLabel(member({ name: 'RESET', signature: '()' }))).toBe('PROCEDURE RESET()')
  })
})

describe('Package 成员节点', () => {
  it('同名重载生成不同的节点 id，不互相覆盖', () => {
    const nodes = buildPackageMemberNodes([
      member({ subprogramId: 2, overload: '1', signature: '(NUMBER, VARCHAR2)' }),
      member({ subprogramId: 3, overload: '2', signature: '(NUMBER)' }),
    ], 'ORDER_PKG', CTX)

    expect(nodes).toHaveLength(2)
    expect(nodes[0].id).not.toBe(nodes[1].id)
    expect(new Set(nodes.map(n => n.id)).size).toBe(2)
  })

  it('subprogramId 相同但 overload 不同时 id 仍然唯一', () => {
    const nodes = buildPackageMemberNodes([
      member({ subprogramId: 7, overload: '1' }),
      member({ subprogramId: 7, overload: '2' }),
    ], 'ORDER_PKG', CTX)

    expect(new Set(nodes.map(n => n.id)).size).toBe(2)
  })

  it('节点携带重载身份，供后续查参数使用', () => {
    const [node] = buildPackageMemberNodes([
      member({ subprogramId: 2, overload: '1' }),
    ], 'ORDER_PKG', CTX)

    expect(node.subprogramId).toBe(2)
    expect(node.overload).toBe('1')
    expect(node.packageName).toBe('ORDER_PKG')
    expect(node.objectKind).toBe('procedure')
    expect(node.isLeaf).toBe(true)
    expect(node.nodeKind).toBe('dbObject')
  })

  it('无重载时 subprogramId / overload 为 undefined 而非 null', () => {
    const [node] = buildPackageMemberNodes([
      member({ name: 'RESET', subprogramId: 6, overload: null }),
    ], 'ORDER_PKG', CTX)

    expect(node.overload).toBeUndefined()
    expect(node.subprogramId).toBe(6)
  })

  it('owner 以数据库返回值为准，缺失时回落到上下文 schema', () => {
    const [fromRow] = buildPackageMemberNodes([member({ schemaName: 'REAL' })], 'ORDER_PKG', CTX)
    const [fromCtx] = buildPackageMemberNodes(
      [member({ schemaName: undefined })], 'ORDER_PKG', CTX)

    expect(fromRow.schemaName).toBe('REAL')
    expect(fromCtx.schemaName).toBe('HR')
  })

  it('空成员列表返回空数组，不抛异常', () => {
    expect(buildPackageMemberNodes([], 'ORDER_PKG', CTX)).toEqual([])
    expect(buildPackageMemberNodes(undefined as never, 'ORDER_PKG', CTX)).toEqual([])
  })
})

describe('Package 分组节点支持懒加载', () => {
  it('只有规范没有成员时也不是叶子，保留展开箭头', () => {
    // 成员按需加载，进入数据库时不查参数，所以此时 children 里还没有成员
    const nodes = buildPackageNodes([
      { name: 'ORDER_PKG', objectType: 'package', schemaName: 'HR' } as DbObjectInfo,
    ], CTX)

    expect(nodes).toHaveLength(1)
    expect(nodes[0].isLeaf).toBe(false)
    expect(nodes[0].nodeKind).toBe('packageGroup')
    expect(nodes[0].packageName).toBe('ORDER_PKG')
  })

  it('进入 Package 目录时不加载成员，只有显式展开才调用成员 API', async () => {
    const loadMembers = vi.fn().mockResolvedValue([
      member({ subprogramId: 2, overload: '1', signature: '(NUMBER)' }),
    ])
    const [packageNode] = buildPackageNodes([
      { name: 'ORDER_PKG', objectType: 'package', schemaName: 'HR' } as DbObjectInfo,
      { name: 'ORDER_PKG', objectType: 'package_body', schemaName: 'HR' } as DbObjectInfo,
    ], CTX)

    expect(loadMembers).not.toHaveBeenCalled()
    const children = await loadPackageMemberNodes(packageNode, loadMembers)

    expect(loadMembers).toHaveBeenCalledTimes(1)
    expect(loadMembers).toHaveBeenCalledWith(1, 'ORDER_PKG', 'ORCL', 'HR')
    expect(children.map(node => node.name)).toEqual([
      '包规范',
      '包体',
      'PROCEDURE CREATE_ORDER(NUMBER)',
    ])
  })

  it('展开后保留两个同名重载且重载身份不丢失', async () => {
    const [packageNode] = buildPackageNodes([
      { name: 'ORDER_PKG', objectType: 'package', schemaName: 'HR' } as DbObjectInfo,
    ], CTX)
    const children = await loadPackageMemberNodes(packageNode, async () => [
      member({ subprogramId: 2, overload: '1', signature: '(NUMBER, VARCHAR2)' }),
      member({ subprogramId: 3, overload: '2', signature: '(NUMBER)' }),
    ])
    const members = children.filter(node => node.objectKind === 'procedure')

    expect(members).toHaveLength(2)
    expect(new Set(members.map(node => node.id)).size).toBe(2)
    expect(members.map(node => [node.subprogramId, node.overload])).toEqual([
      [2, '1'],
      [3, '2'],
    ])
  })
})
