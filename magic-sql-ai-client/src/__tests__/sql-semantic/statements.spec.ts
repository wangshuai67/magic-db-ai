import { describe, expect, it } from 'vitest'
import { resolveAnalysisWindow, splitSqlStatements, statementAtOffset } from '../../sql/semantic'

describe('SQL statement boundaries', () => {
  it('ignores semicolons inside strings, comments, quoted identifiers and dollar strings', () => {
    const sql = [
      "SELECT 'a;b' AS value;",
      '/* ; */ SELECT "semi;column" FROM users;',
      'SELECT $$body;still body$$;',
    ].join('\n')
    const statements = splitSqlStatements(sql, 'postgresql')

    expect(statements.map(statement => statement.text)).toEqual([
      "SELECT 'a;b' AS value",
      '/* ; */ SELECT "semi;column" FROM users',
      'SELECT $$body;still body$$',
    ])
    expect(statements.map(statement => statement.terminatorSpan && sql.slice(
      statement.terminatorSpan.start,
      statement.terminatorSpan.end,
    ))).toEqual([';', ';', ';'])
    for (const statement of statements) {
      expect(sql.slice(statement.span.start, statement.span.end)).toBe(statement.text)
    }
  })

  it('selects the statement owning the cursor including leading inter-statement whitespace', () => {
    const sql = 'SELECT 1;\n\n  SELECT 2;\nSELECT 3'
    const statements = splitSqlStatements(sql, 'mysql')
    const secondCursor = sql.indexOf('\n\n') + 1

    expect(statementAtOffset(statements, secondCursor)?.text).toBe('SELECT 2')
    expect(statementAtOffset(statements, sql.indexOf('3'))?.text).toBe('SELECT 3')
  })

  it('keeps the cursor inside a bounded window when the viewport exceeds the budget', () => {
    const sql = `SELECT ${'x'.repeat(2_000)} FROM huge_table`
    const cursorOffset = 1_700
    const window = resolveAnalysisWindow({
      sql,
      cursorOffset,
      dialect: 'postgresql',
      viewport: { start: 100, end: 1_900 },
      maxAnalysisChars: 256,
    })

    expect(window?.truncated).toBe(true)
    expect(window?.span.start).toBeLessThanOrEqual(cursorOffset)
    expect(window?.span.end).toBeGreaterThanOrEqual(cursorOffset)
    expect((window?.span.end ?? 0) - (window?.span.start ?? 0)).toBeLessThanOrEqual(256)
  })

  it('returns only the active statement as the normal analysis window', () => {
    const sql = 'SELECT 1;\nSELECT users.id FROM users;\nSELECT 3;'
    const cursorOffset = sql.indexOf('users.id') + 3
    const window = resolveAnalysisWindow({ sql, cursorOffset, dialect: 'postgresql' })

    expect(window).not.toBeNull()
    expect(window?.text).toBe('SELECT users.id FROM users')
    expect(window?.span).toEqual({
      start: sql.indexOf('SELECT users.id'),
      end: sql.indexOf(';', sql.indexOf('SELECT users.id')),
    })
    expect(window?.truncated).toBe(false)
  })
})
