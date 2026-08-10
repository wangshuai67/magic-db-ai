import { describe, expect, it } from 'vitest'
import { analyzeSqlSemantics } from '../../sql/semantic'

describe('SQL semantic fallback and bounded analysis', () => {
  it('returns low confidence and stable references for incomplete SQL instead of throwing', () => {
    const sql = "SELECT u.id FROM users u WHERE (u.name = 'open"
    const result = analyzeSqlSemantics({ sql, cursorOffset: sql.length, dialect: 'postgresql' })

    expect(result.confidence).toBe('low')
    expect(result.reasons).toEqual(expect.arrayContaining(['unbalanced-parentheses', 'unterminated-token']))
    expect(result.sources).toContainEqual(expect.objectContaining({
      kind: 'table',
      alias: expect.objectContaining({ normalized: 'u' }),
    }))
    for (const reference of result.references) {
      expect(reference.span.start).toBeGreaterThanOrEqual(0)
      expect(reference.span.end).toBeLessThanOrEqual(sql.length)
    }
  })

  it('analyzes only the active statement in a large script', () => {
    const prefix = Array.from({ length: 2_000 }, (_, index) => `SELECT ${index};`).join('\n') + '\n'
    const active = 'SELECT target.id FROM target_table target WHERE target.id = $1;'
    const suffix = '\nSELECT untouched;'
    const sql = prefix + active + suffix
    const cursorOffset = prefix.length + active.indexOf('target.id') + 7
    const result = analyzeSqlSemantics({ sql, cursorOffset, dialect: 'postgresql' })

    expect(result.statement?.text).toBe(active.slice(0, -1))
    expect(result.analysisSpan).toEqual(result.statement?.span)
    expect(result.tokens.every(token => token.span.start >= prefix.length)).toBe(true)
    expect(result.tokens.some(token => token.text === 'untouched')).toBe(false)
    expect(result.truncated).toBe(false)
  })

  it('bounds a very large active statement around the viewport and lowers confidence', () => {
    const columns = Array.from({ length: 600 }, (_, index) => `column_${index}`).join(', ')
    const sql = `SELECT ${columns} FROM huge_table`
    const focus = sql.indexOf('column_300')
    const result = analyzeSqlSemantics({
      sql,
      cursorOffset: focus + 6,
      viewport: { start: focus - 20, end: focus + 40 },
      maxAnalysisChars: 320,
      dialect: 'mysql',
    })

    expect(result.truncated).toBe(true)
    expect(result.confidence).toBe('low')
    expect(result.reasons).toContain('analysis-window-truncated')
    expect((result.analysisSpan?.end ?? 0) - (result.analysisSpan?.start ?? 0)).toBeLessThanOrEqual(320)
    expect(result.analysisSpan?.start).toBeLessThanOrEqual(focus)
    expect(result.analysisSpan?.end).toBeGreaterThan(focus)
    expect(result.tokens.every(token => (
      token.span.start >= (result.analysisSpan?.start ?? 0)
      && token.span.end <= (result.analysisSpan?.end ?? sql.length)
    ))).toBe(true)
  })
})
