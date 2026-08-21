import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'

vi.mock('element-plus', () => ({
  ElMessage: {
    warning: vi.fn(),
    success: vi.fn(),
    error: vi.fn(),
  },
}))

import { getDbCategory, getColumnTypeOptions } from '../utils/dbColumnTypes'
import { getDbObjectCapabilities } from '../utils/dbObjectCapabilities'
import { escapeSqlValue, useResultExport, type ResultState } from '../utils/resultExport'
import { isPGFamily, q } from '../utils/ddlGenerator'

describe('Greenplum JDBC PostgreSQL-family support', () => {
  it('uses the PostgreSQL family for DDL helpers and column types', () => {
    expect(isPGFamily('GREENPLUM')).toBe(true)
    expect(q('Order Detail', 'GREENPLUM')).toBe('"Order Detail"')

    const category = getDbCategory('GREENPLUM')
    expect(category.label).toBe('Greenplum')
    expect(getColumnTypeOptions('GREENPLUM')).toContain('BIGSERIAL')
  })

  it('keeps Greenplum visible in the create-connection type list with PostgreSQL defaults', () => {
    const source = readFileSync('src/views/ConnectionsView.vue', 'utf-8')
    expect(source).toContain("{ name: 'GREENPLUM', displayName: 'Greenplum', driverClass: 'org.postgresql.Driver' }")
    expect(source).toContain('function mergeFrontendBuiltinDbTypes')
    expect(source).toContain('resolveDatabasePresentation(meta.name)')
    expect(source).not.toContain('const COMMON_REL_DBS')
    // 不锁右花括号：后续给默认值补字段（如 schema）不该让这条断言变红
    expect(source).toContain("Greenplum: { port: 5432, databaseName: 'postgres', username: 'postgres'")
  })

  it('uses PostgreSQL-compatible SQL export quoting and binary literals', () => {
    expect(escapeSqlValue(new Uint8Array([0xde, 0xad, 0xbe, 0xef]), 'GREENPLUM'))
      .toBe("decode('deadbeef', 'hex')")

    const state = ref<ResultState>({
      dbType: 'GREENPLUM',
      tableName: 'orders',
      exportQualifiedName: ['analytics', 'orders'],
      columns: [
        { prop: 'order id', label: 'order id' },
        { prop: 'payload', label: 'payload' },
      ],
    })
    const rows = ref<Record<string, unknown>[]>([
      { 'order id': 7, payload: new Uint8Array([0xab]) },
    ])

    expect(useResultExport(state, rows).buildInsertSql()).toBe(
      'INSERT INTO "analytics"."orders" ("order id", "payload") VALUES (7, decode(\'ab\', \'hex\'));'
    )
  })

  it('enables PostgreSQL-style routine folders and actions', () => {
    const capabilities = getDbObjectCapabilities('GREENPLUM')
    expect(capabilities.folders.functions).toBe(true)
    expect(capabilities.folders.procedures).toBe(true)
    expect(capabilities.folders.triggers).toBe(true)
    expect(capabilities.actions.function.invoke).toBe(true)
    expect(capabilities.actions.trigger.viewDdl).toBe(true)
  })
})
