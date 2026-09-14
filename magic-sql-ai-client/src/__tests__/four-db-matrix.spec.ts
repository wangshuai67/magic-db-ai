import { describe, expect, it } from 'vitest'
import {
  FOUR_DB_DIALECTS,
  FOUR_DB_ENGINES,
  fourDbResultColumns,
  fourDbTableName,
  selectedFourDbEngines,
} from '../../e2e/config/four-db-matrix'

describe('four database release-gate matrix', () => {
  it('keeps the required target set fixed and ordered', () => {
    expect(FOUR_DB_ENGINES).toEqual(['MySQL', 'PostgreSQL', 'SQLServer', 'Oracle'])
    expect(selectedFourDbEngines({})).toEqual(FOUR_DB_ENGINES)
  })

  it('allows explicit single-database debugging without weakening the default gate', () => {
    expect(selectedFourDbEngines({ E2E_FOUR_DB_ONLY: 'SQLServer' })).toEqual(['SQLServer'])
    expect(selectedFourDbEngines({ E2E_FOUR_DB_ONLY: 'oracle,mysql' })).toEqual(['MySQL', 'Oracle'])
    expect(() => selectedFourDbEngines({ E2E_FOUR_DB_ONLY: 'sqlite' })).toThrow('unsupported databases: sqlite')
  })

  it('centralizes schema, identifier, fixture, and cleanup dialects', () => {
    expect(FOUR_DB_DIALECTS.MySQL.qualifyTable('t')).toBe('`t`')
    expect(FOUR_DB_DIALECTS.PostgreSQL.qualifyTable('t')).toBe('"public"."t"')
    expect(FOUR_DB_DIALECTS.SQLServer.qualifyTable('t')).toBe('[dbo].[t]')
    expect(FOUR_DB_DIALECTS.Oracle.qualifyTable('mixed')).toBe('"MIXED"')
    expect(FOUR_DB_DIALECTS.Oracle.quoteIdentifier('id')).toBe('"ID"')
    const config = { databaseName: 'XE', username: 'E2E_TEST' } as any
    expect(FOUR_DB_DIALECTS.MySQL.executionDatabaseName(config)).toBe('XE')
    expect(FOUR_DB_DIALECTS.PostgreSQL.executionDatabaseName(config)).toBe('XE')
    expect(FOUR_DB_DIALECTS.SQLServer.executionDatabaseName(config)).toBe('XE')
    expect(FOUR_DB_DIALECTS.Oracle.executionDatabaseName(config)).toBe('E2E_TEST')

    for (const engine of FOUR_DB_ENGINES) {
      const dialect = FOUR_DB_DIALECTS[engine]
      const insertSql = dialect.insertRowsSql('fixture').join('\n')
      expect(dialect.createTableSql('fixture')).toContain('CREATE TABLE')
      expect(dialect.dropTableSql('fixture')).toContain('DROP TABLE')
      expect(dialect.residueSql('fixture')).toMatch(/COUNT\(\*\)/i)
      expect(insertSql).toContain('special!50%_value')
      if (engine === 'MySQL') {
        expect(insertSql).toContain('path\\\\segment')
      } else {
        expect(insertSql).toContain('path\\segment')
      }
      expect(insertSql).toContain("O''Reilly")
    }
  })

  it('uses metadata column casing and object length required by Oracle', () => {
    expect(fourDbResultColumns(FOUR_DB_DIALECTS.MySQL)).toEqual(['id', 'name', 'note'])
    expect(fourDbResultColumns(FOUR_DB_DIALECTS.Oracle)).toEqual(['ID', 'NAME', 'NOTE'])
    expect(fourDbTableName('Oracle', 'a-very-long-run-id-that-must-be-truncated')).toMatch(/^[A-Z0-9_]{1,30}$/)
  })
})
