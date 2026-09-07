import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import {
  test,
  expect,
  type APIRequestContext,
  type TestInfo,
} from '../fixtures/authenticated.fixture'
import {
  openToolsPage,
  openToolCard,
  cleanupMySqlTempTableAndAssertNoResidue,
  closeToolDialogs,
  createToolRunId,
  runToolCleanupLifo,
  type ToolCleanupAction,
} from '../helpers/tools-helpers'
import {
  apiEvictMetadataCache,
  apiExecuteSelect,
  apiExecuteSql,
  apiGetDataSourceList,
  apiGetTables,
  apiGetToolRecords,
} from '../helpers/api-helpers'

test.skip(!/^(1|true|yes|on)$/i.test(process.env.ENABLE_REAL_DB_TESTS?.trim() || ''), '真实 DB 测试需显式开启')
test.use({ trace: 'off', screenshot: 'off', video: 'off' })

const API_BASE_URL = process.env.TEST_BASE_URL || 'http://localhost:18080'
const SOURCE = { id: 1, databaseName: 'testdata' } as const
const TARGET = { id: 549, databaseName: 'magic_test' } as const
const PERCONA_INVENTORY_NAME = 'test-server-percona'

type RuntimeDataSource = Awaited<ReturnType<typeof apiGetDataSourceList>>[number] & { id: number }
type SchemaCompareRecord = Awaited<ReturnType<typeof apiGetToolRecords>>['records'][number] & {
  targetDataSourceId?: number
  targetDatabaseName?: string
}
type PerconaInventoryEntry = {
  name: string
  dbType: string
  host: string
  port: number
  databaseName: string
  serviceSource: string
  ownership: string
  writeFixture: boolean
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function runtimeBlocked(testInfo: TestInfo, detail: string): never {
  testInfo.annotations.push({ type: 'runtime BLOCKED', description: detail })
  throw new Error(`runtime BLOCKED: ${detail}`)
}

function quoteMySqlIdentifier(value: string): string {
  if (!/^mdb_e2e_[a-z0-9_]+$/.test(value)) {
    throw new Error(`拒绝操作非本轮隔离标识符：${value}`)
  }
  return `\`${value}\``
}

function sqlLiteral(value: string): string {
  return `'${value.replace(/'/g, "''")}'`
}

function resultTotal(row: Record<string, unknown> | undefined): number {
  if (!row) return Number.NaN
  return Number(Object.entries(row).find(([key]) => key.toLowerCase() === 'total')?.[1])
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

async function loadPerconaInventoryTarget(testInfo: TestInfo): Promise<PerconaInventoryEntry> {
  const configPath = resolve(process.cwd(), '../config/datasources.test-server.json')
  let document: unknown
  try {
    document = JSON.parse(await readFile(configPath, 'utf8'))
  } catch (error) {
    runtimeBlocked(testInfo, `无法读取严格测试服务器清单：${errorMessage(error)}`)
  }
  if (!isRecord(document) || document.inventoryMode !== 'strict' || !Array.isArray(document.databases)) {
    runtimeBlocked(testInfo, '测试服务器清单必须声明 inventoryMode=strict 且包含 databases 数组')
  }

  const candidates = document.databases.filter(isRecord)
    .filter(entry => entry.name === PERCONA_INVENTORY_NAME)
  if (candidates.length !== 1) {
    runtimeBlocked(testInfo, `Percona 清单条目必须唯一，实际 ${candidates.length} 条`)
  }
  const entry = candidates[0]
  if (
    typeof entry.dbType !== 'string'
    || typeof entry.host !== 'string'
    || typeof entry.port !== 'number'
    || typeof entry.databaseName !== 'string'
    || entry.serviceSource !== 'isolated-test'
    || entry.ownership !== 'TEST_OWNED'
    || entry.writeFixture !== true
  ) {
    runtimeBlocked(
      testInfo,
      `Percona 清单身份/ownership 不满足：name=${PERCONA_INVENTORY_NAME}/type=${String(entry.dbType)}/host=${String(entry.host)}/port=${String(entry.port)}/database=${String(entry.databaseName)}/ownership=${String(entry.ownership)}/writeFixture=${String(entry.writeFixture)}/serviceSource=${String(entry.serviceSource)}`,
    )
  }

  return {
    name: PERCONA_INVENTORY_NAME,
    dbType: entry.dbType,
    host: entry.host,
    port: entry.port,
    databaseName: entry.databaseName,
    serviceSource: entry.serviceSource,
    ownership: entry.ownership,
    writeFixture: entry.writeFixture,
  }
}

async function loadFixedDataSources(
  request: APIRequestContext,
  testInfo: TestInfo,
): Promise<{ source: RuntimeDataSource; target: RuntimeDataSource }> {
  const inventoryTarget = await loadPerconaInventoryTarget(testInfo)
  const dataSources = await apiGetDataSourceList(request)
  const source = dataSources.find(candidate => candidate.id === SOURCE.id)
  if (!source || source.dbType.toUpperCase() !== 'MYSQL' || source.databaseName !== SOURCE.databaseName) {
    runtimeBlocked(
      testInfo,
      `source datasource ${SOURCE.id} 身份不匹配：期望 MYSQL/${SOURCE.databaseName}，实际 ${source?.dbType || 'missing'}/${source?.databaseName || 'missing'}`,
    )
  }

  const target = dataSources.find(candidate => candidate.id === TARGET.id)
  if (!target) {
    runtimeBlocked(testInfo, `target datasource ${TARGET.id} 不存在`)
  }
  const mysqlFamily = /mysql|percona|mariadb|tidb|oceanbase/i.test(target.dbType)
  const identityMatches = inventoryTarget.name === target.name
    && inventoryTarget.dbType.toUpperCase() === target.dbType.toUpperCase()
    && inventoryTarget.databaseName === target.databaseName
    && inventoryTarget.host === target.host
    && inventoryTarget.port === target.port
  if (target.databaseName !== TARGET.databaseName || !mysqlFamily || !identityMatches) {
    runtimeBlocked(
      testInfo,
      `target datasource ${TARGET.id} 与 Percona 清单身份不匹配：runtime=${target.name}/${target.dbType}/${target.host || 'missing'}:${String(target.port)}/${target.databaseName}，inventory=${inventoryTarget.name}/${inventoryTarget.dbType}/${inventoryTarget.host}:${inventoryTarget.port}/${inventoryTarget.databaseName}`,
    )
  }

  return {
    source: source as RuntimeDataSource,
    target: target as RuntimeDataSource,
  }
}

async function assertMySqlTablePresentInCatalogAndMetadata(
  request: APIRequestContext,
  dsId: number,
  databaseName: string,
  tableName: string,
): Promise<void> {
  const catalog = await apiExecuteSelect(request, {
    dataSourceId: dsId,
    databaseName,
    sql: `SELECT COUNT(*) AS total FROM information_schema.tables WHERE table_schema = ${sqlLiteral(databaseName)} AND table_name = ${sqlLiteral(tableName)}`,
  })
  expect(catalog.success, catalog.message).toBe(true)
  expect(resultTotal(catalog.data[0]), `information_schema 应包含 ${databaseName}.${tableName}`).toBe(1)

  await apiEvictMetadataCache(request, dsId)
  const metadataTables = await apiGetTables(request, dsId, databaseName)
  expect(metadataTables, `metadata 应包含 ${databaseName}.${tableName}`).toContain(tableName)
}

async function listMatchingSchemaCompareRecords(request: APIRequestContext): Promise<SchemaCompareRecord[]> {
  const matching: SchemaCompareRecord[] = []
  let fetched = 0
  let total = 0
  let page = 1
  do {
    const result = await apiGetToolRecords(request, {
      toolType: 'SCHEMA_COMPARE',
      dataSourceId: SOURCE.id,
      page,
      pageSize: 100,
    })
    const records = result.records as SchemaCompareRecord[]
    total = result.total
    fetched += records.length
    matching.push(...records.filter(record =>
      record.databaseName === SOURCE.databaseName
      && record.targetDataSourceId === TARGET.id
      && record.targetDatabaseName === TARGET.databaseName,
    ))
    if (records.length === 0) break
    page += 1
  } while (fetched < total)
  return matching
}

async function cleanupNewSchemaCompareRecordsAndAssertNoResidue(
  request: APIRequestContext,
  baselineIds: ReadonlySet<number>,
): Promise<void> {
  const failures: string[] = []
  const records = (await listMatchingSchemaCompareRecords(request))
    .filter(record => !baselineIds.has(record.id))
  for (const record of [...records].reverse()) {
    try {
      const response = await request.delete(`${API_BASE_URL}/api/tool-records/${record.id}`)
      const envelope = await response.json().catch(() => ({})) as { code?: number; message?: string }
      if (!response.ok() || envelope.code !== 200) {
        throw new Error(`HTTP ${response.status()}，code=${String(envelope.code)}，message=${envelope.message || '无'}`)
      }
    } catch (error) {
      failures.push(`删除工具记录 ${record.id}: ${errorMessage(error)}`)
    }
  }

  try {
    const remaining = (await listMatchingSchemaCompareRecords(request))
      .filter(record => !baselineIds.has(record.id))
    if (remaining.length) {
      throw new Error(`仍残留本轮记录 id=${remaining.map(record => record.id).join(',')}`)
    }
  } catch (error) {
    failures.push(`工具记录零残留核验失败：${errorMessage(error)}`)
  }
  if (failures.length) throw new Error(failures.join('；'))
}

test.describe('真实 DB - 结构对比', () => {
  test('MySQL 跨隔离数据源唯一表结构差异可见', async ({ page, request }, testInfo) => {
    test.setTimeout(120000)
    const cleanupActions: ToolCleanupAction[] = []
    let primaryError: unknown

    try {
      const { source, target } = await loadFixedDataSources(request, testInfo)
      const runId = createToolRunId()
      const tableName = `mdb_e2e_${runId}_schema_compare`.slice(0, 64)
      const quotedTable = quoteMySqlIdentifier(tableName)

      cleanupActions.push({
        label: `删除目标唯一表并核验零残留 ${TARGET.databaseName}.${tableName}`,
        run: () => cleanupMySqlTempTableAndAssertNoResidue(
          request,
          TARGET.id,
          TARGET.databaseName,
          tableName,
        ),
      })
      const createTargetTable = await apiExecuteSql(request, {
        dataSourceId: TARGET.id,
        databaseName: TARGET.databaseName,
        sql: `CREATE TABLE ${quotedTable} (id INT PRIMARY KEY, target_only VARCHAR(50) NOT NULL)`,
      })
      expect(createTargetTable.success, createTargetTable.message).toBe(true)
      await assertMySqlTablePresentInCatalogAndMetadata(
        request,
        TARGET.id,
        TARGET.databaseName,
        tableName,
      )

      const baselineRecordIds = new Set(
        (await listMatchingSchemaCompareRecords(request)).map(record => record.id),
      )
      cleanupActions.push({
        label: '删除本轮结构对比工具记录并核验零残留',
        run: () => cleanupNewSchemaCompareRecordsAndAssertNoResidue(request, baselineRecordIds),
      })

      await openToolsPage(page)
      await openToolCard(page, '结构对比')
      const dialog = page.locator('.tool-host-dialog').filter({ hasText: '结构对比' }).last()
      await expect(dialog).toBeVisible()

      async function chooseVisibleOption(index: number, optionText: string) {
        await dialog.locator('.el-select').nth(index).click()
        await page.waitForSelector('.el-select-dropdown__item:visible', { timeout: 10000 })
        await page.locator('.el-select-dropdown__item:visible').filter({ hasText: optionText }).last().click()
      }
      await chooseVisibleOption(0, source.name)
      await chooseVisibleOption(1, SOURCE.databaseName)
      await chooseVisibleOption(2, target.name)
      await chooseVisibleOption(3, TARGET.databaseName)

      const [compareResponse] = await Promise.all([
        page.waitForResponse(response =>
          response.url().includes('/api/schema-compare') && response.request().method() === 'POST',
        ),
        dialog.locator('.compare-arrow button').click(),
      ])
      expect(compareResponse.request().postDataJSON()).toEqual({
        sourceDataSourceId: SOURCE.id,
        sourceDatabaseName: SOURCE.databaseName,
        targetDataSourceId: TARGET.id,
        targetDatabaseName: TARGET.databaseName,
      })
      expect(compareResponse.ok()).toBe(true)
      const compareEnvelope = await compareResponse.json() as { code?: number }
      expect(compareEnvelope.code).toBe(200)
      await expect(dialog.locator('.diff-summary')).toBeVisible({ timeout: 30000 })
      const targetDiff = dialog.locator('.diff-list .el-collapse-item').filter({ hasText: tableName }).first()
      await expect(targetDiff).toBeVisible()
      await expect(targetDiff).toContainText(/新增|删除/)
      await expect.poll(async () => (
        (await listMatchingSchemaCompareRecords(request))
          .filter(record => !baselineRecordIds.has(record.id)).length
      ), {
        timeout: 10000,
        message: '结构对比应生成且仅生成一条本轮工具记录',
      }).toBe(1)
    } catch (error) {
      primaryError = error
    } finally {
      cleanupActions.push({ label: '关闭结构对比弹窗', run: () => closeToolDialogs(page) })
      await runToolCleanupLifo(cleanupActions, primaryError)
    }
  })
})
