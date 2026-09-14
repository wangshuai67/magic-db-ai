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

const ENABLED = /^(1|true|yes|on)$/i.test(process.env.ENABLE_FOUR_DB_MATRIX?.trim() || '')
const API_BASE_URL = `${process.env.TEST_BASE_URL || 'http://localhost:18080'}/api`
const RUN_ID = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
const TARGETS = selectedFourDbEngines()

type SchemaHint = {
  tables?: string[]
  columns?: Record<string, string[]>
  columnDetails?: Record<string, string[]>
}

test.skip(!ENABLED, '四库真实矩阵需显式设置 ENABLE_FOUR_DB_MATRIX=1')
test.describe.configure({ mode: 'serial' })

test('四库 AI 上下文配置门禁', () => {
  const configured = requireFourDbConfigs()
  expect(configured.map(target => target.engine)).toEqual(TARGETS)
  if (!process.env.E2E_FOUR_DB_ONLY) expect(configured).toHaveLength(4)
})

for (const engine of TARGETS) {
  test(`[${engine}] 真实 schema context + 精确 SQL 上下文 + 只读执行`, async ({ request }) => {
    test.setTimeout(180_000)
    const config = getDatabaseByType(engine)
    if (!config) throw new Error(`Four-database AI context gate BLOCKED: ${engine} configuration is unavailable`)

    const dialect = FOUR_DB_DIALECTS[engine]
    const databaseName = dialect.executionDatabaseName(config)
    const tableName = fourDbTableName(engine, `ai_${RUN_ID}`)
    const expectedTable = engine === 'Oracle' ? tableName.toUpperCase() : tableName.toLowerCase()
    const connectionName = `E2E-FourDB-AI-${engine}-${RUN_ID}`
    let dataSourceId: number | undefined
    let tableCreated = false
    let primaryError: unknown

    try {
      dataSourceId = await apiCreateDataSource(request, { ...config, name: connectionName })
      const created = await apiExecuteSql(request, {
        dataSourceId,
        databaseName,
        schemaName: dialect.schemaName,
        sql: dialect.createTableSql(tableName),
      })
      expect(created.success, created.message).toBe(true)
      tableCreated = true
      for (const sql of dialect.insertRowsSql(tableName)) {
        const inserted = await apiExecuteSql(request, {
          dataSourceId,
          databaseName,
          schemaName: dialect.schemaName,
          sql,
        })
        expect(inserted.success, inserted.message).toBe(true)
      }
      await apiEvictMetadataCache(request, dataSourceId)

      const smart = await getSchemaContext(request, '/metadata/smart-schema-context', {
        dataSourceId,
        databaseName,
        schemaName: dialect.schemaName,
        query: `查询表 ${tableName} 的 id、name、note`,
      })
      assertSchemaHint(smart, expectedTable)

      const exact = await postSqlSchemaContext(request, {
        dataSourceId,
        databaseName,
        schemaName: dialect.schemaName,
        sql: dialect.baseSelectSql(tableName),
      })
      assertSchemaHint(exact, expectedTable)
      expect(exact.tables).toHaveLength(1)

      const selected = await apiExecuteSelect(request, {
        dataSourceId,
        databaseName,
        schemaName: dialect.schemaName,
        sql: `${dialect.baseSelectSql(tableName)} ORDER BY ${dialect.quoteIdentifier('id')}`,
        maxRows: 10,
      })
      expect(selected.success, selected.message).toBe(true)
      expect(selected.data).toHaveLength(4)
    } catch (error) {
      primaryError = error
      throw error
    } finally {
      const cleanup = []
      if (dataSourceId && tableCreated) {
        cleanup.push({
          label: `${engine} drop ${tableName}`,
          run: () => runCleanupAllowingMissingObject(`drop ${tableName}`, () => apiExecuteSql(request, {
            dataSourceId: dataSourceId!,
            databaseName,
            schemaName: dialect.schemaName,
            sql: dialect.dropTableSql(tableName),
          })),
        })
        cleanup.push({
          label: `${engine} residue ${tableName}`,
          run: async () => {
            const residue = await apiExecuteSql(request, {
              dataSourceId: dataSourceId!,
              databaseName,
              schemaName: dialect.schemaName,
              sql: dialect.residueSql(tableName),
            })
            if (!residue.success) throw new Error(residue.message)
            const count = Number(Object.values(residue.data?.[0] || {})[0] ?? Number.NaN)
            if (count !== 0) throw new Error(`${engine} AI context cleanup residue=${count} for ${tableName}`)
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
        await runCleanupActions(cleanup, `${engine} four-db AI context`)
      } catch (cleanupError) {
        if (primaryError) throw new AggregateError([primaryError, cleanupError], `${engine} test and cleanup both failed`)
        throw cleanupError
      }
    }
  })
}

async function getSchemaContext(
  request: APIRequestContext,
  path: string,
  params: Record<string, string | number | undefined>,
): Promise<SchemaHint> {
  const response = await request.get(`${API_BASE_URL}${path}`, { params })
  const body = await response.json() as { code?: number; message?: string; data?: SchemaHint }
  expect(response.ok(), body.message).toBe(true)
  expect(body.code, body.message).toBe(200)
  return body.data || {}
}

async function postSqlSchemaContext(
  request: APIRequestContext,
  params: { dataSourceId: number; databaseName: string; schemaName?: string; sql: string },
): Promise<SchemaHint> {
  const response = await request.post(`${API_BASE_URL}/metadata/sql-schema-context`, {
    params: {
      dataSourceId: params.dataSourceId,
      databaseName: params.databaseName,
      schemaName: params.schemaName,
    },
    data: { sql: params.sql },
  })
  const body = await response.json() as { code?: number; message?: string; data?: SchemaHint }
  expect(response.ok(), body.message).toBe(true)
  expect(body.code, body.message).toBe(200)
  return body.data || {}
}

function assertSchemaHint(hint: SchemaHint, expectedTable: string): void {
  const normalizedTables = (hint.tables || []).map(table => table.toLowerCase())
  const tableIndex = normalizedTables.findIndex(table => table === expectedTable.toLowerCase())
  expect(tableIndex, `schema context tables=${JSON.stringify(hint.tables || [])}`).toBeGreaterThanOrEqual(0)

  const tableKey = Object.keys(hint.columnDetails || hint.columns || {})
    .find(key => key.toLowerCase() === expectedTable.toLowerCase())
  expect(tableKey, `schema context columns missing ${expectedTable}`).toBeDefined()
  const columns = (hint.columnDetails?.[tableKey!] || hint.columns?.[tableKey!] || [])
    .join(' ')
    .toLowerCase()
  for (const column of ['id', 'name', 'note']) expect(columns).toContain(column)
}
