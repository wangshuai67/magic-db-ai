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
import { getDatabaseByType } from '../config/databases'
import {
  apiCreateDataSource,
  apiDeleteDataSource,
  apiExecuteSql,
  apiGetSqlSafety,
  apiUpdateSqlSafety,
} from '../helpers/api-helpers'

const TEST_TAG = `[E2E-SERVER-PAGING-${Date.now()}]`

interface TestContext {
  dsId: number
  dsName: string
  dbName: string
  tableName: string
}

async function prepareTestEnv(request: APIRequestContext): Promise<TestContext> {
  const db = getDatabaseByType('MySQL')
  if (!db) throw new Error('MySQL config not found')

  const dsName = `${TEST_TAG}-MySQL`
  const dsId = await apiCreateDataSource(request, {
    name: dsName,
    dbType: db.dbType,
    host: db.host,
    port: db.port,
    databaseName: db.databaseName,
    username: db.username,
    password: db.password,
    url: db.url,
    driverClass: db.driverClass,
  })

  const tableName = `e2e_filter_test_${Date.now()}`

  await apiExecuteSql(request, {
    dataSourceId: dsId,
    databaseName: db.databaseName,
    sql: `DROP TABLE IF EXISTS \`${tableName}\``,
  })

  await apiExecuteSql(request, {
    dataSourceId: dsId,
    databaseName: db.databaseName,
    sql: `CREATE TABLE \`${tableName}\` (
      id INT PRIMARY KEY,
      name VARCHAR(50),
      age INT,
      salary DECIMAL(10,2),
      department VARCHAR(50),
      status VARCHAR(20),
      hire_date DATE
    )`,
  })

  // 插入测试数据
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

  await apiExecuteSql(request, {
    dataSourceId: dsId,
    databaseName: db.databaseName,
    sql: `INSERT INTO \`${tableName}\` (id, name, age, salary, department, status, hire_date) VALUES ${values.join(', ')}`,
  })

  return {
    dsId,
    dsName,
    dbName: db.databaseName,
    tableName,
  }
}

async function cleanupTestEnv(request: APIRequestContext, ctx: TestContext) {
  await apiExecuteSql(request, {
    dataSourceId: ctx.dsId,
    databaseName: ctx.dbName,
    sql: `DROP TABLE IF EXISTS \`${ctx.tableName}\``,
  }).catch(() => {})

  await apiDeleteDataSource(request, ctx.dsId).catch(() => {})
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
  // 切换到数据库筛选模式
  const queryModeSegment = page.locator('.result-query-mode').first()
  if (await queryModeSegment.isVisible().catch(() => false)) {
    const databaseOption = queryModeSegment.locator('label').filter({ hasText: '数据库' }).first()
    await databaseOption.click()
    await page.waitForTimeout(500)
  }
}

async function addDatabaseFilter(page: Page, column: string, operator: string, value?: string, endValue?: string) {
  const addFilterBtn = page.locator('.result-database-query button').filter({ hasText: '添加条件' }).first()
  await addFilterBtn.click()
  await page.waitForTimeout(300)

  // 获取最后一个筛选规则
  const rules = page.locator('.result-database-rule')
  const lastRule = rules.last()

  // 选择列
  const columnSelect = lastRule.locator('.rule-column').first()
  await columnSelect.click()
  await page.waitForTimeout(200)
  await page.locator('.el-select-dropdown__item').filter({ hasText: column }).first().click()
  await page.waitForTimeout(200)

  // 选择操作符
  const operatorSelect = lastRule.locator('.rule-operator').first()
  await operatorSelect.click()
  await page.waitForTimeout(200)
  await page.locator('.el-select-dropdown__item').filter({ hasText: operator }).first().click()
  await page.waitForTimeout(200)

  // 输入值
  if (value && !['IS_NULL', 'IS_NOT_NULL'].includes(operator)) {
    const valueInput = lastRule.locator('.rule-value').first()
    await valueInput.fill(value)
    await page.waitForTimeout(200)
  }

  // BETWEEN 需要输入结束值
  if (endValue && operator === 'BETWEEN') {
    const endValueInput = lastRule.locator('.rule-value').nth(1)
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
  await page.waitForTimeout(200)
  await page.locator('.el-select-dropdown__item').filter({ hasText: column }).first().click()
  await page.waitForTimeout(200)

  // 选择方向
  const directionSelect = lastSort.locator('.rule-operator').first()
  await directionSelect.click()
  await page.waitForTimeout(200)
  await page.locator('.el-select-dropdown__item').filter({ hasText: direction }).first().click()
  await page.waitForTimeout(200)
}

async function getSqlPreview(page: Page): Promise<string> {
  const previewBlock = page.locator('.result-query-preview pre').first()
  if (await previewBlock.isVisible().catch(() => false)) {
    return (await previewBlock.textContent()) || ''
  }
  return ''
}

async function applyDatabaseQuery(page: Page) {
  const applyBtn = page.locator('.result-database-query button').filter({ hasText: '应用' }).first()

  const responsePromise = page.waitForResponse(
    res => res.url().includes('/api/sql/result-query') && res.request().method() === 'POST',
    { timeout: 30000 }
  )

  await applyBtn.click()
  const response = await responsePromise

  const requestBody = JSON.parse(response.request().postData() || '{}')
  return { response, requestBody }
}

test.describe('工作台 - 服务端分页与数据库筛选验证', () => {
  test.slow()

  let ctx: TestContext
  let originalSafety: { guardEnabled: boolean; readOnlyDefault: boolean } | undefined

  test.beforeAll(async ({ request }) => {
    originalSafety = await apiGetSqlSafety(request)
    await apiUpdateSqlSafety(request, { guardEnabled: false, readOnlyDefault: false })
    ctx = await prepareTestEnv(request)
  })

  test.afterAll(async ({ request }) => {
    await cleanupTestEnv(request, ctx)
    if (originalSafety) await apiUpdateSqlSafety(request, originalSafety)
  })

  test('单条件筛选 - 等于操作符 SQL 生成', async ({ page }) => {
    await openWorkbench(page, ctx)
    await setEditorSql(page, `SELECT * FROM \`${ctx.tableName}\` LIMIT 1000`)
    await executeSql(page)
    await switchToDatabaseMode(page)

    // 添加筛选条件：department = 'IT'
    await addDatabaseFilter(page, 'department', '=', 'IT')

    // 获取 SQL 预览
    const preview = await getSqlPreview(page)
    expect(preview).toContain('WHERE')
    expect(preview).toMatch(/`?department`?\s*=\s*\?/)

    // 应用并验证请求参数
    const { requestBody } = await applyDatabaseQuery(page)

    expect(requestBody.filters).toHaveLength(1)
    expect(requestBody.filters[0].column).toBe('department')
    expect(requestBody.filters[0].operator).toBe('=')
    expect(requestBody.filters[0].value).toBe('IT')
  })

  test('多条件 AND 逻辑 - SQL 生成验证', async ({ page }) => {
    await openWorkbench(page, ctx)
    await setEditorSql(page, `SELECT * FROM \`${ctx.tableName}\` LIMIT 1000`)
    await executeSql(page)
    await switchToDatabaseMode(page)

    // 添加两个 AND 条件
    await addDatabaseFilter(page, 'department', '=', 'IT')
    await addDatabaseFilter(page, 'status', '=', 'active')

    const preview = await getSqlPreview(page)

    // 验证 SQL 包含 AND
    expect(preview).toContain('WHERE')
    expect(preview).toContain('AND')
    expect(preview).toMatch(/`?department`?\s*=\s*\?/)
    expect(preview).toMatch(/`?status`?\s*=\s*\?/)

    const { requestBody } = await applyDatabaseQuery(page)

    expect(requestBody.filters).toHaveLength(2)
    expect(requestBody.filters[0].conjunction).toBe('AND')
    expect(requestBody.filters[1].conjunction).toBe('AND')
  })

  test('多条件 OR 逻辑 - SQL 生成验证', async ({ page }) => {
    await openWorkbench(page, ctx)
    await setEditorSql(page, `SELECT * FROM \`${ctx.tableName}\` LIMIT 1000`)
    await executeSql(page)
    await switchToDatabaseMode(page)

    // 添加第一个条件
    await addDatabaseFilter(page, 'department', '=', 'IT')

    // 添加第二个条件并修改为 OR
    await addDatabaseFilter(page, 'department', '=', 'HR')

    // 修改第二个条件的连接词为 OR
    const rules = page.locator('.result-database-rule')
    const secondRule = rules.nth(1)
    const conjunctionSelect = secondRule.locator('.rule-conjunction').first()
    await conjunctionSelect.click()
    await page.waitForTimeout(200)
    await page.locator('.el-select-dropdown__item').filter({ hasText: 'OR' }).first().click()
    await page.waitForTimeout(300)

    const preview = await getSqlPreview(page)

    // 验证 SQL 包含 OR
    expect(preview).toContain('WHERE')
    expect(preview).toContain('OR')

    const { requestBody } = await applyDatabaseQuery(page)

    expect(requestBody.filters).toHaveLength(2)
    expect(requestBody.filters[1].conjunction).toBe('OR')
  })

  test('BETWEEN 操作符 - 参数绑定验证', async ({ page }) => {
    await openWorkbench(page, ctx)
    await setEditorSql(page, `SELECT * FROM \`${ctx.tableName}\` LIMIT 1000`)
    await executeSql(page)
    await switchToDatabaseMode(page)

    // 添加 BETWEEN 条件：age BETWEEN 25 AND 35
    await addDatabaseFilter(page, 'age', 'BETWEEN', '25', '35')

    const preview = await getSqlPreview(page)

    // 验证 SQL 包含 BETWEEN
    expect(preview).toMatch(/`?age`?\s+BETWEEN\s+\?\s+AND\s+\?/)

    const { requestBody } = await applyDatabaseQuery(page)

    expect(requestBody.filters).toHaveLength(1)
    expect(requestBody.filters[0].operator).toBe('BETWEEN')
    expect(requestBody.filters[0].value).toBe('25')
    expect(requestBody.filters[0].endValue).toBe('35')
  })

  test('IN 操作符 - 多值参数绑定', async ({ page }) => {
    await openWorkbench(page, ctx)
    await setEditorSql(page, `SELECT * FROM \`${ctx.tableName}\` LIMIT 1000`)
    await executeSql(page)
    await switchToDatabaseMode(page)

    // 添加 IN 条件：department IN ('IT', 'HR', 'Finance')
    await addDatabaseFilter(page, 'department', 'IN', 'IT,HR,Finance')

    const preview = await getSqlPreview(page)

    // 验证 SQL 包含 IN 和占位符
    expect(preview).toMatch(/`?department`?\s+IN\s*\(/)
    expect(preview).toContain('?')

    const { requestBody } = await applyDatabaseQuery(page)

    expect(requestBody.filters).toHaveLength(1)
    expect(requestBody.filters[0].operator).toBe('IN')
    expect(requestBody.filters[0].value).toBe('IT,HR,Finance')
  })

  test('IS NULL 操作符 - 无参数验证', async ({ page }) => {
    await openWorkbench(page, ctx)
    await setEditorSql(page, `SELECT * FROM \`${ctx.tableName}\` LIMIT 1000`)
    await executeSql(page)
    await switchToDatabaseMode(page)

    // 添加 IS NULL 条件
    await addDatabaseFilter(page, 'name', 'IS NULL')

    const preview = await getSqlPreview(page)

    // 验证 SQL 包含 IS NULL
    expect(preview).toMatch(/`?name`?\s+IS\s+NULL/)
    expect(preview).not.toContain('= ?')

    const { requestBody } = await applyDatabaseQuery(page)

    expect(requestBody.filters).toHaveLength(1)
    expect(requestBody.filters[0].operator).toBe('IS NULL')
    expect(requestBody.filters[0].value).toBeUndefined()
  })

  test('LIKE 操作符 - 模糊查询', async ({ page }) => {
    await openWorkbench(page, ctx)
    await setEditorSql(page, `SELECT * FROM \`${ctx.tableName}\` LIMIT 1000`)
    await executeSql(page)
    await switchToDatabaseMode(page)

    // 添加 LIKE 条件：name LIKE '%Employee1%'
    await addDatabaseFilter(page, 'name', 'LIKE', '%Employee1%')

    const preview = await getSqlPreview(page)

    // 验证 SQL 包含 LIKE
    expect(preview).toMatch(/`?name`?\s+LIKE\s+\?/)

    const { requestBody } = await applyDatabaseQuery(page)

    expect(requestBody.filters).toHaveLength(1)
    expect(requestBody.filters[0].operator).toBe('LIKE')
    expect(requestBody.filters[0].value).toBe('%Employee1%')
  })

  test('排序功能 - ORDER BY 生成', async ({ page }) => {
    await openWorkbench(page, ctx)
    await setEditorSql(page, `SELECT * FROM \`${ctx.tableName}\` LIMIT 1000`)
    await executeSql(page)
    await switchToDatabaseMode(page)

    // 添加排序：age DESC
    await addDatabaseSort(page, 'age', 'DESC')

    const preview = await getSqlPreview(page)

    // 验证 SQL 包含 ORDER BY
    expect(preview).toContain('ORDER BY')
    expect(preview).toMatch(/`?age`?\s+DESC/)

    const { requestBody } = await applyDatabaseQuery(page)

    expect(requestBody.sorts).toHaveLength(1)
    expect(requestBody.sorts[0].column).toBe('age')
    expect(requestBody.sorts[0].direction).toBe('DESC')
  })

  test('筛选 + 排序组合 - 完整 SQL 生成', async ({ page }) => {
    await openWorkbench(page, ctx)
    await setEditorSql(page, `SELECT * FROM \`${ctx.tableName}\` LIMIT 1000`)
    await executeSql(page)
    await switchToDatabaseMode(page)

    // 添加筛选和排序
    await addDatabaseFilter(page, 'department', '=', 'IT')
    await addDatabaseFilter(page, 'age', '>', '30')
    await addDatabaseSort(page, 'salary', 'DESC')

    const preview = await getSqlPreview(page)

    // 验证 SQL 结构完整
    expect(preview).toContain('WHERE')
    expect(preview).toContain('AND')
    expect(preview).toContain('ORDER BY')
    expect(preview).toMatch(/`?department`?\s*=\s*\?/)
    expect(preview).toMatch(/`?age`?\s*>\s*\?/)
    expect(preview).toMatch(/`?salary`?\s+DESC/)

    const { requestBody } = await applyDatabaseQuery(page)

    expect(requestBody.filters).toHaveLength(2)
    expect(requestBody.sorts).toHaveLength(1)
  })

  test('清空筛选与排序 - 验证重置', async ({ page }) => {
    await openWorkbench(page, ctx)
    await setEditorSql(page, `SELECT * FROM \`${ctx.tableName}\` LIMIT 1000`)
    await executeSql(page)
    await switchToDatabaseMode(page)

    // 添加筛选和排序
    await addDatabaseFilter(page, 'department', '=', 'IT')
    await addDatabaseSort(page, 'age', 'ASC')

    // 点击清空按钮
    const clearBtn = page.locator('.result-database-query button').filter({ hasText: '清空' }).first()
    await clearBtn.click()
    await page.waitForTimeout(500)

    // 验证筛选和排序都被清空
    const filterRules = page.locator('.result-database-rule').filter({ hasNotText: '排序' })
    const sortRules = page.locator('.result-database-rule').filter({ hasText: '排序' })

    expect(await filterRules.count()).toBe(0)
    expect(await sortRules.count()).toBe(0)

    const preview = await getSqlPreview(page)
    expect(preview).not.toContain('WHERE')
    expect(preview).not.toContain('ORDER BY')
  })

  test('SQL 预览与实际执行一致性验证', async ({ page }) => {
    await openWorkbench(page, ctx)
    await setEditorSql(page, `SELECT id, name, department FROM \`${ctx.tableName}\` LIMIT 1000`)
    await executeSql(page)
    await switchToDatabaseMode(page)

    // 添加复杂条件
    await addDatabaseFilter(page, 'department', '=', 'IT')
    await addDatabaseFilter(page, 'age', 'BETWEEN', '25', '35')
    await addDatabaseSort(page, 'id', 'ASC')

    // 获取预览 SQL
    const preview = await getSqlPreview(page)

    // 应用并捕获实际请求
    const { requestBody } = await applyDatabaseQuery(page)

    // 验证请求参数与预览 SQL 一致
    expect(requestBody.filters).toHaveLength(2)
    expect(requestBody.filters[0].column).toBe('department')
    expect(requestBody.filters[0].value).toBe('IT')
    expect(requestBody.filters[1].column).toBe('age')
    expect(requestBody.filters[1].operator).toBe('BETWEEN')
    expect(requestBody.filters[1].value).toBe('25')
    expect(requestBody.filters[1].endValue).toBe('35')

    expect(requestBody.sorts).toHaveLength(1)
    expect(requestBody.sorts[0].column).toBe('id')
    expect(requestBody.sorts[0].direction).toBe('ASC')

    // 验证预览 SQL 包含所有条件
    expect(preview).toMatch(/`?department`?\s*=\s*\?/)
    expect(preview).toMatch(/`?age`?\s+BETWEEN\s+\?\s+AND\s+\?/)
    expect(preview).toMatch(/ORDER BY\s+`?id`?\s+ASC/)
  })
})
