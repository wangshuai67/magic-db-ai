import { describe, expect, it } from 'vitest'
import {
  DATABASE_PRESENTATIONS,
  DATABASE_PRIMARY_CATEGORY_ORDER,
  GENERIC_DATABASE_PRESENTATION,
  getDatabasePrimaryCategoryLabel,
  getDatabasePrimaryCategoryOrder,
  groupDatabasePresentations,
  hasDatabaseFacet,
  isDatabasePresentationCatalogComplete,
  normalizeDatabaseIconKey,
  normalizeDatabasePresentationKey,
  resolveDatabaseFacets,
  resolveDatabaseIconAsset,
  resolveDatabaseIconKey,
  resolveDatabasePresentation,
  resolveDatabasePrimaryCategory,
  validateDatabasePresentationCatalog,
} from '../catalog/databasePresentation'

const BACKEND_DB_TYPES = [
  'MYSQL', 'MARIADB', 'POSTGRESQL', 'GREENPLUM', 'OPENGAUSS', 'KINGBASE', 'KINGBASE_ES',
  'GAUSSDB', 'SUNDB', 'COCKROACHDB', 'REDSHIFT', 'ORACLE', 'DM', 'GBASE8A', 'GBASE8S',
  'DB2', 'INFORMIX', 'SQLSERVER', 'SQLITE', 'H2', 'HIVE', 'CLICKHOUSE', 'DORIS', 'STARROCKS',
  'OCEANBASE', 'OCEANBASE_ORACLE', 'TIDB', 'PRESTO', 'APACHE_KYLIN', 'XUGUDB', 'BIGQUERY',
  'ELASTICSEARCH', 'TDENGINE', 'MONGODB_NATIVE', 'REDIS', 'KAFKA', 'DUCKDB',
  'IOTDB', 'CLOUDBERRY', 'SELECTDB', 'KWDB', 'GOLDENDB', 'TDSQL', 'POLARDB', 'GREATSQL',
  'QUESTDB', 'MANTICORE', 'TRINO', 'SPARK', 'YUGABYTEDB', 'ALLOYDB', 'SINGLESTORE',
  'SNOWFLAKE', 'FIREBIRD', 'SYBASE', 'SAP_HANA', 'VERTICA', 'TERADATA', 'EXASOL', 'HIGHGO',
  'VASTBASE', 'NEO4J', 'ORIENTDB', 'CASSANDRA', 'DATABEND', 'DATABRICKS', 'YASHANDB', 'IRIS',
  'ACCESS', 'ATHENA', 'TIMESCALEDB', 'EDB', 'NEON', 'SUPABASE', 'RISINGWAVE', 'MATERIALIZE',
  'CRATEDB', 'AURORA_POSTGRESQL', 'PERCONA', 'MATRIXONE', 'GREPTIMEDB', 'AURORA_MYSQL',
  'AZURE_SQL', 'AZURE_SYNAPSE', 'BABELFISH', 'ORACLE_AUTONOMOUS', 'SCYLLADB', 'KYUUBI',
  'STARBURST', 'BYCONITY', 'ZOOKEEPER', 'RABBITMQ', 'ROCKETMQ', 'PULSAR', 'QDRANT', 'MILVUS',
  'WEAVIATE', 'CHROMA',
] as const

describe('database presentation catalog', () => {
  it('provides a non-generic stable icon identity for all 98 public canonical database types', () => {
    expect(BACKEND_DB_TYPES).toHaveLength(98)

    for (const dbType of BACKEND_DB_TYPES) {
      const item = resolveDatabasePresentation(dbType)
      expect(item, dbType).not.toBe(GENERIC_DATABASE_PRESENTATION)
      expect(item.dbType, dbType).toBe(dbType)
      expect(item.iconKey, dbType).not.toBe('database')
      expect(item.icon.light, dbType).toMatch(/^(db|database)\/.+\.(svg|png|webp)$/)
    }
  })

  it.each([
    ['SQL Server', 'SQLSERVER', 'sqlserver'],
    ['MSSQL', 'SQLSERVER', 'sqlserver'],
    ['Kingbase ES', 'KINGBASE_ES', 'kingbase-es'],
    ['Apache IoTDB', 'IOTDB', 'iotdb'],
    ['Manticore Search', 'MANTICORE', 'manticore'],
    ['Sybase ASE', 'SYBASE', 'sybase'],
    ['SAP HANA', 'SAP_HANA', 'sap-hana'],
    ['MONGODB', 'MONGODB_NATIVE', 'mongodb'],
    ['MongoDB', 'MONGODB_NATIVE', 'mongodb'],
    ['MONGODB_NATIVE', 'MONGODB_NATIVE', 'mongodb'],
    ['MongoDB Native', 'MONGODB_NATIVE', 'mongodb'],
    ['MongoDBNative', 'MONGODB_NATIVE', 'mongodb'],
  ])('resolves alias %s to %s', (alias, dbType, iconKey) => {
    const item = resolveDatabasePresentation(alias)

    expect(item.dbType).toBe(dbType)
    expect(item.iconKey).toBe(iconKey)
  })

  it('lets a stable iconKey override a localized or stale display label', () => {
    const item = resolveDatabasePresentation('旧展示名', 'yugabyte_db')

    expect(item.dbType).toBe('YUGABYTEDB')
    expect(resolveDatabaseIconKey('旧展示名', 'yugabyte_db')).toBe('yugabytedb')
  })

  it('normalizes aliases and stable keys independently', () => {
    expect(normalizeDatabasePresentationKey(' OceanBase_Oracle ')).toBe('OCEANBASEORACLE')
    expect(normalizeDatabaseIconKey(' SAP_HANA ')).toBe('sap-hana')
  })

  it('selects a dark asset when present and otherwise keeps the light asset', () => {
    const mysql = resolveDatabasePresentation('mysql')
    const sybase = resolveDatabasePresentation('sybase')

    expect(resolveDatabaseIconAsset(mysql, 'dark')).toBe('db/mysql_dark.svg')
    expect(resolveDatabaseIconAsset(sybase, 'dark')).toBe('database/sybase.png')
  })

  it('falls back to the generic database presentation for unknown values', () => {
    expect(resolveDatabasePresentation('future-db')).toBe(GENERIC_DATABASE_PRESENTATION)
  })

  it.each([
    ['MYSQL', 'relational'],
    ['CLICKHOUSE', 'analytics'],
    ['SQLITE', 'embedded'],
    ['MongoDB Native', 'document-search'],
    ['IOTDB', 'timeseries'],
    ['KAFKA', 'mq'],
    ['NEO4J', 'graph'],
    ['REDIS', 'other'],
  ])('resolves %s to the mutually exclusive %s primary category', (dbType, category) => {
    const item = resolveDatabasePresentation(dbType)

    expect(item.primaryCategory).toBe(category)
    expect(resolveDatabasePrimaryCategory(dbType)).toBe(category)
    expect(DATABASE_PRIMARY_CATEGORY_ORDER).toContain(category)
  })

  it('resolves ordered overlapping facets without changing the primary category', () => {
    expect(resolveDatabaseFacets('PolarDB')).toEqual(['domestic', 'commercial', 'cloud'])
    expect(resolveDatabaseFacets('TiDB')).toEqual(['domestic', 'promoted'])
    expect(hasDatabaseFacet('MySQL', 'promoted')).toBe(true)
    expect(hasDatabaseFacet('MySQL', 'domestic')).toBe(false)
    expect(resolveDatabasePrimaryCategory('PolarDB')).toBe('relational')
  })

  it('groups presentations with stable labels and order', () => {
    const groups = groupDatabasePresentations()

    expect(groups.map(group => group.primaryCategory)).toEqual(DATABASE_PRIMARY_CATEGORY_ORDER)
    expect(groups.map(group => group.order)).toEqual(DATABASE_PRIMARY_CATEGORY_ORDER.map((_, index) => index))
    expect(groups.map(group => group.label)).toEqual(
      DATABASE_PRIMARY_CATEGORY_ORDER.map(getDatabasePrimaryCategoryLabel),
    )
    expect(getDatabasePrimaryCategoryOrder('timeseries')).toBe(4)
    expect(groups.flatMap(group => group.items)).toHaveLength(DATABASE_PRESENTATIONS.length)
    expect(new Set(groups.flatMap(group => group.items.map(item => item.dbType))).size)
      .toBe(DATABASE_PRESENTATIONS.length)
  })

  it('validates all 98 public canonical identities and reports concrete completeness failures', () => {
    const complete = validateDatabasePresentationCatalog(BACKEND_DB_TYPES.map(name => ({ name })))
    expect(complete).toEqual({
      complete: true,
      missingDbTypes: [],
      duplicateDbTypes: [],
      unclassifiedDbTypes: [],
      invalidFacetDbTypes: [],
    })
    expect(isDatabasePresentationCatalogComplete(BACKEND_DB_TYPES)).toBe(true)

    const invalid = validateDatabasePresentationCatalog(
      [...BACKEND_DB_TYPES, 'future-db'],
      [...DATABASE_PRESENTATIONS, DATABASE_PRESENTATIONS[0]],
    )
    expect(invalid.complete).toBe(false)
    expect(invalid.missingDbTypes).toEqual(['FUTUREDB'])
    expect(invalid.duplicateDbTypes).toEqual(['MYSQL'])
    expect(invalid.unclassifiedDbTypes).toEqual(['FUTUREDB'])
  })

  it('retains planned ArangoDB artwork without claiming backend capability support', () => {
    const arangodb = DATABASE_PRESENTATIONS.find(item => item.dbType === 'ARANGODB')

    expect(arangodb?.iconKey).toBe('arangodb')
    expect(arangodb?.primaryCategory).toBe('graph')
    expect(BACKEND_DB_TYPES).not.toContain('ARANGODB' as never)
  })
})
