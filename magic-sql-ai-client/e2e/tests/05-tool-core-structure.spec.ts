import { test, expect } from '../fixtures/authenticated.fixture'
import {
  openToolsPage,
  openToolCard,
  installCommonToolMocks,
  closeToolDialogs,
} from '../helpers/tools-helpers'

test.describe('工具核心操作 - 结构工具', () => {
  test.beforeEach(async ({ page }) => {
    await installCommonToolMocks(page)
  })

  test.afterEach(async ({ page }) => {
    await closeToolDialogs(page)
  })

  test('结构对比打开后显示源目标选择', async ({ page }) => {
    await openToolsPage(page)
    await openToolCard(page, '结构对比')
    await expect(page.locator('.tool-host-dialog').filter({ hasText: '结构对比' }).last()).toBeVisible()
    await expect(page.locator('body')).toContainText('源数据库')
    await expect(page.locator('body')).toContainText('目标数据库')
  })

  test('ER 图打开后显示数据库与表选择', async ({ page }) => {
    await openToolsPage(page)
    await openToolCard(page, 'ER 图')
    await expect(page.locator('.el-dialog__title').filter({ hasText: 'ER 图' }).first()).toBeVisible()
    await expect(page.locator('body')).toContainText('数据源')
    await expect(page.locator('body')).toContainText('数据库')
  })

  test('DDL 导出打开后显示导出选项', async ({ page }) => {
    await openToolsPage(page)
    await openToolCard(page, 'DDL 导出')
    await expect(page.locator('.el-dialog__title').filter({ hasText: 'DDL 导出' }).first()).toBeVisible()
    await expect(page.locator('body')).toContainText('数据源')
    await expect(page.locator('body')).toContainText('导出 SQL 文件')
  })

  test('ER 建模打开后显示建模画布', async ({ page }) => {
    await openToolsPage(page)
    await openToolCard(page, 'ER 建模')
    await expect(page.locator('.er-modeling-dialog').last()).toBeVisible()
    await expect(page.locator('body')).toContainText('数据源')
  })

  test('数据字典打开后显示数据源与导出按钮', async ({ page }) => {
    await openToolsPage(page)
    await openToolCard(page, '数据字典')
    await expect(page.locator('.tool-host-dialog').filter({ hasText: '数据字典' }).last()).toBeVisible()
    await expect(page.locator('body')).toContainText('数据源')
    await expect(page.locator('body')).toContainText('导出')
  })
})
