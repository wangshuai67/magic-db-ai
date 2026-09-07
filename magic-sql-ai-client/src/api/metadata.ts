import request from '../utils/request'
import type { DataSource } from './datasource'
import type { DbObjectInfo } from '../types/databaseObject'
import type { RoutineParameter } from '../types/routineParameter'

export interface ColumnVO {
  columnName: string
  dataType: string
  columnSize: number
  decimalDigits: number | null
  nullable: boolean
  defaultValue: string
  columnComment: string
  primaryKey: boolean
  autoIncrement: boolean
}

export interface IndexVO {
  indexName: string
  unique: boolean
  columnNames: string[]
}

export interface ForeignKeyVO {
  constraintName: string
  columnName: string
  referencedTableName: string
  referencedColumnName: string
  updateRule: number
  deleteRule: number
}

export interface CheckConstraintVO {
  constraintName: string
  checkClause: string
  enforced: boolean
}

export interface TriggerVO {
  triggerName: string
  timing: string
  event: string
  body: string
  status: string
}

export interface TableOptionsVO {
  engine?: string
  charset?: string
  collation?: string
  tablespace?: string
  fillfactor?: string
}

export interface SequenceVO {
  sequenceName: string
  startValue: number | null
  increment: number | null
  minValue: number | null
  maxValue: number | null
  cycle: boolean | null
  cacheSize: number | null
}

export interface TableDetail {
  tableName: string
  tableComment: string
  columns: ColumnVO[]
  indices: IndexVO[]
  foreignKeys?: ForeignKeyVO[]
  checkConstraints?: CheckConstraintVO[]
  triggers?: TriggerVO[]
  tableOptions?: TableOptionsVO
}

export function getDatabases(dataSourceId: number) {
  return request.get<string[]>('/metadata/databases', { params: { dataSourceId } })
}

export function getMetadataStrategy(dataSourceId: number) {
  return request.get<'CATALOG_ONLY' | 'CATALOG_THEN_SCHEMA' | 'SCHEMA_ONLY' | 'FLAT'>('/metadata/strategy', { params: { dataSourceId } })
}

export function getDatabaseVersion(dataSourceId: number) {
  return request.get<string>('/metadata/version', { params: { dataSourceId } })
}

export function getSchemas(dataSourceId: number, databaseName: string) {
  return request.get<string[]>('/metadata/schemas', { params: { dataSourceId, databaseName } })
}

export function getTables(dataSourceId: number, databaseName?: string, schemaName?: string) {
  return request.get<string[]>('/metadata/tables', {
    params: { dataSourceId, databaseName, schemaName }
  })
}

export function getViews(dataSourceId: number, databaseName?: string, schemaName?: string) {
  return request.get<string[]>('/metadata/views', {
    params: { dataSourceId, databaseName, schemaName }
  })
}

export function getFunctions(dataSourceId: number, databaseName?: string, schemaName?: string) {
  return request.get<string[]>('/metadata/functions', {
    params: { dataSourceId, databaseName, schemaName }
  })
}

export function getProcedures(dataSourceId: number, databaseName?: string, schemaName?: string) {
  return request.get<string[]>('/metadata/procedures', {
    params: { dataSourceId, databaseName, schemaName }
  })
}

export function getTriggers(dataSourceId: number, databaseName?: string, schemaName?: string) {
  return request.get<string[]>('/metadata/triggers', {
    params: { dataSourceId, databaseName, schemaName }
  })
}

export type SequenceMetadataRow = Partial<SequenceVO> & {
  sequencename?: string
  start_value?: number | null
  increment_by?: number | null
  min_value?: number | null
  max_value?: number | null
  cache_size?: number | null
}

export function getSequences(dataSourceId: number, schemaName?: string) {
  return request.get<SequenceMetadataRow[]>('/metadata/sequences', {
    params: { dataSourceId, schemaName }
  })
}

/**
 * 查触发器所属表名，取不到返回 null。
 *
 * PostgreSQL 系的 `DROP TRIGGER name ON table` 语法必须带所属表，而触发器列表接口
 * 只返回名字，所以删除前按需查一次。其他方言的 DROP TRIGGER 只需名字，不必调用。
 */
export function getTriggerTable(
  dataSourceId: number,
  triggerName: string,
  databaseName?: string,
  schemaName?: string
) {
  return request.get<string | null>('/metadata/trigger-table', {
    params: { dataSourceId, triggerName, databaseName, schemaName }
  })
}

/**
 * 强类型程序对象枚举（函数 / 存储过程 / Oracle Package / Package Body）。
 * 旧的 getFunctions / getProcedures 保持不变，供未迁移的调用方继续使用。
 *
 * @param objectKind 可选过滤：function / procedure / package / package_body，省略表示全部
 */
export function getDbObjects(
  dataSourceId: number,
  databaseName?: string,
  schemaName?: string,
  objectKind?: string,
) {
  return request.get<DbObjectInfo[]>('/metadata/objects', {
    params: { dataSourceId, databaseName, schemaName, objectKind }
  })
}

/**
 * Oracle Package 成员枚举（P1-D）。按需调用：只在展开某个 Package 节点时请求，
 * 不在进入数据库时批量拉取全部包成员。
 *
 * 非 Oracle 系数据源返回空数组，不是错误。
 */
export function getPackageMembers(
  dataSourceId: number,
  packageName: string,
  databaseName?: string,
  schemaName?: string,
) {
  return request.get<DbObjectInfo[]>('/metadata/package-members', {
    params: { dataSourceId, packageName, databaseName, schemaName }
  })
}

/**
 * 过程 / 函数参数元数据（供参数化调用表单使用）。
 * 独立过程 / 函数沿用 P0-C 定位参数；Oracle Package 成员额外携带 P1-D 重载身份。
 */
export function getRoutineParameters(
  dataSourceId: number,
  routineName: string,
  databaseName?: string,
  schemaName?: string,
  packageName?: string,
  subprogramId?: number,
  overload?: string,
  objectKind?: 'procedure' | 'function',
  argSignature?: string,
) {
  return request.get<RoutineParameter[]>('/metadata/routine-parameters', {
    params: {
      dataSourceId, routineName, databaseName, schemaName, packageName, subprogramId, overload,
      objectKind, argSignature
    }
  })
}

export function getTableDetail(dataSourceId: number, tableName: string, databaseName?: string, schemaName?: string) {
  return request.get<TableDetail>('/metadata/table-detail', {
    params: { dataSourceId, tableName, databaseName, schemaName }
  })
}

export interface SchemaHint {
  tables: string[]
  columns: Record<string, string[]>
  /** 表 → 列详细信息（用于 AI 上下文，包含类型、可空、默认值、注释等）
   *  格式：{ "users": ["id: bigint(20) NOT NULL", "name: varchar(100) COMMENT '用户名'", ...] }
   */
  columnDetails?: Record<string, string[]>
}

export function getSchemaHint(dataSourceId: number, databaseName?: string, schemaName?: string, includeColumns?: boolean) {
  return request.get<SchemaHint>('/metadata/schema-hint', {
    params: { dataSourceId, databaseName, schemaName, includeColumns }
  })
}

export function getSmartSchemaContext(dataSourceId: number, databaseName?: string, schemaName?: string, query?: string) {
  return request.get<SchemaHint>('/metadata/smart-schema-context', {
    params: { dataSourceId, databaseName, schemaName, query }
  })
}

/**
 * SQL 输入的 Schema 上下文：后端用 Druid AST 解析 SQL 精准抽物理表，只返回被引用的表结构。
 * 面向 SQL 类 AI 操作（优化 / 解释 / 修复 / Review），而非自然语言召回（用 getSmartSchemaContext）。
 */
export function getSchemaContextForSql(dataSourceId: number, sql: string, databaseName?: string, schemaName?: string) {
  return request.post<SchemaHint>('/metadata/sql-schema-context', { sql }, {
    params: { dataSourceId, databaseName, schemaName },
    // Best-effort AI schema lookup: callers already fall back locally, so never mask the primary SQL error.
    errorMode: 'silent'
  } as any)
}

export interface CreateDatabaseResult {
  message: string
  newDataSource?: DataSource
}

export function createDatabase(payload: { dataSourceId: number; databaseName: string }) {
  return request.post<CreateDatabaseResult>('/metadata/databases', payload)
}

export function exportTableDdl(dataSourceId: number, tableName: string, databaseName?: string, schemaName?: string, includeIndexes = true, includeForeignKeys = true) {
  return request.get<string>('/metadata/ddl/table', {
    params: { dataSourceId, tableName, databaseName, schemaName, includeIndexes, includeForeignKeys }
  })
}

export function exportObjectDdl(
  dataSourceId: number,
  objectKind: string,
  objectName: string,
  databaseName?: string,
  schemaName?: string,
  parentTableName?: string,
) {
  return request.get<string>('/metadata/ddl/object', {
    params: { dataSourceId, objectKind, objectName, databaseName, schemaName, parentTableName }
  })
}

/** 可编辑：ORACLE / SQLSERVER；其余为只读查看。 */
export type RoutineSourceDbType =
  | 'ORACLE'
  | 'SQLSERVER'
  | 'MYSQL'
  | 'MARIADB'
  | 'TIDB'
  | 'POSTGRESQL'
  | 'OPENGAUSS'

export interface RoutineSource {
  source: string
  editable: boolean
  readOnlyReason?: string
  dbType: RoutineSourceDbType
}

export interface RoutineSourceSavePayload {
  dataSourceId: number
  databaseName?: string
  schemaName?: string
  objectKind: 'function' | 'procedure' | 'package' | 'package_body'
  objectName: string
  source: string
}

export interface RoutineSourceSaveResult {
  source: string
  verified: boolean
}

/**
 * 读取过程 / 函数源码。
 *
 * @param argSignature 可选参数类型签名，用于 PostgreSQL 同名重载精确定位，
 *                     如 `'integer, text'`。不传时若存在多个重载，后端返回全部定义。
 */
export function getRoutineSource(
  dataSourceId: number,
  objectKind: RoutineSourceSavePayload['objectKind'],
  objectName: string,
  databaseName?: string,
  schemaName?: string,
  argSignature?: string,
) {
  return request.get<RoutineSource>('/metadata/routine-source', {
    params: { dataSourceId, objectKind, objectName, databaseName, schemaName, argSignature }
  })
}

export function previewRoutineSource(payload: RoutineSourceSavePayload) {
  return request.post<string>('/metadata/routine-source/preview', payload)
}

export function saveRoutineSource(payload: RoutineSourceSavePayload) {
  return request.put<RoutineSourceSaveResult>('/metadata/routine-source', payload)
}

export function exportDatabaseDdl(dataSourceId: number, databaseName: string, schemaName?: string, includeIndexes = true, includeForeignKeys = true, includeViews = false, includeProcedures = false) {
  return request.get<string>('/metadata/ddl/database', {
    params: { dataSourceId, databaseName, schemaName, includeIndexes, includeForeignKeys, includeViews, includeProcedures }
  })
}

export function exportDataDictionary(dataSourceId: number, databaseName: string, schemaName?: string, tableNames?: string[], format: 'html' | 'markdown' = 'html') {
  return request.post<string>('/metadata/data-dictionary', {
    dataSourceId,
    databaseName,
    schemaName,
    tableNames,
    format
  })
}

export interface ColumnDiffVO {
  columnName: string
  type: 'ADDED' | 'REMOVED' | 'MODIFIED'
  sourceType: string | null
  targetType: string | null
}

export interface IndexDiffVO {
  indexName: string
  type: 'ADDED' | 'REMOVED'
}

export interface TableDiffVO {
  tableName: string
  type: 'ADDED' | 'REMOVED' | 'MODIFIED' | 'UNCHANGED'
  columnDiffs: ColumnDiffVO[]
  indexDiffs: IndexDiffVO[]
  alterSql: string
}

export interface SchemaCompareResult {
  tableDiffs: TableDiffVO[]
  syncSql: string
}

export function compareSchema(payload: {
  sourceDataSourceId: number
  sourceDatabaseName: string
  sourceSchemaName?: string
  targetDataSourceId: number
  targetDatabaseName: string
  targetSchemaName?: string
}) {
  return request.post<SchemaCompareResult>('/schema-compare', payload)
}

export function evictMetadataCache(dataSourceId: number) {
  return request.post<void>('/metadata/cache/evict', null, { params: { dataSourceId } })
}

export function renameObject(payload: {
  dataSourceId: number
  databaseName?: string
  schemaName?: string
  objectType: 'table' | 'view'
  oldName: string
  newName: string
}) {
  return request.post<void>('/metadata/rename', payload)
}
