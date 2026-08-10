import { describe, it, expect } from 'vitest'
import { getDbCategory, getColumnTypeOptions, getDefaultPrimaryKeyType } from '../../src/utils/dbColumnTypes'

// ─── getDbCategory ──────────────────────────────────────────────

describe('getDbCategory', () => {
  it('returns MYSQL category for MYSQL', () => {
    const cat = getDbCategory('MYSQL')
    expect(cat.label).toBe('MySQL')
    expect(cat.types).toContain('VARCHAR')
    expect(cat.types).toContain('INT')
  })

  it('returns PG category for POSTGRESQL', () => {
    const cat = getDbCategory('POSTGRESQL')
    expect(cat.label).toBe('PostgreSQL')
    expect(cat.types).toContain('JSONB')
    expect(cat.types).toContain('UUID')
  })

  it('returns ORACLE category for ORACLE', () => {
    const cat = getDbCategory('ORACLE')
    expect(cat.label).toBe('Oracle')
    expect(cat.types).toContain('VARCHAR2')
    expect(cat.types).toContain('NUMBER')
  })

  it('returns SQLSERVER category', () => {
    const cat = getDbCategory('SQLSERVER')
    expect(cat.label).toBe('SQL Server')
    expect(cat.types).toContain('UNIQUEIDENTIFIER')
  })

  it('returns SQLITE category', () => {
    const cat = getDbCategory('SQLITE')
    expect(cat.label).toBe('SQLite')
    expect(cat.hasSize('VARCHAR')).toBe(false)
    expect(cat.hasPrecision('DECIMAL')).toBe(false)
  })

  it('defaults to MYSQL for unknown db', () => {
    const cat = getDbCategory('UNKNOWN_DB')
    expect(cat.label).toBe('MySQL')
  })

  it('is case-insensitive', () => {
    expect(getDbCategory('mysql').label).toBe('MySQL')
    expect(getDbCategory('postgresql').label).toBe('PostgreSQL')
  })

  it('maps MARIADB to MySQL types', () => {
    expect(getDbCategory('MARIADB').label).toBe('MariaDB')
    expect(getDbCategory('MARIADB').types).toEqual(getDbCategory('MYSQL').types)
  })

  it('maps DUCKDB with extra types', () => {
    const cat = getDbCategory('DUCKDB')
    expect(cat.types).toContain('MAP')
    expect(cat.types).toContain('STRUCT')
  })

  // hasSize / hasPrecision
  it('hasSize returns true for VARCHAR', () => {
    expect(getDbCategory('MYSQL').hasSize('VARCHAR')).toBe(true)
  })

  it('hasSize returns false for TEXT', () => {
    expect(getDbCategory('MYSQL').hasSize('TEXT')).toBe(false)
  })

  it('hasPrecision returns true for DECIMAL', () => {
    expect(getDbCategory('MYSQL').hasPrecision('DECIMAL')).toBe(true)
  })

  it('hasPrecision returns false for VARCHAR', () => {
    expect(getDbCategory('MYSQL').hasPrecision('VARCHAR')).toBe(false)
  })

  it('SQLite hasSize always returns false', () => {
    expect(getDbCategory('SQLITE').hasSize('VARCHAR')).toBe(false)
  })
})

// ─── getColumnTypeOptions ───────────────────────────────────────

describe('getColumnTypeOptions', () => {
  it('returns array of type strings for MYSQL', () => {
    const opts = getColumnTypeOptions('MYSQL')
    expect(Array.isArray(opts)).toBe(true)
    expect(opts.length).toBeGreaterThan(10)
    expect(opts).toContain('INT')
    expect(opts).toContain('VARCHAR')
  })

  it('returns different types for different DBs', () => {
    const mysql = getColumnTypeOptions('MYSQL')
    const pg = getColumnTypeOptions('POSTGRESQL')
    expect(mysql).not.toEqual(pg)
  })

  it('maps DM to Oracle types', () => {
    expect(getColumnTypeOptions('DM')).toContain('VARCHAR2')
    expect(getColumnTypeOptions('DM')).toContain('NUMBER')
  })

  it('returns DB2-specific types', () => {
    expect(getColumnTypeOptions('DB2')).toContain('VARGRAPHIC')
    expect(getColumnTypeOptions('DB2')).toContain('DBCLOB')
  })

  it('returns Informix-specific types', () => {
    expect(getColumnTypeOptions('INFORMIX')).toContain('LVARCHAR')
    expect(getColumnTypeOptions('INFORMIX')).toContain('MONEY')
  })

  it('maps GBase 8a to MySQL types and GBase 8s to Informix types', () => {
    expect(getColumnTypeOptions('GBASE8A')).toEqual(getColumnTypeOptions('MYSQL'))
    expect(getColumnTypeOptions('GBASE8S')).toEqual(getColumnTypeOptions('INFORMIX'))
  })

  it('returns ClickHouse-specific types', () => {
    expect(getColumnTypeOptions('CLICKHOUSE')).toContain('Int64')
    expect(getColumnTypeOptions('CLICKHOUSE')).toContain('String')
    expect(getDbCategory('CLICKHOUSE').hasSize('FixedString')).toBe(true)
    expect(getDbCategory('CLICKHOUSE').hasSize('String')).toBe(false)
    expect(getDbCategory('CLICKHOUSE').hasPrecision('Decimal')).toBe(true)
    expect(getDbCategory('CLICKHOUSE').hasPrecision('Int64')).toBe(false)
  })

  it('returns Hive-specific types', () => {
    expect(getColumnTypeOptions('HIVE')).toContain('STRING')
    expect(getColumnTypeOptions('HIVE')).toContain('UNIONTYPE')
  })

  it('returns Presto and Trino types', () => {
    expect(getColumnTypeOptions('PRESTO')).toContain('IPADDRESS')
    expect(getColumnTypeOptions('TRINO')).toContain('ROW')
  })

  it('returns BigQuery-specific types', () => {
    expect(getColumnTypeOptions('BIGQUERY')).toContain('BIGNUMERIC')
    expect(getDbCategory('BIGQUERY').hasPrecision('BIGNUMERIC')).toBe(true)
    expect(getDbCategory('BIGQUERY').hasPrecision('STRING')).toBe(false)
  })

  it('returns TDengine-specific types', () => {
    expect(getColumnTypeOptions('TDENGINE')).toContain('NCHAR')
    expect(getColumnTypeOptions('TDENGINE')).toContain('TIMESTAMP')
  })

  it('returns XuguDB-specific types', () => {
    expect(getColumnTypeOptions('XUGUDB')).toContain('VARCHAR2')
    expect(getColumnTypeOptions('XUGUDB')).toContain('TIMESTAMPTZ')
  })
})

// ─── getDefaultPrimaryKeyType ───────────────────────────────────

describe('getDefaultPrimaryKeyType', () => {
  it('returns BIGINT for most databases', () => {
    expect(getDefaultPrimaryKeyType('MYSQL')).toBe('BIGINT')
    expect(getDefaultPrimaryKeyType('POSTGRESQL')).toBe('BIGINT')
    expect(getDefaultPrimaryKeyType('DB2')).toBe('BIGINT')
  })

  it('returns INTEGER for SQLite', () => {
    expect(getDefaultPrimaryKeyType('SQLITE')).toBe('INTEGER')
  })

  it('returns Int64 for ClickHouse', () => {
    expect(getDefaultPrimaryKeyType('CLICKHOUSE')).toBe('Int64')
  })

  it('returns INT64 for BigQuery', () => {
    expect(getDefaultPrimaryKeyType('BIGQUERY')).toBe('INT64')
  })

  it('returns NUMBER for Oracle-family databases', () => {
    expect(getDefaultPrimaryKeyType('ORACLE')).toBe('NUMBER')
    expect(getDefaultPrimaryKeyType('DM')).toBe('NUMBER')
    expect(getDefaultPrimaryKeyType('OCEANBASE_ORACLE')).toBe('NUMBER')
    expect(getDefaultPrimaryKeyType('XUGUDB')).toBe('NUMBER')
  })
})
