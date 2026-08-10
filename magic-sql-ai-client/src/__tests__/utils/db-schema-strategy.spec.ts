import { describe, it, expect } from 'vitest'
import {
  getSchemaStrategy,
  needsSchemaSelector,
  needsDatabaseSelector,
  qualifiedNameParts
} from '../../utils/dbSchemaStrategy'
import { qualifyTableRef } from '../../utils/dmlGenerator'

describe('getSchemaStrategy', () => {
  it('MySQL 系为 CATALOG_ONLY', () => {
    for (const t of ['MYSQL', 'mysql', 'MARIADB', 'TIDB', 'CLICKHOUSE', 'DORIS', 'STARROCKS']) {
      expect(getSchemaStrategy(t)).toBe('CATALOG_ONLY')
    }
  })

  it('PG / SQLServer 系为 CATALOG_THEN_SCHEMA', () => {
    for (const t of ['POSTGRESQL', 'SQLSERVER', 'GREENPLUM', 'OPENGAUSS', 'DB2', 'H2', 'REDSHIFT']) {
      expect(getSchemaStrategy(t)).toBe('CATALOG_THEN_SCHEMA')
    }
  })

  it('Oracle 系为 SCHEMA_ONLY', () => {
    for (const t of ['ORACLE', 'DM', 'GBASE8S', 'INFORMIX', 'XUGUDB']) {
      expect(getSchemaStrategy(t)).toBe('SCHEMA_ONLY')
    }
  })

  it('SQLite / DuckDB / Kafka 为 FLAT', () => {
    expect(getSchemaStrategy('SQLITE')).toBe('FLAT')
    expect(getSchemaStrategy('DUCKDB')).toBe('FLAT')
    expect(getSchemaStrategy('KAFKA')).toBe('FLAT')
  })

  it('归一化空格 / 下划线 / 连字符写法', () => {
    expect(getSchemaStrategy('SQL Server')).toBe('CATALOG_THEN_SCHEMA')
    expect(getSchemaStrategy('oceanbase_oracle')).toBe('SCHEMA_ONLY')
    expect(getSchemaStrategy('kingbase-es')).toBe('CATALOG_THEN_SCHEMA')
    expect(getSchemaStrategy('MongoDB Native')).toBe('CATALOG_ONLY')
  })

  it('未知 / 空 dbType 按 MySQL 系兜底', () => {
    expect(getSchemaStrategy(undefined)).toBe('CATALOG_ONLY')
    expect(getSchemaStrategy('')).toBe('CATALOG_ONLY')
    expect(getSchemaStrategy('SOME_NEW_DB')).toBe('CATALOG_ONLY')
  })
})

describe('选择器可见性', () => {
  it('只有 PG/SQLServer/Oracle 系需要 schema 选择器', () => {
    expect(needsSchemaSelector('POSTGRESQL')).toBe(true)
    expect(needsSchemaSelector('SQLSERVER')).toBe(true)
    expect(needsSchemaSelector('ORACLE')).toBe(true)
    expect(needsSchemaSelector('MYSQL')).toBe(false)
    expect(needsSchemaSelector('SQLITE')).toBe(false)
  })

  it('Oracle 的"库"层是 schema，不需要独立库选择器；FLAT 也不需要', () => {
    expect(needsDatabaseSelector('MYSQL')).toBe(true)
    expect(needsDatabaseSelector('POSTGRESQL')).toBe(true)
    expect(needsDatabaseSelector('ORACLE')).toBe(false)
    expect(needsDatabaseSelector('SQLITE')).toBe(false)
  })
})

describe('qualifiedNameParts', () => {
  it('CATALOG_ONLY 用库名限定', () => {
    expect(qualifiedNameParts('user', 'MYSQL', 'shop', undefined)).toEqual(['shop', 'user'])
    expect(qualifiedNameParts('user', 'MYSQL', '', '')).toEqual(['user'])
  })

  it('CATALOG_THEN_SCHEMA 只用 schema，绝不拿库名当 schema', () => {
    // 回归：PG 曾拼出 "postgres"."pg_stat_activity" → relation does not exist
    expect(qualifiedNameParts('pg_stat_activity', 'POSTGRESQL', 'postgres', undefined)).toEqual(['pg_stat_activity'])
    expect(qualifiedNameParts('pg_stat_activity', 'POSTGRESQL', 'postgres', 'public')).toEqual(['public', 'pg_stat_activity'])
    // 回归：SQLServer 曾拼出 [testdb].[MY_TBL] → Invalid object name
    expect(qualifiedNameParts('MY_TBL', 'SQLSERVER', 'testdb', undefined)).toEqual(['MY_TBL'])
    expect(qualifiedNameParts('MY_TBL', 'SQLSERVER', 'testdb', 'sys')).toEqual(['sys', 'MY_TBL'])
  })

  it('SCHEMA_ONLY 优先 schema，缺省退化到"库"层（树上的库层就是 schema）', () => {
    expect(qualifiedNameParts('EMP', 'ORACLE', 'SCOTT', undefined)).toEqual(['SCOTT', 'EMP'])
    expect(qualifiedNameParts('EMP', 'ORACLE', 'SCOTT', 'HR')).toEqual(['HR', 'EMP'])
    expect(qualifiedNameParts('EMP', 'ORACLE', '', '')).toEqual(['EMP'])
  })

  it('FLAT 永不限定', () => {
    expect(qualifiedNameParts('t1', 'SQLITE', 'main', 'main')).toEqual(['t1'])
  })
})

describe('qualifyTableRef 引号与策略组合', () => {
  it('MySQL 反引号 + 库限定', () => {
    expect(qualifyTableRef('user', 'MYSQL', 'shop')).toBe('`shop`.`user`')
  })

  it('SQLServer 方括号 + 仅 schema 限定', () => {
    expect(qualifyTableRef('trace_xe_action_map', 'SQLSERVER', 'testdb', 'sys'))
      .toBe('[sys].[trace_xe_action_map]')
    expect(qualifyTableRef('t1', 'SQLSERVER', 'testdb')).toBe('[t1]')
  })

  it('PG 双引号 + 仅 schema 限定', () => {
    expect(qualifyTableRef('orders', 'POSTGRESQL', 'postgres', 'public')).toBe('"public"."orders"')
    expect(qualifyTableRef('orders', 'POSTGRESQL', 'postgres')).toBe('"orders"')
  })

  it('Oracle 双引号 + 大写 + schema 限定', () => {
    expect(qualifyTableRef('emp', 'ORACLE', 'SCOTT')).toBe('"SCOTT"."EMP"')
  })

  it('SQLite 不限定不加反引号以外的前缀', () => {
    expect(qualifyTableRef('t1', 'SQLITE', 'main', 'main')).toBe('`t1`')
  })
})
