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
import { apiExecuteSql } from '../helpers/api-helpers'

test.skip(!/^(1|true|yes|on)$/i.test(process.env.ENABLE_REAL_DB_TESTS?.trim() || ''), '真实 DB 测试需显式开启')
test.use({ trace: 'off', screenshot: 'off', video: 'off' })

test.describe('真实 DB - 数据对比', () => {
  test('MySQL 同库两表行级对比展示差异统计', async ({ page, request }) => {
    const cleanupActions: ToolCleanupAction[] = []
    let primaryError: unknown

    try {
      const { dsId, name, db, runId } = await prepareToolDataSource(
        request,
        'data-compare',
        'Percona Server for MySQL',
        'magic_test',
      )
      cleanupActions.push({
        label: `删除临时数据源 ${name}`,
        run: () => cleanupDataSource(request, dsId, name),
      })

      const sourceTable = await createTempTable(
        request,
        dsId,
        db.databaseName,
        'CREATE TABLE __TABLE_NAME__ (id INT PRIMARY KEY, val VARCHAR(50))',
        runId,
        'compare_source',
      )
      cleanupActions.push({
        label: `删除源表并核验零残留 ${sourceTable}`,
        run: () => cleanupMySqlTempTableAndAssertNoResidue(request, dsId, db.databaseName, sourceTable),
      })
      const targetTable = await createTempTable(
        request,
        dsId,
        db.databaseName,
        'CREATE TABLE __TABLE_NAME__ (id INT PRIMARY KEY, val VARCHAR(50))',
        runId,
        'compare_target',
      )
      cleanupActions.push({
        label: `删除目标表并核验零残留 ${targetTable}`,
        run: () => cleanupMySqlTempTableAndAssertNoResidue(request, dsId, db.databaseName, targetTable),
      })
      cleanupActions.push({
        label: '删除数据对比工具记录并核验零残留',
        run: () => cleanupToolRecordsAndAssertNoResidue(request, dsId, ['DATA_COMPARE']),
      })

      const sourceInsertResult = await apiExecuteSql(request, {
        dataSourceId: dsId,
        databaseName: db.databaseName,
        sql: `INSERT INTO \`${sourceTable}\` (id, val) VALUES (1, 'a'), (2, 'b'), (3, 'c')`,
      })
      expect(sourceInsertResult.success, sourceInsertResult.message).toBe(true)
      const targetInsertResult = await apiExecuteSql(request, {
        dataSourceId: dsId,
        databaseName: db.databaseName,
        sql: `INSERT INTO \`${targetTable}\` (id, val) VALUES (1, 'a'), (2, 'x')`,
      })
      expect(targetInsertResult.success, targetInsertResult.message).toBe(true)

      await openToolsPage(page)
      await openToolCard(page, '数据对比')
      await selectToolConnection(page, name, db.databaseName)

      const dialog = page.locator('.el-dialog:visible').filter({ hasText: '数据对比' }).last()
      await expect(dialog).toBeVisible()

      const targetDsSelect = dialog.locator('.el-form-item').filter({ hasText: '目标数据源' }).first().locator('.el-select')
      await targetDsSelect.click()
      await page.locator('.el-select-dropdown__item').filter({ hasText: name }).last().click()

      const targetDbSelect = dialog.locator('.el-form-item').filter({ hasText: '目标数据库' }).first().locator('.el-select')
      await targetDbSelect.click()
      const targetDbOption = page.locator('.el-select-dropdown__item').filter({ hasText: db.databaseName }).last()
      const isTargetDbSelected = await targetDbOption.evaluate((el) => el.classList.contains('is-selected'))
      if (!isTargetDbSelected) {
        await targetDbOption.click()
      } else {
        await page.keyboard.press('Escape')
      }

      const tableSelect = dialog.locator('.el-form-item').filter({ hasText: '对比表' }).first().locator('.el-select')
      await tableSelect.click()
      await page.locator('.el-select-dropdown__item').filter({ hasText: sourceTable }).last().click()
      await page.keyboard.press('Escape')

      const [compareResponse] = await Promise.all([
        page.waitForResponse((res) => res.url().includes('/api/data-compare/compare') && res.request().method() === 'POST'),
        dialog.getByRole('button', { name: '开始对比' }).click(),
      ])
      expect(compareResponse.ok()).toBe(true)
      const compareEnvelope = await compareResponse.json() as { code?: number }
      expect(compareEnvelope.code).toBe(200)

      await expect(dialog.locator('.dc-summary')).toBeVisible({ timeout: 30000 })
      const summary = dialog.locator('.dc-summary')
      await expect(summary).toContainText('新增')
      await expect(summary).toContainText('修改')
      await expect(dialog.locator('.dc-row-info')).toContainText('源表')
    } catch (error) {
      primaryError = error
    } finally {
      cleanupActions.push({ label: '关闭数据对比弹窗', run: () => closeToolDialogs(page) })
      await runToolCleanupLifo(cleanupActions, primaryError)
    }
  })
})
