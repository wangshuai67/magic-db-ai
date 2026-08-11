import { expect, test, type Page, type Route } from '../fixtures/authenticated.fixture'
import { closeToolDialogs, fulfill, installCommonToolMocks, openToolCard, openToolsPage } from '../helpers/tools-helpers'

async function fail(route: Route) {
  await route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ code: 500, message: 'monitor unavailable', data: null }) })
}

test.describe('服务器监控 - 刷新与故障恢复', () => {
  test('指标可刷新、进程可终止，断线后恢复无需重新打开工具', async ({ page }) => {
    await installCommonToolMocks(page)
    let mode: 'normal' | 'failed' | 'recovered' = 'normal'
    let processKilled = false
    let killCount = 0

    await page.route(/\/api\/monitoring\/status(?:\?|$)/, route => {
      if (mode === 'failed') return fail(route)
      const recovered = mode === 'recovered'
      return fulfill(route, {
        dbType: 'MySQL', host: '127.0.0.1', port: 3306, uptime: recovered ? '2h' : '1h',
        metrics: [
          { key: 'connections', label: '当前连接', value: recovered ? '8' : '5', unit: '个' },
          { key: 'qps', label: 'QPS', value: recovered ? '42' : '21', unit: '' },
        ],
      })
    })
    await page.route(/\/api\/monitoring\/process-list(?:\?|$)/, route => {
      if (mode === 'failed') return fail(route)
      return fulfill(route, processKilled ? [] : [{ id: '77', user: 'tester', host: 'localhost', db: 'test_db', command: 'Query', time: '3', state: 'running', info: 'SELECT SLEEP(30)' }])
    })
    await page.route(/\/api\/monitoring\/slow-queries(?:\?|$)/, route => mode === 'failed' ? fail(route) : fulfill(route, []))
    await page.route(/\/api\/monitoring\/variables(?:\?|$)/, route => mode === 'failed' ? fail(route) : fulfill(route, { max_connections: '200' }))
    await page.route(/\/api\/monitoring\/kill-process(?:\?|$)/, async route => {
      killCount += 1
      processKilled = true
      await fulfill(route, true)
    })

    await openToolsPage(page)
    await openToolCard(page, '服务器监控')
    const dialog = page.locator('.tool-form-dialog').filter({ hasText: '服务器监控' }).last()
    await expect(dialog).toBeVisible()

    try {
      await dialog.locator('.el-select').first().click()
      await page.locator('.el-select-dropdown__item:visible').filter({ hasText: 'E2E Mock MySQL' }).last().click()
      await expect(dialog.locator('.metrics-grid')).toContainText('当前连接')
      await expect(dialog.locator('.metrics-grid')).toContainText('5')
      await expect(dialog).toContainText('SELECT SLEEP(30)')

      await dialog.getByRole('button', { name: 'Kill' }).click()
      const popConfirm = page.locator('.el-popper:visible').filter({ hasText: '确认终止此数据库进程？' })
      await expect(popConfirm).toBeVisible()
      await popConfirm.getByRole('button', { name: '确定' }).click()
      await expect(dialog).not.toContainText('SELECT SLEEP(30)')
      expect(killCount).toBe(1)

      mode = 'failed'
      await dialog.getByRole('button', { name: '刷新全部' }).click()
      await expect(dialog).toContainText('monitor unavailable')

      mode = 'recovered'
      await dialog.getByRole('button', { name: '刷新全部' }).click()
      await expect(dialog.locator('.metrics-grid')).toContainText('8')
      await expect(dialog.locator('.metrics-grid')).toContainText('42')
      await expect(dialog).not.toContainText('monitor unavailable')
    } finally {
      await closeToolDialogs(page)
    }
  })
})
