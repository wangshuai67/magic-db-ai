import { expect, test, type Page } from '../fixtures/authenticated.fixture'
import {
  apiCountResultRows,
  apiCreateDataSource,
  apiDeleteDataSource,
  apiEvictMetadataCache,
  apiExecuteSql,
  apiQueryResultPage,
  type ResultQueryFilter,
  type ResultQueryParams,
} from '../helpers/api-helpers'
import { runCleanupActions, runCleanupAllowingMissingObject } from '../helpers/cleanup-helpers'
import {
  FOUR_DB_DIALECTS,
  fourDbResultColumns,
  fourDbTableName,
  requireFourDbConfigs,
  selectedFourDbEngines,
  type FourDbEngine,
} from '../config/four-db-matrix'
import { getDatabaseByType } from '../config/databases'

const ENABLED = /^(1|true|yes|on)$/i.test(process.env.ENABLE_FOUR_DB_MATRIX?.trim() || '')
const RUN_ID = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
const TARGETS = selectedFourDbEngines()

test.skip(!ENABLED, '四库真实矩阵需显式设置 ENABLE_FOUR_DB_MATRIX=1')
test.describe.configure({ mode: 'serial' })

test('四库配置门禁：默认矩阵必须同时具备 MySQL/PostgreSQL/SQLServer/Oracle', async () => {
  const configured = requireFourDbConfigs()
  expect(configured.map(({ engine }) => engine)).toEqual(TARGETS)
  if (!process.env.E2E_FOUR_DB_ONLY) {
    expect(configured).toHaveLength(4)
  }
})

for (const engine of TARGETS) {
  test(`[${engine}] result-query page/count + LIKE 特殊字符 + UI 数据库筛选`, async ({ page, request }) => {
    test.setTimeout(300_000)
    const config = getDatabaseByType(engine)
    if (!config) {
      throw new Error(`Four-database gate BLOCKED: ${engine} configuration is unavailable`)
    }
    const dialect = FOUR_DB_DIALECTS[engine]
    const executionDatabaseName = dialect.executionDatabaseName(config)
    const tableName = fourDbTableName(engine, RUN_ID)
    const connectionName = `E2E-FourDB-${engine}-${RUN_ID}`
    let dataSourceId: number | undefined
    let tableCreated = false
    let primaryError: unknown

    try {
      dataSourceId = await apiCreateDataSource(request, { ...config, name: connectionName })
      const create = await apiExecuteSql(request, {
        dataSourceId,
        databaseName: executionDatabaseName,
        schemaName: dialect.schemaName,
        sql: dialect.createTableSql(tableName),
      })
      expect(create.success, create.message).toBe(true)
      tableCreated = true
      for (const sql of dialect.insertRowsSql(tableName)) {
        const inserted = await apiExecuteSql(request, {
          dataSourceId,
          databaseName: executionDatabaseName,
          schemaName: dialect.schemaName,
          sql,
        })
        expect(inserted.success, inserted.message).toBe(true)
      }

      const columns = fourDbResultColumns(dialect)
      const column = (name: string) => dialect.upperMetadataColumns ? name.toUpperCase() : name
      const base: Omit<ResultQueryParams, 'filters' | 'sorts'> = {
        dataSourceId,
        databaseName: executionDatabaseName,
        schemaName: dialect.schemaName,
        baseSql: dialect.baseSelectSql(tableName),
        columns,
        offset: 0,
        limit: 25,
      }

      const assertQuery = async (
        filters: ResultQueryFilter[],
        expectedIds: number[],
        options: { offset?: number; limit?: number; direction?: 'ASC' | 'DESC' } = {},
      ) => {
        const params: ResultQueryParams = {
          ...base,
          filters,
          sorts: [{ column: column('id'), direction: options.direction || 'ASC' }],
          offset: options.offset ?? 0,
          limit: options.limit ?? 25,
        }
        const [pageResult, countResult] = await Promise.all([
          apiQueryResultPage(request, params),
          apiCountResultRows(request, params),
        ])
        expect(pageResult.supported, pageResult.reason).toBe(true)
        expect(pageResult.result?.success, pageResult.result?.message).toBe(true)
        expect(countResult.supported, countResult.reason).toBe(true)
        expect(countResult.result?.success, countResult.result?.message).toBe(true)
        expect(countResult.result?.totalRows).toBe(expectedIds.length)
        expect(pageResult.previewSql).toContain('?')
        expect(pageResult.previewSql).not.toMatch(/special!50|path\\segment|O'Reilly/)

        const rows = pageResult.result?.data || []
        const expectedOrder = options.direction === 'DESC' ? [...expectedIds].reverse() : expectedIds
        const expectedPage = expectedOrder.slice(options.offset ?? 0, (options.offset ?? 0) + (options.limit ?? 25))
        expect(rows.map(row => Number(row[column('id')]))).toEqual(expectedPage)
      }

      await assertQuery([{ column: column('id'), operator: 'EQ', value: 2, conjunction: 'AND' }], [2])
      await assertQuery([{ column: column('id'), operator: 'NE', value: 2, conjunction: 'AND' }], [1, 3, 4])
      await assertQuery([{ column: column('id'), operator: 'GT', value: 2, conjunction: 'AND' }], [3, 4])
      await assertQuery([{ column: column('id'), operator: 'GTE', value: 2, conjunction: 'AND' }], [2, 3, 4])
      await assertQuery([{ column: column('id'), operator: 'LT', value: 2, conjunction: 'AND' }], [1])
      await assertQuery([{ column: column('id'), operator: 'LTE', value: 2, conjunction: 'AND' }], [1, 2])
      await assertQuery([{ column: column('id'), operator: 'BETWEEN', value: 2, endValue: 3, conjunction: 'AND' }], [2, 3])
      await assertQuery([{ column: column('name'), operator: 'CONTAINS', value: '!50%_', conjunction: 'AND' }], [2])
      await assertQuery([{ column: column('name'), operator: 'STARTS_WITH', value: 'special!50', conjunction: 'AND' }], [2])
      await assertQuery([{ column: column('name'), operator: 'ENDS_WITH', value: '%_value', conjunction: 'AND' }], [2])
      await assertQuery([{ column: column('name'), operator: 'CONTAINS', value: '\\', conjunction: 'AND' }], [3])
      await assertQuery([{ column: column('note'), operator: 'IS_NULL', conjunction: 'AND' }], [2])
      await assertQuery([{ column: column('note'), operator: 'IS_NOT_NULL', conjunction: 'AND' }], [1, 3, 4])
      await assertQuery([
        { column: column('id'), operator: 'EQ', value: 1, conjunction: 'AND' },
        { column: column('name'), operator: 'EQ', value: "O'Reilly", conjunction: 'OR' },
      ], [1, 4])
      await assertQuery([{ column: column('id'), operator: 'IN', values: [1, 2, 3], conjunction: 'AND' }], [1, 2, 3], {
        offset: 1,
        limit: 1,
        direction: 'DESC',
      })

      await apiEvictMetadataCache(request, dataSourceId)
      await openWorkbench(page, dataSourceId, connectionName, executionDatabaseName)
      await setEditorSql(page, dialect.baseSelectSql(tableName))
      await runEditorQuery(page)
      await page.getByTestId('result-query-mode-trigger').first().click()
      await page.getByTestId('result-query-mode-database').click()
      await expect(page.locator('.result-database-query').first()).toBeVisible()
      await addUiContainsFilter(page, column('name'), 'path\\segment')
      const rule = page.locator('.result-database-rule').first()
      await rule.locator('.rule-operator').click()
      for (const operator of ['EQ', 'NE', 'CONTAINS', 'STARTS_WITH', 'ENDS_WITH', 'GT', 'GTE', 'LT', 'LTE', 'BETWEEN', 'IN', 'IS_NULL', 'IS_NOT_NULL']) {
        await expect(page.locator('.el-select-dropdown:visible').getByTestId(`result-database-operator-${operator}`)).toBeVisible()
      }
      await page.keyboard.press('Escape')

      let failPageOnce = true
      await page.route(/\/api\/sql\/result-query\/page(?:\?|$)/, async route => {
        if (!failPageOnce) return route.continue()
        failPageOnce = false
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            code: 200,
            message: 'success',
            data: { supported: true, result: { success: false, message: 'forced result-query failure' } },
          }),
        })
      })
      await page.locator('.result-database-query button').filter({ hasText: '应用' }).first().click()
      await expect(page.locator('.el-message--error').filter({ hasText: 'forced result-query failure' })).toBeVisible()
      await expect(page.locator('.result-database-query button').filter({ hasText: '应用' }).first()).toBeEnabled()

      const countResponse = page.waitForResponse(
        response => response.url().includes('/api/sql/result-query/count') && response.request().method() === 'POST',
        { timeout: 5_000 },
      ).catch(() => null)
      const [pageResponse] = await Promise.all([
        page.waitForResponse(response => response.url().includes('/api/sql/result-query/page') && response.request().method() === 'POST'),
        page.locator('.result-database-query button').filter({ hasText: '应用' }).first().click(),
      ])
      const pageEnvelope = await pageResponse.json()
      expect(pageEnvelope.code).toBe(200)
      expect(pageEnvelope.data?.result?.success, pageEnvelope.data?.result?.message).toBe(true)
      const exactPageTotal = pageEnvelope.data?.result?.totalState === 'exact'
        ? Number(pageEnvelope.data?.result?.totalRows)
        : undefined
      if (exactPageTotal == null) {
        const response = await countResponse
        expect(response, '非精确页结果必须触发 result-query/count').not.toBeNull()
        const countEnvelope = await response!.json()
        expect(countEnvelope.code).toBe(200)
        expect(countEnvelope.data?.result?.totalRows).toBe(1)
      } else {
        expect(exactPageTotal).toBe(1)
      }
      await expect.poll(async () => visibleGridRowCount(page), { timeout: 20_000 }).toBe(1)
      await expect(page.locator('.result-query-preview pre').first()).toContainText('?')

      const clearPageResponse = page.waitForResponse(
        response => response.url().includes('/api/sql/execute/select') && response.request().method() === 'POST',
      )
      await page.locator('.result-database-query button').filter({ hasText: '清空' }).first().click()
      await clearPageResponse
      await expect(page.locator('.result-database-query')).toHaveCount(0)
      await expect.poll(async () => visibleGridRowCount(page), { timeout: 20_000 }).toBe(4)
    } catch (error) {
      primaryError = error
      throw error
    } finally {
      const cleanup = []
      if (dataSourceId && tableCreated) {
        cleanup.push({
          label: `${engine} drop ${tableName}`,
          run: () => runCleanupAllowingMissingObject(`drop ${tableName}`, () => apiExecuteSql(request, {
            dataSourceId: dataSourceId!,
            databaseName: executionDatabaseName,
            schemaName: dialect.schemaName,
            sql: dialect.dropTableSql(tableName),
          })),
        })
        cleanup.push({
          label: `${engine} residue ${tableName}`,
          run: async () => {
            const residue = await apiExecuteSql(request, {
              dataSourceId: dataSourceId!,
              databaseName: executionDatabaseName,
              schemaName: dialect.schemaName,
              sql: dialect.residueSql(tableName),
            })
            if (!residue.success) throw new Error(residue.message)
            const row = residue.data?.[0] || {}
            const count = Number(Object.values(row)[0] ?? Number.NaN)
            if (count !== 0) throw new Error(`${engine} cleanup residue=${count} for ${tableName}`)
          },
        })
      }
      if (dataSourceId) {
        cleanup.push({ label: `${engine} delete datasource ${dataSourceId}`, run: () => apiDeleteDataSource(request, dataSourceId!) })
      }
      try {
        await runCleanupActions(cleanup, `${engine} four-db result-query`)
      } catch (cleanupError) {
        if (primaryError) throw new AggregateError([primaryError, cleanupError], `${engine} test and cleanup both failed`)
        throw cleanupError
      }
    }
  })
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

async function setEditorSql(page: Page, sql: string) {
  const input = page.locator('textarea.inputarea').first()
  await input.click({ force: true })
  await page.keyboard.press('Control+a')
  await page.keyboard.type(sql, { delay: 0 })
}

async function runEditorQuery(page: Page) {
  const [response] = await Promise.all([
    page.waitForResponse(item => item.url().includes('/api/sql/execute') && item.request().method() === 'POST'),
    page.locator('.sql-ico-run').first().click(),
  ])
  const body = await response.json()
  expect(body.code).toBe(200)
  expect(body.data?.success, body.data?.message).toBe(true)
  await expect(page.locator('.result-grid-wrap').first()).toBeVisible({ timeout: 30_000 })
}

async function addUiContainsFilter(page: Page, column: string, value: string) {
  await page.locator('.result-database-query button').filter({ hasText: '添加条件' }).first().click()
  const rule = page.locator('.result-database-rule').last()
  await rule.locator('.rule-column').click()
  await page.locator('.el-select-dropdown:visible .el-select-dropdown__item').filter({ hasText: column }).first().click()
  await rule.locator('.rule-operator').click()
  await page.locator('.el-select-dropdown:visible').getByTestId('result-database-operator-CONTAINS').click()
  await rule.locator('.rule-value input').fill(value)
}

async function visibleGridRowCount(page: Page) {
  return page.locator('.result-grid-wrap:visible .ag-center-cols-container .ag-row').count()
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}
