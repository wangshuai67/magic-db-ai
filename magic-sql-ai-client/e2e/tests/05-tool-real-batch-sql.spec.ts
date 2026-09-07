import { test, expect } from '../fixtures/authenticated.fixture'
import {
  openToolsPage,
  openToolCard,
  prepareToolDataSource,
  selectToolConnection,
  cleanupDataSource,
  cleanupMySqlTempTableAndAssertNoResidue,
  cleanupToolRecordsAndAssertNoResidue,
  closeToolDialogs,
  runToolCleanupLifo,
  type ToolCleanupAction,
} from '../helpers/tools-helpers'
import { apiEvictMetadataCache, apiExecuteSelect, apiExecuteSql, apiGetTables } from '../helpers/api-helpers'

test.skip(!/^(1|true|yes|on)$/i.test(process.env.ENABLE_REAL_DB_TESTS?.trim() || ''), '真实 DB 测试需显式开启')
test.use({ trace: 'off', screenshot: 'off', video: 'off' })

function resultTotal(row: Record<string, unknown> | undefined): number {
  if (!row) return Number.NaN
  return Number(Object.entries(row).find(([key]) => key.toLowerCase() === 'total')?.[1])
}

async function assertMySqlTablePresentInCatalogAndMetadata(
  request: Parameters<typeof apiExecuteSelect>[0],
  dsId: number,
  databaseName: string,
  tableName: string,
): Promise<void> {
  const catalog = await apiExecuteSelect(request, {
    dataSourceId: dsId,
    databaseName,
    sql: `SELECT COUNT(*) AS total FROM information_schema.tables WHERE table_schema = '${databaseName.replace(/'/g, "''")}' AND table_name = '${tableName.replace(/'/g, "''")}'`,
  })
  expect(catalog.success, catalog.message).toBe(true)
  expect(resultTotal(catalog.data[0]), `information_schema 应包含 ${databaseName}.${tableName}`).toBe(1)

  await apiEvictMetadataCache(request, dsId)
  const metadataTables = await apiGetTables(request, dsId, databaseName)
  expect(metadataTables, `metadata 应包含 ${databaseName}.${tableName}`).toContain(tableName)
}

test.describe('真实 DB - SQL 脚本执行器', () => {
  test('MySQL 脚本写入唯一临时表并可回查', async ({ page, request }) => {
    test.setTimeout(120000)
    const cleanupActions: ToolCleanupAction[] = []
    let primaryError: unknown

    try {
      const { dsId, name, db, runId } = await prepareToolDataSource(
        request,
        'batch-sql',
        'Percona Server for MySQL',
        'magic_test',
      )
      cleanupActions.push({
        label: `删除临时数据源 ${name}`,
        run: () => cleanupDataSource(request, dsId, name),
      })

      const tableName = `mdb_e2e_${runId}_batch_sql_target`.slice(0, 64)
      cleanupActions.push({
        label: `删除脚本目标表并核验零残留 ${tableName}`,
        run: () => cleanupMySqlTempTableAndAssertNoResidue(request, dsId, db.databaseName, tableName),
      })
      const createTable = await apiExecuteSql(request, {
        dataSourceId: dsId,
        databaseName: db.databaseName,
        sql: `CREATE TABLE \`${tableName}\` (id INT PRIMARY KEY, val VARCHAR(50) NOT NULL)`,
      })
      expect(createTable.success, createTable.message).toBe(true)
      cleanupActions.push({
        label: '删除批量 SQL 工具记录并核验零残留',
        run: () => cleanupToolRecordsAndAssertNoResidue(request, dsId, ['BATCH_SQL']),
      })
      await assertMySqlTablePresentInCatalogAndMetadata(request, dsId, db.databaseName, tableName)

      await openToolsPage(page)
      await openToolCard(page, 'SQL 脚本执行器')
      const dialog = page.locator('.el-dialog:visible').filter({ hasText: 'SQL 脚本执行器' })
      await selectToolConnection(page, name, db.databaseName)
      await expect(dialog).toBeVisible({ timeout: 15000 })
      await dialog.locator('input[type="file"]').setInputFiles({
        name: `${tableName}.sql`,
        mimeType: 'text/plain',
        buffer: Buffer.from(`INSERT INTO \`${tableName}\` (id, val) VALUES (1, 'batch-script');`),
      })
      await expect(dialog).toContainText('1 个文件')
      await expect(dialog).toContainText(/共\s*1\s*条 SQL/)

      const [executeResponse] = await Promise.all([
        page.waitForResponse((response) =>
          response.url().includes('/api/sql/execute') && response.request().method() === 'POST',
        ),
        dialog.getByRole('button', { name: '执行脚本', exact: true }).click(),
      ])
      expect(executeResponse.ok()).toBe(true)
      const executeEnvelope = await executeResponse.json() as { code?: number }
      expect(executeEnvelope.code).toBe(200)
      const resultRow = dialog.locator('.batch-result-row').filter({ hasText: tableName }).first()
      await expect(resultRow).toBeVisible({ timeout: 20000 })
      await expect(resultRow).toContainText('成功')

      const persisted = await apiExecuteSelect(request, {
        dataSourceId: dsId,
        databaseName: db.databaseName,
        sql: `SELECT val FROM \`${tableName}\` WHERE id = 1`,
      })
      expect(persisted.success, persisted.message).toBe(true)
      expect(persisted.data).toEqual([expect.objectContaining({ val: 'batch-script' })])
    } catch (error) {
      primaryError = error
    } finally {
      cleanupActions.push({ label: '关闭 SQL 脚本执行器弹窗', run: () => closeToolDialogs(page) })
      await runToolCleanupLifo(cleanupActions, primaryError)
    }
  })
})
