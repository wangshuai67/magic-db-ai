import { expect, test, type APIRequestContext, type Page } from '../fixtures/authenticated.fixture'
import { getDatabaseByType } from '../config/databases'
import {
  apiCreateDataSource,
  apiDeleteDataSource,
  apiExecuteSql,
  apiGetGlobalSettings,
  apiGetSqlSafety,
  apiSetGlobalSettings,
  apiUpdateSqlSafety,
} from '../helpers/api-helpers'
import { runCleanupActions, runSuccessfulCleanup } from '../helpers/cleanup-helpers'

let connectionId = 0
let connectionName = ''
let databaseName = ''
let paginationTable = ''
let crudTable = ''
let originalSettings: Record<string, unknown> | undefined
let originalSqlSafety: { guardEnabled: boolean; readOnlyDefault: boolean } | undefined

function randomSuffix() {
  return `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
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
  await page.addInitScript(() => {
    localStorage.setItem('workbench.aiPanelCollapsed', 'true')
    localStorage.setItem('workbench.outputPanelCollapsed', 'false')
    localStorage.setItem('ui.resultRowLimit', '100')
  })
  await page.goto(`/workspace?connectionId=${connectionId}`)
  await expect(page.locator('.workbench-main, .editor').first()).toBeVisible({ timeout: 15000 })
  await expect(page.locator('.sql-conn-select')).toContainText(connectionName, { timeout: 15000 })
  await chooseSelectOption(page, '.sql-db-select', databaseName)
  await expect(page.locator('.sql-db-select')).toContainText(databaseName, { timeout: 10000 })
}

function isSelectResponse(url: string) {
  return url.includes('/api/sql/execute/select')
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

async function runSelect(page: Page, sql: string, expectedOffset: number, expectedLimit: number) {
  await setEditorSql(page, sql)
  const [response] = await Promise.all([
    page.waitForResponse((res) => isSelectResponse(res.url()) && res.request().method() === 'POST', { timeout: 30000 }),
    page.locator('.sql-action-btn.sql-ico-run').first().click(),
  ])
  const payload = JSON.parse(response.request().postData() || '{}')
  expect(payload.dataSourceId).toBe(connectionId)
  expect(payload.databaseName).toBe(databaseName)
  expect(payload.offset).toBe(expectedOffset)
  expect(payload.limit).toBe(expectedLimit)
  const data = await assertApiSuccess(response, 'run SELECT')
  expect(data.offset).toBe(expectedOffset)
  expect(data.limit).toBe(expectedLimit)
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
  await assertApiSuccess(response, 'commit grid changes')
  return requestPayload.sql as string
}

async function queryRows(request: APIRequestContext, sql: string) {
  const result = await apiExecuteSql(request, {
    dataSourceId: connectionId,
    databaseName,
    sql,
  })
  expect(result.success).toBe(true)
  return result.data || []
}

async function createFixtures(request: APIRequestContext) {
  const suffix = randomSuffix()
  paginationTable = `e2e_page_${suffix}`
  crudTable = `e2e_crud_${suffix}`

  for (const table of [paginationTable, crudTable]) {
    await apiExecuteSql(request, {
      dataSourceId: connectionId,
      databaseName,
      sql: `DROP TABLE IF EXISTS \`${table}\``,
    })
  }

  await apiExecuteSql(request, {
    dataSourceId: connectionId,
    databaseName,
    sql: `CREATE TABLE \`${paginationTable}\` (
      id INT PRIMARY KEY AUTO_INCREMENT,
      username VARCHAR(32) NOT NULL UNIQUE,
      score INT NOT NULL
    )`,
  })
  const values = Array.from({ length: 203 }, (_, index) => {
    const n = index + 1
    return `('page_user_${String(n).padStart(3, '0')}', ${n})`
  }).join(',')
  await apiExecuteSql(request, {
    dataSourceId: connectionId,
    databaseName,
    sql: `INSERT INTO \`${paginationTable}\` (username, score) VALUES ${values}`,
  })

  await apiExecuteSql(request, {
    dataSourceId: connectionId,
    databaseName,
    sql: `CREATE TABLE \`${crudTable}\` (
      id INT PRIMARY KEY AUTO_INCREMENT,
      username VARCHAR(32) NOT NULL UNIQUE,
      score INT NOT NULL,
      note VARCHAR(16) NULL,
      payload JSON NULL
    )`,
  })
  await apiExecuteSql(request, {
    dataSourceId: connectionId,
    databaseName,
    sql: `INSERT INTO \`${crudTable}\` (username, score, note, payload) VALUES
      ('crud_alpha', 10, 'alpha', '{"ok":true}'),
      ('crud_beta', 20, 'beta', '{"ok":true}'),
      ('crud_gamma', 30, 'gamma', '{"ok":true}')`,
  })
}

test.describe.serial('Workbench real result pagination, CRUD and editability', () => {
  test.slow()

  test.beforeAll(async ({ request }) => {
    originalSqlSafety = await apiGetSqlSafety(request)
    originalSettings = await apiGetGlobalSettings(request)
    await apiUpdateSqlSafety(request, { guardEnabled: false, readOnlyDefault: false })
    await apiSetGlobalSettings(request, { ...originalSettings, resultRowLimit: 100 })

    const db = getDatabaseByType('MySQL')
    if (!db) throw new Error('No confirmed MySQL E2E configuration')
    connectionName = `[E2E-WB-DEEP-${Date.now()}]`
    databaseName = db.databaseName
    connectionId = await apiCreateDataSource(request, {
      name: connectionName,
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
    await createFixtures(request)
  })

  test.afterAll(async ({ request }) => {
    const actions = [paginationTable, crudTable]
      .filter((table): table is string => Boolean(table && connectionId))
      .map(table => ({
        label: `drop MySQL fixture table ${table}`,
        run: () => runSuccessfulCleanup(`drop MySQL fixture table ${table}`, () => apiExecuteSql(request, {
          dataSourceId: connectionId,
          databaseName,
          sql: `DROP TABLE IF EXISTS \`${table}\``,
        })),
      }))

    if (connectionId) {
      actions.push({ label: `delete datasource ${connectionId}`, run: () => apiDeleteDataSource(request, connectionId) })
    }
    if (originalSettings) {
      actions.push({ label: 'restore global settings', run: () => apiSetGlobalSettings(request, originalSettings!) })
    }
    if (originalSqlSafety) {
      actions.push({ label: 'restore SQL safety settings', run: () => apiUpdateSqlSafety(request, originalSqlSafety!) })
    }

    await runCleanupActions(actions, 'workbench CRUD/pagination suite')
  })

  test('server pagination validates offset, limit, total and actual rows on every page', async ({ page }) => {
    await openWorkbench(page)
    const sql = `SELECT id, username, score FROM \`${paginationTable}\` ORDER BY id`
    const first = await runSelect(page, sql, 0, 100)
    expect(first.totalRows).toBe(203)
    await expect(page.locator('.result-pager-total')).toContainText('203')

    let rows = await readJsonRows(page)
    expect(rows).toHaveLength(100)
    expect(Number(rows[0].id)).toBe(1)
    expect(Number(rows[99].id)).toBe(100)

    const second = await clickPageNumber(page, 2, 100, 100)
    expect(second.totalRows).toBe(203)
    rows = await readJsonRows(page)
    expect(rows).toHaveLength(100)
    expect(Number(rows[0].id)).toBe(101)
    expect(Number(rows[99].id)).toBe(200)

    const third = await clickPageNumber(page, 3, 200, 100)
    expect(third.totalRows).toBe(203)
    rows = await readJsonRows(page)
    expect(rows).toHaveLength(3)
    expect(rows.map((row) => Number(row.id))).toEqual([201, 202, 203])

    await changePageSize(page, 500)
    rows = await readJsonRows(page)
    expect(rows).toHaveLength(203)
    expect(Number(rows[0].id)).toBe(1)
    expect(Number(rows[202].id)).toBe(203)
  })

  test('empty results and exact page-size multiples do not expose phantom pages', async ({ page }) => {
    await openWorkbench(page)
    const exactSql = `SELECT id, username FROM \`${paginationTable}\` WHERE id <= 200 ORDER BY id`
    const exact = await runSelect(page, exactSql, 0, 100)
    expect(exact.totalRows).toBe(200)
    await expect(page.locator('.result-pager-total')).toContainText('200')
    const pageNumbers = page.locator('.result-data-pager .el-pager li.number')
    await expect(pageNumbers).toHaveCount(2)
    expect((await pageNumbers.allTextContents()).map((text) => text.trim())).toEqual(['1', '2'])

    const emptySql = `SELECT id, username FROM \`${paginationTable}\` WHERE id < 0 ORDER BY id`
    const empty = await runSelect(page, emptySql, 0, 100)
    expect(empty.totalRows).toBe(0)
    expect(await readJsonRows(page)).toEqual([])
    await expect(page.locator('.result-pager-total')).toContainText('0')
  })

  test('grid UPDATE, INSERT and DELETE are committed and independently verified in MySQL', async ({ page, request }) => {
    await openWorkbench(page)
    await runSelect(page, `SELECT id, username, score, note, payload FROM \`${crudTable}\` ORDER BY id`, 0, 100)
    await enterEditMode(page)

    await editGridCell(page, '.ag-center-cols-container .ag-row[row-index="0"]', 'username', 'crud_alpha_updated')
    const updateSql = await commitPendingChanges(page, /UPDATE\s+`?e2e_crud_/i)
    expect(updateSql).toMatch(/WHERE\s+`?id`?\s*=\s*1/i)
    let rows = await queryRows(request, `SELECT username FROM \`${crudTable}\` WHERE id = 1`)
    expect(rows).toHaveLength(1)
    expect(rows[0].username).toBe('crud_alpha_updated')

    const addButton = resultActionGroups(page).nth(3).locator('button').nth(1)
    await expect(addButton).toBeEnabled()
    await addButton.click()
    const insertedRow = '.ag-center-cols-container .ag-row.dg-row-inserted'
    await editGridCell(page, insertedRow, 'username', 'crud_inserted')
    await editGridCell(page, insertedRow, 'score', '77')
    await commitPendingChanges(page, /INSERT\s+INTO\s+`?e2e_crud_/i)
    rows = await queryRows(request, `SELECT id, username, score FROM \`${crudTable}\` WHERE username = 'crud_inserted'`)
    expect(rows).toHaveLength(1)
    expect(Number(rows[0].score)).toBe(77)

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
    await commitPendingChanges(page, /DELETE\s+FROM\s+`?e2e_crud_/i)
    rows = await queryRows(request, `SELECT id FROM \`${crudTable}\` WHERE username = 'crud_beta'`)
    expect(rows).toHaveLength(0)
  })

  test('client validation blocks invalid NOT NULL inserts without database side effects', async ({ page, request }) => {
    await openWorkbench(page)
    await runSelect(page, `SELECT id, username, score, note, payload FROM \`${crudTable}\` ORDER BY id`, 0, 100)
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
    const invalidRows = await queryRows(request, `SELECT id FROM \`${crudTable}\` WHERE score = 88`)
    expect(invalidRows).toHaveLength(0)
    await validationBox.locator('.el-message-box__btns button.el-button--primary').click()
  })

  test('complex and projected SELECT shapes remain read-only', async ({ page }) => {
    await openWorkbench(page)
    const cases = [
      `SELECT a.id, b.username FROM \`${crudTable}\` a JOIN \`${crudTable}\` b ON a.id = b.id ORDER BY a.id`,
      `SELECT score, COUNT(*) AS total FROM \`${crudTable}\` GROUP BY score`,
      `SELECT DISTINCT score FROM \`${crudTable}\``,
      `SELECT id FROM \`${crudTable}\` UNION SELECT id FROM \`${crudTable}\``,
      `WITH q AS (SELECT id FROM \`${crudTable}\`) SELECT id FROM q`,
      `SELECT id, ROW_NUMBER() OVER (ORDER BY id) AS rn FROM \`${crudTable}\``,
      `SELECT id FROM (SELECT id FROM \`${crudTable}\`) q`,
      `SELECT id, score + 1 AS computed_score FROM \`${crudTable}\``,
      `SELECT id AS renamed_id, username FROM \`${crudTable}\``,
    ]

    for (const sql of cases) {
      await runSelect(page, sql, 0, 100)
      await setDataView(page, 'Grid', '.workbench-table')
      const editButton = resultActionGroups(page).nth(3).locator('button').nth(0)
      await expect(editButton, `must be read-only: ${sql}`).toBeDisabled()
    }
  })
})





