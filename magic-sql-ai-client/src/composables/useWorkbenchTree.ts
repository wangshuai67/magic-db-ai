/**
 * Workbench 左侧对象树逻辑
 *
 * 管理连接树、数据库/schema/表节点的加载、展开、筛选等
 */

import { type Component } from 'vue'
import {
  Connection,
  Coin,
  Folder,
  Grid,
  List,
  View,
  SetUp,
  Document,
  Key,
  Tickets,
  WarningFilled
} from '@element-plus/icons-vue'
import {
  quoteIdentifier,
  qualifyObjectName
} from '../utils/workbenchHelpers'
import type { DbObjectFolderKind, DbObjectKind } from '../utils/dbObjectCapabilities'
import type { DbObjectInfo } from '../types/databaseObject'

// ============ 类型定义 ============

export type NodeKind = 'conn' | 'database' | 'schema' | 'folder' | 'table' | 'meta' | 'dbObject' | 'loadMore' | 'key' | 'packageGroup'
export type SchemaMetaKey = 'columns' | 'indexes' | 'foreign keys' | 'partitions'
// 与 WorkbenchView.vue 里的定义保持逐字一致：这两个别名是树节点判定的依据，
// 放宽成 string 会让 treeIcon / treeIconClass 里的 objectKind 比较失去类型检查。
export type ObjectKind = DbObjectKind | 'key' | 'kafkaCluster' | 'kafkaTopic' | 'kafkaConsumerGroup' | 'vectorCollection'
export type FolderKind = DbObjectFolderKind | 'kafka'

export interface NavNode {
  id: string
  name: string
  nodeKind: NodeKind
  connId: number
  dbType?: string
  tableKey?: string
  dbName?: string
  schemaName?: string
  metaKey?: SchemaMetaKey
  parentTableKey?: string
  parentDbName?: string
  objectKind?: ObjectKind
  /** 强类型对象元数据（程序过程 / 函数 / 程序包节点携带） */
  objectInfo?: DbObjectInfo
  packageName?: string
  subprogramId?: number
  overload?: string
  folderKind?: FolderKind
  kafkaKind?: 'cluster' | 'topics' | 'consumerGroups'
  queryId?: string
  querySql?: string
  queryUpdatedAt?: number
  children?: NavNode[]
  isLeaf?: boolean
  allTables?: string[]
  tableBatchSize?: number
  redisCursor?: number
  redisLoadedKeys?: string[]
  /** 向量 collection 节点的维度（null = 未知，不显示徽标） */
  vectorDimension?: number | null
}

export interface WorkbenchConn {
  id: number
  name: string
  dbType: string
  host: string
  status: 'online' | 'warning' | 'offline' | 'unknown'
  environment?: 'TEST' | 'SIT' | 'DEV' | 'UAT' | 'STAGING' | 'PROD'
}

// ============ 树节点工具函数 ============

/**
 * 判断节点是否为叶子节点
 */
export function isTreeLeaf(data: NavNode): boolean {
  if (data.nodeKind === 'folder' && data.folderKind && data.folderKind !== 'tables') return false
  return (data.nodeKind === 'meta' && data.metaKey !== 'partitions') || data.nodeKind === 'dbObject' || data.nodeKind === 'loadMore' || !!data.isLeaf
}

/**
 * 过滤树节点（搜索）
 */
export function filterTreeNode(value: string, data: NavNode): boolean {
  const query = value.trim().toLowerCase()
  if (!query) return true
  if (data.name.toLowerCase().includes(query)) return true
  // 表文件夹保留完整对象索引，搜索时无需先渲染所有表节点。
  return data.nodeKind === 'folder'
    && data.folderKind === 'tables'
    && data.allTables?.some(table => table.toLowerCase().includes(query)) === true
}

/**
 * 获取树节点图标组件
 */
export function treeIcon(data: NavNode): Component {
  switch (data.nodeKind) {
    case 'conn':      return Connection
    case 'database':  return Coin
    case 'schema':    return Coin
    case 'folder':    return Folder
    case 'table':     return Grid
    case 'meta':      return List
    case 'key':       return Key
    case 'packageGroup': return Folder
    case 'dbObject':
      if (data.objectKind === 'table')      return Grid
      if (data.objectKind === 'view')       return View
      if (data.objectKind === 'function')   return SetUp
      if (data.objectKind === 'procedure')  return Document
      if (data.objectKind === 'package')    return Document
      if (data.objectKind === 'package_body') return Document
      if (data.objectKind === 'trigger')    return WarningFilled
      if (data.objectKind === 'query')      return Tickets
      if (data.objectKind === 'key')        return Key
      return List
    default:          return Document
  }
}

/**
 * 兼容旧导入的树节点字体类名。
 *
 * 对象树统一使用 Element Plus 组件图标；保留导出以兼容尚未迁移的外部调用方。
 */
export function treeIconfontClass(_data: NavNode): string | null {
  return null
}

/**
 * 获取树节点图标样式类
 */
export function treeIconClass(data: NavNode): string {
  if (data.nodeKind === 'conn') return 'is-conn'
  if (data.nodeKind === 'database') return 'is-db'
  if (data.nodeKind === 'schema') return 'is-db'
  if (data.nodeKind === 'folder') return 'is-folder'
  if (data.nodeKind === 'table') return 'is-table'
  if (data.nodeKind === 'meta') return 'is-meta'
  if (data.nodeKind === 'key') return 'is-meta'
  if (data.nodeKind === 'loadMore') return 'is-load-more'
  if (data.nodeKind === 'packageGroup') return 'is-folder'
  if (data.nodeKind === 'dbObject') {
    if (data.objectKind === 'table') return 'is-table'
    if (data.objectKind === 'key') return 'is-meta'
    if (data.objectKind === 'view') return 'is-view'
    if (data.objectKind === 'function') return 'is-function'
    if (data.objectKind === 'procedure') return 'is-procedure'
    if (data.objectKind === 'package' || data.objectKind === 'package_body') return 'is-procedure'
    if (data.objectKind === 'trigger') return 'is-trigger'
    if (data.objectKind === 'query') return 'is-query'
  }
  return 'is-default'
}

// ============ 标识符引用 ============

// quoteIdentifier / qualifyObjectName 的唯一实现在 utils/workbenchHelpers.ts，
// 这里只做 re-export 供既有引用方使用，避免出现第二份带兜底逻辑的拷贝。
export { quoteIdentifier, qualifyObjectName }


// ============ 未使用的函数（Phase 3 待接线） ============
//
// buildSavedQueryNodes 和 useWorkbenchTree composable 已删除。
// 原因：WorkbenchView 未调用这两个函数，view 保留了原始实现。
// 这些函数依赖响应式状态（savedQueries、connections store），
// 需要 Phase 3 架构重构（依赖注入设计）才能安全接线。
//
// TODO Phase 3: 完成状态分离设计后重新实现
