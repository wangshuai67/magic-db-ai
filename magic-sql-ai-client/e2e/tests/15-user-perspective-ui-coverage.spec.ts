import { test, expect, type APIRequestContext, type Locator, type Page } from '../fixtures/authenticated.fixture'
import {
  apiCreateDataSource,
  apiDeleteDataSource,
  apiExecuteSql,
  apiGetDataSourceList,
  apiGetDatabases,
  apiGetSqlSafety,
  apiGetTables,
  apiMongoExecute,
  apiMongoGetCollections,
  apiMongoTestConnection,
  apiRedisExecute,
  apiRedisGetDatabases,
  apiRedisScanKeys,
  apiUpdateSqlSafety,
  type DataSource,
} from '../helpers/api-helpers'
import { getDatabaseByType } from '../config/databases'
import { mongoDropCollectionScript, runCleanupActions, runCleanupAllowingMissingObject, runSuccessfulCleanup } from '../helpers/cleanup-helpers'
import { loadMoreTreeNodesUntil } from '../screenshots/helpers/tree-helpers'

const API_BASE_URL = process.env.TEST_BASE_URL || 'http://localhost:18080'
const TEST_TAG = `E2E_UI_${Date.now()}`
const createdDataSourceIds = new Set<number>()

type UiDbType = 'Oracle' | 'SQLServer'
type TestDataSource = DataSource & { properties?: string }

const RELATIONAL_UI_TYPES: UiDbType[] = ['Oracle', 'SQLServer']

function normalizeDbType(type?: string) {
  return String(type || '').replace(/[\s_-]/g, '').toUpperCase()
}

function matchesDbType(actual: string | undefined, expected: string) {
  const normalizedActual = normalizeDbType(actual)
  const normalizedExpected = normalizeDbType(expected)
  if (normalizedExpected === 'SQLSERVER') {
    return normalizedActual === 'SQLSERVER' || normalizedActual === 'MSSQL'
  }
  if (normalizedExpected === 'MONGODBNATIVE') {
    return normalizedActual === 'MONGODB' || normalizedActual === 'MONGODBNATIVE'
  }
  return normalizedActual === normalizedExpected
}

function isReusableDataSourceForScenario(ds: DataSource, dbType: string) {
  const normalized = normalizeDbType(dbType)
  if (normalized === 'ORACLE') {
    const url = String(ds.url || '')
    return !url || url.includes('@//')
  }
  if (normalized === 'REDIS' || normalized === 'MONGODBNATIVE') {
    const properties = String((ds as TestDataSource).properties || '')
    return /"allowWrite"\s*:\s*true/i.test(properties) || /allowWrite\s*=\s*true/i.test(properties)
  }
  return true
}

async function getRequiredDataSource(request: APIRequestContext, dbType: string) {
  const list = await apiGetDataSourceList(request)
  const reusable = list.find((item) => matchesDbType(item.dbType, dbType) && isReusableDataSourceForScenario(item, dbType))
  if (reusable) {
    expect(reusable.id, `${dbType} datasource should have id`).toBeTruthy()
    return reusable as TestDataSource
  }

  const configType = normalizeDbType(dbType) === 'MONGODBNATIVE' ? 'MongoDB Native' : dbType
  const config = getDatabaseByType(configType)
  test.skip(!config, `${dbType} 未在私有 E2E 环境中完整配置`)
  if (!config) throw new Error(`${dbType} E2E configuration is unavailable`)

  const payload = {
    name: `${TEST_TAG}_${dbType}_CONN`,
    dbType: config.dbType,
    host: config.host,
    port: config.port,
    databaseName: config.databaseName,
    username: config.username,
    password: config.password,
    url: config.url,
    driverClass: config.driverClass,
    properties: (config as TestDataSource).properties,
  } as TestDataSource
  const id = await apiCreateDataSource(request, payload)
  createdDataSourceIds.add(id)
  return { ...payload, id }
}

async function postJson<T = any>(request: APIRequestContext, path: string, data: unknown): Promise<T> {
  const res = await request.post(`${API_BASE_URL}${path}`, {
    data,
    headers: { 'Content-Type': 'application/json' },
  })
  expect(res.status(), `${path} HTTP status`).toBe(200)
  return res.json() as Promise<T>
}

async function evictMetadataCache(request: APIRequestContext, dataSourceId: number) {
  await postJson(request, `/api/metadata/cache/evict?dataSourceId=${dataSourceId}`, {})
}

async function pickDatabase(request: APIRequestContext, ds: TestDataSource, dbType: UiDbType) {
  const databases = await apiGetDatabases(request, ds.id!)
  expect(databases, `${dbType} database/schema nodes`).toBeInstanceOf(Array)
  expect(databases.length, `${dbType} should load at least one database/schema node`).toBeGreaterThan(0)

  if (dbType === 'Oracle') {
    const username = String(ds.username || '').toUpperCase()
    return databases.find((name) => name.toUpperCase() === username) || databases[0]
  }
  const configured = ds.databaseName
  if (configured && databases.some((name) => name.toLowerCase() === configured.toLowerCase())) {
    return databases.find((name) => name.toLowerCase() === configured.toLowerCase())!
  }
  return databases.find((name) => name.toLowerCase() === 'master') || databases[0]
}

function q(dbType: UiDbType, name: string) {
  if (dbType === 'SQLServer') return `[${name.replace(/]/g, ']]')}]`
  return name
}

function createTableSql(dbType: UiDbType, tableName: string) {
  if (dbType === 'Oracle') {
    return `CREATE TABLE ${q(dbType, tableName)} (ID NUMBER PRIMARY KEY, NAME VARCHAR2(60))`
  }
  return `CREATE TABLE ${q(dbType, tableName)} (id INT NOT NULL PRIMARY KEY, name NVARCHAR(60))`
}

function insertSql(dbType: UiDbType, tableName: string) {
  if (dbType === 'Oracle') return `INSERT INTO ${q(dbType, tableName)} (ID, NAME) VALUES (1, 'ui-value')`
  return `INSERT INTO ${q(dbType, tableName)} (id, name) VALUES (1, N'ui-value')`
}

function dropSql(dbType: UiDbType, tableName: string) {
  if (dbType === 'SQLServer') {
    return `IF OBJECT_ID(N'${tableName}', N'U') IS NOT NULL DROP TABLE ${q(dbType, tableName)}`
  }
  return `DROP TABLE ${q(dbType, tableName)} PURGE`
}

async function executeSqlIgnoreError(request: APIRequestContext, ds: TestDataSource, databaseName: string, sql: string) {
  await runCleanupAllowingMissingObject(`remove pre-existing ${ds.dbType} fixture object`, () =>
    apiExecuteSql(request, { dataSourceId: ds.id!, databaseName, sql }),
  )
}

async function executeSqlOk(request: APIRequestContext, ds: TestDataSource, databaseName: string, sql: string) {
  const result = await apiExecuteSql(request, { dataSourceId: ds.id!, databaseName, sql })
  expect(result?.success, result?.message || sql).toBe(true)
  return result
}

async function openWorkbenchWithDs(page: Page, ds: TestDataSource, databaseName?: string) {
  await page.addInitScript(() => {
    localStorage.setItem('workbench.aiPanelCollapsed', 'true')
    localStorage.setItem('workbench.outputPanelCollapsed', 'false')
  })
  await page.goto(`/workspace?connectionId=${ds.id}`)
  await expect(page.locator('.workbench-main, .editor').first()).toBeVisible({ timeout: 20000 })
  await expect(page.locator('.left-panel').first()).toBeVisible({ timeout: 20000 })
  await expect(page.locator('.sql-conn-select').first()).toContainText(ds.name, { timeout: 20000 })

  if (databaseName) {
    const dbSelect = page.locator('.sql-db-select').first()
    if (await dbSelect.isVisible().catch(() => false)) {
      const text = await dbSelect.textContent().catch(() => '')
      if (!text.includes(databaseName)) {
        await dbSelect.click()
        const option = page.locator('.el-select-dropdown__item').filter({ hasText: databaseName }).last()
        await expect(option).toBeVisible({ timeout: 15000 })
        await option.click()
        await expect(dbSelect).toContainText(databaseName, { timeout: 10000 })
      }
    }
  }
}

async function findTreeNode(page: Page, label: string | RegExp, timeout = 20000) {
  const labelEl = page.locator('.left-panel .tree-label:visible, .left-panel .el-tree-node__label:visible').filter({ hasText: label }).first()
  await expect(labelEl).toBeVisible({ timeout })
  const node = labelEl.locator('xpath=ancestor::div[contains(concat(" ", normalize-space(@class), " "), " el-tree-node ")][1]')
  await expect(node).toBeVisible({ timeout })
  return node
}

async function findTreeNodeIfExists(page: Page, label: string | RegExp) {
  const labelEl = page.locator('.left-panel .tree-label:visible, .left-panel .el-tree-node__label:visible').filter({ hasText: label }).first()
  if (!(await labelEl.isVisible().catch(() => false))) return null
  const node = labelEl.locator('xpath=ancestor::div[contains(concat(" ", normalize-space(@class), " "), " el-tree-node ")][1]')
  return (await node.isVisible().catch(() => false)) ? node : null
}

async function expandNodeByLabel(page: Page, label: string | RegExp) {
  const node = await findTreeNode(page, label)
  await node.scrollIntoViewIfNeeded()
  const icon = node.locator('.el-tree-node__expand-icon').first()
  if (await icon.isVisible().catch(() => false)) {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const expanded = await node.evaluate((el) => el.classList.contains('is-expanded')).catch(() => false)
      if (expanded) break
      await icon.click({ force: true })
      await page.waitForTimeout(1000)
    }
  }
  return node
}

async function expandIfExists(page: Page, label: string | RegExp) {
  const node = await findTreeNodeIfExists(page, label)
  if (!node) return null
  await expandNodeByLabel(page, label)
  return node
}

async function expandTablesFolderUnder(node: Locator) {
  const labelEl = node.locator('.tree-label, .el-tree-node__label').filter({ hasText: /^表|Tables/i }).first()
  if (!(await labelEl.isVisible().catch(() => false))) return false
  const folderNode = labelEl.locator('xpath=ancestor::div[contains(concat(" ", normalize-space(@class), " "), " el-tree-node ")][1]')
  const icon = folderNode.locator('.el-tree-node__expand-icon').first()
  if (await icon.isVisible().catch(() => false)) {
    const expanded = await folderNode.evaluate((el) => el.classList.contains('is-expanded')).catch(() => false)
    if (!expanded) {
      await icon.click()
      await expect(folderNode).toHaveClass(/is-expanded/, { timeout: 10000 })
    }
  }
  return true
}

async function openNodeContextMenu(page: Page, node: Locator) {
  await node.scrollIntoViewIfNeeded()
  const row = node.locator('.tree-row').first()
  const box = await row.boundingBox()
  expect(box, 'tree row should have a visible bounding box').toBeTruthy()
  await row.click({
    button: 'right',
    position: {
      x: Math.max(1, Math.min((box?.width || 2) - 1, (box?.width || 2) / 2)),
      y: Math.max(1, Math.min((box?.height || 2) - 1, (box?.height || 2) / 2)),
    },
  })
  const menu = page.locator('.wb-context-menu:visible').first()
  await expect(menu).toBeVisible({ timeout: 10000 })
  await expect(menu.locator('.ctx-item')).not.toHaveCount(0)
  await assertNoHorizontalOverflow(page, '.wb-context-menu:visible')
  await assertWithinViewport(menu)
  return menu
}

async function dispatchMenuItemClick(menu: Locator, index: number) {
  const item = menu.locator('.ctx-item').nth(index)
  await expect(item).toBeVisible()
  await item.click()
}

async function assertNoHorizontalOverflow(page: Page, selector: string) {
  const overflow = await page.locator(selector).first().evaluate((el) => ({
    scrollWidth: el.scrollWidth,
    clientWidth: el.clientWidth,
  }))
  expect(overflow.scrollWidth, `${selector} should not overflow horizontally`).toBeLessThanOrEqual(overflow.clientWidth + 2)
}

async function assertWithinViewport(locator: Locator) {
  const box = await locator.boundingBox()
  expect(box?.x || 0, 'context menu x should stay inside viewport').toBeGreaterThanOrEqual(0)
  expect(box?.y || 0, 'context menu y should stay inside viewport').toBeGreaterThanOrEqual(0)
  const viewport = locator.page().viewportSize()
  expect((box?.x || 0) + (box?.width || 0), 'context menu right edge').toBeLessThanOrEqual((viewport?.width || 0) + 2)
  expect((box?.y || 0) + (box?.height || 0), 'context menu bottom edge').toBeLessThanOrEqual((viewport?.height || 0) + 2)
}

async function assertVisibleShell(page: Page) {
  for (const selector of ['.left-panel', '.workbench-main', '.wb-tab-bar']) {
    const box = await page.locator(selector).first().boundingBox()
    expect(box?.width || 0, `${selector} width`).toBeGreaterThan(80)
    expect(box?.height || 0, `${selector} height`).toBeGreaterThan(20)
  }
}

async function setEditorText(page: Page, text: string) {
  const monacoHost = page.locator('.sql-monaco-host, .monaco-editor, .editor-container').first()
  await monacoHost.waitFor({ state: 'visible', timeout: 15000 })
  const updated = await page.evaluate((value) => {
    const editor = (window as any).monaco?.editor?.getEditors?.()[0]
    if (!editor) return false
    editor.setValue(value)
    editor.focus()
    return true
  }, text)

  if (!updated) {
    await monacoHost.click()
    await page.keyboard.press('Control+A')
    await page.keyboard.press('Delete')
    await page.keyboard.type(text)
  }
}

async function runCurrentNoSqlScript(page: Page, endpoint: '/api/mongo/execute' | '/api/redis/execute') {
  const [response] = await Promise.all([
    page.waitForResponse((res) => res.url().includes(endpoint) && res.request().method() === 'POST', { timeout: 30000 }),
    page.locator('.sql-action-btn.sql-ico-run').first().click(),
  ])
  expect(response.status()).toBe(200)
  const json = await response.json()
  expect(json.success).toBe(true)
  expect(json.data?.success, json.data?.message).toBe(true)
  return json.data
}

async function assertNoSqlResultPresentation(page: Page, kind: 'redis' | 'mongo') {
  const expectedTab = kind === 'redis' ? '键值' : '文档'
  const expectedUnit = kind === 'redis' ? '项' : '条文档'
  const toolbar = page.locator('.result-data-toolbar').first()

  await expect(page.locator('.result-inner-tabs').first()).toContainText(expectedTab, { timeout: 15000 })
  await expect(toolbar).toBeVisible({ timeout: 15000 })
  await expect(page.locator('.result-pager-total').first()).toContainText(expectedUnit, { timeout: 15000 })
  await expect(toolbar).not.toContainText('导入')
  await expect(toolbar).not.toContainText('DDL')

  const viewSwitcher = toolbar.locator('.view-switcher-btn').first()
  await expect(viewSwitcher).toBeVisible({ timeout: 10000 })
  await viewSwitcher.click()
  const viewMenu = page.locator('.el-dropdown-menu:visible').last()
  await expect(viewMenu).toContainText('表格视图')
  await expect(viewMenu).toContainText('树形视图')
  await expect(viewMenu).toContainText('JSON 视图')
  await expect(viewMenu).toContainText('表单视图')
  await page.keyboard.press('Escape')

  await toolbar.locator('.el-dropdown .wb-mini-btn.c-green').first().click()
  const exportMenu = page.locator('.el-dropdown-menu:visible').last()
  await expect(exportMenu.locator('.el-dropdown-menu__item').first()).toBeVisible({ timeout: 10000 })
  await expect(exportMenu).toContainText(/csv|xlsx|pdf/i)
  await expect(exportMenu).not.toContainText(/insert sql/i)
  await page.keyboard.press('Escape')

  const firstCell = page.locator('.ag-center-cols-container .ag-cell:visible').first()
  await expect(firstCell).toBeVisible({ timeout: 10000 })
  await firstCell.click({ button: 'right' })
  const cellMenu = page.locator('.wb-context-menu:visible').first()
  await expect(cellMenu).toBeVisible({ timeout: 10000 })
  await expect(cellMenu).toContainText(/CSV|JSON|Excel/i)
  await expect(cellMenu).not.toContainText(/复制为 INSERT|INSERT SQL/i)
  await page.keyboard.press('Escape')

  const firstHeader = page.locator('.ag-header-cell:visible').first()
  await expect(firstHeader).toBeVisible({ timeout: 10000 })
  await firstHeader.click({ button: 'right' })
  const headerMenu = page.locator('.wb-context-menu:visible').first()
  await expect(headerMenu).toBeVisible({ timeout: 10000 })
  await expect(headerMenu).toContainText(/CSV|JSON|Excel/i)
  await expect(headerMenu).not.toContainText(/INSERT SQL/i)
  await page.keyboard.press('Escape')
}

async function expandRelationalTablePath(page: Page, ds: TestDataSource, databaseName: string, tableName: string) {
  const connNode = await expandNodeByLabel(page, ds.name)
  let scopeNode: Locator = connNode
  const dbNode = await expandIfExists(page, databaseName)
  if (dbNode) scopeNode = dbNode

  const usernameSchema = String(ds.username || '').toUpperCase()
  for (const candidate of ['dbo', usernameSchema, databaseName]) {
    const schemaNode = await expandIfExists(page, candidate)
    if (schemaNode) {
      scopeNode = schemaNode
      if (candidate === 'dbo' || candidate === usernameSchema) break
    }
  }

  const expandedScopedFolder = await expandTablesFolderUnder(scopeNode)
  if (!expandedScopedFolder) {
    const tablesFolder = await findTreeNode(page, /^表|Tables/i)
    await expandNodeByLabel(page, /^表|Tables/i)
    await expect(tablesFolder).toBeVisible()
  }
  const visibleWithoutPaging = await page
    .locator('.left-panel .tree-label:visible, .left-panel .el-tree-node__label:visible')
    .filter({ hasText: tableName })
    .first()
    .isVisible()
    .catch(() => false)
  if (!visibleWithoutPaging) {
    await loadMoreTreeNodesUntil(page, tableName, 20)
  }
  return findTreeNode(page, tableName)
}

async function expandMongoCollectionPath(page: Page, ds: TestDataSource, databaseName: string, collectionName: string) {
  const refreshButton = page.locator('.nav-head-actions button').first()
  await expect(refreshButton, 'MongoDB object tree refresh button should be visible').toBeVisible({ timeout: 10_000 })
  await expect(refreshButton).toBeEnabled()
  await refreshButton.click()
  await page.waitForTimeout(500)
  await expandNodeByLabel(page, ds.name)
  await expandNodeByLabel(page, databaseName)
  await expandNodeByLabel(page, /集合|Collections/)
  return findTreeNode(page, collectionName)
}

test.describe('User perspective UI - Oracle and SQL Server object tree', () => {
  for (const dbType of RELATIONAL_UI_TYPES) {
    test(`${dbType} table tree node context menu opens data and SQL query`, async ({ page, request }) => {
      const ds = await getRequiredDataSource(request, dbType)
      const databaseName = await pickDatabase(request, ds, dbType)
      const tableName = `${TEST_TAG}_${normalizeDbType(dbType)}_UI`.slice(0, dbType === 'Oracle' ? 30 : 90)
      const originalSafety = await apiGetSqlSafety(request)

      try {
        await apiUpdateSqlSafety(request, { guardEnabled: false, readOnlyDefault: false })
        await executeSqlIgnoreError(request, ds, databaseName, dropSql(dbType, tableName))
        await executeSqlOk(request, ds, databaseName, createTableSql(dbType, tableName))
        await executeSqlOk(request, ds, databaseName, insertSql(dbType, tableName))
        await evictMetadataCache(request, ds.id!)
        const metadataTables = await apiGetTables(request, ds.id!, databaseName)
        expect(metadataTables, `${dbType} metadata should contain newly created table ${tableName}`).toContain(tableName)

        await openWorkbenchWithDs(page, ds, databaseName)
        await assertVisibleShell(page)

        const tableNode = await expandRelationalTablePath(page, ds, databaseName, tableName)
        const menu = await openNodeContextMenu(page, tableNode)
        expect(await menu.locator('.ctx-item').count(), `${dbType} table menu item count`).toBeGreaterThanOrEqual(8)

        await dispatchMenuItemClick(menu, 0)
        await expect(page.locator('.el-tabs__item').filter({ hasText: tableName }).first()).toBeVisible({ timeout: 15000 })
        await expect(page.locator('.workbench-main')).toContainText(/ui-value|表数据|Data/i, { timeout: 15000 })

        const tableNodeAgain = await expandRelationalTablePath(page, ds, databaseName, tableName)
        const menuAgain = await openNodeContextMenu(page, tableNodeAgain)
        await dispatchMenuItemClick(menuAgain, 1)
        await expect(page.locator('.el-tabs__item').filter({ hasText: tableName }).first()).toBeVisible({ timeout: 15000 })
        const editorText = await page.locator('.sql-monaco-host .view-lines, .monaco-editor .view-lines').first().textContent({ timeout: 15000 })
        expect(String(editorText).toUpperCase()).toContain('SELECT')
        expect(String(editorText).toUpperCase()).toContain(tableName.toUpperCase())
      } finally {
        await runCleanupActions([
          {
            label: `${dbType} drop UI fixture table ${tableName}`,
            run: () => executeSqlIgnoreError(request, ds, databaseName, dropSql(dbType, tableName)),
          },
          { label: `${dbType} evict metadata cache`, run: () => evictMetadataCache(request, ds.id!) },
          { label: `${dbType} restore SQL safety`, run: () => apiUpdateSqlSafety(request, originalSafety) },
        ], `${dbType} user-perspective table test`)
      }
    })
  }
})

test.describe('User perspective UI - Redis object tree', () => {
  test('Redis connection and DB context menus open friendly monitor/info pages', async ({ page, request }) => {
    const ds = await getRequiredDataSource(request, 'Redis')
    const dbs = await apiRedisGetDatabases(request, ds.id!)
    expect(dbs.length, 'Redis should expose at least DB 0').toBeGreaterThan(0)
    const db = 0
    const dbLabel = dbs.find((item) => item.index === db)?.name || 'DB 0'

    await openWorkbenchWithDs(page, ds)
    await assertVisibleShell(page)

    const connNode = await findTreeNode(page, ds.name)
    let menu = await openNodeContextMenu(page, connNode)
    await menu.locator('.ctx-item').filter({ hasText: 'Redis 监控概览' }).click()
    const activeToolTab = () => page.locator('.redis-tool-tab:visible').first()
    let toolTab = activeToolTab()
    await expect(toolTab).toBeVisible({ timeout: 15000 })
    await expect(toolTab).toContainText('Redis 监控概览', { timeout: 15000 })
    await expect(toolTab).toContainText('Redis 版本')
    await expect(toolTab).toContainText('内存')
    await expect(toolTab).toContainText('OPS')
    await expect(toolTab).toContainText('DB / Keyspace')
    await expect(toolTab).not.toContainText(/command\s+status\s+result\s+message/i)

    menu = await openNodeContextMenu(page, connNode)
    await menu.locator('.ctx-item').filter({ hasText: 'Redis 详细信息' }).click()
    toolTab = activeToolTab()
    await expect(toolTab).toContainText('Redis 详细信息', { timeout: 15000 })
    await expect(toolTab).toContainText(/Server|Memory|Stats/)
    await expect(toolTab).not.toContainText(/command\s+status\s+result\s+message/i)

    await expandNodeByLabel(page, ds.name)
    const dbNode = await findTreeNode(page, dbLabel)
    menu = await openNodeContextMenu(page, dbNode)
    await menu.locator('.ctx-item').filter({ hasText: 'DB 详情' }).click()
    toolTab = activeToolTab()
    await expect(toolTab).toContainText(/Redis .*详情/, { timeout: 15000 })
    await expect(toolTab).toContainText(/DB \/ Keyspace|Keys/)
    await expect(toolTab).not.toContainText(/command\s+status\s+result\s+message/i)
  })

  test('Redis key node context menu can view value and delete key', async ({ page, request }) => {
    const ds = await getRequiredDataSource(request, 'Redis')
    const dbs = await apiRedisGetDatabases(request, ds.id!)
    expect(dbs.length, 'Redis should expose at least DB 0').toBeGreaterThan(0)
    const db = 0
    const dbLabel = dbs.find((item) => item.index === db)?.name || 'DB 0'
    const key = `${TEST_TAG}:redis:string`

    try {
      await runSuccessfulCleanup(`delete Redis fixture key ${key}`, () => apiRedisExecute(request, ds.id!, db, `DEL ${key}`))
      expect((await apiRedisExecute(request, ds.id!, db, `SET ${key} ui-redis-value`)).success).toBe(true)

      await openWorkbenchWithDs(page, ds)
      await assertVisibleShell(page)
      await expandNodeByLabel(page, ds.name)
      await expandNodeByLabel(page, dbLabel)
      await expandNodeByLabel(page, 'Strings')

      const keyNode = await findTreeNode(page, key)
      const valueMenu = await openNodeContextMenu(page, keyNode)
      await dispatchMenuItemClick(valueMenu, 0)
      const redisTab = page.locator('.redis-tab').first()
      await expect(redisTab).toContainText(key, { timeout: 15000 })
      await expect(redisTab.locator('textarea').first()).toHaveValue('ui-redis-value', { timeout: 15000 })

      const menu = await openNodeContextMenu(page, keyNode)
      expect(await menu.locator('.ctx-item').count(), 'Redis key menu item count').toBeGreaterThanOrEqual(3)
      const deleteIndex = (await menu.locator('.ctx-item').count()) - 1
      await dispatchMenuItemClick(menu, deleteIndex)
      const confirmButton = page.locator('.el-message-box__btns button').last()
      await expect(confirmButton).toBeVisible({ timeout: 10000 })
      await confirmButton.click()
      await expect(page.locator('.el-message--success, .el-message').first()).toBeVisible({ timeout: 10000 })

      const scanAfterDelete = await apiRedisScanKeys(request, ds.id!, db, key, 0, 100)
      expect(scanAfterDelete.keys.some((item) => item.key === key), 'Deleted Redis key should disappear from scan').toBe(false)
    } finally {
      await runSuccessfulCleanup(`delete Redis fixture key ${key}`, () => apiRedisExecute(request, ds.id!, db, `DEL ${key}`))
    }
  })
})

test.describe('User perspective UI - MongoDB object tree', () => {
  test('MongoDB connection editor enables write operations and runs insertOne from UI', async ({ page, request }) => {
    const mongoConfig = getDatabaseByType('MongoDB Native')
    test.skip(!mongoConfig, 'MongoDB 未在私有 E2E 环境中完整配置')
    if (!mongoConfig) return

    const ds: TestDataSource = {
      ...mongoConfig,
      name: `${TEST_TAG}_MongoDB_WRITE_SWITCH`,
      properties: JSON.stringify({ authDatabase: mongoConfig.databaseName }),
    }
    const id = await apiCreateDataSource(request, ds)
    createdDataSourceIds.add(id)
    ds.id = id

    const connected = await apiMongoTestConnection(request, {
      host: ds.host,
      port: ds.port,
      databaseName: ds.databaseName,
      username: ds.username,
      password: ds.password,
      properties: ds.properties,
    })
    test.skip(!connected, 'MongoDB 不可达，跳过')

    await page.goto('/workspace')
    await page.locator('.menu-btn:has(.menu-label:has-text("连接中心"))').first().click()
    const centerDialog = page.locator('.connections-dialog').first()
    await expect(centerDialog).toBeVisible({ timeout: 15000 })
    await centerDialog.locator('.filters .el-input input').first().fill(ds.name)
    const row = centerDialog.locator('.el-table__row').filter({ hasText: ds.name }).first()
    await expect(row).toBeVisible({ timeout: 15000 })
    await row.locator('[aria-label="编辑"]').first().click()

    const editorDialog = page.locator('.conn-dialog').first()
    await expect(editorDialog).toBeVisible({ timeout: 15000 })
    const allowWriteItem = editorDialog.locator('.el-form-item').filter({ hasText: '允许写入' }).first()
    await expect(allowWriteItem).toBeVisible({ timeout: 10000 })
    const allowWriteSwitch = allowWriteItem.locator('.el-switch').first()
    const enabled = await allowWriteSwitch.evaluate((el) => el.classList.contains('is-checked')).catch(() => false)
    if (!enabled) {
      await allowWriteSwitch.click()
    }

    const [saveResponse] = await Promise.all([
      page.waitForResponse((res) => res.url().includes(`/api/datasource/${id}`) && res.request().method() === 'PUT', { timeout: 30000 }),
      editorDialog.locator('.dlg-footer-right button').filter({ hasText: '保存' }).first().click(),
    ])
    expect(saveResponse.status()).toBe(200)
    await expect(page.locator('.el-message--success, .el-message').first()).toBeVisible({ timeout: 10000 })

    const updatedList = await apiGetDataSourceList(request)
    const updated = updatedList.find((item) => item.id === id) as TestDataSource | undefined
    expect(updated?.properties, 'MongoDB properties should include allowWrite after UI save').toMatch(/"allowWrite"\s*:\s*true/)

    const databaseName = mongoConfig.databaseName
    const collectionName = `${TEST_TAG}_mongo_write_${Date.now()}`
    try {
      await openWorkbenchWithDs(page, { ...ds, properties: updated?.properties || ds.properties }, databaseName)
      await assertVisibleShell(page)

      await setEditorText(page, `db.${collectionName}.insertOne({ name: "ui-mongo-write", score: 11 })`)
      await runCurrentNoSqlScript(page, '/api/mongo/execute')

      await setEditorText(page, `db.${collectionName}.find({ name: "ui-mongo-write" })`)
      await runCurrentNoSqlScript(page, '/api/mongo/execute')
      await expect(page.locator('.workbench-main, .output-panel')).toContainText('ui-mongo-write', { timeout: 15000 })
      await assertNoSqlResultPresentation(page, 'mongo')
    } finally {
      await runCleanupAllowingMissingObject(`drop MongoDB fixture collection ${collectionName}`, () =>
        apiMongoExecute(request, id, databaseName, mongoDropCollectionScript(collectionName)),
      )
    }
  })

  test('MongoDB collection context menu generates find and count queries', async ({ page, request }) => {
    const ds = await getRequiredDataSource(request, 'MONGODB_NATIVE')
    const connected = ds.password
      ? await apiMongoTestConnection(request, {
        host: ds.host,
        port: ds.port,
        databaseName: ds.databaseName,
        username: ds.username,
        password: ds.password,
        properties: ds.properties,
      })
      : await apiMongoTestConnection(request, { id: ds.id, name: ds.name, dbType: ds.dbType })
    expect(connected, 'MongoDB connection should be reachable').toBe(true)

    const mongoDatabaseName = 'test'
    const collectionName = `${TEST_TAG}_mongo_ui_${Date.now()}`

    try {
      const insertResult = await apiMongoExecute(
        request,
        ds.id!,
        mongoDatabaseName,
        `db.${collectionName}.insertOne({ name: "ui-mongo-value", score: 7 })`,
      )
      expect(insertResult.success, insertResult.message).toBe(true)

      const collections = await apiMongoGetCollections(request, ds.id!, mongoDatabaseName)
      expect(collections, 'MongoDB collections should include prepared collection').toContain(collectionName)

      await openWorkbenchWithDs(page, ds)
      await assertVisibleShell(page)

      const collectionNode = await expandMongoCollectionPath(page, ds, mongoDatabaseName, collectionName)
      const menu = await openNodeContextMenu(page, collectionNode)
      expect(await menu.locator('.ctx-item').count(), 'Mongo collection menu item count').toBeGreaterThanOrEqual(4)

      const countItem = menu.locator('.ctx-item').filter({ hasText: /countDocuments|count/i }).first()
      await expect(countItem).toBeVisible()
      await countItem.click()
      await expect(page.locator('.sql-monaco-host .view-lines, .monaco-editor .view-lines').first()).toContainText(
        `db.${collectionName}.countDocuments({})`,
        { timeout: 15000 },
      )

      const collectionNodeAgain = await expandMongoCollectionPath(page, ds, mongoDatabaseName, collectionName)
      const menuAgain = await openNodeContextMenu(page, collectionNodeAgain)
      const findItem = menuAgain.locator('.ctx-item').filter({ hasText: /find\(\)|find/i }).first()
      await expect(findItem).toBeVisible()
      await findItem.click()
      await expect(page.locator('.sql-monaco-host .view-lines, .monaco-editor .view-lines').first()).toContainText(
        `db.${collectionName}.find({}).limit(20)`,
        { timeout: 15000 },
      )
      await setEditorText(page, `db.${collectionName}.find({}).limit(20)`)
      await runCurrentNoSqlScript(page, '/api/mongo/execute')
      await expect(page.locator('.workbench-main, .output-panel')).toContainText('ui-mongo-value', { timeout: 15000 })
      await assertNoSqlResultPresentation(page, 'mongo')
    } finally {
      await runCleanupAllowingMissingObject(`drop MongoDB fixture collection ${collectionName}`, () =>
        apiMongoExecute(request, ds.id!, mongoDatabaseName, mongoDropCollectionScript(collectionName)),
      )
    }
  })
})

test.afterAll(async ({ request }) => {
  await runCleanupActions(
    [...createdDataSourceIds].map(id => ({
      label: `delete user-perspective datasource ${id}`,
      run: () => apiDeleteDataSource(request, id),
    })),
    'user-perspective datasource suite',
  )
})
