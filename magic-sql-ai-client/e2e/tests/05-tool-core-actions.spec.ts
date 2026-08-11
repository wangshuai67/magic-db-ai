import { test, expect, type Page } from '../fixtures/authenticated.fixture'
import {
  openToolsPage,
  openToolCard,
  installCommonToolMocks,
  selectToolConnection,
  chooseToolSelectOption,
  closeToolDialogs,
  fulfill,
} from '../helpers/tools-helpers'

const mockDataSource = {
  id: 9001,
  name: 'E2E Mock MySQL',
  dbType: 'MySQL',
  host: '127.0.0.1',
  port: 3306,
  databaseName: 'test_db',
}

async function routeBackupApis(page: Page) {
  let backups: Array<Record<string, unknown>> = []
  await page.route(/\/api\/backup\/list(?:\?|$)/, (route) => fulfill(route, backups))
  await page.route(/\/api\/backup\/create(?:\?|$)/, async (route) => {
    const url = new URL(route.request().url())
    const name = url.searchParams.get('name') || 'E2E backup'
    backups = [{
      id: 701,
      name,
      dataSourceId: mockDataSource.id,
      databaseName: 'test_db',
      backupType: 'full',
      status: 'completed',
      fileSize: 128,
      tableCount: 1,
      rowCount: 2,
      createTime: '2026-07-07 10:00:00',
    }]
    await fulfill(route, backups[0])
  })
}

async function openDialogTool(page: Page, name: string) {
  await openToolCard(page, name)
  const selector = page.locator('.el-dialog').filter({ hasText: '选择数据源' }).last()
  if (await selector.isVisible().catch(() => false)) {
    await selectToolConnection(page, mockDataSource.name, mockDataSource.databaseName)
  }
}

test.describe('工具中心 - 核心按钮与副作用', () => {
  test.beforeEach(async ({ page }) => {
    await installCommonToolMocks(page)
  })

  test.afterEach(async ({ page }) => {
    await closeToolDialogs(page)
  })

  test('SQL 代码片段新建保存后刷新列表并显示新片段', async ({ page }) => {
    let snippets: Array<{ id: number; title: string; content: string; category: string; tags?: string }> = []
    await page.route(/\/api\/snippets\/categories(?:\?|$)/, (route) => fulfill(route, ['常用查询']))
    await page.route(/\/api\/snippets(?:\?|$)/, async (route) => {
      if (route.request().method() === 'POST') {
        const payload = route.request().postDataJSON()
        snippets = [{ id: 501, ...payload }]
        await fulfill(route, snippets[0])
        return
      }
      await fulfill(route, snippets)
    })

    await openToolsPage(page)
    await openToolCard(page, 'SQL 代码片段')
    const dialog = page.locator('.tool-host-dialog').filter({ hasText: 'SQL 代码片段' }).last()
    await expect(dialog).toBeVisible()

    await dialog.locator('button:has-text("新建片段")').click()
    const editor = page.locator('.el-dialog.tool-form-dialog').filter({ hasText: '新建片段' }).last()
    await expect(editor).toBeVisible()

    await editor.locator('.el-form-item').filter({ hasText: '标题' }).locator('input').fill('E2E 核心查询')
    await editor.locator('.el-form-item').filter({ hasText: 'SQL' }).locator('textarea').fill('SELECT 1 AS ok')

    const [saveResponse] = await Promise.all([
      page.waitForResponse((res) => res.url().endsWith('/api/snippets') && res.request().method() === 'POST'),
      editor.locator('button:has-text("保存")').click(),
    ])
    expect(saveResponse.ok()).toBe(true)
    await expect(dialog).toContainText('E2E 核心查询')
    await expect(dialog).toContainText('SELECT 1 AS ok')
  })

  test('执行计划分析会请求 explain 接口并展示统计结果', async ({ page }) => {
    await page.route(/\/api\/sql\/explain(?:\?|$)/, (route) =>
      fulfill(route, {
        rawText: 'EXPLAIN mocked plan',
        nodes: [{ id: '1', operation: 'TABLE SCAN', table: 'users', warn: true }],
      })
    )

    await openToolsPage(page)
    await openToolCard(page, '可视化执行计划')
    const dialog = page.locator('.tool-host-dialog').filter({ hasText: '可视化执行计划' }).last()
    await expect(dialog).toBeVisible()

    await dialog.locator('textarea').fill('SELECT * FROM users')
    await chooseToolSelectOption(page, dialog, '选择数据源', mockDataSource.name)
    await chooseToolSelectOption(page, dialog, '数据库', 'test_db')

    const [explainResponse] = await Promise.all([
      page.waitForResponse((res) => res.url().includes('/api/sql/explain') && res.request().method() === 'POST'),
      dialog.getByRole('button', { name: '分析执行计划' }).click(),
    ])
    expect(explainResponse.ok()).toBe(true)
    await expect(dialog.locator('.ep-layout')).toContainText('TABLE SCAN')
    await expect(dialog.locator('.ep-layout')).toContainText('警告节点')
  })

  test('备份恢复新建备份会请求创建接口并刷新备份列表', async ({ page }) => {
    await routeBackupApis(page)

    await openToolsPage(page)
    await openToolCard(page, '数据备份与恢复')
    const dialog = page.locator('.tool-host-dialog').filter({ hasText: '数据备份与恢复' }).last()
    await expect(dialog).toBeVisible()

    const dsSelect = dialog.locator('.backup-empty .el-select').nth(0)
    const dbSelect = dialog.locator('.backup-empty .el-select').nth(1)

    await dsSelect.click()
    await page.locator('.el-select-dropdown__item').filter({ hasText: mockDataSource.name }).last().click()
    await dbSelect.click()
    await page.locator('.el-select-dropdown__item').filter({ hasText: 'test_db' }).last().click()
    await dialog.getByRole('button', { name: '连接' }).click()

    await expect(dialog.locator('.conn-info')).toContainText('E2E Mock MySQL / test_db')

    await dialog.getByRole('button', { name: '新建备份' }).click()
    const form = page.locator('.el-dialog.tool-form-dialog').filter({ hasText: '新建备份' }).last()
    await form.locator('.el-form-item').filter({ hasText: '名称' }).locator('input').fill('E2E backup')

    const [createResponse] = await Promise.all([
      page.waitForResponse((res) => res.url().includes('/api/backup/create') && res.request().method() === 'POST'),
      form.locator('button:has-text("开始备份")').click(),
    ])
    expect(createResponse.ok()).toBe(true)
    await expect(dialog).toContainText('E2E backup')
    await expect(dialog).toContainText('完成')
  })

  test('数据同步：选择源目标后生成同步脚本', async ({ page }) => {
    await page.route(/\/api\/sync\/compare/, (route) =>
      fulfill(route, {
        sourceDbType: 'MySQL',
        targetDbType: 'MySQL',
        tableDiffs: [
          {
            tableName: 'users',
            diffType: 'ADD',
            columnDiffs: [],
            indexDiffs: [],
          },
        ],
        summary: {
          tablesToAdd: 1,
          tablesToDrop: 0,
          tablesToModify: 0,
          totalColumnChanges: 0,
          totalIndexChanges: 0,
        },
      })
    )
    await page.route(/\/api\/sync\/scripts/, (route) =>
      fulfill(route, {
        scripts: [
          {
            label: '创建表: users',
            sql: 'CREATE TABLE users (\n  id INT PRIMARY KEY\n);',
          },
        ],
        fullScript: 'CREATE TABLE users (\n  id INT PRIMARY KEY\n);',
      })
    )

    await openToolsPage(page)
    await openDialogTool(page, '数据同步')

    const dialog = page.locator('.el-dialog').filter({ hasText: '数据同步' }).last()
    await expect(dialog).toBeVisible()
    await expect(dialog.locator('.el-steps')).toContainText('选择目标')

    await chooseToolSelectOption(page, dialog, '目标数据源', mockDataSource.name)
    await chooseToolSelectOption(page, dialog, '目标数据库', 'test_db')

    const [compareResponse] = await Promise.all([
      page.waitForResponse((res) => res.url().includes('/api/sync/compare') && res.request().method() === 'POST'),
      dialog.getByRole('button', { name: '开始比较' }).click(),
    ])
    expect(compareResponse.ok()).toBe(true)

    await expect(dialog.locator('.ds-summary')).toContainText('新增 1 表')
    await expect(dialog.locator('.el-table__row')).toContainText('users')

    // 显式勾选差异表，确保生成脚本按钮可用
    await dialog.locator('.el-table__row').first().locator('.el-checkbox').click()

    const [scriptResponse] = await Promise.all([
      page.waitForResponse((res) => res.url().includes('/api/sync/scripts') && res.request().method() === 'POST'),
      dialog.getByRole('button', { name: '生成脚本' }).click(),
    ])
    expect(scriptResponse.ok()).toBe(true)

    await expect(dialog.locator('.ds-script-list')).toContainText('CREATE TABLE users')
  })

  test('数据对比：选择表后展示差异统计', async ({ page }) => {
    await page.route(/\/api\/data-compare\/compare/, (route) =>
      fulfill(route, {
        sourceDbType: 'MySQL',
        targetDbType: 'MySQL',
        tableName: 'users',
        hasPrimaryKey: true,
        primaryKeyColumns: ['id'],
        sourceColumns: ['id', 'name'],
        targetColumns: ['id', 'name'],
        sourceRowCount: 3,
        targetRowCount: 2,
        summary: {
          addedRows: 1,
          deletedRows: 0,
          modifiedRows: 1,
          unchangedRows: 1,
        },
        diffs: [
          {
            diffType: 'ADDED',
            pkValues: { id: 3 },
            rowData: { id: 3, name: 'c' },
          },
          {
            diffType: 'MODIFIED',
            pkValues: { id: 2 },
            diffColumns: ['name'],
            sourceValues: { name: 'a2' },
            targetValues: { name: 'b2' },
          },
        ],
        truncated: false,
      })
    )

    await openToolsPage(page)
    await openDialogTool(page, '数据对比')

    const dialog = page.locator('.el-dialog').filter({ hasText: '数据对比' }).last()
    await expect(dialog).toBeVisible()

    await chooseToolSelectOption(page, dialog, '目标数据源', mockDataSource.name)
    await chooseToolSelectOption(page, dialog, '目标数据库', 'test_db')
    await chooseToolSelectOption(page, dialog, '对比表', 'users')

    const [compareResponse] = await Promise.all([
      page.waitForResponse((res) => res.url().includes('/api/data-compare/compare') && res.request().method() === 'POST'),
      dialog.getByRole('button', { name: '开始对比' }).click(),
    ])
    expect(compareResponse.ok()).toBe(true)

    await expect(dialog.locator('.dc-summary')).toContainText('+ 新增 1 行')
    await expect(dialog.locator('.dc-summary')).toContainText('~ 修改 1 行')
    await expect(dialog.locator('.el-table__row').filter({ hasText: '新增' }).first()).toBeVisible()
  })

  test('数据传输：配置源目标后执行任务并展示结果', async ({ page }) => {
    await page.route(/\/api\/data-transfer\/execute/, (route) =>
      fulfill(route, {
        totalTables: 1,
        successTables: 1,
        failedTables: 0,
        totalRowsTransferred: 3,
        totalDurationMs: 120,
        tableResults: [
          {
            tableName: 'users',
            structureCreated: true,
            rowsTransferred: 3,
            success: true,
            durationMs: 120,
          },
        ],
      })
    )

    await openToolsPage(page)
    await openDialogTool(page, '数据传输')

    const dialog = page.locator('.data-transfer-dialog').filter({ hasText: '数据传输' }).last()
    await expect(dialog).toBeVisible()

    await chooseToolSelectOption(page, dialog, '目标数据源', mockDataSource.name)
    await chooseToolSelectOption(page, dialog, '目标数据库', 'test_db')

    await dialog.getByRole('button', { name: '下一步' }).click()
    await expect(dialog.locator('.dt-map-table .el-table__row')).toBeVisible({ timeout: 15000 })

    await dialog.getByRole('button', { name: '自动映射同名表' }).click()
    await dialog.getByRole('button', { name: '下一步' }).click()

    const [executeResponse] = await Promise.all([
      page.waitForResponse((res) => res.url().includes('/api/data-transfer/execute') && res.request().method() === 'POST'),
      dialog.getByRole('button', { name: '开始传输' }).click(),
    ])
    expect(executeResponse.ok()).toBe(true)

    await expect(dialog.locator('.dt-result-table .el-table__row')).toContainText('users')
    await expect(dialog.locator('.dt-summary')).toContainText('3')
  })

  test('数据迁移：选择目标后展示迁移预检结果', async ({ page }) => {
    await page.route(/\/api\/data-transfer\/migration-precheck/, (route) =>
      fulfill(route, {
        sourceDbType: 'MySQL',
        targetDbType: 'MySQL',
        status: 'OK',
        supported: true,
        blocked: false,
        summary: '预检通过，无阻断项',
        totalTables: 1,
        totalColumns: 2,
        okCount: 1,
        warnCount: 0,
        manualCount: 0,
        blockedCount: 0,
        issues: [],
        tables: [],
      })
    )

    await openToolsPage(page)
    await openDialogTool(page, '数据迁移')

    const dialog = page.locator('.data-transfer-dialog').filter({ hasText: '数据迁移' }).last()
    await expect(dialog).toBeVisible()

    await chooseToolSelectOption(page, dialog, '目标数据源', mockDataSource.name)
    await chooseToolSelectOption(page, dialog, '目标数据库', 'test_db')

    const [precheckResponse] = await Promise.all([
      page.waitForResponse((res) => res.url().includes('/api/data-transfer/migration-precheck') && res.request().method() === 'POST'),
      dialog.getByRole('button', { name: '下一步' }).click(),
    ])
    expect(precheckResponse.ok()).toBe(true)

    await expect(dialog.locator('.migration-precheck')).toBeVisible({ timeout: 15000 })
    await expect(dialog.locator('.migration-precheck')).toContainText('预检通过')
  })

  test('ER 图：选择连接后渲染关系图节点', async ({ page }) => {
    await page.route(/\/api\/metadata\/tables(?:\?|$)/, (route) => fulfill(route, ['users']))
    await page.route(/\/api\/metadata\/table-detail(?:\?|$)/, (route) =>
      fulfill(route, {
        tableName: 'users',
        tableComment: '用户表',
        columns: [
          { columnName: 'id', dataType: 'INT', nullable: false, primaryKey: true, columnComment: '主键' },
          { columnName: 'name', dataType: 'VARCHAR', nullable: false, columnComment: '姓名' },
        ],
        indices: [{ indexName: 'PRIMARY', unique: true, columnNames: ['id'] }],
        foreignKeys: [],
        checkConstraints: [],
      })
    )

    await openToolsPage(page)
    await openDialogTool(page, 'ER 图')

    const dialog = page.locator('.er-dialog').filter({ hasText: 'ER 图' }).last()
    await expect(dialog).toBeVisible()

    await expect(dialog.locator('.er-flow')).toBeVisible({ timeout: 15000 })
    await expect(dialog.locator('.er-info')).toContainText('1 张表')
    await expect(dialog.locator('.er-node')).toContainText('users')
  })

  test('ER 建模：选择连接后加载画布与属性面板', async ({ page }) => {
    await page.route(/\/api\/metadata\/tables(?:\?|$)/, (route) => fulfill(route, ['users']))
    await page.route(/\/api\/metadata\/table-detail(?:\?|$)/, (route) =>
      fulfill(route, {
        tableName: 'users',
        tableComment: '用户表',
        columns: [
          { columnName: 'id', dataType: 'INT', nullable: false, primaryKey: true, columnComment: '主键', autoIncrement: true },
          { columnName: 'name', dataType: 'VARCHAR(50)', nullable: true, columnComment: '姓名' },
        ],
        indices: [{ indexName: 'PRIMARY', unique: true, columnNames: ['id'] }],
        foreignKeys: [],
        checkConstraints: [],
      })
    )

    await openToolsPage(page)
    await openDialogTool(page, 'ER 建模')

    const dialog = page.locator('.er-modeling-dialog').filter({ hasText: 'ER 建模' }).last()
    await expect(dialog).toBeVisible()

    await expect(dialog.locator('.er-canvas')).toBeVisible({ timeout: 20000 })
    await expect(dialog.getByRole('button', { name: '重新加载' })).toBeVisible()
    await expect(dialog.locator('.er-props')).toContainText('点击画布中的表节点')
  })

  test('数据字典：连接数据源后加载表与字段详情', async ({ page }) => {
    await page.route(/\/api\/metadata\/databases(?:\?|$)/, (route) => fulfill(route, ['test_db']))
    await page.route(/\/api\/metadata\/tables(?:\?|$)/, (route) => fulfill(route, ['users']))
    await page.route(/\/api\/metadata\/table-detail(?:\?|$)/, (route) =>
      fulfill(route, {
        tableName: 'users',
        tableComment: '用户表',
        columns: [
          { columnName: 'id', dataType: 'INT', columnSize: 11, nullable: false, primaryKey: true, columnComment: '主键' },
          { columnName: 'name', dataType: 'VARCHAR', columnSize: 50, nullable: false, columnComment: '姓名' },
        ],
        indices: [{ indexName: 'PRIMARY', unique: true, columnNames: ['id'] }],
        foreignKeys: [],
        checkConstraints: [],
      })
    )

    await openToolsPage(page)
    await openToolCard(page, '数据字典')

    const dialog = page.locator('.tool-host-dialog').filter({ hasText: '数据字典' }).last()
    await expect(dialog).toBeVisible()
    await expect(dialog.locator('.dict-empty')).toBeVisible({ timeout: 15000 })

    const dsSelect = dialog.locator('.dict-connect-row .el-select').nth(0)
    const dbSelect = dialog.locator('.dict-connect-row .el-select').nth(1)

    await dsSelect.click()
    await page.locator('.el-select-dropdown__item').filter({ hasText: mockDataSource.name }).last().click()
    await dbSelect.click()
    await page.locator('.el-select-dropdown__item').filter({ hasText: 'test_db' }).last().click()
    await dialog.getByRole('button', { name: '连接' }).click()

    await expect(dialog.locator('.dict-sidebar')).toContainText('users', { timeout: 15000 })
    await expect(dialog.locator('.dict-detail')).toContainText('id')
    await expect(dialog.locator('.dict-detail')).toContainText('VARCHAR')
  })

  test('导出任务：打开后展示任务列表与状态', async ({ page }) => {
    await page.route(/\/api\/data-export\/tasks(?:\?|$)/, (route) =>
      fulfill(route, {
        records: [
          {
            taskId: 'det-101',
            fileName: 'users_2026-07-10',
            status: 'SUCCESS',
            format: 'XLSX',
            channel: 'BIG_DATA',
            totalRows: 100,
            exportedRows: 100,
            fileSize: 2048,
            progress: 100,
            createTime: '2026-07-10 10:00:00',
          },
        ],
        total: 1,
        page: 1,
        pageSize: 10,
      })
    )

    await openToolsPage(page)
    await openToolCard(page, '导出任务')

    const dialog = page.locator('.tool-host-dialog').filter({ hasText: '导出任务' }).last()
    await expect(dialog).toBeVisible()

    await expect(dialog.locator('.task-table .el-table__row')).toContainText('users_2026-07-10', { timeout: 15000 })
    await expect(dialog.locator('.task-table .el-table__row')).toContainText('已完成')
  })
})
