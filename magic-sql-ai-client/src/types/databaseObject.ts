/**
 * 强类型数据库对象契约（对应后端 DbObjectInfoVO）。
 *
 * 与旧的 `getFunctions` / `getProcedures`（string[]）并存：
 * 旧接口继续服务未迁移调用方，新对象树走本类型。
 */

/** 后端归一化后的对象类型 */
export type DbObjectType =
  | 'table'
  | 'view'
  | 'function'
  | 'procedure'
  | 'package'
  | 'package_body'
  | 'trigger'

export interface DbObjectInfo {
  /** 对象名 */
  name: string
  /** 归一化对象类型；后端已把 Oracle `PACKAGE BODY` 转成 `package_body` */
  objectType: DbObjectType | string
  /** 数据库返回的真实 schema / owner，可能与请求入参不同 */
  schemaName?: string | null
  /** 是否有效；null / undefined 表示数据库未提供该信息（未知，不等于有效） */
  valid?: boolean | null
  /** 原生类型标识（Oracle OBJECT_TYPE、SQL Server sys.objects.type，如 PC / FS） */
  signature?: string | null
  /** 对象注释 */
  comment?: string | null
  /** 创建时间（ISO 字符串） */
  createdAt?: string | null
  /** 最后修改时间（ISO 字符串） */
  updatedAt?: string | null
  /** 所属 Package（Package 成员才有值） */
  packageName?: string | null
  /** Oracle 重载序号 */
  overload?: string | null
  /** Oracle 子程序 ID */
  subprogramId?: number | null
  /** 源码是否可编辑（SQL Server CLR 对象为 false）；null 表示未知 */
  editable?: boolean | null
}

/** 一个 Oracle Package 的规范 + 包体分组 */
export interface DbPackageGroup {
  /** Package 名 */
  name: string
  /** schema / owner */
  schemaName?: string | null
  /** 包规范；Oracle 中理论上必然存在，缺失时为 null */
  spec: DbObjectInfo | null
  /** 包体；仅规范无实现时为 null */
  body: DbObjectInfo | null
}

/**
 * 对象唯一身份：同名不同 schema、同名规范与包体都必须区分开。
 * 用作树节点 id 与 store 缓存 key 的一部分。
 */
export function dbObjectIdentity(info: Pick<DbObjectInfo, 'name' | 'objectType' | 'schemaName' | 'packageName' | 'overload'>): string {
  return [
    info.schemaName || '',
    info.packageName || '',
    info.objectType || '',
    info.name || '',
    info.overload || '',
  ].join('|')
}

/**
 * 把扁平对象列表按 Package 名分组为「规范 / 包体」。
 * 只处理 package 与 package_body，其他类型忽略。分组按名称稳定排序。
 */
export function groupPackages(objects: DbObjectInfo[]): DbPackageGroup[] {
  const groups = new Map<string, DbPackageGroup>()
  for (const obj of objects || []) {
    if (obj.objectType !== 'package' && obj.objectType !== 'package_body') continue
    const key = `${obj.schemaName || ''}|${obj.name}`
    let group = groups.get(key)
    if (!group) {
      group = { name: obj.name, schemaName: obj.schemaName ?? null, spec: null, body: null }
      groups.set(key, group)
    }
    if (obj.objectType === 'package') group.spec = obj
    else group.body = obj
  }
  return Array.from(groups.values()).sort((a, b) => a.name.localeCompare(b.name))
}

/** 过滤指定类型的对象，保持后端返回顺序 */
export function filterObjectsByType(objects: DbObjectInfo[], objectType: DbObjectType): DbObjectInfo[] {
  return (objects || []).filter(obj => obj.objectType === objectType)
}
