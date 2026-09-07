import { describe, expect, it } from 'vitest'
import { parseBooleanCellValue, postgresBooleanLiteral } from '../../utils/sqlBooleanDialect'

describe('PostgreSQL boolean dialect handling', () => {
  it('keeps PostgreSQL BOOL and BOOLEAN edits as JavaScript booleans', () => {
    expect(parseBooleanCellValue('true', false, 'BOOL', 'POSTGRESQL')).toBe(true)
    expect(parseBooleanCellValue('0', true, 'BOOLEAN', 'Greenplum')).toBe(false)
  })

  it('keeps legacy BOOL/BOOLEAN and TINYINT(1) edits numeric outside PostgreSQL', () => {
    expect(parseBooleanCellValue('true', false, 'BOOLEAN', 'MYSQL')).toBe(1)
    expect(parseBooleanCellValue('false', true, 'BOOL', 'SQLITE')).toBe(0)
    expect(parseBooleanCellValue('true', false, 'TINYINT(1)', 'POSTGRESQL')).toBe(1)
  })

  it('returns the old value for invalid boolean text', () => {
    expect(parseBooleanCellValue('not-a-boolean', 'old', 'BOOLEAN', 'POSTGRESQL')).toBe('old')
  })

  it('emits PostgreSQL keywords only for PostgreSQL-family dialects', () => {
    expect(postgresBooleanLiteral(true, 'PostgreSQL')).toBe('TRUE')
    expect(postgresBooleanLiteral(false, 'open_gauss')).toBe('FALSE')
    expect(postgresBooleanLiteral(true, 'MYSQL')).toBeUndefined()
  })
})
