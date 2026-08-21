/**
 * 数据库列类型定义 — 按数据库方言分组
 */

export interface DbTypeCategory {
  label: string
  types: string[]
  hasSize: (t: string) => boolean
  hasPrecision: (t: string) => boolean
}

const SIZE_TYPES = /^(VARCHAR|CHAR|NVARCHAR|NCHAR|BINARY|VARBINARY|DECIMAL|DEC|NUMERIC|FLOAT)$/i
const PRECISION_TYPES = /^(DECIMAL|DEC|NUMERIC|FLOAT)$/i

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

const SPARK_TYPES = [
  'BOOLEAN',
  'BYTE', 'TINYINT', 'SHORT', 'SMALLINT', 'INT', 'INTEGER', 'LONG', 'BIGINT',
  'FLOAT', 'REAL', 'DOUBLE', 'DECIMAL', 'DEC', 'NUMERIC',
  'STRING', 'CHAR', 'VARCHAR', 'BINARY',
  'DATE', 'TIME', 'TIMESTAMP', 'TIMESTAMP_LTZ', 'TIMESTAMP_NTZ',
  'GEOMETRY', 'GEOGRAPHY',
  'INTERVAL YEAR', 'INTERVAL YEAR TO MONTH', 'INTERVAL MONTH',
  'INTERVAL DAY', 'INTERVAL DAY TO HOUR', 'INTERVAL DAY TO MINUTE', 'INTERVAL DAY TO SECOND',
  'INTERVAL HOUR', 'INTERVAL HOUR TO MINUTE', 'INTERVAL HOUR TO SECOND',
  'INTERVAL MINUTE', 'INTERVAL MINUTE TO SECOND', 'INTERVAL SECOND',
  'ARRAY', 'MAP', 'STRUCT',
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

const IOTDB_TYPES = [
  'BOOLEAN', 'INT32', 'INT64', 'FLOAT', 'DOUBLE', 'TEXT', 'STRING', 'BLOB',
  'TIMESTAMP', 'DATE',
]

const QUESTDB_TYPES = [
  'BOOLEAN', 'BYTE', 'SHORT', 'CHAR', 'INT', 'LONG', 'DATE', 'TIMESTAMP',
  'FLOAT', 'DOUBLE', 'STRING', 'SYMBOL', 'LONG256', 'BINARY', 'UUID', 'IPv4',
  'GEOHASH', 'VARCHAR',
]

const MANTICORE_TYPES = [
  'BIGINT', 'UUID',
  'TEXT', 'STRING',
  'INT', 'INTEGER', 'BIT', 'BOOL',
  'TIMESTAMP', 'FLOAT', 'JSON',
  'FLOAT_VECTOR', 'MULTI', 'MVA', 'MULTI64', 'MVA64',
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

const KYLIN_TYPES = [
  'TINYINT', 'SMALLINT', 'INTEGER', 'BIGINT',
  'FLOAT', 'DOUBLE', 'DECIMAL',
  'VARCHAR', 'CHAR', 'STRING',
  'BOOLEAN',
  'DATE', 'TIME', 'TIMESTAMP',
  'ARRAY', 'MAP',
]

// Snowflake collapses every integer width onto NUMBER(38,0) but keeps the aliases addressable.
const SNOWFLAKE_TYPES = [
  'NUMBER', 'DECIMAL', 'INT', 'INTEGER', 'BIGINT', 'SMALLINT', 'TINYINT',
  'FLOAT', 'DOUBLE', 'REAL',
  'VARCHAR', 'CHAR', 'STRING', 'TEXT',
  'BINARY', 'VARBINARY',
  'BOOLEAN',
  'DATE', 'TIME', 'TIMESTAMP_LTZ', 'TIMESTAMP_NTZ', 'TIMESTAMP_TZ',
  'VARIANT', 'OBJECT', 'ARRAY', 'GEOGRAPHY', 'GEOMETRY',
]

const SAP_HANA_TYPES = [
  'TINYINT', 'SMALLINT', 'INTEGER', 'BIGINT', 'SMALLDECIMAL', 'DECIMAL', 'REAL', 'DOUBLE',
  'VARCHAR', 'NVARCHAR', 'ALPHANUM', 'SHORTTEXT',
  'VARBINARY',
  'BLOB', 'CLOB', 'NCLOB', 'TEXT',
  'BOOLEAN',
  'DATE', 'TIME', 'SECONDDATE', 'TIMESTAMP',
  'ST_GEOMETRY', 'ST_POINT',
]

const FIREBIRD_TYPES = [
  'SMALLINT', 'INTEGER', 'BIGINT', 'INT128',
  'NUMERIC', 'DECIMAL', 'FLOAT', 'DOUBLE PRECISION', 'DECFLOAT',
  'CHAR', 'VARCHAR',
  'BLOB', 'BLOB SUB_TYPE TEXT',
  'BOOLEAN',
  'DATE', 'TIME', 'TIMESTAMP', 'TIME WITH TIME ZONE', 'TIMESTAMP WITH TIME ZONE',
]

const VERTICA_TYPES = [
  'INTEGER', 'BIGINT', 'SMALLINT', 'TINYINT',
  'NUMERIC', 'DECIMAL', 'FLOAT', 'DOUBLE PRECISION', 'REAL',
  'CHAR', 'VARCHAR', 'LONG VARCHAR',
  'BINARY', 'VARBINARY', 'LONG VARBINARY',
  'BOOLEAN',
  'DATE', 'TIME', 'TIMETZ', 'TIMESTAMP', 'TIMESTAMPTZ', 'INTERVAL',
  'UUID',
]

const TERADATA_TYPES = [
  'BYTEINT', 'SMALLINT', 'INTEGER', 'BIGINT',
  'DECIMAL', 'NUMBER', 'FLOAT', 'REAL', 'DOUBLE PRECISION',
  'CHAR', 'VARCHAR', 'CLOB',
  'BYTE', 'VARBYTE', 'BLOB',
  'DATE', 'TIME', 'TIMESTAMP', 'INTERVAL',
  'JSON', 'XML', 'ST_GEOMETRY',
]

const EXASOL_TYPES = [
  'DECIMAL', 'DOUBLE PRECISION', 'INTEGER', 'BIGINT', 'SMALLINT',
  'CHAR', 'VARCHAR',
  'BOOLEAN',
  'DATE', 'TIMESTAMP', 'TIMESTAMP WITH LOCAL TIME ZONE', 'INTERVAL YEAR TO MONTH',
  'INTERVAL DAY TO SECOND',
  'GEOMETRY', 'HASHTYPE',
]

// Sybase ASE is T-SQL but predates SQL Server's newer types (no DATETIME2 / NVARCHAR(MAX)).
const SYBASE_TYPES = [
  'TINYINT', 'SMALLINT', 'INT', 'BIGINT',
  'NUMERIC', 'DECIMAL', 'FLOAT', 'REAL', 'MONEY', 'SMALLMONEY',
  'CHAR', 'VARCHAR', 'NCHAR', 'NVARCHAR', 'UNICHAR', 'UNIVARCHAR', 'TEXT', 'UNITEXT',
  'BINARY', 'VARBINARY', 'IMAGE',
  'BIT',
  'DATE', 'TIME', 'DATETIME', 'SMALLDATETIME', 'BIGDATETIME',
]

const DB_CATEGORIES: Record<string, DbTypeCategory> = {
  MYSQL: { label: 'MySQL', types: MYSQL_TYPES, hasSize, hasPrecision },
  MARIADB: { label: 'MariaDB', types: MYSQL_TYPES, hasSize, hasPrecision },
  OCEANBASE: { label: 'OceanBase', types: MYSQL_TYPES, hasSize, hasPrecision },
  TIDB: { label: 'TiDB', types: MYSQL_TYPES, hasSize, hasPrecision },
  DORIS: { label: 'Doris', types: MYSQL_TYPES, hasSize, hasPrecision },
  STARROCKS: { label: 'StarRocks', types: MYSQL_TYPES, hasSize, hasPrecision },
  SELECTDB: { label: 'SelectDB', types: MYSQL_TYPES, hasSize, hasPrecision },
  GOLDENDB: { label: 'GoldenDB', types: MYSQL_TYPES, hasSize, hasPrecision },
  TDSQL: { label: 'TDSQL', types: MYSQL_TYPES, hasSize, hasPrecision },
  POLARDB: { label: 'PolarDB', types: MYSQL_TYPES, hasSize, hasPrecision },
  GREATSQL: { label: 'GreatSQL', types: MYSQL_TYPES, hasSize, hasPrecision },
  SINGLESTORE: { label: 'SingleStore', types: MYSQL_TYPES, hasSize, hasPrecision },
  PERCONA: { label: 'Percona Server for MySQL', types: MYSQL_TYPES, hasSize, hasPrecision },
  MATRIXONE: { label: 'MatrixOne', types: MYSQL_TYPES, hasSize, hasPrecision },
  GREPTIMEDB: { label: 'GreptimeDB', types: MYSQL_TYPES, hasSize, hasPrecision },
  AURORA_MYSQL: { label: 'Amazon Aurora MySQL', types: MYSQL_TYPES, hasSize, hasPrecision },
  POSTGRESQL: { label: 'PostgreSQL', types: PG_TYPES, hasSize, hasPrecision },
  GREENPLUM: { label: 'Greenplum', types: PG_TYPES, hasSize, hasPrecision },
  OPENGAUSS: { label: 'openGauss', types: PG_TYPES, hasSize, hasPrecision },
  GAUSSDB: { label: 'GaussDB', types: PG_TYPES, hasSize, hasPrecision },
  KINGBASE: { label: 'Kingbase', types: PG_TYPES, hasSize, hasPrecision },
  KINGBASE_ES: { label: 'KingbaseES', types: PG_TYPES, hasSize, hasPrecision },
  SUNDB: { label: 'SUNDB', types: PG_TYPES, hasSize, hasPrecision },
  COCKROACHDB: { label: 'CockroachDB', types: PG_TYPES, hasSize, hasPrecision },
  REDSHIFT: { label: 'Redshift', types: PG_TYPES, hasSize, hasPrecision },
  CLOUDBERRY: { label: 'Apache Cloudberry', types: PG_TYPES, hasSize, hasPrecision },
  APACHE_CLOUDBERRY: { label: 'Apache Cloudberry', types: PG_TYPES, hasSize, hasPrecision },
  KWDB: { label: 'KWDB', types: PG_TYPES, hasSize, hasPrecision },
  YUGABYTEDB: { label: 'YugabyteDB', types: PG_TYPES, hasSize, hasPrecision },
  ALLOYDB: { label: 'AlloyDB', types: PG_TYPES, hasSize, hasPrecision },
  HIGHGO: { label: 'HighGo', types: PG_TYPES, hasSize, hasPrecision },
  VASTBASE: { label: 'Vastbase', types: PG_TYPES, hasSize, hasPrecision },
  TIMESCALEDB: { label: 'TimescaleDB', types: PG_TYPES, hasSize, hasPrecision },
  EDB: { label: 'EDB Postgres Advanced Server', types: PG_TYPES, hasSize, hasPrecision },
  NEON: { label: 'Neon', types: PG_TYPES, hasSize, hasPrecision },
  SUPABASE: { label: 'Supabase', types: PG_TYPES, hasSize, hasPrecision },
  RISINGWAVE: { label: 'RisingWave', types: PG_TYPES, hasSize, hasPrecision },
  MATERIALIZE: { label: 'Materialize', types: PG_TYPES, hasSize, hasPrecision },
  CRATEDB: { label: 'CrateDB', types: PG_TYPES, hasSize, hasPrecision },
  AURORA_POSTGRESQL: { label: 'Amazon Aurora PostgreSQL', types: PG_TYPES, hasSize, hasPrecision },
  QUESTDB: { label: 'QuestDB', types: QUESTDB_TYPES, hasSize, hasPrecision },
  ORACLE: { label: 'Oracle', types: ORACLE_TYPES, hasSize: oracleHasSize, hasPrecision: oracleHasPrecision },
  OCEANBASE_ORACLE: { label: 'OceanBase Oracle', types: ORACLE_TYPES, hasSize: oracleHasSize, hasPrecision: oracleHasPrecision },
  ORACLE_AUTONOMOUS: { label: 'Oracle Autonomous Database', types: ORACLE_TYPES, hasSize: oracleHasSize, hasPrecision: oracleHasPrecision },
  SQLSERVER: { label: 'SQL Server', types: SQLSERVER_TYPES, hasSize, hasPrecision },
  AZURE_SQL: { label: 'Azure SQL Database', types: SQLSERVER_TYPES, hasSize, hasPrecision },
  AZURE_SYNAPSE: { label: 'Azure Synapse Analytics', types: SQLSERVER_TYPES, hasSize, hasPrecision },
  BABELFISH: { label: 'Babelfish for Aurora PostgreSQL', types: SQLSERVER_TYPES, hasSize, hasPrecision },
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
  SPARK: { label: 'Apache Spark', types: SPARK_TYPES, hasSize, hasPrecision },
  APACHE_SPARK: { label: 'Apache Spark', types: SPARK_TYPES, hasSize, hasPrecision },
  PRESTO: { label: 'Presto', types: PRESTO_TYPES, hasSize, hasPrecision },
  TRINO: { label: 'Trino', types: PRESTO_TYPES, hasSize, hasPrecision },
  STARBURST: { label: 'Starburst Enterprise', types: PRESTO_TYPES, hasSize, hasPrecision },
  // Kyuubi is served by the Hive driver and shares its type surface.
  KYUUBI: { label: 'Apache Kyuubi', types: HIVE_TYPES, hasSize, hasPrecision },
  // ByConity is ClickHouse-protocol compatible; reuse its type list and size/precision rules.
  BYCONITY: { label: 'ByConity', types: CLICKHOUSE_TYPES, hasSize: chHasSize, hasPrecision: chHasPrecision },
  // ScyllaDB speaks CQL; the generic ANSI list is the conservative surface until verified.
  SCYLLADB: { label: 'ScyllaDB', types: GENERIC_SQL_TYPES, hasSize, hasPrecision },
  BIGQUERY: { label: 'BigQuery', types: BIGQUERY_TYPES, hasSize: () => false, hasPrecision: bqHasPrecision },
  TDENGINE: { label: 'TDengine', types: TDENGINE_TYPES, hasSize, hasPrecision },
  IOTDB: { label: 'Apache IoTDB', types: IOTDB_TYPES, hasSize: () => false, hasPrecision: () => false },
  APACHE_IOTDB: { label: 'Apache IoTDB', types: IOTDB_TYPES, hasSize: () => false, hasPrecision: () => false },
  MANTICORE: { label: 'Manticore Search', types: MANTICORE_TYPES, hasSize: () => false, hasPrecision: () => false },
  MANTICORE_SEARCH: { label: 'Manticore Search', types: MANTICORE_TYPES, hasSize: () => false, hasPrecision: () => false },
  XUGUDB: { label: 'XuguDB', types: XUGU_TYPES, hasSize, hasPrecision },
  ELASTICSEARCH: { label: 'Elasticsearch', types: GENERIC_SQL_TYPES, hasSize, hasPrecision },
  NEO4J: { label: 'Neo4j', types: GENERIC_SQL_TYPES, hasSize, hasPrecision },
  ORIENTDB: { label: 'OrientDB', types: GENERIC_SQL_TYPES, hasSize, hasPrecision },
  CASSANDRA: { label: 'Cassandra', types: GENERIC_SQL_TYPES, hasSize, hasPrecision },
  DATABEND: { label: 'Databend', types: GENERIC_SQL_TYPES, hasSize, hasPrecision },
  DATABRICKS: { label: 'Databricks', types: GENERIC_SQL_TYPES, hasSize, hasPrecision },
  YASHANDB: { label: 'YashanDB', types: ORACLE_TYPES, hasSize: oracleHasSize, hasPrecision: oracleHasPrecision },
  IRIS: { label: 'InterSystems IRIS', types: GENERIC_SQL_TYPES, hasSize, hasPrecision },
  ACCESS: { label: 'Microsoft Access', types: GENERIC_SQL_TYPES, hasSize, hasPrecision },
  ATHENA: { label: 'Amazon Athena', types: GENERIC_SQL_TYPES, hasSize, hasPrecision },
  // Kylin exposes a Calcite/ANSI type surface, not MySQL's — it previously fell through to the
  // MySQL default and offered TINYINT/BLOB/ENUM options the engine does not accept.
  APACHE_KYLIN: { label: 'Apache Kylin', types: KYLIN_TYPES, hasSize, hasPrecision },
  SNOWFLAKE: { label: 'Snowflake', types: SNOWFLAKE_TYPES, hasSize, hasPrecision },
  SAP_HANA: { label: 'SAP HANA', types: SAP_HANA_TYPES, hasSize, hasPrecision },
  FIREBIRD: { label: 'Firebird', types: FIREBIRD_TYPES, hasSize, hasPrecision },
  SYBASE: { label: 'Sybase ASE', types: SYBASE_TYPES, hasSize, hasPrecision },
  VERTICA: { label: 'Vertica', types: VERTICA_TYPES, hasSize, hasPrecision },
  TERADATA: { label: 'Teradata', types: TERADATA_TYPES, hasSize, hasPrecision },
  EXASOL: { label: 'Exasol', types: EXASOL_TYPES, hasSize, hasPrecision },
}

function normalizeCategoryName(dbType: string): string {
  return dbType.trim().toUpperCase().replace(/[\s-]+/g, '_')
}

export function getDbCategory(dbType: string): DbTypeCategory {
  return DB_CATEGORIES[normalizeCategoryName(dbType)] ?? DB_CATEGORIES['MYSQL']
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
  const upper = dbType.toUpperCase().replace(/[\s_-]+/g, '')
  switch (upper) {
    case 'SQLITE': return 'INTEGER'
    case 'CLICKHOUSE':
    case 'BYCONITY':
      return 'Int64'
    case 'BIGQUERY': return 'INT64'
    case 'IOTDB':
    case 'APACHEIOTDB':
      return 'INT64'
    case 'QUESTDB': return 'LONG'
    case 'ORACLE':
    case 'OCEANBASEORACLE':
    case 'ORACLEAUTONOMOUS':
    case 'DM':
    case 'XUGUDB':
      return 'NUMBER'
    default: return 'BIGINT'
  }
}
