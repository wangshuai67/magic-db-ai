import { describe, expect, it } from 'vitest'
import { resolveSqlForRun, type SqlEditorExecutionSource } from '../../utils/workbench/queryTab'

function editor(options: {
  fullSql: string
  selectedSql?: string
  currentSql?: string | null
}): SqlEditorExecutionSource {
  return {
    getValue: () => options.fullSql,
    getSelection: () => options.selectedSql === undefined ? null : {},
    getSelectedValue: () => options.selectedSql ?? '',
    getCurrentStatement: () => options.currentSql ?? null
  }
}

describe('SQL editor run text resolution', () => {
  it('runs only the selected SQL even when it has no trailing semicolon', () => {
    const selected = "SELECT * from customer WHERE name = 'Alice'"
    const fullSql = `${selected}

CREATE INDEX IF NOT EXISTS idx_survey_customer_id ON survey (customer_id);`

    expect(resolveSqlForRun(editor({
      fullSql,
      selectedSql: selected,
      currentSql: fullSql
    }), 'current')).toBe(selected)
  })

  it('falls back to the statement at the cursor when no SQL is selected', () => {
    expect(resolveSqlForRun(editor({
      fullSql: 'SELECT 1; SELECT 2;',
      currentSql: 'SELECT 2;'
    }), 'current')).toBe('SELECT 2;')
  })

  it('does not fall back outside the selection in explicit selection mode', () => {
    expect(resolveSqlForRun(editor({
      fullSql: 'SELECT 1; SELECT 2;',
      selectedSql: '   ',
      currentSql: 'SELECT 2;'
    }), 'selection')).toBe('')
  })

  it('runs the complete editor content in all mode', () => {
    expect(resolveSqlForRun(editor({
      fullSql: `  SELECT 1;
SELECT 2;  `,
      selectedSql: 'SELECT 1;'
    }), 'all')).toBe(`SELECT 1;
SELECT 2;`)
  })
})
