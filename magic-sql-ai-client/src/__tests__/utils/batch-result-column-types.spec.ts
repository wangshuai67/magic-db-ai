import { describe, expect, it } from 'vitest'
import { batchItemToWorkbenchResult } from '../../utils/workbench/batchResults'

describe('batch result JDBC column metadata', () => {
  it('keeps BIGINT values as strings and attaches JDBC type metadata to grid columns', () => {
    const result = batchItemToWorkbenchResult({
      index: 1,
      sql: 'SELECT id FROM events',
      sqlType: 'QUERY',
      success: true,
      columns: ['id'],
      columnTypes: { id: { jdbcType: -5, typeName: 'BIGINT' } },
      data: [{ id: '9223372036854775807' }],
      rowCount: 1,
    }, 0, 'SELECT id FROM events', 'POSTGRESQL')

    expect(result.columns[0]).toMatchObject({
      prop: 'id',
      dataType: 'BIGINT',
      jdbcType: -5,
      typeName: 'BIGINT',
    })
    expect(result.rows[0].id).toBe('9223372036854775807')
  })
})
