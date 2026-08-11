import { test, expect } from '../fixtures/authenticated.fixture'
import {
  openToolsPage,
  openToolCard,
  selectToolConnection,
  prepareToolDataSource,
  cleanupDataSource,
  closeToolDialogs,
  createTempTable,
} from '../helpers/tools-helpers'
import { apiExecuteSql } from '../helpers/api-helpers'
import { getActiveDatabases } from '../config/databases'

test.skip(!process.env.ENABLE_REAL_DB_TESTS, '真实 DB 测试需显式设置 ENABLE_REAL_DB_TESTS=1 开启')

test.describe('真实 DB - 数据传输', () => {
  test('MySQL 同库表映射传输后展示行数', async ({ page, request }) => {
    test.setTimeout(120000)
    const dbs = getActiveDatabases()
    test.skip(!dbs.length, '无可用真实数据库配置')

    let dsId: number | undefined
    try {
      const { dsId: createdId, name, db } = await prepareToolDataSource(request, 'data-transfer')
      dsId = createdId

      const sourceTable = await createTempTable(
        request,
        dsId,
        db.databaseName,
        `CREATE TABLE __TABLE_NAME__ (id INT PRIMARY KEY, val VARCHAR(50))`
      )
      const targetTable = await createTempTable(
        request,
        dsId,
        db.databaseName,
        `CREATE TABLE __TABLE_NAME__ (id INT PRIMARY KEY, val VARCHAR(50))`
      )

      const insertResult = await apiExecuteSql(request, {
        dataSourceId: dsId,
        databaseName: db.databaseName,
        sql: `INSERT INTO ${sourceTable} (id, val) VALUES (1, 'a'), (2, 'b'), (3, 'c')`,
      })
      expect(insertResult.success).toBe(true)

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

      await expect(dialog.locator('.dt-summary')).toBeVisible({ timeout: 60000 })
      await expect(dialog.locator('.dt-summary')).toContainText('成功')
      await expect(dialog.locator('.dt-summary')).toContainText('3')
    } finally {
      if (dsId !== undefined) await cleanupDataSource(request, dsId)
      await closeToolDialogs(page)
    }
  })
})
