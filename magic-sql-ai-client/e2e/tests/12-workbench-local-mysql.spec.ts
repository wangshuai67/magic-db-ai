import { expect, test, type Page, type APIRequestContext } from '../fixtures/authenticated.fixture'
import { getDatabaseByType } from '../config/databases'
import {
  apiCreateDataSource,
  apiDeleteDataSource,
  apiExecuteSql,
  apiGetDatabases,
  apiGetDataSourceList,
  apiGetSqlSafety,
  apiGetTables,
  apiUpdateSqlSafety,
} from '../helpers/api-helpers'

const API_BASE_URL = process.env.TEST_BASE_URL || 'http://localhost:18080'

let LOCAL_CONNECTION_ID = 0
let LOCAL_CONNECTION_NAME = ''
let LOCAL_DATABASE = ''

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
}

async function openLocalWorkbench(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem('workbench.aiPanelCollapsed', 'true')
    localStorage.setItem('workbench.outputPanelCollapsed', 'false')
  })
  await page.goto(`/workspace?connectionId=${LOCAL_CONNECTION_ID}`)
  await expect(page.locator('.workbench-main, .editor').first()).toBeVisible({ timeout: 15000 })
  await expect(page.locator('.sql-conn-select')).toContainText(LOCAL_CONNECTION_NAME, { timeout: 15000 })
  await chooseSelectOption(page, '.sql-db-select', LOCAL_DATABASE)
  await expect(page.locator('.sql-db-select')).toContainText(LOCAL_DATABASE, { timeout: 10000 })
}

async function runCurrentSql(page: Page, sql: string) {
  await setEditorSql(page, sql)
  const [response] = await Promise.all([
    page.waitForResponse((res) => res.url().includes('/api/sql/execute') && res.request().method() === 'POST', { timeout: 30000 }),
    page.locator('.sql-action-btn.sql-ico-run').first().click(),
  ])
  expect(response.status()).toBe(200)
  const payload = JSON.parse(response.request().postData() || '{}')
  expect(payload.dataSourceId).toBe(LOCAL_CONNECTION_ID)
  expect(payload.databaseName).toBe(LOCAL_DATABASE)
  const json = await response.json()
  expect(json.success).toBe(true)
  expect(json.data?.success).toBe(true)
  return json.data
}

async function runAllSql(page: Page, sql: string) {
  await setEditorSql(page, sql)
  const runAllButton = page.locator(
    '[title="运行全部"], [aria-label="运行全部"], .sql-action-btn.sql-ico-run-all, .sql-tool-exec .sql-action-btn:has-text("全部")'
  ).first()
  await expect(runAllButton).toBeVisible({ timeout: 10000 })
  const [response] = await Promise.all([
    page.waitForResponse((res) => res.url().includes('/api/sql/execute') && res.request().method() === 'POST', { timeout: 30000 }),
    runAllButton.click(),
  ])
  expect(response.status()).toBe(200)
  const payload = JSON.parse(response.request().postData() || '{}')
  expect(payload.dataSourceId).toBe(LOCAL_CONNECTION_ID)
  expect(payload.databaseName).toBe(LOCAL_DATABASE)
  const json = await response.json()
  expect(json.success).toBe(true)
  expect(json.data?.success).toBe(true)
  return json.data
}

async function expectResultGridReady(page: Page) {
  await expect(page.getByRole('grid').first()).toBeVisible({ timeout: 15000 })
}

async function runSqlAndReturnJson(page: Page, sql: string) {
  await setEditorSql(page, sql)
  const [response] = await Promise.all([
    page.waitForResponse((res) => res.url().includes('/api/sql/execute') && res.request().method() === 'POST', { timeout: 30000 }),
    page.locator('.sql-action-btn.sql-ico-run').first().click(),
  ])
  expect(response.status()).toBe(200)
  return response.json()
}

async function handleConfirmIfShown(page: Page, confirm = true) {
  const messageBox = page.locator('.el-message-box').first()
  const visible = await messageBox.isVisible().catch(() => false)
  if (!visible) return false
  const btnPattern = confirm ? /确认|确定|执行/ : /取消/
  const btn = messageBox.locator('.el-message-box__btns button').filter({ hasText: btnPattern }).first()
  await btn.click()
  await messageBox.waitFor({ state: 'hidden', timeout: 10000 }).catch(() => {})
  return true
}

async function waitForConfirmAndHandle(page: Page, confirm = true, timeout = 5000) {
  const messageBox = page.locator('.el-message-box').first()
  try {
    await messageBox.waitFor({ state: 'visible', timeout })
    return await handleConfirmIfShown(page, confirm)
  } catch {
    return false
  }
}

async function runSqlWithOptionalDangerConfirm(page: Page, sql: string, confirm = true) {
  await setEditorSql(page, sql)
  const responsePromise = page.waitForResponse((res) => res.url().includes('/api/sql/execute') && res.request().method() === 'POST', { timeout: 30000 })
  await page.locator('.sql-action-btn.sql-ico-run').first().click()
  const shown = await waitForConfirmAndHandle(page, confirm, 5000)
  if (confirm) {
    const response = await responsePromise
    expect(response.status()).toBe(200)
    return response.json()
  }
  responsePromise.catch(() => {})
  return { shown }
}

async function createTempTable(request: APIRequestContext) {
  const rand = Math.random().toString(36).slice(2, 8)
  const tableName = `e2e_local_${Date.now()}_${rand}`

  const createResult = await apiExecuteSql(request, {
    dataSourceId: LOCAL_CONNECTION_ID,
    databaseName: LOCAL_DATABASE,
    sql: `CREATE TABLE \`${tableName}\` (
      id INT PRIMARY KEY AUTO_INCREMENT,
      name VARCHAR(50),
      age INT
    )`,
  })
  expect(createResult.success).toBe(true)

  const insertResult = await apiExecuteSql(request, {
    dataSourceId: LOCAL_CONNECTION_ID,
    databaseName: LOCAL_DATABASE,
    sql: `INSERT INTO \`${tableName}\` (name, age) VALUES ('init', 20)`,
  })
  expect(insertResult.success).toBe(true)

  const drop = async () => {
    await apiExecuteSql(request, {
      dataSourceId: LOCAL_CONNECTION_ID,
      databaseName: LOCAL_DATABASE,
      sql: `DROP TABLE IF EXISTS \`${tableName}\``,
    })
  }

  return { tableName, drop }
}

let sharedFixtureTableName = ''

async function createSharedFixtureTable(request: APIRequestContext) {
  const rand = Math.random().toString(36).slice(2, 8)
  const tableName = `e2e_local_fixture_${Date.now()}_${rand}`
  const createResult = await apiExecuteSql(request, {
    dataSourceId: LOCAL_CONNECTION_ID,
    databaseName: LOCAL_DATABASE,
    sql: `CREATE TABLE \`${tableName}\` (
      id INT PRIMARY KEY AUTO_INCREMENT,
      username VARCHAR(64) NOT NULL,
      email VARCHAR(128) NOT NULL,
      status VARCHAR(20) NOT NULL
    )`,
  })
  expect(createResult.success).toBe(true)

  const values = Array.from({ length: 25 }, (_, index) => {
    const number = index + 1
    const username = index === 0 ? 'zhangsan' : `fixture_user_${String(number).padStart(2, '0')}`
    return `('${username}', '${username}@example.test', '${index % 2 === 0 ? 'active' : 'inactive'}')`
  }).join(', ')
  const insertResult = await apiExecuteSql(request, {
    dataSourceId: LOCAL_CONNECTION_ID,
    databaseName: LOCAL_DATABASE,
    sql: `INSERT INTO \`${tableName}\` (username, email, status) VALUES ${values}`,
  })
  expect(insertResult.success).toBe(true)
  return tableName
}

async function dropSharedFixtureTable(request: APIRequestContext) {
  if (!sharedFixtureTableName) return
  await apiExecuteSql(request, {
    dataSourceId: LOCAL_CONNECTION_ID,
    databaseName: LOCAL_DATABASE,
    sql: `DROP TABLE IF EXISTS \`${sharedFixtureTableName}\``,
  })
  sharedFixtureTableName = ''
}

test.describe('工作台 - 真实 MySQL 主流程', () => {
  let originalSqlSafety: { guardEnabled: boolean; readOnlyDefault: boolean } | undefined

  test.beforeAll(async ({ request }) => {
    originalSqlSafety = await apiGetSqlSafety(request)
    await apiUpdateSqlSafety(request, { guardEnabled: false, readOnlyDefault: false })

    const db = getDatabaseByType('MySQL')
    if (!db) throw new Error('缺少可用的 MySQL E2E 数据库配置')

    LOCAL_CONNECTION_NAME = `[E2E-WB-MYSQL-${Date.now()}]`
    LOCAL_DATABASE = db.databaseName
    LOCAL_CONNECTION_ID = await apiCreateDataSource(request, {
      name: LOCAL_CONNECTION_NAME,
      dbType: db.dbType,
      host: db.host,
      port: db.port,
      databaseName: db.databaseName,
      username: db.username,
      password: db.password,
      url: db.url,
      driverClass: db.driverClass,
      properties: db.properties,
    })

    const dataSources = await apiGetDataSourceList(request)
    expect(dataSources.some((item) => item.id === LOCAL_CONNECTION_ID && item.name === LOCAL_CONNECTION_NAME)).toBe(true)

    const databases = await apiGetDatabases(request, LOCAL_CONNECTION_ID)
    expect(databases).toContain(LOCAL_DATABASE)

    // Remove leftovers from failed retries so the suite remains isolated and repeatable.
    const oldTempTables = await apiExecuteSql(request, {
      dataSourceId: LOCAL_CONNECTION_ID,
      databaseName: LOCAL_DATABASE,
      sql: `SELECT table_name AS t FROM information_schema.tables WHERE table_schema='${LOCAL_DATABASE.replace(/'/g, "''")}' AND table_name LIKE 'e2e_local_%'`,
    })
    for (const row of oldTempTables.data || []) {
      const tableName = String(row.t || row.table_name || '')
      if (tableName) {
        await apiExecuteSql(request, {
          dataSourceId: LOCAL_CONNECTION_ID,
          databaseName: LOCAL_DATABASE,
          sql: `DROP TABLE IF EXISTS \`${tableName}\``,
        })
      }
    }

    sharedFixtureTableName = await createSharedFixtureTable(request)
    // SQL DDL and metadata listing use separate cache paths; emulate a real object-tree refresh
    // before asserting that the newly-created fixture is discoverable through metadata.
    const evictResponse = await request.post(
      `${API_BASE_URL}/api/metadata/cache/evict?dataSourceId=${LOCAL_CONNECTION_ID}`
    )
    expect(evictResponse.ok()).toBe(true)
    const tables = await apiGetTables(request, LOCAL_CONNECTION_ID, LOCAL_DATABASE)
    expect(tables).toContain(sharedFixtureTableName)

    const probe = await apiExecuteSql(request, {
      dataSourceId: LOCAL_CONNECTION_ID,
      databaseName: LOCAL_DATABASE,
      sql: `SELECT COUNT(*) AS total_count FROM \`${sharedFixtureTableName}\``,
    })
    expect(probe.success).toBe(true)
    expect(Number(probe.data?.[0]?.total_count || 0)).toBe(25)
  })

  test.afterAll(async ({ request }) => {
    try {
      await dropSharedFixtureTable(request)
    } finally {
      try {
        if (LOCAL_CONNECTION_ID) await apiDeleteDataSource(request, LOCAL_CONNECTION_ID)
      } finally {
        if (originalSqlSafety) await apiUpdateSqlSafety(request, originalSqlSafety)
      }
    }
  })

  test('固定连接和数据库上下文可执行 SQL', async ({ page }) => {
    await openLocalWorkbench(page)

    const result = await runCurrentSql(page, `SELECT DATABASE() AS db_name, COUNT(*) AS total_count FROM \`${sharedFixtureTableName}\``)

    expect(result.columns).toContain('db_name')
    expect(result.columns).toContain('total_count')
    expect(result.data[0].db_name).toBe(LOCAL_DATABASE)
    expect(Number(result.data[0].total_count)).toBeGreaterThan(0)
    await expectResultGridReady(page)
    await expect(page.getByRole('gridcell', { name: LOCAL_DATABASE }).first()).toBeVisible({ timeout: 15000 })
  })

  test('Tab 操作和 SQL 编辑器 AI Prompt 入口可用', async ({ page }) => {
    await openLocalWorkbench(page)

    const tabCount = await page.locator('.el-tabs__item').count()
    await page.locator('.el-tabs__new-tab, .el-icon-plus').first().click()
    await expect.poll(async () => page.locator('.el-tabs__item').count()).toBeGreaterThanOrEqual(tabCount)

    await page.locator('.sql-action-ai').first().click()
    await expect(page.locator('.ai-prompt-bar')).toBeVisible({ timeout: 10000 })
    await expect(page.locator('.ai-prompt-input')).toBeVisible()
    await expect(page.locator('.ai-context-info')).toContainText('MySQL')
    await expect(page.locator('.ai-context-info')).toContainText(LOCAL_DATABASE)
    await page.locator('.ai-prompt-bar .ai-icon-btn').click()
    await expect(page.locator('.ai-prompt-bar')).toBeHidden({ timeout: 10000 })
  })

  test('查询结果、视图切换、分页和导出菜单可用', async ({ page }) => {
    await openLocalWorkbench(page)

    const result = await runCurrentSql(page, `SELECT id, username, email, status FROM \`${sharedFixtureTableName}\` ORDER BY id LIMIT 50`)
    expect(result.rowCount).toBeGreaterThan(0)

    await expectResultGridReady(page)
    await expect(page.getByRole('columnheader', { name: 'username' })).toBeVisible({ timeout: 15000 })
    await expect(page.getByRole('gridcell', { name: 'zhangsan' }).first()).toBeVisible({ timeout: 15000 })
    await expect(page.locator('.result-data-toolbar')).toBeVisible()
    await expect(page.locator('.result-data-pager .el-pagination')).toBeVisible()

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

    await page.locator('.result-data-toolbar .el-dropdown .wb-mini-btn.c-green').first().click()
    await expect(page.locator('.el-dropdown-menu:visible .el-dropdown-menu__item').first()).toBeVisible({ timeout: 10000 })
    expect(await page.locator('.el-dropdown-menu:visible .el-dropdown-menu__item').count()).toBeGreaterThan(3)
    await page.keyboard.press('Escape')
  })

  test('数据编辑入口和结果 AI 问数抽屉可打开', async ({ page }) => {
    await openLocalWorkbench(page)

    await runCurrentSql(page, `SELECT id, username, email, status FROM \`${sharedFixtureTableName}\` ORDER BY id LIMIT 20`)
    await expectResultGridReady(page)

    const editGroup = page.locator('.result-data-toolbar .result-action-group').filter({
      has: page.locator('button.c-red'),
    }).first()
    await expect(editGroup.locator('button')).toHaveCount(4)
    await expect(editGroup.locator('button').first()).toBeVisible()

    await page.locator('.result-ai-btn').click()
    await expect(page.locator('.result-ai-drawer')).toBeVisible({ timeout: 10000 })
    await expect(page.locator('.result-ai-drawer textarea')).toBeVisible()
    await page.locator('.result-ai-footer button').first().click()
    await expect(page.locator('.result-ai-drawer')).toBeHidden({ timeout: 10000 })
  })

  test('对象树、快捷键、批量结果和执行历史入口可用', async ({ page }) => {
    await openLocalWorkbench(page)

    await expect(page.locator('.left-panel')).toBeVisible()
    const mysqlNode = page.locator('.left-panel .el-tree-node').filter({ hasText: 'MySQL' }).first()
    await expect(mysqlNode).toBeVisible({ timeout: 15000 })
    await mysqlNode.click({ button: 'right' })
    await expect(page.locator('.wb-context-menu:visible, .el-dropdown-menu:visible, .context-menu:visible').first()).toBeVisible({ timeout: 10000 })
    await page.keyboard.press('Escape')

    await setEditorSql(page, `SELECT id, username FROM \`${sharedFixtureTableName}\` ORDER BY id LIMIT 3`)
    const [shortcutResponse] = await Promise.all([
      page.waitForResponse((res) => res.url().includes('/api/sql/execute') && res.request().method() === 'POST', { timeout: 30000 }),
      page.keyboard.press('Control+Enter'),
    ])
    expect(shortcutResponse.status()).toBe(200)
    const shortcutResult = await shortcutResponse.json()
    expect(shortcutResult.data?.success).toBe(true)

    const batch = await runAllSql(page, 'SELECT 1 AS one_value; SELECT 2 AS two_value;')
    expect(batch.batchItems?.length).toBeGreaterThanOrEqual(2)
    await expect(page.locator('.result-set-tab').first()).toBeVisible({ timeout: 15000 })

    await page.locator('.menu-btn').filter({ hasText: '执行历史' }).click()
    await expect(page.locator('.sql-history-dialog')).toBeVisible({ timeout: 15000 })
    await expect(page.locator('.sql-history-dialog .el-table__row').first()).toBeVisible({ timeout: 15000 })
    await page.locator('.sql-history-actions .dialog-header-btn').last().click()
    await expect(page.locator('.sql-history-dialog')).toBeHidden({ timeout: 10000 })
  })

  test('错误 SQL 执行失败并展示 AI 修复入口', async ({ page }) => {
    await page.route('**/api/ai/fix-sql', async (route) => {
      await route.fulfill({
        status: 200,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          code: 200,
          message: '',
          data: { fixedSql: 'SELECT 1', reason: '语法错误：应为 SELECT' },
          timestamp: Date.now(),
        }),
      })
    })

    await openLocalWorkbench(page)

    const json = await runSqlAndReturnJson(page, 'SELECTT 1')
    expect(json.data?.success).toBe(false)

    const errorCard = page.locator('.result-code-card.is-error').first()
    await expect(errorCard).toBeVisible({ timeout: 15000 })
    await expect(errorCard.locator('.result-code-title')).toContainText('执行失败')

    const aiFix = errorCard.locator('.result-code-ai-fix')
    await expect(aiFix).toBeVisible()
    const inlineFix = aiFix.locator('.ai-fix-inline')
    await expect(inlineFix).toBeVisible({ timeout: 15000 })
    await expect(inlineFix.locator('.ai-fix-inline-code')).toContainText('SELECT 1')
  })

  test('AI 一键修复可生成建议并应用到编辑器', async ({ page }) => {
    const fixedSql = 'SELECT 1 AS fixed'

    await page.route('**/api/ai/fix-sql', async (route) => {
      await route.fulfill({
        status: 200,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          code: 200,
          message: '',
          data: { fixedSql, reason: '语法错误：应为 SELECT' },
          timestamp: Date.now(),
        }),
      })
    })

    await openLocalWorkbench(page)

    const json = await runSqlAndReturnJson(page, 'SELECTT 1')
    expect(json.data?.success).toBe(false)

    const errorCard = page.locator('.result-code-card.is-error').first()
    await expect(errorCard).toBeVisible({ timeout: 15000 })
    const inlineFix = errorCard.locator('.ai-fix-inline')
    await expect(inlineFix).toBeVisible({ timeout: 15000 })
    await expect(inlineFix.locator('.ai-fix-inline-code')).toContainText(fixedSql)

    const applyBtn = errorCard.locator('.ai-fix-inline-actions button').filter({ hasText: '应用修复到编辑器' })
    await expect(applyBtn).toBeVisible()
    await applyBtn.click()

    await expect(page.locator('.el-message--success').filter({ hasText: '已应用修复到编辑器' })).toBeVisible({ timeout: 10000 })
    // 工作台的 Monaco 实例未挂载到 window.monaco，通过 DOM 文本验证编辑器内容
    const editorHost = page.locator('.sql-monaco-host').first()
    await expect(editorHost).toBeVisible()
    await expect(editorHost.locator('.view-lines')).toContainText(fixedSql, { timeout: 15000 })
  })

  test('临时表写入操作成功', async ({ page, request }) => {
    const { tableName, drop } = await createTempTable(request)
    try {
      await openLocalWorkbench(page)

      const insertJson = await runSqlAndReturnJson(page, `INSERT INTO \`${tableName}\` (name, age) VALUES ('alice', 30)`)
      expect(insertJson.success).toBe(true)
      expect(insertJson.data?.success).toBe(true)

      const updateJson = await runSqlAndReturnJson(page, `UPDATE \`${tableName}\` SET age=31 WHERE name='alice'`)
      expect(updateJson.success).toBe(true)
      expect(updateJson.data?.success).toBe(true)

      const deleteJson = await runSqlAndReturnJson(page, `DELETE FROM \`${tableName}\` WHERE name='alice'`)
      expect(deleteJson.success).toBe(true)
      expect(deleteJson.data?.success).toBe(true)

      const selectResult = await runCurrentSql(page, `SELECT * FROM \`${tableName}\``)
      expect(selectResult.rowCount).toBe(1)
      expect(selectResult.data[0].name).toBe('init')
    } finally {
      await drop()
    }
  })

  test('危险 SQL 确认：取消不执行，确认后执行', async ({ page, request }) => {
    const { tableName, drop } = await createTempTable(request)
    const originalSafety = await apiGetSqlSafety(request)
    try {
      // 临时关闭后端 SQL 安全守卫，否则 TRUNCATE/DELETE 会被服务端拦截
      await apiUpdateSqlSafety(request, { guardEnabled: false, readOnlyDefault: false })

      await openLocalWorkbench(page)

      const cancelJson = await runSqlWithOptionalDangerConfirm(page, `DELETE FROM \`${tableName}\``, false)
      expect(cancelJson.shown).toBe(true)

      const countAfterCancel = await apiExecuteSql(request, {
        dataSourceId: LOCAL_CONNECTION_ID,
        databaseName: LOCAL_DATABASE,
        sql: `SELECT COUNT(*) AS c FROM \`${tableName}\``,
      })
      expect(Number(countAfterCancel.data?.[0]?.c)).toBeGreaterThan(0)

      // 关闭可能自动打开的 AI 修复弹窗，避免遮挡运行按钮
      await page.keyboard.press('Escape')

      const confirmJson = await runSqlWithOptionalDangerConfirm(page, `DELETE FROM \`${tableName}\``, true)
      expect(confirmJson.success).toBe(true)
      expect(confirmJson.data?.success).toBe(true)

      const countAfterConfirm = await apiExecuteSql(request, {
        dataSourceId: LOCAL_CONNECTION_ID,
        databaseName: LOCAL_DATABASE,
        sql: `SELECT COUNT(*) AS c FROM \`${tableName}\``,
      })
      expect(Number(countAfterConfirm.data?.[0]?.c)).toBe(0)
    } finally {
      await apiUpdateSqlSafety(request, originalSafety)
      await drop()
    }
  })

  test('结果单元格右键菜单可用', async ({ page }) => {
    await openLocalWorkbench(page)

    await runCurrentSql(page, `SELECT id, username, email, status FROM \`${sharedFixtureTableName}\` ORDER BY id LIMIT 20`)
    await expectResultGridReady(page)

    const cell = page.locator('.ag-row:not(.ag-row-pinned) .ag-cell[col-id="username"]').first()
    await expect(cell).toBeVisible({ timeout: 15000 })
    await cell.click({ button: 'right' })

    const menu = page.locator('.wb-context-menu').first()
    await expect(menu).toBeVisible({ timeout: 10000 })

    const expectedLabels = [
      '复制单元格',
      '复制整行 (TSV)',
      '复制列名',
      '复制为 INSERT',
      '导出已加载数据为 CSV',
      '导出已加载数据为 JSON',
      '导出已加载数据为 Excel (.xls)',
      '导出已加载数据为 INSERT SQL',
    ]
    for (const label of expectedLabels) {
      await expect(menu.locator('.ctx-item').filter({ hasText: label }).first()).toBeVisible()
    }

    await menu.locator('.ctx-item').filter({ hasText: '复制单元格' }).first().click()
    await expect(menu).toBeHidden({ timeout: 10000 })
  })

  test('结果表头右键菜单可用', async ({ page }) => {
    await openLocalWorkbench(page)

    await runCurrentSql(page, `SELECT id, username, email, status FROM \`${sharedFixtureTableName}\` ORDER BY id LIMIT 20`)
    await expectResultGridReady(page)

    const header = page.locator('.ag-header-cell-text').first()
    await expect(header).toBeVisible({ timeout: 15000 })
    await header.click({ button: 'right' })

    const menu = page.locator('.wb-context-menu').first()
    await expect(menu).toBeVisible({ timeout: 10000 })

    const expectedLabels = [
      '复制列名',
      '导出已加载数据为 CSV',
      '导出已加载数据为 JSON',
      '导出已加载数据为 Excel (.xls)',
      '导出已加载数据为 INSERT SQL',
    ]
    for (const label of expectedLabels) {
      await expect(menu.locator('.ctx-item').filter({ hasText: label }).first()).toBeVisible()
    }

    await page.keyboard.press('Escape')
  })
})
