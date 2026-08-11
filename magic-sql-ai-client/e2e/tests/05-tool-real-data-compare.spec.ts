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

test.describe('真实 DB - 数据对比', () => {
  test('MySQL 同库两表行级对比展示差异统计', async ({ page, request }) => {
    const dbs = getActiveDatabases()
    test.skip(!dbs.length, '无可用真实数据库配置')

    let dsId: number | undefined
    try {
      const { dsId: createdId, name, db } = await prepareToolDataSource(request, 'data-compare')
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

      const sourceInsertResult = await apiExecuteSql(request, {
        dataSourceId: dsId,
        databaseName: db.databaseName,
        sql: `INSERT INTO ${sourceTable} (id, val) VALUES (1, 'a'), (2, 'b'), (3, 'c')`,
      })
      expect(sourceInsertResult.success).toBe(true)
      const targetInsertResult = await apiExecuteSql(request, {
        dataSourceId: dsId,
        databaseName: db.databaseName,
        sql: `INSERT INTO ${targetTable} (id, val) VALUES (1, 'a'), (2, 'x')`,
      })
      expect(targetInsertResult.success).toBe(true)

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
      const isTargetDbSelected = await targetDbOption.evaluate((el) => el.classList.contains('is-selected')).catch(() => false)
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

      await expect(dialog.locator('.dc-summary')).toBeVisible({ timeout: 30000 })
      const summary = dialog.locator('.dc-summary')
      await expect(summary).toContainText('新增')
      await expect(summary).toContainText('修改')
      await expect(dialog.locator('.dc-row-info')).toContainText('源表')
    } finally {
      if (dsId !== undefined) await cleanupDataSource(request, dsId)
      await closeToolDialogs(page)
    }
  })
})
