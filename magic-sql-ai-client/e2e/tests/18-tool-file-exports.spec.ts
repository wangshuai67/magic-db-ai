import fs from 'node:fs/promises'
import { expect, test, type Download, type Page } from '../fixtures/authenticated.fixture'
import { closeToolDialogs, fulfill, installCommonToolMocks, selectToolConnection } from '../helpers/tools-helpers'

async function openToolsRoute(page: Page) {
  await page.goto('/tools')
  await expect(page.locator('.tools-page')).toBeVisible({ timeout: 20000 })
}

async function openPageToolCard(page: Page, toolName: string) {
  const card = page.locator('.tools-page .tool-card').filter({ hasText: toolName }).first()
  await expect(card).toBeVisible({ timeout: 15000 })
  await card.click()
}

async function readDownload(download: Download) {
  const filePath = await download.path()
  expect(filePath).toBeTruthy()
  return fs.readFile(filePath!, 'utf8')
}

test.describe('工具中心 - 文件导出终态', () => {
  test.beforeEach(async ({ page }) => {
    await installCommonToolMocks(page)
  })

  test.afterEach(async ({ page }) => {
    await closeToolDialogs(page)
  })

  test('DDL 导出会传递对象选项并下载可读取的 SQL 文件', async ({ page }) => {
    let exportQuery: URLSearchParams | undefined
    await page.route(/\/api\/metadata\/ddl\/database(?:\?|$)/, async route => {
      exportQuery = new URL(route.request().url()).searchParams
      await fulfill(route, [
        '-- database: test_db',
        'CREATE TABLE users (id INT PRIMARY KEY, name VARCHAR(100));',
        'CREATE INDEX idx_users_name ON users(name);',
        'CREATE VIEW active_users AS SELECT * FROM users;',
      ].join('\n'))
    })

    await openToolsRoute(page)
    await openPageToolCard(page, 'DDL 导出')
    await selectToolConnection(page, 'E2E Mock MySQL', 'test_db')

    const dialog = page.locator('.el-dialog.tool-form-dialog:visible').filter({ hasText: 'DDL 导出' }).last()
    await expect(dialog).toBeVisible()
    await dialog.locator('.el-form-item').filter({ hasText: '包含视图' }).locator('.el-switch').click()
    await dialog.locator('.el-form-item').filter({ hasText: '包含存储过程' }).locator('.el-switch').click()

    const [download] = await Promise.all([
      page.waitForEvent('download'),
      dialog.getByRole('button', { name: '导出 SQL 文件' }).click(),
    ])

    expect(download.suggestedFilename()).toBe('test_db_ddl.sql')
    const content = await readDownload(download)
    expect(content).toContain('CREATE TABLE users')
    expect(content).toContain('CREATE INDEX idx_users_name')
    expect(content).toContain('CREATE VIEW active_users')
    expect(exportQuery?.get('dataSourceId')).toBe('9001')
    expect(exportQuery?.get('databaseName')).toBe('test_db')
    expect(exportQuery?.get('includeIndexes')).toBe('true')
    expect(exportQuery?.get('includeForeignKeys')).toBe('true')
    expect(exportQuery?.get('includeViews')).toBe('true')
    expect(exportQuery?.get('includeProcedures')).toBe('true')
  })

  test('数据字典导出 HTML 和 Markdown 后文件包含表、字段与注释', async ({ page }) => {
    const requestedBodies: Record<string, unknown>[] = []
    await page.route(/\/api\/metadata\/data-dictionary(?:\?|$)/, async route => {
      const body = route.request().postDataJSON() as Record<string, unknown>
      const format = String(body?.format || '')
      requestedBodies.push(body)
      if (format === 'markdown') {
        await fulfill(route, '# test_db 数据字典\n\n## users\n\n| 字段 | 类型 | 注释 |\n| id | INT | 主键 |\n| name | VARCHAR | 姓名 |')
        return
      }
      await fulfill(route, '<html><body><h1>test_db 数据字典</h1><h2>users</h2><table><tr><td>id</td><td>INT</td><td>主键</td></tr><tr><td>name</td><td>VARCHAR</td><td>姓名</td></tr></table></body></html>')
    })

    await openToolsRoute(page)
    await openPageToolCard(page, '数据字典')
    const dialog = page.locator('.tool-host-dialog').filter({ hasText: '数据字典' }).last()
    await expect(dialog).toBeVisible()

    await dialog.locator('.el-select').nth(0).click()
    await page.locator('.el-select-dropdown__item:visible').filter({ hasText: 'E2E Mock MySQL' }).last().click()
    await dialog.locator('.el-select').nth(1).click()
    await page.locator('.el-select-dropdown__item:visible').filter({ hasText: 'test_db' }).last().click()
    await dialog.getByRole('button', { name: '连接' }).click()
    await expect(dialog).toContainText('users')
    await expect(dialog).toContainText('主键')

    const [htmlDownload] = await Promise.all([
      page.waitForEvent('download'),
      dialog.getByRole('button', { name: '导出 HTML' }).click(),
    ])
    expect(htmlDownload.suggestedFilename()).toBe('数据字典-test_db.html')
    const html = await readDownload(htmlDownload)
    expect(html).toContain('<h2>users</h2>')
    expect(html).toContain('<td>主键</td>')

    const [markdownDownload] = await Promise.all([
      page.waitForEvent('download'),
      dialog.getByRole('button', { name: '导出 Markdown' }).click(),
    ])
    expect(markdownDownload.suggestedFilename()).toBe('数据字典-test_db.md')
    const markdown = await readDownload(markdownDownload)
    expect(markdown).toContain('## users')
    expect(markdown).toContain('| name | VARCHAR | 姓名 |')
    expect(requestedBodies).toEqual([
      { dataSourceId: 9001, databaseName: 'test_db', tableNames: ['users'], format: 'html' },
      { dataSourceId: 9001, databaseName: 'test_db', tableNames: ['users'], format: 'markdown' },
    ])
  })
})
