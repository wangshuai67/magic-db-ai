/**
 * SQL 方言解析与词汇表 — 编辑器补全的方言单一来源。
 *
 * 为什么不复用 `ddlGenerator.ts` 的 `isMySQLFamily` / `isPGFamily`：那三个 helper
 * 表达的是**标识符引号规则**（DuckDB 归到 PG 家族因为都用双引号），而这里要表达的是
 * **语法归属**（DuckDB 的 SHOW/LIMIT 行为和 PG 并不一致）。两者混用会让「引号对了」
 * 被误当成「语法对了」，所以这里显式另立一套集合。
 *
 * 与 `sqlValidator.ts` 的 `dialectForDbType` 也不同：语法检测判错，认错就是误报骚扰用户，
 * 所以那边只敢收 5 种；补全只是往列表里多给一条候选，认错的代价低得多，可以铺开。
 */

import { normalizeDbTypeName } from '../dbTypeGuards'
import { getAllColumnTypeNames, getColumnTypeOptions } from '../dbColumnTypes'

/** 全部方言。语法高亮取并集时用（见 sqlTokenizer.ts）。 */
export const SQL_DIALECT_IDS = [
  'mysql', 'postgresql', 'oracle', 'sqlserver', 'sqlite', 'clickhouse', 'generic',
] as const

export type SqlDialectId = typeof SQL_DIALECT_IDS[number]

/**
 * 注意顺序无关（用的是精确集合匹配而非子串），但 OCEANBASE_ORACLE 必须单独归到
 * oracle：它跑的是 Oracle 兼容模式，语法与 OCEANBASE（MySQL 模式）相反。
 */
const DIALECT_BY_DB_TYPE: Record<string, SqlDialectId> = {
  MYSQL: 'mysql',
  MARIADB: 'mysql',
  TIDB: 'mysql',
  OCEANBASE: 'mysql',
  DORIS: 'mysql',
  STARROCKS: 'mysql',
  GBASE: 'mysql',
  GBASE8A: 'mysql',
  SELECTDB: 'mysql',
  GOLDENDB: 'mysql',
  TDSQL: 'mysql',
  POLARDB: 'mysql',
  GREATSQL: 'mysql',
  SINGLESTORE: 'mysql',
  PERCONA: 'mysql',
  MATRIXONE: 'mysql',
  GREPTIMEDB: 'mysql',
  AURORA_MYSQL: 'mysql',

  POSTGRESQL: 'postgresql',
  OPENGAUSS: 'postgresql',
  GAUSSDB: 'postgresql',
  KINGBASE: 'postgresql',
  KINGBASE_ES: 'postgresql',
  GREENPLUM: 'postgresql',
  COCKROACHDB: 'postgresql',
  REDSHIFT: 'postgresql',
  SUNDB: 'postgresql',
  CLOUDBERRY: 'postgresql',
  APACHE_CLOUDBERRY: 'postgresql',
  KWDB: 'postgresql',
  YUGABYTEDB: 'postgresql',
  ALLOYDB: 'postgresql',
  HIGHGO: 'postgresql',
  VASTBASE: 'postgresql',
  TIMESCALEDB: 'postgresql',
  EDB: 'postgresql',
  NEON: 'postgresql',
  SUPABASE: 'postgresql',
  RISINGWAVE: 'postgresql',
  MATERIALIZE: 'postgresql',
  CRATEDB: 'postgresql',
  AURORA_POSTGRESQL: 'postgresql',

  ORACLE: 'oracle',
  OCEANBASE_ORACLE: 'oracle',
  DM: 'oracle',
  XUGUDB: 'oracle',
  ORACLE_AUTONOMOUS: 'oracle',

  SQLSERVER: 'sqlserver',
  // Sybase ASE runs T-SQL over jTDS, so it inherits the SQL Server candidates.
  SYBASE: 'sqlserver',
  AZURE_SQL: 'sqlserver',
  AZURE_SYNAPSE: 'sqlserver',
  BABELFISH: 'sqlserver',
  SQLITE: 'sqlite',
  CLICKHOUSE: 'clickhouse',

  // 只给通用 SQL 候选：QuestDB 不继承完整 PostgreSQL，Manticore 不继承完整 MySQL。
  IOTDB: 'generic',
  APACHE_IOTDB: 'generic',
  QUESTDB: 'generic',
  MANTICORE: 'generic',
  MANTICORE_SEARCH: 'generic',
  TRINO: 'generic',
  SPARK: 'generic',
  APACHE_SPARK: 'generic',
  SCYLLADB: 'generic',
  KYUUBI: 'generic',
  STARBURST: 'generic',
  BYCONITY: 'generic',
  SNOWFLAKE: 'generic',
  SAP_HANA: 'generic',
  FIREBIRD: 'generic',
  VERTICA: 'generic',
  TERADATA: 'generic',
  EXASOL: 'generic',
  NEO4J: 'generic',
  ORIENTDB: 'generic',
  CASSANDRA: 'generic',
  DATABEND: 'generic',
  DATABRICKS: 'generic',
  YASHANDB: 'oracle',
  IRIS: 'generic',
  ACCESS: 'generic',
  ATHENA: 'generic',
}

/** 非 SQL 数据源：补全不介入，交给各自的 NoSQL 专用能力。 */
const NON_SQL_DB_TYPES = new Set([
  'MONGODB', 'MONGODBNATIVE', 'MONGODB_NATIVE', 'REDIS', 'KAFKA',
  'ELASTICSEARCH', 'NEO4J', 'ARANGODB', 'ZOOKEEPER', 'RABBITMQ',
  'ROCKETMQ', 'PULSAR', 'QDRANT', 'MILVUS', 'WEAVIATE', 'CHROMA',
])

export function isNonSqlDbType(dbType?: string): boolean {
  const normalized = normalizeDbTypeName(dbType)
  return NON_SQL_DB_TYPES.has(normalized) || NON_SQL_DB_TYPES.has(normalized.replace(/_/g, ''))
}

/**
 * 归一 dbType 到方言。未知的关系型数据源（DB2 / Informix / Trino / TDengine …）落到
 * 'generic'：只吃跨方言通用的那一档，不会拿到任何方言专属候选。
 * 非 SQL 数据源返回 null，调用方据此完全跳过补全。
 */
export function resolveSqlDialect(dbType?: string): SqlDialectId | null {
  if (isNonSqlDbType(dbType)) return null
  const normalized = normalizeDbTypeName(dbType)
  if (!normalized) return 'generic'
  return DIALECT_BY_DB_TYPE[normalized] ?? 'generic'
}

// ─── 关键字 ────────────────────────────────────────────────

/** 跨方言通用关键字。方言专属的一律不放这里。 */
const COMMON_KEYWORDS = [
  'SELECT', 'FROM', 'WHERE', 'AND', 'OR', 'NOT', 'IN', 'BETWEEN', 'LIKE', 'IS',
  'NULL', 'JOIN', 'INNER', 'LEFT', 'RIGHT', 'FULL', 'OUTER', 'CROSS', 'ON', 'AS',
  'ORDER BY', 'GROUP BY', 'HAVING', 'DISTINCT', 'CASE', 'WHEN', 'THEN', 'ELSE',
  'END', 'INSERT', 'INTO', 'VALUES', 'UPDATE', 'SET', 'DELETE', 'CREATE', 'TABLE',
  'VIEW', 'INDEX', 'DROP', 'ALTER', 'ADD', 'COLUMN', 'UNION', 'ALL', 'EXISTS',
  'WITH', 'ASC', 'DESC', 'PRIMARY KEY', 'FOREIGN KEY', 'REFERENCES', 'UNIQUE',
  'DEFAULT', 'CHECK', 'CAST', 'OVER', 'PARTITION BY', 'GRANT', 'COMMIT', 'ROLLBACK',
]

/**
 * 方言专属关键字。`LIMIT` 之所以不在 COMMON 里：Oracle / SQL Server 不支持，
 * 推给它们会引导用户写出跑不通的 SQL。
 */
const DIALECT_KEYWORDS: Record<SqlDialectId, string[]> = {
  mysql: [
    'LIMIT', 'OFFSET', 'SHOW', 'DESCRIBE', 'EXPLAIN', 'ANALYZE', 'USE', 'IGNORE',
    'REPLACE', 'ON DUPLICATE KEY UPDATE', 'AUTO_INCREMENT', 'ENGINE', 'CHARSET',
    'STRAIGHT_JOIN', 'REGEXP', 'RLIKE', 'DIV', 'UNSIGNED', 'ZEROFILL', 'IF NOT EXISTS',
  ],
  postgresql: [
    'LIMIT', 'OFFSET', 'RETURNING', 'ON CONFLICT', 'DO NOTHING', 'DO UPDATE',
    'DISTINCT ON', 'ILIKE', 'SIMILAR TO', 'LATERAL', 'EXPLAIN', 'ANALYZE', 'VERBOSE',
    'VACUUM', 'COPY', 'GENERATED ALWAYS AS IDENTITY', 'SERIAL', 'ARRAY',
    'FILTER', 'WINDOW', 'MATERIALIZED', 'RECURSIVE', 'TABLESAMPLE', 'IF NOT EXISTS',
  ],
  oracle: [
    'ROWNUM', 'ROWID', 'DUAL', 'MERGE', 'USING', 'MATCHED', 'CONNECT BY', 'START WITH',
    'PRIOR', 'LEVEL', 'SIBLINGS', 'MINUS', 'INTERSECT', 'NOCYCLE', 'PIVOT', 'UNPIVOT',
    'FETCH FIRST', 'ROWS ONLY', 'OFFSET', 'NEXTVAL', 'CURRVAL', 'SEQUENCE',
    'PARTITION', 'NOLOGGING', 'PURGE', 'KEEP', 'WITHIN GROUP',
  ],
  sqlserver: [
    'TOP', 'OFFSET', 'FETCH NEXT', 'ROWS ONLY', 'MERGE', 'USING', 'MATCHED', 'OUTPUT',
    'IDENTITY', 'NOLOCK', 'WITH (NOLOCK)', 'CROSS APPLY', 'OUTER APPLY', 'PIVOT',
    'UNPIVOT', 'INTERSECT', 'EXCEPT', 'TRY', 'CATCH', 'BEGIN', 'DECLARE', 'GO',
    'ISNULL', 'IIF', 'PERCENT',
  ],
  sqlite: [
    'LIMIT', 'OFFSET', 'PRAGMA', 'AUTOINCREMENT', 'INSERT OR REPLACE',
    'INSERT OR IGNORE', 'ON CONFLICT', 'ATTACH', 'DETACH', 'VACUUM', 'GLOB',
    'INTERSECT', 'EXCEPT', 'WITHOUT ROWID', 'IF NOT EXISTS',
  ],
  clickhouse: [
    'LIMIT', 'OFFSET', 'SHOW', 'FINAL', 'SAMPLE', 'PREWHERE', 'ARRAY JOIN',
    'LEFT ARRAY JOIN', 'GLOBAL', 'ENGINE', 'MergeTree', 'ORDER BY', 'PARTITION BY',
    'SETTINGS', 'FORMAT', 'OPTIMIZE', 'TTL', 'MATERIALIZED', 'LIMIT BY', 'WITH TOTALS',
  ],
  generic: ['LIMIT', 'OFFSET', 'EXPLAIN', 'INTERSECT', 'EXCEPT'],
}

export function getSqlKeywords(dialect: SqlDialectId): string[] {
  return [...COMMON_KEYWORDS, ...DIALECT_KEYWORDS[dialect]]
}

// ─── 内置函数 ──────────────────────────────────────────────

/** 跨方言基本一致的函数。签名差异较大的放到方言表里。 */
const COMMON_FUNCTIONS = [
  'COUNT', 'SUM', 'AVG', 'MIN', 'MAX', 'ABS', 'ROUND', 'CEIL', 'FLOOR', 'MOD',
  'POWER', 'SQRT', 'LOWER', 'UPPER', 'LENGTH', 'TRIM', 'LTRIM', 'RTRIM', 'REPLACE',
  'SUBSTRING', 'COALESCE', 'NULLIF', 'CAST', 'ROW_NUMBER', 'RANK', 'DENSE_RANK',
  'LAG', 'LEAD', 'FIRST_VALUE', 'LAST_VALUE', 'NTILE',
]

const DIALECT_FUNCTIONS: Record<SqlDialectId, string[]> = {
  mysql: [
    'IFNULL', 'IF', 'CONCAT', 'CONCAT_WS', 'GROUP_CONCAT', 'NOW', 'CURDATE', 'CURTIME',
    'DATE_FORMAT', 'STR_TO_DATE', 'DATE_ADD', 'DATE_SUB', 'DATEDIFF', 'TIMESTAMPDIFF',
    'UNIX_TIMESTAMP', 'FROM_UNIXTIME', 'JSON_EXTRACT', 'JSON_UNQUOTE', 'JSON_OBJECT',
    'JSON_ARRAY', 'FIND_IN_SET', 'LOCATE', 'LEFT', 'RIGHT', 'LPAD', 'RPAD', 'UUID',
    'LAST_INSERT_ID', 'DATABASE', 'VERSION',
  ],
  postgresql: [
    'COALESCE', 'CONCAT', 'CONCAT_WS', 'STRING_AGG', 'ARRAY_AGG', 'NOW',
    'CURRENT_DATE', 'CURRENT_TIMESTAMP', 'TO_CHAR', 'TO_DATE', 'TO_TIMESTAMP',
    'TO_NUMBER', 'DATE_TRUNC', 'AGE', 'EXTRACT', 'GENERATE_SERIES', 'UNNEST',
    'JSONB_EXTRACT_PATH', 'JSONB_BUILD_OBJECT', 'JSON_AGG', 'JSONB_AGG', 'SPLIT_PART',
    'POSITION', 'REGEXP_REPLACE', 'REGEXP_MATCHES', 'SIMILAR_ESCAPE', 'GEN_RANDOM_UUID',
    'PG_TYPEOF', 'PG_TOTAL_RELATION_SIZE', 'PG_SIZE_PRETTY', 'CURRENT_SCHEMA',
  ],
  oracle: [
    'NVL', 'NVL2', 'DECODE', 'TO_CHAR', 'TO_DATE', 'TO_NUMBER', 'TO_TIMESTAMP',
    'SYSDATE', 'SYSTIMESTAMP', 'TRUNC', 'ADD_MONTHS', 'MONTHS_BETWEEN', 'LAST_DAY',
    'NEXT_DAY', 'EXTRACT', 'INSTR', 'SUBSTR', 'LPAD', 'RPAD', 'LISTAGG', 'WM_CONCAT',
    'REGEXP_SUBSTR', 'REGEXP_REPLACE', 'REGEXP_LIKE', 'RATIO_TO_REPORT',
    'SYS_GUID', 'USER', 'ROWIDTOCHAR', 'GREATEST', 'LEAST', 'DUMP',
  ],
  sqlserver: [
    'ISNULL', 'IIF', 'CONCAT', 'CONCAT_WS', 'STRING_AGG', 'STUFF', 'CHARINDEX',
    'PATINDEX', 'GETDATE', 'SYSDATETIME', 'DATEADD', 'DATEDIFF', 'DATEPART',
    'DATENAME', 'FORMAT', 'CONVERT', 'TRY_CONVERT', 'TRY_CAST', 'NEWID',
    'OBJECT_ID', 'OBJECT_NAME', 'SCOPE_IDENTITY', 'LEN', 'SUBSTRING', 'LEFT', 'RIGHT',
    'JSON_VALUE', 'JSON_QUERY', 'OPENJSON', 'CHOOSE',
  ],
  sqlite: [
    'IFNULL', 'GROUP_CONCAT', 'DATE', 'TIME', 'DATETIME', 'JULIANDAY', 'STRFTIME',
    'RANDOM', 'HEX', 'QUOTE', 'TYPEOF', 'CHANGES', 'LAST_INSERT_ROWID',
    'JSON_EXTRACT', 'JSON_OBJECT', 'JSON_ARRAY', 'INSTR', 'SUBSTR', 'PRINTF',
  ],
  clickhouse: [
    'toString', 'toInt64', 'toFloat64', 'toDate', 'toDateTime', 'toStartOfDay',
    'toStartOfHour', 'toStartOfMonth', 'toYYYYMM', 'formatDateTime', 'now',
    'uniq', 'uniqExact', 'quantile', 'quantiles', 'argMax', 'argMin', 'anyLast',
    'groupArray', 'arrayJoin', 'arrayMap', 'arrayFilter', 'has', 'splitByChar',
    'JSONExtractString', 'JSONExtractInt', 'ifNull', 'multiIf', 'countIf', 'sumIf',
  ],
  generic: ['CURRENT_DATE', 'CURRENT_TIMESTAMP', 'CONCAT', 'EXTRACT', 'POSITION'],
}

export function getSqlFunctions(dialect: SqlDialectId): string[] {
  return Array.from(new Set([...COMMON_FUNCTIONS, ...DIALECT_FUNCTIONS[dialect]]))
}

// ─── 数据类型 ──────────────────────────────────────────────

/**
 * 建表 / 改列位置的类型候选。直接复用表设计器那份按 34 种方言分好的类型表，
 * 避免同一份知识在两处漂移。
 */
export function getSqlDataTypes(dbType?: string): string[] {
  const normalized = normalizeDbTypeName(dbType)
  if (!normalized || isNonSqlDbType(normalized)) return []
  return getColumnTypeOptions(normalized)
}

/**
 * 语法高亮用的类型名全集（不区分方言，理由同 getSqlKeywords 的注释）。
 * 只取单词形式：`DOUBLE PRECISION` / `TIMESTAMP WITH TIME ZONE` 这类多词类型
 * 拆开后 PRECISION / WITH / ZONE 会污染其他位置，所以只保留首个单词；
 * `Decimal(P, S)` / `Nullable(T)` 这类带参形式先剥掉括号再取词。
 */
export function getSqlDataTypeWords(): string[] {
  const words = new Set<string>()
  for (const raw of getAllColumnTypeNames()) {
    const head = raw.replace(/\(.*$/, '').trim().split(/[^\w$]+/)[0]
    if (head && /^[A-Za-z_]\w*$/.test(head)) words.add(head.toUpperCase())
  }
  return Array.from(words)
}
