import { expect, test, type Route } from '@playwright/test'

function envelope(data: unknown, code = 200, message = 'success') {
  return { code, message, data, success: code === 200, timestamp: 1787097600000, traceId: 'vector-ui-e2e' }
}

async function json(route: Route, data: unknown) {
  await route.fulfill({
    status: 200,
    contentType: 'application/json; charset=utf-8',
    body: JSON.stringify(envelope(data)),
  })
}

test('向量数据库独立分类并按产品应用连接字段与 REST 测试路由', async ({ page }) => {
  const vectorTests: Record<string, unknown>[] = []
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
      return json(route, { initialized: true, hasPassword: true, username: 'vector-e2e', displayName: 'Vector E2E', workspace: { id: 1, name: '本地工作区', type: 'local', memberCount: 1 } })
    }
    if (key === 'GET /api/users/me') {
      return json(route, { user: { id: 1, tenantId: 1, username: 'vector-e2e', displayName: 'Vector E2E', role: 'owner', hasPassword: true }, workspace: { id: 1, name: '本地工作区', type: 'local', memberCount: 1 } })
    }
    if ((method === 'GET' || method === 'PUT')
      && (url.pathname === '/api/settings')
      && (url.search === '?key=global' || url.search === '?key=shortcuts')) return json(route, '{}')
    if (key === 'GET /api/db-types/capabilities') return json(route, [])
    if (key === 'GET /api/datasource/list') return json(route, [])
    if (key === 'GET /api/db-types') {
      return json(route, [
        { name: 'MILVUS', displayName: 'Milvus', driverClass: '' },
        { name: 'WEAVIATE', displayName: 'Weaviate', driverClass: '' },
        { name: 'CHROMA', displayName: 'ChromaDB', driverClass: '' },
      ])
    }
    if (key === 'GET /api/drivers') {
      return json(route, ['milvus', 'weaviate', 'chroma'].map(id => ({
        id,
        name: id === 'chroma' ? 'ChromaDB' : id[0].toUpperCase() + id.slice(1),
        disabled: false,
        availability: 'BUILT_IN',
        distribution: 'BUNDLED',
        runtimeKind: 'NATIVE',
        registryManaged: true,
        driverClass: '',
        libraries: [],
      })))
    }
    if (key === 'POST /api/vector/test-connection') {
      vectorTests.push(request.postDataJSON() as Record<string, unknown>)
      return json(route, true)
    }
    if (method === 'GET' && (
      url.pathname === '/api/plugins/tools/catalog'
      || url.pathname === '/api/ssh-profiles'
      || url.pathname === '/api/notifications'
      || url.pathname === '/api/import/tasks'
      || url.pathname === '/api/drivers/download-tasks'
    )) return json(route, [])
    if (key === 'GET /api/system/instance') return json(route, { instanceId: 'vector-e2e', mode: 'local' })

    unexpected.push(key)
    await route.fulfill({ status: 501, contentType: 'application/json', body: JSON.stringify(envelope(null, 501, `未声明的向量库 UI API：${key}`)) })
  })

  await page.goto('/connections')
  await page.getByRole('button', { name: '新建连接', exact: true }).first().click()

  const dialog = page.locator('.conn-dialog')
  await expect(dialog.locator('.db-type-group[data-category="vector"]')).toContainText('Milvus')
  await expect(dialog.locator('.db-type-group[data-category="vector"]')).toContainText('Weaviate')
  await expect(dialog.locator('.db-type-group[data-category="vector"]')).toContainText('ChromaDB')

  await dialog.locator('[data-db-type-name="MILVUS"]').click()
  await expect(dialog.locator('.inline-two-port input')).toHaveValue('19530')
  await expect(dialog.getByTestId('generic-username-field').locator('input')).toHaveValue('')
  await expect(dialog.locator('.jdbc-input input')).toHaveValue('milvus://localhost:19530')
  await dialog.locator('.el-form-item').filter({ hasText: '名称' }).first().locator('input').fill('Milvus E2E')
  await dialog.getByRole('button', { name: '测试连接', exact: true }).click()
  await expect.poll(() => vectorTests.length).toBe(1)
  expect(vectorTests[0]).toMatchObject({ dbType: 'Milvus', port: 19530 })
  expect(vectorTests[0]?.username).toBeUndefined()

  await dialog.locator('[data-db-type-name="CHROMA"]').click()
  await expect(dialog.locator('.inline-two-port input')).toHaveValue('8000')
  await expect(dialog.getByTestId('generic-username-field')).toHaveCount(0)
  await expect(dialog.getByTestId('generic-password-field')).toContainText('API Token')
  await dialog.getByRole('tab', { name: 'SSL', exact: true }).click()
  await expect(dialog.getByTestId('ssl-switch')).toBeVisible()
  await expect(dialog.getByTestId('vector-ssl-switch')).toHaveCount(0)
  expect(unexpected).toEqual([])
})
