import { test, expect } from '../fixtures/authenticated.fixture'
import {
  openToolsPage,
  openToolCard,
  prepareToolDataSource,
  cleanupDataSource,
  closeToolDialogs,
} from '../helpers/tools-helpers'

test.describe('真实 DB - 结构对比', () => {
  test('选择真实数据源后可执行对比', async ({ page, request }) => {
    const { dsId, name, db } = await prepareToolDataSource(request, 'schema-compare')
    try {
      await openToolsPage(page)
      await openToolCard(page, '结构对比')
      const dialog = page.locator('.tool-host-dialog').filter({ hasText: '结构对比' }).last()
      await expect(dialog).toBeVisible()
      // 源数据库：第一个 select 选数据源，第二个选数据库
      async function chooseVisibleOption(index: number, optionText: string) {
        await dialog.locator('.el-select').nth(index).click()
        await page.waitForSelector('.el-select-dropdown__item:visible', { timeout: 10000 })
        await page.locator('.el-select-dropdown__item:visible').filter({ hasText: optionText }).last().click()
      }
      await chooseVisibleOption(0, name)
      await chooseVisibleOption(1, db.databaseName)
      // 目标数据库
      await chooseVisibleOption(2, name)
      await chooseVisibleOption(3, db.databaseName)
      await dialog.locator('.compare-arrow button').click()
      await expect(dialog.locator('.diff-summary')).toBeVisible({ timeout: 30000 })
      await expect(dialog).toContainText(/新增|删除|修改|一致/)
    } finally {
      await closeToolDialogs(page)
      await cleanupDataSource(request, dsId)
    }
  })
})
