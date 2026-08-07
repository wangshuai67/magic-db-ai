import type { DesignerColumn, DesignerForeignKey, DesignerIndex } from './ddlGenerator'
import { generateAddForeignKeySql, generateCreateTableSql } from './ddlGenerator'
import type { ErModelRelation, ErModelTable } from './erModelStorage'

export interface ErForwardEngineeringPlan {
  sql: string
  tables: ErModelTable[]
  relations: ErModelRelation[]
  orderedTableIds: string[]
  warnings: string[]
}

function identifierKey(value: string): string {
  return value.trim().toLocaleLowerCase()
}

/**
 * 各方言的标识符长度上限。原先固定按 60 截断，Oracle 11g / XE 只给 30 个字符，
 * 生成的索引名和外键名（`uk_<表名>_<列名>` / `fk_<子表>_<列>_<父表>`）一超就是
 * ORA-00972「标识符过长」，正向工程直接执行失败。
 *
 * Oracle 12.2+ 放宽到 128，但客户端拿不到服务端版本，按 30 生成对高版本同样合法。
 */
function maxIdentifierLength(dbType: string): number {
  const upper = dbType.toUpperCase()
  if (upper.includes('ORACLE') || upper === 'DM' || upper === 'XUGUDB') return 30
  if (upper === 'POSTGRESQL' || upper === 'OPENGAUSS' || upper === 'GAUSSDB' || upper === 'HIGHGO' || upper === 'VASTBASE') return 63
  return 64
}

function stableConstraintName(parts: string[], dbType: string): string {
  const limit = maxIdentifierLength(dbType)
  const normalized = parts.join('_').replace(/[^\p{L}\p{N}_]+/gu, '_').replace(/^_+|_+$/g, '') || 'er_fk'
  if (normalized.length <= limit) return normalized
  let hash = 2166136261
  for (const char of normalized) {
    hash ^= char.codePointAt(0) || 0
    hash = Math.imul(hash, 16777619)
  }
  // 尾部挂 hash 保证截断后仍然唯一；hash 最长 7 位（36 进制的 2^32），预留 8 位给 `_hash`。
  const suffix = `_${(hash >>> 0).toString(36)}`
  return `${normalized.slice(0, limit - suffix.length)}${suffix}`
}

function parseDesignerColumn(tableName: string, column: ErModelTable['columns'][number]): DesignerColumn {
  const rawType = column.dataType.trim()
  const dataType = rawType
  if (!column.name.trim()) throw new Error(`表 ${tableName} 存在空字段名`)
  if (!dataType) throw new Error(`表 ${tableName} 的字段 ${column.name} 缺少数据类型`)
  return {
    id: column.id,
    columnName: column.name.trim(),
    dataType,
    columnSize: null,
    decimalDigits: null,
    nullable: column.nullable,
    defaultValue: column.defaultValue?.trim() || null,
    columnComment: column.comment || '',
    primaryKey: column.primaryKey,
    autoIncrement: column.autoIncrement,
    _status: 'new',
  }
}

function designerIndices(table: ErModelTable, dbType: string): DesignerIndex[] {
  const columnKeys = new Set(table.columns.map(column => identifierKey(column.name)))
  return table.indices.map((index, indexPosition) => {
    const columns = index.columns.map(column => column.trim()).filter(Boolean)
    if (!columns.length) throw new Error(`表 ${table.name} 的索引 ${index.name || indexPosition + 1} 未选择字段`)
    const missing = columns.find(column => !columnKeys.has(identifierKey(column)))
    if (missing) throw new Error(`表 ${table.name} 的索引 ${index.name || indexPosition + 1} 引用了不存在的字段 ${missing}`)
    return {
      id: `er-index-${table.id}-${indexPosition}`,
      // 用户自己填的名字保持原样（超长在 validateTables 里报错，不偷偷改名）；
      // 只有自动生成的名字才按方言上限截断。
      indexName: index.name.trim() || stableConstraintName([index.unique ? 'uk' : 'idx', table.name, ...columns], dbType),
      unique: index.unique,
      columnNames: columns,
      _status: 'new',
    }
  })
}

function relationMappings(relation: ErModelRelation): Array<{ sourceColumn: string; targetColumn: string }> {
  const mappings = relation.columnMappings?.length
    ? relation.columnMappings
    : [{ sourceColumn: relation.sourceColumn, targetColumn: relation.targetColumn }]
  return mappings.map(mapping => ({
    sourceColumn: mapping.sourceColumn.trim(),
    targetColumn: mapping.targetColumn.trim(),
  })).filter(mapping => mapping.sourceColumn && mapping.targetColumn)
}

function validateTables(tables: ErModelTable[], dbType: string): void {
  const limit = maxIdentifierLength(dbType)
  // 与其让 Oracle 抛 ORA-00972「标识符过长」（用户看不出是哪个名字超了），
  // 不如在生成 DDL 之前就点名。
  const assertLength = (kind: string, name: string) => {
    if (name.length > limit) throw new Error(`${kind} ${name} 超出 ${dbType} 标识符长度上限（${limit} 字符，当前 ${name.length}）`)
  }
  const names = new Map<string, string>()
  for (const table of tables) {
    const tableName = table.name.trim()
    if (!tableName) throw new Error('待创建表存在空表名')
    assertLength('表名', tableName)
    const key = identifierKey(tableName)
    const duplicate = names.get(key)
    if (duplicate) throw new Error(`待创建表名称重复：${duplicate} / ${tableName}`)
    names.set(key, tableName)
    if (!table.columns.length) throw new Error(`表 ${tableName} 至少需要一个字段`)
    const columnNames = new Set<string>()
    for (const column of table.columns) {
      const columnName = column.name.trim()
      if (!columnName) throw new Error(`表 ${tableName} 存在空字段名`)
      assertLength(`表 ${tableName} 的字段名`, columnName)
      const columnKey = identifierKey(columnName)
      if (columnNames.has(columnKey)) throw new Error(`表 ${tableName} 存在重复字段：${columnName}`)
      columnNames.add(columnKey)
    }
    for (const index of table.indices) {
      const indexName = index.name.trim()
      if (indexName) assertLength(`表 ${tableName} 的索引名`, indexName)
    }
  }
}

function topologicalOrder(tables: ErModelTable[], relations: ErModelRelation[]): string[] {
  const orderIndex = new Map(tables.map((table, index) => [table.id, index]))
  const newIds = new Set(tables.map(table => table.id))
  const indegree = new Map(tables.map(table => [table.id, 0]))
  const children = new Map(tables.map(table => [table.id, new Set<string>()]))
  for (const relation of relations) {
    if (!newIds.has(relation.sourceTable) || !newIds.has(relation.targetTable) || relation.sourceTable === relation.targetTable) continue
    const targets = children.get(relation.sourceTable)!
    if (!targets.has(relation.targetTable)) {
      targets.add(relation.targetTable)
      indegree.set(relation.targetTable, (indegree.get(relation.targetTable) || 0) + 1)
    }
  }
  const queue = tables.filter(table => indegree.get(table.id) === 0).map(table => table.id)
  const result: string[] = []
  while (queue.length) {
    queue.sort((left, right) => (orderIndex.get(left) || 0) - (orderIndex.get(right) || 0))
    const current = queue.shift()!
    result.push(current)
    for (const child of children.get(current) || []) {
      const next = (indegree.get(child) || 0) - 1
      indegree.set(child, next)
      if (next === 0) queue.push(child)
    }
  }
  for (const table of tables) {
    if (!result.includes(table.id)) result.push(table.id)
  }
  return result
}

function foreignKeysForTable(
  child: ErModelTable,
  relations: ErModelRelation[],
  tableById: Map<string, ErModelTable>,
  dbType: string,
): DesignerForeignKey[] {
  const childColumns = new Set(child.columns.map(column => identifierKey(column.name)))
  const foreignKeys: DesignerForeignKey[] = []
  for (const relation of relations.filter(item => item.targetTable === child.id)) {
    const parent = tableById.get(relation.sourceTable)
    if (!parent) continue
    const parentColumns = new Set(parent.columns.map(column => identifierKey(column.name)))
    const mappings = relationMappings(relation)
    mappings.forEach((mapping, mappingIndex) => {
      if (!parentColumns.has(identifierKey(mapping.sourceColumn))) {
        throw new Error(`关系 ${parent.name} → ${child.name} 引用了不存在的父表字段 ${mapping.sourceColumn}`)
      }
      if (!childColumns.has(identifierKey(mapping.targetColumn))) {
        throw new Error(`关系 ${parent.name} → ${child.name} 引用了不存在的子表字段 ${mapping.targetColumn}`)
      }
      foreignKeys.push({
        id: `er-fk-${relation.id}-${mappingIndex}`,
        constraintName: stableConstraintName(['fk', child.name, mapping.targetColumn, parent.name], dbType),
        columnName: mapping.targetColumn,
        referencedTableName: parent.name,
        referencedColumnName: mapping.sourceColumn,
        onDelete: 'NO ACTION',
        onUpdate: 'NO ACTION',
        _status: 'new',
      })
    })
  }
  return foreignKeys
}

/**
 * Build executable DDL from ER semantics: source is the parent table and target is the child table.
 * Non-SQLite dialects create every table first, then add foreign keys so cycles remain executable.
 *
 * schemaName 必须传：DDL 不带限定名时，落到哪个 schema 完全取决于会话默认值。
 * SQL Server 没有会话级 default schema 语法（后端切上下文只发 USE [db]），所以不限定
 * 就一律建到连接用户的默认 schema（通常是 dbo），而不是用户在对象树上选中的那个 schema。
 * Oracle/PostgreSQL 靠 ALTER SESSION / search_path 侥幸对上，但显式限定才是各方言通用的正解。
 */
export function buildErForwardEngineeringPlan(
  allTables: ErModelTable[],
  allRelations: ErModelRelation[],
  dbType: string,
  schemaName?: string,
): ErForwardEngineeringPlan {
  const tables = allTables.filter(table => !table.fromDb)
  validateTables(tables, dbType)
  if (!tables.length) return { sql: '', tables: [], relations: [], orderedTableIds: [], warnings: [] }

  const tableById = new Map(allTables.map(table => [table.id, table]))
  const existingNameKeys = new Set(allTables.filter(table => table.fromDb).map(table => identifierKey(table.name)))
  const duplicateExisting = tables.find(table => existingNameKeys.has(identifierKey(table.name)))
  if (duplicateExisting) throw new Error(`新表 ${duplicateExisting.name} 与数据库中已有表重名`)

  const relations = allRelations.filter(relation => relation.targetTable && tableById.get(relation.targetTable)?.fromDb === false)
  const orderedTableIds = topologicalOrder(tables, relations)
  const tableOrder = new Map(orderedTableIds.map((id, index) => [id, index]))
  const orderedTables = [...tables].sort((left, right) => (tableOrder.get(left.id) || 0) - (tableOrder.get(right.id) || 0))
  const upper = dbType.toUpperCase()
  const sqlite = upper === 'SQLITE'
  // SQLite 只有单库，attach 之外没有 schema 概念，限定名反而会报错。
  const qualifier = sqlite ? undefined : (schemaName?.trim() || undefined)
  const createStatements: string[] = []
  const deferredForeignKeys: string[] = []

  for (const table of orderedTables) {
    const columns = table.columns.map(column => parseDesignerColumn(table.name, column))
    const indices = designerIndices(table, dbType)
    const foreignKeys = foreignKeysForTable(table, relations, tableById, dbType)
    createStatements.push(generateCreateTableSql(
      table.name.trim(), '', columns, indices, dbType, sqlite ? foreignKeys : [], [], undefined, qualifier,
    ).trim())
    if (!sqlite) {
      deferredForeignKeys.push(...foreignKeys.map(foreignKey => generateAddForeignKeySql(table.name.trim(), foreignKey, dbType, qualifier)))
    }
  }

  const warnings: string[] = []
  if (orderedTableIds.some((id, index) => id !== tables[index]?.id) && orderedTableIds.length === tables.length) {
    // Reordering is expected and not itself a warning.
  }
  const relationEdges = new Set(relations.map(relation => `${relation.sourceTable}->${relation.targetTable}`))
  if (relationEdges.size && topologicalOrder(tables, relations).length === tables.length) {
    const positions = new Map(orderedTableIds.map((id, index) => [id, index]))
    const cyclic = relations.some(relation => {
      const parent = positions.get(relation.sourceTable)
      const child = positions.get(relation.targetTable)
      return parent != null && child != null && parent >= child
    })
    if (cyclic) warnings.push('检测到循环依赖：已先创建所有表，再添加外键约束。')
  }

  const sections = [createStatements.join('\n\n')]
  if (deferredForeignKeys.length) sections.push(`-- Foreign keys\n${deferredForeignKeys.join('\n')}`)
  return {
    sql: sections.filter(Boolean).join('\n\n').trim() + '\n',
    tables: orderedTables,
    relations,
    orderedTableIds,
    warnings,
  }
}
