import { describe, expect, it, vi } from 'vitest'
import { splitSqlScript } from '../../utils/workbench/sqlScriptSplitter'
import {
  currentSqlStatementCacheForText,
  resolveCurrentSqlStatement,
  type CurrentSqlStatementParser,
} from '../../utils/workbench/currentSqlStatement'

function cache(sql: string, dbType?: string) {
  return currentSqlStatementCacheForText(null, sql, dbType)
}

describe('current SQL statement target', () => {
  it('prefers a non-empty trimmed selection over the cursor statement', () => {
    const sql = 'SELECT 1;\n  SELECT 2;'
    const target = resolveCurrentSqlStatement(cache(sql), sql.indexOf('SELECT 2'), {
      anchor: sql.indexOf(';'),
      active: 0,
    })

    expect(target).toEqual({
      source: 'selection',
      range: { start: 0, end: 8 },
      sql: 'SELECT 1',
      statementIndex: null,
      delimiter: null,
      terminatorRange: null,
    })
    expect(target?.sql).toBe(sql.slice(target!.range.start, target!.range.end))
  })

  it('falls back to the cursor statement when the selection is whitespace only', () => {
    const sql = 'SELECT 1;\n   SELECT 2;'
    const target = resolveCurrentSqlStatement(cache(sql), sql.indexOf('SELECT 2'), {
      anchor: sql.indexOf('\n') + 1,
      active: sql.indexOf('SELECT 2'),
    })

    expect(target?.source).toBe('cursor')
    expect(target?.statementIndex).toBe(1)
    expect(target?.sql).toBe('SELECT 2')
  })

  it('does not split on semicolons inside strings or comments and preserves CRLF offsets', () => {
    const sql = "SELECT 'a;b' AS value;\r\n-- line comment ;\r\n/* block comment ; */\r\nSELECT 2;"
    const target = resolveCurrentSqlStatement(cache(sql), sql.lastIndexOf('2'))

    expect(target?.source).toBe('cursor')
    expect(target?.range).toEqual({ start: sql.indexOf('-- line comment'), end: sql.lastIndexOf(';') })
    expect(target?.sql).toBe('-- line comment ;\r\n/* block comment ; */\r\nSELECT 2')
    expect(target?.sql).toBe(sql.slice(target!.range.start, target!.range.end))
  })

  it('uses the MySQL DELIMITER-aware routine body and excludes the custom terminator', () => {
    const sql = [
      'DELIMITER //',
      'CREATE PROCEDURE p()',
      'BEGIN',
      "  SELECT 'a;b';",
      'END //',
      'DELIMITER ;',
      'SELECT 2;',
    ].join('\n')
    const target = resolveCurrentSqlStatement(cache(sql, 'mysql'), sql.indexOf("'a;b'"))

    expect(target?.source).toBe('cursor')
    expect(target?.sql).toBe("CREATE PROCEDURE p()\nBEGIN\n  SELECT 'a;b';\nEND")
    expect(target?.delimiter).toBe('//')
    expect(target?.terminatorRange).toEqual({
      start: sql.indexOf(' //', sql.indexOf('END')) + 1,
      end: sql.indexOf(' //', sql.indexOf('END')) + 3,
    })
    expect(target?.sql).toBe(sql.slice(target!.range.start, target!.range.end))
  })

  it('keeps a PostgreSQL dollar-quoted function body as one current statement', () => {
    const sql = [
      'CREATE FUNCTION public.add_one(value integer)',
      'RETURNS integer',
      'LANGUAGE plpgsql',
      'AS $$',
      'BEGIN',
      '  RETURN value + 1;',
      'END;',
      '$$;',
      'SELECT 2;',
    ].join('\n')
    const target = resolveCurrentSqlStatement(cache(sql, 'POSTGRESQL'), sql.indexOf('END;'))

    expect(target?.sql).toBe([
      'CREATE FUNCTION public.add_one(value integer)',
      'RETURNS integer',
      'LANGUAGE plpgsql',
      'AS $$',
      'BEGIN',
      '  RETURN value + 1;',
      'END;',
      '$$',
    ].join('\n'))
    expect(target?.terminatorRange).toEqual({
      start: sql.indexOf('$$;') + 2,
      end: sql.indexOf('$$;') + 3,
    })
  })

  it('returns null while the cursor is on a DELIMITER directive gap', () => {
    const sql = 'DELIMITER //\nSELECT 1 //\nDELIMITER ;\nSELECT 2;'
    const target = resolveCurrentSqlStatement(cache(sql, 'MYSQL'), sql.indexOf('DELIMITER ;') + 2)

    expect(target).toBeNull()
  })

  it('keeps a trailing semicolon as terminator metadata without adding it to execution range', () => {
    const sql = 'SELECT 1;'
    const target = resolveCurrentSqlStatement(cache(sql), sql.length)

    expect(target?.sql).toBe('SELECT 1')
    expect(target?.range).toEqual({ start: 0, end: 8 })
    expect(target?.terminatorRange).toEqual({ start: 8, end: 9 })
    expect(target?.sql).toBe(sql.slice(target!.range.start, target!.range.end))
  })

  it('returns null for blank scripts and scripts containing only empty statements', () => {
    expect(resolveCurrentSqlStatement(cache('  \r\n  '), 2)).toBeNull()
    expect(resolveCurrentSqlStatement(cache(';;;'), 1)).toBeNull()
  })
})

describe('current SQL statement cache', () => {
  it('parses a 100,000-character script once across repeated cursor lookups', () => {
    const sql = 'SELECT 1;\n'.repeat(10_000)
    expect(sql).toHaveLength(100_000)

    const parser = vi.fn(((dbType, source, options) => (
      splitSqlScript(dbType, source, options)
    )) satisfies CurrentSqlStatementParser)

    const first = currentSqlStatementCacheForText(null, sql, 'mysql', parser)
    const second = currentSqlStatementCacheForText(first, sql, 'MYSQL', parser)

    expect(second).toBe(first)
    for (let offset = 0; offset < sql.length; offset += 997) {
      const target = resolveCurrentSqlStatement(second, offset)
      expect(target?.sql).toBe('SELECT 1')
    }
    expect(parser).toHaveBeenCalledTimes(1)
  })

  it('invalidates the cache when text or dialect changes', () => {
    const parser = vi.fn(((dbType, source, options) => (
      splitSqlScript(dbType, source, options)
    )) satisfies CurrentSqlStatementParser)
    const first = currentSqlStatementCacheForText(null, 'SELECT 1;', 'mysql', parser)
    const textChanged = currentSqlStatementCacheForText(first, 'SELECT 2;', 'mysql', parser)
    const dialectChanged = currentSqlStatementCacheForText(textChanged, 'SELECT 2;', 'postgresql', parser)

    expect(textChanged).not.toBe(first)
    expect(dialectChanged).not.toBe(textChanged)
    expect(parser).toHaveBeenCalledTimes(3)
  })
})
