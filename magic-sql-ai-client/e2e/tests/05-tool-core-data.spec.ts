import { test, expect } from '../fixtures/authenticated.fixture'
import {
  openToolsPage,
  openToolCard,
  installCommonToolMocks,
  closeToolDialogs,
} from '../helpers/tools-helpers'

test.describe('工具核心操作 - 数据工具', () => {
  test.beforeEach(async ({ page }) => {
    await installCommonToolMocks(page)
  })

  test.afterEach(async ({ page }) => {
    await closeToolDialogs(page)
  })

  test('数据同步打开后显示配置界面', async ({ page }) => {
    await openToolsPage(page)
    await openToolCard(page, '数据同步')
    await expect(page.locator('.el-dialog').filter({ hasText: '数据同步' }).last()).toBeVisible()
    await expect(page.locator('body')).toContainText('源数据源')
    await expect(page.locator('body')).toContainText('目标数据源')
  })

  test('数据对比打开后显示配置界面', async ({ page }) => {
    await openToolsPage(page)
    await openToolCard(page, '数据对比')
    await expect(page.locator('.el-dialog').filter({ hasText: '数据对比' }).last()).toBeVisible()
    await expect(page.locator('body')).toContainText('源数据源')
    await expect(page.locator('body')).toContainText('目标数据源')
  })

  test('数据传输打开后显示配置界面', async ({ page }) => {
    await openToolsPage(page)
    await openToolCard(page, '数据传输')
    await expect(page.locator('.el-dialog').filter({ hasText: '数据传输' }).last()).toBeVisible()
    await expect(page.locator('body')).toContainText('源数据源')
    await expect(page.locator('body')).toContainText('目标数据源')
  })

  test('大数据导出打开后显示 SQL 输入', async ({ page }) => {
    await openToolsPage(page)
    await openToolCard(page, '大数据导出')
    await expect(page.locator('.tool-host-dialog').filter({ hasText: '大数据导出' }).last()).toBeVisible()
    await expect(page.locator('body')).toContainText('导出 SQL')
  })

  test('导出任务打开后显示任务列表', async ({ page }) => {
    await openToolsPage(page)
    await openToolCard(page, '导出任务')
    await expect(page.locator('.tool-host-dialog').filter({ hasText: '导出任务' }).last()).toBeVisible()
    await expect(page.locator('body')).toContainText('任务状态')
  })

  test('数据导入打开后显示文件上传', async ({ page }) => {
    await openToolsPage(page)
    await openToolCard(page, '数据导入')
    await expect(page.locator('body')).toContainText('选择文件')
    await expect(page.locator('body')).toContainText('拖拽文件到此处')
  })

  test('数据生成器打开后显示规则区域', async ({ page }) => {
    await openToolsPage(page)
    await openToolCard(page, '数据生成器')
    await expect(page.locator('.tool-host-dialog').filter({ hasText: '数据生成器' }).last()).toBeVisible()
    await expect(page.locator('body')).toContainText('列生成规则')
    await expect(page.locator('body')).toContainText('预览数据')
  })

  test('数据备份与恢复打开后显示连接入口', async ({ page }) => {
    await openToolsPage(page)
    await openToolCard(page, '数据备份与恢复')
    await expect(page.locator('.tool-host-dialog').filter({ hasText: '数据备份与恢复' }).last()).toBeVisible()
    await expect(page.locator('body')).toContainText('数据源')
    await expect(page.locator('body')).toContainText('连接')
  })
})
