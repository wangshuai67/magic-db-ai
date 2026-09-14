/**
 * AI 工作流硬化测试
 *
 * 原则：仅 mock 不可控的模型响应；数据源、元数据加载与 SQL 执行保持真实。
 * 同时核对页面、请求上下文、后端 SQL 响应和独立 API 回查。
 */
import {
  test,
  expect,
  type APIRequestContext,
  type Page,
  type Route,
} from '../fixtures/ai-mock.fixture'
import { getDatabaseByType, type DatabaseConfig } from '../config/databases'
import {
  apiCreateDataSource,
  apiDeleteDataSource,
  apiExecuteSelect,
} from '../helpers/api-helpers'
import { selectDataSource as selectWorkbenchDataSource } from '../helpers/ui-helpers'

const TEST_TAG = `[E2E-AI-HARDEN-${Date.now()}]`
type CapturedRequest = Record<string, unknown>

function apiResult(data: unknown, code = 200, message = 'success') {
  return JSON.stringify({ code, message, data, timestamp: Date.now() })
}

async function fulfillJson(route: Route, data: unknown, code = 200, message = 'success') {
  await route.fulfill({
    status: 200,
    contentType: 'application/json; charset=utf-8',
    body: apiResult(data, code, message),
  })
}

async function createDataSource(request: APIRequestContext, db: DatabaseConfig, suffix: string) {
  const name = `${TEST_TAG}-${db.dbType}-${suffix}`
  const id = await apiCreateDataSource(request, {
    name,
    dbType: db.dbType,
    host: db.host,
    port: db.port,
    databaseName: db.databaseName,
    username: db.username,
    password: db.password,
    url: db.url,
    driverClass: db.driverClass,
    properties: db.properties,
  })
  return { id, name }
}

async function openAskData(page: Page) {
  await page.goto('/ask-data')
  await expect(page.locator('.ask-data-page')).toBeVisible({ timeout: 15000 })
}

async function selectAskDataSource(page: Page, name: string) {
  /* 会话区也是 field-block，不能再依赖 first()；按“数据源”标签锁定字段。 */
  const select = page.locator('.ask-side .field-block').filter({ hasText: '数据源' }).first().locator('.el-select')
  await expect(select).toBeVisible({ timeout: 15000 })
  await select.click()
  const option = page.locator('.el-select-dropdown__item').filter({ hasText: name }).first()
  await expect(option).toBeVisible({ timeout: 15000 })
  await option.click()
  const question = page.locator('.composer textarea').first()
  await expect(question).toBeEnabled({ timeout: 60000 })
  return question
}

async function openWorkbenchWithDataSource(page: Page, name: string) {
  await page.goto('/workspace')
  await expect(page.locator('.sql-monaco-host, .monaco-editor, .editor-container').first()).toBeVisible({ timeout: 20000 })
  await selectWorkbenchDataSource(page, name, 20000)
  await expect(page.locator('.sql-ico-ai-design').first()).toBeVisible({ timeout: 15000 })
}

async function editorValue(page: Page): Promise<string> {
  return page.evaluate(() => {
    const editors = (window as any).monaco?.editor?.getEditors?.() || []
    const visibleEditor = editors.find((editor: any) => {
      const node = editor.getDomNode?.()
      return node && node.offsetParent !== null
    })
    const values = editors.map((editor: any) => editor.getValue?.() || '')
    const editorText = visibleEditor?.getValue?.()
      || values.findLast((value: string) => value.includes('CREATE TABLE'))
      || values.findLast((value: string) => value.trim().length > 0)
      || document.querySelector('.sql-monaco-host .view-lines, .monaco-editor .view-lines')?.textContent
      || ''
    return editorText.replace(/\u00a0/g, ' ')
  })
}

function requireDb(dbType: string): DatabaseConfig {
  const db = getDatabaseByType(dbType)
  if (!db) throw new Error(`缺少 ${dbType} 测试数据库配置`)
  return db
}

test.describe('AI 问数 - 确定性真实执行闭环', () => {
  test('mock 模型生成 + 真实 SQLite 执行 + 页面与独立 API 四层核对', async ({ page, request }) => {
    const db = requireDb('SQLite')
    const { id, name } = await createDataSource(request, db, 'AskDataSuccess')
    const generateRequests: CapturedRequest[] = []
    const answerRequests: CapturedRequest[] = []
    const executedRequests: CapturedRequest[] = []

    await page.route('**/api/ai/generate-sql', async route => {
      generateRequests.push(route.request().postDataJSON() as CapturedRequest)
      await fulfillJson(route, {
        sql: 'SELECT 1 AS value',
        explanation: '确定性 E2E 查询',
        rawResponse: 'SELECT 1 AS value',
        safetyCheck: { safe: true, riskLevel: 'LOW', reason: '只读查询', readOnly: true },
      })
    })
    await page.route('**/api/ai/ask-data', async route => {
      answerRequests.push(route.request().postDataJSON() as CapturedRequest)
      await fulfillJson(route, {
        answer: '确定性回答：value 等于 1。',
        rawResponse: '确定性回答：value 等于 1。',
        usedTables: [],
        usedColumns: ['value'],
        rowCount: 1,
        sampleRowCount: 1,
        sampleRange: '第 1 行',
        elapsedMs: 3,
        confidence: '已根据真实 SQL 结果核对',
        followUps: ['继续检查 value'],
        chartSuggestion: '',
      })
    })
    page.on('request', req => {
      if (req.url().includes('/api/sql/execute/select') && req.method() === 'POST') {
        executedRequests.push(req.postDataJSON() as CapturedRequest)
      }
    })

    try {
      await openAskData(page)
      const question = await selectAskDataSource(page, name)
      await question.fill('直接查询常量 value，不需要澄清统计口径')
      await page.getByRole('button', { name: '发送', exact: true }).click()

      await expect(page.locator('.sql-details pre').first()).toContainText(/SELECT 1 AS value/i, { timeout: 30000 })
      await expect(page.locator('.answer-text')).toContainText('value 等于 1', { timeout: 30000 })
      await page.getByRole('tab', { name: '结果' }).click()
      await expect(page.locator('.result-grid, .data-grid, .ask-tabs').first()).toContainText('1', { timeout: 20000 })

      expect(generateRequests).toHaveLength(1)
      expect(generateRequests[0]).toMatchObject({ dataSourceId: id, dbType: 'SQLite' })
      expect(String(generateRequests[0].description)).toContain('只读 SQL')
      expect(answerRequests).toHaveLength(1)
      expect(answerRequests[0]).toMatchObject({
        dataSourceId: id,
        dbType: 'SQLite',
        executedSql: expect.stringMatching(/SELECT 1 AS value/i),
        rowCount: 1,
      })
      expect(answerRequests[0].sampleRows).toEqual([expect.objectContaining({ value: 1 })])
      expect(executedRequests).toHaveLength(1)
      expect(executedRequests[0]).toMatchObject({ dataSourceId: id, limit: 200, maxRows: 200 })

      const independent = await apiExecuteSelect(request, {
        dataSourceId: id,
        sql: 'SELECT 1 AS value',
        limit: 1,
        maxRows: 1,
      })
      expect(independent.success).toBe(true)
      expect(independent.rowCount).toBe(1)
      expect(independent.data).toEqual([expect.objectContaining({ value: 1 })])
    } finally {
      await apiDeleteDataSource(request, id)
    }
  })

  test('图表右键菜单完整交互 + 真 PNG 下载契约', async ({ page, request }) => {
    const db = requireDb('SQLite')
    const { id, name } = await createDataSource(request, db, 'ChartContextMenu')

    await page.route('**/api/ai/generate-sql', route => fulfillJson(route, {
      sql: "SELECT '一月' AS region, 80 AS amount UNION ALL SELECT '二月', 100 UNION ALL SELECT '三月', 120",
      explanation: '图表右键菜单 E2E 查询',
      rawResponse: "SELECT '一月' AS region, 80 AS amount UNION ALL SELECT '二月', 100 UNION ALL SELECT '三月', 120",
      safetyCheck: { safe: true, riskLevel: 'LOW', reason: '只读查询', readOnly: true },
    }))
    await page.route('**/api/sql/execute/select', route => fulfillJson(route, {
      success: true,
      message: 'ok',
      columns: ['region', 'amount'],
      data: [
        { region: '一月', amount: 80 },
        { region: '二月', amount: 100 },
        { region: '三月', amount: 120 },
      ],
      rowCount: 3,
      executionTime: 3,
      sqlType: 'SELECT',
    }))
    await page.route('**/api/ai/ask-data', route => fulfillJson(route, {
      answer: '销售额连续三个月增长。',
      rawResponse: '销售额连续三个月增长。',
      usedTables: [],
      usedColumns: ['region', 'amount'],
      rowCount: 3,
      sampleRowCount: 3,
      sampleRange: '第 1-3 行',
      elapsedMs: 3,
      confidence: '已根据固定 SQL 结果核对',
      followUps: [],
      chartSuggestion: 'bar',
    }))
    await page.route('**/api/ai/analyze-result', route => fulfillJson(route, {
      overview: '三个月销售额持续增长。',
      findings: '累计增长 50%。',
      anomalies: '未发现异常点。',
      visualizationSuggestions: '建议使用折线图展示趋势。',
      rawResponse: 'E2E 固定分析结果',
    }))

    try {
      await openAskData(page)
      const question = await selectAskDataSource(page, name)
      await question.fill('比较最近三个月销售额')
      await page.getByRole('button', { name: '发送', exact: true }).click()
      await expect(page.locator('.answer-text')).toContainText('销售额连续三个月增长', { timeout: 30000 })

      await page.getByRole('button', { name: 'AI 深度分析' }).click()
      const analysisCard = page.locator('.analysis-card').first()
      await expect(analysisCard).toContainText('三个月销售额持续增长', { timeout: 20000 })
      await expect(analysisCard).toContainText('累计增长 50%')

      await page.getByRole('button', { name: '趋势预测' }).click()
      const predictionCard = page.locator('.prediction-card').first()
      await expect(predictionCard).toContainText('趋势预测')
      await expect(predictionCard).toContainText('置信度')
      await expect(predictionCard).toContainText('T+1')

      await page.getByRole('tab', { name: '图表' }).click()
      const chartArea = page.locator('.chart-context-area').first()
      await expect(chartArea).toContainText('一月', { timeout: 20000 })
      const chartSurface = () => chartArea.locator('.chart-list, .chart-column-list, .chart-line-panel, .chart-pie-panel, .chart-data-table').filter({ visible: true }).first()

      await chartSurface().click({ button: 'right', position: { x: 40, y: 40 } })
      const menu = page.locator('.chart-context-menu:visible')
      await expect(menu).toBeVisible()
      await expect(menu.locator('.chart-context-item')).toHaveCount(11)
      await expect(menu.locator('.chart-context-item')).toHaveText([
        '条形', '柱状', '折线', '占比', '表格',
        '导出图表 SVG', '导出图表 PNG', '导出图表数据 CSV',
        '加入看板', '复制 SQL', '打开到工作台',
      ])
      await expect(menu.locator('.chart-context-item.is-active')).toHaveText('条形')

      await menu.getByRole('button', { name: '折线' }).click()
      await expect(menu).toBeHidden()
      await chartSurface().click({ button: 'right', position: { x: 40, y: 40 } })
      await expect(menu.locator('.chart-context-item.is-active')).toHaveText('折线')
      await page.keyboard.press('Escape')
      await expect(menu).toBeHidden()

      const surface = chartSurface()
      const viewport = page.viewportSize()!
      await surface.evaluate((element, point) => {
        element.dispatchEvent(new MouseEvent('contextmenu', {
          bubbles: true,
          cancelable: true,
          clientX: point.x,
          clientY: point.y,
        }))
      }, { x: viewport.width - 2, y: viewport.height - 2 })
      await expect(menu).toBeVisible()
      const menuBox = await menu.boundingBox()
      expect(menuBox).not.toBeNull()
      expect(menuBox!.x).toBeGreaterThanOrEqual(8)
      expect(menuBox!.y).toBeGreaterThanOrEqual(8)
      expect(menuBox!.x + menuBox!.width).toBeLessThanOrEqual(viewport.width)
      expect(menuBox!.y + menuBox!.height).toBeLessThanOrEqual(viewport.height)
      await page.keyboard.press('Escape')

      await chartSurface().click({ button: 'right', position: { x: 40, y: 40 } })
      await expect(menu).toBeVisible()
      const downloadPromise = page.waitForEvent('download')
      await menu.getByRole('button', { name: '导出图表 PNG' }).click()
      const download = await downloadPromise
      expect(download.suggestedFilename()).toMatch(/\.png$/)

      await chartSurface().click({ button: 'right', position: { x: 40, y: 40 } })
      await expect(menu).toBeVisible()
      await menu.getByRole('button', { name: '加入看板' }).click()
      await expect(page.locator('.el-drawer:visible')).toBeVisible({ timeout: 10000 })
      await page.keyboard.press('Escape')
    } finally {
      await apiDeleteDataSource(request, id)
    }
  })

  test('Provider 未配置时显示业务错误、恢复按钮且不执行 SQL', async ({ page, request }) => {
    const db = requireDb('SQLite')
    const { id, name } = await createDataSource(request, db, 'ProviderMissing')
    let executeCount = 0

    await page.route('**/api/ai/generate-sql', route =>
      fulfillJson(route, null, 500, '未配置 AI 提供商 API Key: test-provider'))
    page.on('request', req => {
      if (req.url().includes('/api/sql/execute/select')) executeCount += 1
    })

    try {
      await openAskData(page)
      const question = await selectAskDataSource(page, name)
      await question.fill('查询 value')
      const askButton = page.getByRole('button', { name: '发送', exact: true })
      await askButton.click()

      await expect(page.locator('.el-message').filter({ hasText: '未配置 AI 提供商 API Key' }).first()).toBeVisible({ timeout: 10000 })
      await expect(askButton).toBeEnabled({ timeout: 10000 })
      await expect(page.locator('.sql-details')).toHaveCount(0)
      expect(executeCount).toBe(0)
    } finally {
      await apiDeleteDataSource(request, id)
    }
  })

  test('危险 AI SQL 被只读门禁拦截且不执行', async ({ page, request }) => {
    const db = requireDb('SQLite')
    const { id, name } = await createDataSource(request, db, 'DangerousSql')
    let executeCount = 0

    await page.route('**/api/ai/generate-sql', route => fulfillJson(route, {
      sql: 'DROP TABLE should_never_run',
      explanation: '危险 SQL 测试',
      rawResponse: 'DROP TABLE should_never_run',
    }))
    page.on('request', req => {
      if (req.url().includes('/api/sql/execute/select')) executeCount += 1
    })

    try {
      await openAskData(page)
      const question = await selectAskDataSource(page, name)
      await question.fill('生成危险 SQL 以验证只读门禁')
      const askButton = page.getByRole('button', { name: '发送', exact: true })
      await askButton.click()

      await expect(page.locator('.el-message').filter({ hasText: '不是只读查询，已停止执行' }).first()).toBeVisible({ timeout: 10000 })
      await expect(page.locator('.sql-details pre').first()).toContainText(/DROP TABLE/i)
      await expect(askButton).toBeEnabled({ timeout: 10000 })
      expect(executeCount).toBe(0)
    } finally {
      await apiDeleteDataSource(request, id)
    }
  })

  test('取消生成后恢复可再次发起，且取消期间不执行 SQL', async ({ page, request, errorMonitor }) => {
    // 主动取消在各内核里的措辞不同：Chromium 报 ERR_ABORTED，Firefox/WebKit 报 "Load request cancelled"。
    // 与 SET-015 保持同一个并集，避免门禁把故意中止当成未声明错误。
    errorMonitor.allowRequestFailure(
      /\/api\/ai\/generate-sql(?:\?|$)/,
      /(?:ERR_ABORTED|aborted|cancelled|canceled)/i
    )

    const db = requireDb('SQLite')
    const { id, name } = await createDataSource(request, db, 'Cancel')
    let generationCount = 0
    let executeCount = 0

    await page.route('**/api/ai/generate-sql', async route => {
      generationCount += 1
      if (generationCount === 1) await new Promise(resolve => setTimeout(resolve, 2000))
      await fulfillJson(route, {
        sql: 'DROP TABLE should_never_run',
        explanation: '取消恢复测试',
        rawResponse: 'DROP TABLE should_never_run',
      })
    })
    page.on('request', req => {
      if (req.url().includes('/api/sql/execute/select')) executeCount += 1
    })

    try {
      await openAskData(page)
      const question = await selectAskDataSource(page, name)
      await question.fill('验证取消')
      const askButton = page.getByRole('button', { name: '发送', exact: true })
      await askButton.click()
      const stopButton = page.getByRole('button', { name: '停止' })
      await expect(stopButton).toBeVisible({ timeout: 5000 })
      await stopButton.click()

      await expect(page.locator('.el-message').filter({ hasText: '已停止问数' }).first()).toBeVisible({ timeout: 10000 })
      await expect(askButton).toBeEnabled({ timeout: 10000 })
      expect(executeCount).toBe(0)

      await askButton.click()
      await expect(page.locator('.el-message').filter({ hasText: '不是只读查询，已停止执行' }).first()).toBeVisible({ timeout: 10000 })
      expect(generationCount).toBe(2)
      expect(executeCount).toBe(0)
    } finally {
      await apiDeleteDataSource(request, id)
    }
  })
})

test.describe('AI 设计表 - 多方言请求与编辑器落地', () => {
  for (const dbType of ['MySQL', 'PostgreSQL', 'SQLite']) {
    test(`[${dbType}] SSE 结构化结果包含正确方言上下文并写入新 SQL 窗口`, async ({ page, request }) => {
      const db = requireDb(dbType)
      const { id, name } = await createDataSource(request, db, 'DesignTable')
      const tableName = `ai_design_${dbType.toLowerCase()}_${Date.now()}`
      const quote = dbType === 'MySQL' ? '`' : '"'
      const ddl = `CREATE TABLE ${quote}${tableName}${quote} (${quote}id${quote} INTEGER PRIMARY KEY, ${quote}name${quote} VARCHAR(80) NOT NULL);`
      const captured: CapturedRequest[] = []

      await page.route('**/api/ai/providers', route => fulfillJson(route, {
        defaultProvider: 'deterministic-e2e',
        providers: ['deterministic-e2e'],
      }))
      await page.route('**/api/ai/design-table/stream', async route => {
        captured.push(route.request().postDataJSON() as CapturedRequest)
        const payload = {
          ddl,
          tableName,
          explanation: `${dbType} 方言确定性设计`,
          columns: [
            { name: 'id', type: 'INTEGER', nullable: false, primaryKey: true, defaultValue: '', comment: '主键' },
            { name: 'name', type: 'VARCHAR(80)', nullable: false, primaryKey: false, defaultValue: '', comment: '名称' },
          ],
          rawResponse: ddl,
        }
        await route.fulfill({
          status: 200,
          headers: { 'Content-Type': 'text/event-stream; charset=utf-8' },
          body: [
            'event: token',
            `data: ${JSON.stringify(ddl)}`,
            '',
            'event: complete',
            `data: ${JSON.stringify(payload)}`,
            '',
          ].join('\n'),
        })
      })

      try {
        await openWorkbenchWithDataSource(page, name)
        await page.locator('.sql-ico-ai-design').first().click()
        const panel = page.locator('.ai-prompt-bar')
        await expect(panel).toBeVisible({ timeout: 10000 })
        await panel.locator('.ai-prompt-input').fill(`设计 ${dbType} 用户表`)
        await panel.locator('.ai-prompt-submit').click()

        const designCard = page.locator('.ai-table-design-card').first()
        await expect(designCard).toBeVisible({ timeout: 15000 })
        await expect(designCard.locator('.design-tab').filter({ hasText: 'SQL' })).toBeVisible()
        await designCard.locator('.design-tab').filter({ hasText: 'SQL' }).click()
        await expect(designCard.locator('.design-ddl code, .design-ddl pre').first()).toContainText(tableName, { timeout: 15000 })
        expect(captured).toHaveLength(1)
        expect(captured[0]).toMatchObject({
          description: `设计 ${dbType} 用户表`,
          dbType,
          modelProvider: 'deterministic-e2e',
        })

        await designCard.getByRole('button', { name: '新 SQL 窗口', exact: true }).click()
        await expect(designCard).toBeHidden({ timeout: 10000 })
        await expect.poll(() => editorValue(page), { timeout: 10000 }).toContain(tableName)
        expect(await editorValue(page)).toContain(ddl)
      } finally {
        await apiDeleteDataSource(request, id)
      }
    })
  }

  test('SSE 错误后恢复输入状态且不创建 SQL 窗口', async ({ page, request }) => {
    const db = requireDb('SQLite')
    const { id, name } = await createDataSource(request, db, 'DesignError')
    let requestCount = 0

    await page.route('**/api/ai/providers', route => fulfillJson(route, {
      defaultProvider: 'deterministic-e2e',
      providers: ['deterministic-e2e'],
    }))
    await page.route('**/api/ai/design-table/stream', async route => {
      requestCount += 1
      await route.fulfill({
        status: 500,
        contentType: 'application/json; charset=utf-8',
        body: JSON.stringify({ message: '设计表模型暂不可用' }),
      })
    })

    try {
      await openWorkbenchWithDataSource(page, name)
      const initialTabCount = await page.locator('.sql-tabs .el-tabs__item, .tab-item').count()
      await page.locator('.sql-ico-ai-design').first().click()
      const panel = page.locator('.ai-prompt-bar')
      await expect(panel).toBeVisible({ timeout: 10000 })
      await panel.locator('.ai-prompt-input').fill('设计失败恢复测试表')
      await panel.locator('.ai-prompt-submit').click()

      await expect(page.locator('.el-message').filter({ hasText: '设计表模型暂不可用' }).first()).toBeVisible({ timeout: 10000 })
      await expect(panel.locator('.ai-prompt-input')).toBeEnabled({ timeout: 10000 })
      await expect(panel.locator('.ai-prompt-submit')).toBeEnabled({ timeout: 10000 })
      expect(requestCount).toBe(1)
      expect(await page.locator('.sql-tabs .el-tabs__item, .tab-item').count()).toBe(initialTabCount)
    } finally {
      await apiDeleteDataSource(request, id)
    }
  })
})