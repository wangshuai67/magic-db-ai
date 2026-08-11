import { test, expect, type Page, type Route } from '../fixtures/authenticated.fixture'
import {
  chooseToolSelectOption,
  closeToolDialogs,
  fulfill,
  installCommonToolMocks,
  openToolCard,
  openToolsPage,
  selectToolConnection,
} from '../helpers/tools-helpers'

const DATA_SOURCE = {
  id: 9001,
  name: 'E2E Mock MySQL',
  dbType: 'MySQL',
  databaseName: 'test_db',
}

async function openConnectedTool(page: Page, toolName: string) {
  await openToolCard(page, toolName)
  const selector = page.locator('.el-dialog:visible').filter({ hasText: '选择数据源' }).last()
  if (await selector.isVisible()) {
    await selectToolConnection(page, DATA_SOURCE.name, DATA_SOURCE.databaseName)
    return
  }
  const dialog = page.locator('.data-transfer-dialog:visible').filter({ hasText: toolName }).last()
  await expect(dialog, `${toolName} 必须打开数据源选择器或带当前工作台上下文的核心对话框`).toBeVisible({ timeout: 15_000 })
}

async function fulfillBusinessError(route: Route, message: string) {
  await route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ code: 500, message, data: null, success: false, timestamp: Date.now() }),
  })
}

test.describe('工具中心 - hermetic 深度用户旅程', () => {
  test.beforeEach(async ({ page }) => {
    await installCommonToolMocks(page)
  })

  test.afterEach(async ({ page }) => {
    await closeToolDialogs(page)
  })

  test('SQL 片段保存 payload、响应 UI 与重新打开持久化一致', async ({ page }) => {
    const snippets: Array<{
      id: number
      title: string
      content: string
      category: string
      tags: string
    }> = []
    const postBodies: Record<string, unknown>[] = []

    await page.route(/\/api\/snippets\/categories(?:\?|$)/, route => fulfill(route, ['E2E 深度查询']))
    await page.route(/\/api\/snippets(?:\?|$)/, async route => {
      if (route.request().method() === 'POST') {
        const body = route.request().postDataJSON() as Record<string, unknown>
        postBodies.push(body)
        snippets.splice(0, snippets.length, { id: 3701, ...body } as typeof snippets[number])
        await fulfill(route, snippets[0])
        return
      }
      await fulfill(route, snippets)
    })

    await openToolsPage(page)
    await openToolCard(page, 'SQL 代码片段')
    let host = page.locator('.tool-host-dialog:visible').filter({ hasText: 'SQL 代码片段' }).last()
    await expect(host, 'SQL 代码片段工具必须打开').toBeVisible()
    await host.getByRole('button', { name: '新建片段', exact: true }).click()

    const editor = page.locator('.el-dialog.tool-form-dialog:visible').filter({ hasText: '新建片段' }).last()
    await expect(editor, '片段编辑器必须打开').toBeVisible()
    await editor.locator('.el-form-item').filter({ hasText: '标题' }).locator('input').fill('E2E 深度订单查询')
    await editor.locator('.el-form-item').filter({ hasText: '分类' }).locator('.el-select').click()
    await page.locator('.el-select-dropdown__item:visible').filter({ hasText: 'E2E 深度查询' }).click()
    await editor.locator('.el-form-item').filter({ hasText: '标签' }).locator('input').fill('orders,deep')
    await editor.locator('.el-form-item').filter({ hasText: 'SQL' }).locator('textarea').fill('SELECT order_id FROM orders_3701')

    const createRequest = page.waitForRequest(request =>
      request.url().endsWith('/api/snippets') && request.method() === 'POST')
    await editor.getByRole('button', { name: '保存', exact: true }).click()
    await createRequest

    expect(postBodies).toEqual([{
      title: 'E2E 深度订单查询',
      content: 'SELECT order_id FROM orders_3701',
      category: 'E2E 深度查询',
      tags: 'orders,deep',
    }])
    await expect(host.locator('.sn-item')).toContainText('E2E 深度订单查询')
    await expect(host.locator('.sn-item')).toContainText('SELECT order_id FROM orders_3701')
    await expect(page.getByText('已创建')).toBeVisible()

    await page.keyboard.press('Escape')
    await expect(host).toBeHidden()
    await openToolsPage(page)
    await openToolCard(page, 'SQL 代码片段')
    host = page.locator('.tool-host-dialog:visible').filter({ hasText: 'SQL 代码片段' }).last()
    await expect(host.locator('.sn-item')).toContainText('E2E 深度订单查询')
    await expect(host.locator('.sn-item')).toContainText('orders_3701')
  })

  test('数据传输提交精确映射 payload，并展示响应统计终态', async ({ page }) => {
    let executeBody: Record<string, unknown> | undefined
    await page.route(/\/api\/data-transfer\/execute(?:\?|$)/, async route => {
      executeBody = route.request().postDataJSON() as Record<string, unknown>
      await fulfill(route, {
        totalTables: 1,
        successTables: 1,
        failedTables: 0,
        totalRowsTransferred: 37,
        totalDurationMs: 137,
        tableResults: [{
          tableName: 'users',
          structureCreated: true,
          rowsTransferred: 37,
          success: true,
          durationMs: 137,
        }],
      })
    })

    await openToolsPage(page)
    const launcher = page.locator('.tool-launcher-dialog:visible')
    await page.keyboard.press('Escape')
    await expect(launcher, '选择工作台数据库前必须关闭工具启动器').toBeHidden()

    const workspaceDatabase = page.locator('.sql-db-select')
    await expect(workspaceDatabase, '工作台数据库选择器必须存在').toBeVisible()
    await workspaceDatabase.click()
    const databaseOption = page.locator('.el-select-dropdown__item:visible').filter({ hasText: DATA_SOURCE.databaseName }).last()
    await expect(databaseOption, 'mock 数据库必须出现在工作台选择器中').toBeVisible()
    await databaseOption.click()
    await expect(workspaceDatabase).toContainText(DATA_SOURCE.databaseName)

    const toolsEntry = page.getByRole('button', { name: '插件市场', exact: true })
    await expect(toolsEntry, '插件市场用户入口必须存在').toBeVisible()
    await toolsEntry.click()
    await expect(page.locator('.tool-launcher-dialog'), '工具启动器必须重新打开').toBeVisible()
    await openConnectedTool(page, '数据传输')
    const dialog = page.locator('.data-transfer-dialog:visible').filter({ hasText: '数据传输' }).last()
    await expect(dialog, '数据传输核心对话框必须打开').toBeVisible()

    await chooseToolSelectOption(page, dialog, '目标数据源', DATA_SOURCE.name)
    await chooseToolSelectOption(page, dialog, '目标数据库', DATA_SOURCE.databaseName)
    await dialog.getByRole('button', { name: '下一步', exact: true }).click()
    await expect(dialog.locator('.dt-map-table .el-table__row'), '源表响应必须进入映射表').toHaveCount(1)
    await expect(dialog.locator('.dt-map-table .el-table__row')).toContainText('users')
    await dialog.getByRole('button', { name: '自动映射同名表' }).click()
    await dialog.getByRole('button', { name: '下一步', exact: true }).click()

    const executeRequest = page.waitForRequest(request =>
      request.url().includes('/api/data-transfer/execute') && request.method() === 'POST')
    await dialog.getByRole('button', { name: '开始传输', exact: true }).click()
    await executeRequest

    expect(executeBody).toEqual({
      sourceDataSourceId: 9001,
      sourceDatabaseName: 'test_db',
      targetDataSourceId: 9001,
      targetDatabaseName: 'test_db',
      tables: [{ sourceTableName: 'users', targetTableName: 'users', createTargetTable: false }],
      transferStructure: true,
      transferData: true,
      batchSize: 1000,
      stopOnError: true,
    })
    await expect(dialog.locator('.dt-result-table .el-table__row')).toContainText('users')
    await expect(dialog.locator('.dt-result-table .el-table__row')).toContainText('37')
    await expect(dialog.locator('.dt-summary')).toContainText('37')
  })

  test('SQL 片段保存失败展示后端错误，编辑器保留且列表无伪数据', async ({ page }) => {
    await page.route(/\/api\/snippets\/categories(?:\?|$)/, route => fulfill(route, ['常用查询']))
    await page.route(/\/api\/snippets(?:\?|$)/, route => {
      if (route.request().method() === 'POST') {
        return fulfillBusinessError(route, '片段保存失败：E2E-TOOLS-3701')
      }
      return fulfill(route, [])
    })

    await openToolsPage(page)
    await openToolCard(page, 'SQL 代码片段')
    const host = page.locator('.tool-host-dialog:visible').filter({ hasText: 'SQL 代码片段' }).last()
    await expect(host).toBeVisible()
    await host.getByRole('button', { name: '新建片段', exact: true }).click()
    const editor = page.locator('.el-dialog.tool-form-dialog:visible').filter({ hasText: '新建片段' }).last()
    await editor.locator('.el-form-item').filter({ hasText: '标题' }).locator('input').fill('不会落库的片段')
    await editor.locator('.el-form-item').filter({ hasText: 'SQL' }).locator('textarea').fill('SELECT 3701')

    const failedRequest = page.waitForRequest(request =>
      request.url().endsWith('/api/snippets') && request.method() === 'POST')
    await editor.getByRole('button', { name: '保存', exact: true }).click()
    await failedRequest

    await expect(page.locator('.el-message__content').filter({ hasText: '片段保存失败：E2E-TOOLS-3701' }).first()).toBeVisible()
    await expect(editor, '保存失败后编辑器必须保留用户输入').toBeVisible()
    await expect(editor.locator('input[placeholder="片段标题"]')).toHaveValue('不会落库的片段')
    await expect(host.locator('.sn-item')).toHaveCount(0)
  })

  test.skip('真实备份/恢复文件与跨数据库传输终态需要隔离外部数据库和可写文件系统', async () => {
    // 能力缺口：需创建真实源表，执行备份/恢复或异构传输后查询目标库并校验文件内容与行数据。
  })
})
