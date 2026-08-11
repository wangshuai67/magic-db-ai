import { test, expect } from '../fixtures/authenticated.fixture'

const ddlRecords = [
  {
    id: 1,
    dataSourceId: 9001,
    dataSourceName: 'E2E Mock MySQL',
    databaseName: 'app_test',
    sqlContent: 'ALTER TABLE users ADD COLUMN age INT;',
    executionTime: 35,
    rowCount: 0,
    status: 1,
    createTime: '2026-07-10T10:00:00',
    ddlType: 'ALTER',
    objectType: 'TABLE',
    objectName: 'users',
    riskLevel: 'MEDIUM',
    riskDescription: '\u65b0\u589e\u7ed3\u6784\u5bf9\u8c61\uff0c\u5efa\u8bae\u5ba1\u6838\u540e\u53d1\u5e03',
    parsed: true,
  },
]

function ok(data: unknown) {
  return { code: 200, message: 'success', data, success: true, timestamp: Date.now() }
}

async function installSchemaChangeMocks(page) {
  await page.addInitScript(() => sessionStorage.setItem('session.localUnlocked', '1'))
  const session = { user: { id: 1, tenantId: 1, username: 'admin', displayName: 'Admin', role: 'owner', hasPassword: true }, workspace: { id: 1, name: 'Local', type: 'local', memberCount: 1 } }
  await page.route('**/api/users/bootstrap', async route => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(ok({ initialized: true, hasPassword: true, username: 'admin', displayName: 'Admin', workspace: session.workspace })) })
  })
  await page.route('**/api/users/me', async route => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(ok(session)) })
  })
  await page.route('**/api/datasource/list', async route => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(ok([{ id: 9001, name: 'E2E Mock MySQL', dbType: 'MySQL', databaseName: 'app_test' }])),
    })
  })
  await page.route('**/api/schema-change-ddl/history**', async route => {
    const url = new URL(route.request().url())
    const type = url.searchParams.get('ddlType')
    const data = type && type !== 'ALTER' ? [] : ddlRecords
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(ok({ records: data, total: data.length, page: 1, pageSize: 20 })),
    })
  })
  await page.route('**/api/sql/history/search**', async route => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(ok({ records: [], total: 0, page: 1, pageSize: 20 })),
    })
  })
}

test.describe('Schema Change History - DDL tracking', () => {
  test.beforeEach(async ({ page }) => {
    await installSchemaChangeMocks(page)
  })

  test('renders page, boundary notice, filters and DDL rows', async ({ page }) => {
    await page.goto('/schema-change-history')

    await expect(page.locator('.schema-change-history')).toBeVisible()
    await expect(page.locator('.scope-alert')).toContainText('DDL')
    await expect(page.locator('.scope-alert')).toContainText('Navicat')
    await expect(page.getByText('E2E Mock MySQL').first()).toBeVisible()
    await expect(page.getByText('ALTER').first()).toBeVisible()
    await expect(page.getByText('users').first()).toBeVisible()
    await expect(page.getByText('\u4e2d\u98ce\u9669').first()).toBeVisible()

    const operationActions = page.locator('.operation-actions').first()
    await expect(operationActions).toBeVisible()
    const actionBox = await operationActions.boundingBox()
    expect(actionBox?.height || 0).toBeLessThan(28)
  })

  test('opens DDL detail dialog and copies SQL', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    await page.goto('/schema-change-history')

    await page.getByRole('button', { name: '\u67e5\u770b' }).first().click()
    await expect(page.getByRole('dialog', { name: /DDL/ })).toBeVisible()
    await expect(page.locator('.sql-block')).toContainText('ALTER TABLE users')

    await page.getByRole('button', { name: '\u590d\u5236 SQL' }).click()
    await expect(page.getByText('SQL \u5df2\u590d\u5236')).toBeVisible()
  })

  test('exports markdown and sql files', async ({ page }) => {
    await page.goto('/schema-change-history')

    const mdDownload = page.waitForEvent('download')
    await page.getByRole('button', { name: '\u5bfc\u51fa Markdown' }).click()
    expect((await mdDownload).suggestedFilename()).toBe('ddl-change-history.md')

    const sqlDownload = page.waitForEvent('download')
    await page.getByRole('button', { name: '\u5bfc\u51fa SQL' }).click()
    expect((await sqlDownload).suggestedFilename()).toBe('ddl-change-history.sql')
  })

  test('SQL history shortcut opens schema change dialog without route navigation', async ({ page }) => {
    await page.goto('/')
    await page.getByRole('button', { name: /\u6267\u884c\u5386\u53f2/ }).click()
    await expect(page.getByRole('dialog').filter({ hasText: 'SQL \u6267\u884c\u5386\u53f2' })).toBeVisible()
    await page.getByRole('button', { name: /DDL/ }).click()
    await expect(page).not.toHaveURL(/\/schema-change-history/)
    await expect(page.getByRole('dialog').filter({ hasText: '\u7ed3\u6784\u53d8\u66f4\u8ffd\u8e2a' })).toBeVisible()
    await expect(page.locator('.schema-change-history')).toBeVisible()
  })})




