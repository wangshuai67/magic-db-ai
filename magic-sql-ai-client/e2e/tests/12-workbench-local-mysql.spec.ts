import { expect, test, type Page, type APIRequestContext } from '../fixtures/authenticated.fixture'
import {
  apiEvictMetadataCache,
  apiExecuteSql,
  apiGetDatabases,
  apiGetDataSourceList,
  apiGetGlobalSettings,
  apiGetSqlSafety,
  apiGetTables,
  apiSetGlobalSettings,
  apiUpdateSqlSafety,
  type SqlResult,
} from '../helpers/api-helpers'

const TARGET_DATABASE = 'testdata'
const RUN_ID = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`
const OBJECT_PREFIX = `mdb_e2e_${RUN_ID}`
const API_BASE_URL = process.env.TEST_BASE_URL || 'http://localhost:18080'

type JsonSetting = Record<string, unknown>

type TestKeyBinding = {
  ctrlKey?: boolean
  shiftKey?: boolean
  altKey?: boolean
  key: string
}

function parseJsonSetting(data: unknown, key: string): JsonSetting {
  if (typeof data !== 'string') throw new Error(`${key} settings payload must be a JSON string`)
  const parsed = JSON.parse(data || '{}')
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`${key} settings payload must decode to an object`)
  }
  return parsed as JsonSetting
}

async function apiGetJsonSetting(request: APIRequestContext, key: string): Promise<JsonSetting> {
  const response = await request.get(`${API_BASE_URL}/api/settings?key=${encodeURIComponent(key)}`)
  expect(response.ok(), `GET ${key} settings HTTP status`).toBe(true)
  const envelope = await response.json() as { code?: number; data?: unknown }
  expect(envelope.code, `GET ${key} settings business code`).toBe(200)
  return parseJsonSetting(envelope.data, key)
}

async function apiSetJsonSetting(request: APIRequestContext, key: string, value: JsonSetting): Promise<void> {
  const response = await request.put(`${API_BASE_URL}/api/settings?key=${encodeURIComponent(key)}`, {
    data: JSON.stringify(value),
    headers: { 'Content-Type': 'application/json' },
  })
  expect(response.ok(), `PUT ${key} settings HTTP status`).toBe(true)
  const envelope = await response.json() as { code?: number }
  expect(envelope.code, `PUT ${key} settings business code`).toBe(200)
}

function isSameKeyBinding(value: unknown, expected: TestKeyBinding): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const binding = value as Record<string, unknown>
  return Boolean(binding.ctrlKey) === Boolean(expected.ctrlKey)
    && Boolean(binding.shiftKey) === Boolean(expected.shiftKey)
    && Boolean(binding.altKey) === Boolean(expected.altKey)
    && String(binding.key || '').toLowerCase() === expected.key.toLowerCase()
}

function toPlaywrightShortcut(binding: TestKeyBinding): string {
  const keys: string[] = []
  if (binding.ctrlKey) keys.push('Control')
  if (binding.altKey) keys.push('Alt')
  if (binding.shiftKey) keys.push('Shift')
  keys.push(binding.key)
  return keys.join('+')
}

async function focusSqlMonaco(page: Page) {
  const input = page.locator('.sql-monaco-host textarea.inputarea').first()
  await expect(input).toBeAttached({ timeout: 15000 })
  await input.focus()
  await expect(input).toBeFocused()
}

let LOCAL_CONNECTION_ID = 0
let LOCAL_CONNECTION_NAME = ''
let LOCAL_DATABASE = ''
let configuredResultRowLimit = 0
let tempTableSequence = 0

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

async function runCurrentSql(page: Page, sql: string, expectedLimit = configuredResultRowLimit) {
  await setEditorSql(page, sql)
  const [response] = await Promise.all([
    page.waitForResponse((res) => res.url().includes('/api/sql/execute/select') && res.request().method() === 'POST', { timeout: 30000 }),
    page.locator('.sql-action-btn.sql-ico-run').first().click(),
  ])
  expect(response.status()).toBe(200)
  const payload = JSON.parse(response.request().postData() || '{}')
  expect(payload.dataSourceId).toBe(LOCAL_CONNECTION_ID)
  expect(payload.databaseName).toBe(LOCAL_DATABASE)
  expect(payload.offset).toBe(0)
  expect(payload.limit).toBe(expectedLimit)
  const json = await response.json()
  expect(json.code).toBe(200)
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
  const responsePromise = confirm
    ? page.waitForResponse((res) => res.url().includes('/api/sql/execute') && res.request().method() === 'POST', { timeout: 30000 })
    : undefined
  await page.locator('.sql-action-btn.sql-ico-run').first().click()
  const shown = await waitForConfirmAndHandle(page, confirm, 5000)
  if (!responsePromise) return { shown }

  const response = await responsePromise
  expect(response.status()).toBe(200)
  return response.json()
}

interface CleanupAction {
  label: string
  run: () => Promise<void>
}

async function executeSqlOrThrow(request: APIRequestContext, sql: string, operation: string): Promise<SqlResult> {
  const result = await apiExecuteSql(request, {
    dataSourceId: LOCAL_CONNECTION_ID,
    databaseName: LOCAL_DATABASE,
    sql,
  })
  if (!result.success) throw new Error(`${operation} returned success=false: ${result.message || 'no message'}`)
  return result
}

function assertOwnedTableName(tableName: string) {
  if (!tableName.startsWith(`${OBJECT_PREFIX}_`) || !/^mdb_e2e_[a-z0-9_]+$/.test(tableName)) {
    throw new Error(`Refusing to touch non-owned table: ${tableName}`)
  }
}

async function assertTableState(request: APIRequestContext, tableName: string, expected: 'present' | 'absent') {
  assertOwnedTableName(tableName)
  const catalog = await executeSqlOrThrow(
    request,
    `SELECT COUNT(*) AS table_count
       FROM information_schema.tables
      WHERE table_schema = '${TARGET_DATABASE}'
        AND table_name = '${tableName}'`,
    `inspect information_schema for ${tableName}`,
  )
  const catalogCount = Number(Object.values(catalog.data[0] || {})[0] || 0)
  expect(catalogCount, `${tableName} information_schema state`).toBe(expected === 'present' ? 1 : 0)

  await apiEvictMetadataCache(request, LOCAL_CONNECTION_ID)
  const tables = await apiGetTables(request, LOCAL_CONNECTION_ID, LOCAL_DATABASE)
  expect(tables.includes(tableName), `${tableName} metadata state`).toBe(expected === 'present')
}

async function assertNoOwnedResidue(request: APIRequestContext) {
  const catalog = await executeSqlOrThrow(
    request,
    `SELECT table_name
       FROM information_schema.tables
      WHERE table_schema = '${TARGET_DATABASE}'
        AND LEFT(table_name, ${OBJECT_PREFIX.length}) = '${OBJECT_PREFIX}'`,
    `inspect run-scoped residue for ${OBJECT_PREFIX}`,
  )
  expect(catalog.data, `information_schema residue for ${OBJECT_PREFIX}`).toEqual([])

  await apiEvictMetadataCache(request, LOCAL_CONNECTION_ID)
  const tables = await apiGetTables(request, LOCAL_CONNECTION_ID, LOCAL_DATABASE)
  expect(tables.filter((tableName) => tableName.startsWith(OBJECT_PREFIX)), `metadata residue for ${OBJECT_PREFIX}`).toEqual([])
}

async function dropOwnedTable(request: APIRequestContext, tableName: string) {
  assertOwnedTableName(tableName)
  await executeSqlOrThrow(request, `DROP TABLE IF EXISTS \`${tableName}\``, `drop ${tableName}`)
  await assertTableState(request, tableName, 'absent')
}

async function runCleanupStack(actions: CleanupAction[], scope: string) {
  const errors: unknown[] = []
  while (actions.length > 0) {
    const action = actions.pop()!
    try {
      await action.run()
    } catch (error) {
      errors.push(new Error(`${action.label}: ${error instanceof Error ? error.message : String(error)}`, { cause: error }))
    }
  }
  if (errors.length > 0) throw new AggregateError(errors, `${scope} cleanup failed`)
}

async function createTempTable(request: APIRequestContext) {
  const tableName = `${OBJECT_PREFIX}_temp_${++tempTableSequence}`
  const setupCleanup: CleanupAction[] = []
  let setupComplete = false
  let setupError: unknown

  try {
    await executeSqlOrThrow(request, `CREATE TABLE \`${tableName}\` (
      id INT PRIMARY KEY AUTO_INCREMENT,
      name VARCHAR(50),
      age INT
    )`, `create ${tableName}`)
    setupCleanup.push({ label: `drop ${tableName}`, run: () => dropOwnedTable(request, tableName) })

    await executeSqlOrThrow(
      request,
      `INSERT INTO \`${tableName}\` (name, age) VALUES ('init', 20)`,
      `seed ${tableName}`,
    )
    await assertTableState(request, tableName, 'present')
    setupComplete = true
    return { tableName, drop: () => dropOwnedTable(request, tableName) }
  } catch (error) {
    setupError = error
    throw error
  } finally {
    if (!setupComplete && setupCleanup.length > 0) {
      try {
        await runCleanupStack(setupCleanup, `setup ${tableName}`)
      } catch (cleanupError) {
        throw new AggregateError([setupError, cleanupError], `Setup and cleanup both failed for ${tableName}`)
      }
    }
  }
}

let sharedFixtureTableName = ''

async function createSharedFixtureTable(request: APIRequestContext) {
  const tableName = `${OBJECT_PREFIX}_fixture`
  const setupCleanup: CleanupAction[] = []
  let setupComplete = false
  let setupError: unknown

  try {
    await executeSqlOrThrow(request, `CREATE TABLE \`${tableName}\` (
      id INT PRIMARY KEY AUTO_INCREMENT,
      username VARCHAR(64) NOT NULL,
      email VARCHAR(128) NOT NULL,
      status VARCHAR(20) NOT NULL
    )`, `create ${tableName}`)
    setupCleanup.push({ label: `drop ${tableName}`, run: () => dropOwnedTable(request, tableName) })

    const values = Array.from({ length: 125 }, (_, index) => {
      const number = index + 1
      const username = index === 0 ? 'zhangsan' : `fixture_user_${String(number).padStart(3, '0')}`
      return `('${username}', '${username}@example.test', '${index % 2 === 0 ? 'active' : 'inactive'}')`
    }).join(', ')
    await executeSqlOrThrow(
      request,
      `INSERT INTO \`${tableName}\` (username, email, status) VALUES ${values}`,
      `seed ${tableName}`,
    )
    await assertTableState(request, tableName, 'present')
    setupComplete = true
    return tableName
  } catch (error) {
    setupError = error
    throw error
  } finally {
    if (!setupComplete && setupCleanup.length > 0) {
      try {
        await runCleanupStack(setupCleanup, `setup ${tableName}`)
      } catch (cleanupError) {
        throw new AggregateError([setupError, cleanupError], `Setup and cleanup both failed for ${tableName}`)
      }
    }
  }
}

async function dropSharedFixtureTable(request: APIRequestContext) {
  if (!sharedFixtureTableName) return
  const tableName = sharedFixtureTableName
  await dropOwnedTable(request, tableName)
  sharedFixtureTableName = ''
}

test.describe('工作台 - 真实 MySQL 主流程', () => {
  let originalSqlSafety: { guardEnabled: boolean; readOnlyDefault: boolean } | undefined
  let suiteRequest: APIRequestContext
  const suiteCleanupActions: CleanupAction[] = []

  test.beforeEach(async ({ errorMonitor }) => {
    errorMonitor.allowRequestFailure(/\/api\/ai\/inline-complete(?:\?|$)/, /ERR_ABORTED|aborted/i)
  })

  test.beforeAll(async ({ request }) => {
    suiteRequest = request
    let setupError: unknown
    try {
      const dataSources = await apiGetDataSourceList(request)
      const dataSource = dataSources.find((item) => item.id === 1)
      if (!dataSource) throw new Error('缺少固定 MySQL E2E 数据源 datasource 1')
      expect(dataSource).toMatchObject({
        id: 1,
        dbType: 'MYSQL',
        databaseName: TARGET_DATABASE,
      })
      LOCAL_CONNECTION_ID = dataSource.id!
      LOCAL_CONNECTION_NAME = dataSource.name
      LOCAL_DATABASE = dataSource.databaseName
      expect(LOCAL_CONNECTION_ID).toBe(1)

      const globalSettings = await apiGetGlobalSettings(request)
      configuredResultRowLimit = Number(globalSettings.resultRowLimit)
      expect(
        Number.isInteger(configuredResultRowLimit) && configuredResultRowLimit > 0,
        'global resultRowLimit must be a positive integer',
      ).toBe(true)

      originalSqlSafety = await apiGetSqlSafety(request)
      await apiUpdateSqlSafety(request, { guardEnabled: false, readOnlyDefault: false })
      suiteCleanupActions.push({
        label: 'restore SQL safety settings',
        run: async () => {
          if (originalSqlSafety) await apiUpdateSqlSafety(suiteRequest, originalSqlSafety)
          originalSqlSafety = undefined
        },
      })
      suiteCleanupActions.push({
        label: `verify zero run-scoped residue for ${OBJECT_PREFIX}`,
        run: () => assertNoOwnedResidue(suiteRequest),
      })

      const databases = await apiGetDatabases(request, LOCAL_CONNECTION_ID)
      expect(databases).toContain(LOCAL_DATABASE)

      sharedFixtureTableName = await createSharedFixtureTable(request)
      suiteCleanupActions.push({
        label: `drop ${sharedFixtureTableName}`,
        run: () => dropSharedFixtureTable(suiteRequest),
      })

      const probe = await executeSqlOrThrow(
        request,
        `SELECT COUNT(*) AS total_count FROM \`${sharedFixtureTableName}\``,
        `probe ${sharedFixtureTableName}`,
      )
      expect(Number(probe.data?.[0]?.total_count || 0)).toBe(125)
    } catch (error) {
      setupError = error
      try {
        await runCleanupStack(suiteCleanupActions, 'MySQL workbench suite setup')
      } catch (cleanupError) {
        throw new AggregateError([setupError, cleanupError], 'MySQL workbench setup and cleanup both failed')
      }
      throw error
    }
  })

  test.afterAll(async ({ request }) => {
    suiteRequest = request
    await runCleanupStack(suiteCleanupActions, 'MySQL workbench suite')
  })

  test('固定连接和数据库上下文可执行 SQL', async ({ page }) => {
    await openLocalWorkbench(page)

    const result = await runCurrentSql(page, `SELECT DATABASE() AS db_name, COUNT(*) AS total_count FROM \`${sharedFixtureTableName}\``)

    expect(result.columns).toContain('db_name')
    expect(result.columns).toContain('total_count')
    expect(result.data[0].db_name).toBe(LOCAL_DATABASE)
    expect(Number(result.data[0].total_count)).toBe(125)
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

  test('查询结果、视图切换、分页和导出菜单可用', async ({ page, request }) => {
    const originalGlobalSettings = { ...await apiGetGlobalSettings(request) }
    const cleanupActions: CleanupAction[] = [{
      label: 'restore global settings after pagination test',
      run: async () => {
        await apiSetGlobalSettings(request, originalGlobalSettings)
        expect(await apiGetGlobalSettings(request)).toEqual(originalGlobalSettings)
      },
    }]

    try {
      await apiSetGlobalSettings(request, {
        ...originalGlobalSettings,
        resultRowLimit: 100,
        autoCalculateTotalRows: true,
      })
      const appliedSettings = await apiGetGlobalSettings(request)
      expect(appliedSettings.resultRowLimit).toBe(100)
      expect(appliedSettings.autoCalculateTotalRows).toBe(true)

      await page.addInitScript(({ resultRowLimit, autoCalculateTotalRows }) => {
        localStorage.setItem('ui.resultRowLimit', String(resultRowLimit))
        localStorage.setItem('ui.autoCalculateTotalRows', String(autoCalculateTotalRows))
      }, { resultRowLimit: 100, autoCalculateTotalRows: true })
      const settingsLoadPromise = page.waitForResponse((res) => {
        const url = new URL(res.url())
        return res.request().method() === 'GET'
          && url.pathname === '/api/settings'
          && url.searchParams.get('key') === 'global'
      }, { timeout: 30000 })

      await openLocalWorkbench(page)

      const settingsResponse = await settingsLoadPromise
      expect(settingsResponse.status()).toBe(200)
      const settingsEnvelope = await settingsResponse.json() as { code?: number; data?: unknown }
      expect(settingsEnvelope.code).toBe(200)
      const loadedSettings = parseJsonSetting(settingsEnvelope.data, 'global page load')
      expect(loadedSettings.resultRowLimit).toBe(100)
      expect(loadedSettings.autoCalculateTotalRows).toBe(true)

      const paginationSql = `SELECT id, username, email, status FROM \`${sharedFixtureTableName}\` ORDER BY id`
      const countResponsePromise = page.waitForResponse((res) => {
        if (res.request().method() !== 'POST' || new URL(res.url()).pathname !== '/api/sql/count') return false
        try {
          const payload = JSON.parse(res.request().postData() || '{}')
          return payload.sql === paginationSql
        } catch {
          return false
        }
      }, { timeout: 30000 })
      const result = await runCurrentSql(page, paginationSql, 100)
      expect(result.rowCount).toBe(100)
      expect(result.totalRows).toBeNull()
      expect(result.totalState).toBe('unknown')
      expect(result.data).toHaveLength(100)

      const countResponse = await countResponsePromise
      expect(countResponse.status()).toBe(200)
      const countPayload = JSON.parse(countResponse.request().postData() || '{}')
      expect(countPayload).toMatchObject({
        dataSourceId: LOCAL_CONNECTION_ID,
        databaseName: LOCAL_DATABASE,
        sql: paginationSql,
      })
      expect(countPayload).not.toHaveProperty('offset')
      expect(countPayload).not.toHaveProperty('limit')
      expect(typeof countPayload.executionId).toBe('string')
      const countJson = await countResponse.json()
      expect(countJson.code).toBe(200)
      expect(countJson.data).toMatchObject({
        success: true,
        totalRows: 125,
        totalState: 'exact',
        status: 'success',
      })

      await expectResultGridReady(page)
      await expect(page.getByRole('columnheader', { name: 'username' })).toBeVisible({ timeout: 15000 })
      await expect(page.getByRole('gridcell', { name: 'zhangsan' }).first()).toBeVisible({ timeout: 15000 })
      await expect(page.locator('.result-data-toolbar')).toBeVisible()
      await expect(page.locator('.result-data-pager .el-pagination')).toBeVisible()
      await expect(page.locator('.result-pager-total')).toContainText('125')

      const secondPageButton = page.locator('.result-data-pager .el-pager li.number').filter({ hasText: /^2$/ })
      await expect(secondPageButton).toHaveCount(1)
      const [secondPageResponse] = await Promise.all([
        page.waitForResponse((res) => {
          if (res.request().method() !== 'POST' || new URL(res.url()).pathname !== '/api/sql/execute/select') return false
          try {
            const payload = JSON.parse(res.request().postData() || '{}')
            return payload.sql === paginationSql && payload.offset === 100
          } catch {
            return false
          }
        }, { timeout: 30000 }),
        secondPageButton.click(),
      ])
      expect(secondPageResponse.status()).toBe(200)
      const secondPagePayload = JSON.parse(secondPageResponse.request().postData() || '{}')
      expect(secondPagePayload).toMatchObject({
        dataSourceId: LOCAL_CONNECTION_ID,
        databaseName: LOCAL_DATABASE,
        offset: 100,
        limit: 100,
      })
      const secondPageJson = await secondPageResponse.json()
      expect(secondPageJson.code).toBe(200)
      expect(secondPageJson.data?.success).toBe(true)
      expect(secondPageJson.data?.totalRows).toBe(125)
      expect(secondPageJson.data?.data).toHaveLength(25)
      const gridViewport = page.locator('.workbench-table .ag-body-viewport').first()
      await expect(gridViewport).toBeVisible({ timeout: 15000 })
      await gridViewport.evaluate((element) => {
        element.scrollTop = element.scrollHeight
      })
      const lastPageUsernameCell = page.locator('.workbench-table .ag-row[row-index="24"] .ag-cell[col-id="username"]')
      await expect(lastPageUsernameCell).toBeVisible({ timeout: 15000 })
      await expect(lastPageUsernameCell).toHaveText('fixture_user_125')
      await expect(page.getByRole('gridcell', { name: 'fixture_user_125', exact: true }).first()).toBeVisible()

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

      const exportButton = page.locator('.result-data-toolbar').getByRole('button', { name: '导出', exact: true })
      await expect(exportButton).toBeVisible({ timeout: 10000 })
      await exportButton.click()
      await expect(page.locator('.el-dropdown-menu:visible .el-dropdown-menu__item').first()).toBeVisible({ timeout: 10000 })
      expect(await page.locator('.el-dropdown-menu:visible .el-dropdown-menu__item').count()).toBeGreaterThan(3)
      await page.keyboard.press('Escape')
    } finally {
      await runCleanupStack(cleanupActions, 'pagination test')
    }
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

  test('对象树、快捷键、批量结果和执行历史入口可用', async ({ page, request }) => {
    const originalShortcuts = await apiGetJsonSetting(request, 'shortcuts')
    const runCurrentBinding: TestKeyBinding = {
      ctrlKey: true,
      altKey: true,
      shiftKey: true,
      key: 'Enter',
    }
    const appliedShortcuts = { ...originalShortcuts }
    for (const [id, binding] of Object.entries(appliedShortcuts)) {
      if (id !== 'sql.runCurrent' && isSameKeyBinding(binding, runCurrentBinding)) {
        delete appliedShortcuts[id]
      }
    }
    appliedShortcuts['sql.runCurrent'] = runCurrentBinding
    const cleanupActions: CleanupAction[] = [{
      label: 'restore shortcut settings after shortcut test',
      run: async () => {
        await apiSetJsonSetting(request, 'shortcuts', originalShortcuts)
        expect(await apiGetJsonSetting(request, 'shortcuts')).toEqual(originalShortcuts)
      },
    }]

    try {
      await apiSetJsonSetting(request, 'shortcuts', appliedShortcuts)
      expect(await apiGetJsonSetting(request, 'shortcuts')).toEqual(appliedShortcuts)
      await page.addInitScript((shortcuts) => {
        localStorage.setItem('shortcuts.overrides', JSON.stringify(shortcuts))
      }, appliedShortcuts)
      const settingsLoadPromise = page.waitForResponse((res) => {
        const url = new URL(res.url())
        return res.request().method() === 'GET'
          && url.pathname === '/api/settings'
          && url.searchParams.get('key') === 'shortcuts'
      }, { timeout: 30000 })

      await openLocalWorkbench(page)

      const settingsResponse = await settingsLoadPromise
      expect(settingsResponse.status()).toBe(200)
      const settingsEnvelope = await settingsResponse.json() as { code?: number; data?: unknown }
      expect(settingsEnvelope.code).toBe(200)
      expect(parseJsonSetting(settingsEnvelope.data, 'shortcuts page load')).toEqual(appliedShortcuts)

      await expect(page.locator('.left-panel')).toBeVisible()
      const connectionNode = page.locator('.left-panel .el-tree-node').filter({ hasText: LOCAL_CONNECTION_NAME }).first()
      await expect(connectionNode).toBeVisible({ timeout: 15000 })
      await connectionNode.locator('> .el-tree-node__content').click({ button: 'right' })
      await expect(page.locator('.wb-context-menu:visible').first()).toBeVisible({ timeout: 10000 })
      await page.keyboard.press('Escape')

      const historyMarker = `${OBJECT_PREFIX}_history`
      const shortcutSql = `SELECT '${historyMarker}' AS history_marker, id, username FROM \`${sharedFixtureTableName}\` ORDER BY id LIMIT 3`
      await setEditorSql(page, shortcutSql)
      await focusSqlMonaco(page)
      const shortcutResponsePromise = page.waitForResponse((res) => {
        if (res.request().method() !== 'POST' || new URL(res.url()).pathname !== '/api/sql/execute/select') return false
        try {
          const payload = JSON.parse(res.request().postData() || '{}')
          return payload.sql === shortcutSql && payload.sql.includes(historyMarker)
        } catch {
          return false
        }
      }, { timeout: 30000 })
      await page.keyboard.press(toPlaywrightShortcut(runCurrentBinding))
      const shortcutResponse = await shortcutResponsePromise
      expect(shortcutResponse.status()).toBe(200)
      const shortcutPayload = JSON.parse(shortcutResponse.request().postData() || '{}')
      expect(shortcutPayload).toMatchObject({ dataSourceId: LOCAL_CONNECTION_ID, databaseName: LOCAL_DATABASE })
      expect(shortcutPayload.sql).toBe(shortcutSql)
      const shortcutResult = await shortcutResponse.json()
      expect(shortcutResult.code).toBe(200)
      expect(shortcutResult.data?.success).toBe(true)

      const batch = await runAllSql(page, 'SELECT 1 AS one_value; SELECT 2 AS two_value;')
      expect(batch.batchItems?.length).toBeGreaterThanOrEqual(2)
      await expect(page.locator('.result-set-tab').first()).toBeVisible({ timeout: 15000 })

      const [historyResponse] = await Promise.all([
        page.waitForResponse((res) => res.url().includes('/api/sql/history/search') && res.request().method() === 'GET', { timeout: 30000 }),
        page.locator('.menu-btn').filter({ hasText: '执行历史' }).click(),
      ])
      expect(historyResponse.status()).toBe(200)
      const historyResult = await historyResponse.json()
      expect(historyResult.code).toBe(200)

      const historyDialog = page.locator('.sql-history-dialog')
      await expect(historyDialog).toBeVisible({ timeout: 15000 })
      const ownedHistoryRow = historyDialog.locator('.el-table__row').filter({ hasText: historyMarker }).first()
      await expect(ownedHistoryRow).toBeVisible({ timeout: 15000 })
      await expect(ownedHistoryRow).toContainText(LOCAL_CONNECTION_NAME)
      await page.locator('.sql-history-actions .dialog-header-btn').last().click()
      await expect(historyDialog).toBeHidden({ timeout: 10000 })
    } finally {
      await runCleanupStack(cleanupActions, 'shortcut test')
    }
  })

  test('连接断开后可按需恢复并继续执行 SQL', async ({ page }) => {
    await openLocalWorkbench(page)

    const connectionNode = page.locator('.left-panel .el-tree-node').filter({ hasText: LOCAL_CONNECTION_NAME }).first()
    await expect(connectionNode).toBeVisible({ timeout: 15000 })
    const expandIcon = connectionNode.locator('> .el-tree-node__content .el-tree-node__expand-icon').first()
    const statusDot = connectionNode.locator('> .el-tree-node__content .conn-dot').first()
    if (!(await expandIcon.getAttribute('class'))?.includes('expanded')) {
      await expandIcon.click()
    }
    await expect(statusDot).toHaveClass(/is-online/, { timeout: 30000 })

    await connectionNode.locator('> .el-tree-node__content').click({ button: 'right' })
    const disconnectItem = page.locator('.wb-context-menu:visible .ctx-item').filter({ hasText: '断开连接' }).first()
    await expect(disconnectItem).toBeVisible({ timeout: 10000 })
    await disconnectItem.click()
    await expect(page.locator('.el-message').filter({ hasText: '已断开连接' })).toBeVisible({ timeout: 10000 })
    await expect.poll(async () => (await expandIcon.getAttribute('class')) || '').not.toContain('expanded')
    await expect.poll(async () => (await statusDot.getAttribute('class')) || '').not.toContain('is-online')

    await expandIcon.click()
    await expect(statusDot).toHaveClass(/is-online/, { timeout: 30000 })
    const recovered = await runCurrentSql(
      page,
      `SELECT '${OBJECT_PREFIX}_recovered' AS recovery_marker, COUNT(*) AS total_count FROM \`${sharedFixtureTableName}\``,
    )
    expect(recovered.data[0].recovery_marker).toBe(`${OBJECT_PREFIX}_recovered`)
    expect(Number(recovered.data[0].total_count)).toBe(125)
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
    const cleanupActions: CleanupAction[] = [{ label: `drop ${tableName}`, run: drop }]
    try {
      await openLocalWorkbench(page)

      const insertJson = await runSqlAndReturnJson(page, `INSERT INTO \`${tableName}\` (name, age) VALUES ('alice', 30)`)
      expect(insertJson.code).toBe(200)
      expect(insertJson.data?.success).toBe(true)

      const updateJson = await runSqlAndReturnJson(page, `UPDATE \`${tableName}\` SET age=31 WHERE name='alice'`)
      expect(updateJson.code).toBe(200)
      expect(updateJson.data?.success).toBe(true)

      const deleteJson = await runSqlAndReturnJson(page, `DELETE FROM \`${tableName}\` WHERE name='alice'`)
      expect(deleteJson.code).toBe(200)
      expect(deleteJson.data?.success).toBe(true)

      const selectResult = await runCurrentSql(page, `SELECT * FROM \`${tableName}\``)
      expect(selectResult.rowCount).toBe(1)
      expect(selectResult.data).toEqual([expect.objectContaining({ name: 'init', age: 20 })])
    } finally {
      await runCleanupStack(cleanupActions, `DML test ${tableName}`)
    }
  })

  test('危险 SQL 确认：取消不执行，确认后执行', async ({ page, request }) => {
    const { tableName, drop } = await createTempTable(request)
    const cleanupActions: CleanupAction[] = [{ label: `drop ${tableName}`, run: drop }]
    try {
      const originalGlobalSettings = { ...await apiGetGlobalSettings(request) }
      cleanupActions.push({
        label: 'restore global settings after danger-confirm test',
        run: async () => {
          await apiSetGlobalSettings(request, originalGlobalSettings)
          expect(await apiGetGlobalSettings(request)).toEqual(originalGlobalSettings)
        },
      })
      await apiSetGlobalSettings(request, {
        ...originalGlobalSettings,
        dangerousSqlConfirm: 'always',
      })
      expect((await apiGetGlobalSettings(request)).dangerousSqlConfirm).toBe('always')

      const originalSafety = await apiGetSqlSafety(request)
      cleanupActions.push({
        label: 'restore SQL safety after danger-confirm test',
        run: () => apiUpdateSqlSafety(request, originalSafety),
      })
      // 临时关闭后端 SQL 安全守卫，否则 DELETE 会被服务端拦截。
      await apiUpdateSqlSafety(request, { guardEnabled: false, readOnlyDefault: false })

      await openLocalWorkbench(page)

      const cancelJson = await runSqlWithOptionalDangerConfirm(page, `DELETE FROM \`${tableName}\``, false)
      expect(cancelJson.shown).toBe(true)

      const countAfterCancel = await executeSqlOrThrow(
        request,
        `SELECT COUNT(*) AS c FROM \`${tableName}\``,
        `verify cancelled DELETE on ${tableName}`,
      )
      expect(Number(countAfterCancel.data?.[0]?.c)).toBe(1)

      // 关闭可能自动打开的 AI 修复弹窗，避免遮挡运行按钮
      await page.keyboard.press('Escape')

      const confirmJson = await runSqlWithOptionalDangerConfirm(page, `DELETE FROM \`${tableName}\``, true)
      expect(confirmJson.code).toBe(200)
      expect(confirmJson.data?.success).toBe(true)

      const countAfterConfirm = await executeSqlOrThrow(
        request,
        `SELECT COUNT(*) AS c FROM \`${tableName}\``,
        `verify confirmed DELETE on ${tableName}`,
      )
      expect(Number(countAfterConfirm.data?.[0]?.c)).toBe(0)
    } finally {
      await runCleanupStack(cleanupActions, `danger-confirm test ${tableName}`)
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
