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

test.describe('真实 DB - 数据传输', () => {
  test('MySQL 同库表映射传输后展示行数', async ({ page, request }) => {
    test.setTimeout(120000)
    const cleanupActions: ToolCleanupAction[] = []
    let primaryError: unknown

    try {
      const { dsId, name, db, runId } = await prepareToolDataSource(
        request,
        'data-transfer',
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
        'transfer_source',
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
        'transfer_target',
      )
      cleanupActions.push({
        label: `删除目标表并核验零残留 ${targetTable}`,
        run: () => cleanupMySqlTempTableAndAssertNoResidue(request, dsId, db.databaseName, targetTable),
      })
      cleanupActions.push({
        label: '删除数据传输工具记录并核验零残留',
        run: () => cleanupToolRecordsAndAssertNoResidue(request, dsId, ['DATA_TRANSFER']),
      })

      const insertResult = await apiExecuteSql(request, {
        dataSourceId: dsId,
        databaseName: db.databaseName,
        sql: `INSERT INTO \`${sourceTable}\` (id, val) VALUES (1, 'a'), (2, 'b'), (3, 'c')`,
      })
      expect(insertResult.success, insertResult.message).toBe(true)

      await openToolsPage(page)
      await openToolCard(page, '数据传输')
      await selectToolConnection(page, name, db.databaseName)

      const dialog = page.locator('.data-transfer-dialog:visible').filter({ hasText: '数据传输' }).last()
      await expect(dialog).toBeVisible()

      const targetDsSelect = dialog.locator('.el-form-item').filter({ hasText: '目标数据源' }).first().locator('.el-select')
      await targetDsSelect.click()
      await page.locator('.el-select-dropdown__item:visible').filter({ hasText: name }).last().click()

      const targetDbSelect = dialog.locator('.el-form-item').filter({ hasText: '目标数据库' }).first().locator('.el-select')
      await targetDbSelect.click()
      await page.locator('.el-select-dropdown__item:visible').filter({ hasText: db.databaseName }).last().click()

      await dialog.getByRole('button', { name: '下一步' }).click()
      const sourceRow = dialog.locator('.dt-map-table .el-table__row').filter({ hasText: sourceTable }).first()
      await expect(sourceRow).toBeVisible({ timeout: 20000 })

      // 将目标表名改为实际创建的临时表，并仅勾选该源表
      const targetInput = sourceRow.locator('input[type="text"]')
      await targetInput.fill(targetTable)
      await sourceRow.locator('.el-checkbox__input').click()

      await dialog.getByRole('button', { name: '下一步' }).click()

      const [executeResponse] = await Promise.all([
        page.waitForResponse((res) => res.url().includes('/api/data-transfer/execute') && res.request().method() === 'POST'),
        dialog.getByRole('button', { name: '开始传输' }).click(),
      ])
      expect(executeResponse.ok()).toBe(true)
      const executeEnvelope = await executeResponse.json() as { code?: number; data?: { taskId?: string } }
      expect(executeEnvelope.code).toBe(200)
      expect(executeEnvelope.data?.taskId).toBeTruthy()

      await expect(dialog.locator('.dt-summary')).toBeVisible({ timeout: 60000 })
      await expect(dialog.locator('.dt-summary')).toContainText('成功')
      await expect(dialog.locator('.dt-summary')).toContainText('3')
    } catch (error) {
      primaryError = error
    } finally {
      cleanupActions.push({ label: '关闭数据传输弹窗', run: () => closeToolDialogs(page) })
      await runToolCleanupLifo(cleanupActions, primaryError)
    }
  })
})
