/**
 * E2E 测试：服务端分页与数据库筛选验证
 *
 * 补充缺失的服务端分页测试：
 * - 数据库筛选构建器生成的 SQL 正确性
 * - 多条件 AND/OR 逻辑验证
 * - 参数绑定正确性验证
 * - SQL 预览与实际执行一致性对比
 * - BETWEEN/IN/IS NULL 等操作符验证
 */

import { test, expect, type Page, type APIRequestContext } from '../fixtures/authenticated.fixture'
import {
  apiExecuteSql,
  apiGetDataSourceList,
  type SqlResult,
} from '../helpers/api-helpers'
import { runCleanupActions, runSuccessfulCleanup } from '../helpers/cleanup-helpers'

const TARGET_DATASOURCE_ID = 1
const TARGET_DATABASE_NAME = 'testdata'
const RUN_ID = `${Date.now()}_${Math.random().toString(36).slice(2, 10)}`
const OBJECT_PREFIX = `mdb_e2e_${RUN_ID}`

interface TestContext {
  dsId: number
  dbName: string
  objectPrefix: string
  tableName: string
}

async function assertTargetDataSource(request: APIRequestContext) {
  const dataSources = await apiGetDataSourceList(request)
  const target = dataSources.find(dataSource => dataSource.id === TARGET_DATASOURCE_ID)
  if (!target) throw new Error(`Target datasource ${TARGET_DATASOURCE_ID} not found`)
  if (target.dbType.toUpperCase() !== 'MYSQL' || target.databaseName !== TARGET_DATABASE_NAME) {
    throw new Error(`Datasource ${TARGET_DATASOURCE_ID} must be MYSQL/${TARGET_DATABASE_NAME}`)
  }
}

async function executeSqlOrThrow(
  request: APIRequestContext,
  ctx: Pick<TestContext, 'dsId' | 'dbName'>,
  sql: string,
  operation: string,
): Promise<SqlResult> {
  const result = await apiExecuteSql(request, {
    dataSourceId: ctx.dsId,
    databaseName: ctx.dbName,
    sql,
  })
  if (!result.success) throw new Error(`${operation} returned success=false: ${result.message || 'no message'}`)
  return result
}

async function assertNoCatalogResidue(request: APIRequestContext, ctx: TestContext) {
  const prefixLength = ctx.objectPrefix.length
  const result = await executeSqlOrThrow(
    request,
    ctx,
    `SELECT TABLE_TYPE AS object_type, TABLE_NAME AS object_name
       FROM information_schema.TABLES
      WHERE TABLE_SCHEMA = '${ctx.dbName}'
        AND LEFT(TABLE_NAME, ${prefixLength}) = '${ctx.objectPrefix}'`,
    'verify server-filter catalog residue',
  )
  if (result.data.length > 0) {
    const residues = result.data.map(row => `${String(row.object_type)}:${String(row.object_name)}`)
    throw new Error(`Server-filter catalog residue found: ${residues.join(', ')}`)
  }
}

async function cleanupTestEnv(request: APIRequestContext, ctx: TestContext) {
  await runCleanupActions([
    {
      label: `drop table ${ctx.tableName}`,
      run: () => runSuccessfulCleanup(`drop table ${ctx.tableName}`, () => apiExecuteSql(request, {
        dataSourceId: ctx.dsId,
        databaseName: ctx.dbName,
        sql: `DROP TABLE IF EXISTS \`${ctx.tableName}\``,
      })),
    },
    {
      label: `verify zero catalog residue for ${ctx.objectPrefix}`,
      run: () => assertNoCatalogResidue(request, ctx),
    },
  ], 'workbench server-filter suite')
}

async function prepareTestEnv(request: APIRequestContext): Promise<TestContext> {
  const ctx: TestContext = {
    dsId: TARGET_DATASOURCE_ID,
    dbName: TARGET_DATABASE_NAME,
    objectPrefix: OBJECT_PREFIX,
    tableName: `${OBJECT_PREFIX}_filter`,
  }
  let setupError: unknown

  try {
    await executeSqlOrThrow(request, ctx, `CREATE TABLE \`${ctx.tableName}\` (
      id INT PRIMARY KEY,
      name VARCHAR(50),
      age INT,
      salary DECIMAL(10,2),
      department VARCHAR(50),
      status VARCHAR(20),
      hire_date DATE
    )`, 'create server-filter table')

    const values: string[] = []
    const departments = ['IT', 'HR', 'Finance', 'Marketing', 'Sales']
    const statuses = ['active', 'inactive', 'pending']

    for (let i = 1; i <= 100; i++) {
      const dept = departments[i % departments.length]
      const status = statuses[i % statuses.length]
      const age = 20 + (i % 40)
      const salary = 3000 + (i * 100)
      const hireDate = `2020-01-${(i % 28) + 1}`
      values.push(`(${i}, 'Employee${i}', ${age}, ${salary}, '${dept}', '${status}', '${hireDate}')`)
    }

    await executeSqlOrThrow(
      request,
      ctx,
      `INSERT INTO \`${ctx.tableName}\` (id, name, age, salary, department, status, hire_date) VALUES ${values.join(', ')}`,
      'seed server-filter table',
    )
    return ctx
  } catch (error) {
    setupError = error
    throw error
  } finally {
    if (setupError) {
      try {
        await cleanupTestEnv(request, ctx)
      } catch (cleanupError) {
        throw new AggregateError(
          [setupError, cleanupError],
          'Workbench server-filter setup failed and cleanup also failed',
        )
      }
    }
  }
}

async function openWorkbench(page: Page, ctx: TestContext) {
  await page.addInitScript(() => {
    localStorage.setItem('workbench.aiPanelCollapsed', 'true')
    localStorage.setItem('workbench.outputPanelCollapsed', 'false')
  })

  await page.goto(`/workspace?connectionId=${ctx.dsId}`)
  await expect(page.locator('.workbench-main').first()).toBeVisible({ timeout: 15000 })

  const dbSelect = page.locator('.sql-db-select').first()
  await dbSelect.click()
  await page.waitForTimeout(300)
  await page.keyboard.type(ctx.dbName)
  await page.keyboard.press('Enter')
  await page.waitForTimeout(500)
}

async function setEditorSql(page: Page, sql: string) {
  const updated = await page.evaluate((value) => {
    const editor = (window as any).monaco?.editor?.getEditors?.()[0]
    if (!editor) return false
    editor.setValue(value)
    editor.focus()
    return true
  }, sql)

  if (!updated) {
    const monacoHost = page.locator('.sql-monaco-host').first()
    await monacoHost.click()
    await page.keyboard.press('Control+A')
    await page.keyboard.type(sql)
  }
  await page.waitForTimeout(300)
}

async function executeSql(page: Page) {
  await page.locator('.sql-action-btn.sql-ico-run').first().click()
  await page.waitForTimeout(1500)
}

async function switchToDatabaseMode(page: Page) {
  // 从紧凑搜索入口切换到数据库筛选模式
  const queryModeTrigger = page.getByTestId('result-query-mode-trigger').first()
  await queryModeTrigger.click()
  await page.getByTestId('result-query-mode-database').click()
  await expect(page.locator('.result-database-query')).toBeVisible()
}

type DatabaseOperator =
  | 'EQ' | 'NE' | 'GT' | 'GTE' | 'LT' | 'LTE'
  | 'CONTAINS' | 'STARTS_WITH' | 'ENDS_WITH'
  | 'BETWEEN' | 'IN' | 'IS_NULL' | 'IS_NOT_NULL'

async function addDatabaseFilter(page: Page, column: string, operator: DatabaseOperator, value?: string, endValue?: string) {
  const addFilterBtn = page.locator('.result-database-query button').filter({ hasText: '添加条件' }).first()
  await addFilterBtn.click()
  await page.waitForTimeout(300)

  // 获取最后一个筛选规则
  const rules = page.locator('.result-database-rule')
  const lastRule = rules.last()

  // 选择列；Element Plus 会保留历史下拉 DOM，只操作当前可见下拉
  const columnSelect = lastRule.locator('.rule-column').first()
  await columnSelect.click()
  await page.locator('.el-select-dropdown:visible .el-select-dropdown__item').filter({ hasText: column }).click()

  // 通过稳定的业务值选择操作符，不依赖中文展示文案
  const operatorSelect = lastRule.locator('.rule-operator').first()
  await operatorSelect.click()
  await page.locator('.el-select-dropdown:visible').getByTestId(`result-database-operator-${operator}`).click()

  // 输入值
  if (value && !['IS_NULL', 'IS_NOT_NULL'].includes(operator)) {
    const valueInput = lastRule.locator('.rule-value input').first()
    await valueInput.fill(value)
    await page.waitForTimeout(200)
  }

  // BETWEEN 需要输入结束值
  if (endValue && operator === 'BETWEEN') {
    const endValueInput = lastRule.locator('.rule-value input').nth(1)
    await endValueInput.fill(endValue)
    await page.waitForTimeout(200)
  }
}

async function addDatabaseSort(page: Page, column: string, direction: 'ASC' | 'DESC') {
  const addSortBtn = page.locator('.result-database-query button').filter({ hasText: '添加排序' }).first()
  await addSortBtn.click()
  await page.waitForTimeout(300)

  const sortRules = page.locator('.result-database-rule').filter({ hasText: '排序' })
  const lastSort = sortRules.last()

  // 选择列
  const columnSelect = lastSort.locator('.rule-column').first()
  await columnSelect.click()
  await page.locator('.el-select-dropdown:visible .el-select-dropdown__item').filter({ hasText: column }).click()

  // 选择方向
  const directionSelect = lastSort.locator('.rule-operator').first()
  await directionSelect.click()
  await page.locator('.el-select-dropdown:visible .el-select-dropdown__item').filter({ hasText: direction }).click()
}

async function getSqlPreview(page: Page): Promise<string> {
  const previewBlock = page.locator('.result-query-preview pre').first()
  await expect(previewBlock).toHaveCount(1)
  return (await previewBlock.textContent()) || ''
}

interface ResultQueryBusinessData {
  supported: boolean
  result?: {
    success: boolean
    message?: string
    sqlType?: string
    data?: Record<string, unknown>[]
  }
}

interface ResultQueryEnvelope {
  code: number
  message?: string
  data?: ResultQueryBusinessData
}

async function applyDatabaseQuery(page: Page) {
  const applyBtn = page.locator('.result-database-query button').filter({ hasText: '应用' }).first()

  const responsePromise = page.waitForResponse(
    res => res.url().includes('/api/sql/result-query/page') && res.request().method() === 'POST',
    { timeout: 30000 }
  )

  await applyBtn.click()
  const response = await responsePromise
  const requestBody = JSON.parse(response.request().postData() || '{}')
  const responseBody = await response.json() as ResultQueryEnvelope

  expect(response.status(), 'result-query/page HTTP status').toBe(200)
  expect(responseBody.code, `result-query/page business response: ${responseBody.message || 'no message'}`).toBe(200)
  expect(responseBody.data?.supported, 'database filter must be supported by MySQL').toBe(true)
  expect(responseBody.data?.result?.success, responseBody.data?.result?.message || 'database filter SQL failed').toBe(true)
  expect(responseBody.data?.result?.sqlType).toBe('QUERY')
  return { requestBody, responseData: responseBody.data! }
}

function projectEmployeeRows(rows: Record<string, unknown>[]) {
  return rows.map(row => ({ id: Number(row.id), name: String(row.name) }))
}

async function readFinalEmployeeRows(page: Page) {
  const jsonView = page.locator('.result-json-view').first()
  if (!(await jsonView.isVisible().catch(() => false))) {
    const switcher = page.locator('.result-data-toolbar .view-switcher-btn').first()
    await expect(switcher).toBeVisible()
    await switcher.click()
    const option = page.locator('.el-dropdown-menu:visible .el-dropdown-menu__item').filter({ hasText: 'JSON' }).first()
    await expect(option).toBeVisible()
    await option.click()
  }
  await expect(jsonView).toBeVisible()
  const text = await jsonView.locator('.json-code').textContent()
  return projectEmployeeRows(JSON.parse(text || '[]') as Record<string, unknown>[])
}

async function assertFinalEmployeeRows(
  page: Page,
  responseData: ResultQueryBusinessData,
  expectedIds: number[],
  orderMatters = false,
) {
  const expected = expectedIds.map(id => ({ id, name: `Employee${id}` }))
  const responseRows = projectEmployeeRows(responseData.result?.data || [])
  const normalized = (rows: Array<{ id: number; name: string }>) => orderMatters
    ? rows
    : [...rows].sort((left, right) => left.id - right.id)

  expect(normalized(responseRows), 'business response rows').toEqual(normalized(expected))
  await expect.poll(() => readFinalEmployeeRows(page), {
    timeout: 10000,
    message: 'rendered result rows must exactly match the business response',
  }).toEqual(responseRows)
}

test.describe('工作台 - 服务端分页与数据库筛选验证', () => {
  test.slow()

  let ctx!: TestContext
  let envPrepared = false

  test.beforeAll(async ({ request }) => {
    await assertTargetDataSource(request)
    ctx = await prepareTestEnv(request)
    envPrepared = true
  })

  test.afterAll(async ({ request }) => {
    if (envPrepared) await cleanupTestEnv(request, ctx)
  })

  test.beforeEach(async ({ errorMonitor }) => {
    errorMonitor.allowRequestFailure(/\/api\/ai\/inline-complete(?:\?|$)/, /ERR_ABORTED|aborted/i)
  })

  test('单条件筛选 - 等于操作符 SQL 生成', async ({ page }) => {
    await openWorkbench(page, ctx)
    await setEditorSql(page, `SELECT * FROM \`${ctx.tableName}\``)
    await executeSql(page)
    await switchToDatabaseMode(page)

    await addDatabaseFilter(page, 'department', 'EQ', 'IT')
    const { requestBody, responseData } = await applyDatabaseQuery(page)
    const preview = await getSqlPreview(page)

    expect(preview).toContain('WHERE')
    expect(preview).toMatch(/`?department`?\s*=\s*\?/)
    expect(requestBody.filters).toHaveLength(1)
    expect(requestBody.filters[0].column).toBe('department')
    expect(requestBody.filters[0].operator).toBe('EQ')
    expect(requestBody.filters[0].value).toBe('IT')
    await assertFinalEmployeeRows(page, responseData, Array.from({ length: 20 }, (_, index) => (index + 1) * 5))
  })

  test('多条件 AND 逻辑 - SQL 生成验证', async ({ page }) => {
    await openWorkbench(page, ctx)
    await setEditorSql(page, `SELECT * FROM \`${ctx.tableName}\``)
    await executeSql(page)
    await switchToDatabaseMode(page)

    await addDatabaseFilter(page, 'department', 'EQ', 'IT')
    await addDatabaseFilter(page, 'status', 'EQ', 'active')
    const { requestBody, responseData } = await applyDatabaseQuery(page)
    const preview = await getSqlPreview(page)

    expect(preview).toContain('WHERE')
    expect(preview).toContain('AND')
    expect(preview).toMatch(/`?department`?\s*=\s*\?/)
    expect(preview).toMatch(/`?status`?\s*=\s*\?/)
    expect(requestBody.filters).toHaveLength(2)
    expect(requestBody.filters[0].conjunction).toBe('AND')
    expect(requestBody.filters[1].conjunction).toBe('AND')
    await assertFinalEmployeeRows(page, responseData, [15, 30, 45, 60, 75, 90])
  })

  test('多条件 OR 逻辑 - SQL 生成验证', async ({ page }) => {
    await openWorkbench(page, ctx)
    await setEditorSql(page, `SELECT * FROM \`${ctx.tableName}\``)
    await executeSql(page)
    await switchToDatabaseMode(page)

    await addDatabaseFilter(page, 'department', 'EQ', 'IT')
    await addDatabaseFilter(page, 'department', 'EQ', 'HR')

    const rules = page.locator('.result-database-rule')
    const secondRule = rules.nth(1)
    const conjunctionSelect = secondRule.locator('.rule-conjunction').first()
    await conjunctionSelect.click()
    await page.locator('.el-select-dropdown:visible .el-select-dropdown__item').filter({ hasText: 'OR' }).click()

    const { requestBody, responseData } = await applyDatabaseQuery(page)
    const preview = await getSqlPreview(page)

    expect(preview).toContain('WHERE')
    expect(preview).toContain('OR')
    expect(requestBody.filters).toHaveLength(2)
    expect(requestBody.filters[1].conjunction).toBe('OR')
    const expectedIds = Array.from({ length: 100 }, (_, index) => index + 1)
      .filter(id => id % 5 === 0 || id % 5 === 1)
    await assertFinalEmployeeRows(page, responseData, expectedIds)
  })

  test('BETWEEN 操作符 - 参数绑定验证', async ({ page }) => {
    await openWorkbench(page, ctx)
    await setEditorSql(page, `SELECT * FROM \`${ctx.tableName}\``)
    await executeSql(page)
    await switchToDatabaseMode(page)

    await addDatabaseFilter(page, 'age', 'BETWEEN', '25', '35')
    const { requestBody, responseData } = await applyDatabaseQuery(page)
    const preview = await getSqlPreview(page)

    expect(preview).toMatch(/`?age`?\s+BETWEEN\s+\?\s+AND\s+\?/)
    expect(requestBody.filters).toHaveLength(1)
    expect(requestBody.filters[0].operator).toBe('BETWEEN')
    expect(requestBody.filters[0].value).toBe('25')
    expect(requestBody.filters[0].endValue).toBe('35')
    const expectedIds = Array.from({ length: 100 }, (_, index) => index + 1)
      .filter(id => id % 40 >= 5 && id % 40 <= 15)
    await assertFinalEmployeeRows(page, responseData, expectedIds)
  })

  test('IN 操作符 - 多值参数绑定', async ({ page }) => {
    await openWorkbench(page, ctx)
    await setEditorSql(page, `SELECT * FROM \`${ctx.tableName}\``)
    await executeSql(page)
    await switchToDatabaseMode(page)

    await addDatabaseFilter(page, 'department', 'IN', 'IT,HR,Finance')
    const { requestBody, responseData } = await applyDatabaseQuery(page)
    const preview = await getSqlPreview(page)

    expect(preview).toMatch(/`?department`?\s+IN\s*\(/)
    expect(preview).toContain('?')
    expect(requestBody.filters).toHaveLength(1)
    expect(requestBody.filters[0].operator).toBe('IN')
    expect(requestBody.filters[0].values).toEqual(['IT', 'HR', 'Finance'])
    expect(requestBody.filters[0].value).toBeUndefined()
    const expectedIds = Array.from({ length: 100 }, (_, index) => index + 1)
      .filter(id => [0, 1, 2].includes(id % 5))
    await assertFinalEmployeeRows(page, responseData, expectedIds)
  })

  test('IS NULL 操作符 - 无参数验证', async ({ page }) => {
    await openWorkbench(page, ctx)
    await setEditorSql(page, `SELECT * FROM \`${ctx.tableName}\``)
    await executeSql(page)
    await switchToDatabaseMode(page)

    await addDatabaseFilter(page, 'name', 'IS_NULL')
    const { requestBody, responseData } = await applyDatabaseQuery(page)
    const preview = await getSqlPreview(page)

    expect(preview).toMatch(/`?name`?\s+IS\s+NULL/)
    expect(preview).not.toContain('= ?')
    expect(requestBody.filters).toHaveLength(1)
    expect(requestBody.filters[0].operator).toBe('IS_NULL')
    expect(requestBody.filters[0].value).toBeUndefined()
    await assertFinalEmployeeRows(page, responseData, [])
  })

  test('包含操作符 - 模糊查询', async ({ page }) => {
    await openWorkbench(page, ctx)
    await setEditorSql(page, `SELECT * FROM \`${ctx.tableName}\``)
    await executeSql(page)
    await switchToDatabaseMode(page)

    await addDatabaseFilter(page, 'name', 'CONTAINS', 'Employee1')
    const { requestBody, responseData } = await applyDatabaseQuery(page)
    const preview = await getSqlPreview(page)

    expect(preview).toMatch(/`?name`?\s+LIKE\s+\?/)
    expect(requestBody.filters).toHaveLength(1)
    expect(requestBody.filters[0].operator).toBe('CONTAINS')
    expect(requestBody.filters[0].value).toBe('Employee1')
    await assertFinalEmployeeRows(page, responseData, [1, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 100])
  })

  test('排序功能 - ORDER BY 生成', async ({ page }) => {
    await openWorkbench(page, ctx)
    await setEditorSql(page, `SELECT * FROM \`${ctx.tableName}\``)
    await executeSql(page)
    await switchToDatabaseMode(page)

    await addDatabaseSort(page, 'age', 'DESC')
    const { requestBody, responseData } = await applyDatabaseQuery(page)
    const preview = await getSqlPreview(page)

    expect(preview).toContain('ORDER BY')
    expect(preview).toMatch(/`?age`?\s+DESC/)
    expect(requestBody.sorts).toHaveLength(1)
    expect(requestBody.sorts[0].column).toBe('age')
    expect(requestBody.sorts[0].direction).toBe('DESC')
    await assertFinalEmployeeRows(page, responseData, Array.from({ length: 100 }, (_, index) => index + 1))
    const responseRows = responseData.result?.data || []
    expect(responseRows.map(row => Number(row.age))).toEqual(
      [...responseRows].map(row => Number(row.age)).sort((left, right) => right - left),
    )
  })

  test('筛选 + 排序组合 - 完整 SQL 生成', async ({ page }) => {
    await openWorkbench(page, ctx)
    await setEditorSql(page, `SELECT * FROM \`${ctx.tableName}\``)
    await executeSql(page)
    await switchToDatabaseMode(page)

    await addDatabaseFilter(page, 'department', 'EQ', 'IT')
    await addDatabaseFilter(page, 'age', 'GT', '30')
    await addDatabaseSort(page, 'salary', 'DESC')
    const { requestBody, responseData } = await applyDatabaseQuery(page)
    const preview = await getSqlPreview(page)

    expect(preview).toContain('WHERE')
    expect(preview).toContain('AND')
    expect(preview).toContain('ORDER BY')
    expect(preview).toMatch(/`?department`?\s*=\s*\?/)
    expect(preview).toMatch(/`?age`?\s*>\s*\?/)
    expect(preview).toMatch(/`?salary`?\s+DESC/)
    expect(requestBody.filters).toHaveLength(2)
    expect(requestBody.sorts).toHaveLength(1)
    await assertFinalEmployeeRows(page, responseData, [100, 95, 75, 70, 65, 60, 55, 35, 30, 25, 20, 15], true)
  })

  test('清空筛选与排序 - 验证重置', async ({ page }) => {
    await openWorkbench(page, ctx)
    await setEditorSql(page, `SELECT * FROM \`${ctx.tableName}\``)
    await executeSql(page)
    await switchToDatabaseMode(page)

    await addDatabaseFilter(page, 'department', 'EQ', 'IT')
    await addDatabaseSort(page, 'age', 'ASC')

    const clearBtn = page.locator('.result-database-query button').filter({ hasText: '清空' }).first()
    await clearBtn.click()

    const filterRules = page.locator('.result-database-rule').filter({ hasNotText: '排序' })
    const sortRules = page.locator('.result-database-rule').filter({ hasText: '排序' })
    await expect(filterRules).toHaveCount(0)
    await expect(sortRules).toHaveCount(0)
    await expect(page.locator('.result-query-preview')).toHaveCount(0)
  })

  test('SQL 预览与实际执行一致性验证', async ({ page }) => {
    await openWorkbench(page, ctx)
    await setEditorSql(page, `SELECT id, name, age, department FROM \`${ctx.tableName}\``)
    await executeSql(page)
    await switchToDatabaseMode(page)

    await addDatabaseFilter(page, 'department', 'EQ', 'IT')
    await addDatabaseFilter(page, 'age', 'BETWEEN', '25', '35')
    await addDatabaseSort(page, 'id', 'ASC')

    const { requestBody, responseData } = await applyDatabaseQuery(page)
    const preview = await getSqlPreview(page)

    expect(requestBody.filters).toHaveLength(2)
    expect(requestBody.filters[0].column).toBe('department')
    expect(requestBody.filters[0].operator).toBe('EQ')
    expect(requestBody.filters[0].value).toBe('IT')
    expect(requestBody.filters[1].column).toBe('age')
    expect(requestBody.filters[1].operator).toBe('BETWEEN')
    expect(requestBody.filters[1].value).toBe('25')
    expect(requestBody.filters[1].endValue).toBe('35')
    expect(requestBody.sorts).toHaveLength(1)
    expect(requestBody.sorts[0].column).toBe('id')
    expect(requestBody.sorts[0].direction).toBe('ASC')

    expect(preview).toMatch(/`?department`?\s*=\s*\?/)
    expect(preview).toMatch(/`?age`?\s+BETWEEN\s+\?\s+AND\s+\?/)
    expect(preview).toMatch(/ORDER BY[\s\S]*`?id`?\s+ASC/)
    await assertFinalEmployeeRows(page, responseData, [5, 10, 15, 45, 50, 55, 85, 90, 95], true)
  })
})
