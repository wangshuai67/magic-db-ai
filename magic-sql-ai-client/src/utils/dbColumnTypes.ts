/**
 * 数据库列类型定义 — 按数据库方言分组
 */

export interface DbTypeCategory {
  label: string
  types: string[]
  hasSize: (t: string) => boolean
  hasPrecision: (t: string) => boolean
}

const SIZE_TYPES = /^(VARCHAR|CHAR|NVARCHAR|NCHAR|BINARY|VARBINARY|DECIMAL|NUMERIC|FLOAT)$/i
const PRECISION_TYPES = /^(DECIMAL|NUMERIC|FLOAT)$/i

function hasSize(t: string) { return SIZE_TYPES.test(t) }
function hasPrecision(t: string) { return PRECISION_TYPES.test(t) }

const CH_SIZE_TYPES = /^(FixedString)$/i
const CH_PRECISION_TYPES = /^(Decimal|Decimal32|Decimal64|Decimal128|Decimal256|DateTime64)$/i
function chHasSize(t: string) { return CH_SIZE_TYPES.test(t) }
function chHasPrecision(t: string) { return CH_PRECISION_TYPES.test(t) }

const BQ_PRECISION_TYPES = /^(NUMERIC|BIGNUMERIC)$/i
function bqHasPrecision(t: string) { return BQ_PRECISION_TYPES.test(t) }

// Oracle 系类型名与通用 SQL 类型不同（VARCHAR2/NVARCHAR2/NUMBER/RAW），不能复用通用正则，
// 否则设计器里选中这些类型时长度/精度输入框不会显示，生成的 DDL 永远缺长度。
const ORACLE_SIZE_TYPES = /^(VARCHAR2|NVARCHAR2|CHAR|NCHAR|RAW|NUMBER)$/i
const ORACLE_PRECISION_TYPES = /^(NUMBER)$/i
function oracleHasSize(t: string) { return ORACLE_SIZE_TYPES.test(t) }
function oracleHasPrecision(t: string) { return ORACLE_PRECISION_TYPES.test(t) }

const MYSQL_TYPES = [
  'INT', 'BIGINT', 'TINYINT', 'SMALLINT', 'MEDIUMINT',
  'FLOAT', 'DOUBLE', 'DECIMAL', 'NUMERIC',
  'VARCHAR', 'CHAR', 'TEXT', 'MEDIUMTEXT', 'LONGTEXT', 'TINYTEXT',
  'BLOB', 'MEDIUMBLOB', 'LONGBLOB', 'TINYBLOB',
  'DATE', 'DATETIME', 'TIMESTAMP', 'TIME', 'YEAR',
  'JSON', 'BOOLEAN', 'BIT', 'BINARY', 'VARBINARY', 'ENUM',
]

const PG_TYPES = [
  'INTEGER', 'BIGINT', 'SMALLINT', 'SERIAL', 'BIGSERIAL', 'SMALLSERIAL',
  'REAL', 'DOUBLE PRECISION', 'NUMERIC', 'DECIMAL', 'MONEY',
  'VARCHAR', 'CHAR', 'TEXT', 'BYTEA',
  'DATE', 'TIMESTAMP', 'TIMESTAMPTZ', 'TIME', 'TIMETZ',
  'BOOLEAN', 'JSON', 'JSONB', 'UUID', 'CIDR', 'INET', 'MACADDR',
  'INTERVAL', 'POINT', 'LINE', 'LSEG', 'BOX', 'PATH', 'POLYGON', 'CIRCLE',
  'XML', 'TSVECTOR', 'TSQUERY',
]

const ORACLE_TYPES = [
  'NUMBER', 'VARCHAR2', 'NVARCHAR2', 'CHAR', 'NCHAR',
  'CLOB', 'NCLOB', 'BLOB', 'BFILE',
  'DATE', 'TIMESTAMP', 'TIMESTAMP WITH TIME ZONE',
  'RAW', 'LONG RAW', 'LONG', 'ROWID', 'UROWID',
  'XMLTYPE', 'JSON',
]

const SQLSERVER_TYPES = [
  'INT', 'BIGINT', 'SMALLINT', 'TINYINT', 'BIT',
  'FLOAT', 'REAL', 'DECIMAL', 'NUMERIC', 'MONEY', 'SMALLMONEY',
  'VARCHAR', 'NVARCHAR', 'CHAR', 'NCHAR', 'TEXT', 'NTEXT',
  'DATE', 'DATETIME', 'DATETIME2', 'DATETIMEOFFSET', 'SMALLDATETIME', 'TIME',
  'BINARY', 'VARBINARY', 'IMAGE', 'UNIQUEIDENTIFIER', 'XML', 'JSON',
  'HIERARCHYID', 'GEOMETRY', 'GEOGRAPHY',
]

const SQLITE_TYPES = [
  'INTEGER', 'TEXT', 'REAL', 'BLOB', 'NUMERIC',
]

const H2_TYPES = [
  'INT', 'BIGINT', 'SMALLINT', 'TINYINT',
  'DOUBLE', 'REAL', 'DECIMAL', 'NUMERIC',
  'VARCHAR', 'CHAR', 'TEXT', 'CLOB', 'BLOB',
  'DATE', 'TIMESTAMP', 'TIME', 'BOOLEAN', 'BINARY', 'VARBINARY',
  'UUID', 'JSON', 'ARRAY',
]

const DB2_TYPES = [
  'INT', 'INTEGER', 'BIGINT', 'SMALLINT',
  'DECIMAL', 'NUMERIC', 'REAL', 'DOUBLE', 'FLOAT',
  'CHAR', 'VARCHAR', 'CLOB', 'GRAPHIC', 'VARGRAPHIC', 'DBCLOB',
  'BLOB', 'BINARY', 'VARBINARY',
  'DATE', 'TIME', 'TIMESTAMP',
  'XML', 'ROWID',
]

const INFORMIX_TYPES = [
  'INT', 'INTEGER', 'BIGINT', 'SMALLINT',
  'DECIMAL', 'MONEY', 'FLOAT', 'SMALLFLOAT',
  'CHAR', 'VARCHAR', 'LVARCHAR', 'NCHAR', 'NVARCHAR',
  'TEXT', 'BYTE', 'BLOB', 'CLOB',
  'DATE', 'DATETIME', 'INTERVAL',
  'SERIAL', 'BIGSERIAL', 'BOOLEAN',
]

const CLICKHOUSE_TYPES = [
  'Int8', 'Int16', 'Int32', 'Int64', 'Int128', 'Int256',
  'UInt8', 'UInt16', 'UInt32', 'UInt64', 'UInt128', 'UInt256',
  'Float32', 'Float64',
  'Decimal', 'Decimal32', 'Decimal64', 'Decimal128', 'Decimal256',
  'String', 'FixedString',
  'Date', 'Date32', 'DateTime', 'DateTime64',
  'UUID', 'IPv4', 'IPv6',
  'Enum8', 'Enum16',
  'LowCardinality', 'Nullable',
  'Array', 'JSON', 'Bool',
]

const HIVE_TYPES = [
  'TINYINT', 'SMALLINT', 'INT', 'BIGINT',
  'FLOAT', 'DOUBLE', 'DECIMAL', 'NUMERIC',
  'STRING', 'VARCHAR', 'CHAR',
  'BOOLEAN',
  'TIMESTAMP', 'DATE', 'INTERVAL',
  'BINARY',
  'ARRAY', 'MAP', 'STRUCT', 'UNIONTYPE',
]

const PRESTO_TYPES = [
  'TINYINT', 'SMALLINT', 'INTEGER', 'BIGINT',
  'REAL', 'DOUBLE', 'DECIMAL',
  'VARCHAR', 'CHAR', 'VARBINARY',
  'BOOLEAN',
  'DATE', 'TIME', 'TIMESTAMP', 'TIMESTAMP WITH TIME ZONE', 'INTERVAL',
  'ARRAY', 'MAP', 'ROW',
  'JSON', 'IPADDRESS', 'UUID',
]

const BIGQUERY_TYPES = [
  'INT64', 'INTEGER', 'FLOAT64', 'NUMERIC', 'BIGNUMERIC',
  'STRING', 'BYTES', 'BOOL',
  'TIMESTAMP', 'DATE', 'TIME', 'DATETIME',
  'GEOGRAPHY', 'JSON',
  'STRUCT', 'ARRAY',
]

const TDENGINE_TYPES = [
  'TIMESTAMP',
  'TINYINT', 'SMALLINT', 'INT', 'BIGINT',
  'FLOAT', 'DOUBLE',
  'BOOL',
  'BINARY', 'NCHAR', 'VARCHAR', 'VARBINARY',
  'JSON',
]

const XUGU_TYPES = [
  'INT', 'INTEGER', 'BIGINT', 'SMALLINT', 'TINYINT',
  'FLOAT', 'DOUBLE', 'DECIMAL', 'NUMERIC', 'NUMBER',
  'VARCHAR', 'VARCHAR2', 'CHAR', 'NCHAR', 'NVARCHAR', 'NVARCHAR2',
  'TEXT', 'CLOB', 'BLOB', 'RAW',
  'DATE', 'TIME', 'TIMESTAMP', 'TIMESTAMPTZ',
  'BOOLEAN', 'BINARY', 'VARBINARY',
  'INTERVAL', 'UUID', 'JSON',
]

const GENERIC_SQL_TYPES = [
  'INT', 'INTEGER', 'BIGINT', 'SMALLINT', 'TINYINT',
  'FLOAT', 'DOUBLE', 'DECIMAL', 'NUMERIC',
  'VARCHAR', 'CHAR', 'TEXT',
  'BLOB', 'BINARY', 'VARBINARY',
  'DATE', 'TIME', 'TIMESTAMP', 'DATETIME',
  'BOOLEAN',
  'JSON', 'XML',
]

const DB_CATEGORIES: Record<string, DbTypeCategory> = {
  MYSQL: { label: 'MySQL', types: MYSQL_TYPES, hasSize, hasPrecision },
  MARIADB: { label: 'MariaDB', types: MYSQL_TYPES, hasSize, hasPrecision },
  OCEANBASE: { label: 'OceanBase', types: MYSQL_TYPES, hasSize, hasPrecision },
  TIDB: { label: 'TiDB', types: MYSQL_TYPES, hasSize, hasPrecision },
  DORIS: { label: 'Doris', types: MYSQL_TYPES, hasSize, hasPrecision },
  STARROCKS: { label: 'StarRocks', types: MYSQL_TYPES, hasSize, hasPrecision },
  POSTGRESQL: { label: 'PostgreSQL', types: PG_TYPES, hasSize, hasPrecision },
  GREENPLUM: { label: 'Greenplum', types: PG_TYPES, hasSize, hasPrecision },
  OPENGAUSS: { label: 'openGauss', types: PG_TYPES, hasSize, hasPrecision },
  GAUSSDB: { label: 'GaussDB', types: PG_TYPES, hasSize, hasPrecision },
  KINGBASE: { label: 'Kingbase', types: PG_TYPES, hasSize, hasPrecision },
  KINGBASE_ES: { label: 'KingbaseES', types: PG_TYPES, hasSize, hasPrecision },
  SUNDB: { label: 'SUNDB', types: PG_TYPES, hasSize, hasPrecision },
  COCKROACHDB: { label: 'CockroachDB', types: PG_TYPES, hasSize, hasPrecision },
  REDSHIFT: { label: 'Redshift', types: PG_TYPES, hasSize, hasPrecision },
  ORACLE: { label: 'Oracle', types: ORACLE_TYPES, hasSize: oracleHasSize, hasPrecision: oracleHasPrecision },
  OCEANBASE_ORACLE: { label: 'OceanBase Oracle', types: ORACLE_TYPES, hasSize: oracleHasSize, hasPrecision: oracleHasPrecision },
  SQLSERVER: { label: 'SQL Server', types: SQLSERVER_TYPES, hasSize, hasPrecision },
  SQLITE: { label: 'SQLite', types: SQLITE_TYPES, hasSize: () => false, hasPrecision: () => false },
  H2: { label: 'H2', types: H2_TYPES, hasSize, hasPrecision },
  DUCKDB: { label: 'DuckDB', types: [...H2_TYPES, 'MAP', 'STRUCT'], hasSize, hasPrecision },
  DM: { label: 'DM', types: ORACLE_TYPES, hasSize: oracleHasSize, hasPrecision: oracleHasPrecision },
  DB2: { label: 'DB2', types: DB2_TYPES, hasSize, hasPrecision },
  INFORMIX: { label: 'Informix', types: INFORMIX_TYPES, hasSize, hasPrecision },
  GBASE: { label: 'GBase', types: MYSQL_TYPES, hasSize, hasPrecision },
  GBASE8A: { label: 'GBase 8a', types: MYSQL_TYPES, hasSize, hasPrecision },
  GBASE8S: { label: 'GBase 8s', types: INFORMIX_TYPES, hasSize, hasPrecision },
  CLICKHOUSE: { label: 'ClickHouse', types: CLICKHOUSE_TYPES, hasSize: chHasSize, hasPrecision: chHasPrecision },
  HIVE: { label: 'Hive', types: HIVE_TYPES, hasSize, hasPrecision },
  PRESTO: { label: 'Presto', types: PRESTO_TYPES, hasSize, hasPrecision },
  TRINO: { label: 'Trino', types: PRESTO_TYPES, hasSize, hasPrecision },
  BIGQUERY: { label: 'BigQuery', types: BIGQUERY_TYPES, hasSize: () => false, hasPrecision: bqHasPrecision },
  TDENGINE: { label: 'TDengine', types: TDENGINE_TYPES, hasSize, hasPrecision },
  XUGUDB: { label: 'XuguDB', types: XUGU_TYPES, hasSize, hasPrecision },
  ELASTICSEARCH: { label: 'Elasticsearch', types: GENERIC_SQL_TYPES, hasSize, hasPrecision },
}

export function getDbCategory(dbType: string): DbTypeCategory {
  return DB_CATEGORIES[dbType.toUpperCase()] ?? DB_CATEGORIES['MYSQL']
}

export function getColumnTypeOptions(dbType: string): string[] {
  return getDbCategory(dbType).types
}

/**
 * 返回所有数据库方言的列类型并集，供 SQL 语法高亮把类型名从关键字里拆出来单独着色。
 * 高亮器不区分方言（同一个 Monarch 语言实例服务所有连接），所以这里取全集；
 * 类型选项本身是有限枚举（34 个方言共 200 余项），一次性求并集的开销可忽略。
 */
export function getAllColumnTypeNames(): string[] {
  const set = new Set<string>()
  for (const category of Object.values(DB_CATEGORIES)) {
    for (const t of category.types) set.add(t)
  }
  return Array.from(set)
}

/**
 * 返回新建表时默认主键列的类型。
 * 保持与对应数据库类型下拉框一致，避免默认类型不在选项列表中。
 */
export function getDefaultPrimaryKeyType(dbType: string): string {
  const upper = dbType.toUpperCase()
  switch (upper) {
    case 'SQLITE': return 'INTEGER'
    case 'CLICKHOUSE': return 'Int64'
    case 'BIGQUERY': return 'INT64'
    case 'ORACLE':
    case 'OCEANBASE_ORACLE':
    case 'DM':
    case 'XUGUDB':
      return 'NUMBER'
    default: return 'BIGINT'
  }
}
