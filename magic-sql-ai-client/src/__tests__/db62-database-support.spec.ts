import { describe, expect, it } from 'vitest'
import { getSchemaStrategy } from '../utils/dbSchemaStrategy'
import { getDbCategory } from '../utils/dbColumnTypes'
import { resolveSqlDialect } from '../utils/workbench/sqlDialect'
import { sqlLanguageForDbType } from '../utils/sqlLanguageHelper'
import { resolveSplitDialect } from '../utils/workbench/sqlScriptSplitter'
import {
  isMySQLFamily,
  isPostgreSQLFamily,
  isSQLServerFamily,
  needsUpperCaseIdentifier,
  usesDoubleQuotes,
  usesSquareBrackets,
} from '../utils/dbTypeNormalizer'
import { q } from '../utils/ddlGenerator'
import { isWorkbenchResultReadOnlyDbType } from '../utils/workbenchHelpers'

/**
 * The backend DbTypeEnum is the single source of truth. These names are the enum entries as the
 * /api/db-types payload spells them, so a type added to the backend without frontend wiring shows
 * up here as a concrete failure rather than a silent MySQL fallback at runtime.
 */
const BACKEND_DB_TYPES = [
  'MYSQL', 'MARIADB', 'POSTGRESQL', 'GREENPLUM', 'OPENGAUSS', 'KINGBASE', 'KINGBASE_ES',
  'GAUSSDB', 'SUNDB', 'COCKROACHDB', 'REDSHIFT', 'ORACLE', 'DM', 'GBASE8A', 'GBASE8S',
  'DB2', 'INFORMIX', 'SQLSERVER', 'SQLITE', 'H2', 'HIVE', 'CLICKHOUSE', 'DORIS', 'STARROCKS',
  'OCEANBASE', 'OCEANBASE_ORACLE', 'TIDB', 'PRESTO', 'APACHE_KYLIN', 'XUGUDB', 'BIGQUERY',
  'ELASTICSEARCH', 'TDENGINE', 'MONGODB', 'MONGODB_NATIVE', 'REDIS', 'KAFKA', 'DUCKDB',
  'IOTDB', 'CLOUDBERRY', 'SELECTDB', 'KWDB', 'GOLDENDB', 'TDSQL', 'POLARDB', 'GREATSQL',
  'QUESTDB', 'MANTICORE', 'TRINO', 'SPARK',
  'YUGABYTEDB', 'ALLOYDB', 'SINGLESTORE', 'SNOWFLAKE', 'FIREBIRD', 'SYBASE', 'SAP_HANA',
  'VERTICA', 'TERADATA', 'EXASOL', 'HIGHGO', 'VASTBASE',
  'NEO4J', 'ORIENTDB', 'CASSANDRA', 'DATABEND', 'DATABRICKS', 'YASHANDB', 'IRIS', 'ACCESS', 'ATHENA',
  // Protocol-compatible aliases batch (2026-08-18): 62 → 82.
  'TIMESCALEDB', 'EDB', 'NEON', 'SUPABASE', 'RISINGWAVE', 'MATERIALIZE', 'CRATEDB',
  'AURORA_POSTGRESQL', 'PERCONA', 'MATRIXONE', 'GREPTIMEDB', 'AURORA_MYSQL',
  'AZURE_SQL', 'AZURE_SYNAPSE', 'BABELFISH', 'ORACLE_AUTONOMOUS',
  'SCYLLADB', 'KYUUBI', 'STARBURST', 'BYCONITY',
  'ZOOKEEPER', 'RABBITMQ', 'ROCKETMQ', 'PULSAR', 'QDRANT', 'MILVUS', 'WEAVIATE', 'CHROMA',
] as const

/** Non-SQL data sources deliberately opt out of dialect/column-type resolution. */
const NON_SQL_TYPES = new Set(['MONGODB', 'MONGODB_NATIVE', 'REDIS', 'KAFKA', 'ELASTICSEARCH', 'NEO4J',
  'ZOOKEEPER', 'RABBITMQ', 'ROCKETMQ', 'PULSAR', 'QDRANT', 'MILVUS', 'WEAVIATE', 'CHROMA'])

/** Types the backend enum marks CATALOG_THEN_SCHEMA / SCHEMA_ONLY / FLAT. */
const EXPECTED_STRATEGY: Record<string, string> = {
  YUGABYTEDB: 'CATALOG_THEN_SCHEMA',
  ALLOYDB: 'CATALOG_THEN_SCHEMA',
  SINGLESTORE: 'CATALOG_THEN_SCHEMA',
  SNOWFLAKE: 'CATALOG_THEN_SCHEMA',
  SYBASE: 'CATALOG_THEN_SCHEMA',
  SAP_HANA: 'SCHEMA_ONLY',
  FIREBIRD: 'SCHEMA_ONLY',
  VERTICA: 'CATALOG_THEN_SCHEMA',
  HIGHGO: 'CATALOG_THEN_SCHEMA',
  VASTBASE: 'CATALOG_THEN_SCHEMA',
  TERADATA: 'SCHEMA_ONLY',
  EXASOL: 'SCHEMA_ONLY',
}

describe('database support coverage', () => {
  it('registers every backend database type exactly once', () => {
    expect(BACKEND_DB_TYPES).toHaveLength(99)
    expect(new Set(BACKEND_DB_TYPES).size).toBe(99)
  })

  it('resolves a schema strategy for every type', () => {
    for (const dbType of BACKEND_DB_TYPES) {
        expect(['CATALOG_ONLY', 'CATALOG_THEN_SCHEMA', 'SCHEMA_ONLY', 'FLAT'])
        .toContain(getSchemaStrategy(dbType))
    }
  })

  it('matches the backend schema strategy for the newly added types', () => {
    for (const [dbType, strategy] of Object.entries(EXPECTED_STRATEGY)) {
      expect(getSchemaStrategy(dbType), dbType).toBe(strategy)
    }
  })

  it('resolves a SQL dialect for every SQL type', () => {
    for (const dbType of BACKEND_DB_TYPES) {
      const dialect = resolveSqlDialect(dbType)
      if (NON_SQL_TYPES.has(dbType)) {
        expect(dialect, dbType).toBeNull()
      } else {
        expect(dialect, dbType).toBeTruthy()
      }
    }
  })

  it('gives every SQL type a column-type list that is not a silent MySQL fallback', () => {
    const mysqlTypes = getDbCategory('MYSQL').types
    // GBase 8a implements MySQL syntax and shares the list through an explicit entry, not a
    // fallback; getDbCategory returns MySQL types for anything unmapped, which is the bug this
    // test exists to catch.
    const intentionalMysqlTypeSharing = new Set(['GBASE8A', 'GBASE'])

    for (const dbType of BACKEND_DB_TYPES) {
      const category = getDbCategory(dbType)
      expect(category.types.length, dbType).toBeGreaterThan(0)
      if (isMySQLFamily(dbType) || NON_SQL_TYPES.has(dbType)) continue
      if (intentionalMysqlTypeSharing.has(dbType)) continue
      const isMysqlList = category.types === mysqlTypes
      expect(isMysqlList, `${dbType} silently fell back to MySQL column types`).toBe(false)
    }
  })

  it('resolves a formatter language and split dialect for every type', () => {
    for (const dbType of BACKEND_DB_TYPES) {
      expect(sqlLanguageForDbType(dbType), dbType).toBeTruthy()
      if (NON_SQL_TYPES.has(dbType)) continue
      expect(resolveSplitDialect(dbType).dbType, dbType).toBe(dbType.toUpperCase())
    }
  })

  it('places the new types in the right identifier-quoting family', () => {
    expect(isPostgreSQLFamily('YUGABYTEDB')).toBe(true)
    expect(isPostgreSQLFamily('ALLOYDB')).toBe(true)
    expect(isMySQLFamily('SINGLESTORE')).toBe(true)
    expect(isSQLServerFamily('SYBASE')).toBe(true)
    // HighGo and Vastbase are PostgreSQL forks.
    expect(isPostgreSQLFamily('HIGHGO')).toBe(true)
    expect(isPostgreSQLFamily('VASTBASE')).toBe(true)

    expect(usesSquareBrackets('SYBASE')).toBe(true)
    expect(q('My Col', 'SYBASE')).toBe('[My Col]')

    for (const dbType of ['SNOWFLAKE', 'SAP_HANA', 'FIREBIRD', 'TERADATA', 'EXASOL']) {
      expect(usesDoubleQuotes(dbType), dbType).toBe(true)
      expect(needsUpperCaseIdentifier(dbType), dbType).toBe(true)
      expect(q('col', dbType), dbType).toBe('"COL"')
    }

    // Vertica folds unquoted identifiers to lower case, so it must not be upper-cased.
    expect(usesDoubleQuotes('VERTICA')).toBe(true)
    expect(needsUpperCaseIdentifier('VERTICA')).toBe(false)
    expect(q('col', 'VERTICA')).toBe('"col"')

    expect(q('col', 'YUGABYTEDB')).toBe('"col"')
    expect(q('col', 'HIGHGO')).toBe('"col"')
    expect(q('col', 'SINGLESTORE')).toBe('`col`')
  })

  it('keeps unverified engine families read-only, matching the backend manifest', () => {
    const unverified = ['SNOWFLAKE', 'SAP_HANA', 'FIREBIRD', 'SYBASE',
      'VERTICA', 'TERADATA', 'EXASOL', 'HIGHGO', 'VASTBASE']
    for (const dbType of unverified) {
      expect(isWorkbenchResultReadOnlyDbType(dbType), dbType).toBe(true)
    }
    // Types with a verified live handshake stay editable.
    expect(isWorkbenchResultReadOnlyDbType('MYSQL')).toBe(false)
    expect(isWorkbenchResultReadOnlyDbType('YUGABYTEDB')).toBe(false)
  })

  it('routes SingleStore through the MySQL DELIMITER protocol', () => {
    const dialect = resolveSplitDialect('SINGLESTORE')
    expect(dialect.delimiterDirectives).toBe(true)
    expect(dialect.mysqlFamily).toBe(true)
    expect(dialect.backtickIdentifiers).toBe(true)
  })

  it('routes Yugabyte and AlloyDB through the PostgreSQL dollar-quote scanner', () => {
    for (const dbType of ['YUGABYTEDB', 'ALLOYDB', 'HIGHGO', 'VASTBASE']) {
      expect(resolveSplitDialect(dbType).postgresFamily, dbType).toBe(true)
    }
  })

  it('routes Sybase ASE through the GO batch scanner', () => {
    expect(resolveSplitDialect('SYBASE').goBatchFamily).toBe(true)
  })
})
