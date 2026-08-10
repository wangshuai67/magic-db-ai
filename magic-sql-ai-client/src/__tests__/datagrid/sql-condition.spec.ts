import { describe, expect, it } from 'vitest'
import {
  buildGridFilterCondition,
  quoteGridFilterIdentifier,
} from '../../components/datagrid/filter/sqlCondition'

describe('data grid SQL condition model', () => {
  it.each([
    ['mysql', '`user``name`', '?'],
    ['postgresql', '"user`name"', '$2'],
    ['oracle', '"user`name"', ':grid_filter_2'],
    ['sqlserver', '[user`name]', '@grid_filter_2'],
  ] as const)('quotes identifiers and emits dialect placeholders for %s', (dialect, quotedColumn, placeholder) => {
    const condition = buildGridFilterCondition({
      dialect,
      columnName: 'user`name',
      operator: 'like',
      value: 'Alice',
      parameterIndex: 2,
    })

    expect(condition.quotedColumn).toBe(quotedColumn)
    expect(condition.fragment).toBe(`${quotedColumn} LIKE ${placeholder} ESCAPE '!'`)
    expect(condition.bindings).toEqual([{ name: 'grid_filter_2', placeholder, value: '%Alice%' }])
  })

  it('keeps SQL payloads in bindings and escapes LIKE wildcards without changing executable SQL', () => {
    const condition = buildGridFilterCondition({
      dialect: 'sqlserver',
      columnName: 'display]name',
      operator: 'not-like',
      value: "50%_off!' OR 1=1 --",
    })

    expect(condition.fragment).toBe("[display]]name] NOT LIKE @grid_filter_1 ESCAPE '!'")
    expect(condition.fragment).not.toContain('OR 1=1')
    expect(condition.bindings[0].value).toBe("%50!%!_off!!' OR 1=1 --%")
    expect(condition.previewSql).toBe("[display]]name] NOT LIKE '%50!%!_off!!'' OR 1=1 --%' ESCAPE '!'")
  })

  it.each([
    ['mysql', '`deleted_at`'],
    ['postgresql', '"deleted_at"'],
    ['oracle', '"deleted_at"'],
    ['sqlserver', '[deleted_at]'],
  ] as const)('generates NULL predicates without bindings for %s', (dialect, column) => {
    expect(buildGridFilterCondition({ dialect, columnName: 'deleted_at', operator: 'is-null' })).toMatchObject({
      fragment: `${column} IS NULL`,
      bindings: [],
    })
    expect(buildGridFilterCondition({ dialect, columnName: 'deleted_at', operator: 'is-not-null' })).toMatchObject({
      fragment: `${column} IS NOT NULL`,
      bindings: [],
    })
  })

  it('rejects unsupported dialects, invalid identifiers, and missing LIKE values', () => {
    expect(() => buildGridFilterCondition({ dialect: 'sqlite', columnName: 'name', operator: 'like', value: 'x' })).toThrow('Unsupported')
    expect(() => buildGridFilterCondition({
      dialect: 'mysql',
      columnName: 'name',
      operator: 'contains' as unknown as 'like',
      value: 'x',
    })).toThrow('Unsupported grid filter operator: contains')
    expect(() => quoteGridFilterIdentifier('', 'mysql')).toThrow('non-empty')
    expect(() => buildGridFilterCondition({ dialect: 'mysql', columnName: 'name', operator: 'like', value: null })).toThrow('requires a non-null value')
  })
})
