import fs from 'node:fs/promises'
import { test, expect, type Page, type Route } from '../fixtures/authenticated.fixture'
import { ensureAuthenticated } from '../helpers/ui-helpers'
import { fulfill } from '../helpers/tools-helpers'

const DATA_SOURCE = {
  id: 9007,
  name: 'E2E History MySQL',
  dbType: 'MySQL',
  databaseName: 'history_db',
}

const SUCCESS_SQL = "SELECT 'history-success-9007' AS marker"
const FAILED_SQL = 'SELECT * FROM missing_history_table_9007'

const records = [
  {
    id: 7001,
    dataSourceId: DATA_SOURCE.id,
    dataSourceName: DATA_SOURCE.name,
    databaseName: DATA_SOURCE.databaseName,
    sqlContent: SUCCESS_SQL,
    executionTime: 37,
    rowCount: 1,
    status: 1,
    createTime: '2026-08-04 09:30:00',
  },
  {
    id: 7002,
    dataSourceId: DATA_SOURCE.id,
    dataSourceName: DATA_SOURCE.name,
    databaseName: DATA_SOURCE.databaseName,
    sqlContent: FAILED_SQL,
    executionTime: 12,
    rowCount: 0,
    status: 0,
    errorMessage: 'Table missing_history_table_9007 does not exist',
    createTime: '2026-08-04 09:31:00',
  },
]

async function installHistoryMocks(page: Page) {
  const requests: URL[] = []
  await page.route(/\/api\/datasource\/list(?:\?|$)/, route => fulfill(route, [DATA_SOURCE]))
  await page.route(/\/api\/sql\/history\/search(?:\?|$)/, async route => {
    const url = new URL(route.request().url())
    requests.push(url)
    const keyword = url.searchParams.get('keyword')?.toLowerCase() || ''
    const status = url.searchParams.get('status')
    const filtered = records.filter(record => {
      if (keyword && !record.sqlContent.toLowerCase().includes(keyword)) return false
      if (status !== null && status !== '' && String(record.status) !== status) return false
      return true
    })
    await fulfill(route, {
      records: filtered,
      total: filtered.length,
      page: Number(url.searchParams.get('page') || 1),
      pageSize: Number(url.searchParams.get('pageSize') || 20),
    })
  })
  return requests
}

async function openHistoryFromNavigation(page: Page) {
  await page.goto('/')
  await ensureAuthenticated(page)
  const entry = page.getByRole('button', { name: '执行历史', exact: true })
  await expect(entry, '顶部“执行历史”入口必须存在').toBeVisible({ timeout: 20_000 })
  await entry.click()
  const dialog = page.locator('.sql-history-dialog:visible')
  await expect(dialog, '执行历史应从顶部入口以对话框打开').toBeVisible({ timeout: 15_000 })
  await expect(dialog.locator('.sql-history-page')).toBeVisible()
  return dialog
}

async function fulfillBusinessError(route: Route, message: string) {
  await route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ code: 500, message, data: null, success: false, timestamp: Date.now() }),
  })
}

test.describe('SQL 历史 - hermetic 用户旅程', () => {
  test('从导航查询历史，筛选 payload 与失败详情数据一致', async ({ page }) => {
    const requests = await installHistoryMocks(page)
    const dialog = await openHistoryFromNavigation(page)

    await expect(dialog.locator('.history-table .el-table__row')).toHaveCount(2)
    await expect(dialog).toContainText(SUCCESS_SQL)
    await expect(dialog).toContainText(FAILED_SQL)
    await expect(dialog).toContainText('共 2 条记录')
    expect(requests[0].searchParams.get('page')).toBe('1')
    expect(requests[0].searchParams.get('pageSize')).toBe('20')
    expect(requests[0].searchParams.get('startTime')).toBeTruthy()
    expect(requests[0].searchParams.get('endTime')).toBeTruthy()

    const keyword = dialog.getByPlaceholder('搜索 SQL 内容...')
    await expect(keyword, '历史搜索框必须存在').toBeVisible()
    await keyword.fill('missing_history_table_9007')
    const searchRequest = page.waitForRequest(request =>
      request.url().includes('/api/sql/history/search')
      && new URL(request.url()).searchParams.get('keyword') === 'missing_history_table_9007',
    )
    await dialog.getByRole('button', { name: '搜索', exact: true }).click()
    const request = await searchRequest
    const query = new URL(request.url()).searchParams
    expect(query.get('page')).toBe('1')
    expect(query.get('pageSize')).toBe('20')
    expect(query.get('keyword')).toBe('missing_history_table_9007')

    const failedRow = dialog.locator('.history-table .el-table__row').filter({ hasText: FAILED_SQL })
    await expect(failedRow).toHaveCount(1)
    await expect(failedRow).toContainText(DATA_SOURCE.name)
    await expect(failedRow).toContainText('失败')
    await expect(failedRow).toContainText('Table missing_history_table_9007 does not exist')
    await failedRow.click()
    const detail = page.getByRole('dialog', { name: 'SQL 详情' })
    await expect(detail).toContainText(FAILED_SQL)
    await expect(detail).toContainText('Table missing_history_table_9007 does not exist')
    await expect(detail).toContainText('12ms')
  })

  test('复制按钮把响应中的 SQL 写入系统剪贴板', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    await installHistoryMocks(page)
    const dialog = await openHistoryFromNavigation(page)

    const row = dialog.locator('.history-table .el-table__row').filter({ hasText: SUCCESS_SQL })
    await expect(row, '成功历史记录必须渲染').toBeVisible()
    const actions = row.locator('button')
    await expect(actions, '历史记录必须提供复制和工作台操作').toHaveCount(2)
    await actions.first().click()

    await expect(page.getByText('已复制到剪贴板')).toBeVisible()
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(SUCCESS_SQL)
  })

  test('JSON 导出文件包含当前响应的完整记录终态', async ({ page }) => {
    await installHistoryMocks(page)
    const dialog = await openHistoryFromNavigation(page)

    const exportButton = dialog.getByRole('button', { name: /导出/ })
    await expect(exportButton, '历史导出按钮必须存在').toBeVisible()
    await exportButton.click()
    const exportJson = page.getByRole('menuitem', { name: '导出 JSON' })
    await expect(exportJson, 'JSON 导出菜单项必须存在').toBeVisible()
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      exportJson.click(),
    ])

    expect(download.suggestedFilename()).toMatch(/^sql-history-\d+\.json$/)
    const path = await download.path()
    expect(path).toBeTruthy()
    const exported = JSON.parse(await fs.readFile(path!, 'utf8'))
    expect(exported).toEqual(records)
    await expect(page.getByText('已导出 JSON（2 条）')).toBeVisible()
  })

  test('历史查询业务失败会展示后端错误且不保留陈旧行', async ({ page }) => {
    await page.route(/\/api\/datasource\/list(?:\?|$)/, route => fulfill(route, [DATA_SOURCE]))
    await page.route(/\/api\/sql\/history\/search(?:\?|$)/, route =>
      fulfillBusinessError(route, '历史服务暂不可用：E2E-9007'))

    const dialog = await openHistoryFromNavigation(page)
    await expect(page.locator('.el-message__content').filter({ hasText: '历史服务暂不可用：E2E-9007' }).first()).toBeVisible()
    await expect(dialog.locator('.history-table .el-table__row')).toHaveCount(0)
    await expect(dialog.getByText('暂无执行历史记录')).toBeVisible()
  })
})
