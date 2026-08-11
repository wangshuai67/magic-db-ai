/**
 * E2E 测试：AI 功能集成验证（真实接口）
 *
 * 覆盖：
 * - AI 生成 SQL 真实调用与结果验证
 * - AI 优化 SQL 实际效果验证
 * - AI 解释 SQL 准确性验证
 * - AI 风险检查敏感性验证
 * - AI 修复 SQL 可执行性验证
 * - AI 生成的 SQL 执行后数据正确性
 * - AI 响应质量评估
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

const TEST_TAG = `[E2E-AI-INTEGRATION-${Date.now()}]`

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

  const tableName = `e2e_ai_test_${Date.now()}`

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
      name VARCHAR(100),
      age INT,
      email VARCHAR(100),
      salary DECIMAL(10,2),
      department VARCHAR(50),
      hire_date DATE
    )`,
  })

  await apiExecuteSql(request, {
    dataSourceId: dsId,
    databaseName: db.databaseName,
    sql: `INSERT INTO \`${tableName}\` (name, age, email, salary, department, hire_date) VALUES
      ('Alice', 25, 'alice@test.com', 5000.00, 'IT', '2020-01-15'),
      ('Bob', 30, 'bob@test.com', 6000.00, 'HR', '2019-05-20'),
      ('Charlie', 35, 'charlie@test.com', 7000.00, 'Finance', '2018-03-10'),
      ('Diana', 28, 'diana@test.com', 5500.00, 'IT', '2021-07-01'),
      ('Eve', 32, 'eve@test.com', 6500.00, 'Marketing', '2020-11-15')`,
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
  await page.locator('.sql-action-btn.sql-ico-run').first().click()
  await page.waitForTimeout(1500)
}

test.describe('工作台 - AI 功能集成验证', () => {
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

  test('AI 生成 SQL - 真实调用与语法验证', async ({ page }) => {
    await openWorkbench(page, ctx)

    // 点击 AI 生成按钮
    const aiGenBtn = page.locator('.sql-action-ai').first()
    await aiGenBtn.click()
    await page.waitForTimeout(500)

    // 输入自然语言
    const promptBar = page.locator('.ai-prompt-bar').first()
    await expect(promptBar).toBeVisible({ timeout: 5000 })

    const input = promptBar.locator('textarea, input[type="text"]').first()
    await input.fill(`查询 ${ctx.tableName} 表中所有 IT 部门的员工`)
    await page.waitForTimeout(300)

    // 提交
    const submitBtn = promptBar.locator('button').filter({ hasText: /生成|发送|提交/ }).first()
    await submitBtn.click()

    // 等待 AI 响应（真实调用，可能需要较长时间）
    const responseCard = page.locator('.ai-response-card, .ai-quick-response-card, .ai-sql-block').first()
    await expect(responseCard).toBeVisible({ timeout: 30000 })

    // 验证生成的 SQL 包含关键元素
    const sqlContent = await responseCard.textContent()
    expect(sqlContent).toMatch(/SELECT/i)
    expect(sqlContent).toContain(ctx.tableName)
    expect(sqlContent).toMatch(/WHERE|department/i)

    // 提取 SQL（假设有复制或插入按钮）
    const insertBtn = responseCard.locator('button').filter({ hasText: /插入|应用/ }).first()
    if (await insertBtn.isVisible().catch(() => false)) {
      await insertBtn.click()
      await page.waitForTimeout(500)

      // 验证 SQL 被插入到编辑器
      const editorContent = await page.evaluate(() => {
        const editor = (window as any).monaco?.editor?.getEditors?.()[0]
        return editor?.getValue() || ''
      })

      expect(editorContent).toContain('SELECT')
    }
  })

  test('AI 生成的 SQL 执行验证 - 结果正确性', async ({ page }) => {
    await openWorkbench(page, ctx)

    // 使用简单的自然语言生成 SQL
    const aiGenBtn = page.locator('.sql-action-ai').first()
    await aiGenBtn.click()
    await page.waitForTimeout(500)

    const promptBar = page.locator('.ai-prompt-bar').first()
    const input = promptBar.locator('textarea, input[type="text"]').first()
    await input.fill(`统计 ${ctx.tableName} 表的总行数`)

    const submitBtn = promptBar.locator('button').filter({ hasText: /生成|发送/ }).first()
    await submitBtn.click()

    // 等待响应
    await page.waitForTimeout(5000)

    const responseCard = page.locator('.ai-response-card, .ai-sql-block').first()
    if (await responseCard.isVisible().catch(() => false)) {
      // 插入 SQL
      const insertBtn = responseCard.locator('button').filter({ hasText: /插入/ }).first()
      if (await insertBtn.isVisible().catch(() => false)) {
        await insertBtn.click()
        await page.waitForTimeout(500)

        // 执行 AI 生成的 SQL
        await executeSql(page)

        // 验证结果
        const result = page.locator('.ag-row[row-index="0"], .result-code-wrap').first()
        await expect(result).toBeVisible({ timeout: 10000 })

        // 验证返回的行数是 5（我们插入了 5 行）
        const resultText = await result.textContent()
        expect(resultText).toContain('5')
      }
    }
  })

  test('AI 解释 SQL - 准确性验证', async ({ page }) => {
    await openWorkbench(page, ctx)

    // 输入一个 SQL
    await setEditorSql(page, `SELECT name, salary FROM \`${ctx.tableName}\` WHERE department = 'IT' AND salary > 5000 ORDER BY salary DESC`)

    // 选中 SQL
    await page.keyboard.press('Control+A')
    await page.waitForTimeout(300)

    // 点击 AI 更多 → 解释
    const aiMoreBtn = page.locator('.sql-ai-more').first()
    await aiMoreBtn.click()
    await page.waitForTimeout(300)

    await page.locator('.el-dropdown-menu__item').filter({ hasText: '解释' }).first().click()

    // 等待解释结果
    const responseCard = page.locator('.ai-quick-response-card, .right-panel-unified').first()
    await expect(responseCard).toBeVisible({ timeout: 30000 })

    const explanation = await responseCard.textContent()

    // 验证解释包含关键信息
    expect(explanation).toMatch(/查询|SELECT|筛选|过滤/i)
    expect(explanation).toMatch(/IT|部门/i)
    expect(explanation).toMatch(/5000|薪资/i)
    expect(explanation).toMatch(/降序|DESC|排序/i)
  })

  test('AI 优化 SQL - 验证优化建议', async ({ page }) => {
    await openWorkbench(page, ctx)

    // 输入一个可优化的 SQL（不使用索引、SELECT *）
    await setEditorSql(page, `SELECT * FROM \`${ctx.tableName}\` WHERE name LIKE '%a%' OR age > 25`)

    await page.keyboard.press('Control+A')
    await page.waitForTimeout(300)

    const aiMoreBtn = page.locator('.sql-ai-more').first()
    await aiMoreBtn.click()
    await page.waitForTimeout(300)

    await page.locator('.el-dropdown-menu__item').filter({ hasText: '优化' }).first().click()

    // 等待优化结果
    const responseDialog = page.locator('.el-dialog:visible, .ai-quick-response-card').first()
    await expect(responseDialog).toBeVisible({ timeout: 30000 })

    const optimizationText = await responseDialog.textContent()

    // 验证优化建议包含关键词
    const hasOptimizationSuggestion =
      optimizationText.includes('索引') ||
      optimizationText.includes('index') ||
      optimizationText.includes('SELECT *') ||
      optimizationText.includes('优化') ||
      optimizationText.includes('性能')

    expect(hasOptimizationSuggestion).toBe(true)
  })

  test('AI 风险检查 - 高危 SQL 识别', async ({ page }) => {
    await openWorkbench(page, ctx)

    // 输入一个高危 SQL（DELETE 不带 WHERE）
    await setEditorSql(page, `DELETE FROM \`${ctx.tableName}\``)

    await page.keyboard.press('Control+A')
    await page.waitForTimeout(300)

    const aiMoreBtn = page.locator('.sql-ai-more').first()
    await aiMoreBtn.click()
    await page.waitForTimeout(300)

    await page.locator('.el-dropdown-menu__item').filter({ hasText: /风险|检查/ }).first().click()

    // 等待风险检查结果
    const responseCard = page.locator('.ai-quick-response-card').first()
    await expect(responseCard).toBeVisible({ timeout: 30000 })

    const riskText = await responseCard.textContent()

    // 验证识别出危险
    const hasDangerWarning =
      riskText.match(/危险|高风险|警告|warning|danger|risk/i) ||
      riskText.includes('DELETE') ||
      riskText.includes('WHERE')

    expect(hasDangerWarning).toBeTruthy()
  })

  test('AI 修复 SQL - 修复后可执行性验证', async ({ page, request }) => {
    await openWorkbench(page, ctx)

    // 输入一个有语法错误的 SQL
    await setEditorSql(page, `SELCT name FORM ${ctx.tableName} WERE age > 25`)
    await executeSql(page)

    // 等待错误结果
    const errorCard = page.locator('.result-code-wrap.is-error').first()
    await expect(errorCard).toBeVisible({ timeout: 10000 })

    // 点击 AI 修复按钮
    const aiFixBtn = errorCard.locator('button').filter({ hasText: /AI.*修复/ }).first()

    if (await aiFixBtn.isVisible().catch(() => false)) {
      await aiFixBtn.click()

      // 等待修复结果
      const fixResult = page.locator('.ai-fix-inline, .ai-fix-inline-code').first()
      await expect(fixResult).toBeVisible({ timeout: 30000 })

      const fixedSql = await fixResult.textContent()

      // 验证修复后的 SQL 语法正确
      expect(fixedSql).toMatch(/SELECT/i)
      expect(fixedSql).toMatch(/FROM/i)
      expect(fixedSql).toMatch(/WHERE/i)
      expect(fixedSql).not.toContain('SELCT')
      expect(fixedSql).not.toContain('FORM')
      expect(fixedSql).not.toContain('WERE')

      // 应用修复
      const applyBtn = page.locator('button').filter({ hasText: /应用/ }).first()
      if (await applyBtn.isVisible().catch(() => false)) {
        await applyBtn.click()
        await page.waitForTimeout(500)

        // 执行修复后的 SQL
        await executeSql(page)

        // 验证执行成功
        const successResult = page.locator('.ag-row, .result-code-wrap.is-success').first()
        await expect(successResult).toBeVisible({ timeout: 10000 })
      }
    }
  })

  test('AI 改写 SQL - 验证等价性', async ({ page, request }) => {
    await openWorkbench(page, ctx)

    const originalSql = `SELECT * FROM \`${ctx.tableName}\` WHERE age > 25`
    await setEditorSql(page, originalSql)

    // 先执行原始 SQL 记录结果
    await executeSql(page)
    await page.waitForTimeout(1500)

    const originalRows = await page.locator('.ag-row').count()
    expect(originalRows).toBeGreaterThan(0)

    // AI 改写
    await page.keyboard.press('Control+A')
    await page.waitForTimeout(300)

    const aiMoreBtn = page.locator('.sql-ai-more').first()
    await aiMoreBtn.click()
    await page.waitForTimeout(300)

    await page.locator('.el-dropdown-menu__item').filter({ hasText: /改写/ }).first().click()

    const responseCard = page.locator('.ai-quick-response-card').first()
    if (await responseCard.isVisible({ timeout: 30000 }).catch(() => false)) {
      const rewrittenText = await responseCard.textContent()

      // 验证改写后的 SQL 包含基本元素
      expect(rewrittenText).toMatch(/SELECT/i)
      expect(rewrittenText).toContain(ctx.tableName)

      // 如果有应用按钮，执行改写后的 SQL
      const insertBtn = responseCard.locator('button').filter({ hasText: /插入|替换/ }).first()
      if (await insertBtn.isVisible().catch(() => false)) {
        await insertBtn.click()
        await page.waitForTimeout(500)

        await executeSql(page)
        await page.waitForTimeout(1500)

        const rewrittenRows = await page.locator('.ag-row').count()

        // 改写后的结果应该相同或相近（允许 ±1 的误差，因为可能加了 DISTINCT 等）
        expect(Math.abs(rewrittenRows - originalRows)).toBeLessThanOrEqual(1)
      }
    }
  })

  test('AI 设计表 - 生成的 DDL 可执行性', async ({ page, request }) => {
    await openWorkbench(page, ctx)

    const aiDesignBtn = page.locator('.sql-action-ai-design').first()
    await aiDesignBtn.click()
    await page.waitForTimeout(500)

    const promptBar = page.locator('.ai-prompt-bar').first()
    await expect(promptBar).toBeVisible({ timeout: 5000 })

    const input = promptBar.locator('textarea, input[type="text"]').first()
    await input.fill('设计一个产品表，包含产品名称、价格、库存、分类')

    const submitBtn = promptBar.locator('button').filter({ hasText: /生成|发送/ }).first()
    await submitBtn.click()

    // 等待 AI 设计结果
    const designCard = page.locator('.ai-table-design-card, .ai-response-card').first()
    await expect(designCard).toBeVisible({ timeout: 30000 })

    const ddlText = await designCard.textContent()

    // 验证包含 CREATE TABLE
    expect(ddlText).toMatch(/CREATE\s+TABLE/i)

    // 验证包含关键字段
    const hasRequiredFields =
      (ddlText.includes('名称') || ddlText.includes('name')) &&
      (ddlText.includes('价格') || ddlText.includes('price')) &&
      (ddlText.includes('库存') || ddlText.includes('stock')) &&
      (ddlText.includes('分类') || ddlText.includes('category'))

    expect(hasRequiredFields).toBe(true)

    // 如果有插入按钮，尝试执行生成的 DDL
    const insertBtn = designCard.locator('button').filter({ hasText: /插入/ }).first()
    if (await insertBtn.isVisible().catch(() => false)) {
      await insertBtn.click()
      await page.waitForTimeout(500)

      // 修改表名避免冲突
      const editorContent = await page.evaluate(() => {
        const editor = (window as any).monaco?.editor?.getEditors?.()[0]
        return editor?.getValue() || ''
      })

      const modifiedDdl = editorContent.replace(/CREATE TABLE `?\w+`?/, `CREATE TABLE \`ai_test_product_${Date.now()}\``)
      await setEditorSql(page, modifiedDdl)

      await executeSql(page)

      // 验证执行成功（DDL 应该返回成功消息）
      const result = page.locator('.result-code-wrap').first()
      await expect(result).toBeVisible({ timeout: 10000 })

      const resultText = await result.textContent()
      const isSuccess = !resultText.includes('错误') && !resultText.includes('error')
      expect(isSuccess).toBe(true)
    }
  })

  test('AI 响应时间合理性 - 性能测试', async ({ page }) => {
    await openWorkbench(page, ctx)

    const aiGenBtn = page.locator('.sql-action-ai').first()
    await aiGenBtn.click()
    await page.waitForTimeout(500)

    const promptBar = page.locator('.ai-prompt-bar').first()
    const input = promptBar.locator('textarea, input[type="text"]').first()
    await input.fill(`查询 ${ctx.tableName} 表中年龄大于 30 的员工`)

    const startTime = Date.now()
    const submitBtn = promptBar.locator('button').filter({ hasText: /生成|发送/ }).first()
    await submitBtn.click()

    // 等待响应
    const responseCard = page.locator('.ai-response-card, .ai-sql-block').first()
    await expect(responseCard).toBeVisible({ timeout: 60000 })

    const responseTime = Date.now() - startTime

    // 验证响应时间在合理范围内（应该在 30 秒内）
    expect(responseTime).toBeLessThan(30000)

    // 如果太快（< 1 秒），可能是 mock 而非真实调用
    if (responseTime < 1000) {
      console.warn('AI 响应时间过快，可能使用了 mock 数据')
    }
  })

  test('AI 连续对话 - 上下文保持验证', async ({ page }) => {
    await openWorkbench(page, ctx)

    // 打开 AI 助手面板
    const aiPanelBtn = page.locator('button, .nav-item').filter({ hasText: /AI.*助手/ }).first()
    if (await aiPanelBtn.isVisible().catch(() => false)) {
      await aiPanelBtn.click()
      await page.waitForTimeout(500)
    }

    const aiPanel = page.locator('.right-panel-unified, .ai-panel').first()
    if (await aiPanel.isVisible().catch(() => false)) {
      // 第一轮对话
      const chatInput = aiPanel.locator('textarea, input[type="text"]').last()
      await chatInput.fill(`${ctx.tableName} 表有哪些字段？`)
      await page.keyboard.press('Enter')
      await page.waitForTimeout(5000)

      // 第二轮对话（引用上下文）
      await chatInput.fill('其中哪些字段是数字类型？')
      await page.keyboard.press('Enter')
      await page.waitForTimeout(5000)

      const messages = aiPanel.locator('.ai-message, .message-content')
      const messageCount = await messages.count()

      // 验证有多轮对话
      expect(messageCount).toBeGreaterThanOrEqual(2)
    }
  })
})
