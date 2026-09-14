import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const source = readFileSync('src/views/WorkbenchView.vue', 'utf-8')
// quoteIdentifier / qualifyObjectName / buildSelect 已抽到 utils/workbenchHelpers.ts，
// view 通过 import 复用同一份实现。守卫要跟到新位置，否则「入口唯一」这件事就没人看着了。
const helpers = readFileSync('src/utils/workbenchHelpers.ts', 'utf-8')

describe('SQL 窗口按方言区分上下文层级（对标 Navicat 连接/库/schema）', () => {
  it('工具栏在需要 schema 的方言下渲染第三级 schema 选择器', () => {
    expect(source).toContain('v-if="showSchemaSelector"')
    expect(source).toContain('v-model="selectedWorkbenchSchema"')
    expect(source).toContain('sql-schema-select')
    expect(source).toContain('v-for="s in backendSchemaOptions"')
  })

  it('showSchemaSelector 只对 CATALOG_THEN_SCHEMA / SCHEMA_ONLY 为真', () => {
    expect(source).toContain('const showSchemaSelector = computed(')
    expect(source).toMatch(/strategy === 'CATALOG_THEN_SCHEMA' \|\| strategy === 'SCHEMA_ONLY'/)
  })

  it('SCHEMA_ONLY（Oracle 系）的 schema 候选取"库"层列表', () => {
    expect(source).toContain('const backendSchemaOptions = computed(')
    expect(source).toMatch(/if \(strategy === 'SCHEMA_ONLY'\) return state\.databases/)
  })

  it('selectedWorkbenchSchema 写回 tab 的执行上下文', () => {
    expect(source).toContain('const selectedWorkbenchSchema = computed(')
    expect(source).toContain('setExecutionContext(tabStore.activeTab?.connectionId, selectedWorkbenchDb.value, v)')
  })
})

describe('表名限定改为策略驱动，不再拿库名当 schema', () => {
  it('存在统一的 qualifyObjectName 入口', () => {
    expect(helpers).toContain('function qualifyObjectName(')
    expect(helpers).toContain('qualifiedNameParts(name, t, dbName, schemaName)')
    // view 不得再自建第二份实现，只能 import
    expect(source).not.toContain('function qualifyObjectName(')
    expect(source).toMatch(/import\s*\{[^}]*qualifyObjectName[^}]*\}\s*from\s*'\.\.\/utils\/workbenchHelpers'/s)
  })

  it('buildSelect / buildInsert / buildUpdate / DROP 都走该入口', () => {
    expect(helpers).toContain('return `SELECT *\\nFROM ${qualifyObjectName(table, dbType, dbName, schemaName)};`')
    expect(source).toContain('const ref = qualifyObjectName(table, dbType, dbName, schemaName)')
    expect(source).toContain('const fqObj = qualifyObjectName(objName, dbTypeDropObj, data.dbName, data.schemaName)')
  })

  it('已删除 "有 schema 用 schema，否则用库名" 的错误兜底', () => {
    // 回归：该兜底在 PG 上产生 "postgres"."pg_stat_activity"（relation does not exist），
    // 在 SQLServer 上产生 [testdb].[MY_TBL]（Invalid object name）
    expect(source).not.toContain('else if (dbName) parts.push(q(dbName))')
    expect(source).not.toContain('else if (data.dbName) objParts.push(quoteIdentifier(data.dbName, dbTypeDropObj))')
    // 兜底逻辑会随 qualifyObjectName 一起搬走，所以新位置同样要盯住
    expect(helpers).not.toContain('else if (dbName) parts.push(q(dbName))')
    expect(helpers).not.toMatch(/schemaName\s*\|\|\s*dbName/)
  })

  it('导出限定段由策略计算', () => {
    expect(source).toContain('const qualifiedName = qualifiedNameParts(tableName, dialect, databaseName, schemaName)')
  })

  it('表列表加载按 schema 取，且带 schema 的方言会先取 schema 列表', () => {
    expect(source).toContain('if (needsSchemaSelector(dbType))')
    expect(source).toContain('await dsStore.loadSchemasForDatabase(connId, db)')
    expect(source).toMatch(/await dsStore\.loadTablesForDatabase\(connId, db, (?:selectedWorkbenchSchema\.value \|\| undefined|schema)\)/)
  })
})
