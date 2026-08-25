/**
 * 数据库层级策略（与后端 DbTypeEnum.SchemaStrategy 保持一致）。
 *
 * 不同数据库的对象寻址层级不同，SQL 窗口的上下文选择器与表名限定必须按策略区分：
 * - CATALOG_ONLY        连接 → 库          （MySQL 系）表限定 `db`.`tbl`
 * - CATALOG_THEN_SCHEMA 连接 → 库 → schema （PG / SQLServer 系）表限定 "schema"."tbl"，库由连接切换
 * - SCHEMA_ONLY         连接 → schema      （Oracle / DM 系）表限定 "SCHEMA"."TBL"
 * - FLAT                连接               （SQLite 等）表名不限定
 */
export type SchemaStrategy = 'CATALOG_ONLY' | 'CATALOG_THEN_SCHEMA' | 'SCHEMA_ONLY' | 'FLAT'

const CATALOG_ONLY_TYPES = new Set([
  'MYSQL', 'MARIADB', 'CLICKHOUSE', 'TIDB', 'OCEANBASE', 'DORIS', 'STARROCKS',
  'HIVE', 'GBASE8A', 'PRESTO', 'APACHEKYLIN', 'TDENGINE', 'ELASTICSEARCH',
  'MONGODB', 'MONGODBNATIVE', 'REDIS', 'NEO4J', 'ORIENTDB',
  'SELECTDB', 'GOLDENDB', 'TDSQL', 'POLARDB', 'GREATSQL', 'SPARK', 'APACHESPARK',
  'PERCONA', 'MATRIXONE', 'GREPTIMEDB', 'AURORAMYSQL', 'SCYLLADB', 'KYUUBI', 'BYCONITY',
  // 与后端 DbTypeEnum.SchemaStrategy 对齐（缺省兜底同为 CATALOG_ONLY，显式登记以便审计）。
  'CASSANDRA', 'DATABEND', 'DATABRICKS', 'ATHENA', 'ARANGODB',
])

const CATALOG_THEN_SCHEMA_TYPES = new Set([
  'POSTGRESQL', 'POSTGRES', 'PGSQL', 'GREENPLUM', 'OPENGAUSS', 'KINGBASE', 'KINGBASEES',
  'GAUSSDB', 'SUNDB', 'COCKROACHDB', 'REDSHIFT', 'DB2', 'SQLSERVER', 'MSSQL', 'H2', 'BIGQUERY',
  'CLOUDBERRY', 'APACHECLOUDBERRY', 'KWDB', 'QUESTDB', 'TRINO',
  'YUGABYTEDB', 'ALLOYDB', 'SINGLESTORE', 'SNOWFLAKE', 'SYBASE',
  'VERTICA', 'HIGHGO', 'VASTBASE',
  'TIMESCALEDB', 'EDB', 'NEON', 'SUPABASE', 'RISINGWAVE', 'MATERIALIZE', 'CRATEDB',
  'AURORAPOSTGRESQL', 'AZURESQL', 'AZURESYNAPSE', 'BABELFISH', 'STARBURST',
])

const SCHEMA_ONLY_TYPES = new Set([
  'ORACLE', 'DM', 'DAMENG', 'GBASE8S', 'INFORMIX', 'OCEANBASEORACLE', 'XUGUDB', 'XUGU',
  'IOTDB', 'APACHEIOTDB', 'SAPHANA', 'FIREBIRD', 'TERADATA', 'EXASOL',
  'ORACLEAUTONOMOUS',
  // YashanDB 与 InterSystems IRIS 均为 schema 寻址（YashanDB 兼容 Oracle），后端同为 SCHEMA_ONLY。
  'YASHANDB', 'IRIS',
])

const FLAT_TYPES = new Set([
  'SQLITE', 'KAFKA', 'DUCKDB', 'MANTICORE', 'MANTICORESEARCH',
  // 嵌入式 Access 无库 / schema 层级；消息队列、协调服务与向量库为原生协议，对象名不限定。
  'ACCESS',
  'RABBITMQ', 'ROCKETMQ', 'PULSAR', 'ZOOKEEPER',
  'QDRANT', 'MILVUS', 'WEAVIATE', 'CHROMA',
])
const IOTDB_TYPES = new Set(['IOTDB', 'APACHEIOTDB'])

/** 归一化 dbType：大写并去掉空格 / 下划线 / 连字符，兼容 "SQL Server"、"oceanbase_oracle" 等写法 */
function normalizeDbType(dbType?: string | null): string {
  return (dbType || '').toUpperCase().replace(/[\s_-]/g, '')
}

function iotdbPathParts(tableName: string, databaseName: string): string[] {
  const tablePath = tableName.split('.').map(part => part.trim()).filter(Boolean)
  const databasePath = databaseName.split('.').map(part => part.trim()).filter(Boolean)
  const alreadyQualified = databasePath.length > 0
    && databasePath.every((part, index) => tablePath[index] === part)
  return alreadyQualified ? tablePath : [...databasePath, ...tablePath]
}

/** 取 dbType 对应的层级策略；未知类型按 MySQL 系（CATALOG_ONLY）兜底 */
export function getSchemaStrategy(dbType?: string | null): SchemaStrategy {
  const t = normalizeDbType(dbType)
  if (CATALOG_THEN_SCHEMA_TYPES.has(t)) return 'CATALOG_THEN_SCHEMA'
  if (SCHEMA_ONLY_TYPES.has(t)) return 'SCHEMA_ONLY'
  if (FLAT_TYPES.has(t)) return 'FLAT'
  if (CATALOG_ONLY_TYPES.has(t)) return 'CATALOG_ONLY'
  return 'CATALOG_ONLY'
}

/** 该数据库是否需要独立的 schema 选择器（SQL 窗口工具栏第三级） */
export function needsSchemaSelector(dbType?: string | null): boolean {
  const s = getSchemaStrategy(dbType)
  return s === 'CATALOG_THEN_SCHEMA' || s === 'SCHEMA_ONLY'
}

/** 该数据库是否需要库选择器（SCHEMA_ONLY 的"库"层实际就是 schema，FLAT 没有库） */
export function needsDatabaseSelector(dbType?: string | null): boolean {
  const s = getSchemaStrategy(dbType)
  return s === 'CATALOG_ONLY' || s === 'CATALOG_THEN_SCHEMA'
}

/**
 * 按策略计算表名限定的各段（未加引号），供导出 / 拼 SQL 使用。
 *
 * 关键点：绝不把 databaseName 当成 schema 用。
 * PG 的 `postgres.pg_stat_activity`、SQLServer 的 `testdb.MY_TBL` 都会直接报对象不存在。
 * IoTDB 的 database 和设备名都是路径，后端若已返回完整路径则不能再次拼接 database。
 */
export function qualifiedNameParts(
  tableName: string,
  dbType?: string | null,
  databaseName?: string | null,
  schemaName?: string | null
): string[] {
  const type = normalizeDbType(dbType)
  const db = (databaseName || '').trim()
  const schema = (schemaName || '').trim()
  if (IOTDB_TYPES.has(type)) return iotdbPathParts(tableName, db)

  switch (getSchemaStrategy(type)) {
    case 'CATALOG_ONLY':
      return db ? [db, tableName] : [tableName]
    case 'CATALOG_THEN_SCHEMA':
      // 库通过连接（连接池 URL）切换，SQL 里只限定 schema
      return schema ? [schema, tableName] : [tableName]
    case 'SCHEMA_ONLY':
      // 树上的"库"层就是 schema，schemaName 缺失时可退化为 databaseName
      return schema ? [schema, tableName] : db ? [db, tableName] : [tableName]
    case 'FLAT':
    default:
      return [tableName]
  }
}
