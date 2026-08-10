import type { NavNode } from '../composables/useWorkbenchTree'

/**
 * 树工具菜单缓存的上下文节点只在同一执行上下文内有效。
 *
 * 用户在连接 A 的节点上唤起过工具菜单后，节点会一直留在缓存里；之后切到连接 B，
 * 若不按 (connId, 库) 丢弃，AI 上下文摘要的"当前表"和 agent 的 selectedObject
 * 会混入旧连接的节点名，出现"SQLSERVER / testdb / postgres"这类跨连接拼接。
 */
export function scopeNodeToExecutionContext<T extends Pick<NavNode, 'connId' | 'dbName' | 'parentDbName'>>(
  node: T | null | undefined,
  connectionId: number | null | undefined,
  database: string
): T | null {
  if (!node || !connectionId) return null
  if (node.connId !== connectionId) return null
  const nodeDb = node.dbName ?? node.parentDbName ?? ''
  if (nodeDb && database && nodeDb !== database) return null
  return node
}
