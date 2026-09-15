/**
 * E2E（P1）：结果集 AI 完整用户链路 —— OutputPanel 结果网格 → ResultAiDrawer → /api/ai/execute。
 *
 * 交接清单 AI 功能测试 §八 P1-1：此前该链路只有单元层（result-ai-request.spec.ts 锁请求归属
 * 与上下文冻结），缺少从真实 SQL 执行到结果问数的页面级证据。本用例补齐：
 *   1. 工作台选中 hermetic 数据源 → 执行 SQL → AG Grid 渲染 2 行结果；
 *   2. 点击结果工具栏「结果集 AI」按钮 → 抽屉展示列上下文摘要；
 *   3. 提交问题 → POST /api/ai/execute 的 payload 必须携带网格派生的冻结上下文
 *      （executedSql / columns 含推断类型 / rowCount / sampleRows / 数据源与库）；
 *   4. 回答渲染在 .answer-content。
 *
 * 全 hermetic：所有浏览器 API 由单一路由处理器显式响应，未声明请求返回 501
 * 并在用例末尾精确失败，防止静默漂移。
 */
import { test, expect, type Route } from '../fixtures/authenticated.fixture'
import { setEditorValue } from '../helpers/sql-console-helpers'
import { clickExecute, ensureAuthenticated, waitForResult } from '../helpers/ui-helpers'

const DATA_SOURCE = {
  id: 4601,
  name: 'Hermetic-ResultAI-4601',
  dbType: 'MYSQL',
  host: '127.0.0.1',
  port: 3306,
  databaseName: 'sales',
  username: 'e2e',
  status: 'CONNECTED',
}
const DATABASE = 'sales'
const SQL_TEXT = 'SELECT region, amount FROM orders ORDER BY region'
const ROWS = [
  { region: 'north', amount: 12.5 },
  { region: 'south', amount: 25.75 },
]
const ANSWER_OVERVIEW = 'E2E-RESULT-AI-OVERVIEW-4601'
const ANSWER_FINDINGS = 'E2E-RESULT-AI-FINDINGS-4601'
const QUESTION = '哪个区域的金额更高？'
const NEXT_SQL = 'SELECT region, SUM(amount) FROM orders GROUP BY region'
const NEXT_EXPLANATION = 'E2E-NEXT-QUERY-EXPLANATION-4601'

interface ApiCall {
  method: string
  path: string
  query: Record<string, string>
  payload: unknown
}

function apiResult(data: unknown, code = 200, message = 'success') {
  return JSON.stringify({ code, message, data, timestamp: Date.now() })
}

async function fulfillJson(route: Route, data: unknown) {
  await route.fulfill({
    status: 200,
    contentType: 'application/json; charset=utf-8',
    body: apiResult(data),
  })
}

test.describe('结果集 AI 工作台全链路（hermetic）', () => {
  test('结果网格 → 结果集 AI 抽屉 → /api/ai/execute 携带冻结上下文并渲染回答', async ({ page }) => {
    const calls: ApiCall[] = []
    const unexpected: string[] = []

    await page.addInitScript(() => {
      localStorage.setItem('magicdb.release.lastCheckAt', String(Date.now()))
      localStorage.removeItem('ai.sessions.workbench.v1')
      localStorage.removeItem('ai.sessions.workbench.v1.current')
      localStorage.setItem('workbench.aiPanelCollapsed', 'true')
      localStorage.setItem('workbench.outputPanelCollapsed', 'false')
      Object.defineProperty(window, 'electronAPI', {
        configurable: true,
        value: { getBackendStatus: async () => ({ running: true }) },
      })
    })

    await page.route(/^https?:\/\/[^/]+\/api(?:\/|$)/, async route => {
      const request = route.request()
      const url = new URL(request.url())
      const method = request.method()
      let payload: unknown = null
      if (request.postData() !== null) {
        try {
          payload = request.postDataJSON()
        } catch {
          payload = request.postData()
        }
      }
      calls.push({ method, path: url.pathname, query: Object.fromEntries(url.searchParams.entries()), payload })

      const notFound = async () => {
        unexpected.push(`${method} ${url.pathname}${url.search}`)
        await route.fulfill({ status: 501, contentType: 'application/json', body: apiResult(null, 501, 'hermetic 未声明') })
      }

      if (method === 'GET' && url.pathname === '/api/users/bootstrap') {
        await fulfillJson(route, {
          initialized: true, hasPassword: true, username: 'e2e-result-ai',
          displayName: 'E2E 结果集 AI', workspace: { id: 1, name: 'E2E', type: 'local', memberCount: 1 },
        })
        return
      }
      if (method === 'GET' && url.pathname === '/api/users/me') {
        await fulfillJson(route, {
          user: { id: 1, tenantId: 1, username: 'e2e-result-ai', displayName: 'E2E 结果集 AI', role: 'owner', hasPassword: true },
          workspace: { id: 1, name: 'E2E', type: 'local', memberCount: 1 },
        })
        return
      }
      if (method === 'GET' && ['/api/import/tasks', '/api/drivers/download-tasks', '/api/plugins/tools/catalog'].includes(url.pathname)) {
        await fulfillJson(route, [])
        return
      }
      if (method === 'GET' && url.pathname === '/api/settings/sql-safety') {
        await fulfillJson(route, { guardEnabled: false, readOnlyDefault: false })
        return
      }
      if (url.pathname === '/api/settings') {
        // 页面启动 GET、变更/卸载 PUT（global/shortcuts/virtual_keys 等任意 key）都直接成功
        await fulfillJson(route, '{}')
        return
      }
      if (method === 'GET' && url.pathname === '/api/db-types/capabilities') {
        await fulfillJson(route, [
          { databaseType: 'MYSQL', displayName: 'MySQL', knownType: true, schemaStrategy: 'CATALOG_ONLY', dialectFamily: 'MYSQL', identifierQuote: 'BACKTICK' },
        ])
        return
      }
      if (method === 'GET' && url.pathname === '/api/saved-queries') {
        await fulfillJson(route, [])
        return
      }
      if (method === 'GET' && url.pathname === '/api/datasource/list') {
        await fulfillJson(route, [DATA_SOURCE])
        return
      }
      if (method === 'GET' && url.pathname === '/api/metadata/databases') {
        await fulfillJson(route, [DATABASE])
        return
      }
      if (method === 'GET' && ['/api/metadata/schemas', '/api/metadata/tables'].includes(url.pathname)) {
        await fulfillJson(route, [])
        return
      }
      if (method === 'GET' && url.pathname === '/api/metadata/table-detail') {
        // 抽屉按 executedSql 推断 FROM 表并拉取表结构做上下文增强
        await fulfillJson(route, {
          tableName: url.searchParams.get('tableName') || 'orders',
          tableComment: 'E2E hermetic orders',
          columns: [
            { name: 'region', dataType: 'varchar', nullable: false, comment: '' },
            { name: 'amount', dataType: 'decimal', nullable: false, comment: '' },
          ],
          indices: [],
          foreignKeys: [],
        })
        return
      }
      if (method === 'GET' && ['/api/metadata/schema-hint', '/api/metadata/smart-schema-context'].includes(url.pathname)) {
        // 空表集合：避免触发 drawer 对 hint 表的 table-detail 拉取，保持路由面最小
        await fulfillJson(route, { tables: [], columns: {} })
        return
      }
      if (method === 'GET' && url.pathname === '/api/ai/providers') {
        await fulfillJson(route, { defaultProvider: 'hermetic', providers: ['hermetic'] })
        return
      }
      if (method === 'GET' && url.pathname.startsWith('/api/sql/history')) {
        await fulfillJson(route, { list: [], total: 0 })
        return
      }
      if (method === 'POST' && ['/api/sql/execute', '/api/sql/execute/select'].includes(url.pathname)) {
        // 工作台以 sqlType==='QUERY' 判定查询结果走网格（'SELECT' 会落成代码卡片）
        await fulfillJson(route, {
          success: true,
          message: 'E2E-SQL-EXEC-4601',
          columns: ['region', 'amount'],
          data: ROWS,
          rowCount: ROWS.length,
          executionTime: 12,
          sqlType: 'QUERY',
        })
        return
      }
      if (method === 'POST' && url.pathname === '/api/ai/execute') {
        await fulfillJson(route, { overview: ANSWER_OVERVIEW, findings: ANSWER_FINDINGS, rawResponse: 'hermetic' })
        return
      }
      if (method === 'POST' && url.pathname === '/api/ai/generate-next-query') {
        await fulfillJson(route, {
          candidates: [{ sql: NEXT_SQL, explanation: NEXT_EXPLANATION }],
          rawResponse: 'hermetic',
        })
        return
      }
      await notFound()
    })

    await page.goto('/workspace')
    await ensureAuthenticated(page)
    await expect(page.locator('.sql-monaco-host, .monaco-editor, .editor-container').first()).toBeVisible({ timeout: 20000 })

    // 选中 hermetic 数据源与数据库（与真实集成规格同一套选择器口径）
    const connSelect = page.locator('.sql-conn-select').first()
    await expect(connSelect).toBeVisible({ timeout: 15000 })
    await connSelect.click()
    await page.locator('.el-select-dropdown__item').filter({ hasText: DATA_SOURCE.name }).first().click()
    await expect(connSelect).toContainText(DATA_SOURCE.name)

    const dbSelect = page.locator('.sql-db-select').first()
    await expect(dbSelect).toBeVisible({ timeout: 15000 })
    await dbSelect.click()
    await page.locator('.el-select-dropdown__item').filter({ hasText: DATABASE }).first().click()

    await setEditorValue(page, SQL_TEXT)
    await clickExecute(page)
    await waitForResult(page)
    await expect(page.locator('.result .ag-row').first()).toBeVisible({ timeout: 15000 })
    await expect(page.locator('.result').getByText('north')).toBeVisible()

    // 打开结果集 AI 抽屉
    const aiBtn = page.locator('.result-ai-btn').first()
    await expect(aiBtn, '结果工具栏必须有结果集 AI 按钮').toBeVisible({ timeout: 10000 })
    await aiBtn.click()
    const drawer = page.locator('.result-ai-drawer').first()
    await expect(drawer).toBeVisible({ timeout: 10000 })
    // 上下文摘要体现执行库与结果规模；列名的精确断言在下方请求契约中
    await expect(drawer.locator('.context-summary, .context-section').first()).toContainText('sales')
    await expect(drawer.locator('.context-summary, .context-section').first()).toContainText('2 行')

    // 提交问题
    const questionBox = drawer.locator('textarea').first()
    await expect(questionBox).toBeVisible()
    await questionBox.fill(QUESTION)
    await drawer.getByRole('button', { name: '提交', exact: true }).click()

    await expect(drawer.locator('.answer-content').first()).toContainText(ANSWER_OVERVIEW, { timeout: 15000 })

    // 请求契约：/api/ai/execute 携带网格派生的冻结上下文
    const aiCalls = calls.filter(call => call.path === '/api/ai/execute')
    expect(aiCalls, '结果集 AI 必须恰好发起一次 /api/ai/execute').toHaveLength(1)
    const payload = aiCalls[0].payload as Record<string, unknown>
    expect(payload.question).toBe(QUESTION)
    expect(payload.executedSql).toBe(SQL_TEXT)
    expect(payload.dataSourceId).toBe(DATA_SOURCE.id)
    expect(payload.databaseName).toBe(DATABASE)
    expect(payload.rowCount).toBe(2)
    const columns = payload.columns as Array<Record<string, unknown>>
    expect(columns.map(column => column.name)).toEqual(['region', 'amount'])
    // 列类型从样例推断：region → string，amount → number
    expect(columns[0].dataType).toBe('string')
    expect(columns[1].dataType).toBe('number')
    expect(payload.sampleRows).toEqual(ROWS)

    // 下一步 SQL：按钮 → /api/ai/generate-next-query → 候选渲染 → 打开转新查询页
    const nextBtn = drawer.getByRole('button', { name: '下一步 SQL', exact: true })
    await expect(nextBtn).toBeEnabled()
    await nextBtn.click()
    const nextSection = drawer.locator('.next-query-section')
    await expect(nextSection).toBeVisible({ timeout: 15000 })
    await expect(nextSection.locator('.next-query-sql').first()).toContainText('GROUP BY region')
    await expect(nextSection).toContainText(NEXT_EXPLANATION)

    const nextCalls = calls.filter(call => call.path === '/api/ai/generate-next-query')
    expect(nextCalls, '下一步 SQL 必须恰好发起一次请求').toHaveLength(1)
    const nextPayload = nextCalls[0].payload as Record<string, unknown>
    expect(nextPayload.executedSql).toBe(SQL_TEXT)
    expect(String(nextPayload.intent).length).toBeGreaterThan(0)
    expect(nextPayload.rowCount).toBe(2)
    expect((nextPayload.columns as Array<Record<string, unknown>>).map(c => c.name)).toEqual(['region', 'amount'])

    // 打开候选 → 抽屉关闭，新查询页编辑器渲染候选 SQL
    // （隐藏 textarea 的 value 只同步选区，无选区时为空；改读渲染层 .view-lines）
    await nextSection.getByRole('button', { name: '在新查询页打开', exact: true }).first().click()
    await expect(drawer).toBeHidden({ timeout: 10000 })
    await expect
      .poll(() => page.evaluate(() =>
        Array.from(document.querySelectorAll('.monaco-editor .view-lines'))
          .map(el => (el.textContent || '').replace(/\s+/g, ' '))
          .join('\n')), { timeout: 10000, message: '候选 SQL 未进入新查询页' })
      .toContain('GROUP BY region')

    expect(unexpected, '所有工作台 API 都必须有显式 hermetic handler').toEqual([])
  })
})
