import { expect, test, type Page } from '../fixtures/authenticated.fixture'
import {
  apiCreateDataSource,
  apiDeleteDataSource,
  apiEvictMetadataCache,
  apiExecuteSql,
} from '../helpers/api-helpers'
import { runCleanupActions, runCleanupAllowingMissingObject } from '../helpers/cleanup-helpers'
import {
  FOUR_DB_DIALECTS,
  fourDbTableName,
  requireFourDbConfigs,
  selectedFourDbEngines,
} from '../config/four-db-matrix'
import { getDatabaseByType } from '../config/databases'

const ENABLED = /^(1|true|yes|on)$/i.test(process.env.ENABLE_FOUR_DB_MATRIX?.trim() || '')
const RUN_ID = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
const TARGETS = selectedFourDbEngines()
const UPDATED_NAME = "更新!50%_\\O'Reilly"
const INSERTED_NAME = "新增中文!_%\\row"

test.skip(!ENABLED, '四库真实矩阵需显式设置 ENABLE_FOUR_DB_MATRIX=1')
test.describe.configure({ mode: 'serial' })

test('四库 DML 配置门禁', async () => {
  const configured = requireFourDbConfigs()
  expect(configured.map(({ engine }) => engine)).toEqual(TARGETS)
  if (!process.env.E2E_FOUR_DB_ONLY) expect(configured).toHaveLength(4)
})

for (const engine of TARGETS) {
  test(`[${engine}] 网格 UPDATE/INSERT/DELETE 真实提交与回查`, async ({ page, request }) => {
    test.setTimeout(300_000)
    const config = getDatabaseByType(engine)
    if (!config) throw new Error(`Four-database gate BLOCKED: ${engine} configuration is unavailable`)
    const dialect = FOUR_DB_DIALECTS[engine]
    const databaseName = dialect.executionDatabaseName(config)
    const tableName = fourDbTableName(engine, `dml_${RUN_ID}`)
    const connectionName = `E2E-FourDB-DML-${engine}-${RUN_ID}`
    const idColumn = dialect.upperMetadataColumns ? 'ID' : 'id'
    const nameColumn = dialect.upperMetadataColumns ? 'NAME' : 'name'
    const noteColumn = dialect.upperMetadataColumns ? 'NOTE' : 'note'
    let dataSourceId: number | undefined
    let tableCreated = false
    let primaryError: unknown

    const sqlContext = (sql: string) => ({
      dataSourceId: dataSourceId!,
      databaseName,
      schemaName: dialect.schemaName,
      sql,
    })

    try {
      dataSourceId = await apiCreateDataSource(request, { ...config, name: connectionName })
      const created = await apiExecuteSql(request, sqlContext(dialect.createTableSql(tableName)))
      expect(created.success, created.message).toBe(true)
      tableCreated = true
      for (const sql of dialect.insertRowsSql(tableName)) {
        const inserted = await apiExecuteSql(request, sqlContext(sql))
        expect(inserted.success, inserted.message).toBe(true)
      }
      await apiEvictMetadataCache(request, dataSourceId)
      await openWorkbench(page, dataSourceId, connectionName, databaseName)

      await loadEditableRow(page, dialect.baseSelectSql(tableName) + ` WHERE ${dialect.quoteIdentifier('id')} = 1`)
      await enterEditMode(page)
      await editCell(page, 0, nameColumn, UPDATED_NAME)
      await commitChanges(page)
      await expectRow(request, sqlContext(
        `SELECT ${dialect.quoteIdentifier('name')} FROM ${dialect.qualifyTable(tableName)} WHERE ${dialect.quoteIdentifier('id')} = 1`,
      ), nameColumn, UPDATED_NAME)

      await loadEditableRow(page, dialect.baseSelectSql(tableName) + ` WHERE ${dialect.quoteIdentifier('id')} = 1`)
      await enterEditMode(page)
      const groups = resultActionGroups(page)
      await groups.nth(3).locator('button').nth(1).click()
      await editCell(page, 0, idColumn, '99')
      await editCell(page, 0, nameColumn, INSERTED_NAME)
      await editCell(page, 0, noteColumn, "inserted O'Reilly")
      await commitChanges(page)
      await expectRow(request, sqlContext(
        `SELECT ${dialect.quoteIdentifier('name')} FROM ${dialect.qualifyTable(tableName)} WHERE ${dialect.quoteIdentifier('id')} = 99`,
      ), nameColumn, INSERTED_NAME)

      await loadEditableRow(page, dialect.baseSelectSql(tableName) + ` WHERE ${dialect.quoteIdentifier('id')} = 99`)
      await expect(page.locator(`.ag-row[row-index="0"] .ag-cell[col-id="${idColumn}"]`).first()).toHaveText('99')
      await enterEditMode(page)
      await page.locator('.ag-row[row-index="0"] .ag-selection-checkbox').first().click()
      await resultActionGroups(page).nth(3).locator('button').nth(2).click()
      await commitChanges(page)
      const afterDelete = await apiExecuteSql(request, sqlContext(
        `SELECT COUNT(*) AS c FROM ${dialect.qualifyTable(tableName)} WHERE ${dialect.quoteIdentifier('id')} = 99`,
      ))
      expect(afterDelete.success, afterDelete.message).toBe(true)
      expect(Number(Object.values(afterDelete.data[0] || {})[0])).toBe(0)
    } catch (error) {
      primaryError = error
      throw error
    } finally {
      const cleanup = []
      if (dataSourceId && tableCreated) {
        cleanup.push({
          label: `${engine} drop ${tableName}`,
          run: () => runCleanupAllowingMissingObject(`drop ${tableName}`, () => apiExecuteSql(request, sqlContext(dialect.dropTableSql(tableName)))),
        })
        cleanup.push({
          label: `${engine} residue ${tableName}`,
          run: async () => {
            const residue = await apiExecuteSql(request, sqlContext(dialect.residueSql(tableName)))
            if (!residue.success) throw new Error(residue.message)
            const count = Number(Object.values(residue.data[0] || {})[0] ?? Number.NaN)
            if (count !== 0) throw new Error(`${engine} cleanup residue=${count}`)
          },
        })
      }
      if (dataSourceId) cleanup.push({ label: `${engine} delete datasource`, run: () => apiDeleteDataSource(request, dataSourceId!) })
      try {
        await runCleanupActions(cleanup, `${engine} four-db grid DML`)
      } catch (cleanupError) {
        if (primaryError) throw new AggregateError([primaryError, cleanupError], `${engine} DML and cleanup both failed`)
        throw cleanupError
      }
    }
  })
}

function resultActionGroups(page: Page) {
  return page.locator('.result-data-toolbar .result-actionbar .result-action-group')
}

async function openWorkbench(page: Page, dataSourceId: number, connectionName: string, databaseName: string) {
  await page.addInitScript(() => {
    sessionStorage.setItem('session.localUnlocked', '1')
    localStorage.setItem('workbench.aiPanelCollapsed', 'true')
    localStorage.setItem('workbench.outputPanelCollapsed', 'false')
  })
  await page.goto(`/workspace?connectionId=${dataSourceId}`)
  await expect(page.locator('.workbench-main, .editor').first()).toBeVisible({ timeout: 20_000 })
  const connection = page.locator('.sql-conn-select').first()
  if (await connection.isVisible().catch(() => false) && !(await connection.innerText()).includes(connectionName)) {
    await connection.click()
    const option = page.locator('.el-select-dropdown:visible .el-select-dropdown__item').filter({ hasText: connectionName }).first()
    await expect(option).toBeVisible({ timeout: 15_000 })
    await option.click()
  }
  const database = page.locator('.sql-db-select').first()
  if (await database.isVisible().catch(() => false)) {
    await database.click()
    const option = page.locator('.el-select-dropdown:visible .el-select-dropdown__item')
      .filter({ hasText: new RegExp(`^${escapeRegExp(databaseName)}$`, 'i') }).first()
    await expect(option).toBeVisible({ timeout: 15_000 })
    await option.click()
  }
  const newTab = page.locator('.wb-tab-bar .el-tabs__new-tab, [title="新标签"], .new-tab-btn').first()
  if (await newTab.isVisible().catch(() => false)) await newTab.click()
  await expect(page.locator('textarea.inputarea').first()).toBeAttached({ timeout: 20_000 })
}

async function loadEditableRow(page: Page, sql: string) {
  const input = page.locator('textarea.inputarea').first()
  await input.click({ force: true })
  await page.keyboard.press('Control+a')
  await page.keyboard.type(sql, { delay: 0 })
  const [response] = await Promise.all([
    page.waitForResponse(item => item.url().includes('/api/sql/execute') && item.request().method() === 'POST'),
    page.locator('.sql-ico-run').first().click(),
  ])
  const body = await response.json()
  expect(body.code).toBe(200)
  expect(body.data?.success, body.data?.message).toBe(true)
  await expect(page.locator('.ag-row[row-index="0"]').first()).toBeVisible({ timeout: 30_000 })
}

async function enterEditMode(page: Page) {
  const button = resultActionGroups(page).nth(3).locator('button').nth(0)
  await expect(button).toBeEnabled({ timeout: 15_000 })
  if (!(await button.getAttribute('class'))?.includes('is-active')) await button.click()
  await expect(button).toHaveClass(/is-active/)
}

async function editCell(page: Page, rowIndex: number, column: string, value: string) {
  const cell = page.locator(`.ag-row[row-index="${rowIndex}"] .ag-cell[col-id="${column}"]`).first()
  await expect(cell).toBeVisible({ timeout: 10_000 })
  await cell.dblclick()
  const input = page.locator('.ag-cell-inline-editing input, .ag-cell-editing input').first()
  await expect(input).toBeVisible({ timeout: 5_000 })
  await input.fill(value)
  await page.keyboard.press('Enter')
}

async function commitChanges(page: Page) {
  const button = resultActionGroups(page).nth(4).locator('button').nth(2)
  await expect(button).toBeEnabled({ timeout: 10_000 })
  await button.click()
  const dialog = page.locator('.commit-confirm-box')
  await expect(dialog).toBeVisible({ timeout: 10_000 })
  const refreshResponse = page.waitForResponse(
    item => item.url().includes('/api/sql/execute/select') && item.request().method() === 'POST',
    { timeout: 30_000 },
  ).catch(() => null)
  const [response] = await Promise.all([
    page.waitForResponse(item => item.url().includes('/api/sql/execute') && !item.url().includes('/select') && item.request().method() === 'POST'),
    dialog.locator('.el-message-box__btns button.el-button--primary').click(),
  ])
  const body = await response.json()
  expect(body.code).toBe(200)
  expect(body.data?.success, body.data?.message).toBe(true)
  await expect(page.locator('.el-message').filter({ hasText: /成功|完成/ }).first()).toBeVisible({ timeout: 10_000 })
  await refreshResponse
  await page.waitForTimeout(200)
}

async function expectRow(request: any, context: any, column: string, expected: string) {
  const result = await apiExecuteSql(request, context)
  expect(result.success, result.message).toBe(true)
  expect(result.data).toHaveLength(1)
  expect(String(result.data[0][column])).toBe(expected)
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}
