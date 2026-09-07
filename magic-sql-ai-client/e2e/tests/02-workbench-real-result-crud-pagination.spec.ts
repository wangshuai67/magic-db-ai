import { expect, test, type APIRequestContext, type Page } from '../fixtures/authenticated.fixture'
import {
  apiEvictMetadataCache,
  apiExecuteSql,
  apiGetDataSourceList,
  apiGetGlobalSettings,
  apiGetSqlSafety,
  apiGetTables,
  apiSetGlobalSettings,
  apiUpdateSqlSafety,
} from '../helpers/api-helpers'
import {
  runCleanupActions,
  runSuccessfulCleanup,
  type CleanupAction,
} from '../helpers/cleanup-helpers'

const TEST_CONNECTION_ID = 1
const TEST_DATABASE_NAME = 'testdata'
const OWNED_TABLE_NAME = /^mdb_e2e_[a-z0-9_]+$/

let connectionId = 0
let connectionName = ''
let databaseName = ''
let fixtureTable = ''
let suiteRequest: APIRequestContext | undefined
let cleanupActions: CleanupAction[] = []

function randomSuffix() {
  return `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
}

function quoteOwnedTable(tableName: string) {
  if (!OWNED_TABLE_NAME.test(tableName)) {
    throw new Error(`Refusing to operate on non-owned MySQL table: ${tableName}`)
  }
  return `\`${tableName}\``
}

async function setEditorSql(page: Page, sql: string) {
  const host = page.locator('.sql-monaco-host, .monaco-editor, .editor-container').first()
  await host.waitFor({ state: 'visible', timeout: 15000 })

  const updated = await page
    .waitForFunction(() => Boolean((window as any).monaco?.editor?.getEditors?.()[0]), undefined, {
      timeout: 5000,
    })
    .then(async () =>
      page.evaluate((value) => {
        const editor = (window as any).monaco.editor.getEditors()[0]
        editor.setValue(value)
        editor.focus()
        return editor.getValue() === value
      }, sql),
    )
    .catch(() => false)

  if (updated) return

  const tabs = page.locator('.wb-tab-bar .el-tabs__item')
  const newTabButton = page.locator('.wb-tab-bar .el-tabs__new-tab').first()
  const tabCount = await tabs.count()
  await expect(newTabButton).toBeVisible({ timeout: 10000 })
  await newTabButton.click()
  await expect(tabs).toHaveCount(tabCount + 1, { timeout: 10000 })

  const input = host.locator('textarea.inputarea').first()
  await input.waitFor({ state: 'attached', timeout: 10000 })
  await input.evaluate((element) => (element as HTMLElement).focus())
  await expect
    .poll(() => input.evaluate((element) => document.activeElement === element), { timeout: 5000 })
    .toBe(true)
  await page.keyboard.type(sql)
}

async function chooseSelectOption(page: Page, trigger: string, label: string) {
  await page.locator(trigger).first().click()
  const option = page.locator('.el-select-dropdown__item').filter({ hasText: label }).last()
  await expect(option).toBeVisible({ timeout: 15000 })
  await option.click()
}

async function openWorkbench(page: Page) {
  const pageSettings = {
    'ui.autoCalculateTotalRows': 'true',
    'ui.resultRowLimit': '100',
  }
  await page.addInitScript((settings) => {
    localStorage.setItem('workbench.aiPanelCollapsed', 'true')
    localStorage.setItem('workbench.outputPanelCollapsed', 'false')
    for (const [key, value] of Object.entries(settings)) localStorage.setItem(key, value)
  }, pageSettings)

  const settingsResponsePromise = page.waitForResponse((response) => (
    response.request().method() === 'GET'
    && response.url().includes('/api/settings?key=global')
  ), { timeout: 15000 })
  await page.goto(`/workspace?connectionId=${connectionId}`)
  const settingsResponse = await settingsResponsePromise
  expect(settingsResponse.status(), 'page settings HTTP status').toBe(200)
  const settingsEnvelope = await settingsResponse.json()
  expect(settingsEnvelope.code, 'page settings business code').toBe(200)
  const loadedSettings = JSON.parse(settingsEnvelope.data || '{}') as Record<string, unknown>
  expect(loadedSettings.autoCalculateTotalRows).toBe(true)
  expect(loadedSettings.resultRowLimit).toBe(100)

  await page.evaluate((settings) => {
    for (const [key, value] of Object.entries(settings)) localStorage.setItem(key, value)
  }, pageSettings)
  await expect.poll(() => page.evaluate(() => ({
    autoCalculateTotalRows: localStorage.getItem('ui.autoCalculateTotalRows'),
    resultRowLimit: localStorage.getItem('ui.resultRowLimit'),
  }))).toEqual({ autoCalculateTotalRows: 'true', resultRowLimit: '100' })

  await expect(page.locator('.workbench-main, .editor').first()).toBeVisible({ timeout: 15000 })
  await expect(page.locator('.sql-conn-select')).toContainText(connectionName, { timeout: 15000 })
  await chooseSelectOption(page, '.sql-db-select', databaseName)
  await expect(page.locator('.sql-db-select')).toContainText(databaseName, { timeout: 10000 })
}

function isSelectResponse(url: string) {
  return url.includes('/api/sql/execute/select')
}

function isCountResponse(url: string) {
  return url.includes('/api/sql/count')
}

function isDmlResponse(url: string) {
  return url.includes('/api/sql/execute') && !url.includes('/api/sql/execute/select')
}

async function assertApiSuccess(response: Awaited<ReturnType<Page['waitForResponse']>>, operation: string) {
  expect(response.status(), `${operation} HTTP status`).toBe(200)
  const json = await response.json()
  expect(json.code, `${operation} business code: ${JSON.stringify(json).slice(0, 800)}`).toBe(200)
  expect(json.data?.success, `${operation} SQL success: ${JSON.stringify(json).slice(0, 800)}`).toBe(true)
  return json.data
}

type ExactTotalExpectation = {
  value: number
  source: 'count' | 'page'
}

async function runSelect(
  page: Page,
  sql: string,
  expectedOffset: number,
  expectedLimit: number,
  expectedTotal?: ExactTotalExpectation,
) {
  await setEditorSql(page, sql)
  const countResponsePromise = expectedTotal?.source === 'count'
    ? page.waitForResponse((res) => isCountResponse(res.url()) && res.request().method() === 'POST', { timeout: 30000 })
    : undefined
  const [response] = await Promise.all([
    page.waitForResponse((res) => isSelectResponse(res.url()) && res.request().method() === 'POST', { timeout: 30000 }),
    page.locator('.sql-action-btn.sql-ico-run').first().click(),
  ])
  const payload = JSON.parse(response.request().postData() || '{}')
  expect(payload.dataSourceId).toBe(connectionId)
  expect(payload.databaseName).toBe(databaseName)
  expect(payload.offset).toBe(expectedOffset)
  expect(payload.limit).toBe(expectedLimit)
  expect(payload.countOnly ?? false).toBe(false)
  expect(payload.includeTotal ?? false).toBe(false)
  const data = await assertApiSuccess(response, 'run SELECT')
  expect(data.offset).toBe(expectedOffset)
  expect(data.limit).toBe(expectedLimit)

  if (!expectedTotal) return data
  if (expectedTotal.source === 'page') {
    expect(data.totalRows).toBe(expectedTotal.value)
    expect(data.totalState).toBe('exact')
  } else {
    const countResponse = await countResponsePromise!
    const countPayload = JSON.parse(countResponse.request().postData() || '{}')
    expect(countResponse.url()).toContain('/api/sql/count')
    expect(countPayload.dataSourceId).toBe(connectionId)
    expect(countPayload.databaseName).toBe(databaseName)
    expect(countPayload.sql).toBe(sql)
    expect(countPayload.offset).toBeUndefined()
    expect(countPayload.limit).toBeUndefined()
    const countData = await assertApiSuccess(countResponse, 'count SELECT total')
    expect(countData.totalRows).toBe(expectedTotal.value)
    expect(countData.totalState).toBe('exact')
    data.totalRows = countData.totalRows
    data.totalState = countData.totalState
  }
  await expect(page.locator('.result-pager-total')).toContainText(String(expectedTotal.value), { timeout: 30000 })
  return data
}

async function setDataView(page: Page, label: string, visibleSelector: string) {
  if (await page.locator(visibleSelector).first().isVisible().catch(() => false)) return
  const switcher = page.locator('.result-data-toolbar .view-switcher-btn').first()
  await expect(switcher).toBeVisible({ timeout: 10000 })
  await switcher.click()
  const option = page.locator('.el-dropdown-menu:visible .el-dropdown-menu__item').filter({ hasText: label }).first()
  await expect(option).toBeVisible({ timeout: 10000 })
  await option.click()
  await expect(page.locator(visibleSelector).first()).toBeVisible({ timeout: 10000 })
}

async function readJsonRows(page: Page) {
  await setDataView(page, 'JSON', '.result-json-view')
  const text = await page.locator('.result-json-view .json-code').textContent()
  const rows = JSON.parse(text || '[]') as Record<string, unknown>[]
  expect(Array.isArray(rows)).toBe(true)
  return rows
}

async function clickPageNumber(page: Page, pageNumber: number, expectedOffset: number, expectedLimit: number) {
  const item = page.locator('.result-data-pager .el-pager li.number').filter({ hasText: new RegExp(`^${pageNumber}$`) })
  await expect(item).toHaveCount(1)
  const [response] = await Promise.all([
    page.waitForResponse((res) => isSelectResponse(res.url()) && res.request().method() === 'POST', { timeout: 30000 }),
    item.click(),
  ])
  const payload = JSON.parse(response.request().postData() || '{}')
  expect(payload.offset).toBe(expectedOffset)
  expect(payload.limit).toBe(expectedLimit)
  const data = await assertApiSuccess(response, `load page ${pageNumber}`)
  expect(data.offset).toBe(expectedOffset)
  expect(data.limit).toBe(expectedLimit)
  return data
}

async function changePageSize(page: Page, size: number) {
  await page.locator('.result-page-size .el-select__wrapper').click()
  const option = page.locator('.el-select-dropdown__item').filter({ hasText: new RegExp(`^${size}/`) }).last()
  await expect(option).toBeVisible({ timeout: 10000 })
  const [response] = await Promise.all([
    page.waitForResponse((res) => isSelectResponse(res.url()) && res.request().method() === 'POST', { timeout: 30000 }),
    option.click(),
  ])
  const payload = JSON.parse(response.request().postData() || '{}')
  expect(payload.offset).toBe(0)
  expect(payload.limit).toBe(size)
  await assertApiSuccess(response, `change page size to ${size}`)
}

function resultActionGroups(page: Page) {
  return page.locator('.result-data-toolbar .result-actionbar .result-action-group')
}

async function enterEditMode(page: Page) {
  await setDataView(page, 'Grid', '.workbench-table')
  const editButton = resultActionGroups(page).nth(3).locator('button').nth(0)
  await expect(editButton).toBeEnabled()
  if (!(await editButton.getAttribute('class'))?.includes('is-active')) await editButton.click()
  await expect(editButton).toHaveClass(/is-active/)
}

async function editGridCell(page: Page, rowSelector: string, colId: string, value: string) {
  const cell = page.locator(`${rowSelector} [col-id="${colId}"]`)
  await expect(cell).toHaveCount(1)
  await cell.dblclick()
  const editor = page.locator('.ag-cell-inline-editing input, .ag-cell-inline-editing textarea').first()
  await expect(editor).toBeVisible({ timeout: 10000 })
  await editor.fill(value)
  await editor.press('Enter')
  await expect(cell).toContainText(value)
}

async function commitPendingChanges(page: Page, expectedSqlPattern: RegExp) {
  const commitButton = resultActionGroups(page).nth(4).locator('button').nth(2)
  await expect(commitButton).toBeEnabled()
  await commitButton.click()
  const box = page.locator('.commit-confirm-box')
  await expect(box).toBeVisible({ timeout: 10000 })
  const sql = await box.locator('.commit-sql-code').textContent()
  expect(sql || '').toMatch(expectedSqlPattern)
  const confirm = box.locator('.el-message-box__btns button.el-button--primary')
  await expect(confirm).toHaveCount(1)
  const [response] = await Promise.all([
    page.waitForResponse((res) => isDmlResponse(res.url()) && res.request().method() === 'POST', { timeout: 30000 }),
    confirm.click(),
  ])
  const requestPayload = JSON.parse(response.request().postData() || '{}')
  expect(requestPayload.dataSourceId).toBe(connectionId)
  expect(requestPayload.databaseName).toBe(databaseName)
  expect(requestPayload.sql || '').toMatch(expectedSqlPattern)
  const result = await assertApiSuccess(response, 'commit grid changes')
  expect(result.updateCount, `affected rows for ${requestPayload.sql}`).toBe(1)
  return requestPayload.sql as string
}

async function queryRows(request: APIRequestContext, sql: string) {
  const result = await apiExecuteSql(request, {
    dataSourceId: connectionId,
    databaseName,
    sql,
  })
  expect(result.success, result.message).toBe(true)
  return result.data || []
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

async function assertFixtureTablePresence(request: APIRequestContext, present: boolean) {
  const catalogRows = await queryRows(request,
    `SELECT COUNT(*) AS residual_count FROM information_schema.tables WHERE table_schema = '${TEST_DATABASE_NAME}' AND table_name = '${fixtureTable}'`)
  const catalogCount = Number(catalogRows[0]?.residual_count ?? catalogRows[0]?.RESIDUAL_COUNT ?? -1)
  expect(catalogCount, `${fixtureTable} information_schema presence`).toBe(present ? 1 : 0)

  await apiEvictMetadataCache(request, connectionId)
  const metadataTables = await apiGetTables(request, connectionId, databaseName)
  expect(metadataTables.filter(table => table === fixtureTable), `${fixtureTable} metadata presence`)
    .toEqual(present ? [fixtureTable] : [])
}

async function runCleanupLifo() {
  const actions = cleanupActions.splice(0).reverse()
  await runCleanupActions(actions, 'workbench CRUD/pagination suite')
}

async function dropFixtureTableAndVerify(request: APIRequestContext, quotedTable: string) {
  let cleanupError: unknown
  try {
    await runSuccessfulCleanup(`drop owned MySQL fixture table ${fixtureTable}`, () => apiExecuteSql(request, {
      dataSourceId: connectionId,
      databaseName,
      sql: `DROP TABLE IF EXISTS ${quotedTable}`,
    }))
  } catch (error) {
    cleanupError = error
  } finally {
    try {
      await assertFixtureTablePresence(request, false)
    } catch (verificationError) {
      cleanupError = cleanupError === undefined
        ? verificationError
        : new Error(`${errorMessage(cleanupError)}; zero-residual verification failed: ${errorMessage(verificationError)}`)
    }
  }
  if (cleanupError !== undefined) throw cleanupError
}

async function createFixtures(request: APIRequestContext) {
  const quotedTable = quoteOwnedTable(fixtureTable)
  await assertFixtureTablePresence(request, false)

  const createResult = await apiExecuteSql(request, {
    dataSourceId: connectionId,
    databaseName,
    sql: `CREATE TABLE ${quotedTable} (
      id INT PRIMARY KEY AUTO_INCREMENT,
      username VARCHAR(32) NOT NULL UNIQUE,
      score INT NOT NULL,
      note VARCHAR(16) NULL,
      payload JSON NULL
    )`,
  })
  expect(createResult.success, createResult.message).toBe(true)
  cleanupActions.push({
    label: `drop owned MySQL fixture table ${fixtureTable}`,
    run: () => dropFixtureTableAndVerify(request, quotedTable),
  })
  await assertFixtureTablePresence(request, true)

  const values = [
    `('crud_alpha', 10, 'alpha', '{"ok":true}')`,
    `('crud_beta', 20, 'beta', '{"ok":true}')`,
    `('crud_gamma', 30, 'gamma', '{"ok":true}')`,
    ...Array.from({ length: 200 }, (_, index) => {
      const n = index + 4
      return `('page_user_${String(n).padStart(3, '0')}', ${n}, NULL, NULL)`
    }),
  ].join(',')
  const seedResult = await apiExecuteSql(request, {
    dataSourceId: connectionId,
    databaseName,
    sql: `INSERT INTO ${quotedTable} (username, score, note, payload) VALUES ${values}`,
  })
  expect(seedResult.success, seedResult.message).toBe(true)
  expect(seedResult.updateCount).toBe(203)
  const seededRows = await queryRows(request, `SELECT COUNT(*) AS row_count FROM ${quotedTable}`)
  expect(Number(seededRows[0]?.row_count ?? seededRows[0]?.ROW_COUNT ?? -1)).toBe(203)
}

test.describe.serial('Workbench real result pagination, CRUD and editability', () => {
  test.slow()

  test.beforeEach(({ errorMonitor }) => {
    // 工作台销毁编辑器时会取消尚未完成的内联补全；仅认领精确端点的取消类错误，
    // 其它 endpoint 或失败原因仍由全局 requestfailed 门禁报告。
    errorMonitor.allowRequestFailure(
      /\/api\/ai\/inline-complete(?:\?|$)/,
      /(?:ERR_ABORTED|aborted|cancelled)/i,
    )
  })

  test.beforeAll(async ({ playwright }) => {
    cleanupActions = []
    suiteRequest = await playwright.request.newContext()
    const request = suiteRequest

    let setupError: unknown
    try {
      const dataSources = await apiGetDataSourceList(request)
      const dataSource = dataSources.find((item) => item.id === TEST_CONNECTION_ID)
      if (!dataSource) throw new Error('Missing fixed MySQL E2E datasource 1')
      expect(dataSource).toMatchObject({
        id: TEST_CONNECTION_ID,
        dbType: 'MYSQL',
        databaseName: TEST_DATABASE_NAME,
      })
      connectionId = dataSource.id!
      connectionName = dataSource.name
      databaseName = dataSource.databaseName
      expect(connectionId).toBe(TEST_CONNECTION_ID)

      const prefix = `mdb_e2e_${randomSuffix()}`
      fixtureTable = `${prefix}_workbench`
      quoteOwnedTable(fixtureTable)

      const originalSqlSafety = await apiGetSqlSafety(request)
      cleanupActions.push({
        label: 'restore SQL safety settings',
        run: async () => {
          await apiUpdateSqlSafety(request, originalSqlSafety)
          expect(await apiGetSqlSafety(request)).toEqual(originalSqlSafety)
        },
      })
      await apiUpdateSqlSafety(request, { guardEnabled: false, readOnlyDefault: false })

      const originalSettingsSnapshot = { ...await apiGetGlobalSettings(request) }
      cleanupActions.push({
        label: 'restore global settings snapshot',
        run: async () => {
          await apiSetGlobalSettings(request, originalSettingsSnapshot)
          expect(await apiGetGlobalSettings(request)).toEqual(originalSettingsSnapshot)
        },
      })
      await apiSetGlobalSettings(request, {
        ...originalSettingsSnapshot,
        autoCalculateTotalRows: true,
        resultRowLimit: 100,
      })
      const appliedSettings = await apiGetGlobalSettings(request)
      expect(appliedSettings.autoCalculateTotalRows).toBe(true)
      expect(appliedSettings.resultRowLimit).toBe(100)

      await createFixtures(request)
    } catch (error) {
      setupError = error
    } finally {
      if (setupError !== undefined) {
        try {
          await runCleanupLifo()
        } catch (cleanupError) {
          throw new Error(`MySQL fixture setup failed: ${errorMessage(setupError)}; cleanup failed: ${errorMessage(cleanupError)}`)
        }
      }
    }
    if (setupError !== undefined) throw setupError
  })

  test.afterAll(async () => {
    let teardownError: unknown
    try {
      await runCleanupLifo()
    } catch (error) {
      teardownError = error
    } finally {
      try {
        await suiteRequest?.dispose()
      } catch (disposeError) {
        teardownError = teardownError === undefined
          ? disposeError
          : new Error(`${errorMessage(teardownError)}; API context dispose failed: ${errorMessage(disposeError)}`)
      } finally {
        suiteRequest = undefined
        connectionId = 0
        connectionName = ''
        databaseName = ''
        fixtureTable = ''
      }
    }
    if (teardownError !== undefined) throw teardownError
  })

  test('server pagination validates offset, limit, total and actual rows on every page', async ({ page }) => {
    await openWorkbench(page)
    const quotedTable = quoteOwnedTable(fixtureTable)
    const sql = `SELECT id, username, score FROM ${quotedTable} ORDER BY id`
    const first = await runSelect(page, sql, 0, 100, { value: 203, source: 'count' })
    expect(first.totalRows).toBe(203)
    await expect(page.locator('.result-pager-total')).toContainText('203')

    let rows = await readJsonRows(page)
    expect(rows).toHaveLength(100)
    expect(Number(rows[0].id)).toBe(1)
    expect(Number(rows[99].id)).toBe(100)

    await clickPageNumber(page, 2, 100, 100)
    await expect(page.locator('.result-pager-total')).toContainText('203')
    rows = await readJsonRows(page)
    expect(rows).toHaveLength(100)
    expect(Number(rows[0].id)).toBe(101)
    expect(Number(rows[99].id)).toBe(200)

    await clickPageNumber(page, 3, 200, 100)
    await expect(page.locator('.result-pager-total')).toContainText('203')
    rows = await readJsonRows(page)
    expect(rows).toHaveLength(3)
    expect(rows.map((row) => Number(row.id))).toEqual([201, 202, 203])

    await changePageSize(page, 500)
    await expect(page.locator('.result-pager-total')).toContainText('203')
    rows = await readJsonRows(page)
    expect(rows).toHaveLength(203)
    expect(Number(rows[0].id)).toBe(1)
    expect(Number(rows[202].id)).toBe(203)
  })

  test('empty results and exact page-size multiples do not expose phantom pages', async ({ page }) => {
    await openWorkbench(page)
    const quotedTable = quoteOwnedTable(fixtureTable)
    const exactSql = `SELECT id, username FROM ${quotedTable} WHERE id <= 200 ORDER BY id`
    const exact = await runSelect(page, exactSql, 0, 100, { value: 200, source: 'count' })
    expect(exact.totalRows).toBe(200)
    await expect(page.locator('.result-pager-total')).toContainText('200')
    const pageNumbers = page.locator('.result-data-pager .el-pager li.number')
    await expect(pageNumbers).toHaveCount(2)
    expect((await pageNumbers.allTextContents()).map((text) => text.trim())).toEqual(['1', '2'])

    const emptySql = `SELECT id, username FROM ${quotedTable} WHERE id < 0 ORDER BY id`
    const empty = await runSelect(page, emptySql, 0, 100, { value: 0, source: 'page' })
    expect(empty.totalRows).toBe(0)
    expect(await readJsonRows(page)).toEqual([])
    await expect(page.locator('.result-pager-total')).toContainText('0')
  })

  test('grid UPDATE, INSERT and DELETE are committed and independently verified in MySQL', async ({ page, request }) => {
    await openWorkbench(page)
    const quotedTable = quoteOwnedTable(fixtureTable)
    const updatePattern = new RegExp('UPDATE\\s+`?' + fixtureTable + '`?', 'i')
    const insertPattern = new RegExp('INSERT\\s+INTO\\s+`?' + fixtureTable + '`?', 'i')
    const deletePattern = new RegExp('DELETE\\s+FROM\\s+`?' + fixtureTable + '`?', 'i')
    await runSelect(page, `SELECT id, username, score, note, payload FROM ${quotedTable} ORDER BY id`, 0, 100)
    await enterEditMode(page)

    let rows = await queryRows(request, `SELECT id, username, score, note FROM ${quotedTable} WHERE id = 1`)
    expect(rows).toHaveLength(1)
    expect(Number(rows[0].id)).toBe(1)
    expect(rows[0]).toMatchObject({ username: 'crud_alpha', score: 10, note: 'alpha' })
    await editGridCell(page, '.ag-center-cols-container .ag-row[row-index="0"]', 'username', 'crud_alpha_updated')
    const updateSql = await commitPendingChanges(page, updatePattern)
    expect(updateSql).toMatch(/WHERE\s+`?id`?\s*=\s*1/i)
    rows = await queryRows(request, `SELECT id, username, score, note FROM ${quotedTable} WHERE id = 1`)
    expect(rows).toHaveLength(1)
    expect(Number(rows[0].id)).toBe(1)
    expect(rows[0]).toMatchObject({ username: 'crud_alpha_updated', score: 10, note: 'alpha' })
    expect(await queryRows(request, `SELECT id FROM ${quotedTable} WHERE username = 'crud_alpha'`)).toEqual([])

    const addButton = resultActionGroups(page).nth(3).locator('button').nth(1)
    await expect(addButton).toBeEnabled()
    await addButton.click()
    const insertedRow = '.ag-center-cols-container .ag-row.dg-row-inserted'
    await editGridCell(page, insertedRow, 'username', 'crud_inserted')
    await editGridCell(page, insertedRow, 'score', '77')
    const insertSql = await commitPendingChanges(page, insertPattern)
    expect(insertSql).toMatch(/\bVALUES\b/i)
    rows = await queryRows(request, `SELECT id, username, score, note, payload FROM ${quotedTable} WHERE username = 'crud_inserted'`)
    expect(rows).toHaveLength(1)
    const insertedId = Number(rows[0].id)
    expect(insertedId).toBeGreaterThan(203)
    expect(rows[0]).toMatchObject({ username: 'crud_inserted', score: 77, note: null, payload: null })

    rows = await queryRows(request, `SELECT id, username, score, note FROM ${quotedTable} WHERE id = 2`)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ username: 'crud_beta', score: 20, note: 'beta' })
    const betaRow = page.locator('.ag-center-cols-container .ag-row').filter({ hasText: 'crud_beta' })
    await expect(betaRow).toHaveCount(1)
    const rowIndex = await betaRow.getAttribute('row-index')
    expect(rowIndex).not.toBeNull()
    const checkbox = page.locator(`.ag-row[row-index="${rowIndex}"] .ag-selection-checkbox`)
    await expect(checkbox).toHaveCount(1)
    await checkbox.click()
    const deleteButton = resultActionGroups(page).nth(3).locator('button').nth(2)
    await expect(deleteButton).toBeEnabled()
    await deleteButton.click()
    const deleteSql = await commitPendingChanges(page, deletePattern)
    expect(deleteSql).toMatch(/WHERE\s+`?id`?\s*=\s*2/i)
    expect(await queryRows(request, `SELECT id FROM ${quotedTable} WHERE id = 2 OR username = 'crud_beta'`)).toEqual([])
    rows = await queryRows(request, `SELECT COUNT(*) AS row_count FROM ${quotedTable}`)
    expect(Number(rows[0]?.row_count ?? rows[0]?.ROW_COUNT ?? -1)).toBe(203)
    expect(await queryRows(request, `SELECT id FROM ${quotedTable} WHERE id = ${insertedId} AND username = 'crud_inserted'`))
      .toHaveLength(1)
  })

  test('client validation blocks invalid NOT NULL inserts without database side effects', async ({ page, request }) => {
    await openWorkbench(page)
    const quotedTable = quoteOwnedTable(fixtureTable)
    const beforeRows = await queryRows(request, `SELECT COUNT(*) AS row_count, MAX(id) AS max_id FROM ${quotedTable}`)
    expect(Number(beforeRows[0]?.row_count ?? beforeRows[0]?.ROW_COUNT ?? -1)).toBe(203)
    const maxIdBefore = Number(beforeRows[0]?.max_id ?? beforeRows[0]?.MAX_ID ?? -1)
    expect(maxIdBefore).toBeGreaterThan(203)

    await runSelect(page, `SELECT id, username, score, note, payload FROM ${quotedTable} ORDER BY id`, 0, 100)
    await enterEditMode(page)
    const addButton = resultActionGroups(page).nth(3).locator('button').nth(1)
    await addButton.click()
    const insertedRow = '.ag-center-cols-container .ag-row.dg-row-inserted'
    await editGridCell(page, insertedRow, 'score', '88')

    const commitButton = resultActionGroups(page).nth(4).locator('button').nth(2)
    await commitButton.click()
    const validationBox = page.locator('.el-message-box')
    await expect(validationBox).toBeVisible({ timeout: 10000 })
    await expect(validationBox).toContainText('username')
    const afterRows = await queryRows(request, `SELECT COUNT(*) AS row_count, MAX(id) AS max_id FROM ${quotedTable}`)
    expect(Number(afterRows[0]?.row_count ?? afterRows[0]?.ROW_COUNT ?? -1)).toBe(203)
    expect(Number(afterRows[0]?.max_id ?? afterRows[0]?.MAX_ID ?? -1)).toBe(maxIdBefore)
    await validationBox.locator('.el-message-box__btns button.el-button--primary').click()
  })

  test('complex and projected SELECT shapes remain read-only', async ({ page }) => {
    await openWorkbench(page)
    const quotedTable = quoteOwnedTable(fixtureTable)
    const cases = [
      `SELECT a.id, b.username FROM ${quotedTable} a JOIN ${quotedTable} b ON a.id = b.id ORDER BY a.id`,
      `SELECT score, COUNT(*) AS total FROM ${quotedTable} GROUP BY score`,
      `SELECT DISTINCT score FROM ${quotedTable}`,
      `SELECT id FROM ${quotedTable} UNION SELECT id FROM ${quotedTable}`,
      `WITH q AS (SELECT id FROM ${quotedTable}) SELECT id FROM q`,
      `SELECT id, ROW_NUMBER() OVER (ORDER BY id) AS rn FROM ${quotedTable}`,
      `SELECT id FROM (SELECT id FROM ${quotedTable}) q`,
      `SELECT id, score + 1 AS computed_score FROM ${quotedTable}`,
      `SELECT id AS renamed_id, username FROM ${quotedTable}`,
    ]

    for (const sql of cases) {
      await runSelect(page, sql, 0, 100)
      await setDataView(page, 'Grid', '.workbench-table')
      const editButton = resultActionGroups(page).nth(3).locator('button').nth(0)
      await expect(editButton, `must be read-only: ${sql}`).toBeDisabled()
    }
  })
})
