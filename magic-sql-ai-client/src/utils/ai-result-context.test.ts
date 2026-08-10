import { describe, expect, it } from 'vitest'
import { buildResultSetAiContext } from './ai-result-context'

describe('buildResultSetAiContext', () => {
  it('builds a trimmed result context from page rows', () => {
    const context = buildResultSetAiContext(
      {
        columns: [{ name: 'id', dataType: 'number' }, { name: 'name' }],
        currentSql: 'select * from users',
        tableName: 'users',
        currentPageRows: [
          { id: 1, name: 'Alice'.repeat(20) },
          { id: 2, name: 'Bob' }
        ]
      },
      { maxSampleRows: 1, maxFieldLength: 10 }
    )

    expect(context.executedSql).toBe('select * from users')
    expect(context.tableName).toBe('users')
    expect(context.rowCount).toBe(2)
    expect(context.columns).toEqual([
      { name: 'id', dataType: 'number' },
      { name: 'name', dataType: 'string' }
    ])
    expect(context.sampleRows).toEqual([{ id: 1, name: 'AliceAlice...' }])
    expect(context.summary).toContain('表: users')
  })

  it('omits sample rows in STRUCTURE_ONLY mode', () => {
    const context = buildResultSetAiContext({
      columns: [],
      currentPageRows: [{ id: 1 }],
      contextMode: 'STRUCTURE_ONLY'
    })

    expect(context.columns).toEqual([{ name: 'id', dataType: 'number' }])
    expect(context.sampleRows).toBeUndefined()
    expect(context.summary).toContain('(仅结构信息)')
  })
})
