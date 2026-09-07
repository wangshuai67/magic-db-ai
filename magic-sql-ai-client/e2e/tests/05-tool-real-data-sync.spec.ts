import { test, expect } from '../fixtures/authenticated.fixture'
import {
  openToolsPage,
  openToolCard,
  selectToolConnection,
  prepareToolDataSource,
  cleanupDataSource,
  cleanupMySqlTempTableAndAssertNoResidue,
  cleanupToolRecordsAndAssertNoResidue,
  closeToolDialogs,
  createTempTable,
  runToolCleanupLifo,
  type ToolCleanupAction,
} from '../helpers/tools-helpers'
import { apiGetDatabases } from '../helpers/api-helpers'

test.skip(!/^(1|true|yes|on)$/i.test(process.env.ENABLE_REAL_DB_TESTS?.trim() || ''), '真实 DB 测试需显式开启')
test.use({ trace: 'off', screenshot: 'off', video: 'off' })

test.describe('真实 DB - 数据同步', () => {
  test('MySQL 跨库结构同步完成对比并生成脚本', async ({ page, request }) => {
    test.setTimeout(120000)
    const cleanupActions: ToolCleanupAction[] = []
    let primaryError: unknown

    try {
      const { dsId, name, db, runId } = await prepareToolDataSource(
        request,
        'data-sync',
        'Percona Server for MySQL',
        'magic_test',
      )
      cleanupActions.push({
        label: `删除临时数据源 ${name}`,
        run: () => cleanupDataSource(request, dsId, name),
      })
      const tableName = await createTempTable(
        request,
        dsId,
        db.databaseName,
        'CREATE TABLE __TABLE_NAME__ (id INT PRIMARY KEY, val VARCHAR(50))',
        runId,
        'sync_source',
      )
      cleanupActions.push({
        label: `删除同步源表并核验零残留 ${tableName}`,
        run: () => cleanupMySqlTempTableAndAssertNoResidue(request, dsId, db.databaseName, tableName),
      })
      cleanupActions.push({
        label: '删除数据同步工具记录并核验零残留',
        run: () => cleanupToolRecordsAndAssertNoResidue(request, dsId, ['DATA_SYNC']),
      })

      // 仅生成同步脚本，不执行脚本，目标库不会产生对象。
      const allDbs = await apiGetDatabases(request, dsId)
      const sourceDb = db.databaseName
      const emptySystemDbs = ['performance_schema', 'sys']
      let targetDbName = allDbs.find((candidate) => candidate !== sourceDb && emptySystemDbs.includes(candidate))
      if (!targetDbName) {
        const systemDbs = ['information_schema', 'mysql']
        targetDbName = allDbs.find((candidate) => candidate !== sourceDb && systemDbs.includes(candidate))
      }
      if (!targetDbName) targetDbName = allDbs.find((candidate) => candidate !== sourceDb)
      if (!targetDbName) throw new Error('无可用目标数据库；临时资源将由 finally 清理')

      await openToolsPage(page)
      await openToolCard(page, '数据同步')
      await selectToolConnection(page, name, db.databaseName)

      const dialog = page.locator('.el-dialog:visible').filter({ hasText: '数据同步' }).last()
      await expect(dialog).toBeVisible()

      const targetSelect = dialog.locator('.el-form-item').filter({ hasText: '目标数据源' }).first().locator('.el-select')
      await targetSelect.click()
      await page.locator('.el-select-dropdown__item').filter({ hasText: name }).last().click()

      const dbSelect = dialog.locator('.el-form-item').filter({ hasText: '目标数据库' }).first().locator('.el-select')
      await dbSelect.click()
      await page.locator('.el-select-dropdown__item').filter({ hasText: targetDbName }).last().click()

      const [compareResponse] = await Promise.all([
        page.waitForResponse((res) => res.url().includes('/api/sync/compare') && res.request().method() === 'POST'),
        dialog.getByRole('button', { name: '开始比较' }).click(),
      ])
      expect(compareResponse.ok()).toBe(true)
      const compareEnvelope = await compareResponse.json() as { code?: number }
      expect(compareEnvelope.code).toBe(200)

      await expect(dialog.locator('.ds-summary')).toBeVisible({ timeout: 30000 })
      await expect(dialog.locator('.ds-summary')).toContainText('新增')
      const diffRow = dialog.locator('.el-table__row').filter({ hasText: tableName }).first()
      await diffRow.locator('.el-checkbox').click()

      const [scriptResponse] = await Promise.all([
        page.waitForResponse((res) => res.url().includes('/api/sync/scripts') && res.request().method() === 'POST', { timeout: 60000 }),
        dialog.getByRole('button', { name: '生成脚本' }).click(),
      ])
      expect(scriptResponse.ok()).toBe(true)
      const scriptEnvelope = await scriptResponse.json() as { code?: number }
      expect(scriptEnvelope.code).toBe(200)

      await expect(dialog.locator('.ds-script-list')).toBeVisible({ timeout: 30000 })
      await expect(dialog.locator('.ds-script-list')).toContainText(tableName)
    } catch (error) {
      primaryError = error
    } finally {
      cleanupActions.push({ label: '关闭数据同步弹窗', run: () => closeToolDialogs(page) })
      await runToolCleanupLifo(cleanupActions, primaryError)
    }
  })
})
