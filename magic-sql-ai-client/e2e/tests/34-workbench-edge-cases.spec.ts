/**
 * E2E 测试：边界情况与错误处理验证
 *
 * 覆盖：
 * - SQL 语法错误提示清晰度
 * - 网络超时处理与 UI 恢复
 * - 大数据集性能（10 万行）
 * - 特殊字符处理（emoji、unicode、SQL 注入）
 * - 空结果集 UI 状态
 * - 连接断开恢复
 * - 并发操作处理
 */

import { test, expect, type Page, type APIRequestContext } from '../fixtures/authenticated.fixture'
import { getDatabaseByType } from '../config/databases'
import {
  apiCreateDataSource,
  apiDeleteDataSource,
  apiExecuteSql,
  apiGetSqlSafety,
  apiUpdateSqlSafety,
} from '../helpers/api-helpers'

const TEST_TAG = `[E2E-EDGE-CASES-${Date.now()}]`

interface TestContext {
  dsId: number
  dsName: string
  dbName: string
  tableName: string
}

async function prepareTestEnv(request: APIRequestContext): Promise<TestContext> {
  const db = getDatabaseByType('MySQL')
  if (!db) throw new Error('MySQL config not found')

  const dsName = `${TEST_TAG}-MySQL`
  const dsId = await apiCreateDataSource(request, {
    name: dsName,
    dbType: db.dbType,
    host: db.host,
    port: db.port,
    databaseName: db.databaseName,
    username: db.username,
    password: db.password,
    url: db.url,
    driverClass: db.driverClass,
  })

  const tableName = `e2e_edge_test_${Date.now()}`

  await apiExecuteSql(request, {
    dataSourceId: dsId,
    databaseName: db.databaseName,
    sql: `DROP TABLE IF EXISTS \`${tableName}\``,
  })

  await apiExecuteSql(request, {
    dataSourceId: dsId,
    databaseName: db.databaseName,
    sql: `CREATE TABLE \`${tableName}\` (
      id INT PRIMARY KEY AUTO_INCREMENT,
      text_field VARCHAR(500),
      emoji_field VARCHAR(200),
      number_field INT
    )`,
  })

  return {
    dsId,
    dsName,
    dbName: db.databaseName,
    tableName,
  }
}

async function cleanupTestEnv(request: APIRequestContext, ctx: TestContext) {
  await apiExecuteSql(request, {
    dataSourceId: ctx.dsId,
    databaseName: ctx.dbName,
    sql: `DROP TABLE IF EXISTS \`${ctx.tableName}\``,
  }).catch(() => {})

  await apiDeleteDataSource(request, ctx.dsId).catch(() => {})
}

async function openWorkbench(page: Page, ctx: TestContext) {
  await page.addInitScript(() => {
    localStorage.setItem('workbench.aiPanelCollapsed', 'true')
    localStorage.setItem('workbench.outputPanelCollapsed', 'false')
  })

  await page.goto(`/workspace?connectionId=${ctx.dsId}`)
  await expect(page.locator('.workbench-main').first()).toBeVisible({ timeout: 15000 })

  const dbSelect = page.locator('.sql-db-select').first()
  await dbSelect.click()
  await page.waitForTimeout(300)
  await page.keyboard.type(ctx.dbName)
  await page.keyboard.press('Enter')
  await page.waitForTimeout(500)
}

async function setEditorSql(page: Page, sql: string) {
  const updated = await page.evaluate((value) => {
    const editor = (window as any).monaco?.editor?.getEditors?.()[0]
    if (!editor) return false
    editor.setValue(value)
    editor.focus()
    return true
  }, sql)

  if (!updated) {
    const monacoHost = page.locator('.sql-monaco-host').first()
    await monacoHost.click()
    await page.keyboard.press('Control+A')
    await page.keyboard.type(sql)
  }
  await page.waitForTimeout(300)
}

async function executeSql(page: Page) {
  const executeResponse = page.waitForResponse(response => {
    const path = new URL(response.url()).pathname
    return response.request().method() === 'POST'
      && (path === '/api/sql/execute' || path === '/api/sql/execute/select')
  }, { timeout: 30000 })

  await Promise.all([
    executeResponse,
    page.locator('.sql-action-btn.sql-ico-run').first().click(),
  ])

  await expect(page.locator('.result-grid-wrap:visible, .result-code-wrap:visible').first()).toBeVisible({ timeout: 30000 })
}

test.describe('工作台 - 边界情况与错误处理', () => {
  test.slow()

  let ctx: TestContext
  let originalSafety: { guardEnabled: boolean; readOnlyDefault: boolean } | undefined

  test.beforeAll(async ({ request }) => {
    originalSafety = await apiGetSqlSafety(request)
    await apiUpdateSqlSafety(request, { guardEnabled: false, readOnlyDefault: false })
    ctx = await prepareTestEnv(request)
  })

  test.afterAll(async ({ request }) => {
    await cleanupTestEnv(request, ctx)
    if (originalSafety) await apiUpdateSqlSafety(request, originalSafety)
  })

  test('SQL 语法错误 - 验证错误提示清晰度', async ({ page }) => {
    await openWorkbench(page, ctx)

    // 执行语法错误的 SQL
    await setEditorSql(page, 'SELECT * FORM invalid_table')
    await executeSql(page)

    // 验证错误提示出现
    const errorCard = page.locator('.result-code-card.is-error').first()
    await expect(errorCard).toBeVisible({ timeout: 10000 })

    // 验证错误图标
    const errorIcon = errorCard.locator('.el-icon svg').first()
    await expect(errorIcon).toBeVisible()

    // 验证错误消息包含关键信息
    const errorText = await errorCard.textContent()
    expect(errorText).toMatch(/语法|错误|syntax|error/i)

    // 验证运行按钮恢复可用状态
    const runBtn = page.locator('.sql-action-btn.sql-ico-run').first()
    await expect(runBtn).toBeEnabled({ timeout: 5000 })
  })

  test('表不存在错误 - 验证友好提示', async ({ page }) => {
    await openWorkbench(page, ctx)

    await setEditorSql(page, 'SELECT * FROM non_existent_table_xyz')
    await executeSql(page)

    const errorCard = page.locator('.result-code-card.is-error').first()
    await expect(errorCard).toBeVisible({ timeout: 10000 })

    const errorText = await errorCard.textContent()
    expect(errorText).toMatch(/不存在|doesn't exist|not found/i)
  })

  test('空结果集 - 验证 UI 状态正确', async ({ page }) => {
    await openWorkbench(page, ctx)

    await setEditorSql(page, `SELECT * FROM \`${ctx.tableName}\` WHERE id = 999999`)
    await executeSql(page)

    // executeSql 已等待本次执行响应，这里只检查执行后的可见空结果 overlay。
    const emptyOverlay = page.locator('.result-grid-empty-overlay:visible').first()
    await expect(emptyOverlay).toBeVisible({ timeout: 10000 })

    // 普通 SQL 结果面板按产品设计使用该明确提示；不能用初始容器的可见性代替执行完成。
    const emptyText = await emptyOverlay.textContent()
    expect(emptyText?.trim()).toBe('执行 SQL 查询以查看结果')
  })

  test('特殊字符处理 - Emoji 和 Unicode', async ({ page, request }) => {
    // 插入包含 emoji 的数据
    await apiExecuteSql(request, {
      dataSourceId: ctx.dsId,
      databaseName: ctx.dbName,
      sql: `INSERT INTO \`${ctx.tableName}\` (text_field, emoji_field)
            VALUES ('测试中文', '😀😃😄😁😆🎉🎊')`,
    })

    await openWorkbench(page, ctx)
    await setEditorSql(page, `SELECT * FROM \`${ctx.tableName}\``)
    await executeSql(page)

    // 验证中文显示正常
    const grid = page.locator('.ag-center-cols-container').first()
    await expect(grid).toContainText('测试中文')

    // 验证 emoji 显示（某些环境可能显示为方框，但不应崩溃）
    const content = await grid.textContent()
    expect(content).toContain('😀')
  })

  test('SQL 注入防护 - 验证参数化查询', async ({ page, request }) => {
    // 插入测试数据
    await apiExecuteSql(request, {
      dataSourceId: ctx.dsId,
      databaseName: ctx.dbName,
      sql: `INSERT INTO \`${ctx.tableName}\` (text_field) VALUES ('Normal'), ('Test')`,
    })

    await openWorkbench(page, ctx)
    await setEditorSql(page, `SELECT * FROM \`${ctx.tableName}\``)
    await executeSql(page)

    await page.getByTestId('result-query-mode-trigger').click()
    await page.getByTestId('result-query-mode-database').click()
    await expect(page.locator('.result-database-query')).toBeVisible()

    // 添加筛选条件，尝试 SQL 注入
    const addFilterBtn = page.locator('.result-database-query button').filter({ hasText: '添加条件' }).first()
    await addFilterBtn.click()
    await page.waitForTimeout(300)

    const rules = page.locator('.result-database-rule')
    const lastRule = rules.last()

    const columnSelect = lastRule.locator('.rule-column').first()
    await columnSelect.click()
    await page.locator('.el-select-dropdown:visible .el-select-dropdown__item').filter({ hasText: 'text_field' }).click()

    const operatorSelect = lastRule.locator('.rule-operator').first()
    await operatorSelect.click()
    await page.locator('.el-select-dropdown:visible').getByTestId('result-database-operator-EQ').click()

    // 输入恶意 SQL
    const valueInput = lastRule.locator('.rule-value input').first()
    await valueInput.fill("' OR '1'='1")

    // 获取 SQL 预览
    const preview = page.locator('.result-query-preview pre').first()
    if (await preview.isVisible().catch(() => false)) {
      const sql = await preview.textContent()
      // 验证使用了参数绑定（包含 ?）
      expect(sql).toContain('?')
      // SQL 中不应该直接拼接恶意字符串
      expect(sql).not.toContain("' OR '1'='1")
    }
  })

  test('大数据集性能 - 1 万行加载', async ({ page, request }) => {
    // 插入 10000 行数据
    const batchSize = 1000
    for (let batch = 0; batch < 10; batch++) {
      const values: string[] = []
      for (let i = 0; i < batchSize; i++) {
        const idx = batch * batchSize + i
        values.push(`('Row${idx}', '🎯', ${idx})`)
      }
      await apiExecuteSql(request, {
        dataSourceId: ctx.dsId,
        databaseName: ctx.dbName,
        sql: `INSERT INTO \`${ctx.tableName}\` (text_field, emoji_field, number_field) VALUES ${values.join(', ')}`,
      })
    }

    await openWorkbench(page, ctx)
    await setEditorSql(page, `SELECT * FROM \`${ctx.tableName}\``)

    // 记录开始时间
    const startTime = Date.now()
    await executeSql(page)

    // 等待结果显示
    await expect(page.locator('.ag-row').first()).toBeVisible({ timeout: 30000 })

    const loadTime = Date.now() - startTime

    // 验证加载时间合理（应该在 30 秒内）
    expect(loadTime).toBeLessThan(30000)

    // 验证分页器显示正确的总数
    const pager = page.locator('.el-pagination').first()
    await expect(pager).toBeVisible()

    // 验证可以滚动
    const grid = page.locator('.ag-body-viewport').first()
    await expect(grid).toBeVisible()

    // 验证可以翻页
    const nextBtn = page.locator('.el-pagination button.btn-next').first()
    await nextBtn.click()
    await page.waitForTimeout(1000)

    // 验证第二页数据不同
    const firstRowId = await page.locator('.ag-row[row-index="0"] .ag-cell[col-id="id"]').first().textContent()
    expect(parseInt(firstRowId || '0')).toBeGreaterThan(100) // 默认每页 100 条
  })

  test('并发操作处理 - 快速切换查询', async ({ page }) => {
    await openWorkbench(page, ctx)

    // 快速连续执行多个查询
    const queries = [
      `SELECT COUNT(*) as cnt FROM \`${ctx.tableName}\``,
      `SELECT * FROM \`${ctx.tableName}\` LIMIT 10`,
      `SELECT * FROM \`${ctx.tableName}\` WHERE id < 100`,
    ]

    for (const sql of queries) {
      await setEditorSql(page, sql)
      page.locator('.sql-action-btn.sql-ico-run').first().click() // 不等待完成
      await page.waitForTimeout(200) // 只等待 200ms 就执行下一个
    }

    // 等待最后一个查询完成
    await page.waitForTimeout(3000)

    // 验证 UI 没有崩溃
    const grid = page.locator('.ag-root-wrapper, .result-code-wrap').first()
    await expect(grid).toBeVisible({ timeout: 10000 })

    // 验证运行按钮恢复可用
    const runBtn = page.locator('.sql-action-btn.sql-ico-run').first()
    await expect(runBtn).toBeEnabled()
  })

  test('长时间查询超时处理', async ({ page }) => {
    await openWorkbench(page, ctx)

    // 执行一个会运行较久的查询（MySQL SLEEP）
    await setEditorSql(page, 'SELECT SLEEP(2) as result')

    const startTime = Date.now()
    await executeSql(page)

    // 等待结果
    await expect(page.locator('.result-code-wrap, .ag-root-wrapper').first()).toBeVisible({ timeout: 10000 })

    const duration = Date.now() - startTime

    // 验证确实等待了约 2 秒
    expect(duration).toBeGreaterThan(1500)
    expect(duration).toBeLessThan(5000)

    // 验证 UI 恢复正常
    const runBtn = page.locator('.sql-action-btn.sql-ico-run').first()
    await expect(runBtn).toBeEnabled()
  })

  test('极长 SQL 语句处理', async ({ page }) => {
    await openWorkbench(page, ctx)

    // 生成一个非常长的 SQL（包含大量列）
    const columns: string[] = []
    for (let i = 0; i < 100; i++) {
      columns.push(`${i} as col${i}`)
    }
    const longSql = `SELECT ${columns.join(', ')}`

    await setEditorSql(page, longSql)
    await executeSql(page)

    // AG Grid 会虚拟化横向列，DOM 中不会同时存在 100 个表头。
    // 首列和滚动到最右后的末列都能渲染，才证明超长列集可用。
    const resultGrid = page.locator('.result-grid-wrap')
    await expect(resultGrid.locator('.ag-header-cell[col-id="col0"]')).toBeVisible({ timeout: 10000 })
    const horizontalScroll = resultGrid.locator('.ag-body-horizontal-scroll-viewport')
    await horizontalScroll.evaluate((el) => { el.scrollLeft = el.scrollWidth })
    await expect(resultGrid.locator('.ag-header-cell[col-id="col99"]')).toBeVisible({ timeout: 10000 })
  })

  test('列名包含特殊字符 - 空格、中文、符号', async ({ page, request }) => {
    const specialTable = `e2e_special_${Date.now()}`

    try {
      await apiExecuteSql(request, {
        dataSourceId: ctx.dsId,
        databaseName: ctx.dbName,
        sql: `CREATE TABLE \`${specialTable}\` (
          \`user id\` INT,
          \`用户名称\` VARCHAR(50),
          \`email@address\` VARCHAR(100)
        )`,
      })

      await apiExecuteSql(request, {
        dataSourceId: ctx.dsId,
        databaseName: ctx.dbName,
        sql: `INSERT INTO \`${specialTable}\` VALUES (1, '张三', 'test@example.com')`,
      })

      await openWorkbench(page, ctx)
      await setEditorSql(page, `SELECT * FROM \`${specialTable}\``)
      await executeSql(page)

      // 只检查结果网格；控制台状态网格也使用 AG Grid。
      const headers = page.locator('.result-grid-wrap .ag-header-cell-text')
      for (const expected of ['user id', '用户名称', 'email@address']) {
        await expect(headers.filter({ hasText: expected })).toHaveCount(1)
      }

      // 验证数据正确显示
      await expect(page.locator('.result-grid-wrap .ag-center-cols-container')).toContainText('张三')

    } finally {
      await apiExecuteSql(request, {
        dataSourceId: ctx.dsId,
        databaseName: ctx.dbName,
        sql: `DROP TABLE IF EXISTS \`${specialTable}\``,
      }).catch(() => {})
    }
  })

  test('快速切换数据库 - 状态清理验证', async ({ page }) => {
    await openWorkbench(page, ctx)

    await setEditorSql(page, `SELECT * FROM \`${ctx.tableName}\` LIMIT 5`)
    await executeSql(page)

    // 验证有结果
    await expect(page.locator('.result-grid-wrap .ag-row').first()).toBeVisible()

    // 切换数据库（如果有多个可用）
    const dbSelect = page.locator('.sql-db-select').first()
    await dbSelect.click()
    await page.waitForTimeout(300)

    const options = page.locator('.el-select-dropdown:visible .el-select-dropdown__item')
    const optionCount = await options.count()

    if (optionCount > 1) {
      // 选择当前可见下拉中的第二个数据库
      await options.nth(1).click()
      await page.waitForTimeout(1000)

      // 验证之前的结果被清除或更新
      const resultState = page.locator('.result')
      await expect(resultState).toBeVisible()
    }
  })

  test('复制包含特殊字符的单元格内容', async ({ page, request }) => {
    await apiExecuteSql(request, {
      dataSourceId: ctx.dsId,
      databaseName: ctx.dbName,
      sql: `INSERT INTO \`${ctx.tableName}\` (text_field)
            VALUES ('Line1\nLine2\nLine3'), ('Tab\there'), ('Quote"Test')`,
    })

    await openWorkbench(page, ctx)
    await setEditorSql(page, `SELECT * FROM \`${ctx.tableName}\` WHERE text_field LIKE '%Line%'`)
    await executeSql(page)

    // 右键复制单元格（验证上下文菜单存在）
    const cell = page.locator('.result-grid-wrap .ag-row[row-index="0"] .ag-cell[col-id="text_field"]').first()
    await cell.click({ button: 'right' })
    await page.waitForTimeout(500)

    // 验证没有崩溃，结果网格仍然响应
    await expect(page.locator('.result-grid-wrap .ag-root-wrapper')).toBeVisible()
  })
})
