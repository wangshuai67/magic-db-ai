import { expect, test, type APIRequestContext } from '../fixtures/authenticated.fixture'
import {
  apiCreateDataSource,
  apiDeleteDataSource,
  apiEvictMetadataCache,
  apiExecuteSelect,
  apiExecuteSql,
} from '../helpers/api-helpers'
import { runCleanupActions, runCleanupAllowingMissingObject } from '../helpers/cleanup-helpers'
import {
  FOUR_DB_DIALECTS,
  fourDbTableName,
  requireFourDbConfigs,
  selectedFourDbEngines,
} from '../config/four-db-matrix'
import { getDatabaseByType } from '../config/databases'

/**
 * 四库真实 AI 设计表闭环门禁：
 * 真实 Provider（默认 deepseek，可用 REAL_AI_PROVIDER 覆盖）按方言生成 CREATE TABLE，
 * 经后端 AiDdlValidator 完整性校验后必须在目标库真实执行成功，并用 metadata 回查
 * 字段与主键，最后 drop + residue=0 + 删除临时数据源。
 *
 * 与 35-four-db-ai-context.spec.ts 的区别：本套件走真实模型生成 DDL（会花真钱、依赖网络），
 * 因此需要同时显式开启 ENABLE_FOUR_DB_MATRIX=1 与 ENABLE_REAL_AI_TESTS=1。
 */
const MATRIX_ENABLED = /^(1|true|yes|on)$/i.test(process.env.ENABLE_FOUR_DB_MATRIX?.trim() || '')
const REAL_AI_ENABLED = /^(1|true|yes|on)$/i.test(process.env.ENABLE_REAL_AI_TESTS?.trim() || '')
const ENABLED = MATRIX_ENABLED && REAL_AI_ENABLED
const PROVIDER = process.env.REAL_AI_PROVIDER || 'deepseek'
const API_BASE_URL = `${process.env.TEST_BASE_URL || 'http://localhost:18080'}/api`
const RUN_ID = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
const TARGETS = selectedFourDbEngines()

test.skip(!ENABLED, '四库真实 AI 设计表需显式设置 ENABLE_FOUR_DB_MATRIX=1 且 ENABLE_REAL_AI_TESTS=1')
test.describe.configure({ mode: 'serial' })

test('四库 AI 设计表配置门禁', () => {
  const configured = requireFourDbConfigs()
  expect(configured.map(target => target.engine)).toEqual(TARGETS)
  if (!process.env.E2E_FOUR_DB_ONLY) expect(configured).toHaveLength(4)
})

/** 与后端 AiDdlValidator 同语义的轻量扫描：CREATE TABLE 存在、括号平衡、引号闭合。 */
function isCompleteCreateTable(ddl: string): boolean {
  if (!ddl || !/\bCREATE\s+TABLE\b/i.test(ddl)) return false
  let depth = 0
  let inString = false
  let quote = ''
  for (let i = 0; i < ddl.length; i++) {
    const ch = ddl[i]
    if (inString) {
      if (ch === quote) {
        if (quote === "'" && ddl[i + 1] === "'") i++
        else inString = false
      }
      continue
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      inString = true
      quote = ch
    } else if (ch === '(') {
      depth++
    } else if (ch === ')' && --depth < 0) {
      return false
    }
  }
  return !inString && depth === 0
}

/** 从 DDL 中提取实际表名（取最后一个标识符段，兼容 schema 限定与各方言引号）。 */
function extractTableName(engine: string, ddl: string): string {
  const match = ddl.match(/CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?([^\s(]+)/i)
  if (!match) throw new Error(`cannot extract table name from DDL: ${ddl.slice(0, 120)}`)
  const last = match[1].split('.').pop()!.replace(/[`"[\]]/g, '')
  if (!/^[A-Za-z0-9_]+$/.test(last)) throw new Error(`bad table name token: ${match[1]}`)
  return engine === 'Oracle' ? last.toUpperCase() : last
}

for (const engine of TARGETS) {
  test(`[${engine}] 真实 AI 设计表 DDL 生成、执行、metadata 回查与清理`, async ({ request }) => {
    test.setTimeout(240_000)
    const config = getDatabaseByType(engine)
    if (!config) throw new Error(`Four-database AI design gate BLOCKED: ${engine} configuration is unavailable`)

    const dialect = FOUR_DB_DIALECTS[engine]
    const databaseName = dialect.executionDatabaseName(config)
    // Oracle 表名控制在 20 字符内：模型会在表名上加 PK_/IDX_ 等约束前缀，
    // 表名贴近 30 字符上限时派生约束名必然超长（ORA-00972）。
    const requested = engine === 'Oracle'
      ? `E2E_AI_${RUN_ID}`.replace(/[^A-Z0-9_]/g, '_').slice(0, 20).toUpperCase()
      : fourDbTableName(engine, `ai_${RUN_ID}`)
    const connectionName = `E2E-FourDB-AIDesign-${engine}-${RUN_ID}`
    let dataSourceId: number | undefined
    let actualTable = ''
    let tableCreated = false
    let primaryError: unknown

    try {
      dataSourceId = await apiCreateDataSource(request, { ...config, name: connectionName })

      const designResponse = await request.post(`${API_BASE_URL}/ai/design-table`, {
        data: {
          dbType: engine,
          modelProvider: PROVIDER,
          description: `设计${engine}表 ${requested}，包含 id、name、amount 三个字段，id 为主键。`,
        },
        timeout: 180_000,
      })
      const designBody = await designResponse.json() as { code?: number; message?: string; data?: { ddl?: string } }
      expect(designResponse.ok(), designBody.message).toBe(true)
      expect(designBody.code, designBody.message).toBe(200)
      const ddl = String(designBody.data?.ddl || '')
      // 后端已拒绝不完整 DDL；这里二次断言，防止未来网关/解析层把校验绕开
      expect(isCompleteCreateTable(ddl), `DDL incomplete: ${ddl.slice(0, 200)}`).toBe(true)
      actualTable = extractTableName(engine, ddl)

      const created = await apiExecuteSql(request, {
        dataSourceId, databaseName, schemaName: dialect.schemaName, sql: ddl,
      })
      expect(created.success, created.message).toBe(true)
      tableCreated = true

      await apiEvictMetadataCache(request, dataSourceId)
      const detailResponse = await request.get(`${API_BASE_URL}/metadata/table-detail`, {
        params: {
          dataSourceId,
          databaseName,
          ...(dialect.schemaName ? { schemaName: dialect.schemaName } : {}),
          tableName: actualTable,
        },
      })
      const detailBody = await detailResponse.json() as {
        code?: number; message?: string; data?: { columns?: Array<{ columnName?: string; primaryKey?: boolean }> }
      }
      expect(detailResponse.ok(), detailBody.message).toBe(true)
      expect(detailBody.code, detailBody.message).toBe(200)
      const columns = (detailBody.data?.columns || []).map(column => String(column.columnName || '').toLowerCase())
      for (const field of ['id', 'name', 'amount']) expect(columns, `columns=${columns.join(',')}`).toContain(field)
      expect(detailBody.data?.columns?.some(column => column.primaryKey), 'primary key missing in metadata').toBe(true)
    } catch (error) {
      primaryError = error
      throw error
    } finally {
      const cleanup = []
      if (dataSourceId && tableCreated && actualTable) {
        cleanup.push({
          label: `${engine} drop ${actualTable}`,
          run: () => runCleanupAllowingMissingObject(`drop ${actualTable}`, () => apiExecuteSql(request, {
            dataSourceId: dataSourceId!,
            databaseName,
            schemaName: dialect.schemaName,
            sql: dialect.dropTableSql(actualTable),
          })),
        })
        cleanup.push({
          label: `${engine} residue ${actualTable}`,
          run: async () => {
            const residue = await apiExecuteSql(request, {
              dataSourceId: dataSourceId!,
              databaseName,
              schemaName: dialect.schemaName,
              sql: dialect.residueSql(actualTable),
            })
            if (!residue.success) throw new Error(residue.message)
            const count = Number(Object.values(residue.data?.[0] || {})[0] ?? Number.NaN)
            if (count !== 0) throw new Error(`${engine} AI design cleanup residue=${count} for ${actualTable}`)
          },
        })
      }
      if (dataSourceId) {
        cleanup.push({
          label: `${engine} delete datasource ${dataSourceId}`,
          run: () => apiDeleteDataSource(request, dataSourceId!),
        })
      }
      try {
        await runCleanupActions(cleanup, `${engine} four-db AI design table`)
      } catch (cleanupError) {
        if (primaryError) throw new AggregateError([primaryError, cleanupError], `${engine} test and cleanup both failed`)
        throw cleanupError
      }
    }
  })
}
