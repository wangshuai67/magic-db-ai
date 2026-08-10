import { describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'

vi.mock('element-plus', () => ({
  ElMessage: { warning: vi.fn(), success: vi.fn(), error: vi.fn() }
}))

import { useResultExport, type ResultState } from '../../utils/resultExport'

function setup(state: ResultState, rows: Record<string, unknown>[]) {
  return useResultExport(ref(state), ref(rows))
}

describe('导出 SQL 的表名限定一致性', () => {
  const rows = [{ id: 1, name: 'a' }]
  const columns = [
    { prop: 'id', label: 'id' },
    { prop: 'name', label: 'name' }
  ]

  it('SQLServer：INSERT 与 UPDATE 都带 schema 限定', () => {
    const api = setup(
      { dbType: 'SQLSERVER', tableName: 'ORDERS', exportQualifiedName: ['sales', 'ORDERS'], columns },
      rows
    )
    expect(api.buildInsertSql()).toContain('INSERT INTO [sales].[ORDERS]')
    // 回归：buildUpdateForRow 以前用裸表名，导出的 UPDATE 在非默认 schema 下必报 Invalid object name
    expect(api.buildUpdateForRow(rows[0], ['id'])).toContain('UPDATE [sales].[ORDERS]')
  })

  it('PostgreSQL：UPDATE 使用 schema 限定并保留双引号', () => {
    const api = setup(
      { dbType: 'POSTGRESQL', tableName: 'orders', exportQualifiedName: ['analytics', 'orders'], columns },
      rows
    )
    expect(api.buildUpdateForRow(rows[0], ['id'])).toContain('UPDATE "analytics"."orders"')
  })

  it('Oracle：UPDATE 使用大写 schema 限定', () => {
    const api = setup(
      { dbType: 'ORACLE', tableName: 'EMP', exportQualifiedName: ['SCOTT', 'EMP'], columns },
      rows
    )
    expect(api.buildUpdateForRow(rows[0], ['ID'])).toContain('UPDATE "SCOTT"."EMP"')
  })

  it('MySQL：限定段是库名，INSERT/UPDATE 一致', () => {
    const api = setup(
      { dbType: 'MYSQL', tableName: 'user', exportQualifiedName: ['shop', 'user'], columns },
      rows
    )
    expect(api.buildInsertSql()).toContain('INSERT INTO `shop`.`user`')
    expect(api.buildUpdateForRow(rows[0], ['id'])).toContain('UPDATE `shop`.`user`')
  })

  it('没有限定段时退回裸表名，不凭空造前缀', () => {
    const api = setup({ dbType: 'MYSQL', tableName: 'user', columns }, rows)
    expect(api.buildInsertSql()).toContain('INSERT INTO `user`')
    expect(api.buildUpdateForRow(rows[0], ['id'])).toContain('UPDATE `user`')
  })
})
