/**
 * E2E 测试：工作台结果数据表按钮与右键菜单
 * 按 platform-automation-test-checklist 拆分后的结果表按钮专用文件
 */

import { test, expect, type Page, type APIRequestContext } from '../fixtures/authenticated.fixture'
import { getDatabaseByType } from '../config/databases'
import { waitForResult, selectDataSource } from '../helpers/ui-helpers'
import {
  apiCreateDataSource,
  apiDeleteDataSource,
  apiExecuteSql,
  apiGetSqlSafety,
  apiUpdateSqlSafety,
} from '../helpers/api-helpers'

const TEST_TAG = `[E2E-WB-RESULT-${Date.now()}]`

async function prepareDataSource(request: APIRequestContext, dbType: string) {
  const activeDbs = (await import('../config/databases')).getActiveDatabases()
  const db = activeDbs.find((d) => d.dbType === dbType) || activeDbs[0]
  if (!db) throw new Error(`No config for ${dbType}`)

  const name = `${TEST_TAG}-${dbType}-Result`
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

function resultActionGroups(page: Page) {
  return page.locator('.result-data-toolbar .result-actionbar .result-action-group')
}

async function expectToolbarGroup(page: Page, index: number, minButtons: number, label: string) {
  const group = resultActionGroups(page).nth(index)
  await expect(group, `${label} toolbar group`).toBeVisible({ timeout: 10000 })
  expect(await group.locator('button').count()).toBeGreaterThanOrEqual(minButtons)
  return group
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
  const tableName = `e2e_result_${suffix}`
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
    sql: `INSERT INTO \`${tableName}\` (name, val) VALUES ('alpha', 1), ('beta', 2), ('gamma', 3)`,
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

test.describe('工作台 - 结果数据表按钮', () => {
  test.slow()

  let originalSqlSafety: { guardEnabled: boolean; readOnlyDefault: boolean } | undefined

  test.beforeAll(async ({ request }) => {
    originalSqlSafety = await apiGetSqlSafety(request)
    await apiUpdateSqlSafety(request, { guardEnabled: false, readOnlyDefault: false })
  })

  test.afterAll(async ({ request }) => {
    if (originalSqlSafety) await apiUpdateSqlSafety(request, originalSqlSafety)
  })

  test('视图切换按钮 Grid/Tree/JSON/Form', async ({ page, request }) => {
    const db = getDatabaseByType('MySQL') || (await import('../config/databases')).getActiveDatabases()[0]
    const { dsId, name } = await prepareDataSource(request, db.dbType)
    try {
      await openWorkbenchWithDs(page, dsId, name, db.databaseName)
      await runCurrentSql(page, dsId, db.databaseName, 'SELECT 1 AS id UNION SELECT 2 AS id')
      await waitForResult(page, 30000)

      const viewSwitcher = page.locator('.result-data-toolbar .view-switcher-btn').first()
      const viewModes = [
        { label: '表格视图', mode: 'grid', selector: '.workbench-table' },
        { label: '树形视图', mode: 'tree', selector: '.result-tree-view' },
        { label: 'JSON 视图', mode: 'json', selector: '.result-json-view' },
        { label: '表单视图', mode: 'form', selector: '.result-form-view' },
      ]
      await expect(viewSwitcher).toBeVisible()
      for (const view of viewModes) {
        await viewSwitcher.click()
        const option = page.locator('.el-dropdown-menu:visible .el-dropdown-menu__item').filter({ hasText: view.label }).first()
        await expect(option).toBeVisible({ timeout: 10000 })
        await option.click()
        await expect(viewSwitcher).toHaveClass(new RegExp(`view-${view.mode}`))
        await expect(page.locator(view.selector).first()).toBeVisible({ timeout: 10000 })
      }
    } finally {
      await apiDeleteDataSource(request, dsId)
    }
  })

  test('列设置按钮和切换注释头', async ({ page, request }) => {
    const db = getDatabaseByType('MySQL') || (await import('../config/databases')).getActiveDatabases()[0]
    const { dsId, name } = await prepareDataSource(request, db.dbType)
    try {
      await openWorkbenchWithDs(page, dsId, name, db.databaseName)
      await runCurrentSql(page, dsId, db.databaseName, 'SELECT 1 AS id')
      await waitForResult(page, 30000)

      const columnGroup = await expectToolbarGroup(page, 1, 2, 'column settings')
      const colSetting = columnGroup.locator('button').first()
      await expect(colSetting).toBeEnabled()
      await colSetting.click()
      await expect(page.locator('.el-drawer:visible, .column-settings-drawer').first()).toBeVisible({ timeout: 10000 })
      await page.keyboard.press('Escape')

      const commentBtn = columnGroup.locator('button').nth(1)
      await expect(commentBtn).toBeEnabled()
      await commentBtn.click()
      await page.waitForTimeout(300)
    } finally {
      await apiDeleteDataSource(request, dsId)
    }
  })

  test('浮动筛选、清除筛选/排序、重置状态', async ({ page, request }) => {
    const db = getDatabaseByType('MySQL') || (await import('../config/databases')).getActiveDatabases()[0]
    const { dsId, name } = await prepareDataSource(request, db.dbType)
    try {
      await openWorkbenchWithDs(page, dsId, name, db.databaseName)
      await runCurrentSql(page, dsId, db.databaseName, 'SELECT 1 AS id UNION SELECT 2 AS id')
      await waitForResult(page, 30000)

      const filterGroup = await expectToolbarGroup(page, 5, 3, 'filter')
      const filterBtn = filterGroup.locator('button').first()
      await expect(filterBtn).toBeEnabled()
      await filterBtn.click()
      await page.waitForTimeout(300)

      await expect(filterGroup.locator('button').nth(1), 'clear filter/sort button').toBeVisible()
      await expect(filterGroup.locator('button').nth(2), 'reset state button').toBeVisible()
    } finally {
      await apiDeleteDataSource(request, dsId)
    }
  })

  test('刷新按钮', async ({ page, request }) => {
    const db = getDatabaseByType('MySQL') || (await import('../config/databases')).getActiveDatabases()[0]
    const { dsId, name } = await prepareDataSource(request, db.dbType)
    try {
      await openWorkbenchWithDs(page, dsId, name, db.databaseName)
      await runCurrentSql(page, dsId, db.databaseName, 'SELECT 1 AS id')
      await waitForResult(page, 30000)
      const refreshGroup = await expectToolbarGroup(page, 2, 1, 'refresh')
      const refreshBtn = refreshGroup.locator('button').first()
      await expect(refreshBtn).toBeEnabled()
      await refreshBtn.click()
      await page.waitForTimeout(500)
      await expect(page.locator('.result-data-wrap, .el-table__row').first()).toBeVisible()
    } finally {
      await apiDeleteDataSource(request, dsId)
    }
  })

  test('进入/退出编辑模式、新增行、删除行按钮与撤销状态', async ({ page, request }) => {
    const db = getDatabaseByType('MySQL') || (await import('../config/databases')).getActiveDatabases()[0]
    const { dsId, name } = await prepareDataSource(request, db.dbType)
    let tableName = ''
    try {
      tableName = await createTempTable(request, dsId, db.databaseName, Date.now().toString())
      await openWorkbenchWithDs(page, dsId, name, db.databaseName)
      await runCurrentSql(page, dsId, db.databaseName, `SELECT id, name, val FROM \`${tableName}\` ORDER BY id LIMIT 10`)
      await waitForResult(page, 30000)

      const editGroup = await expectToolbarGroup(page, 3, 3, 'edit')
      const editBtn = editGroup.locator('button').first()
      await expect(editBtn).toBeEnabled()
      await editBtn.click()
      await page.waitForTimeout(500)

      const addBtn = editGroup.locator('button').nth(1)
      await expect(addBtn).toBeEnabled()
      await addBtn.click()
      await page.waitForTimeout(300)
      await expect(editGroup.locator('button').nth(2), 'delete selected row button').toBeVisible()

      const changeGroup = await expectToolbarGroup(page, 4, 3, 'change actions')
      const undoBtn = changeGroup.locator('button').first()
      await expect(undoBtn).toBeVisible()
      await expect(undoBtn).toBeDisabled()
      await expect(changeGroup.locator('button').nth(1), 'preview changes button').toBeEnabled()
    } finally {
      if (tableName) await dropTempTable(request, dsId, db.databaseName, tableName)
      await apiDeleteDataSource(request, dsId)
    }
  })

  test('预览变更和提交变更', async ({ page, request }) => {
    const db = getDatabaseByType('MySQL') || (await import('../config/databases')).getActiveDatabases()[0]
    const { dsId, name } = await prepareDataSource(request, db.dbType)
    let tableName = ''
    try {
      tableName = await createTempTable(request, dsId, db.databaseName, Date.now().toString())
      await openWorkbenchWithDs(page, dsId, name, db.databaseName)
      await runCurrentSql(page, dsId, db.databaseName, `SELECT id, name, val FROM \`${tableName}\` ORDER BY id LIMIT 10`)
      await waitForResult(page, 30000)

      const editGroup = await expectToolbarGroup(page, 3, 3, 'edit')
      const editBtn = editGroup.locator('button').first()
      await expect(editBtn).toBeEnabled()
      await editBtn.click()
      await page.waitForTimeout(500)

      const addBtn = editGroup.locator('button').nth(1)
      await expect(addBtn).toBeEnabled()
      await addBtn.click()
      await page.waitForTimeout(300)

      const changeGroup = await expectToolbarGroup(page, 4, 3, 'change actions')
      const previewBtn = changeGroup.locator('button').nth(1)
      await expect(previewBtn).toBeEnabled()
      await previewBtn.click()
      const changesDrawer = page.locator('.changes-drawer, .el-drawer:visible').first()
      await expect(changesDrawer).toBeVisible({ timeout: 10000 })
      await expect(changesDrawer).toContainText('提交修改')
      await page.keyboard.press('Escape')

      const commitBtn = changeGroup.locator('button').nth(2)
      await expect(commitBtn).toBeEnabled()
    } finally {
      if (tableName) await dropTempTable(request, dsId, db.databaseName, tableName)
      await apiDeleteDataSource(request, dsId)
    }
  })

  test('导入按钮和导出下拉菜单', async ({ page, request }) => {
    const db = getDatabaseByType('MySQL') || (await import('../config/databases')).getActiveDatabases()[0]
    const { dsId, name } = await prepareDataSource(request, db.dbType)
    try {
      await openWorkbenchWithDs(page, dsId, name, db.databaseName)
      await runCurrentSql(page, dsId, db.databaseName, 'SELECT 1 AS id UNION SELECT 2 AS id')
      await waitForResult(page, 30000)

      const importGroup = await expectToolbarGroup(page, 6, 1, 'import')
      await expect(importGroup.getByRole('button', { name: '导入' })).toBeVisible()

      const exportGroup = await expectToolbarGroup(page, 7, 2, 'export')
      const exportDropdown = exportGroup.getByRole('button', { name: '导出' })
      await expect(exportDropdown).toBeVisible()
      await exportDropdown.click()
      await page.waitForTimeout(300)
      const menu = page.locator('.el-dropdown-menu:visible').first()
      await expect(menu).toBeVisible({ timeout: 10000 })
      expect(await menu.locator('.el-dropdown-menu__item').count()).toBeGreaterThan(0)
      await page.keyboard.press('Escape')
    } finally {
      await apiDeleteDataSource(request, dsId)
    }
  })

  test('查看 DDL 按钮', async ({ page, request }) => {
    const db = getDatabaseByType('MySQL') || (await import('../config/databases')).getActiveDatabases()[0]
    const { dsId, name } = await prepareDataSource(request, db.dbType)
    let tableName = ''
    try {
      tableName = await createTempTable(request, dsId, db.databaseName, Date.now().toString())
      await openWorkbenchWithDs(page, dsId, name, db.databaseName)
      await runCurrentSql(page, dsId, db.databaseName, `SELECT id, name, val FROM \`${tableName}\` ORDER BY id LIMIT 10`)
      await waitForResult(page, 30000)

      const exportGroup = await expectToolbarGroup(page, 7, 2, 'ddl')
      const ddlBtn = exportGroup.getByRole('button', { name: 'DDL' })
      await expect(ddlBtn).toBeEnabled()
      await ddlBtn.click()
      await expect(page.locator('.ddl-drawer, .el-drawer:visible, .el-dialog:visible').first()).toBeVisible({ timeout: 10000 })
      await page.keyboard.press('Escape')
    } finally {
      if (tableName) await dropTempTable(request, dsId, db.databaseName, tableName)
      await apiDeleteDataSource(request, dsId)
    }
  })

  test('结果筛选输入和分页控件', async ({ page, request }) => {
    const db = getDatabaseByType('MySQL') || (await import('../config/databases')).getActiveDatabases()[0]
    const { dsId, name } = await prepareDataSource(request, db.dbType)
    try {
      await openWorkbenchWithDs(page, dsId, name, db.databaseName)
      await runCurrentSql(page, dsId, db.databaseName, 'SELECT 1 AS id UNION SELECT 2 AS id UNION SELECT 3 AS id')
      await waitForResult(page, 30000)

      const filterInput = page.locator('.result-data-toolbar input[type="text"], .result-filter-input').first()
      if (await filterInput.isVisible().catch(() => false)) {
        await filterInput.fill('1')
        await page.waitForTimeout(500)
        await filterInput.clear()
      }

      const pager = page.locator('.result-data-pager .el-pagination, .el-pagination').first()
      await expect(pager).toBeVisible({ timeout: 10000 })
    } finally {
      await apiDeleteDataSource(request, dsId)
    }
  })

})
