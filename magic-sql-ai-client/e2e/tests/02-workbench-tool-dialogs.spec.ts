/**
 * E2E 测试：工作台工具弹窗入口
 * 按 platform-automation-test-checklist 拆分后的工具弹窗专用文件
 */

import { test, expect, type Page, type APIRequestContext } from '../fixtures/authenticated.fixture'
import { getDatabaseByType } from '../config/databases'
import { selectDataSource } from '../helpers/ui-helpers'
import {
  apiCreateDataSource,
  apiDeleteDataSource,
  apiExecuteSql,
} from '../helpers/api-helpers'

const TEST_TAG = `[E2E-WB-TOOL-${Date.now()}]`

async function prepareDataSource(request: APIRequestContext, dbType: string) {
  const activeDbs = (await import('../config/databases')).getActiveDatabases()
  const db = activeDbs.find((d) => d.dbType === dbType) || activeDbs[0]
  if (!db) throw new Error(`No config for ${dbType}`)

  const name = `${TEST_TAG}-${dbType}-Tool`
  const dsId = await apiCreateDataSource(request, {
    name,
    dbType: db.dbType,
    host: db.host,
    port: db.port,
    databaseName: db.databaseName,
    username: db.username,
    password: db.password,
    url: db.url,
    driverClass: db.driverClass,
  })
  return { dsId, name, db }
}

async function chooseSelectOption(page: Page, trigger: string, label: string) {
  await page.locator(trigger).first().click()
  const option = page.locator('.el-select-dropdown__item').filter({ hasText: label }).last()
  await expect(option).toBeVisible({ timeout: 15000 })
  await option.click()
  await page.waitForTimeout(300)
}

async function openWorkbenchWithDs(page: Page, dsId: number, name: string, databaseName?: string) {
  await page.addInitScript(() => {
    localStorage.setItem('workbench.aiPanelCollapsed', 'true')
    localStorage.setItem('workbench.outputPanelCollapsed', 'false')
  })
  await page.goto(`/workspace?connectionId=${dsId}`)
  await expect(page.locator('.workbench-main, .editor').first()).toBeVisible({ timeout: 15000 })

  const connSelect = page.locator('.sql-conn-select')
  await expect(connSelect).toBeVisible({ timeout: 15000 })
  if (!(await connSelect.textContent())?.includes(name)) {
    await selectDataSource(page, name)
    await page.waitForTimeout(500)
  }

  if (databaseName) {
    await chooseSelectOption(page, '.sql-db-select', databaseName)
    await expect(page.locator('.sql-db-select')).toContainText(databaseName, { timeout: 10000 })
  }
}

async function findTreeNode(page: Page, label: string | RegExp) {
  const labelEl = page.locator('.left-panel .tree-label, .left-panel .el-tree-node__label').filter({ hasText: label }).first()
  await expect(labelEl).toBeVisible({ timeout: 15000 })
  const node = labelEl.locator('xpath=ancestor::div[contains(@class,"el-tree-node")][1]')
  await expect(node).toBeVisible({ timeout: 15000 })
  return node
}

async function expandNodeByLabel(page: Page, label: string | RegExp) {
  const node = await findTreeNode(page, label)
  const expandIcon = node.locator('.el-tree-node__expand-icon').first()
  if (await expandIcon.isVisible().catch(() => false)) {
    const isExpanded = await node.evaluate((el) => el.classList.contains('is-expanded')).catch(() => false)
    if (!isExpanded) {
      await expandIcon.click()
      await page.waitForTimeout(1200)
    }
  }
  return node
}

async function openDatabaseContextMenu(page: Page, connName: string, dbName: string) {
  await expandNodeByLabel(page, connName)
  const node = await expandNodeByLabel(page, dbName)
  await node.locator('.tree-row, .el-tree-node__content').first().click({ button: 'right' })
  const menu = page.locator('.wb-context-menu').first()
  await expect(menu).toBeVisible({ timeout: 10000 })
  return menu
}

async function clickTreeMenuItem(page: Page, label: string) {
  const item = page.locator('.wb-context-menu .ctx-item').filter({ hasText: label }).first()
  await expect(item).toBeVisible()
  await item.click()
  await page.waitForTimeout(1200)
}

async function activateDatabaseNode(page: Page, connName: string, dbName: string) {
  await expandNodeByLabel(page, connName)
  const node = await expandNodeByLabel(page, dbName)
  await node.locator('.tree-row, .el-tree-node__content').first().click()
  await page.waitForTimeout(600)
}

async function openToolLauncher(page: Page) {
  await page.locator('.menu-btn').filter({ hasText: '插件市场' }).first().click()
  const launcher = page.locator('.tool-launcher-dialog')
  await expect(launcher).toBeVisible({ timeout: 10000 })
  return launcher
}

async function openToolCard(page: Page, toolName: string) {
  const card = page.locator('.tool-launcher-dialog .tool-card').filter({ hasText: toolName }).first()
  await expect(card).toBeVisible({ timeout: 15000 })
  await card.click()
  await page.waitForTimeout(800)
}

async function expectDialogTitle(page: Page, title: string) {
  const titleLocator = page.locator('.el-dialog__title, .dialog-fs-title').filter({ hasText: title }).first()
  await expect(titleLocator).toBeVisible({ timeout: 15000 })
}

test.describe('工作台 - 工具弹窗入口', () => {
  test('顶部工具菜单可打开工具中心弹窗', async ({ page }) => {
    await page.goto('/workspace')
    await openToolLauncher(page)
    await expect(page.locator('.tool-launcher-dialog .launcher-header input[placeholder="搜索本地工具…"]')).toBeVisible()
    await page.keyboard.press('Escape')
  })

  test('工具中心可打开服务器监控弹窗', async ({ page }) => {
    await page.goto('/workspace')
    await openToolLauncher(page)
    await openToolCard(page, '服务器监控')
    await expectDialogTitle(page, '服务器监控')
    await page.keyboard.press('Escape')
  })

  test('工具中心可打开数据备份与恢复弹窗', async ({ page }) => {
    await page.goto('/workspace')
    await openToolLauncher(page)
    await openToolCard(page, '数据备份与恢复')
    await expectDialogTitle(page, '数据备份与恢复')
    await page.keyboard.press('Escape')
  })

  test('工具中心可打开数据字典弹窗', async ({ page }) => {
    await page.goto('/workspace')
    await openToolLauncher(page)
    await openToolCard(page, '数据字典')
    await expectDialogTitle(page, '数据字典')
    await page.keyboard.press('Escape')
  })

  test('工具中心可打开数据生成器弹窗', async ({ page }) => {
    await page.goto('/workspace')
    await openToolLauncher(page)
    await openToolCard(page, '数据生成器')
    await expectDialogTitle(page, '数据生成器')
    await page.keyboard.press('Escape')
  })

  test('工具中心可打开 SQL 代码片段弹窗', async ({ page }) => {
    await page.goto('/workspace')
    await openToolLauncher(page)
    await openToolCard(page, 'SQL 代码片段')
    await expectDialogTitle(page, 'SQL 代码片段')
    await page.keyboard.press('Escape')
  })

  test('工具中心可打开可视化执行计划弹窗', async ({ page }) => {
    await page.goto('/workspace')
    await openToolLauncher(page)
    await openToolCard(page, '可视化执行计划')
    await expectDialogTitle(page, '可视化执行计划')
    await page.keyboard.press('Escape')
  })

  test('工具中心可打开 ER 建模弹窗', async ({ page, request }) => {
    const db = getDatabaseByType('MySQL') || (await import('../config/databases')).getActiveDatabases()[0]
    const { dsId, name } = await prepareDataSource(request, db.dbType)
    try {
      await openWorkbenchWithDs(page, dsId, name, db.databaseName)
      await activateDatabaseNode(page, name, db.databaseName)
      await openToolLauncher(page)
      await openToolCard(page, 'ER 建模')
      await expect(page.locator('.er-modeling-dialog')).toBeVisible({ timeout: 15000 })
      await page.keyboard.press('Escape')
    } finally {
      await apiDeleteDataSource(request, dsId)
    }
  })

  test('数据库节点右键可打开数据同步弹窗', async ({ page, request }) => {
    const db = getDatabaseByType('MySQL') || (await import('../config/databases')).getActiveDatabases()[0]
    const { dsId, name } = await prepareDataSource(request, db.dbType)
    try {
      await openWorkbenchWithDs(page, dsId, name, db.databaseName)
      const menu = await openDatabaseContextMenu(page, name, db.databaseName)
      await clickTreeMenuItem(page, '数据同步')
      await expectDialogTitle(page, '数据同步')
      await page.keyboard.press('Escape')
    } finally {
      await apiDeleteDataSource(request, dsId)
    }
  })

  test('数据库节点右键可打开数据对比弹窗', async ({ page, request }) => {
    const db = getDatabaseByType('MySQL') || (await import('../config/databases')).getActiveDatabases()[0]
    const { dsId, name } = await prepareDataSource(request, db.dbType)
    try {
      await openWorkbenchWithDs(page, dsId, name, db.databaseName)
      const menu = await openDatabaseContextMenu(page, name, db.databaseName)
      await clickTreeMenuItem(page, '数据对比')
      await expectDialogTitle(page, '数据对比')
      await page.keyboard.press('Escape')
    } finally {
      await apiDeleteDataSource(request, dsId)
    }
  })
})
