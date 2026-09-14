/**
 * E2E 测试：工作台数据正确性验证
 *
 * 补充缺失的数据验证测试：
 * - SQL 执行结果数据内容验证
 * - 分页数据完整性（翻页后数据变化）
 * - 排序结果正确性（升序/降序检查）
 * - 筛选结果准确性（过滤后数据匹配条件）
 * - 服务端分页参数传递验证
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

const TEST_TAG = `[E2E-DATA-CORRECTNESS-${Date.now()}]`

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

  const tableName = `e2e_data_test_${Date.now()}`

  // 创建测试表
  await apiExecuteSql(request, {
    dataSourceId: dsId,
    databaseName: db.databaseName,
    sql: `DROP TABLE IF EXISTS \`${tableName}\``,
  })

  await apiExecuteSql(request, {
    dataSourceId: dsId,
    databaseName: db.databaseName,
    sql: `CREATE TABLE \`${tableName}\` (
      id INT PRIMARY KEY AUTO_INCREMENT,
      name VARCHAR(50) NOT NULL,
      age INT,
      score DECIMAL(5,2),
      status VARCHAR(20),
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )`,
  })

  // 插入 203 行，覆盖两个完整分页和不足一页的尾页。
  const values: string[] = []
  for (let i = 1; i <= 203; i++) {
    values.push(`('User${i}', ${20 + (i % 50)}, ${50 + (i % 50)}, '${i % 2 === 0 ? 'active' : 'inactive'}')`)
  }

  await apiExecuteSql(request, {
    dataSourceId: dsId,
    databaseName: db.databaseName,
    sql: `INSERT INTO \`${tableName}\` (name, age, score, status) VALUES ${values.join(', ')}`,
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

  // 选择数据库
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
  const [response] = await Promise.all([
    page.waitForResponse(res => res.url().includes('/api/sql/execute') && res.request().method() === 'POST', { timeout: 30000 }),
    page.locator('.sql-action-btn.sql-ico-run').first().click(),
  ])

  expect(response.status()).toBe(200)
  const json = await response.json()
  expect(json.code).toBe(200)

  await expect(page.locator('.result-grid-wrap').first()).toBeVisible({ timeout: 30000 })
  return json.data
}

async function setResultPageSize(page: Page, pageSize: number) {
  const select = page.locator('.result-page-size').first()
  await select.click()
  const option = page.locator('.el-select-dropdown__item').filter({ hasText: `${pageSize}/页` }).last()
  await expect(option).toBeVisible({ timeout: 10000 })
  await option.click()
  await expect(select).toContainText(`${pageSize}/页`, { timeout: 10000 })
}

async function waitForNextPageReady(page: Page, expectedTotal: number) {
  await expect(page.locator('.result-grid-wrap').first()).toBeVisible({ timeout: 30000 })
  await expect(page.locator('.result-pager-total').first()).toContainText(String(expectedTotal), { timeout: 30000 })
  const nextButton = page.locator('.result-data-pager button.btn-next').first()
  await expect(nextButton).toBeEnabled({ timeout: 30000 })
  return nextButton
}

async function getCellValue(page: Page, rowIndex: number, colId: string): Promise<string> {
  const cell = page.locator(`.result-grid-wrap .ag-row[row-index="${rowIndex}"] .ag-cell[col-id="${colId}"]`).first()
  await expect(cell).toBeVisible({ timeout: 5000 })
  return (await cell.textContent()) || ''
}

async function getAllVisibleRowsData(page: Page, columns: string[]): Promise<Record<string, string>[]> {
  const rows: Record<string, string>[] = []
  const renderedRows = page.locator('.result-grid-wrap .ag-center-cols-container .ag-row')
  const rowCount = await renderedRows.count()

  for (let i = 0; i < rowCount; i++) {
    const renderedRow = renderedRows.nth(i)
    const row: Record<string, string> = {}
    for (const col of columns) {
      row[col] = (await renderedRow.locator(`.ag-cell[col-id="${col}"]`).textContent()) || ''
    }
    rows.push(row)
  }

  return rows
}

test.describe('工作台 - 数据正确性验证', () => {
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

  test('SQL 执行结果数据内容验证', async ({ page }) => {
    await openWorkbench(page, ctx)

    // 执行精确查询
    await setEditorSql(page, `SELECT id, name, age, score, status FROM \`${ctx.tableName}\` WHERE id IN (1, 2, 3) ORDER BY id`)
    await executeSql(page)

    // 验证第一行数据
    expect(await getCellValue(page, 0, 'id')).toBe('1')
    expect(await getCellValue(page, 0, 'name')).toBe('User1')
    expect(await getCellValue(page, 0, 'age')).toBe('21')
    expect(await getCellValue(page, 0, 'status')).toBe('inactive')

    // 验证第二行数据
    expect(await getCellValue(page, 1, 'id')).toBe('2')
    expect(await getCellValue(page, 1, 'name')).toBe('User2')
    expect(await getCellValue(page, 1, 'status')).toBe('active')

    // 验证第三行数据
    expect(await getCellValue(page, 2, 'id')).toBe('3')
    expect(await getCellValue(page, 2, 'name')).toBe('User3')
  })

  test('分页数据完整性验证 - 翻页后数据变化', async ({ page }) => {
    await openWorkbench(page, ctx)

    await setEditorSql(page, `SELECT id, name FROM \`${ctx.tableName}\` ORDER BY id`)
    await executeSql(page)
    await setResultPageSize(page, 100)

    // 测试固定每页 100 条，记录第 1 页的前 3 行数据
    const page1Row1 = await getCellValue(page, 0, 'id')
    const page1Row2 = await getCellValue(page, 1, 'id')
    const page1Row3 = await getCellValue(page, 2, 'id')

    expect(page1Row1).toBe('1')
    expect(page1Row2).toBe('2')
    expect(page1Row3).toBe('3')

    // 总数请求异步完成后，下一页按钮才会从 disabled 变为可用。
    const nextButton = await waitForNextPageReady(page, 203)

    // 切换到第 2 页，并确认请求了 offset=100 的下一页。
    const [pageResponse] = await Promise.all([
      page.waitForResponse(res => res.url().includes('/api/sql/execute/select') && res.request().method() === 'POST', { timeout: 30000 }),
      nextButton.click(),
    ])
    const pagePayload = JSON.parse(pageResponse.request().postData() || '{}')
    expect(pagePayload.offset).toBe(100)
    expect(pagePayload.limit).toBe(100)

    const page2Row1 = await getCellValue(page, 0, 'id')
    expect(page2Row1).toBe('101')
  })

  test('排序结果正确性验证 - 升序降序', async ({ page }) => {
    await openWorkbench(page, ctx)

    await setEditorSql(page, `SELECT id, name, age FROM \`${ctx.tableName}\` LIMIT 20`)
    await executeSql(page)

    // 点击 age 列头进行升序排序
    const ageHeader = page.locator('.ag-header-cell[col-id="age"]').first()
    await ageHeader.click()
    await page.waitForTimeout(500)

    // 获取前 5 行的 age 值
    const ages1 = []
    for (let i = 0; i < 5; i++) {
      ages1.push(parseInt(await getCellValue(page, i, 'age')))
    }

    // 验证升序
    for (let i = 1; i < ages1.length; i++) {
      expect(ages1[i]).toBeGreaterThanOrEqual(ages1[i - 1])
    }

    // 再次点击切换为降序
    await ageHeader.click()
    await page.waitForTimeout(500)

    // 获取前 5 行的 age 值
    const ages2 = []
    for (let i = 0; i < 5; i++) {
      ages2.push(parseInt(await getCellValue(page, i, 'age')))
    }

    // 验证降序
    for (let i = 1; i < ages2.length; i++) {
      expect(ages2[i]).toBeLessThanOrEqual(ages2[i - 1])
    }
  })

  test('筛选结果准确性验证', async ({ page }) => {
    await openWorkbench(page, ctx)

    await setEditorSql(page, `SELECT id, name, status FROM \`${ctx.tableName}\` LIMIT 50`)
    await executeSql(page)

    // 使用不会同时命中 active 的关键词，验证客户端筛选后的实际渲染行。
    const filterInput = page.locator('.result-filter input[type="text"]').first()
    await filterInput.fill('inactive')
    await page.waitForTimeout(800)

    const visibleRows = await getAllVisibleRowsData(page, ['id', 'name', 'status'])
    expect(visibleRows.length).toBeGreaterThan(0)
    for (const row of visibleRows) {
      expect(row.status.toLowerCase()).toBe('inactive')
    }

    // 清空筛选
    await filterInput.clear()
    await page.waitForTimeout(500)

    // 验证行数恢复
    const allRows = await page.locator('.result-grid-wrap .ag-row').count()
    expect(allRows).toBeGreaterThan(visibleRows.length)
  })

  test('服务端分页参数传递验证', async ({ page, request }) => {
    await openWorkbench(page, ctx)

    // 执行大数据量查询触发服务端分页
    await setEditorSql(page, `SELECT id, name FROM \`${ctx.tableName}\``)

    // 捕获请求参数
    const responsePromise = page.waitForResponse(res =>
      res.url().includes('/api/sql/execute') &&
      res.request().method() === 'POST',
      { timeout: 30000 }
    )

    await page.locator('.sql-action-btn.sql-ico-run').first().click()
    const response = await responsePromise

    const requestBody = JSON.parse(response.request().postData() || '{}')

    // 验证分页参数存在
    expect(requestBody).toHaveProperty('offset')
    expect(requestBody).toHaveProperty('limit')
    expect(typeof requestBody.offset).toBe('number')
    expect(typeof requestBody.limit).toBe('number')
    expect(requestBody.offset).toBeGreaterThanOrEqual(0)
    expect(requestBody.limit).toBeGreaterThan(0)

    await setResultPageSize(page, 100)
    const nextButton = await waitForNextPageReady(page, 203)

    // 切换到下一页并验证 offset 变化
    const response2Promise = page.waitForResponse(res =>
      res.url().includes('/api/sql/execute') &&
      res.request().method() === 'POST',
      { timeout: 30000 }
    )
    await nextButton.click()

    const response2 = await response2Promise
    const requestBody2 = JSON.parse(response2.request().postData() || '{}')

    // 验证 offset 增加了
    expect(requestBody2.offset).toBeGreaterThan(requestBody.offset)
  })

  test('NULL 值和空字符串显示正确性', async ({ page, request }) => {
    // 插入包含 NULL 和空字符串的测试数据
    await apiExecuteSql(request, {
      dataSourceId: ctx.dsId,
      databaseName: ctx.dbName,
      sql: `INSERT INTO \`${ctx.tableName}\` (name, age, score, status) VALUES ('TestNull', NULL, NULL, '')`,
    })

    await openWorkbench(page, ctx)
    await setEditorSql(page, `SELECT id, name, age, score, status FROM \`${ctx.tableName}\` WHERE name = 'TestNull'`)
    await executeSql(page)

    // 验证 NULL 显示
    const ageCell = page.locator('.ag-row[row-index="0"] .ag-cell[col-id="age"]').first()
    await expect(ageCell).toContainText('NULL')

    const scoreCell = page.locator('.ag-row[row-index="0"] .ag-cell[col-id="score"]').first()
    await expect(scoreCell).toContainText('NULL')

    // 验证空字符串显示
    const statusCell = page.locator('.ag-row[row-index="0"] .ag-cell[col-id="status"]').first()
    await expect(statusCell).toContainText('(empty)')
  })
})
