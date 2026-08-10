import { describe, it, expect } from 'vitest'
import {
  generateUpdateSql,
  generateUpdateSqlForRow,
  generateInsertSql,
  generateDeleteSql,
  generateUpdateSqlsFromChanges,
  type CellChange,
} from '../../src/utils/dmlGenerator'

// ─── generateUpdateSql ──────────────────────────────────────────

describe('generateUpdateSql', () => {
  const row = { id: 1, name: 'Alice', age: 30 }
  const pk = ['id']

  it('generates UPDATE with primary key WHERE', () => {
    const changes: CellChange[] = [{ row, colKey: 'name', oldValue: 'Bob', newValue: 'Alice' }]
    const sql = generateUpdateSql('users', row, changes, pk, 'MYSQL')
    expect(sql).toBe('UPDATE `users` SET `name` = \'Alice\' WHERE `id` = 1;')
  })

  it('falls back to full-row WHERE + LIMIT 1 when no PK', () => {
    const changes: CellChange[] = [{ row, colKey: 'name', oldValue: 'Bob', newValue: 'Alice' }]
    const sql = generateUpdateSql('users', row, changes, [], 'MYSQL')
    expect(sql).toContain("WHERE `id` = 1 AND `name` = 'Bob' AND `age` = 30 LIMIT 1")
  })

  it('handles multiple changes', () => {
    const changes: CellChange[] = [
      { row, colKey: 'name', oldValue: 'Bob', newValue: 'Alice' },
      { row, colKey: 'age', oldValue: 25, newValue: 30 },
    ]
    const sql = generateUpdateSql('users', row, changes, pk, 'MYSQL')
    expect(sql).toContain('`name` = \'Alice\'')
    expect(sql).toContain('`age` = 30')
  })

  it('respects dbType quoting (PG)', () => {
    const changes: CellChange[] = [{ row, colKey: 'name', oldValue: 'Bob', newValue: 'Alice' }]
    const sql = generateUpdateSql('users', row, changes, pk, 'POSTGRESQL')
    expect(sql).toContain('"users"')
    expect(sql).toContain('"name"')
  })

  it('respects dbType quoting (SQL Server)', () => {
    const changes: CellChange[] = [{ row, colKey: 'name', oldValue: 'Bob', newValue: 'Alice' }]
    const sql = generateUpdateSql('users', row, changes, pk, 'SQLSERVER')
    expect(sql).toContain('[users]')
    expect(sql).toContain('[name]')
  })

  it('escapes single quotes in values', () => {
    const row2 = { id: 1, name: "O'Brien" }
    const changes: CellChange[] = [{ row: row2, colKey: 'name', oldValue: 'x', newValue: "O'Brien" }]
    const sql = generateUpdateSql('users', row2, changes, pk, 'MYSQL')
    expect(sql).toContain("O''Brien")
  })

  it('handles NULL values', () => {
    const row2 = { id: 1, name: null }
    const changes: CellChange[] = [{ row: row2, colKey: 'name', oldValue: 'x', newValue: null }]
    const sql = generateUpdateSql('users', row2, changes, pk, 'MYSQL')
    expect(sql).toContain('`name` = NULL')
  })

  it('uses IS NULL for null old values in fallback WHERE', () => {
    const row2 = { id: 1, name: 'Alice' }
    const changes: CellChange[] = [{ row: row2, colKey: 'name', oldValue: null, newValue: 'Alice' }]
    const sql = generateUpdateSql('users', row2, changes, [], 'MYSQL')
    expect(sql).toContain('`name` IS NULL')
  })

  it('handles boolean values', () => {
    const row2 = { id: 1, active: true }
    const changes: CellChange[] = [{ row: row2, colKey: 'active', oldValue: false, newValue: true }]
    const sql = generateUpdateSql('users', row2, changes, pk, 'MYSQL')
    expect(sql).toContain('`active` = 1')
  })
})

// ─── generateUpdateSqlForRow ───────────────────────────────────

describe('generateUpdateSqlForRow', () => {
  it('copies a row as UPDATE using primary key WHERE and non-PK SET columns', () => {
    const sql = generateUpdateSqlForRow('users', { id: 1, name: 'Alice', age: 30 }, ['id'], 'MYSQL')
    expect(sql).toBe("UPDATE `users` SET `name` = 'Alice', `age` = 30 WHERE `id` = 1;")
  })

  it('falls back to full-row WHERE + LIMIT 1 when no primary key exists', () => {
    const sql = generateUpdateSqlForRow('users', { id: 1, name: 'Alice' }, [], 'MYSQL')
    expect(sql).toContain("UPDATE `users` SET `id` = 1, `name` = 'Alice'")
    expect(sql).toContain("WHERE `id` = 1 AND `name` = 'Alice' LIMIT 1")
  })

  it('returns empty string when only primary key columns are available', () => {
    const sql = generateUpdateSqlForRow('users', { id: 1 }, ['id'], 'MYSQL')
    expect(sql).toBe('')
  })

  it('skips __ internal keys', () => {
    const sql = generateUpdateSqlForRow('users', { id: 1, name: 'Alice', __vpk: 'x' }, ['id'], 'MYSQL')
    expect(sql).not.toContain('__vpk')
  })
})

// ─── generateInsertSql ──────────────────────────────────────────

describe('generateInsertSql', () => {
  it('generates INSERT INTO with values', () => {
    const sql = generateInsertSql('users', { id: 1, name: 'Alice' }, 'MYSQL')
    expect(sql).toContain('INSERT INTO `users`')
    expect(sql).toContain('`id`')
    expect(sql).toContain('`name`')
    expect(sql).toContain('1')
    expect(sql).toContain("'Alice'")
  })

  it('includes null values as NULL', () => {
    const sql = generateInsertSql('users', { id: 1, name: null }, 'MYSQL')
    expect(sql).toContain('`name`')
    expect(sql).toContain('NULL')
  })

  it('skips __ internal keys', () => {
    const sql = generateInsertSql('users', { id: 1, __status: 'new' }, 'MYSQL')
    expect(sql).not.toContain('__status')
  })

  it('returns empty string for row with only __ keys', () => {
    const sql = generateInsertSql('users', { __status: 'new' }, 'MYSQL')
    expect(sql).toBe('')
  })

  it('respects PG quoting', () => {
    const sql = generateInsertSql('users', { id: 1 }, 'POSTGRESQL')
    expect(sql).toContain('"users"')
  })

  it('handles numeric string values without extra quotes', () => {
    const sql = generateInsertSql('users', { id: '42' }, 'MYSQL')
    expect(sql).toContain('42')
    expect(sql).not.toContain("'42'")
  })
})

// ─── generateDeleteSql ──────────────────────────────────────────

describe('generateDeleteSql', () => {
  const row = { id: 1, name: 'Alice' }

  it('generates DELETE with PK WHERE', () => {
    const sql = generateDeleteSql('users', row, ['id'], 'MYSQL')
    expect(sql).toBe('DELETE FROM `users` WHERE `id` = 1;')
  })

  it('falls back to all columns when no PK', () => {
    const sql = generateDeleteSql('users', row, [], 'MYSQL')
    expect(sql).toContain("`id` = 1")
    expect(sql).toContain("`name` = 'Alice'")
  })

  it('uses IS NULL for null values in WHERE', () => {
    const sql = generateDeleteSql('users', { id: 1, name: null }, [], 'MYSQL')
    expect(sql).toContain('`name` IS NULL')
    expect(sql).not.toContain('`name` = NULL')
  })

  it('filters __ internal keys in fallback WHERE', () => {
    const sql = generateDeleteSql('users', { id: 1, __status: 'new' }, [], 'MYSQL')
    expect(sql).not.toContain('__status')
  })

  it('respects PG quoting', () => {
    const sql = generateDeleteSql('users', row, ['id'], 'POSTGRESQL')
    expect(sql).toContain('"users"')
    expect(sql).toContain('"id"')
  })
})

// ─── generateUpdateSqlsFromChanges ──────────────────────────────

describe('generateUpdateSqlsFromChanges', () => {
  it('groups changes by row object identity', () => {
    const row1 = { id: 1, name: 'Alice', age: 30 }
    const row2 = { id: 2, name: 'Bob', age: 25 }
    const changes: CellChange[] = [
      { row: row1, colKey: 'name', oldValue: 'A', newValue: 'Alice' },
      { row: row1, colKey: 'age', oldValue: 0, newValue: 30 },
      { row: row2, colKey: 'name', oldValue: 'B', newValue: 'Bob' },
    ]
    const sqls = generateUpdateSqlsFromChanges('users', changes, ['id'], 'MYSQL')
    expect(sqls.length).toBe(2)
    expect(sqls[0]).toContain('`name` = \'Alice\'')
    expect(sqls[0]).toContain('`age` = 30')
    expect(sqls[1]).toContain("`name` = 'Bob'")
  })

  it('returns empty array for no changes', () => {
    const sqls = generateUpdateSqlsFromChanges('users', [], ['id'], 'MYSQL')
    expect(sqls).toEqual([])
  })
})
