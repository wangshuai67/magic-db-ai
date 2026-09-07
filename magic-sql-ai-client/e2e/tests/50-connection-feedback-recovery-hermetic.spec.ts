import { expect, test, type Page, type Route } from '@playwright/test'
import { dismissConnectionTestFeedback } from '../helpers/connection-test-feedback'

const DATA_SOURCES = [
  { id: 101, name: 'Hermetic MySQL Failure', dbType: 'MySQL', host: '127.0.0.1', port: 3306, databaseName: 'first_db' },
  { id: 102, name: 'Hermetic PostgreSQL Success', dbType: 'PostgreSQL', host: '127.0.0.1', port: 5432, databaseName: 'second_db' },
]

function envelope(data: unknown, code = 200, message = 'success') {
  return { code, message, data, success: code === 200, timestamp: 1787788800000, traceId: 'connection-feedback-e2e' }
}

async function json(route: Route, data: unknown, code = 200, message = 'success') {
  await route.fulfill({
    status: 200,
    headers: { 'x-trace-id': 'connection-feedback-e2e' },
    contentType: 'application/json; charset=utf-8',
    body: JSON.stringify(envelope(data, code, message)),
  })
}

async function mockApi(page: Page, testedIds: number[], unexpected: string[]) {
  await page.addInitScript(() => {
    sessionStorage.setItem('session.localUnlocked', '1')
    localStorage.setItem('magicdb.release.lastCheckAt', String(Date.now()))
  })

  await page.route(/^https?:\/\/[^/]+\/api(?:\/|$)/, async route => {
    const request = route.request()
    const url = new URL(request.url())
    const method = request.method()
    const key = `${method} ${url.pathname}${url.search}`

    if (key === 'GET /api/users/bootstrap') return json(route, { initialized: true, hasPassword: true, username: 'feedback-e2e', displayName: 'Feedback E2E', workspace: { id: 1, name: '本地工作区', type: 'local', memberCount: 1 } })
    if (key === 'GET /api/users/me') return json(route, { user: { id: 1, tenantId: 1, username: 'feedback-e2e', displayName: 'Feedback E2E', role: 'owner', hasPassword: true }, workspace: { id: 1, name: '本地工作区', type: 'local', memberCount: 1 } })
    if ((method === 'GET' || method === 'PUT') && url.pathname === '/api/settings' && (url.search === '?key=global' || url.search === '?key=shortcuts')) return json(route, '{}')
    if (key === 'GET /api/db-types/capabilities') return json(route, [])
    if (key === 'GET /api/datasource/list') return json(route, DATA_SOURCES)
    if (key === 'GET /api/db-types') {
      return json(route, [
        { name: 'MYSQL', displayName: 'MySQL', driverClass: 'com.mysql.cj.jdbc.Driver' },
        { name: 'POSTGRESQL', displayName: 'PostgreSQL', driverClass: 'org.postgresql.Driver' },
      ])
    }
    if (key === 'GET /api/drivers') {
      return json(route, [
        { id: 'mysql', name: 'MySQL', disabled: false, availability: 'BUILT_IN', distribution: 'BUNDLED', runtimeKind: 'JDBC', registryManaged: true, driverClass: 'com.mysql.cj.jdbc.Driver', libraries: [] },
        { id: 'postgresql', name: 'PostgreSQL', disabled: false, availability: 'BUILT_IN', distribution: 'BUNDLED', runtimeKind: 'JDBC', registryManaged: true, driverClass: 'org.postgresql.Driver', libraries: [] },
      ])
    }
    if (key === 'POST /api/datasource/101/test') {
      testedIds.push(101)
      return json(route, false, 503, '第一类型模拟连接失败')
    }
    if (key === 'POST /api/datasource/102/test') {
      testedIds.push(102)
      return json(route, true)
    }
    if (key === 'POST /api/ai/explain-sql') return json(route, '模拟诊断结果')
    if (method === 'GET' && (
      url.pathname === '/api/plugins/tools/catalog'
      || url.pathname === '/api/ssh-profiles'
      || url.pathname === '/api/notifications'
      || url.pathname === '/api/import/tasks'
      || url.pathname === '/api/drivers/download-tasks'
    )) return json(route, [])
    if (key === 'GET /api/system/instance') return json(route, { instanceId: 'connection-feedback-e2e', mode: 'local' })

    unexpected.push(key)
    await route.fulfill({ status: 501, contentType: 'application/json', body: JSON.stringify(envelope(null, 501, `未声明的连接反馈回归 API：${key}`)) })
  })
}

test('首个类型失败反馈清理后仍记录失败并允许第二类型发出请求', async ({ page }) => {
  const testedIds: number[] = []
  const failures: string[] = []
  const unexpected: string[] = []
  await mockApi(page, testedIds, unexpected)
  await page.goto('/connections')

  const firstRow = page.locator('.el-table__row').filter({ hasText: DATA_SOURCES[0].name }).first()
  const secondRow = page.locator('.el-table__row').filter({ hasText: DATA_SOURCES[1].name }).first()
  await expect(firstRow).toBeVisible()
  await expect(secondRow).toBeVisible()

  const firstResponsePromise = page.waitForResponse(response =>
    response.request().method() === 'POST' && response.url().includes('/api/datasource/101/test'))
  await firstRow.getByTestId('row-test').click()
  const firstBody = await (await firstResponsePromise).json()
  if (firstBody?.code !== 200 || firstBody?.data !== true) {
    failures.push(`MySQL: code=${firstBody?.code ?? 'null'} result=${String(firstBody?.data)}`)
  }

  await dismissConnectionTestFeedback(page, { diagnosis: true, notification: true })
  expect(failures).toEqual(['MySQL: code=503 result=false'])
  await expect(page.locator('.ai-conn-dialog:visible')).toHaveCount(0)
  await expect(page.locator('.el-notification:visible')).toHaveCount(0)

  const secondRequestPromise = page.waitForRequest(request =>
    request.method() === 'POST' && request.url().includes('/api/datasource/102/test'))
  await secondRow.getByTestId('row-test').click()
  await secondRequestPromise
  await expect(secondRow.locator('.status-pill')).toHaveAttribute('data-status', 'online')
  await dismissConnectionTestFeedback(page, { notification: true })

  expect(testedIds).toEqual([101, 102])
  expect(failures).toEqual(['MySQL: code=503 result=false'])
  expect(unexpected).toEqual([])
})
