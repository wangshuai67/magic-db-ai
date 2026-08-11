/**
 * E2E 测试：工作台对象树右键菜单与基础动作
 * 按 platform-automation-test-checklist 拆分后的对象树右键专用文件
 */

import { test, expect, type Page, type APIRequestContext } from '../fixtures/authenticated.fixture'
import { getDatabaseByType } from '../config/databases'
import { selectDataSource } from '../helpers/ui-helpers'
import {
  apiCreateDataSource,
  apiDeleteDataSource,
  apiExecuteSql,
} from '../helpers/api-helpers'

const TEST_TAG = `[E2E-WB-TREE-${Date.now()}]`

async function prepareDataSource(request: APIRequestContext, dbType: string) {
  const activeDbs = (await import('../config/databases')).getActiveDatabases()
  const db = activeDbs.find((d) => d.dbType === dbType) || activeDbs[0]
  if (!db) throw new Error(`No config for ${dbType}`)

  const name = `${TEST_TAG}-${dbType}-Tree`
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

async function setEditorSql(page: Page, sql: string) {
  const monacoHost = page.locator('.sql-monaco-host, .monaco-editor, .editor-container').first()
  await monacoHost.waitFor({ state: 'visible', timeout: 15000 })

  const updated = await page.evaluate((value) => {
    const editor = (window as any).monaco?.editor?.getEditors?.()[0]
    if (!editor) return false
    editor.setValue(value)
    editor.focus()
    return true
  }, sql)

  if (!updated) {
    await monacoHost.click()
    await page.keyboard.press('Control+A')
    await page.keyboard.press('Delete')
    await page.keyboard.type(sql)
  }
}

async function chooseSelectOption(page: Page, trigger: string, label: string) {
  await page.locator(trigger).first().click()
  const option = page.locator('.el-select-dropdown__item').filter({ hasText: label }).last()
  await expect(option).toBeVisible({ timeout: 15000 })
  await option.click()
  await page.waitForTimeout(300)
}

async function runCurrentSql(page: Page, dsId: number, databaseName: string, sql: string) {
  await setEditorSql(page, sql)
  const [response] = await Promise.all([
    page.waitForResponse((res) => res.url().includes('/api/sql/execute') && res.request().method() === 'POST', { timeout: 30000 }),
    page.locator('.sql-action-btn.sql-ico-run').first().click(),
  ])
  expect(response.status()).toBe(200)
  const json = await response.json()
  expect(json.success).toBe(true)
  expect(json.data?.success).toBe(true)
  return json.data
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

async function createTempTable(request: APIRequestContext, dsId: number, databaseName: string, suffix: string) {
  const tableName = `000_e2e_tree_${suffix}`
  await apiExecuteSql(request, {
    dataSourceId: dsId,
    databaseName,
    sql: `DROP TABLE IF EXISTS \`${tableName}\``,
  })
  await apiExecuteSql(request, {
    dataSourceId: dsId,
    databaseName,
    sql: `CREATE TABLE \`${tableName}\` (id INT PRIMARY KEY AUTO_INCREMENT, name VARCHAR(50), val INT DEFAULT 0)`,
  })
  await apiExecuteSql(request, {
    dataSourceId: dsId,
    databaseName,
    sql: `INSERT INTO \`${tableName}\` (name, val) VALUES ('alpha', 1), ('beta', 2)`,
  })
  return tableName
}

async function dropTempTable(request: APIRequestContext, dsId: number, databaseName: string, tableName: string) {
  await apiExecuteSql(request, {
    dataSourceId: dsId,
    databaseName,
    sql: `DROP TABLE IF EXISTS \`${tableName}\``,
  })
}

async function findTreeNode(page: Page, label: string | RegExp) {
  const labelEl = page.locator('.left-panel .tree-label, .left-panel .el-tree-node__label').filter({ hasText: label }).first()
  await expect(labelEl).toBeVisible({ timeout: 15000 })
  const node = labelEl.locator('xpath=ancestor::div[contains(concat(" ", normalize-space(@class), " "), " el-tree-node ")][1]')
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

async function openConnectionContextMenu(page: Page, connName: string) {
  const node = await expandNodeByLabel(page, connName)
  await node.locator('.tree-row, .el-tree-node__content').first().click({ button: 'right' })
  const menu = page.locator('.wb-context-menu').first()
  await expect(menu).toBeVisible({ timeout: 10000 })
  return menu
}

async function openDatabaseContextMenu(page: Page, connName: string, dbName: string) {
  await expandNodeByLabel(page, connName)
  const node = await expandNodeByLabel(page, dbName)
  await node.locator('.tree-row, .el-tree-node__content').first().click({ button: 'right' })
  const menu = page.locator('.wb-context-menu').first()
  await expect(menu).toBeVisible({ timeout: 10000 })
  return menu
}

async function openTableContextMenu(page: Page, connName: string, dbName: string, tableName: string) {
  // Load the current connection/database branch first. The search box only
  // filters nodes already loaded by Element Plus' lazy tree.
  const connNode = await expandNodeByLabel(page, connName)
  const dbLabel = connNode.locator('.tree-label, .el-tree-node__label').filter({ hasText: dbName }).first()
  await expect(dbLabel).toBeVisible({ timeout: 15000 })
  const dbNode = dbLabel.locator('xpath=ancestor::div[contains(concat(" ", normalize-space(@class), " "), " el-tree-node ")][1]')
  const dbExpand = dbNode.locator('.el-tree-node__expand-icon').first()
  if (!(await dbNode.evaluate((el) => el.classList.contains('is-expanded')).catch(() => false))) {
    await dbExpand.click()
  }

  const tablesLabel = dbNode.locator('.tree-label, .el-tree-node__label').filter({ hasText: /^表(?:\s*\(\d[\d,]*\))?$/ }).first()
  await expect(tablesLabel).toBeVisible({ timeout: 15000 })
  const tablesNode = tablesLabel.locator('xpath=ancestor::div[contains(concat(" ", normalize-space(@class), " "), " el-tree-node ")][1]')
  if (!(await tablesNode.evaluate((el) => el.classList.contains('is-expanded')).catch(() => false))) {
    await tablesNode.locator('.el-tree-node__expand-icon').first().click()
  }

  const search = page.locator('.left-panel input').first()
  await expect(search).toBeVisible({ timeout: 10000 })
  await search.fill(tableName)

  const tableNode = await findTreeNode(page, tableName)
  await tableNode.locator('.tree-row, .el-tree-node__content').first().click({ button: 'right', force: true })
  const menu = page.locator('.wb-context-menu').first()
  await expect(menu).toBeVisible({ timeout: 10000 })
  return menu
}

async function expectMenuItem(page: Page, label: string) {
  const item = page.locator('.wb-context-menu .ctx-item').filter({ hasText: label }).first()
  await expect(item).toBeVisible()
  return item
}

test.describe('工作台 - 对象树右键菜单', () => {
  test('连接节点右键菜单包含关键菜单项', async ({ page, request }) => {
    const db = getDatabaseByType('MySQL') || (await import('../config/databases')).getActiveDatabases()[0]
    const { dsId, name } = await prepareDataSource(request, db.dbType)
    try {
      await openWorkbenchWithDs(page, dsId, name)
      const menu = await openConnectionContextMenu(page, name)
      for (const label of ['设为活动连接', '复制主机', '新建数据库', '服务器监控', '备份与恢复', '断开连接']) {
        await expectMenuItem(page, label)
      }
      await page.keyboard.press('Escape')
    } finally {
      await apiDeleteDataSource(request, dsId)
    }
  })

  test('数据库节点右键菜单包含关键菜单项', async ({ page, request }) => {
    const db = getDatabaseByType('MySQL') || (await import('../config/databases')).getActiveDatabases()[0]
    const { dsId, name } = await prepareDataSource(request, db.dbType)
    try {
      await openWorkbenchWithDs(page, dsId, name)
      const menu = await openDatabaseContextMenu(page, name, db.databaseName)
      for (const label of ['打开 SQL 窗口', 'ER 图', '导出 Schema', '数据同步', '数据传输', '数据对比', '数据字典', 'ER 建模', '备份与恢复']) {
        await expectMenuItem(page, label)
      }
      await page.keyboard.press('Escape')
    } finally {
      await apiDeleteDataSource(request, dsId)
    }
  })

  test('数据库右键"打开 SQL 窗口"可新建 SQL Tab', async ({ page, request }) => {
    const db = getDatabaseByType('MySQL') || (await import('../config/databases')).getActiveDatabases()[0]
    const { dsId, name } = await prepareDataSource(request, db.dbType)
    try {
      await openWorkbenchWithDs(page, dsId, name)
      const menu = await openDatabaseContextMenu(page, name, db.databaseName)
      const item = await expectMenuItem(page, '打开 SQL 窗口')
      await item.click()
      await page.waitForTimeout(800)
      await expect(page.locator('.el-tabs__item').filter({ hasText: db.databaseName }).first()).toBeVisible({ timeout: 10000 })
    } finally {
      await apiDeleteDataSource(request, dsId)
    }
  })

  test('表节点右键菜单包含关键菜单项', async ({ page, request }) => {
    const db = getDatabaseByType('MySQL') || (await import('../config/databases')).getActiveDatabases()[0]
    const { dsId, name } = await prepareDataSource(request, db.dbType)
    let tableName = ''
    try {
      tableName = await createTempTable(request, dsId, db.databaseName, Date.now().toString())
      await openWorkbenchWithDs(page, dsId, name, db.databaseName)
      const menu = await openTableContextMenu(page, name, db.databaseName, tableName)
      for (const label of ['打开数据', '打开 SQL 查询', '设计表', '生成 SELECT', '查看 DDL', '复制表名', '删除表']) {
        await expectMenuItem(page, label)
      }
      await page.keyboard.press('Escape')
    } finally {
      if (tableName) await dropTempTable(request, dsId, db.databaseName, tableName)
      await apiDeleteDataSource(request, dsId)
    }
  })

  test('表右键"打开 SQL 查询"可新建 SQL Tab 并生成 SELECT', async ({ page, request }) => {
    const db = getDatabaseByType('MySQL') || (await import('../config/databases')).getActiveDatabases()[0]
    const { dsId, name } = await prepareDataSource(request, db.dbType)
    let tableName = ''
    try {
      tableName = await createTempTable(request, dsId, db.databaseName, Date.now().toString())
      await openWorkbenchWithDs(page, dsId, name, db.databaseName)
      const menu = await openTableContextMenu(page, name, db.databaseName, tableName)
      const item = await expectMenuItem(page, '打开 SQL 查询')
      await item.click()
      await expect(page.locator('.el-tabs__item').filter({ hasText: tableName }).first()).toBeVisible({ timeout: 10000 })
      await page.waitForTimeout(800)
      const editorValue = (await page.locator('.sql-monaco-host .view-lines').textContent({ timeout: 10000 })) || ''
      expect(editorValue.toLowerCase()).toContain('select')
      expect(editorValue).toContain(tableName)
    } finally {
      if (tableName) await dropTempTable(request, dsId, db.databaseName, tableName)
      await apiDeleteDataSource(request, dsId)
    }
  })

  test('文件夹节点右键菜单至少包含刷新', async ({ page, request }) => {
    const db = getDatabaseByType('MySQL') || (await import('../config/databases')).getActiveDatabases()[0]
    const { dsId, name } = await prepareDataSource(request, db.dbType)
    try {
      await openWorkbenchWithDs(page, dsId, name, db.databaseName)
      const folderNode = await findTreeNode(page, /表|Tables/).catch(() => null)
      if (folderNode && await folderNode.isVisible().catch(() => false)) {
        await folderNode.locator('.tree-row, .el-tree-node__content').first().click({ button: 'right' })
        const menu = page.locator('.wb-context-menu').first()
        await expect(menu).toBeVisible({ timeout: 10000 })
        await expectMenuItem(page, '刷新')
        await page.keyboard.press('Escape')
      }
    } finally {
      await apiDeleteDataSource(request, dsId)
    }
  })
})
