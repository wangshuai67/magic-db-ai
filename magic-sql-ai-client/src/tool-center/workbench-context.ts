import type { ToolItem, WorkbenchToolScope } from './types'

export interface WorkbenchTreeNodeLike {
  nodeKind?: string
  objectKind?: string
  dbType?: string
}

const CONTEXT_SCOPE_BY_TARGET: Readonly<Record<string, readonly WorkbenchToolScope[]>> = {
  dataSync: ['database', 'schema', 'table'],
  dataCompare: ['database', 'schema', 'table', 'view'],
  dataTransfer: ['database', 'schema', 'table'],
  dataMigration: ['database', 'schema', 'table'],
  importWizard: ['table'],
  bigDataExport: ['database', 'schema', 'table', 'view', 'query'],
  dataGenerator: ['table'],
  backupRestore: ['connection', 'database', 'schema'],
  schemaCompare: ['database', 'schema'],
  '/schema-compare': ['database', 'schema'],
  '/schema-change-history': ['connection', 'database', 'schema', 'table', 'view', 'function', 'procedure', 'trigger'],
  erDiagram: ['database', 'schema', 'table', 'view'],
  ddlExport: ['database', 'schema'],
  erModeling: ['database', 'schema', 'table'],
  dataDictionary: ['database', 'schema', 'table', 'view'],
  batchSql: ['connection', 'database', 'schema'],
  serverMonitor: ['connection'],
  sqlSnippets: ['connection', 'database', 'schema', 'table', 'view', 'function', 'procedure', 'trigger', 'query'],
  execPlan: ['table', 'view', 'query'],
}

export function workbenchToolScopeForNode(node: WorkbenchTreeNodeLike): WorkbenchToolScope | null {
  const dbType = String(node.dbType || '').toUpperCase()
  if (dbType.includes('KAFKA')) {
    if (node.objectKind === 'kafkaTopic') return 'kafka-topic'
    if (node.objectKind === 'kafkaConsumerGroup') return 'kafka-consumer-group'
    return 'kafka-cluster'
  }
  if (dbType.includes('REDIS')) {
    if (node.objectKind === 'key' || node.nodeKind === 'dbObject') return 'redis-key'
    if (node.nodeKind === 'database') return 'redis-database'
    return node.nodeKind === 'conn' ? 'connection' : null
  }
  if (node.nodeKind === 'conn') return 'connection'
  if (node.nodeKind === 'database') return 'database'
  if (node.nodeKind === 'schema') return 'schema'
  if (node.nodeKind === 'table') return 'table'
  if (node.nodeKind === 'dbObject') {
    const kind = node.objectKind
    if (kind === 'view' || kind === 'function' || kind === 'procedure' || kind === 'trigger' || kind === 'query') return kind
  }
  return null
}

export function inferredWorkbenchToolScopes(tool: Pick<ToolItem, 'dialogKey' | 'embeddedKey' | 'route'>): readonly WorkbenchToolScope[] {
  const target = tool.dialogKey || tool.embeddedKey || tool.route || ''
  return CONTEXT_SCOPE_BY_TARGET[target] || []
}

export function toolSupportsWorkbenchScope(tool: ToolItem, scope: WorkbenchToolScope): boolean {
  if (tool.status !== 'live') return false
  const scopes = tool.contextScopes?.length ? tool.contextScopes : inferredWorkbenchToolScopes(tool)
  return scopes.includes(scope)
}

export function toolsForWorkbenchNode(node: WorkbenchTreeNodeLike, tools: readonly ToolItem[]): ToolItem[] {
  const scope = workbenchToolScopeForNode(node)
  if (!scope) return []
  return tools.filter(tool => toolSupportsWorkbenchScope(tool, scope))
}
