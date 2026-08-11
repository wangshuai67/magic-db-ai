import { test, expect } from '../fixtures/authenticated.fixture'
import {
  openToolsPage,
  openToolCard,
  installCommonToolMocks,
  closeToolDialogs,
} from '../helpers/tools-helpers'

test.describe('工具核心操作 - 运维工具', () => {
  test.beforeEach(async ({ page }) => {
    await installCommonToolMocks(page)
  })

  test.afterEach(async ({ page }) => {
    await closeToolDialogs(page)
  })

  test('SQL 脚本执行器打开后显示文件选择与执行按钮', async ({ page }) => {
    await openToolsPage(page)
    await openToolCard(page, 'SQL 脚本执行器')
    await expect(page.locator('.el-dialog__title').filter({ hasText: 'SQL 脚本执行器' }).first()).toBeVisible()
    await expect(page.getByRole('button', { name: '选择 .sql / .zip 文件' })).toBeVisible()
    await expect(page.getByRole('button', { name: '执行脚本' })).toBeVisible()
  })

  test('服务器监控打开后显示数据源与指标区域', async ({ page }) => {
    await openToolsPage(page)
    await openToolCard(page, '服务器监控')
    await expect(page.locator('.tool-host-dialog').filter({ hasText: '服务器监控' }).last()).toBeVisible()
    await expect(page.locator('body')).toContainText('数据源')
    await expect(page.locator('body')).toContainText('刷新')
  })
})

test.describe('工具核心操作 - AI & BI', () => {
  test.beforeEach(async ({ page }) => {
    await installCommonToolMocks(page)
  })

  test.afterEach(async ({ page }) => {
    await closeToolDialogs(page)
  })

  test('SQL 代码片段打开后显示片段列表与新建按钮', async ({ page }) => {
    await openToolsPage(page)
    await openToolCard(page, 'SQL 代码片段')
    await expect(page.locator('.tool-host-dialog').filter({ hasText: 'SQL 代码片段' }).last()).toBeVisible()
    await expect(page.locator('body')).toContainText('新建片段')
    await expect(page.locator('body')).toContainText('全部')
  })

  test('可视化执行计划打开后显示 SQL 输入与分析按钮', async ({ page }) => {
    await openToolsPage(page)
    await openToolCard(page, '可视化执行计划')
    await expect(page.locator('.tool-host-dialog').filter({ hasText: '可视化执行计划' }).last()).toBeVisible()
    await expect(page.locator('body')).toContainText('分析执行计划')
  })

})
