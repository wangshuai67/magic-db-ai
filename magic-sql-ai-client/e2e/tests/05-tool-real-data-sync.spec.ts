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
import { apiGetDatabases } from '../helpers/api-helpers'
import { getActiveDatabases } from '../config/databases'

test.skip(!process.env.ENABLE_REAL_DB_TESTS, '真实 DB 测试需显式设置 ENABLE_REAL_DB_TESTS=1 开启')

test.describe('真实 DB - 数据同步', () => {
  test('MySQL 跨库结构同步完成对比并生成脚本', async ({ page, request }) => {
    test.setTimeout(120000)
    const dbs = getActiveDatabases()
    test.skip(!dbs.length, '无可用真实数据库配置')

    let dsId: number | undefined
    try {
      const { dsId: createdId, name, db } = await prepareToolDataSource(request, 'data-sync')
      dsId = createdId
      const tableName = await createTempTable(
        request,
        dsId,
        db.databaseName,
        `CREATE TABLE __TABLE_NAME__ (id INT PRIMARY KEY, val VARCHAR(50))`
      )

      // 选择同实例下另一个可用库作为目标，使源临时表表现为新增；优先使用表少的系统库
      const allDbs = await apiGetDatabases(request, dsId)
      const sourceDb = db.databaseName
      const emptySystemDbs = ['performance_schema', 'sys']
      let targetDbName = allDbs.find((d) => d !== sourceDb && emptySystemDbs.includes(d))
      if (!targetDbName) {
        const systemDbs = ['information_schema', 'mysql']
        targetDbName = allDbs.find((d) => d !== sourceDb && systemDbs.includes(d))
      }
      if (!targetDbName) {
        targetDbName = allDbs.find((d) => d !== sourceDb)
      }
      test.skip(!targetDbName, '无可用目标数据库')

      await openToolsPage(page)
      await openToolCard(page, '数据同步')
      await selectToolConnection(page, name, db.databaseName)

      const dialog = page.locator('.el-dialog:visible').filter({ hasText: '数据同步' }).last()
      await expect(dialog).toBeVisible()

      // 选择同数据源下的目标库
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

      // 断言差异表包含临时表并生成同步脚本
      await expect(dialog.locator('.ds-summary')).toBeVisible({ timeout: 30000 })
      await expect(dialog.locator('.ds-summary')).toContainText('新增')
      const diffRow = dialog.locator('.el-table__row').filter({ hasText: tableName }).first()
      await diffRow.locator('.el-checkbox').click()

      const [scriptResponse] = await Promise.all([
        page.waitForResponse((res) => res.url().includes('/api/sync/scripts') && res.request().method() === 'POST', { timeout: 60000 }),
        dialog.getByRole('button', { name: '生成脚本' }).click(),
      ])
      expect(scriptResponse.ok()).toBe(true)

      await expect(dialog.locator('.ds-script-list')).toBeVisible({ timeout: 30000 })
      await expect(dialog.locator('.ds-script-list')).toContainText(tableName)
    } finally {
      if (dsId !== undefined) {
        await cleanupDataSource(request, dsId)
      }
      await closeToolDialogs(page)
    }
  })
})
