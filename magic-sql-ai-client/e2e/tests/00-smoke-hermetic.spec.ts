import {
  expect,
  test,
  type Page,
  type Route,
} from '../fixtures/authenticated.fixture'

function envelope(data: unknown, code = 200, message = 'success') {
  return {
    code,
    message,
    data,
    timestamp: 1788134400000,
  }
}

async function fulfillJson(route: Route, data: unknown) {
  await route.fulfill({
    status: 200,
    contentType: 'application/json; charset=utf-8',
    body: JSON.stringify(envelope(data)),
  })
}

async function mockAppApi(page: Page, unexpectedRequests: string[]) {
  await page.route(/^https?:\/\/[^/]+\/api(?:\/|$)/, async route => {
    const request = route.request()
    const url = new URL(request.url())
    const method = request.method()
    const key = `${method} ${url.pathname}${url.search}`

    if (method === 'GET' && url.pathname === '/api/users/bootstrap') {
      await fulfillJson(route, {
        initialized: true,
        hasPassword: true,
        username: 'hermetic-smoke',
        displayName: 'Hermetic Smoke',
        workspace: { id: 1, name: 'Hermetic 工作区', type: 'local', memberCount: 1 },
      })
      return
    }
    if (method === 'GET' && url.pathname === '/api/users/me') {
      await fulfillJson(route, {
        user: {
          id: 1,
          tenantId: 1,
          username: 'hermetic-smoke',
          displayName: 'Hermetic Smoke',
          role: 'owner',
          hasPassword: true,
        },
        workspace: { id: 1, name: 'Hermetic 工作区', type: 'local', memberCount: 1 },
      })
      return
    }
    if (method === 'GET' && url.pathname === '/api/settings'
      && (url.searchParams.get('key') === 'global' || url.searchParams.get('key') === 'shortcuts')) {
      await fulfillJson(route, '{}')
      return
    }
    if (method === 'GET' && url.pathname === '/api/network-proxy/config') {
      await fulfillJson(route, { mode: 'SYSTEM' })
      return
    }
    if (method === 'GET'
      && (url.pathname === '/api/system-proxy/detect' || url.pathname === '/api/network-proxy/effective')) {
      await fulfillJson(route, {
        detected: false,
        host: null,
        port: null,
        type: null,
        source: 'hermetic',
        raw: null,
      })
      return
    }
    if (method === 'GET' && url.pathname === '/api/system/instance') {
      await fulfillJson(route, { instanceId: 'hermetic-smoke', mode: 'local' })
      return
    }
    if (method === 'GET' && [
      '/api/datasource/list',
      '/api/db-types',
      '/api/db-types/capabilities',
      '/api/drivers',
      '/api/drivers/download-tasks',
      '/api/import/tasks',
      '/api/plugins/tools/catalog',
      '/api/saved-queries',
    ].includes(url.pathname)) {
      await fulfillJson(route, [])
      return
    }

    unexpectedRequests.push(key)
    await route.fulfill({
      status: 501,
      contentType: 'application/json; charset=utf-8',
      body: JSON.stringify(envelope(null, 501, `未声明的 smoke API：${key}`)),
    })
  })
}

function topMenu(page: Page, label: string) {
  return page.locator('.menu-btn').filter({ has: page.locator('.menu-label', { hasText: label }) }).first()
}

test('hermetic smoke 覆盖工作台、顶部入口、驱动中心和路由回退', async ({ page }) => {
  const unexpectedRequests: string[] = []
  await mockAppApi(page, unexpectedRequests)

  await page.goto('/')
  await expect(page).toHaveURL(/\/workspace$/)
  await expect(page.locator('.workbench-main')).toBeVisible()

  const dialogs = [
    { label: '连接中心', selector: '.connections-dialog', title: '连接中心' },
    { label: '插件市场', selector: '.tool-launcher-dialog', title: '插件市场' },
    { label: '设置', selector: '.settings-dialog', title: '设置' },
  ]
  for (const dialog of dialogs) {
    await topMenu(page, dialog.label).click()
    const surface = page.locator(dialog.selector)
    await expect(surface).toBeVisible()
    await expect(surface.locator('.el-dialog__title')).toContainText(dialog.title)
    await page.keyboard.press('Escape')
    await expect(surface).toBeHidden()
  }

  await topMenu(page, '驱动中心').click()
  await expect(page).toHaveURL(/\/driver-center$/)
  await expect(page.locator('.driver-center-page')).toBeVisible()
  await expect(page.locator('.driver-list-panel')).toBeVisible()

  await page.goto('/route-that-does-not-exist')
  await expect(page).toHaveURL(/\/workspace$/)
  await expect(page.locator('.workbench-main')).toBeVisible()

  await page.waitForTimeout(250)
  expect(unexpectedRequests).toEqual([])
})
