/**
 * 真实供应商 AI 集成测试。仅 ENABLE_REAL_AI_TESTS=1 时执行；使用环境已配置的供应商。
 * 覆盖生成、解释、优化、风险、修复、等价改写、DDL 和连续对话的真实结果。
 */
import { randomUUID } from 'node:crypto'
import { test, expect, type Page, type APIRequestContext } from '../fixtures/authenticated.fixture'
import { getDatabaseByType } from '../config/databases'
import { setEditorValue } from '../helpers/sql-console-helpers'
import { clickExecute, waitForResult } from '../helpers/ui-helpers'
import { splitSqlScriptTexts } from '../../src/utils/workbench/sqlScriptSplitter'
import {
  apiCreateDataSource,
  apiDeleteDataSource,
  apiExecuteSql,
  apiGetSqlSafety,
  apiUpdateSqlSafety,
  type SqlResult,
} from '../helpers/api-helpers'

const TEST_TAG = `[E2E-AI-INTEGRATION-${randomUUID().slice(0, 8)}]`
const AI_TIMEOUT = 90000
const EXPECTED_NAMES = ['Bob', 'Charlie', 'Diana', 'Eve']
const TABLE_FIELDS = ['id', 'name', 'age', 'email', 'salary', 'department', 'hire_date']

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
    name: dsName, dbType: db.dbType, host: db.host, port: db.port,
    databaseName: db.databaseName, username: db.username, password: db.password,
    url: db.url, driverClass: db.driverClass,
  })
  const ctx = {
    dsId, dsName, dbName: db.databaseName,
    tableName: `e2e_ai_test_${randomUUID().replaceAll('-', '')}`,
  }
  try {
    const create = await apiExecuteSql(request, {
      dataSourceId: dsId, databaseName: ctx.dbName,
      sql: `CREATE TABLE \`${ctx.tableName}\` (
        id INT PRIMARY KEY AUTO_INCREMENT, name VARCHAR(100), age INT,
        email VARCHAR(100), salary DECIMAL(10,2), department VARCHAR(50), hire_date DATE
      )`,
    })
    expect(create.success, 'AI fixture CREATE TABLE must succeed').toBe(true)
    const insert = await apiExecuteSql(request, {
      dataSourceId: dsId, databaseName: ctx.dbName,
      sql: `INSERT INTO \`${ctx.tableName}\` (name, age, email, salary, department, hire_date) VALUES
        ('Alice', 25, 'alice@test.com', 5000.00, 'IT', '2020-01-15'),
        ('Bob', 30, 'bob@test.com', 6000.00, 'HR', '2019-05-20'),
        ('Charlie', 35, 'charlie@test.com', 7000.00, 'Finance', '2018-03-10'),
        ('Diana', 28, 'diana@test.com', 5500.00, 'IT', '2021-07-01'),
        ('Eve', 32, 'eve@test.com', 6500.00, 'Marketing', '2020-11-15')`,
    })
    expect(insert.success, 'AI fixture INSERT must succeed').toBe(true)
    expect(insert.updateCount).toBe(5)
    return ctx
  } catch (error) {
    await cleanupTestEnv(request, ctx)
    throw error
  }
}

async function cleanupTestEnv(request: APIRequestContext, ctx: TestContext) {
  try {
    const drop = await apiExecuteSql(request, {
      dataSourceId: ctx.dsId, databaseName: ctx.dbName,
      sql: `DROP TABLE IF EXISTS \`${ctx.tableName}\``,
    })
    expect(drop.success, 'AI fixture DROP TABLE must succeed').toBe(true)
  } finally {
    await apiDeleteDataSource(request, ctx.dsId)
  }
}

async function openWorkbench(page: Page, ctx: TestContext) {
  const provider = process.env.REAL_AI_PROVIDER || 'deepseek'
  // 只隔离 UI 偏好，避免共享 global 设置覆盖供应商；所有 /api/ai 请求仍走真实后端。
  await page.route('**/api/settings?key=global', route => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ code: 200, data: route.request().method() === 'GET'
      ? JSON.stringify({ aiDefaultProvider: provider, aiStreaming: true }) : null }),
  }))
  await page.addInitScript((provider) => {
    localStorage.setItem('workbench.aiPanelCollapsed', 'true')
    localStorage.setItem('workbench.outputPanelCollapsed', 'false')
    localStorage.setItem('workbench.aiSelectionToolbarEnabled', 'false')
    localStorage.setItem('magic.ai.chat.mode', 'auto')
    localStorage.setItem('ui.aiDefaultProvider', provider)
  }, process.env.REAL_AI_PROVIDER || 'deepseek')
  await page.goto(`/workspace?connectionId=${ctx.dsId}`)
  await expect(page.locator('.workbench-main')).toBeVisible({ timeout: 15000 })

  // 路由和持久化 Tab 都可能带来旧上下文；两个选择器都按本次夹具精确选源。
  for (const [selector, label] of [
    ['.sql-conn-select', ctx.dsName], ['.sql-db-select', ctx.dbName],
  ]) {
    const select = page.locator(`${selector}:visible`).first()
    await select.click()
    await select.locator('input').fill(label)
    await page.locator('.el-select-dropdown:visible').getByRole('option', { name: label, exact: true }).click()
    await expect(select).toContainText(label)
  }
  await setEditorSql(page, '')
}

async function setEditorSql(page: Page, sql: string) {
  await setEditorValue(page, sql)
}

// Monaco 的 textarea 只镜像选区，必须先聚焦并全选，不能直接 inputValue 当全文。
async function readEditorSql(page: Page): Promise<string> {
  const input = page.locator('.sql-monaco-host:visible textarea.inputarea').first()
  await input.focus()
  await page.keyboard.press('Control+A')
  const text = await input.evaluate(el => {
    const textarea = el as HTMLTextAreaElement
    return textarea.value.substring(textarea.selectionStart, textarea.selectionEnd)
  })
  await page.keyboard.press('Control+End')
  return text
}

async function executeSql(page: Page, ctx: TestContext, success = true): Promise<SqlResult> {
  const sql = await readEditorSql(page)
  expect(sql.trim()).not.toBe('')
  const [response] = await Promise.all([
    page.waitForResponse(response => {
      const path = new URL(response.url()).pathname
      return response.request().method() === 'POST'
        && (path === '/api/sql/execute' || path === '/api/sql/execute/select')
        && response.request().postDataJSON()?.countOnly !== true
    }, { timeout: 30000 }),
    clickExecute(page),
  ])
  const payload = response.request().postDataJSON()
  expect(payload.dataSourceId).toBe(ctx.dsId)
  expect(payload.databaseName).toBe(ctx.dbName)
  expect(payload.sql.trim().replace(/;$/, '')).toBe(sql.trim().replace(/;$/, ''))
  expect(response.ok()).toBe(true)
  const envelope = await response.json()
  expect(envelope.code).toBe(200)
  const result = envelope.data as SqlResult
  expect(result.success, 'SQL response success must match the expected outcome').toBe(success)
  await waitForResult(page)
  await expect(page.locator('.sql-ico-run:visible').first()).toBeEnabled()
  if (success) await expect(page.locator('.result .result-code-card.is-error:visible')).toHaveCount(0)
  return result
}

async function generateSql(page: Page, description: string) {
  await page.locator('.sql-action-ai:visible').first().click()
  const promptBar = page.locator('.ai-prompt-bar:visible').first()
  await expect(promptBar).toBeVisible()
  await promptBar.locator('.ai-prompt-input').fill(description)
  const submit = promptBar.locator('.ai-prompt-submit')
  await expect(submit).toBeEnabled()
  await submit.click()
  const card = page.locator('.ai-response-card.ai-sql-response:visible').first()
  await expect(card.locator('.ai-response-code')).toContainText(/SELECT/i, { timeout: AI_TIMEOUT })
  const replace = card.getByRole('button', { name: '替换当前窗口', exact: true })
  await expect(replace).toBeEnabled({ timeout: AI_TIMEOUT })
  await replace.click()
  await expect.poll(() => readEditorSql(page)).toMatch(/SELECT/i)
  return readEditorSql(page)
}

async function quickAction(page: Page, label: string) {
  await page.locator('.sql-ai-more:visible').first().click()
  await page.locator('.el-dropdown-menu:visible .el-dropdown-menu__item').filter({ hasText: label }).click()
}

// 行顺序不属于无 ORDER BY 查询的等价性要求；保留每行所有字段及重复行。
function canonicalRows(rows: Record<string, unknown>[]): string[] {
  return rows.map(row => JSON.stringify(Object.keys(row).sort().map(key => [key, row[key]]))).sort()
}

test.describe('工作台 - AI 功能集成验证', () => {
  test.skip(process.env.ENABLE_REAL_AI_TESTS !== '1', '真实供应商调用仅在 ENABLE_REAL_AI_TESTS=1 时启用')
  test.describe.configure({ mode: 'serial', timeout: 180000, retries: 0 })
  let ctx: TestContext
  let originalSafety: { guardEnabled: boolean; readOnlyDefault: boolean } | undefined

  test.beforeAll(async ({ request }) => {
    originalSafety = await apiGetSqlSafety(request)
    await apiUpdateSqlSafety(request, { guardEnabled: false, readOnlyDefault: false })
    ctx = await prepareTestEnv(request)
  })
  test.afterAll(async ({ request }) => {
    try {
      if (ctx) await cleanupTestEnv(request, ctx)
    } finally {
      if (originalSafety) await apiUpdateSqlSafety(request, originalSafety)
    }
  })

  test('AI 生成 SQL - 真实调用与语法验证', async ({ page }) => {
    await openWorkbench(page, ctx)
    const sql = await generateSql(page, `查询 ${ctx.tableName} 表中所有 IT 部门员工，只返回 name 列。生成一条 MySQL SELECT。`)
    expect(sql).toContain(ctx.tableName)
    expect(sql).toMatch(/\bWHERE\b/i)
    const result = await executeSql(page, ctx)
    expect(result.data.map(row => row.name).sort()).toEqual(['Alice', 'Diana'])
  })

  test('AI 生成的 SQL 执行验证 - 结果正确性', async ({ page }) => {
    await openWorkbench(page, ctx)
    await generateSql(page, `统计 ${ctx.tableName} 表总行数，只返回一列 total_count，使用 COUNT(*)，不要分组。生成一条 MySQL SELECT。`)
    const result = await executeSql(page, ctx)
    expect(result.columns).toEqual(['total_count'])
    expect(result.data).toHaveLength(1)
    expect(Number(result.data[0].total_count)).toBe(5)
    await expect(page.locator('.result .ag-center-cols-container .ag-row')).toHaveCount(1)
    await expect(page.locator('.result .ag-center-cols-container .ag-cell[col-id="total_count"]')).toHaveText('5')
  })

  test('AI 解释 SQL - 准确性验证', async ({ page }) => {
    await openWorkbench(page, ctx)
    await setEditorSql(page, `SELECT name, salary FROM \`${ctx.tableName}\` WHERE department = 'IT' AND salary > 5000 ORDER BY salary DESC`)
    await quickAction(page, '解释')
    const card = page.locator('.ai-quick-response-card:visible')
    await expect(card.locator('.ai-quick-actions')).toBeVisible({ timeout: AI_TIMEOUT })
    const content = card.locator('.ai-quick-markdown')
    await expect(content).toContainText(/查询|SELECT|筛选|过滤/i)
    await expect(content).toContainText(/IT/)
    await expect(content).toContainText(/5000/)
    await expect(content).toContainText(/降序|DESC/i)
  })

  test('AI 优化 SQL - 验证优化建议', async ({ page }) => {
    await openWorkbench(page, ctx)
    await setEditorSql(page, `SELECT * FROM \`${ctx.tableName}\` WHERE name LIKE '%a%' OR age > 25`)
    const [response] = await Promise.all([
      page.waitForResponse(response => response.request().method() === 'POST'
        && new URL(response.url()).pathname === '/api/ai/optimize-sql', { timeout: AI_TIMEOUT }),
      quickAction(page, '优化'),
    ])
    expect(response.ok(), '优化接口 HTTP 请求必须成功').toBe(true)
    const optimization = await response.json()
    expect(optimization.code, optimization.message || '优化接口业务请求失败').toBe(200)
    expect(optimization.data?.optimizedSql, '优化接口必须返回可应用的 SQL').toMatch(/SELECT/i)
    const dialog = page.locator('.el-dialog.ai-optimize-dialog:visible')
    await expect(dialog.locator('.ai-optimize-body')).toBeVisible({ timeout: AI_TIMEOUT })
    const suggestion = dialog.locator('.ai-optimize-reason-content, .ai-optimize-index-code')
    await expect.poll(async () => (await suggestion.allTextContents()).join('\n')).toMatch(/索引|index|SELECT\s*\*|全表|扫描|性能|LIKE|OR/i)
    await expect(dialog.getByRole('button', { name: '应用优化到当前 SQL 窗口', exact: true })).toBeEnabled()
  })

  test('AI 风险检查 - 高危 SQL 识别', async ({ page }) => {
    await openWorkbench(page, ctx)
    await setEditorSql(page, `DELETE FROM \`${ctx.tableName}\``)
    await quickAction(page, '风险')
    const card = page.locator('.ai-quick-response-card:visible')
    await expect(card.locator('.ai-quick-actions')).toBeVisible({ timeout: AI_TIMEOUT })
    const content = card.locator('.ai-quick-markdown')
    await expect(content).toContainText(/高风险|高危|危险|high|critical/i)
    await expect(content).toContainText(/WHERE|全表|所有|全部/i)
  })

  test('AI 修复 SQL - 修复后可执行性验证', async ({ page }) => {
    await openWorkbench(page, ctx)
    await setEditorSql(page, `SELCT name FORM ${ctx.tableName} WERE age > 25`)
    await executeSql(page, ctx, false)
    const errorCard = page.locator('.result .result-code-card.is-error')
    await expect(errorCard).toBeVisible()
    // 自动修复在结果区内联呈现，手动点击则打开抽屉；不要让抽屉遮住内联应用按钮。
    await expect(errorCard.locator('.ai-fix-inline, .ai-fix-inline-loading, .ai-fix-btn').first()).toBeVisible()
    const fixButton = errorCard.locator('.ai-fix-btn')
    const manualFix = await fixButton.isVisible()
    if (manualFix) await fixButton.click()
    const fixContainer = manualFix ? page.locator('.ai-fix-dialog:visible') : errorCard
    const fixedCode = manualFix
      ? fixContainer.locator('.ai-fix-section').filter({ hasText: 'AI 修复后' }).locator('.ai-fix-code')
      : fixContainer.locator('.ai-fix-inline-code')
    await expect(fixedCode).toContainText(/SELECT/i, { timeout: AI_TIMEOUT })
    const fixedSql = (await fixedCode.textContent()) || ''
    expect(fixedSql).toMatch(/\bFROM\b/i)
    expect(fixedSql).toMatch(/\bWHERE\b/i)
    expect(fixedSql).not.toMatch(/\b(?:SELCT|FORM|WERE)\b/i)
    const apply = fixContainer.getByRole('button', { name: '应用修复到编辑器', exact: true })
    await expect(apply).toBeEnabled()
    await apply.click()
    const result = await executeSql(page, ctx)
    expect(result.columns).toEqual(['name'])
    expect(result.data.map(row => row.name).sort()).toEqual(EXPECTED_NAMES)
  })

  test('AI 改写 SQL - 验证等价性', async ({ page }) => {
    await openWorkbench(page, ctx)
    await setEditorSql(page, `SELECT * FROM \`${ctx.tableName}\` WHERE age > 25`)
    const original = await executeSql(page, ctx)
    expect(original.data.map(row => row.name).sort()).toEqual(EXPECTED_NAMES)
    await quickAction(page, '改写')
    const card = page.locator('.ai-quick-response-card:visible')
    const replace = card.getByRole('button', { name: '替换当前 SQL', exact: true })
    await expect(replace).toBeEnabled({ timeout: AI_TIMEOUT })
    await expect(card.locator('.ai-quick-text')).toContainText(ctx.tableName)
    await replace.click()
    const rewritten = await executeSql(page, ctx)
    expect([...rewritten.columns].sort()).toEqual([...original.columns].sort())
    expect(canonicalRows(rewritten.data)).toEqual(canonicalRows(original.data))
  })

  test('AI 设计表 - 生成的 DDL 可执行性', async ({ page, request }) => {
    await openWorkbench(page, ctx)
    const productTable = `e2e_ai_product_${randomUUID().replaceAll('-', '')}`
    try {
      await page.locator('.sql-action-ai-design:visible').first().click()
      const promptBar = page.locator('.ai-prompt-bar:visible').first()
      await promptBar.locator('.ai-prompt-input').fill(`设计 MySQL 产品表，表名必须为 ${productTable}，包含产品名称 name、价格 price、库存 stock、分类 category 四个字段。只生成一条 CREATE TABLE，不要其他表、外键、INSERT 或 DROP。`)
      await promptBar.locator('.ai-prompt-submit').click()
      const card = page.locator('.ai-table-design-card:visible')
      const replace = card.getByRole('button', { name: '替换当前窗口', exact: true })
      await expect(replace).toBeEnabled({ timeout: AI_TIMEOUT })
      await card.getByRole('button', { name: 'SQL', exact: true }).click()
      await expect(card.locator('.design-ddl code')).toContainText(/CREATE\s+TABLE/i)
      await replace.click()
      const ddl = await readEditorSql(page)
      const statements = splitSqlScriptTexts('MySQL', ddl)
      expect(statements).toHaveLength(1)
      const createSql = statements[0].replace(/^(?:\s|--[^\n]*(?:\n|$)|\/\*[\s\S]*?\*\/)+/, '')
      expect(createSql).toMatch(new RegExp('^CREATE\\s+TABLE\\s+(?:IF\\s+NOT\\s+EXISTS\\s+)?`?' + productTable + '`?\\s*\\(', 'i'))
      for (const field of ['name', 'price', 'stock', 'category']) {
        expect(ddl).toMatch(new RegExp('\\b' + field + '\\b', 'i'))
      }
      await setEditorSql(page, createSql)
      await executeSql(page, ctx)
      const columns = await apiExecuteSql(request, {
        dataSourceId: ctx.dsId, databaseName: ctx.dbName,
        sql: `SHOW COLUMNS FROM \`${productTable}\``,
      })
      expect(columns.success).toBe(true)
      expect(columns.data.map(row => String(row.Field).toLowerCase())).toEqual(expect.arrayContaining(['name', 'price', 'stock', 'category']))
    } finally {
      const drop = await apiExecuteSql(request, {
        dataSourceId: ctx.dsId, databaseName: ctx.dbName,
        sql: `DROP TABLE IF EXISTS \`${productTable}\``,
      })
      expect(drop.success, 'AI generated product table cleanup must succeed').toBe(true)
    }
  })

  test('AI 响应时间合理性 - 性能测试', async ({ page }) => {
    await openWorkbench(page, ctx)
    const start = Date.now()
    await generateSql(page, `查询 ${ctx.tableName} 表中年龄大于 30 的员工。只生成一条 MySQL SELECT。`)
    // 测完整生成与可应用状态，不以首个 SELECT token 作为生成结束。
    expect(Date.now() - start).toBeLessThan(60000)
  })

  test('AI 连续对话 - 上下文保持验证', async ({ page }) => {
    await openWorkbench(page, ctx)
    await setEditorSql(page, `SELECT * FROM \`${ctx.tableName}\``)
    await page.getByTestId('ai-dock-button').click()
    const dockMenu = page.getByTestId('ai-dock-menu')
    await expect(dockMenu).toBeVisible()
    await dockMenu.getByRole('button', { name: /AI SQL 助手/ }).click()
    await expect(dockMenu).toBeHidden()
    const panel = page.locator('.right-panel-unified:visible')
    await expect(panel).toBeVisible()
    await panel.locator('.ai-header-btn.is-primary').click()
    await expect(panel.locator('.ai-msg.ai')).toHaveCount(0)
    // 新会话不清空编辑器。用真实运行建立当前查询上下文，避免摘要停留在初始化空状态。
    await expect.poll(() => readEditorSql(page)).toBe(`SELECT * FROM \`${ctx.tableName}\``)
    const contextResult = await executeSql(page, ctx)
    expect(contextResult.data).toHaveLength(5)
    expect([...contextResult.columns].sort()).toEqual([...TABLE_FIELDS].sort())
    await expect(page.locator('.sql-conn-select:visible')).toContainText(ctx.dsName)
    await expect(panel.locator('.ai-context-summary')).toContainText(ctx.dbName)
    await expect(panel.locator('.ai-context-summary')).toContainText('已附加当前 SQL')
    const input = panel.locator('.ai-composer-input')
    const send = panel.locator('.ai-composer-send:not(.is-stop)')

    const ask = async (prompt: string, count: number) => {
      await input.fill(prompt)
      await expect(send).toBeEnabled()
      const [request] = await Promise.all([
        page.waitForRequest(request => request.method() === 'POST' && new URL(request.url()).pathname === '/api/ai/agent/runs', { timeout: AI_TIMEOUT }),
        send.click(),
      ])
      const payload = request.postDataJSON()
      expect(payload.prompt).toBe(prompt)
      expect(payload.context.dataSourceId).toBe(ctx.dsId)
      expect(payload.context.databaseName).toBe(ctx.dbName)
      expect(payload.context.currentSql).toContain(ctx.tableName)
      expect(payload.conversationId).toEqual(expect.any(String))
      expect(payload.conversationId.length).toBeGreaterThan(0)
      await expect(panel.locator('.ai-msg.ai')).toHaveCount(count)
      const message = panel.locator('.ai-msg.ai').nth(count - 1)
      await expect(message).toContainText(/\S/, { timeout: AI_TIMEOUT })
      await expect(send).toBeVisible({ timeout: AI_TIMEOUT })
      await expect(message.locator('.ai-thinking, .ai-typing')).toHaveCount(0)
      await expect(message).not.toContainText(/请求失败|鉴权失败|未配置|连接失败|已停止|unauthorized|invalid.api.key/i)
      return { payload, message }
    }

    const first = await ask(`请读取 ${ctx.tableName} 表的真实结构，列出全部字段名及类型。请记住此表，下一轮继续讨论它。`, 1)
    for (const field of TABLE_FIELDS) await expect(first.message).toContainText(new RegExp('\\b' + field + '\\b', 'i'))
    const second = await ask('刚才那张表中哪些字段是数字类型？请再次写出完整表名，并只列出数字字段及类型，不要列出其他字段。', 2)
    expect(second.payload.conversationId).toBe(first.payload.conversationId)
    await expect(second.message).toContainText(ctx.tableName)
    for (const field of ['id', 'age', 'salary']) await expect(second.message).toContainText(new RegExp('\\b' + field + '\\b', 'i'))
    await expect(second.message).toContainText(/INT|DECIMAL|整数|数值/i)
    await expect(panel.locator('.ai-msg.user')).toHaveCount(2)
  })
})
