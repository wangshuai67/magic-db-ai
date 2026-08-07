export const ER_MODEL_VERSION = 1

export interface ErModelContext {
  dataSourceId: number
  databaseName: string
  schemaName?: string
  dbType: string
}

export interface ErModelColumn {
  id: string
  name: string
  dataType: string
  nullable: boolean
  defaultValue: string
  comment: string
  primaryKey: boolean
  autoIncrement: boolean
  foreignKey: boolean
}

export interface ErModelIndex { name: string; unique: boolean; columns: string[] }
export interface ErModelTable { id: string; name: string; columns: ErModelColumn[]; indices: ErModelIndex[]; fromDb: boolean }
export interface ErModelRelation {
  id: string
  sourceTable: string
  sourceColumn: string
  targetTable: string
  targetColumn: string
  columnMappings: Array<{ sourceColumn: string; targetColumn: string }>
}
export interface ErModelPosition { x: number; y: number }
export interface ErModelViewport { x: number; y: number; zoom: number }

export interface ErModelDocument extends ErModelContext {
  id: string
  name: string
  tables: ErModelTable[]
  relations: ErModelRelation[]
  nodePositions: Record<string, ErModelPosition>
  viewport: ErModelViewport
  version: number
  createdAt: string
  updatedAt: string
}

const storagePrefix = 'magic-sql-ai.er-models.v1'
const draftPrefix = 'magic-sql-ai.er-draft.v1'

function contextSuffix(context: ErModelContext) {
  return [context.dataSourceId, context.databaseName || '', context.schemaName || '']
    .map(value => encodeURIComponent(String(value))).join(':')
}
export function erModelStorageKey(context: ErModelContext) { return `${storagePrefix}:${contextSuffix(context)}` }
export function erModelDraftKey(context: ErModelContext) { return `${draftPrefix}:${contextSuffix(context)}` }
export function createErModelId() {
  if (typeof globalThis.crypto?.randomUUID === 'function') return globalThis.crypto.randomUUID()
  return `er-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

function asRecord(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${label} 必须是对象`)
  return value as Record<string, unknown>
}
function text(value: unknown, fallback = '') { return typeof value === 'string' ? value : fallback }
function bool(value: unknown, fallback = false) { return typeof value === 'boolean' ? value : fallback }
function finite(value: unknown, fallback: number) { return typeof value === 'number' && Number.isFinite(value) ? value : fallback }

function normalizeColumn(value: unknown, tableName: string, index: number): ErModelColumn {
  const source = asRecord(value, `表 ${tableName} 的第 ${index + 1} 个字段`)
  const name = text(source.name).trim()
  const dataType = text(source.dataType).trim()
  if (!name || !dataType) throw new Error(`表 ${tableName} 的字段缺少 name 或 dataType`)
  return {
    id: text(source.id, `col-${index + 1}`), name, dataType,
    nullable: bool(source.nullable, true), defaultValue: text(source.defaultValue), comment: text(source.comment),
    primaryKey: bool(source.primaryKey), autoIncrement: bool(source.autoIncrement), foreignKey: bool(source.foreignKey),
  }
}

function normalizeTable(value: unknown, index: number): ErModelTable {
  const source = asRecord(value, `第 ${index + 1} 张表`)
  const name = text(source.name).trim()
  if (!name) throw new Error(`第 ${index + 1} 张表缺少 name`)
  const columns = Array.isArray(source.columns) ? source.columns.map((column, columnIndex) => normalizeColumn(column, name, columnIndex)) : []
  const indices = Array.isArray(source.indices) ? source.indices.map((item, itemIndex) => {
    const entry = asRecord(item, `表 ${name} 的第 ${itemIndex + 1} 个索引`)
    return {
      name: text(entry.name, `idx_${name}_${itemIndex + 1}`), unique: bool(entry.unique),
      columns: Array.isArray(entry.columns) ? entry.columns.filter((column): column is string => typeof column === 'string') : [],
    }
  }) : []
  return { id: text(source.id, `table-${index + 1}`), name, columns, indices, fromDb: bool(source.fromDb) }
}

function normalizeRelation(value: unknown, index: number): ErModelRelation {
  const source = asRecord(value, `第 ${index + 1} 个关系`)
  const sourceTable = text(source.sourceTable)
  const targetTable = text(source.targetTable)
  if (!sourceTable || !targetTable) throw new Error(`第 ${index + 1} 个关系缺少源表或目标表`)
  const sourceColumn = text(source.sourceColumn)
  const targetColumn = text(source.targetColumn)
  const mappings = Array.isArray(source.columnMappings) ? source.columnMappings.map((item, mappingIndex) => {
    const entry = asRecord(item, `第 ${index + 1} 个关系的第 ${mappingIndex + 1} 个字段映射`)
    const mappedSource = text(entry.sourceColumn)
    const mappedTarget = text(entry.targetColumn)
    if (!mappedSource || !mappedTarget) throw new Error(`第 ${index + 1} 个关系存在空字段映射`)
    return { sourceColumn: mappedSource, targetColumn: mappedTarget }
  }) : (sourceColumn && targetColumn ? [{ sourceColumn, targetColumn }] : [])
  if (!mappings.length) throw new Error(`第 ${index + 1} 个关系缺少字段映射`)
  return {
    id: text(source.id, `relation-${index + 1}`), sourceTable, sourceColumn: sourceColumn || mappings[0].sourceColumn,
    targetTable, targetColumn: targetColumn || mappings[0].targetColumn, columnMappings: mappings,
  }
}

export function migrateErModel(value: unknown): ErModelDocument {
  const source = asRecord(value, 'ER 模型')
  const version = finite(source.version, 1)
  if (version > ER_MODEL_VERSION) throw new Error(`ER 模型版本 ${version} 高于当前支持版本 ${ER_MODEL_VERSION}`)
  const dataSourceId = finite(source.dataSourceId, 0)
  const databaseName = text(source.databaseName)
  const dbType = text(source.dbType)
  if (!dataSourceId || !databaseName || !dbType) throw new Error('ER 模型缺少 dataSourceId、databaseName 或 dbType')
  const now = new Date().toISOString()
  const positionsSource = source.nodePositions && typeof source.nodePositions === 'object' && !Array.isArray(source.nodePositions)
    ? source.nodePositions as Record<string, unknown> : {}
  const nodePositions: Record<string, ErModelPosition> = {}
  for (const [id, position] of Object.entries(positionsSource)) {
    const entry = asRecord(position, `节点 ${id} 的位置`)
    nodePositions[id] = { x: finite(entry.x, 0), y: finite(entry.y, 0) }
  }
  const viewportSource = source.viewport && typeof source.viewport === 'object' ? source.viewport as Record<string, unknown> : {}
  return {
    id: text(source.id, createErModelId()), name: text(source.name, '未命名模型'), dataSourceId, databaseName,
    schemaName: text(source.schemaName) || undefined, dbType,
    tables: Array.isArray(source.tables) ? source.tables.map(normalizeTable) : [],
    relations: Array.isArray(source.relations) ? source.relations.map(normalizeRelation) : [],
    nodePositions, viewport: { x: finite(viewportSource.x, 0), y: finite(viewportSource.y, 0), zoom: finite(viewportSource.zoom, 0.7) },
    version: ER_MODEL_VERSION, createdAt: text(source.createdAt, now), updatedAt: text(source.updatedAt, now),
  }
}

export function parseErModelJson(json: string) {
  try { return migrateErModel(JSON.parse(json)) }
  catch (error) { throw new Error(`ER 模型 JSON 无效：${error instanceof Error ? error.message : String(error)}`) }
}
export function assertErModelContext(model: ErModelDocument, context: ErModelContext) {
  if (model.dataSourceId !== context.dataSourceId || model.databaseName !== context.databaseName || (model.schemaName || '') !== (context.schemaName || '')) {
    throw new Error('模型的数据源、database 或 schema 与当前上下文不一致')
  }
}
export function listErModels(context: ErModelContext, storage: Storage = localStorage) {
  const raw = storage.getItem(erModelStorageKey(context))
  if (!raw) return []
  const parsed = JSON.parse(raw)
  if (!Array.isArray(parsed)) throw new Error('ER 模型列表已损坏')
  return parsed.map(migrateErModel).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
}
export function saveErModel(model: ErModelDocument, storage: Storage = localStorage) {
  const normalized = migrateErModel(model)
  const models = listErModels(normalized, storage)
  storage.setItem(erModelStorageKey(normalized), JSON.stringify([normalized, ...models.filter(item => item.id !== normalized.id)]))
  return normalized
}
export function deleteErModel(context: ErModelContext, id: string, storage: Storage = localStorage) {
  storage.setItem(erModelStorageKey(context), JSON.stringify(listErModels(context, storage).filter(model => model.id !== id)))
}
export function loadErDraft(context: ErModelContext, storage: Storage = localStorage) {
  const raw = storage.getItem(erModelDraftKey(context))
  if (!raw) return null
  const model = parseErModelJson(raw)
  assertErModelContext(model, context)
  return model
}
export function saveErDraft(model: ErModelDocument, storage: Storage = localStorage) {
  storage.setItem(erModelDraftKey(model), JSON.stringify(migrateErModel(model)))
}
export function clearErDraft(context: ErModelContext, storage: Storage = localStorage) {
  storage.removeItem(erModelDraftKey(context))
}
