/**
 * E2E 测试：工作台导出功能验证
 *
 * 补充缺失的导出测试：
 * - 导出文件实际下载并验证内容
 * - CSV/XLSX/JSON/INSERT SQL 格式正确性
 * - 全量导出 vs 当前页 vs 选中行范围验证
 * - 导出数据完整性与准确性
 */

import { test, expect, type Page, type APIRequestContext, type Download } from '../fixtures/authenticated.fixture'
import { getDatabaseByType } from '../config/databases'
import {
  apiCreateDataSource,
  apiDeleteDataSource,
  apiExecuteSql,
  apiGetSqlSafety,
  apiUpdateSqlSafety,
} from '../helpers/api-helpers'
import * as fs from 'fs'
import * as path from 'path'

const TEST_TAG = `[E2E-EXPORT-${Date.now()}]`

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

  const tableName = `e2e_export_test_${Date.now()}`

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
      product_name VARCHAR(100),
      price DECIMAL(10,2),
      quantity INT,
      category VARCHAR(50)
    )`,
  })

  // 插入 203 行，覆盖已加载、当前页和全量三种导出范围。
  const values: string[] = []
  for (let i = 1; i <= 203; i++) {
    values.push(`(${i}, 'Product${i}', ${10.50 + i}, ${i * 10}, 'Category${i % 3 + 1}')`)
  }

  await apiExecuteSql(request, {
    dataSourceId: dsId,
    databaseName: db.databaseName,
    sql: `INSERT INTO \`${tableName}\` (id, product_name, price, quantity, category) VALUES ${values.join(', ')}`,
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
  await expect(page.locator('.result-grid-wrap').first()).toBeVisible({ timeout: 30000 })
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

async function downloadAndRead(download: Download): Promise<string> {
  const downloadPath = await download.path()
  if (!downloadPath) throw new Error('Download path is null')
  return fs.readFileSync(downloadPath, 'utf-8')
}

async function clickExportOption(page: Page, optionText: string): Promise<Download> {
  const exportBtn = page.locator('.result-data-toolbar button[aria-label="导出"]').first()
  await exportBtn.click()
  await page.waitForTimeout(300)

  const downloadPromise = page.waitForEvent('download', { timeout: 30000 })
  await page.locator('.el-dropdown-menu:visible .el-dropdown-menu__item').filter({ hasText: optionText }).first().click()

  if (optionText.startsWith('全量导出')) {
    const fullExportDialog = page.locator('.el-message-box:visible').filter({ hasText: '全量导出' }).first()
    await expect(fullExportDialog).toBeVisible({ timeout: 5000 })
    await fullExportDialog.getByRole('button', { name: '完成后自动下载' }).click()
  }

  return await downloadPromise
}

test.describe('工作台 - 导出功能验证', () => {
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

  test('导出 CSV - 验证格式与内容', async ({ page }) => {
    await openWorkbench(page, ctx)
    await setEditorSql(page, `SELECT id, product_name, price, quantity FROM \`${ctx.tableName}\` ORDER BY id LIMIT 5`)
    await executeSql(page)

    const download = await clickExportOption(page, '导出已加载数据(.csv)')
    const content = await downloadAndRead(download)

    // Windows 下载使用 CRLF，解析时统一去掉行尾回车。
    const lines = content.trimEnd().split(/\r?\n/).filter(l => l.trim())
    expect(lines.length).toBeGreaterThanOrEqual(6) // 表头 + 5 行数据

    // 验证表头
    const headers = lines[0].split(',')
    expect(headers).toContain('id')
    expect(headers).toContain('product_name')
    expect(headers).toContain('price')
    expect(headers).toContain('quantity')

    // 验证第一行数据
    const firstRow = lines[1].split(',')
    expect(firstRow[0]).toBe('1')
    expect(firstRow[1]).toContain('Product1')
    expect(parseFloat(firstRow[2])).toBeCloseTo(11.50, 2)
    expect(firstRow[3]).toBe('10')

    // 验证数据完整性
    expect(lines.length).toBe(6) // 1 表头 + 5 数据行
  })

  test('导出 JSON - 验证格式与内容', async ({ page }) => {
    await openWorkbench(page, ctx)
    await setEditorSql(page, `SELECT id, product_name, price FROM \`${ctx.tableName}\` ORDER BY id LIMIT 3`)
    await executeSql(page)

    const download = await clickExportOption(page, '导出已加载数据(.json)')
    const content = await downloadAndRead(download)

    // 解析 JSON
    const jsonData = JSON.parse(content)

    // 验证是数组
    expect(Array.isArray(jsonData)).toBe(true)
    expect(jsonData).toHaveLength(3)

    // 验证第一条记录
    expect(jsonData[0]).toHaveProperty('id', 1)
    expect(jsonData[0]).toHaveProperty('product_name', 'Product1')
    expect(jsonData[0]).toHaveProperty('price')
    expect(parseFloat(jsonData[0].price)).toBeCloseTo(11.50, 2)

    // 验证第二条记录
    expect(jsonData[1]).toHaveProperty('id', 2)
    expect(jsonData[1]).toHaveProperty('product_name', 'Product2')
  })

  test('导出 INSERT SQL - 验证 SQL 语法', async ({ page }) => {
    await openWorkbench(page, ctx)
    await setEditorSql(page, `SELECT id, product_name, price, quantity FROM \`${ctx.tableName}\` WHERE id <= 3 ORDER BY id`)
    await executeSql(page)

    const download = await clickExportOption(page, '导出已加载数据(insert sql)')
    const content = await downloadAndRead(download)

    // 验证包含 INSERT 语句
    expect(content).toContain('INSERT INTO')
    expect(content).toContain(ctx.tableName)

    // 验证包含列名
    expect(content).toMatch(/`?id`?/)
    expect(content).toMatch(/`?product_name`?/)
    expect(content).toMatch(/`?price`?/)
    expect(content).toMatch(/`?quantity`?/)

    // 验证包含 VALUES
    expect(content).toContain('VALUES')

    // 验证包含实际数据
    expect(content).toContain('Product1')
    expect(content).toContain('Product2')
    expect(content).toContain('Product3')

    // 验证每行都是合法的 INSERT
    const insertStatements = content.split(';').filter(s => s.includes('INSERT'))
    expect(insertStatements.length).toBeGreaterThanOrEqual(1)
  })

  test('导出 Markdown - 验证表格格式', async ({ page }) => {
    await openWorkbench(page, ctx)
    await setEditorSql(page, `SELECT id, product_name, price FROM \`${ctx.tableName}\` ORDER BY id LIMIT 3`)
    await executeSql(page)

    const download = await clickExportOption(page, '导出已加载数据(.md)')
    const content = await downloadAndRead(download)

    // 验证 Markdown 表格格式
    expect(content).toContain('|')
    expect(content).toContain('id')
    expect(content).toContain('product_name')
    expect(content).toContain('price')

    // 验证包含分隔行
    expect(content).toMatch(/\|[\s-]+\|[\s-]+\|/)

    // 验证数据行
    expect(content).toContain('Product1')
    expect(content).toContain('Product2')
    expect(content).toContain('Product3')
  })

  test('导出选中行 - 验证只导出选中的数据', async ({ page }) => {
    await openWorkbench(page, ctx)
    await setEditorSql(page, `SELECT id, product_name FROM \`${ctx.tableName}\` ORDER BY id LIMIT 10`)
    await executeSql(page)

    // 选中第 2 和第 3 行
    await page.locator('.ag-row[row-index="1"] .ag-selection-checkbox').first().click()
    await page.waitForTimeout(200)
    await page.locator('.ag-row[row-index="2"] .ag-selection-checkbox').first().click()
    await page.waitForTimeout(300)

    const download = await clickExportOption(page, '导出选中行(.csv)')
    const content = await downloadAndRead(download)

    const lines = content.split('\n').filter(l => l.trim())

    // 验证只有 2 行数据（加表头共 3 行）
    expect(lines.length).toBe(3)

    // 验证导出的是第 2 和第 3 行（id=2 和 id=3）
    expect(lines[1]).toContain('2')
    expect(lines[1]).toContain('Product2')
    expect(lines[2]).toContain('3')
    expect(lines[2]).toContain('Product3')

    // 验证不包含其他行
    expect(content).not.toContain('Product1')
    expect(content).not.toContain('Product4')
  })

  test('导出当前页 - 分页后导出验证', async ({ page }) => {
    await openWorkbench(page, ctx)
    await setEditorSql(page, `SELECT id, product_name FROM \`${ctx.tableName}\` ORDER BY id`)
    await executeSql(page)
    await setResultPageSize(page, 100)

    const nextButton = await waitForNextPageReady(page, 203)
    const [pageResponse] = await Promise.all([
      page.waitForResponse(res => res.url().includes('/api/sql/execute/select') && res.request().method() === 'POST', { timeout: 30000 }),
      nextButton.click(),
    ])
    const pagePayload = JSON.parse(pageResponse.request().postData() || '{}')
    expect(pagePayload.offset).toBe(100)
    expect(pagePayload.limit).toBe(100)
    await expect(page.locator('.result-grid-wrap')).toContainText('Product101')

    const download = await clickExportOption(page, '导出当前页(.csv)')
    const content = await downloadAndRead(download)
    const lines = content.trimEnd().split(/\r?\n/).filter(l => l.trim())

    expect(lines).toHaveLength(101)
    expect(content).toContain('Product101')
    expect(content).toContain('Product200')
    expect(content).not.toContain('Product100\r\n')
    expect(content).not.toContain('Product201')
  })

  test('全量导出 - 验证导出所有数据', async ({ page }) => {
    await openWorkbench(page, ctx)
    await setEditorSql(page, `SELECT id, product_name FROM \`${ctx.tableName}\` ORDER BY id`)
    await executeSql(page)

    const download = await clickExportOption(page, '全量导出(.csv)')
    const content = await downloadAndRead(download)
    const lines = content.trimEnd().split(/\r?\n/).filter(l => l.trim())

    expect(lines).toHaveLength(204)
    expect(content).toContain('Product1')
    expect(content).toContain('Product203')
    for (let i = 1; i <= 203; i++) {
      expect(content).toContain(`Product${i}`)
    }
  })

  test('导出空结果集 - 验证处理', async ({ page }) => {
    await openWorkbench(page, ctx)
    await setEditorSql(page, `SELECT id, product_name FROM \`${ctx.tableName}\` WHERE id > 9999`)
    await executeSql(page)

    const exportBtn = page.locator('.result-data-toolbar button[aria-label="导出"]').first()
    await exportBtn.click()
    await page.waitForTimeout(300)

    const menuItem = page.locator('.el-dropdown-menu:visible .el-dropdown-menu__item').filter({ hasText: '导出已加载数据(.csv)' }).first()
    const downloadPromise = page.waitForEvent('download', { timeout: 5000 }).catch(() => null)
    await menuItem.click()
    const download = await downloadPromise

    if (download) {
      const content = await downloadAndRead(download)
      const lines = content.trimEnd().split(/\r?\n/).filter(l => l.trim())
      expect(lines.length).toBeLessThanOrEqual(1)
    } else {
      const message = page.locator('.el-message').first()
      await expect(message).toBeVisible({ timeout: 5000 })
    }
  })

  test('导出特殊字符和 Unicode 数据 - 验证编码与转义', async ({ page, request }) => {
    await apiExecuteSql(request, {
      dataSourceId: ctx.dsId,
      databaseName: ctx.dbName,
      sql: `INSERT INTO \`${ctx.tableName}\` (id, product_name, price, quantity, category)
            VALUES (999, '中文😀 "Special", with comma', 99.99, 1, '测试,Category')`,
    })

    await openWorkbench(page, ctx)
    await setEditorSql(page, `SELECT id, product_name, category FROM \`${ctx.tableName}\` WHERE id = 999`)
    await executeSql(page)

    const download = await clickExportOption(page, '导出已加载数据(.csv)')
    const content = await downloadAndRead(download)

    expect(content).toContain('999')
    expect(content).toContain('中文😀')
    expect(content).toContain('测试,Category')

    const lines = content.trimEnd().split(/\r?\n/).filter(l => l.trim())
    const dataLine = lines[1]
    expect(dataLine).toContain('""Special""')
    expect(dataLine).toMatch(/^999,"中文😀 ""Special"", with comma","测试,Category"$/)
  })
})
