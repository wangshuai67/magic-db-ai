import { expect, test } from '../fixtures/authenticated.fixture'
import {
  apiCreateDataSource,
  apiDeleteDataSource,
  apiExecuteSelect,
  apiExecuteSql,
  apiGetDataSourceList,
} from '../helpers/api-helpers'
import { runCleanupActions, runCleanupAllowingMissingObject } from '../helpers/cleanup-helpers'
import { FOUR_DB_DIALECTS, fourDbTableName, requireFourDbConfigs, selectedFourDbEngines } from '../config/four-db-matrix'
import { getDatabaseByType } from '../config/databases'

const ENABLED = /^(1|true|yes|on)$/i.test(process.env.ENABLE_FOUR_DB_MATRIX?.trim() || '')
const RUN_ID = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
const TARGETS = selectedFourDbEngines()
const BIG_INTEGER = '9007199254740993'
const DECIMAL_VALUE = '123456789012345.678901'
const TEXT_VALUE = `中文 Emoji 😀 apostrophe O'Reilly path\\segment ${'长文本'.repeat(128)}`
const BINARY_BASE64 = 'AP8Q'
const TIMESTAMP_PREFIX = '2026-09-10 12:34:56.123456'

type TypeDialect = {
  create(table: string): string
  insert(table: string): string
  invalidInsert(table: string): string
}

const TYPES: Record<string, TypeDialect> = {
  MySQL: {
    create: t => `CREATE TABLE \`${t}\` (id BIGINT PRIMARY KEY, big_value BIGINT, decimal_value DECIMAL(30,6), unicode_value LONGTEXT, nullable_value VARCHAR(20), binary_value VARBINARY(16), timestamp_value DATETIME(6))`,
    insert: t => `INSERT INTO \`${t}\` VALUES (1, ${BIG_INTEGER}, ${DECIMAL_VALUE}, '${mysqlString(TEXT_VALUE)}', NULL, X'00FF10', '${TIMESTAMP_PREFIX}')`,
    invalidInsert: t => `INSERT INTO \`${t}\` (id, decimal_value) VALUES (2, 'not-a-number')`,
  },
  PostgreSQL: {
    create: t => `CREATE TABLE "public"."${t}" (id BIGINT PRIMARY KEY, big_value BIGINT, decimal_value NUMERIC(30,6), unicode_value TEXT, nullable_value VARCHAR(20), binary_value BYTEA, timestamp_value TIMESTAMP(6))`,
    insert: t => `INSERT INTO "public"."${t}" VALUES (1, ${BIG_INTEGER}, ${DECIMAL_VALUE}, '${sqlString(TEXT_VALUE)}', NULL, decode('00ff10', 'hex'), TIMESTAMP '${TIMESTAMP_PREFIX}')`,
    invalidInsert: t => `INSERT INTO "public"."${t}" (id, decimal_value) VALUES (2, 'not-a-number')`,
  },
  SQLServer: {
    create: t => `CREATE TABLE [dbo].[${t}] (id BIGINT PRIMARY KEY, big_value BIGINT, decimal_value DECIMAL(30,6), unicode_value NVARCHAR(MAX), nullable_value NVARCHAR(20), binary_value VARBINARY(16), timestamp_value DATETIME2(6))`,
    insert: t => `INSERT INTO [dbo].[${t}] VALUES (1, ${BIG_INTEGER}, ${DECIMAL_VALUE}, N'${sqlString(TEXT_VALUE)}', NULL, 0x00FF10, '${TIMESTAMP_PREFIX}')`,
    invalidInsert: t => `INSERT INTO [dbo].[${t}] (id, decimal_value) VALUES (2, 'not-a-number')`,
  },
  Oracle: {
    create: t => `CREATE TABLE "${t}" (id NUMBER(19) PRIMARY KEY, big_value NUMBER(19), decimal_value NUMBER(30,6), unicode_value CLOB, nullable_value VARCHAR2(20), binary_value RAW(16), timestamp_value TIMESTAMP(6))`,
    insert: t => `INSERT INTO "${t}" VALUES (1, ${BIG_INTEGER}, ${DECIMAL_VALUE}, '${sqlString(TEXT_VALUE)}', NULL, HEXTORAW('00FF10'), TIMESTAMP '${TIMESTAMP_PREFIX}')`,
    invalidInsert: t => `INSERT INTO "${t}" (id, decimal_value) VALUES (2, 'not-a-number')`,
  },
}

test.skip(!ENABLED, '四库真实矩阵需显式设置 ENABLE_FOUR_DB_MATRIX=1')
test.describe.configure({ mode: 'serial' })

test('四库类型边界配置门禁', () => {
  const configured = requireFourDbConfigs()
  expect(configured.map(target => target.engine)).toEqual(TARGETS)
  if (!process.env.E2E_FOUR_DB_ONLY) expect(configured).toHaveLength(4)
})

for (const engine of TARGETS) {
  test(`[${engine}] 精度 + Unicode/Emoji + NULL + 长文本 + 二进制 + 时间 + 约束错误恢复`, async ({ request }) => {
    test.setTimeout(150_000)
    const config = getDatabaseByType(engine)
    if (!config) throw new Error(`Four-database type boundary gate BLOCKED: ${engine} configuration is unavailable`)
    const dialect = FOUR_DB_DIALECTS[engine]
    const typeDialect = TYPES[engine]
    const databaseName = dialect.executionDatabaseName(config)
    const tableName = fourDbTableName(engine, `types_${RUN_ID}`)
    const connectionName = `E2E-FourDB-Types-${engine}-${RUN_ID}`
    let dataSourceId: number | undefined
    let tableCreated = false
    let primaryError: unknown

    try {
      dataSourceId = await apiCreateDataSource(request, { ...config, name: connectionName })
      const created = await apiExecuteSql(request, { dataSourceId, databaseName, schemaName: dialect.schemaName, sql: typeDialect.create(tableName) })
      expect(created.success, created.message).toBe(true)
      tableCreated = true
      const inserted = await apiExecuteSql(request, { dataSourceId, databaseName, schemaName: dialect.schemaName, sql: typeDialect.insert(tableName) })
      expect(inserted.success, inserted.message).toBe(true)

      const selected = await apiExecuteSelect(request, {
        dataSourceId,
        databaseName,
        schemaName: dialect.schemaName,
        sql: `SELECT * FROM ${dialect.qualifyTable(tableName)}`,
        maxRows: 10,
      })
      expect(selected.success, selected.message).toBe(true)
      expect(selected.data).toHaveLength(1)
      const row = upperKeys(selected.data[0])
      expect(String(row.BIG_VALUE)).toBe(BIG_INTEGER)
      expect(String(row.DECIMAL_VALUE)).toBe(DECIMAL_VALUE)
      expect(String(row.UNICODE_VALUE)).toBe(TEXT_VALUE)
      expect(row.NULLABLE_VALUE).toBeNull()
      expect(String(row.BINARY_VALUE)).toBe(BINARY_BASE64)
      expect(String(row.TIMESTAMP_VALUE)).toMatch(/^2026-09-10 12:34:56\.123456/)

      const duplicate = await apiExecuteSql(request, {
        dataSourceId,
        databaseName,
        schemaName: dialect.schemaName,
        sql: typeDialect.insert(tableName),
      })
      expect(duplicate.success, '重复主键必须失败').toBe(false)
      expect(duplicate.message).toBeTruthy()

      const invalidType = await apiExecuteSql(request, {
        dataSourceId,
        databaseName,
        schemaName: dialect.schemaName,
        sql: typeDialect.invalidInsert(tableName),
      })
      expect(invalidType.success, '非法数值类型必须失败').toBe(false)
      expect(invalidType.message).toBeTruthy()

      const recovered = await apiExecuteSelect(request, {
        dataSourceId,
        databaseName,
        schemaName: dialect.schemaName,
        sql: `SELECT COUNT(*) AS row_count FROM ${dialect.qualifyTable(tableName)}`,
        maxRows: 1,
      })
      expect(recovered.success, recovered.message).toBe(true)
      expect(Number(Object.values(recovered.data[0] || {})[0])).toBe(1)
    } catch (error) {
      primaryError = error
      throw error
    } finally {
      const cleanup = []
      if (dataSourceId && tableCreated) {
        cleanup.push({
          label: `${engine} drop type boundary table`,
          run: () => runCleanupAllowingMissingObject(`drop ${tableName}`, () => apiExecuteSql(request, {
            dataSourceId: dataSourceId!, databaseName, schemaName: dialect.schemaName, sql: dialect.dropTableSql(tableName),
          })),
        })
        cleanup.push({
          label: `${engine} type table residue`,
          run: async () => {
            const residue = await apiExecuteSql(request, {
              dataSourceId: dataSourceId!, databaseName, schemaName: dialect.schemaName, sql: dialect.residueSql(tableName),
            })
            const count = Number(Object.values(residue.data?.[0] || {})[0] ?? Number.NaN)
            if (!residue.success || count !== 0) throw new Error(`${engine} type table residue=${count}`)
          },
        })
      }
      if (dataSourceId) cleanup.push({ label: `${engine} delete type datasource`, run: () => apiDeleteDataSource(request, dataSourceId!) })
      cleanup.push({
        label: `${engine} type datasource residue`,
        run: async () => {
          const residue = (await apiGetDataSourceList(request)).filter(item => item.name === connectionName)
          if (residue.length) throw new Error(`${engine} type datasource residue=${residue.length}`)
        },
      })
      try {
        await runCleanupActions(cleanup, `${engine} four-db type boundary`)
      } catch (cleanupError) {
        if (primaryError) throw new AggregateError([primaryError, cleanupError], `${engine} test and cleanup both failed`)
        throw cleanupError
      }
    }
  })
}

function upperKeys(row: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(row).map(([key, value]) => [key.toUpperCase(), value]))
}

function sqlString(value: string): string {
  return value.replace(/'/g, "''")
}

function mysqlString(value: string): string {
  return sqlString(value.replace(/\\/g, '\\\\'))
}
