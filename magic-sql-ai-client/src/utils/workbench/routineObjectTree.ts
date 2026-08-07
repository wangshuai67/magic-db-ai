/**
 * 程序对象（存储过程 / 函数 / Oracle 程序包）树节点构造。
 *
 * 纯函数、无 Vue 依赖，便于单测：WorkbenchView 只负责取数据 + 调用本模块。
 * 节点携带完整 `objectInfo`，后续参数化调用 / 源码编辑不必再回头猜 schema 与类型。
 */
import type { DbObjectInfo } from '../../types/databaseObject'
import { dbObjectIdentity, groupPackages } from '../../types/databaseObject'

/** 构造节点所需的上下文 */
export interface RoutineNodeContext {
  connId: number
  dbType?: string
  dbName: string
  schemaName?: string
  /** 节点 id 前缀，保证跨库 / 跨 schema 唯一 */
  idPrefix: string
}

/** 与 WorkbenchView 的 NavNode 结构兼容的子集 */
export interface RoutineNavNode {
  id: string
  name: string
  nodeKind: 'dbObject' | 'packageGroup'
  connId: number
  dbType?: string
  dbName?: string
  schemaName?: string
  objectKind?: 'function' | 'procedure' | 'package' | 'package_body'
  objectInfo?: DbObjectInfo
  packageName?: string
  /** Oracle Package 成员的重载身份，查参数时必须一起带上（P1-D） */
  subprogramId?: number
  overload?: string
  isLeaf?: boolean
  children?: RoutineNavNode[]
}

/** 节点 id：用对象身份而不是数组下标，刷新后不会串位 */
function nodeId(prefix: string, info: DbObjectInfo): string {
  return `obj-${prefix}-${dbObjectIdentity(info)}`
}

/** 对象无效（Oracle STATUS=INVALID）时在名称后加标记；未知状态不加，避免把"未知"说成"有效" */
export function routineNodeLabel(info: DbObjectInfo): string {
  return info.valid === false ? `${info.name}（失效）` : info.name
}

/** 存储过程 / 函数 / 单个包对象 → 叶子节点 */
export function buildRoutineNode(info: DbObjectInfo, ctx: RoutineNodeContext): RoutineNavNode {
  return {
    id: nodeId(ctx.idPrefix, info),
    name: routineNodeLabel(info),
    nodeKind: 'dbObject',
    connId: ctx.connId,
    dbType: ctx.dbType,
    dbName: ctx.dbName,
    // 以数据库返回的真实 owner 为准；请求入参可能是空的（Oracle 走 SELECT USER）
    schemaName: info.schemaName || ctx.schemaName,
    objectKind: (info.objectType as RoutineNavNode['objectKind']) || undefined,
    objectInfo: info,
    packageName: info.packageName || undefined,
    isLeaf: true,
  }
}

/** 过滤出指定类型并构造叶子节点列表，保持后端返回顺序 */
export function buildRoutineNodes(
  objects: DbObjectInfo[],
  objectType: 'function' | 'procedure',
  ctx: RoutineNodeContext,
): RoutineNavNode[] {
  return (objects || [])
    .filter(obj => obj.objectType === objectType)
    // Package 成员不在顶层函数 / 过程目录里重复出现
    .filter(obj => !obj.packageName)
    .map(obj => buildRoutineNode(obj, ctx))
}

/**
 * Oracle 程序包节点：程序包 → ORDER_PKG（分组节点，本身不是数据库对象）→ 包规范 / 包体。
 * 只有规范没有包体时不生成包体节点，不伪造不存在的对象。
 */
export function buildPackageNodes(objects: DbObjectInfo[], ctx: RoutineNodeContext): RoutineNavNode[] {
  return groupPackages(objects).map(group => {
    const children: RoutineNavNode[] = []
    if (group.spec) {
      children.push({
        ...buildRoutineNode(group.spec, ctx),
        name: '包规范',
        packageName: group.name,
      })
    }
    if (group.body) {
      children.push({
        ...buildRoutineNode(group.body, ctx),
        name: '包体',
        packageName: group.name,
      })
    }
    const schemaName = group.schemaName || ctx.schemaName
    return {
      id: `pkg-${ctx.idPrefix}-${schemaName || ''}|${group.name}`,
      name: group.name,
      nodeKind: 'packageGroup' as const,
      connId: ctx.connId,
      dbType: ctx.dbType,
      dbName: ctx.dbName,
      schemaName: schemaName || undefined,
      packageName: group.name,
      // 成员按需加载（P1-D 9.2），所以只要有包，节点就不是叶子
      isLeaf: false,
      children,
    }
  })
}

/**
 * Package 成员标签，如 {@code PROCEDURE CREATE_ORDER(NUMBER, VARCHAR2)}。
 * 签名缺失时只显示名称，不伪造空括号（分不清「无参」和「签名未知」）。
 */
export function packageMemberLabel(info: DbObjectInfo): string {
  const kind = info.objectType === 'function' ? 'FUNCTION' : 'PROCEDURE'
  const base = `${kind} ${info.name}`
  return info.signature ? `${base}${info.signature}` : base
}

/**
 * Package 成员 → 叶子节点（P1-D 9.1）。
 *
 * 节点 id 必须带 subprogramId 与 overload：同一包内同名重载的
 * schema/package/type/name 完全一致，只靠 dbObjectIdentity 会生成重复 id，
 * 导致 el-tree 节点互相覆盖、点错重载。
 */
export function buildPackageMemberNodes(
  members: DbObjectInfo[],
  packageName: string,
  ctx: RoutineNodeContext,
): RoutineNavNode[] {
  return (members || []).map(info => {
    const schemaName = info.schemaName || ctx.schemaName
    return {
      id: `pkgmem-${ctx.idPrefix}-${schemaName || ''}|${packageName}|${info.name}`
        + `|${info.subprogramId ?? ''}|${info.overload ?? ''}`,
      name: packageMemberLabel(info),
      nodeKind: 'dbObject' as const,
      connId: ctx.connId,
      dbType: ctx.dbType,
      dbName: ctx.dbName,
      schemaName: schemaName || undefined,
      objectKind: (info.objectType as RoutineNavNode['objectKind']) || undefined,
      objectInfo: info,
      packageName: info.packageName || packageName,
      subprogramId: info.subprogramId ?? undefined,
      overload: info.overload ?? undefined,
      isLeaf: true,
    }
  })
}

/**
 * 展开 Package 分组时按需取成员，并保留已构造的包规范 / 包体节点。
 * 独立成异步函数，WorkbenchView 只负责把返回值交给 el-tree 的 resolve。
 */
export async function loadPackageMemberNodes(
  packageNode: RoutineNavNode,
  loadMembers: (
    dataSourceId: number,
    packageName: string,
    databaseName?: string,
    schemaName?: string,
  ) => Promise<DbObjectInfo[]>,
): Promise<RoutineNavNode[]> {
  if (packageNode.nodeKind !== 'packageGroup' || !packageNode.packageName) {
    return packageNode.children || []
  }

  const members = await loadMembers(
    packageNode.connId,
    packageNode.packageName,
    packageNode.dbName,
    packageNode.schemaName,
  )
  const idPrefix = packageNode.schemaName
    ? `${packageNode.connId}-${packageNode.dbName}-${packageNode.schemaName}`
    : `${packageNode.connId}-${packageNode.dbName}`
  const ctx: RoutineNodeContext = {
    connId: packageNode.connId,
    dbType: packageNode.dbType,
    dbName: packageNode.dbName || '',
    schemaName: packageNode.schemaName,
    idPrefix,
  }

  return [
    ...(packageNode.children || []),
    ...buildPackageMemberNodes(members, packageNode.packageName, ctx),
  ]
}
