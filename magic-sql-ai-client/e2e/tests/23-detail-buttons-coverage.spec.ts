import { test, expect, type Page } from '../fixtures/authenticated.fixture'
import { ensureAuthenticated } from '../helpers/ui-helpers'
import { fulfill, openToolsPage } from '../helpers/tools-helpers'

const HISTORY_DATA_SOURCE = {
  id: 9023,
  name: 'E2E Detail MySQL',
  dbType: 'MySQL',
  databaseName: 'detail_db_9023',
}
const HISTORY_SQL = "SELECT 'detail-open-workbench-9023' AS marker"

async function openHistoryFromNavigation(page: Page) {
  await page.goto('/')
  await ensureAuthenticated(page)
  const entry = page.getByRole('button', { name: '执行历史', exact: true })
  await expect(entry, '顶部执行历史入口必须存在').toBeVisible({ timeout: 20_000 })
  await entry.click()
  const dialog = page.locator('.sql-history-dialog:visible')
  await expect(dialog, '执行历史对话框必须打开').toBeVisible({ timeout: 15_000 })
  return dialog
}

async function openSettingsFromNavigation(page: Page) {
  await page.goto('/')
  await ensureAuthenticated(page)
  const entry = page.getByRole('button', { name: '设置', exact: true })
  await expect(entry, '顶部设置入口必须存在').toBeVisible({ timeout: 20_000 })
  await entry.click()
  const dialog = page.locator('.settings-dialog:visible, .el-dialog:visible').filter({ hasText: '设置' }).last()
  await expect(dialog, '设置对话框必须打开').toBeVisible({ timeout: 15_000 })
  return dialog
}

test.describe('细节按钮 - hermetic 用户终态', () => {
  test('历史行“在工作台打开”创建带响应 SQL 与连接上下文的工作台标签', async ({ page }) => {
    const historyRequests: URL[] = []
    await page.route(/\/api\/datasource\/list(?:\?|$)/, route => fulfill(route, [HISTORY_DATA_SOURCE]))
    await page.route(/\/api\/sql\/history\/search(?:\?|$)/, async route => {
      historyRequests.push(new URL(route.request().url()))
      await fulfill(route, {
        records: [{
          id: 2301,
          dataSourceId: HISTORY_DATA_SOURCE.id,
          dataSourceName: HISTORY_DATA_SOURCE.name,
          databaseName: HISTORY_DATA_SOURCE.databaseName,
          sqlContent: HISTORY_SQL,
          executionTime: 23,
          rowCount: 1,
          status: 1,
          createTime: '2026-08-04 23:01:00',
        }],
        total: 1,
        page: 1,
        pageSize: 20,
      })
    })

    const dialog = await openHistoryFromNavigation(page)
    const row = dialog.locator('.history-table .el-table__row').filter({ hasText: HISTORY_SQL })
    await expect(row, 'history response 的唯一 SQL 必须渲染').toBeVisible()
    await expect(row).toContainText(HISTORY_DATA_SOURCE.name)
    await expect(row).toContainText(HISTORY_DATA_SOURCE.databaseName)
    expect(historyRequests[0].searchParams.get('page')).toBe('1')
    expect(historyRequests[0].searchParams.get('pageSize')).toBe('20')

    const actions = row.locator('button')
    await expect(actions, '历史行必须同时存在复制和在工作台打开按钮').toHaveCount(2)
    await actions.nth(1).click()

    await expect(page).toHaveURL(/\/workspace/)
    const historyTabTitle = `历史 · ${HISTORY_SQL.slice(0, 20)}`
    const historyTab = page.locator('.el-tabs__item').filter({ hasText: historyTabTitle }).first()
    await expect(historyTab, '工作台标签必须包含 response SQL 的前 20 个字符').toBeVisible({ timeout: 15_000 })
    await expect(historyTab).toContainText(historyTabTitle)
    await expect(page.locator('.sql-monaco-host, .monaco-editor').first(), '工作台编辑器必须显示').toBeVisible({ timeout: 15_000 })
    await expect(page.locator('.sql-conn-select')).toContainText(HISTORY_DATA_SOURCE.name)
    await expect(page.locator('.sql-db-select')).toContainText(HISTORY_DATA_SOURCE.databaseName)
  })

  test('工具使用记录清空会发送 DELETE query、刷新列表并保持空终态', async ({ page }) => {
    let records = [{
      id: 2302,
      toolType: 'DATA_TRANSFER',
      dataSourceId: 9001,
      databaseName: 'test_db',
      targetDataSourceId: 9002,
      targetDatabaseName: 'archive_db_2302',
      status: 'success',
      duration: 223,
      resultSummary: JSON.stringify({ successTables: 2, totalRows: 23 }),
      createTime: '2026-08-04 23:02:00',
    }]
    const listQueries: URLSearchParams[] = []
    let deleteQuery: URLSearchParams | undefined

    await page.route(/\/api\/tool-records\/batch(?:\?|$)/, async route => {
      expect(route.request().method()).toBe('DELETE')
      deleteQuery = new URL(route.request().url()).searchParams
      records = []
      await fulfill(route, 1)
    })
    await page.route(/\/api\/tool-records(?:\?|$)/, async route => {
      expect(route.request().method()).toBe('GET')
      listQueries.push(new URL(route.request().url()).searchParams)
      await fulfill(route, { records, total: records.length, page: 1, pageSize: 20 })
    })

    await openToolsPage(page)
    const launcher = page.locator('.tool-launcher-dialog:visible')
    const usageEntry = launcher.getByRole('button', { name: '使用记录', exact: true })
    await expect(usageEntry, '插件市场“使用记录”入口必须存在').toBeVisible()
    await usageEntry.click()

    const dialog = page.locator('.tool-host-dialog:visible').filter({ hasText: '工具使用记录' }).last()
    await expect(dialog, '工具使用记录对话框必须打开').toBeVisible()
    const row = dialog.locator('.tool-usage-records .el-table__row')
    await expect(row).toHaveCount(1)
    await expect(row).toContainText('数据传输')
    await expect(row).toContainText('archive_db_2302')
    await expect(row).toContainText('成功 2 表')
    expect(listQueries[0].get('page')).toBe('1')
    expect(listQueries[0].get('pageSize')).toBe('20')

    const clear = dialog.getByRole('button', { name: '清空记录', exact: true })
    await expect(clear, '清空记录核心按钮必须存在').toBeEnabled()
    await clear.click()
    const confirm = page.getByRole('dialog', { name: '清空确认' })
    await expect(confirm).toContainText('此操作不可恢复')
    const deleteRequest = page.waitForRequest(request =>
      request.url().includes('/api/tool-records/batch') && request.method() === 'DELETE')
    await confirm.getByRole('button', { name: '确定', exact: true }).click()
    await deleteRequest

    expect(deleteQuery).toBeDefined()
    expect(deleteQuery!.get('toolType')).toBeNull()
    await expect(page.getByText('已清空')).toBeVisible()
    await expect.poll(() => listQueries.length).toBeGreaterThanOrEqual(2)
    await expect(row).toHaveCount(0)
    await expect(clear).toBeDisabled()
  })

  test('外观壁纸按钮写入 localStorage，关闭并重新打开后仍保持选中', async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('ui.wallpaper', 'none')
      localStorage.removeItem('ui.customWallpaper')
    })

    let dialog = await openSettingsFromNavigation(page)
    const appearance = dialog.locator('.settings-nav .nav-item').filter({ hasText: '外观' }).first()
    await expect(appearance, '设置外观入口必须存在').toBeVisible()
    await appearance.click()

    const aurora = dialog.locator('.wallpaper-dot:has(.wp-preview-aurora)').first()
    await expect(aurora, '极光壁纸核心控件必须存在').toBeVisible()
    await aurora.click()
    await expect(aurora).toHaveClass(/is-active/)
    await expect.poll(() => page.evaluate(() => localStorage.getItem('ui.wallpaper'))).toBe('aurora')
    await expect.poll(() => page.evaluate(() => document.documentElement.getAttribute('data-wallpaper'))).toBe('aurora')

    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    const settingsEntry = page.getByRole('button', { name: '设置', exact: true })
    await expect(settingsEntry, '关闭后顶部设置入口必须仍可用').toBeVisible()
    await settingsEntry.click()
    dialog = page.locator('.settings-dialog:visible, .el-dialog:visible').filter({ hasText: '设置' }).last()
    await expect(dialog, '重新打开设置后必须恢复已持久化状态').toBeVisible()
    await dialog.locator('.settings-nav .nav-item').filter({ hasText: '外观' }).first().click()
    const persistedAurora = dialog.locator('.wallpaper-dot:has(.wp-preview-aurora)').first()
    await expect(persistedAurora).toHaveClass(/is-active/)
    expect(await page.evaluate(() => localStorage.getItem('ui.wallpaper'))).toBe('aurora')
  })
})
