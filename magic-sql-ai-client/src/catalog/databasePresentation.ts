export type DatabaseIconTheme = 'light' | 'dark'

export type DatabasePrimaryCategory =
  | 'relational'
  | 'analytics'
  | 'embedded'
  | 'document-search'
  | 'timeseries'
  | 'mq'
  | 'graph'
  | 'vector'
  | 'other'

export type DatabaseFacet = 'domestic' | 'commercial' | 'cloud' | 'promoted'

export const DATABASE_PRIMARY_CATEGORY_ORDER: readonly DatabasePrimaryCategory[] = Object.freeze([
  'relational',
  'analytics',
  'embedded',
  'document-search',
  'timeseries',
  'mq',
  'graph',
  'vector',
  'other',
])

export const DATABASE_PRIMARY_CATEGORY_LABELS: Readonly<Record<DatabasePrimaryCategory, string>> = Object.freeze({
  relational: '关系型',
  analytics: '分析型',
  embedded: '嵌入式',
  'document-search': '文档与搜索',
  timeseries: '时序数据库',
  mq: '消息队列',
  graph: '图数据库',
  vector: '向量数据库',
  other: '其他',
})

export const DATABASE_FACET_ORDER: readonly DatabaseFacet[] = Object.freeze([
  'domestic',
  'commercial',
  'cloud',
  'promoted',
])

export interface DatabaseIconAsset {
  /** Path relative to src/assets/icons. */
  readonly light: string
  /** Optional dark-theme artwork. The light artwork is used when omitted. */
  readonly dark?: string
}

export interface DatabasePresentation {
  /** Backend database type. This remains stable when a display label changes. */
  readonly dbType: string
  /** Stable UI identity used by DbIcon's iconKey prop. */
  readonly iconKey: string
  /** Exactly one broad category used for mutually exclusive directory groups. */
  readonly primaryCategory: DatabasePrimaryCategory
  /** Independent filters that may overlap without changing the primary category. */
  readonly facets: readonly DatabaseFacet[]
  readonly aliases: readonly string[]
  readonly icon: DatabaseIconAsset
}

const PRIMARY_CATEGORY_DB_TYPES = {
  relational: [
    'MYSQL', 'MARIADB', 'POSTGRESQL', 'OPENGAUSS', 'KINGBASE', 'KINGBASE_ES',
    'GAUSSDB', 'SUNDB', 'COCKROACHDB', 'ORACLE', 'DM', 'GBASE8S', 'DB2', 'INFORMIX',
    'SQLSERVER', 'OCEANBASE', 'OCEANBASE_ORACLE', 'TIDB', 'XUGUDB', 'GOLDENDB', 'TDSQL',
    'POLARDB', 'GREATSQL', 'YUGABYTEDB', 'ALLOYDB', 'FIREBIRD', 'SYBASE',
    'HIGHGO', 'VASTBASE', 'YASHANDB', 'IRIS',
    'EDB', 'NEON', 'SUPABASE', 'AURORA_POSTGRESQL',
    'PERCONA', 'AURORA_MYSQL',
    'AZURE_SQL', 'BABELFISH', 'ORACLE_AUTONOMOUS',
  ],
  analytics: [
    'GREENPLUM', 'HIVE', 'CLICKHOUSE', 'DORIS', 'STARROCKS', 'PRESTO', 'APACHE_KYLIN',
    'REDSHIFT', 'BIGQUERY', 'GBASE8A', 'CLOUDBERRY', 'SELECTDB', 'TRINO', 'SPARK',
    'SNOWFLAKE', 'SINGLESTORE', 'SAP_HANA', 'VERTICA', 'EXASOL', 'TERADATA', 'DATABEND',
    'DATABRICKS', 'ATHENA',
    'RISINGWAVE', 'MATERIALIZE', 'CRATEDB', 'MATRIXONE',
    'AZURE_SYNAPSE', 'KYUUBI', 'STARBURST', 'BYCONITY',
  ],
  embedded: ['SQLITE', 'H2', 'DUCKDB', 'ACCESS'],
  'document-search': ['ELASTICSEARCH', 'MONGODB', 'MONGODB_NATIVE', 'MANTICORE', 'CASSANDRA', 'SCYLLADB'],
  timeseries: ['TDENGINE', 'IOTDB', 'KWDB', 'QUESTDB', 'TIMESCALEDB', 'GREPTIMEDB'],
  mq: ['KAFKA', 'RABBITMQ', 'ROCKETMQ', 'PULSAR'],
  graph: ['NEO4J', 'ORIENTDB', 'ARANGODB'],
  vector: ['QDRANT', 'MILVUS', 'WEAVIATE', 'CHROMA'],
  other: ['REDIS', 'ZOOKEEPER'],
} as const satisfies Readonly<Record<DatabasePrimaryCategory, readonly string[]>>

const FACET_DB_TYPES = {
  domestic: [
    'OPENGAUSS', 'KINGBASE', 'KINGBASE_ES', 'GAUSSDB', 'SUNDB', 'DM', 'GBASE8A', 'GBASE8S',
    'OCEANBASE', 'OCEANBASE_ORACLE', 'TIDB', 'XUGUDB', 'TDENGINE', 'IOTDB', 'CLOUDBERRY',
    'SELECTDB', 'KWDB', 'GOLDENDB', 'TDSQL', 'POLARDB', 'GREATSQL', 'HIGHGO', 'VASTBASE',
    'MATRIXONE', 'GREPTIMEDB', 'BYCONITY',
  ],
  commercial: [
    'ORACLE', 'KINGBASE', 'KINGBASE_ES', 'GAUSSDB', 'REDSHIFT', 'DM', 'GBASE8A', 'GBASE8S',
    'DB2', 'INFORMIX', 'SQLSERVER', 'OCEANBASE', 'OCEANBASE_ORACLE', 'BIGQUERY', 'XUGUDB',
    'SELECTDB', 'KWDB', 'GOLDENDB', 'TDSQL', 'POLARDB', 'ALLOYDB', 'SNOWFLAKE', 'SYBASE',
    'SAP_HANA', 'VERTICA', 'TERADATA', 'EXASOL', 'HIGHGO', 'VASTBASE',
    'EDB', 'AURORA_POSTGRESQL', 'AURORA_MYSQL', 'AZURE_SQL', 'AZURE_SYNAPSE',
    'ORACLE_AUTONOMOUS', 'STARBURST',
  ],
  cloud: [
    'GAUSSDB', 'REDSHIFT', 'OCEANBASE', 'BIGQUERY', 'SELECTDB', 'GOLDENDB', 'TDSQL',
    'POLARDB', 'ALLOYDB', 'SNOWFLAKE',
    'NEON', 'SUPABASE', 'AURORA_POSTGRESQL', 'AURORA_MYSQL', 'AZURE_SQL', 'AZURE_SYNAPSE',
    'BABELFISH', 'ORACLE_AUTONOMOUS',
  ],
  promoted: [
    'MYSQL', 'POSTGRESQL', 'GREENPLUM', 'ORACLE', 'SQLSERVER', 'SQLITE', 'CLICKHOUSE', 'TIDB',
    'DUCKDB',
  ],
} as const satisfies Readonly<Record<DatabaseFacet, readonly string[]>>

function indexDbTypes<T extends string>(definitions: Readonly<Record<T, readonly string[]>>): ReadonlyMap<string, T> {
  const result = new Map<string, T>()
  for (const [key, dbTypes] of Object.entries(definitions) as [T, readonly string[]][]) {
    for (const dbType of dbTypes) result.set(normalizeDatabasePresentationKey(dbType), key)
  }
  return result
}

const PRIMARY_CATEGORY_BY_DB_TYPE = indexDbTypes(PRIMARY_CATEGORY_DB_TYPES)
const DB_TYPES_BY_FACET = new Map<DatabaseFacet, ReadonlySet<string>>(
  DATABASE_FACET_ORDER.map(facet => [facet, new Set(FACET_DB_TYPES[facet])]),
)

type PresentationInput = Omit<DatabasePresentation, 'aliases' | 'primaryCategory' | 'facets'> & {
  readonly aliases?: readonly string[]
}

function presentation(input: PresentationInput): DatabasePresentation {
  const dbType = input.dbType.toUpperCase()
  return Object.freeze({
    ...input,
    primaryCategory: PRIMARY_CATEGORY_BY_DB_TYPE.get(normalizeDatabasePresentationKey(dbType)) ?? 'other',
    facets: Object.freeze(DATABASE_FACET_ORDER.filter(facet => DB_TYPES_BY_FACET.get(facet)?.has(dbType))),
    aliases: Object.freeze([...(input.aliases ?? [])]),
    icon: Object.freeze({ ...input.icon }),
  })
}

const LEGACY = 'db/'
const VENDOR = 'database/'

/**
 * Shared display catalog. Capability, driver and connection behavior remain owned by their
 * existing registries; this table only resolves aliases, artwork and browse classifications.
 */
export const DATABASE_PRESENTATIONS: readonly DatabasePresentation[] = Object.freeze([
  presentation({ dbType: 'MYSQL', iconKey: 'mysql', aliases: ['MySQL'], icon: { light: `${LEGACY}mysql.svg`, dark: `${LEGACY}mysql_dark.svg` } }),
  presentation({ dbType: 'MARIADB', iconKey: 'mariadb', aliases: ['MariaDB'], icon: { light: `${LEGACY}mariadb.svg`, dark: `${LEGACY}mariadb_dark.svg` } }),
  presentation({ dbType: 'POSTGRESQL', iconKey: 'postgresql', aliases: ['PostgreSQL', 'Postgres', 'PGSQL'], icon: { light: `${LEGACY}postgresql.svg`, dark: `${LEGACY}postgresql_dark.svg` } }),
  presentation({ dbType: 'GREENPLUM', iconKey: 'greenplum', aliases: ['Greenplum'], icon: { light: `${LEGACY}postgresql.svg`, dark: `${LEGACY}postgresql_dark.svg` } }),
  presentation({ dbType: 'OPENGAUSS', iconKey: 'opengauss', aliases: ['openGauss'], icon: { light: `${LEGACY}opengauss.svg` } }),
  presentation({ dbType: 'KINGBASE', iconKey: 'kingbase', aliases: ['Kingbase'], icon: { light: `${LEGACY}kingbase.svg` } }),
  presentation({ dbType: 'KINGBASE_ES', iconKey: 'kingbase-es', aliases: ['KingbaseES', 'Kingbase ES'], icon: { light: `${LEGACY}kingbase.svg` } }),
  presentation({ dbType: 'GAUSSDB', iconKey: 'gaussdb', aliases: ['GaussDB'], icon: { light: `${LEGACY}gaussdb.svg`, dark: `${LEGACY}gaussdb_dark.svg` } }),
  presentation({ dbType: 'SUNDB', iconKey: 'sundb', aliases: ['SUNDB'], icon: { light: `${LEGACY}sundb.svg` } }),
  presentation({ dbType: 'COCKROACHDB', iconKey: 'cockroachdb', aliases: ['CockroachDB', 'Cockroach'], icon: { light: `${LEGACY}cockroach.svg` } }),
  presentation({ dbType: 'REDSHIFT', iconKey: 'redshift', aliases: ['Redshift', 'Amazon Redshift'], icon: { light: `${LEGACY}redshift.svg` } }),
  presentation({ dbType: 'ORACLE', iconKey: 'oracle', aliases: ['Oracle'], icon: { light: `${LEGACY}oracle.svg` } }),
  presentation({ dbType: 'DM', iconKey: 'dameng', aliases: ['DM', 'Dameng', 'DaMeng'], icon: { light: `${LEGACY}dameng.svg` } }),
  presentation({ dbType: 'GBASE8A', iconKey: 'gbase8a', aliases: ['GBase8a', 'GBase 8a'], icon: { light: `${LEGACY}gbase.svg` } }),
  presentation({ dbType: 'GBASE8S', iconKey: 'gbase8s', aliases: ['GBase8s', 'GBase 8s'], icon: { light: `${LEGACY}gbase.svg` } }),
  presentation({ dbType: 'DB2', iconKey: 'db2', aliases: ['IBM DB2'], icon: { light: `${LEGACY}db2.svg`, dark: `${LEGACY}db2_dark.svg` } }),
  presentation({ dbType: 'INFORMIX', iconKey: 'informix', aliases: ['IBM Informix'], icon: { light: `${LEGACY}informix.svg` } }),
  presentation({ dbType: 'SQLSERVER', iconKey: 'sqlserver', aliases: ['SQL Server', 'SQL_Server', 'MSSQL', 'Microsoft SQL Server'], icon: { light: `${LEGACY}sqlserver.svg` } }),
  presentation({ dbType: 'SQLITE', iconKey: 'sqlite', aliases: ['SQLite'], icon: { light: `${LEGACY}sqlite.svg`, dark: `${LEGACY}sqlite_dark.svg` } }),
  presentation({ dbType: 'H2', iconKey: 'h2', aliases: ['H2 Database'], icon: { light: `${LEGACY}h2.svg`, dark: `${LEGACY}h2_dark.svg` } }),
  presentation({ dbType: 'HIVE', iconKey: 'hive', aliases: ['Apache Hive'], icon: { light: `${LEGACY}hive.svg`, dark: `${LEGACY}hive_dark.svg` } }),
  presentation({ dbType: 'CLICKHOUSE', iconKey: 'clickhouse', aliases: ['ClickHouse'], icon: { light: `${LEGACY}clickhouse.svg` } }),
  presentation({ dbType: 'DORIS', iconKey: 'doris', aliases: ['Apache Doris'], icon: { light: `${LEGACY}doris.svg` } }),
  presentation({ dbType: 'STARROCKS', iconKey: 'starrocks', aliases: ['StarRocks'], icon: { light: `${LEGACY}starrocks.svg` } }),
  presentation({ dbType: 'OCEANBASE', iconKey: 'oceanbase', aliases: ['OceanBase'], icon: { light: `${LEGACY}oceanbase.svg` } }),
  presentation({ dbType: 'OCEANBASE_ORACLE', iconKey: 'oceanbase-oracle', aliases: ['OceanBase Oracle', 'OceanBaseOracle'], icon: { light: `${LEGACY}oceanbase.svg` } }),
  presentation({ dbType: 'TIDB', iconKey: 'tidb', aliases: ['TiDB'], icon: { light: `${LEGACY}tidb.svg` } }),
  presentation({ dbType: 'PRESTO', iconKey: 'presto', aliases: ['Presto'], icon: { light: `${LEGACY}presto.svg`, dark: `${LEGACY}presto_dark.svg` } }),
  presentation({ dbType: 'APACHE_KYLIN', iconKey: 'apache-kylin', aliases: ['Apache Kylin', 'Kylin'], icon: { light: `${LEGACY}kylin.svg` } }),
  presentation({ dbType: 'XUGUDB', iconKey: 'xugudb', aliases: ['xuguDB', 'Xugu', 'Xugu DB'], icon: { light: `${LEGACY}xugudb.svg` } }),
  presentation({ dbType: 'BIGQUERY', iconKey: 'bigquery', aliases: ['BigQuery', 'Google BigQuery'], icon: { light: `${LEGACY}bigquery.svg` } }),
  presentation({ dbType: 'ELASTICSEARCH', iconKey: 'elasticsearch', aliases: ['Elasticsearch'], icon: { light: `${LEGACY}elasticsearch.svg` } }),
  presentation({ dbType: 'TDENGINE', iconKey: 'tdengine', aliases: ['TDengine'], icon: { light: `${LEGACY}tdengine.svg` } }),
  presentation({ dbType: 'MONGODB', iconKey: 'mongodb', aliases: ['MongoDB'], icon: { light: `${LEGACY}mongodb.svg` } }),
  presentation({ dbType: 'MONGODB_NATIVE', iconKey: 'mongodb-native', aliases: ['MongoDB Native', 'MongoDBNative'], icon: { light: `${LEGACY}mongodb.svg` } }),
  presentation({ dbType: 'REDIS', iconKey: 'redis', aliases: ['Redis'], icon: { light: `${LEGACY}redis.svg`, dark: `${LEGACY}redis_dark.svg` } }),
  presentation({ dbType: 'KAFKA', iconKey: 'kafka', aliases: ['Apache Kafka'], icon: { light: `${LEGACY}kafka.svg`, dark: `${LEGACY}kafka_dark.svg` } }),
  presentation({ dbType: 'RABBITMQ', iconKey: 'rabbitmq', aliases: ['RabbitMQ'], icon: { light: `${VENDOR}rabbitmq.svg` } }),
  presentation({ dbType: 'ROCKETMQ', iconKey: 'rocketmq', aliases: ['Apache RocketMQ', 'RocketMQ'], icon: { light: `${VENDOR}rocketmq.svg` } }),
  presentation({ dbType: 'PULSAR', iconKey: 'pulsar', aliases: ['Apache Pulsar', 'Pulsar'], icon: { light: `${VENDOR}pulsar.svg` } }),
  presentation({ dbType: 'ZOOKEEPER', iconKey: 'zookeeper', aliases: ['Apache ZooKeeper', 'ZooKeeper'], icon: { light: `${VENDOR}zookeeper.svg` } }),
  presentation({ dbType: 'DUCKDB', iconKey: 'duckdb', aliases: ['DuckDB'], icon: { light: `${LEGACY}duckdb.svg`, dark: `${LEGACY}duckdb_dark.svg` } }),
  presentation({ dbType: 'IOTDB', iconKey: 'iotdb', aliases: ['Apache IoTDB', 'ApacheIoTDB'], icon: { light: `${VENDOR}iotdb.svg` } }),
  presentation({ dbType: 'CLOUDBERRY', iconKey: 'cloudberry', aliases: ['Apache Cloudberry', 'ApacheCloudberry'], icon: { light: `${VENDOR}cloudberry.svg` } }),
  presentation({ dbType: 'SELECTDB', iconKey: 'selectdb', aliases: ['SelectDB'], icon: { light: `${VENDOR}selectdb.svg` } }),
  presentation({ dbType: 'KWDB', iconKey: 'kwdb', aliases: ['KWDB'], icon: { light: `${VENDOR}kwdb.svg` } }),
  presentation({ dbType: 'GOLDENDB', iconKey: 'goldendb', aliases: ['GoldenDB'], icon: { light: `${VENDOR}goldendb.png` } }),
  presentation({ dbType: 'TDSQL', iconKey: 'tdsql', aliases: ['Tencent TDSQL'], icon: { light: `${VENDOR}tdsql.svg` } }),
  presentation({ dbType: 'POLARDB', iconKey: 'polardb', aliases: ['PolarDB'], icon: { light: `${VENDOR}polardb.webp` } }),
  presentation({ dbType: 'GREATSQL', iconKey: 'greatsql', aliases: ['GreatSQL'], icon: { light: `${VENDOR}greatsql.webp` } }),
  presentation({ dbType: 'QUESTDB', iconKey: 'questdb', aliases: ['QuestDB'], icon: { light: `${VENDOR}questdb.svg` } }),
  presentation({ dbType: 'MANTICORE', iconKey: 'manticore', aliases: ['Manticore Search', 'ManticoreSearch'], icon: { light: `${VENDOR}manticore.png` } }),
  presentation({ dbType: 'TRINO', iconKey: 'trino', aliases: ['Trino'], icon: { light: `${VENDOR}trino.svg` } }),
  presentation({ dbType: 'SPARK', iconKey: 'spark', aliases: ['Apache Spark', 'ApacheSpark', 'Spark SQL'], icon: { light: `${VENDOR}spark.png` } }),
  presentation({ dbType: 'YUGABYTEDB', iconKey: 'yugabytedb', aliases: ['YugabyteDB', 'Yugabyte'], icon: { light: `${VENDOR}yugabytedb.png` } }),
  presentation({ dbType: 'ALLOYDB', iconKey: 'alloydb', aliases: ['AlloyDB', 'Google AlloyDB'], icon: { light: `${LEGACY}postgresql.svg`, dark: `${LEGACY}postgresql_dark.svg` } }),
  presentation({ dbType: 'SINGLESTORE', iconKey: 'singlestore', aliases: ['SingleStore', 'MemSQL'], icon: { light: `${LEGACY}mysql.svg`, dark: `${LEGACY}mysql_dark.svg` } }),
  presentation({ dbType: 'SNOWFLAKE', iconKey: 'snowflake', aliases: ['Snowflake'], icon: { light: `${VENDOR}snowflake.svg` } }),
  presentation({ dbType: 'FIREBIRD', iconKey: 'firebird', aliases: ['Firebird'], icon: { light: `${VENDOR}firebird.svg` } }),
  presentation({ dbType: 'SYBASE', iconKey: 'sybase', aliases: ['Sybase', 'Sybase ASE', 'SAP ASE'], icon: { light: `${VENDOR}sybase.png` } }),
  presentation({ dbType: 'SAP_HANA', iconKey: 'sap-hana', aliases: ['SAP HANA', 'SAPHANA'], icon: { light: `${VENDOR}sap-hana.svg` } }),
  presentation({ dbType: 'VERTICA', iconKey: 'vertica', aliases: ['Vertica'], icon: { light: `${VENDOR}vertica.webp` } }),
  presentation({ dbType: 'TERADATA', iconKey: 'teradata', aliases: ['Teradata'], icon: { light: `${VENDOR}teradata.svg` } }),
  presentation({ dbType: 'EXASOL', iconKey: 'exasol', aliases: ['Exasol'], icon: { light: `${VENDOR}exasol.svg` } }),
  presentation({ dbType: 'HIGHGO', iconKey: 'highgo', aliases: ['HighGo', 'Highgo'], icon: { light: `${VENDOR}highgo.png` } }),
  presentation({ dbType: 'VASTBASE', iconKey: 'vastbase', aliases: ['Vastbase', 'VastBase'], icon: { light: `${VENDOR}vastbase.svg` } }),

  presentation({ dbType: 'CASSANDRA', iconKey: 'cassandra', aliases: ['Apache Cassandra', 'Cassandra'], icon: { light: `${VENDOR}cassandra.svg` } }),
  presentation({ dbType: 'DATABEND', iconKey: 'databend', aliases: ['Databend'], icon: { light: `${VENDOR}databend.svg` } }),
  presentation({ dbType: 'DATABRICKS', iconKey: 'databricks', aliases: ['Databricks'], icon: { light: `${VENDOR}databricks.svg` } }),
  presentation({ dbType: 'YASHANDB', iconKey: 'yashandb', aliases: ['YashanDB'], icon: { light: `${VENDOR}yashandb.png` } }),
  presentation({ dbType: 'IRIS', iconKey: 'iris', aliases: ['InterSystems IRIS', 'IRIS'], icon: { light: `${VENDOR}iris.svg` } }),
  presentation({ dbType: 'ACCESS', iconKey: 'access', aliases: ['Microsoft Access', 'MS Access'], icon: { light: `${VENDOR}access.png` } }),
  presentation({ dbType: 'ATHENA', iconKey: 'athena', aliases: ['Amazon Athena', 'Athena'], icon: { light: `${LEGACY}database.svg` } }),

  // Protocol-compatible aliases reusing the family artwork when no verified vendor asset is available.
  presentation({ dbType: 'TIMESCALEDB', iconKey: 'timescaledb', aliases: ['TimescaleDB', 'Timescale'], icon: { light: `${LEGACY}postgresql.svg`, dark: `${LEGACY}postgresql_dark.svg` } }),
  presentation({ dbType: 'EDB', iconKey: 'edb', aliases: ['EDB Postgres Advanced Server', 'EDB Postgres'], icon: { light: `${LEGACY}postgresql.svg`, dark: `${LEGACY}postgresql_dark.svg` } }),
  presentation({ dbType: 'NEON', iconKey: 'neon', aliases: ['Neon'], icon: { light: `${LEGACY}postgresql.svg`, dark: `${LEGACY}postgresql_dark.svg` } }),
  presentation({ dbType: 'SUPABASE', iconKey: 'supabase', aliases: ['Supabase'], icon: { light: `${LEGACY}postgresql.svg`, dark: `${LEGACY}postgresql_dark.svg` } }),
  presentation({ dbType: 'RISINGWAVE', iconKey: 'risingwave', aliases: ['RisingWave'], icon: { light: `${LEGACY}postgresql.svg`, dark: `${LEGACY}postgresql_dark.svg` } }),
  presentation({ dbType: 'MATERIALIZE', iconKey: 'materialize', aliases: ['Materialize'], icon: { light: `${LEGACY}postgresql.svg`, dark: `${LEGACY}postgresql_dark.svg` } }),
  presentation({ dbType: 'CRATEDB', iconKey: 'cratedb', aliases: ['CrateDB'], icon: { light: `${LEGACY}postgresql.svg`, dark: `${LEGACY}postgresql_dark.svg` } }),
  presentation({ dbType: 'AURORA_POSTGRESQL', iconKey: 'aurora-postgresql', aliases: ['Amazon Aurora PostgreSQL', 'Aurora PostgreSQL'], icon: { light: `${LEGACY}postgresql.svg`, dark: `${LEGACY}postgresql_dark.svg` } }),
  presentation({ dbType: 'PERCONA', iconKey: 'percona', aliases: ['Percona', 'Percona Server', 'Percona Server for MySQL'], icon: { light: `${LEGACY}mysql.svg`, dark: `${LEGACY}mysql_dark.svg` } }),
  presentation({ dbType: 'MATRIXONE', iconKey: 'matrixone', aliases: ['MatrixOne'], icon: { light: `${LEGACY}mysql.svg`, dark: `${LEGACY}mysql_dark.svg` } }),
  presentation({ dbType: 'GREPTIMEDB', iconKey: 'greptimedb', aliases: ['GreptimeDB', 'Greptime'], icon: { light: `${LEGACY}mysql.svg`, dark: `${LEGACY}mysql_dark.svg` } }),
  presentation({ dbType: 'AURORA_MYSQL', iconKey: 'aurora-mysql', aliases: ['Amazon Aurora MySQL', 'Aurora MySQL'], icon: { light: `${LEGACY}mysql.svg`, dark: `${LEGACY}mysql_dark.svg` } }),
  presentation({ dbType: 'AZURE_SQL', iconKey: 'azure-sql', aliases: ['Azure SQL', 'Azure SQL Database'], icon: { light: `${LEGACY}sqlserver.svg` } }),
  presentation({ dbType: 'AZURE_SYNAPSE', iconKey: 'azure-synapse', aliases: ['Azure Synapse', 'Azure Synapse Analytics'], icon: { light: `${LEGACY}sqlserver.svg` } }),
  presentation({ dbType: 'BABELFISH', iconKey: 'babelfish', aliases: ['Babelfish', 'Babelfish for Aurora PostgreSQL'], icon: { light: `${LEGACY}sqlserver.svg` } }),
  presentation({ dbType: 'ORACLE_AUTONOMOUS', iconKey: 'oracle-autonomous', aliases: ['Oracle Autonomous Database', 'Oracle Autonomous'], icon: { light: `${LEGACY}oracle.svg` } }),
  presentation({ dbType: 'SCYLLADB', iconKey: 'scylladb', aliases: ['ScyllaDB', 'Scylla'], icon: { light: `${VENDOR}cassandra.svg` } }),
  presentation({ dbType: 'KYUUBI', iconKey: 'kyuubi', aliases: ['Apache Kyuubi', 'Kyuubi'], icon: { light: `${LEGACY}hive.svg`, dark: `${LEGACY}hive_dark.svg` } }),
  presentation({ dbType: 'STARBURST', iconKey: 'starburst', aliases: ['Starburst', 'Starburst Enterprise'], icon: { light: `${VENDOR}trino.svg` } }),
  presentation({ dbType: 'BYCONITY', iconKey: 'byconity', aliases: ['ByConity'], icon: { light: `${LEGACY}clickhouse.svg` } }),

  presentation({ dbType: 'NEO4J', iconKey: 'neo4j', aliases: ['Neo4j'], icon: { light: `${LEGACY}neo4j.svg` } }),
  presentation({ dbType: 'ORIENTDB', iconKey: 'orientdb', aliases: ['OrientDB'], icon: { light: `${VENDOR}orientdb.png` } }),

  presentation({ dbType: 'QDRANT', iconKey: 'qdrant', aliases: ['Qdrant'], icon: { light: `${VENDOR}qdrant.svg` } }),
  presentation({ dbType: 'MILVUS', iconKey: 'milvus', aliases: ['Milvus'], icon: { light: `${VENDOR}milvus.png` } }),
  presentation({ dbType: 'WEAVIATE', iconKey: 'weaviate', aliases: ['Weaviate'], icon: { light: `${VENDOR}weaviate.svg` } }),
  presentation({ dbType: 'CHROMA', iconKey: 'chroma', aliases: ['ChromaDB', 'Chroma'], icon: { light: `${VENDOR}chromadb.svg` } }),

  presentation({ dbType: 'ARANGODB', iconKey: 'arangodb', aliases: ['ArangoDB'], icon: { light: `${LEGACY}arangodb.svg` } }),
])

export const GENERIC_DATABASE_PRESENTATION: DatabasePresentation = presentation({
  dbType: 'DATABASE',
  iconKey: 'database',
  aliases: ['Database', 'Generic Database'],
  icon: { light: `${LEGACY}database.svg` },
})

/** Normalizes backend names, display labels and punctuation-heavy aliases to one lookup form. */
export function normalizeDatabasePresentationKey(value?: string | null): string {
  return String(value ?? '').trim().toUpperCase().replace(/[^A-Z0-9]+/g, '')
}

/** Normalizes a stable icon key without coupling it to a display label. */
export function normalizeDatabaseIconKey(value?: string | null): string {
  return String(value ?? '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

const PRESENTATION_BY_ALIAS = new Map<string, DatabasePresentation>()
const PRESENTATION_BY_ICON_KEY = new Map<string, DatabasePresentation>()

for (const item of [...DATABASE_PRESENTATIONS, GENERIC_DATABASE_PRESENTATION]) {
  PRESENTATION_BY_ICON_KEY.set(normalizeDatabaseIconKey(item.iconKey), item)
  for (const alias of [item.dbType, ...item.aliases]) {
    PRESENTATION_BY_ALIAS.set(normalizeDatabasePresentationKey(alias), item)
  }
}

/**
 * Resolves a presentation by a stable icon key first, then by backend/display-name aliases.
 * Unknown values deliberately resolve to the generic database artwork.
 */
export function resolveDatabasePresentation(
  dbType?: string | null,
  iconKey?: string | null,
): DatabasePresentation {
  const stableKey = normalizeDatabaseIconKey(iconKey)
  if (stableKey) {
    const byIconKey = PRESENTATION_BY_ICON_KEY.get(stableKey)
      ?? PRESENTATION_BY_ALIAS.get(normalizeDatabasePresentationKey(iconKey))
    if (byIconKey) return byIconKey
  }

  const aliasKey = normalizeDatabasePresentationKey(dbType)
  return PRESENTATION_BY_ALIAS.get(aliasKey) ?? GENERIC_DATABASE_PRESENTATION
}

export const getDatabasePresentation = resolveDatabasePresentation

export function resolveDatabaseIconKey(dbType?: string | null, iconKey?: string | null): string {
  return resolveDatabasePresentation(dbType, iconKey).iconKey
}

export function resolveDatabaseIconAsset(
  item: DatabasePresentation,
  theme: DatabaseIconTheme,
): string {
  return theme === 'dark' && item.icon.dark ? item.icon.dark : item.icon.light
}

export function resolveDatabasePrimaryCategory(
  dbType?: string | null,
  iconKey?: string | null,
): DatabasePrimaryCategory {
  return resolveDatabasePresentation(dbType, iconKey).primaryCategory
}

export function resolveDatabaseFacets(
  dbType?: string | null,
  iconKey?: string | null,
): readonly DatabaseFacet[] {
  return resolveDatabasePresentation(dbType, iconKey).facets
}

export function hasDatabaseFacet(
  dbType: string | null | undefined,
  facet: DatabaseFacet,
  iconKey?: string | null,
): boolean {
  return resolveDatabaseFacets(dbType, iconKey).includes(facet)
}

export function getDatabasePrimaryCategoryLabel(category: DatabasePrimaryCategory): string {
  return DATABASE_PRIMARY_CATEGORY_LABELS[category]
}

export function getDatabasePrimaryCategoryOrder(category: DatabasePrimaryCategory): number {
  return DATABASE_PRIMARY_CATEGORY_ORDER.indexOf(category)
}

export interface DatabasePresentationGroup {
  readonly primaryCategory: DatabasePrimaryCategory
  readonly label: string
  readonly order: number
  readonly items: readonly DatabasePresentation[]
}

/** Groups entries by their mutually exclusive category in stable display order. */
export function groupDatabasePresentations(
  items: readonly DatabasePresentation[] = DATABASE_PRESENTATIONS,
): readonly DatabasePresentationGroup[] {
  const itemsByCategory = new Map<DatabasePrimaryCategory, DatabasePresentation[]>()
  for (const item of items) {
    const group = itemsByCategory.get(item.primaryCategory) ?? []
    group.push(item)
    itemsByCategory.set(item.primaryCategory, group)
  }

  return Object.freeze(DATABASE_PRIMARY_CATEGORY_ORDER.flatMap((primaryCategory, order) => {
    const groupedItems = itemsByCategory.get(primaryCategory)
    if (!groupedItems?.length) return []
    return [Object.freeze({
      primaryCategory,
      label: getDatabasePrimaryCategoryLabel(primaryCategory),
      order,
      items: Object.freeze([...groupedItems]),
    })]
  }))
}

export type DatabaseTypeIdentity = string | { readonly name: string }

export interface DatabasePresentationCatalogValidation {
  readonly complete: boolean
  readonly missingDbTypes: readonly string[]
  readonly duplicateDbTypes: readonly string[]
  readonly unclassifiedDbTypes: readonly string[]
  readonly invalidFacetDbTypes: readonly string[]
}

function databaseTypeName(value: DatabaseTypeIdentity): string {
  return normalizeDatabasePresentationKey(typeof value === 'string' ? value : value.name)
}

/** Pure completeness check suitable for validating the live /db-types response. */
export function validateDatabasePresentationCatalog(
  dbTypes: readonly DatabaseTypeIdentity[],
  presentations: readonly DatabasePresentation[] = DATABASE_PRESENTATIONS,
): DatabasePresentationCatalogValidation {
  const requiredDbTypes = [...new Set(dbTypes.map(databaseTypeName).filter(Boolean))]
  const counts = new Map<string, number>()
  for (const item of presentations) {
    const dbType = databaseTypeName(item.dbType)
    counts.set(dbType, (counts.get(dbType) ?? 0) + 1)
  }

  const missingDbTypes = requiredDbTypes.filter(dbType => !counts.has(dbType))
  const duplicateDbTypes = [...counts.entries()]
    .filter(([, count]) => count > 1)
    .map(([dbType]) => dbType)
  const unclassifiedDbTypes = requiredDbTypes.filter(dbType => !PRIMARY_CATEGORY_BY_DB_TYPE.has(dbType))
  const validFacets = new Set<DatabaseFacet>(DATABASE_FACET_ORDER)
  const invalidFacetDbTypes = presentations
    .filter(item => item.facets.length !== new Set(item.facets).size
      || item.facets.some(facet => !validFacets.has(facet)))
    .map(item => item.dbType)

  return Object.freeze({
    complete: missingDbTypes.length === 0
      && duplicateDbTypes.length === 0
      && unclassifiedDbTypes.length === 0
      && invalidFacetDbTypes.length === 0,
    missingDbTypes: Object.freeze(missingDbTypes),
    duplicateDbTypes: Object.freeze(duplicateDbTypes),
    unclassifiedDbTypes: Object.freeze(unclassifiedDbTypes),
    invalidFacetDbTypes: Object.freeze(invalidFacetDbTypes),
  })
}

export function isDatabasePresentationCatalogComplete(
  dbTypes: readonly DatabaseTypeIdentity[],
  presentations: readonly DatabasePresentation[] = DATABASE_PRESENTATIONS,
): boolean {
  return validateDatabasePresentationCatalog(dbTypes, presentations).complete
}
