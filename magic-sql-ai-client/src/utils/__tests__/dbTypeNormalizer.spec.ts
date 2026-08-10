import { describe, test, expect } from 'vitest'
import {
  normalizeDbType,
  isDbType,
  isDbTypeIn,
  isMySQLFamily,
  isPostgreSQLFamily,
  isOracleFamily,
  isSQLServerFamily,
  getStandardDbType,
  needsUpperCaseIdentifier,
  usesDoubleQuotes,
  usesSquareBrackets
} from '../dbTypeNormalizer'

describe('dbTypeNormalizer', () => {
  describe('normalizeDbType', () => {
    test('converts to uppercase', () => {
      expect(normalizeDbType('mysql')).toBe('MYSQL')
      expect(normalizeDbType('PostgreSQL')).toBe('POSTGRESQL')
      expect(normalizeDbType('sql server')).toBe('SQLSERVER')
    })

    test('removes spaces', () => {
      expect(normalizeDbType('SQL Server')).toBe('SQLSERVER')
      expect(normalizeDbType('Ocean Base')).toBe('OCEANBASE')
    })

    test('removes underscores', () => {
      expect(normalizeDbType('SQL_SERVER')).toBe('SQLSERVER')
      expect(normalizeDbType('KINGBASE_ES')).toBe('KINGBASEES')
      expect(normalizeDbType('OCEANBASE_ORACLE')).toBe('OCEANBASEORACLE')
    })

    test('removes hyphens', () => {
      expect(normalizeDbType('sql-server')).toBe('SQLSERVER')
      expect(normalizeDbType('kingbase-es')).toBe('KINGBASEES')
    })

    test('handles mixed separators', () => {
      expect(normalizeDbType('SQL_Server-2019 Pro')).toBe('SQLSERVER2019PRO')
    })

    test('handles null and undefined', () => {
      expect(normalizeDbType(null)).toBe('MYSQL')
      expect(normalizeDbType(undefined)).toBe('MYSQL')
      expect(normalizeDbType('')).toBe('MYSQL')
    })
  })

  describe('isDbType', () => {
    test('compares SQL Server variations', () => {
      expect(isDbType('SQLSERVER', 'SQL SERVER')).toBe(true)
      expect(isDbType('SQL_SERVER', 'SQLSERVER')).toBe(true)
      expect(isDbType('sql-server', 'SQLSERVER')).toBe(true)
      expect(isDbType('MSSQL', 'SQL SERVER')).toBe(true)
    })

    test('compares Kingbase variations', () => {
      expect(isDbType('KINGBASE_ES', 'KINGBASEES')).toBe(true)
      expect(isDbType('Kingbase ES', 'KINGBASEES')).toBe(true)
    })

    test('compares OceanBase variations', () => {
      expect(isDbType('OCEANBASE_ORACLE', 'OCEANBASEORACLE')).toBe(true)
      expect(isDbType('OceanBase Oracle', 'OCEANBASEORACLE')).toBe(true)
    })

    test('returns false for different types', () => {
      expect(isDbType('MYSQL', 'POSTGRESQL')).toBe(false)
      expect(isDbType('ORACLE', 'SQLSERVER')).toBe(false)
    })

    test('handles null and undefined', () => {
      expect(isDbType(null, 'MYSQL')).toBe(true)
      expect(isDbType(undefined, 'MYSQL')).toBe(true)
      expect(isDbType('MYSQL', null)).toBe(true)
      expect(isDbType(null, null)).toBe(true)
    })
  })

  describe('isDbTypeIn', () => {
    test('finds SQL Server in list', () => {
      expect(isDbTypeIn('SQL SERVER', ['SQLSERVER', 'MYSQL'])).toBe(true)
      expect(isDbTypeIn('SQL_SERVER', ['SQLSERVER', 'POSTGRESQL'])).toBe(true)
    })

    test('finds Kingbase in PostgreSQL family list', () => {
      expect(isDbTypeIn('KINGBASE_ES', ['POSTGRESQL', 'KINGBASEES', 'OPENGAUSS'])).toBe(true)
    })

    test('returns false when not in list', () => {
      expect(isDbTypeIn('ORACLE', ['MYSQL', 'POSTGRESQL'])).toBe(false)
    })

    test('handles empty list', () => {
      expect(isDbTypeIn('MYSQL', [])).toBe(false)
      expect(isDbTypeIn('MYSQL', undefined)).toBe(false)
    })

    test('handles null dbType', () => {
      expect(isDbTypeIn(null, ['MYSQL'])).toBe(true)
      expect(isDbTypeIn(undefined, ['MYSQL'])).toBe(true)
    })
  })

  describe('isMySQLFamily', () => {
    test('recognizes MySQL family members', () => {
      expect(isMySQLFamily('MYSQL')).toBe(true)
      expect(isMySQLFamily('MariaDB')).toBe(true)
      expect(isMySQLFamily('TIDB')).toBe(true)
      expect(isMySQLFamily('OCEANBASE')).toBe(true)
      expect(isMySQLFamily('DORIS')).toBe(true)
      expect(isMySQLFamily('STARROCKS')).toBe(true)
    })

    test('rejects non-MySQL types', () => {
      expect(isMySQLFamily('POSTGRESQL')).toBe(false)
      expect(isMySQLFamily('SQLSERVER')).toBe(false)
      expect(isMySQLFamily('ORACLE')).toBe(false)
    })
  })

  describe('isPostgreSQLFamily', () => {
    test('recognizes PostgreSQL family members', () => {
      expect(isPostgreSQLFamily('POSTGRESQL')).toBe(true)
      expect(isPostgreSQLFamily('POSTGRES')).toBe(true)
      expect(isPostgreSQLFamily('PGSQL')).toBe(true)
      expect(isPostgreSQLFamily('GREENPLUM')).toBe(true)
      expect(isPostgreSQLFamily('OPENGAUSS')).toBe(true)
      expect(isPostgreSQLFamily('KINGBASE_ES')).toBe(true)
      expect(isPostgreSQLFamily('KINGBASEES')).toBe(true)
      expect(isPostgreSQLFamily('Kingbase ES')).toBe(true)
      expect(isPostgreSQLFamily('COCKROACHDB')).toBe(true)
      expect(isPostgreSQLFamily('DUCKDB')).toBe(true)
    })

    test('rejects non-PostgreSQL types', () => {
      expect(isPostgreSQLFamily('MYSQL')).toBe(false)
      expect(isPostgreSQLFamily('ORACLE')).toBe(false)
    })
  })

  describe('isOracleFamily', () => {
    test('recognizes Oracle family members', () => {
      expect(isOracleFamily('ORACLE')).toBe(true)
      expect(isOracleFamily('DM')).toBe(true)
      expect(isOracleFamily('DAMENG')).toBe(true)
      expect(isOracleFamily('OCEANBASE_ORACLE')).toBe(true)
      expect(isOracleFamily('OCEANBASEORACLE')).toBe(true)
      expect(isOracleFamily('OceanBase Oracle')).toBe(true)
    })

    test('rejects non-Oracle types', () => {
      expect(isOracleFamily('MYSQL')).toBe(false)
      expect(isOracleFamily('POSTGRESQL')).toBe(false)
      expect(isOracleFamily('OCEANBASE')).toBe(false) // MySQL mode
    })
  })

  describe('isSQLServerFamily', () => {
    test('recognizes SQL Server variations', () => {
      expect(isSQLServerFamily('SQLSERVER')).toBe(true)
      expect(isSQLServerFamily('SQL_SERVER')).toBe(true)
      expect(isSQLServerFamily('SQL SERVER')).toBe(true)
      expect(isSQLServerFamily('sql-server')).toBe(true)
      expect(isSQLServerFamily('MSSQL')).toBe(true)
      expect(isSQLServerFamily('mssql')).toBe(true)
    })

    test('rejects non-SQL Server types', () => {
      expect(isSQLServerFamily('MYSQL')).toBe(false)
      expect(isSQLServerFamily('POSTGRESQL')).toBe(false)
    })
  })

  describe('getStandardDbType', () => {
    test('maps aliases to standard names', () => {
      expect(getStandardDbType('MSSQL')).toBe('SQLSERVER')
      expect(getStandardDbType('POSTGRES')).toBe('POSTGRESQL')
      expect(getStandardDbType('PGSQL')).toBe('POSTGRESQL')
      expect(getStandardDbType('DAMENG')).toBe('DM')
      expect(getStandardDbType('XUGU')).toBe('XUGUDB')
    })

    test('returns normalized name for non-aliases', () => {
      expect(getStandardDbType('MYSQL')).toBe('MYSQL')
      expect(getStandardDbType('ORACLE')).toBe('ORACLE')
      expect(getStandardDbType('SQL_SERVER')).toBe('SQLSERVER')
    })

    test('handles case variations', () => {
      expect(getStandardDbType('mssql')).toBe('SQLSERVER')
      expect(getStandardDbType('postgres')).toBe('POSTGRESQL')
    })
  })

  describe('needsUpperCaseIdentifier', () => {
    test('recognizes uppercase databases', () => {
      expect(needsUpperCaseIdentifier('ORACLE')).toBe(true)
      expect(needsUpperCaseIdentifier('DM')).toBe(true)
      expect(needsUpperCaseIdentifier('DAMENG')).toBe(true)
      expect(needsUpperCaseIdentifier('DB2')).toBe(true)
      expect(needsUpperCaseIdentifier('H2')).toBe(true)
      expect(needsUpperCaseIdentifier('OCEANBASE_ORACLE')).toBe(true)
      expect(needsUpperCaseIdentifier('XUGUDB')).toBe(true)
    })

    test('rejects non-uppercase databases', () => {
      expect(needsUpperCaseIdentifier('MYSQL')).toBe(false)
      expect(needsUpperCaseIdentifier('POSTGRESQL')).toBe(false)
      expect(needsUpperCaseIdentifier('SQLSERVER')).toBe(false)
    })
  })

  describe('usesDoubleQuotes', () => {
    test('recognizes double-quote databases', () => {
      expect(usesDoubleQuotes('POSTGRESQL')).toBe(true)
      expect(usesDoubleQuotes('ORACLE')).toBe(true)
      expect(usesDoubleQuotes('DB2')).toBe(true)
      expect(usesDoubleQuotes('H2')).toBe(true)
      expect(usesDoubleQuotes('KINGBASE_ES')).toBe(true)
      expect(usesDoubleQuotes('BIGQUERY')).toBe(true)
    })

    test('rejects non-double-quote databases', () => {
      expect(usesDoubleQuotes('MYSQL')).toBe(false)
      expect(usesDoubleQuotes('SQLSERVER')).toBe(false)
    })
  })

  describe('usesSquareBrackets', () => {
    test('recognizes SQL Server', () => {
      expect(usesSquareBrackets('SQLSERVER')).toBe(true)
      expect(usesSquareBrackets('SQL_SERVER')).toBe(true)
      expect(usesSquareBrackets('SQL SERVER')).toBe(true)
      expect(usesSquareBrackets('MSSQL')).toBe(true)
    })

    test('rejects non-SQL Server databases', () => {
      expect(usesSquareBrackets('MYSQL')).toBe(false)
      expect(usesSquareBrackets('POSTGRESQL')).toBe(false)
      expect(usesSquareBrackets('ORACLE')).toBe(false)
    })
  })
})
