/**
 * WorkbenchView 纯函数工具类
 *
 * 这些函数无依赖、无副作用，可安全提取和测试
 */

import type { SavedQueryItem } from '../api/saved-queries'
import { resolveDatabasePresentation } from '../catalog/databasePresentation'
import { qualifiedNameParts } from './dbSchemaStrategy'

// ============ 格式化函数 ============

/**
 * 格式化文件大小
 */
export function formatDdlFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

/**
 * 格式化 SQL 字面量
 */
export function formatSqlLiteral(value: unknown): string {
  if (value && typeof value === 'object' && 'raw' in (value as any)) {
    return String((value as any).raw)
  }
  if (value === null || value === undefined) return 'NULL'
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : 'NULL'
  if (typeof value === 'boolean') return value ? '1' : '0'
  return `'${String(value).replace(/'/g, "''")}'`
}

// ============ 验证函数 ============

export function normalizeWorkbenchDbType(dbType?: string): string {
  return String(dbType || '').trim().toUpperCase().replace(/[\s_-]+/g, '')
}

export function isIoTdbType(dbType?: string): boolean {
  const type = normalizeWorkbenchDbType(dbType)
  return type === 'APACHEIOTDB' || type === 'IOTDB'
}

/**
 * 将 IoTDB 的 storage group/database 与相对 device path 合成完整路径。
 * 元数据已返回 root.* 完整路径或已带同一前缀时保持原样，避免重复拼接。
 */
export function buildIoTdbPath(dbName?: string, tableKey?: string): string {
  const database = String(dbName || '').trim().replace(/^\.+|\.+$/g, '')
  const table = String(tableKey || '').trim().replace(/^\.+|\.+$/g, '')
  if (!database) return table
  if (!table) return database
  if (table === database || table.startsWith(`${database}.`) || table.startsWith('root.')) return table
  return `${database}.${table}`
}

const READ_ONLY_RESULT_DB_TYPES = new Set([
  'APACHEIOTDB', 'IOTDB',
  'SELECTDB', 'KWDB',
  'MANTICORESEARCH', 'MANTICORE',
  'QUESTDB', 'TRINO',
  'APACHESPARK', 'SPARK',
  // New engine families with no live handshake yet — mirrors the backend capability manifest.
  'SNOWFLAKE', 'SAPHANA', 'FIREBIRD', 'SYBASE',
  'VERTICA', 'TERADATA', 'EXASOL', 'HIGHGO', 'VASTBASE',
  // Protocol-compatible aliases (2026-08-18 batch): all unverified, so all read-only.
  'TIMESCALEDB', 'EDB', 'NEON', 'SUPABASE', 'RISINGWAVE', 'MATERIALIZE', 'CRATEDB',
  'AURORAPOSTGRESQL', 'MATRIXONE', 'GREPTIMEDB', 'AURORAMYSQL',
  'AZURESQL', 'AZURESYNAPSE', 'BABELFISH', 'ORACLEAUTONOMOUS',
  'KYUUBI', 'STARBURST', 'BYCONITY'
])

export interface WorkbenchResultWriteCapability {
  hasSnapshot: boolean
  tableDataEditSupported: boolean
}

/** 服务端清单可用时以 tableDataEdit 为准；旧版后端使用静态矩阵，未知类型 fail closed。 */
export function isWorkbenchResultReadOnlyDbType(
  dbType?: string,
  capability?: WorkbenchResultWriteCapability
): boolean {
  if (capability?.hasSnapshot) return !capability.tableDataEditSupported
  const presentation = resolveDatabasePresentation(dbType)
  if (presentation.dbType === 'DATABASE') return true
  return READ_ONLY_RESULT_DB_TYPES.has(normalizeWorkbenchDbType(presentation.dbType))
}

const EXEC_PLAN_UNSUPPORTED_DB_TYPES = new Set([
  'ELASTICSEARCH', 'TDENGINE', 'MONGODBNATIVE', 'REDIS', 'KAFKA',
  'CASSANDRA', 'SCYLLADB', 'DATABEND', 'DATABRICKS', 'YASHANDB', 'IRIS',
  'ACCESS', 'ATHENA', 'ZOOKEEPER', 'RABBITMQ', 'ROCKETMQ', 'PULSAR',
  'QDRANT', 'MILVUS', 'WEAVIATE', 'CHROMA', 'ORACLEAUTONOMOUS',
])

export interface WorkbenchExecPlanCapability {
  hasSnapshot: boolean
  explainSupported: boolean
}

/** 服务端清单可用时以 explain 为准；旧版后端使用独立静态矩阵，未知类型 fail closed。 */
export function isWorkbenchExecPlanUnsupportedDbType(
  dbType?: string,
  capability?: WorkbenchExecPlanCapability
): boolean {
  if (capability?.hasSnapshot) return !capability.explainSupported
  const presentation = resolveDatabasePresentation(dbType)
  if (presentation.dbType === 'DATABASE') return true
  return EXEC_PLAN_UNSUPPORTED_DB_TYPES.has(normalizeWorkbenchDbType(presentation.dbType))
}

export interface WorkbenchResultContextSnapshot {
  dbType?: string
  database?: string
  schema?: string
  qualifiedName: readonly string[]
  readOnly: boolean
}

type WorkbenchResultContextCarrier = {
  dbType?: string
  dbName?: string
  tableName?: string
  exportQualifiedName?: string[]
  readOnly?: boolean
  __workbenchContext?: Readonly<WorkbenchResultContextSnapshot>
}

/**
 * 将结果创建时的方言和对象上下文固化在结果对象中。
 * 快照自身及限定名数组不可变；它作为可枚举字段会随结果 spread/归档继续保留。
 */
export function freezeWorkbenchResultContext<T extends WorkbenchResultContextCarrier>(
  result: T,
  context: {
    dbType?: string
    database?: string
    schema?: string
    tableName?: string
    qualifiedName?: readonly string[]
    readOnly?: boolean
  }
): T {
  const dbType = context.dbType ?? result.dbType
  const database = context.database ?? result.dbName
  const tableName = context.tableName ?? result.tableName
  const qualifiedName = context.qualifiedName
    ?? (tableName
      ? (isIoTdbType(dbType)
        ? [buildIoTdbPath(database, tableName)]
        : qualifiedNameParts(tableName, dbType || 'MYSQL', database, context.schema))
      : result.exportQualifiedName || [])
  const snapshot: Readonly<WorkbenchResultContextSnapshot> = Object.freeze({
    dbType,
    database,
    schema: context.schema,
    qualifiedName: Object.freeze([...qualifiedName]),
    readOnly: Boolean(context.readOnly || result.readOnly || isWorkbenchResultReadOnlyDbType(dbType))
  })
  result.dbType = snapshot.dbType
  result.dbName = snapshot.database
  result.exportQualifiedName = [...snapshot.qualifiedName]
  result.readOnly = snapshot.readOnly
  result.__workbenchContext = snapshot
  return result
}

/** 读取结果创建时的不可变上下文；旧结果没有快照时才使用调用方提供的兜底。 */
export function getWorkbenchResultContext(
  result?: WorkbenchResultContextCarrier | null,
  fallback: Partial<WorkbenchResultContextSnapshot> = {}
): Readonly<WorkbenchResultContextSnapshot> {
  if (result?.__workbenchContext) return result.__workbenchContext
  const dbType = result?.dbType ?? fallback.dbType
  return Object.freeze({
    dbType,
    database: result?.dbName ?? fallback.database,
    schema: fallback.schema,
    qualifiedName: Object.freeze([...(result?.exportQualifiedName ?? fallback.qualifiedName ?? [])]),
    readOnly: Boolean(result?.readOnly || fallback.readOnly || isWorkbenchResultReadOnlyDbType(dbType))
  })
}

/**
 * 检查是否为模拟数据插入请求
 */
export function isMockInsertRequest(text: string): boolean {
  const normalized = text.toLowerCase()
  const asksForData = /(模拟|测试|样例|示例|mock|sample|fake|客户|患者|订单|发货|产品|检验|生成.*数据)/i.test(text)
  return asksForData && /(insert|插入|新增|数据|values)/i.test(normalized)
}

// ============ 转换/解析函数 ============

/**
 * 标准化保存的查询名称
 */
export function normalizeSavedQueryName(name: string): string {
  const trimmed = name.trim()
  return trimmed || 'SQL Query'
}

/**
 * 将 API SavedQueryItem 映射到本地 SavedQuery
 */
export interface SavedQuery {
  id: number
  name: string
  sql: string
  connectionId: number
  database: string
  schemaName?: string
  updatedAt: number
}

export function mapApiToLocal(item: SavedQueryItem): SavedQuery {
  return {
    id: item.id,
    name: item.name,
    sql: item.sqlContent,
    connectionId: item.dataSourceId ?? 0,
    database: item.databaseName ?? '',
    schemaName: item.schemaName,
    updatedAt: item.updateTime ? new Date(item.updateTime).getTime() : Date.now()
  }
}

/**
 * 解析 SchemaHint 列定义
 */
export interface SchemaHintColumn {
  name: string
  dataType: string
  nullable: boolean
  autoIncrement: boolean
}

export function parseSchemaHintColumn(raw: string): SchemaHintColumn {
  const text = String(raw || '').trim()
  const match = text.match(/^([^:\s]+)\s*:?\s*([^\s,;)]*(?:\([^)]+\))?)/)
  const name = (match?.[1] || text).replace(/^[`"[]|[`"\]]$/g, '')
  const dataType = (match?.[2] || '').toLowerCase()
  return {
    name,
    dataType,
    nullable: !/\bnot\s+null\b/i.test(text),
    autoIncrement: /\b(auto_increment|autoincrement|identity|serial)\b/i.test(text)
  }
}

/**
 * 标准化 AI 生成的 SQL 文本（去除 markdown 代码块标记）
 */
export function normalizeAiSqlText(sql: string): string {
  return sql
    .trim()
    .replace(/^```(?:sql|mysql|postgresql|sqlite|tsql|plsql|redis|mongodb|mongo|javascript|js)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim()
}

/**
 * 从 AI 响应文本提取 SQL：优先 ```sql 围栏，其次任意围栏，最后原文
 */
export function extractSqlFromAiText(text: string): string {
  const source = String(text || '').trim()
  if (!source) return ''
  const sqlFence = source.match(/```sql\s*([\s\S]*?)```/i)
  if (sqlFence?.[1]?.trim()) return sqlFence[1].trim()
  const anyFence = source.match(/```\s*([\s\S]*?)```/)
  if (anyFence?.[1]?.trim()) return anyFence[1].trim()
  return source
}

/**
 * 从 AI 响应文本提取解释说明：剥掉围栏代码块与 markdown 标题前缀
 */
export function extractExplanationFromAiText(text: string): string {
  return String(text || '')
    .replace(/```[\s\S]*?```/g, '')
    .replace(/^\s{0,3}#{1,6}\s*/gm, '')
    .trim()
}

// ============ 生成/构建函数 ============

/**
 * 生成 SELECT 语句。
 *
 * 不追加 LIMIT：行数上限由后端 maxRows 控制，而 SQLServer / Oracle 不支持 LIMIT 语法。
 */
export function buildSelect(
  table: string,
  dbType?: string,
  dbName?: string,
  schemaName?: string
): string {
  // IoTDB 元数据可能返回相对 device path；统一补齐 storage group 后保持整段裸路径。
  if (isIoTdbType(dbType)) return `SELECT *\nFROM ${buildIoTdbPath(dbName, table)};`
  return `SELECT *\nFROM ${qualifyObjectName(table, dbType, dbName, schemaName)};`
}

/**
 * 生成样本数据值（用于模拟数据插入）
 */
export function sampleSqlValue(
  tableName: string,
  colName: string,
  dataType: string,
  rowIndex: number
): unknown {
  const name = colName.toLowerCase()
  const seq = rowIndex + 1

  if (name === 'id' || name.endsWith('_id')) return seq
  if (name.includes('order_id')) return seq
  if (name.includes('product_id')) return seq
  if (name.includes('qty') || name.includes('quantity') || name.includes('count')) return seq + 1
  if (name.includes('amount') || name.includes('price') || /decimal|numeric|real|float|double/.test(dataType)) {
    return Number((99 + seq * 10.5).toFixed(2))
  }
  if (/int|bigint|smallint|tinyint/.test(dataType)) return seq
  if (name.includes('email') || name.includes('mail')) return `user${seq}@example.com`
  if (name.includes('phone') || name.includes('mobile') || name.includes('tel')) return `1380013800${seq % 10}`
  if (name.includes('gender') || name.includes('sex')) return seq % 2 ? '男' : '女'
  if (name.includes('status')) return ['待付款', '已完成', '待发货', '已取消'][rowIndex % 4]
  if (name.includes('address')) return ['北京市朝阳区', '上海市浦东新区', '广州市天河区', '深圳市南山区'][rowIndex % 4]
  if (name.includes('city')) return ['北京', '上海', '广州', '深圳'][rowIndex % 4]
  if (name.includes('name')) return ['张三', '李四', '王五', '赵六', '孙七'][rowIndex % 5]
  if (name.includes('no') || name.includes('code')) {
    return `${tableName.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8) || 'NO'}${String(seq).padStart(4, '0')}`
  }
  if (/datetime|timestamp/.test(dataType) || name.includes('created_at') || name.includes('updated_at')) {
    return { raw: "datetime('now')" }
  }
  if (/date/.test(dataType) || name.includes('birth')) return `199${rowIndex % 10}-0${(rowIndex % 9) + 1}-15`
  if (/bool/.test(dataType) || name.startsWith('is_')) return 1

  return `${colName}_${seq}`
}

const _upperCaseDb = new Set(['ORACLE', 'DM', 'DAMENG', 'DB2', 'H2', 'OCEANBASEORACLE', 'XUGUDB', 'XUGU'])

/**
 * 按方言加引号。SQLServer 用方括号，PG/Oracle 系用双引号（部分方言折叠为大写），其余用反引号。
 */
export function quoteIdentifier(name: string, dbType: string): string {
  const upper = dbType.toUpperCase().replace(/[\s_-]/g, '')
  if (upper === 'SQLSERVER' || upper === 'MSSQL') return `[${name.replace(/]/g, ']]')}]`
  if (
    ['POSTGRESQL', 'POSTGRES', 'PGSQL', 'GREENPLUM', 'CLOUDBERRY', 'APACHECLOUDBERRY',
     'OPENGAUSS', 'GAUSSDB', 'KINGBASE', 'KINGBASEES', 'KWDB', 'SUNDB', 'QUESTDB', 'TRINO',
     'COCKROACHDB', 'REDSHIFT', 'DUCKDB', 'ORACLE', 'DM', 'DAMENG', 'GBASE8S', 'INFORMIX',
     'OCEANBASEORACLE', 'XUGUDB', 'XUGU', 'DB2', 'H2', 'BIGQUERY'].includes(upper)
  ) {
    const n = _upperCaseDb.has(upper) ? name.toUpperCase() : name
    return `"${n.replace(/"/g, '""')}"`
  }
  return `\`${name.replace(/\`/g, '``')}\``
}

/**
 * 按数据库层级策略限定对象名。
 *
 * 不能用「有 schema 用 schema，否则用库名」这种兜底：
 * PG 会报 relation "postgres.pg_stat_activity" does not exist，
 * SQLServer 会报 Invalid object name 'testdb.MY_TBL'。库名只对 MySQL 系（CATALOG_ONLY）成立。
 */
export function qualifyObjectName(name: string, dbType?: string, dbName?: string, schemaName?: string): string {
  const t = dbType || 'MYSQL'
  return qualifiedNameParts(name, t, dbName, schemaName)
    .map(p => quoteIdentifier(p, t))
    .join('.')
}

// ============ 数组/集合操作 ============

/**
 * 过滤保存的查询（按连接、数据库、schema）
 */
export function filterSavedQueries(
  queries: SavedQuery[],
  connectionId: number,
  database: string,
  schemaName?: string
): SavedQuery[] {
  return queries
    .filter(q =>
      q.connectionId === connectionId &&
      q.database === database &&
      (q.schemaName || '') === (schemaName || '')
    )
    .sort((a, b) => b.updatedAt - a.updatedAt)
}

/**
 * 解析超时配置（秒）
 */
export function resolveQueryTimeoutSecs(timeoutSec: number | string | undefined): number | undefined {
  const timeout = Number(timeoutSec || 0)
  if (!Number.isFinite(timeout) || timeout <= 0) return undefined
  return Math.floor(timeout)
}
