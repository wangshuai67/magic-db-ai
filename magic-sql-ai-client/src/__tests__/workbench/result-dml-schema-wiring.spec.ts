import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  freezeWorkbenchResultContext,
  getWorkbenchResultContext,
} from '../../utils/workbenchHelpers'
import {
  generateDeleteSql,
  generateInsertSql,
  generateUpdateSqlsFromChanges,
} from '../../utils/dmlGenerator'

const root = resolve(__dirname, '../../..')
const read = (path: string) => readFileSync(resolve(root, path), 'utf8')

function functionBody(source: string, marker: string, endMarker: string): string {
  const start = source.indexOf(marker)
  expect(start, marker).toBeGreaterThanOrEqual(0)
  const end = source.indexOf(endMarker, start)
  expect(end, endMarker).toBeGreaterThan(start)
  return source.slice(start, end)
}

describe('结果 DML 使用创建时冻结的 schema', () => {
  it('Workbench 单行删除和提交的 INSERT、UPDATE、DELETE 都传递结果 schema', () => {
    const workbench = read('src/views/WorkbenchView.vue')
    const deleteBody = functionBody(workbench, 'function onDeleteResultRows', 'function onInsertResultRow')
    const commitBody = functionBody(workbench, 'async function onCommitChanges', 'function onDuplicateResultRows')

    expect(deleteBody).toContain('const resultSchema = currentResultContext.value.schema || undefined')
    expect(deleteBody).toMatch(
      /generateDeleteSql\(tableName, row as RowData, pkCols, activeConnObj\.value\?\.dbType \|\| 'MYSQL', resultSchema\)/
    )
    expect(deleteBody).toContain("executeDml(fullSql, '删除', resultSchema)")

    expect(commitBody).toContain('const resultSchema = currentResultContext.value.schema || undefined')
    expect(commitBody).toMatch(/generateInsertSql\(tableName, insertRow as RowData, dbType, resultSchema\)/)
    expect(commitBody).toMatch(/generateUpdateSqlsFromChanges\(tableName, updates, pkCols, dbType, resultSchema\)/)
    expect(commitBody).toContain('for (const row of deletes)')
    expect(commitBody).toMatch(/generateDeleteSql\(tableName, row as RowData, pkCols, dbType, resultSchema\)/)
    expect(commitBody).toContain("executeDml(fullSql, '提交', resultSchema)")
  })

  it('OutputPanel 预览的 INSERT、UPDATE、DELETE 使用同一结果 schema', () => {
    const outputPanel = read('src/components/workbench/OutputPanel.vue')
    const previewBody = functionBody(outputPanel, 'const previewSqlResult = computed', 'const previewSql = computed')

    expect(previewBody).toContain('const schemaName = props.schemaName || undefined')
    expect(previewBody).toMatch(/generateInsertSql\(tableName, row, dbType, schemaName\)/)
    expect(previewBody).toMatch(/generateUpdateSqlsFromChanges\(tableName, changes, pkCols, dbType, schemaName\)/)
    expect(previewBody).toMatch(/generateDeleteSql\(tableName, row, pkCols, dbType, schemaName\)/)
  })

  it('普通 SQL 结果从分页 SQL 冻结 schema，并仅对 schema 型数据库启用推导', () => {
    const workbench = read('src/views/WorkbenchView.vue')
    const applyBody = functionBody(workbench, 'function applyBrowserResult', 'function buildBatchResultSets')

    expect(applyBody).toContain('const strategy = getSchemaStrategy(itemDbType)')
    expect(applyBody).toContain("strategy === 'CATALOG_THEN_SCHEMA' || strategy === 'SCHEMA_ONLY'")
    expect(applyBody).toContain('extractEditableSchemaName(item.paginationSql, itemDbType)')
    expect(applyBody).toContain("const resultSchema = String(tab.schemaName || '').trim() || sqlSchema")
    expect(applyBody).toContain(
      'qualifiedNameParts(itemTableName, itemDbType, itemDatabase, resultSchema)'
    )
    expect(applyBody).toContain('schema: resultSchema')
    expect(applyBody).toContain('qualifiedName,')
  })

  it('活动 schema 切换后，旧结果仍用冻结的 schema 生成全部 DML', () => {
    const result = freezeWorkbenchResultContext({
      tableName: 'orders',
      dbType: 'POSTGRESQL',
      dbName: 'app',
      exportQualifiedName: [],
      readOnly: false,
    }, {
      database: 'app',
      schema: 'old_schema',
      tableName: 'orders',
    })
    const context = getWorkbenchResultContext(result, {
      database: 'app',
      schema: 'new_schema',
      readOnly: false,
    })
    const row = { id: 7, name: 'kiro' }
    const changes = [{ row, colKey: 'name', oldValue: 'old', newValue: 'kiro' }]

    expect(context.schema).toBe('old_schema')
    expect(generateInsertSql('orders', row, context.dbType, context.schema))
      .toContain('INSERT INTO "old_schema"."orders"')
    expect(generateUpdateSqlsFromChanges('orders', changes, ['id'], context.dbType, context.schema)[0])
      .toContain('UPDATE "old_schema"."orders"')
    expect(generateDeleteSql('orders', row, ['id'], context.dbType, context.schema))
      .toContain('DELETE FROM "old_schema"."orders"')
  })
})
