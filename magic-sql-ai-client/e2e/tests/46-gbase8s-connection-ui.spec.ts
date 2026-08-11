import { expect, test, type Route } from '@playwright/test'

const expectedUrl = 'jdbc:gbasedbt-sqli://127.0.0.1:9088/magic_test:GBASEDBTSERVER=gbase01;DB_LOCALE=zh_CN.utf8;'

function envelope(data: unknown, code = 200, message = 'success') {
  return { code, message, data, success: code === 200, timestamp: 1785926400000, traceId: 'gbase8s-ui-e2e' }
}

async function json(route: Route, data: unknown) {
  await route.fulfill({ status: 200, contentType: 'application/json; charset=utf-8', body: JSON.stringify(envelope(data)) })
}

test('GBase8s 从 UI 默认值、驱动属性、JDBC 预览到保存 payload 保持一致', async ({ page }, testInfo) => {
  let savedPayload: Record<string, unknown> | null = null
  let savedRows: Record<string, unknown>[] = []
  const unexpected: string[] = []

  await page.addInitScript(() => {
    sessionStorage.setItem('session.localUnlocked', '1')
    localStorage.setItem('magicdb.release.lastCheckAt', String(Date.now()))
  })

  await page.route(/^https?:\/\/[^/]+\/api(?:\/|$)/, async route => {
    const request = route.request()
    const url = new URL(request.url())
    const method = request.method()
    const key = `${method} ${url.pathname}${url.search}`

    if (key === 'GET /api/users/bootstrap') {
      await json(route, { initialized: true, hasPassword: true, username: 'gbase8s-e2e', displayName: 'GBase8s E2E', workspace: { id: 1, name: '本地工作区', type: 'local', memberCount: 1 } })
      return
    }
    if (key === 'GET /api/users/me') {
      await json(route, { user: { id: 1, tenantId: 1, username: 'gbase8s-e2e', displayName: 'GBase8s E2E', role: 'owner', hasPassword: true }, workspace: { id: 1, name: '本地工作区', type: 'local', memberCount: 1 } })
      return
    }
    if (key === 'GET /api/settings?key=global' || key === 'GET /api/settings?key=shortcuts') {
      await json(route, '{}')
      return
    }
    if (key === 'GET /api/datasource/list') {
      await json(route, savedRows)
      return
    }
    if (key === 'GET /api/db-types') {
      await json(route, [{ name: 'GBase8s', displayName: 'GBase8s', driverClass: 'com.gbasedbt.jdbc.Driver' }])
      return
    }
    if (key === 'POST /api/datasource') {
      savedPayload = request.postDataJSON() as Record<string, unknown>
      const created = { id: 801, status: 'unknown', ...savedPayload }
      savedRows = [created]
      await json(route, created)
      return
    }

    if (method === 'GET' && (
      url.pathname === '/api/plugins/tools/catalog'
      || url.pathname === '/api/ssh-profiles'
      || url.pathname === '/api/notifications'
      || url.pathname === '/api/import/tasks'
      || url.pathname === '/api/drivers/download-tasks'
    )) {
      await json(route, [])
      return
    }
    if (method === 'GET' && url.pathname === '/api/system/instance') {
      await json(route, { instanceId: 'gbase8s-e2e', mode: 'local' })
      return
    }

    unexpected.push(key)
    await route.fulfill({
      status: 501,
      contentType: 'application/json; charset=utf-8',
      body: JSON.stringify(envelope(null, 501, `未声明的 GBase8s UI API：${key}`)),
    })
  })

  await page.goto('/connections')
  await expect(page.getByTestId('connection-toolbar')).toBeVisible()
  await page.getByRole('button', { name: '新建连接', exact: true }).first().click()

  const dialog = page.locator('.conn-dialog')
  await expect(dialog).toBeVisible()
  const dbTypeItem = dialog.locator('.el-form-item').filter({ hasText: '数据库类型' }).first()
  await dbTypeItem.locator('.el-select').click()
  await page.locator('.el-select-dropdown__item').filter({ hasText: 'GBase8s' }).click()

  await expect(dialog.locator('.dlg-hd-sub')).toHaveText('当前类型：GBase8s')
  await expect(dialog.locator('.inline-two-port input')).toHaveValue('9088')
  await expect(dialog.locator('.el-form-item').filter({ hasText: '用户名' }).locator('input')).toHaveValue('gbasedbt')

  await dialog.locator('.el-form-item').filter({ hasText: '名称' }).first().locator('input').fill('GBase8s 深度 UI 回归')
  await dialog.locator('.el-form-item').filter({ hasText: '主机' }).first().locator('input').first().fill('127.0.0.1')
  await dialog.locator('.el-form-item').filter({ hasText: '连接数据库' }).first().locator('input').fill('magic_test')

  const preview = dialog.locator('.el-form-item').filter({ hasText: 'JDBC URL' }).locator('input')
  await expect(preview).toHaveValue('jdbc:gbasedbt-sqli://127.0.0.1:9088/magic_test:INFORMIXSERVER=myserver;')

  await dialog.getByRole('tab', { name: '高级' }).click()
  await expect(dialog.getByText('可配置 INFORMIXSERVER（或 GBASEDBTSERVER）、DB_LOCALE、CLIENT_LOCALE；未配置实例名时使用 myserver。')).toBeVisible()
  await dialog.getByRole('button', { name: /添加属性/ }).click()
  await dialog.getByRole('button', { name: /添加属性/ }).click()

  const rows = dialog.locator('.dp-row')
  await expect(rows).toHaveCount(2)
  await rows.nth(0).locator('input').nth(0).fill('GBASEDBTSERVER')
  await rows.nth(0).locator('input').nth(1).fill('gbase01')
  await rows.nth(1).locator('input').nth(0).fill('DB_LOCALE')
  await rows.nth(1).locator('input').nth(1).fill('zh_CN.utf8')

  await dialog.getByRole('tab', { name: '常规' }).click()
  await expect(preview).toHaveValue(expectedUrl)
  await expect(preview).not.toHaveValue(/INFORMIXSERVER=myserver/)

  const screenshotPath = testInfo.outputPath('gbase8s-connection-dialog.png')
  await dialog.screenshot({ path: screenshotPath })
  await dialog.getByRole('button', { name: '保存', exact: true }).click()

  await expect.poll(() => savedPayload).not.toBeNull()
  expect(savedPayload).toMatchObject({
    name: 'GBase8s 深度 UI 回归',
    dbType: 'GBase8s',
    host: '127.0.0.1',
    port: 9088,
    databaseName: 'magic_test',
    username: 'gbasedbt',
    url: expectedUrl,
  })
  const properties = JSON.parse(String(savedPayload!.properties))
  expect(properties.extraParams).toBe('GBASEDBTSERVER=gbase01&DB_LOCALE=zh_CN.utf8')
  expect(properties.driverProps).toEqual([
    { key: 'GBASEDBTSERVER', value: 'gbase01' },
    { key: 'DB_LOCALE', value: 'zh_CN.utf8' },
  ])
  expect(unexpected).toEqual([])
  await expect(page.getByText('保存成功')).toBeVisible()
  await expect(page.getByRole('cell', { name: 'GBase8s 深度 UI 回归' })).toBeVisible()
})
