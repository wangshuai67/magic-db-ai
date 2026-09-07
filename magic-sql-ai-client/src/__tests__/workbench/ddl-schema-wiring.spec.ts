import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const designer = readFileSync('src/components/workbench/TableDesigner.vue', 'utf-8')
const outputPanel = readFileSync('src/components/workbench/OutputPanel.vue', 'utf-8')
const workbench = readFileSync('src/views/WorkbenchView.vue', 'utf-8')

describe('TableDesigner 的 DDL 预览带 schema', () => {
  it('按方言决定是否写 schema 前缀', () => {
    expect(designer).toContain('const ddlSchemaName = computed(')
    expect(designer).toContain("needsSchemaSelector(props.dbType) ? (props.schemaName || undefined) : undefined")
  })

  it('ALTER / CREATE 预览都传入 ddlSchemaName', () => {
    // 回归：预览以前完全不带 schema，SQLServer 下"在 sales 建表"实际建到 dbo
    expect(designer).toContain('tableOptions, oldTableOptions, ddlSchemaName.value')
    expect(designer).toContain('foreignKeys, checkConstraints, tableOptions, ddlSchemaName.value')
  })
})

describe('Workbench 当前语句使用方言感知切分器', () => {
  it('复用 currentSqlStatement 缓存与解析，不保留本地分号状态机', () => {
    expect(workbench).toContain('currentSqlStatementCacheForText(')
    expect(workbench).toContain('resolveCurrentSqlStatement(')
    expect(workbench).toContain('activeConnObj.value?.dbType')
    expect(workbench).not.toContain("type State = 'normal' | 'single_quote' | 'double_quote' | 'line_comment' | 'block_comment'")
  })
})

describe('表与触发器删除带 schema', () => {
  it('Workbench 表删除复用 generator 并传节点 schema', () => {
    expect(workbench).toContain("import { generateDropTableSql } from '../utils/ddlGenerator'")
    expect(workbench).toContain('generateDropTableSql(objectName, dbType, node.schemaName || undefined)')
  })

  it('TableDesigner 触发器删除把 props schema 传给 generator', () => {
    expect(designer).toContain('generateDropTriggerSql(trigger.triggerName, tableName.value, props.dbType, props.schemaName || undefined)')
    expect(designer).not.toContain('generateDropTriggerSql(trigger.triggerName, tableName.value, props.dbType)')
  })
})

describe('OutputPanel 的 FK / 导出 INSERT 带 schema', () => {
  it('提供 tRef 并按方言加前缀', () => {
    expect(outputPanel).toContain('function tRef(name: string): string')
    expect(outputPanel).toContain("needsSchemaSelector(dbType) ? (props.schemaName || '') : ''")
  })

  it('所有 ALTER TABLE 都走 tRef，不再用裸 qId(table)', () => {
    expect(outputPanel).not.toContain('ALTER TABLE ${qId(table)}')
    expect(outputPanel.match(/ALTER TABLE \$\{tRef\(table\)\}/g)?.length).toBeGreaterThanOrEqual(17)
  })

  it('导出 INSERT 限定表名并引用列名', () => {
    expect(outputPanel).toContain("INSERT INTO ${tRef(table)} (${cols.map(c => qId(c)).join(', ')})")
  })
})

describe('AI 造数 INSERT 带 schema', () => {
  it('需要 schema 的方言走 qualifyObjectName', () => {
    expect(workbench).toContain('const tableRef = needsSchemaSelector(dbType)')
    expect(workbench).toContain('INSERT INTO ${tableRef}')
  })
})
