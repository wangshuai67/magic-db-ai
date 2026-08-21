/**
 * AI 问数看板持久化 hermetic 用户旅程：两轮问数后创建看板，刷新并独立回查持久状态。
 */
import {
  expect,
  test,
  type Route,
} from '../fixtures/authenticated.fixture'

type ApiCall = {
  method: string
  path: string
  query: Record<string, string>
  payload: unknown
}

type DashboardPayload = {
  name: string
  description: string
  layout: string
}

type PersistedDashboard = DashboardPayload & {
  id: number
  createTime: string
  updateTime: string
}

const FIXED_NOW = new Date('2026-08-05T03:04:00.000Z')
const FIXED_TIMESTAMP = FIXED_NOW.getTime()
const DASHBOARD_ID = 4201
const DATA_SOURCE = {
  id: 4201,
  name: 'E2E-AI-看板数据源-4201',
  dbType: 'MySQL',
  databaseName: 'ask_dashboard_db_4201',
}
const SCHEMA_NAME = 'public'
const TABLE_NAME = 'orders_4201'
const FIRST_QUESTION = '各地区销售额'
const FOLLOW_UP_QUESTION = '只看最近 7 天'
const FIRST_SQL_SOURCE = `SELECT region, amount FROM ${TABLE_NAME}`
const FIRST_SQL = `${FIRST_SQL_SOURCE}\nLIMIT 200`
const SECOND_SQL_SOURCE = `SELECT region, amount FROM ${TABLE_NAME} WHERE day >= CURRENT_DATE - 7`
const SECOND_SQL = `${SECOND_SQL_SOURCE}\nLIMIT 200`
const SCHEMA_CONTEXT = [
  `Table: ${TABLE_NAME}`,
  '  - region varchar',
  '  - amount decimal',
  '  - day date',
].join('\n')
const FIRST_ROWS = [
  { region: 'E2E-华东-首轮-4201', amount: 420101 },
  { region: 'E2E-华南-首轮-4201', amount: 420102 },
]
const SECOND_ROWS = [
  { region: 'E2E-华东-追问-4201', amount: 742011 },
  { region: 'E2E-华南-追问-4201', amount: 742012 },
  { region: 'E2E-华北-追问-4201', amount: 742013 },
]
const FIRST_ANSWER = 'E2E-ANSWER-ROUND-1-4201：首轮地区销售额已核对。'
const SECOND_ANSWER = 'E2E-ANSWER-ROUND-2-4201：最近 7 天地区销售额已核对。'

function envelope(data: unknown, code = 200, message = 'success') {
  return {
    code,
    message,
    data,
    timestamp: FIXED_TIMESTAMP,
  }
}

async function fulfillJson(route: Route, data: unknown) {
  await route.fulfill({
    status: 200,
    contentType: 'application/json; charset=utf-8',
    body: JSON.stringify(envelope(data)),
  })
}

function callsOf(calls: ApiCall[], method: string, path: string) {
  return calls.filter(call => call.method === method && call.path === path)
}

function callCountMap(calls: ApiCall[]) {
  return Object.fromEntries(
    [...new Set(calls.map(call => `${call.method} ${call.path}`))]
      .sort()
      .map(key => [key, calls.filter(call => `${call.method} ${call.path}` === key).length]),
  )
}

test('AI 问数两轮后加入看板，reload 后独立 GET 保留 SQL 与 widget payload', async ({ page }) => {
  const calls: ApiCall[] = []
  const unexpectedCalls: ApiCall[] = []
  let generateCount = 0
  let executeCount = 0
  let answerCount = 0
  let persistedDashboard: PersistedDashboard | null = null

  await page.clock.setFixedTime(FIXED_NOW)
  await page.addInitScript(() => {
    localStorage.removeItem('ai.sessions.askdata.v1')
    localStorage.removeItem('ai.sessions.askdata.v1.current')
    localStorage.setItem('magicdb.release.lastCheckAt', String(Date.now()))
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        getBackendStatus: async () => ({ running: true }),
      },
    })
  })

  // 所有浏览器 API 都由单一 hermetic 路由显式响应；未声明请求返回 501 并在末尾精确失败。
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

    const call: ApiCall = {
      method,
      path: url.pathname,
      query: Object.fromEntries(url.searchParams.entries()),
      payload,
    }
    calls.push(call)

    if (method === 'GET' && url.pathname === '/api/users/bootstrap') {
      await fulfillJson(route, {
        initialized: true,
        hasPassword: true,
        username: 'e2e-dashboard-4201',
        displayName: 'E2E 看板用户 4201',
        workspace: { id: 1, name: 'E2E 看板工作区 4201', type: 'local', memberCount: 1 },
      })
      return
    }
    if (method === 'GET' && url.pathname === '/api/users/me') {
      await fulfillJson(route, {
        user: {
          id: 1,
          tenantId: 1,
          username: 'e2e-dashboard-4201',
          displayName: 'E2E 看板用户 4201',
          role: 'owner',
          hasPassword: true,
        },
        workspace: { id: 1, name: 'E2E 看板工作区 4201', type: 'local', memberCount: 1 },
      })
      return
    }
    if (method === 'GET' && url.pathname === '/api/import/tasks') {
      await fulfillJson(route, [])
      return
    }
    if (method === 'GET' && url.pathname === '/api/drivers/download-tasks') {
      await fulfillJson(route, [])
      return
    }
    if (method === 'GET' && url.pathname === '/api/plugins/tools/catalog') {
      await fulfillJson(route, [])
      return
    }
    if (method === 'GET' && url.pathname === '/api/settings'
      && (url.searchParams.get('key') === 'global' || url.searchParams.get('key') === 'shortcuts')) {
      await fulfillJson(route, '{}')
      return
    }
    if (method === 'GET' && url.pathname === '/api/db-types/capabilities') {
      await fulfillJson(route, [])
      return
    }
    if (method === 'GET' && url.pathname === '/api/datasource/list') {
      await fulfillJson(route, [DATA_SOURCE])
      return
    }
    if (method === 'GET' && url.pathname === '/api/metadata/databases') {
      await fulfillJson(route, [DATA_SOURCE.databaseName])
      return
    }
    if (method === 'GET' && url.pathname === '/api/metadata/schemas') {
      await fulfillJson(route, [SCHEMA_NAME])
      return
    }
    if (method === 'GET' && url.pathname === '/api/metadata/tables') {
      await fulfillJson(route, [TABLE_NAME])
      return
    }
    if (method === 'GET' && url.pathname === '/api/metadata/table-detail') {
      await fulfillJson(route, {
        tableName: TABLE_NAME,
        tableComment: 'E2E-TABLE-COMMENT-4201',
        columns: [
          { columnName: 'region', dataType: 'varchar', columnSize: 64, decimalDigits: null, nullable: false, defaultValue: '', columnComment: 'E2E-REGION-4201', primaryKey: false, autoIncrement: false },
          { columnName: 'amount', dataType: 'decimal', columnSize: 18, decimalDigits: 2, nullable: false, defaultValue: '0', columnComment: 'E2E-AMOUNT-4201', primaryKey: false, autoIncrement: false },
          { columnName: 'day', dataType: 'date', columnSize: 10, decimalDigits: null, nullable: false, defaultValue: '', columnComment: 'E2E-DAY-4201', primaryKey: false, autoIncrement: false },
        ],
        indices: [],
        foreignKeys: [],
        checkConstraints: [],
        triggers: [],
      })
      return
    }
    if (method === 'GET' && url.pathname === '/api/metadata/smart-schema-context') {
      await fulfillJson(route, {
        tables: [TABLE_NAME],
        columns: { [TABLE_NAME]: ['region', 'amount', 'day'] },
        columnDetails: { [TABLE_NAME]: ['region varchar', 'amount decimal', 'day date'] },
      })
      return
    }
    if (method === 'POST' && url.pathname === '/api/ai/generate-sql') {
      generateCount += 1
      if (generateCount === 1) {
        await fulfillJson(route, {
          sql: FIRST_SQL_SOURCE,
          explanation: 'E2E-GENERATE-ROUND-1-4201',
          rawResponse: FIRST_SQL_SOURCE,
        })
        return
      }
      if (generateCount === 2) {
        await fulfillJson(route, {
          sql: SECOND_SQL_SOURCE,
          explanation: 'E2E-GENERATE-ROUND-2-4201',
          rawResponse: SECOND_SQL_SOURCE,
        })
        return
      }
    }
    if (method === 'POST' && url.pathname === '/api/sql/execute/select') {
      executeCount += 1
      if (executeCount === 1) {
        await fulfillJson(route, {
          success: true,
          message: 'E2E-SQL-ROUND-1-4201',
          columns: ['region', 'amount'],
          data: FIRST_ROWS,
          rowCount: FIRST_ROWS.length,
          executionTime: 18,
          sqlType: 'SELECT',
        })
        return
      }
      if (executeCount === 2) {
        await fulfillJson(route, {
          success: true,
          message: 'E2E-SQL-ROUND-2-4201',
          columns: ['region', 'amount'],
          data: SECOND_ROWS,
          rowCount: SECOND_ROWS.length,
          executionTime: 9,
          sqlType: 'SELECT',
        })
        return
      }
    }
    if (method === 'POST' && url.pathname === '/api/ai/ask-data') {
      answerCount += 1
      if (answerCount === 1) {
        await fulfillJson(route, {
          answer: FIRST_ANSWER,
          rawResponse: FIRST_ANSWER,
          usedTables: [TABLE_NAME],
          usedColumns: ['region', 'amount'],
          rowCount: FIRST_ROWS.length,
          sampleRowCount: FIRST_ROWS.length,
          sampleRange: 'E2E-SAMPLE-ROUND-1-4201',
          elapsedMs: 31,
          confidence: 'E2E-CONFIDENCE-ROUND-1-4201',
          followUps: [FOLLOW_UP_QUESTION],
          chartSuggestion: '柱状图对比',
        })
        return
      }
      if (answerCount === 2) {
        await fulfillJson(route, {
          answer: SECOND_ANSWER,
          rawResponse: SECOND_ANSWER,
          usedTables: [TABLE_NAME],
          usedColumns: ['region', 'amount'],
          rowCount: SECOND_ROWS.length,
          sampleRowCount: SECOND_ROWS.length,
          sampleRange: 'E2E-SAMPLE-ROUND-2-4201',
          elapsedMs: 17,
          confidence: 'E2E-CONFIDENCE-ROUND-2-4201',
          followUps: [],
          chartSuggestion: '折线图趋势',
        })
        return
      }
    }
    if (method === 'POST' && url.pathname === '/api/bi/dashboard') {
      const dashboardPayload = structuredClone(payload as DashboardPayload)
      persistedDashboard = {
        id: DASHBOARD_ID,
        ...dashboardPayload,
        createTime: '2026-08-05T03:04:00.000Z',
        updateTime: '2026-08-05T03:04:00.000Z',
      }
      await fulfillJson(route, persistedDashboard)
      return
    }
    if (method === 'GET' && url.pathname === `/api/bi/dashboard/${DASHBOARD_ID}` && persistedDashboard) {
      await fulfillJson(route, persistedDashboard)
      return
    }

    unexpectedCalls.push(call)
    await route.fulfill({
      status: 501,
      contentType: 'application/json; charset=utf-8',
      body: JSON.stringify(envelope(null, 501, `未声明的 E2E API：${method} ${url.pathname}${url.search}`)),
    })
  })

  await page.goto('/ask-data')
  await expect(page.locator('.ask-data-page')).toBeVisible()

  const dataSourceSelect = page
    .locator('.ask-side .field-block')
    .filter({ hasText: '数据源' })
    .first()
    .locator('.el-select')
  const composer = page.locator('.composer textarea')
  const turns = page.locator('.ask-turn')

  await expect(dataSourceSelect).toContainText(DATA_SOURCE.name)
  await expect(composer).toBeEnabled()
  await expect(page.locator('.table-item').filter({ hasText: TABLE_NAME })).toContainText('E2E-TABLE-COMMENT-4201')

  await composer.fill(FIRST_QUESTION)
  await page.getByRole('button', { name: '发送', exact: true }).click()

  await expect(turns).toHaveCount(1)
  const firstTurn = turns.nth(0)
  await expect(firstTurn.locator('.question-bubble')).toHaveText(FIRST_QUESTION)
  await expect(firstTurn.locator('.markdown-content')).toHaveText(FIRST_ANSWER)
  await expect(firstTurn.locator('.sql-details pre')).toHaveText(FIRST_SQL)
  await expect(firstTurn.locator('.explain-text')).toHaveText('E2E-GENERATE-ROUND-1-4201')
  await expect(firstTurn.locator('.evidence-grid')).toContainText('E2E-SAMPLE-ROUND-1-4201')
  await expect(firstTurn.locator('.evidence-note')).toHaveText('E2E-CONFIDENCE-ROUND-1-4201')
  await expect(firstTurn.locator('.panel-meta')).toHaveText('2 行 · 18 ms')
  await expect(firstTurn.locator('.result-grid').locator('.ag-center-cols-container .ag-row')).toHaveCount(FIRST_ROWS.length)
  for (const row of FIRST_ROWS) {
    await expect(firstTurn.locator('.result-grid').getByText(row.region, { exact: true })).toBeVisible()
    await expect(firstTurn.locator('.result-grid').getByText(String(row.amount), { exact: true })).toBeVisible()
  }

  await firstTurn.locator('.follow-up-chip').filter({ hasText: FOLLOW_UP_QUESTION }).click()

  await expect(turns).toHaveCount(2)
  const secondTurn = turns.nth(1)
  await expect(secondTurn.locator('.question-bubble')).toHaveText(FOLLOW_UP_QUESTION)
  await expect(secondTurn.locator('.markdown-content')).toHaveText(SECOND_ANSWER)
  await expect(secondTurn.locator('.sql-details pre')).toHaveText(SECOND_SQL)
  await expect(secondTurn.locator('.explain-text')).toHaveText('E2E-GENERATE-ROUND-2-4201')
  await expect(secondTurn.locator('.evidence-grid')).toContainText('E2E-SAMPLE-ROUND-2-4201')
  await expect(secondTurn.locator('.evidence-note')).toHaveText('E2E-CONFIDENCE-ROUND-2-4201')
  await expect(secondTurn.locator('.panel-meta')).toHaveText('3 行 · 9 ms')
  await expect(secondTurn.locator('.result-grid').locator('.ag-center-cols-container .ag-row')).toHaveCount(SECOND_ROWS.length)
  for (const row of SECOND_ROWS) {
    await expect(secondTurn.locator('.result-grid').getByText(row.region, { exact: true })).toBeVisible()
    await expect(secondTurn.locator('.result-grid').getByText(String(row.amount), { exact: true })).toBeVisible()
  }

  await secondTurn.getByRole('tab', { name: '图表' }).click()
  await expect(secondTurn.locator('.chart-line-legend span')).toHaveText([
    `${SECOND_ROWS[0].region}：742,011`,
    `${SECOND_ROWS[1].region}：742,012`,
    `${SECOND_ROWS[2].region}：742,013`,
  ])
  await secondTurn.getByRole('tab', { name: '结果' }).click()
  await expect(secondTurn.locator('.result-grid').locator('.ag-center-cols-container .ag-row')).toHaveCount(SECOND_ROWS.length)
  for (const row of SECOND_ROWS) {
    await expect(secondTurn.locator('.result-grid').getByText(row.region, { exact: true })).toBeVisible()
    await expect(secondTurn.locator('.result-grid').getByText(String(row.amount), { exact: true })).toBeVisible()
  }

  await secondTurn.getByRole('tab', { name: '图表' }).click()
  const chartSurface = secondTurn.locator('.chart-line-panel')
  await expect(chartSurface).toBeVisible()
  await chartSurface.click({ button: 'right', position: { x: 40, y: 40 } })
  const menu = page.locator('.chart-context-menu:visible')
  await expect(menu).toBeVisible()
  await menu.getByRole('button', { name: '加入看板', exact: true }).click()

  const drawer = page.locator('.el-drawer:visible')
  await expect(drawer).toContainText('选择图表加入看板')
  await expect(drawer.locator('.chart-item')).toHaveCount(2)
  const secondChart = drawer.locator('.chart-item').filter({ hasText: FOLLOW_UP_QUESTION })
  await secondChart.click()
  await expect(drawer.locator('.selected-count')).toHaveText('已选 1 个')

  const dashboardName = await page.evaluate((question) => `${question} - ${new Date().toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })}`, FIRST_QUESTION)
  await drawer.locator('.drawer-footer').getByRole('button', { name: '确定', exact: true }).click()
  await expect(page.locator('.el-message__content')).toHaveText(`已创建看板：${dashboardName}`)

  const expectedWidget = {
    i: `widget-${FIXED_TIMESTAMP}-0`,
    x: 0,
    y: 0,
    w: 6,
    h: 4,
    title: FOLLOW_UP_QUESTION,
    sql: SECOND_SQL,
    dataSourceId: DATA_SOURCE.id,
    databaseName: DATA_SOURCE.databaseName,
    schemaName: SCHEMA_NAME,
    chartMode: 'line',
    showLabel: true,
    thousandsColumns: [],
  }
  const expectedDashboardPayload: DashboardPayload = {
    name: dashboardName,
    description: '从 AI 问数会话创建，包含 1 个图表',
    layout: JSON.stringify([expectedWidget]),
  }
  const expectedPersistedDashboard: PersistedDashboard = {
    id: DASHBOARD_ID,
    ...expectedDashboardPayload,
    createTime: '2026-08-05T03:04:00.000Z',
    updateTime: '2026-08-05T03:04:00.000Z',
  }

  expect(persistedDashboard).toEqual(expectedPersistedDashboard)
  expect(JSON.parse(expectedPersistedDashboard.layout)).toEqual([expectedWidget])

  // 当前 BI 看板没有可靠的重开入口；真实 reload 后只做独立 GET 回查，不伪造 UI 路径。
  await page.reload()
  await expect(page.locator('.ask-data-page')).toBeVisible()
  await expect(composer).toBeEnabled()

  const independentGet = await page.evaluate(async (dashboardId) => {
    const response = await fetch(`/api/bi/dashboard/${dashboardId}`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
    })
    return {
      status: response.status,
      body: await response.json(),
    }
  }, DASHBOARD_ID)
  expect(independentGet).toEqual({
    status: 200,
    body: envelope(expectedPersistedDashboard),
  })
  expect(JSON.parse((independentGet.body.data as PersistedDashboard).layout)).toEqual([expectedWidget])

  const expectedFirstGenerate = {
    dataSourceId: DATA_SOURCE.id,
    databaseName: DATA_SOURCE.databaseName,
    description: `${FIRST_QUESTION}\n\n要求：只生成用于查询数据的只读 SQL，必须限制最多 200 行。`,
    schemaContext: SCHEMA_CONTEXT,
    dbType: DATA_SOURCE.dbType,
    temperature: 0.1,
  }
  const expectedSecondGenerate = {
    dataSourceId: DATA_SOURCE.id,
    databaseName: DATA_SOURCE.databaseName,
    description: [
      '前几轮对话:',
      `Q1: ${FIRST_QUESTION}`,
      `SQL1: ${FIRST_SQL}`,
      '',
      `本轮问题：${FOLLOW_UP_QUESTION}`,
      '',
      `这是追问。上一次问题：${FIRST_QUESTION}`,
      '上一次 SQL：',
      FIRST_SQL,
      '请继承上一次 SQL、结果字段和筛选条件来生成下一步只读查询。',
      '',
      '要求：只生成用于查询数据的只读 SQL，必须限制最多 200 行。',
    ].join('\n'),
    schemaContext: SCHEMA_CONTEXT,
    dbType: DATA_SOURCE.dbType,
    temperature: 0.1,
  }
  const firstSnapshot = {
    dataSourceId: DATA_SOURCE.id,
    databaseName: DATA_SOURCE.databaseName,
    schemaName: SCHEMA_NAME,
    dbType: DATA_SOURCE.dbType,
    executedSql: FIRST_SQL,
    question: FIRST_QUESTION,
    rowCount: FIRST_ROWS.length,
    columns: [
      { name: 'region', dataType: 'string' },
      { name: 'amount', dataType: 'number' },
    ],
    sampleRows: FIRST_ROWS,
    summary: `${DATA_SOURCE.name} / ${DATA_SOURCE.databaseName} / ${SCHEMA_NAME} / 结果 2 行 / 样例 2 行 / SQL 耗时 18 ms`,
  }
  const secondSnapshot = {
    dataSourceId: DATA_SOURCE.id,
    databaseName: DATA_SOURCE.databaseName,
    schemaName: SCHEMA_NAME,
    dbType: DATA_SOURCE.dbType,
    executedSql: SECOND_SQL,
    question: FOLLOW_UP_QUESTION,
    rowCount: SECOND_ROWS.length,
    columns: [
      { name: 'region', dataType: 'string' },
      { name: 'amount', dataType: 'number' },
    ],
    sampleRows: SECOND_ROWS,
    summary: `${DATA_SOURCE.name} / ${DATA_SOURCE.databaseName} / ${SCHEMA_NAME} / 结果 3 行 / 样例 3 行 / SQL 耗时 9 ms`,
  }

  expect(callsOf(calls, 'GET', '/api/users/bootstrap')).toEqual([
    { method: 'GET', path: '/api/users/bootstrap', query: {}, payload: null },
    { method: 'GET', path: '/api/users/bootstrap', query: {}, payload: null },
  ])
  expect(callsOf(calls, 'GET', '/api/users/me')).toEqual([
    { method: 'GET', path: '/api/users/me', query: {}, payload: null },
    { method: 'GET', path: '/api/users/me', query: {}, payload: null },
  ])
  expect(callsOf(calls, 'GET', '/api/import/tasks')).toEqual([
    { method: 'GET', path: '/api/import/tasks', query: { limit: '20' }, payload: null },
    { method: 'GET', path: '/api/import/tasks', query: { limit: '20' }, payload: null },
  ])
  expect(callsOf(calls, 'GET', '/api/drivers/download-tasks')).toEqual([
    { method: 'GET', path: '/api/drivers/download-tasks', query: { limit: '20' }, payload: null },
    { method: 'GET', path: '/api/drivers/download-tasks', query: { limit: '20' }, payload: null },
  ])
  expect(callsOf(calls, 'GET', '/api/plugins/tools/catalog')).toEqual([
    { method: 'GET', path: '/api/plugins/tools/catalog', query: {}, payload: null },
    { method: 'GET', path: '/api/plugins/tools/catalog', query: {}, payload: null },
  ])
  expect(callsOf(calls, 'GET', '/api/settings').filter(call => call.query.key === 'global')).toEqual([
    { method: 'GET', path: '/api/settings', query: { key: 'global' }, payload: null },
    { method: 'GET', path: '/api/settings', query: { key: 'global' }, payload: null },
  ])
  expect(callsOf(calls, 'GET', '/api/settings').filter(call => call.query.key === 'shortcuts')).toEqual([
    { method: 'GET', path: '/api/settings', query: { key: 'shortcuts' }, payload: null },
    { method: 'GET', path: '/api/settings', query: { key: 'shortcuts' }, payload: null },
  ])
  expect(callsOf(calls, 'GET', '/api/datasource/list')).toEqual([
    { method: 'GET', path: '/api/datasource/list', query: {}, payload: null },
    { method: 'GET', path: '/api/datasource/list', query: {}, payload: null },
  ])
  expect(callsOf(calls, 'GET', '/api/metadata/databases')).toEqual([
    { method: 'GET', path: '/api/metadata/databases', query: { dataSourceId: String(DATA_SOURCE.id) }, payload: null },
    { method: 'GET', path: '/api/metadata/databases', query: { dataSourceId: String(DATA_SOURCE.id) }, payload: null },
  ])
  expect(callsOf(calls, 'GET', '/api/metadata/schemas')).toEqual([
    { method: 'GET', path: '/api/metadata/schemas', query: { dataSourceId: String(DATA_SOURCE.id), databaseName: DATA_SOURCE.databaseName }, payload: null },
    { method: 'GET', path: '/api/metadata/schemas', query: { dataSourceId: String(DATA_SOURCE.id), databaseName: DATA_SOURCE.databaseName }, payload: null },
  ])
  expect(callsOf(calls, 'GET', '/api/metadata/tables')).toEqual([
    { method: 'GET', path: '/api/metadata/tables', query: { dataSourceId: String(DATA_SOURCE.id), databaseName: DATA_SOURCE.databaseName, schemaName: SCHEMA_NAME }, payload: null },
    { method: 'GET', path: '/api/metadata/tables', query: { dataSourceId: String(DATA_SOURCE.id), databaseName: DATA_SOURCE.databaseName, schemaName: SCHEMA_NAME }, payload: null },
  ])
  expect(callsOf(calls, 'GET', '/api/metadata/table-detail')).toEqual([
    { method: 'GET', path: '/api/metadata/table-detail', query: { dataSourceId: String(DATA_SOURCE.id), tableName: TABLE_NAME, databaseName: DATA_SOURCE.databaseName, schemaName: SCHEMA_NAME }, payload: null },
    { method: 'GET', path: '/api/metadata/table-detail', query: { dataSourceId: String(DATA_SOURCE.id), tableName: TABLE_NAME, databaseName: DATA_SOURCE.databaseName, schemaName: SCHEMA_NAME }, payload: null },
  ])
  expect(callsOf(calls, 'GET', '/api/metadata/smart-schema-context')).toEqual([
    { method: 'GET', path: '/api/metadata/smart-schema-context', query: { dataSourceId: String(DATA_SOURCE.id), databaseName: DATA_SOURCE.databaseName, schemaName: SCHEMA_NAME, query: FIRST_QUESTION }, payload: null },
    { method: 'GET', path: '/api/metadata/smart-schema-context', query: { dataSourceId: String(DATA_SOURCE.id), databaseName: DATA_SOURCE.databaseName, schemaName: SCHEMA_NAME, query: FOLLOW_UP_QUESTION }, payload: null },
  ])
  expect(callsOf(calls, 'POST', '/api/ai/generate-sql')).toEqual([
    { method: 'POST', path: '/api/ai/generate-sql', query: {}, payload: expectedFirstGenerate },
    { method: 'POST', path: '/api/ai/generate-sql', query: {}, payload: expectedSecondGenerate },
  ])
  expect(callsOf(calls, 'POST', '/api/sql/execute/select')).toEqual([
    { method: 'POST', path: '/api/sql/execute/select', query: {}, payload: { dataSourceId: DATA_SOURCE.id, databaseName: DATA_SOURCE.databaseName, schemaName: SCHEMA_NAME, sql: FIRST_SQL, limit: 200, maxRows: 200 } },
    { method: 'POST', path: '/api/sql/execute/select', query: {}, payload: { dataSourceId: DATA_SOURCE.id, databaseName: DATA_SOURCE.databaseName, schemaName: SCHEMA_NAME, sql: SECOND_SQL, limit: 200, maxRows: 200 } },
  ])
  expect(callsOf(calls, 'POST', '/api/ai/ask-data')).toEqual([
    { method: 'POST', path: '/api/ai/ask-data', query: {}, payload: firstSnapshot },
    { method: 'POST', path: '/api/ai/ask-data', query: {}, payload: secondSnapshot },
  ])
  expect(callsOf(calls, 'POST', '/api/bi/dashboard')).toEqual([
    { method: 'POST', path: '/api/bi/dashboard', query: {}, payload: expectedDashboardPayload },
  ])
  expect(callsOf(calls, 'GET', `/api/bi/dashboard/${DASHBOARD_ID}`)).toEqual([
    { method: 'GET', path: `/api/bi/dashboard/${DASHBOARD_ID}`, query: {}, payload: null },
  ])

  expect(unexpectedCalls).toEqual([])
  expect(callCountMap(calls)).toEqual({
    'GET /api/bi/dashboard/4201': 1,
    'GET /api/datasource/list': 2,
    'GET /api/db-types/capabilities': 2,
    'GET /api/drivers/download-tasks': 2,
    'GET /api/import/tasks': 2,
    'GET /api/metadata/databases': 2,
    'GET /api/metadata/schemas': 2,
    'GET /api/metadata/smart-schema-context': 2,
    'GET /api/metadata/table-detail': 2,
    'GET /api/metadata/tables': 2,
    'GET /api/plugins/tools/catalog': 2,
    'GET /api/settings': 4,
    'GET /api/users/bootstrap': 2,
    'GET /api/users/me': 2,
    'POST /api/ai/ask-data': 2,
    'POST /api/ai/generate-sql': 2,
    'POST /api/bi/dashboard': 1,
    'POST /api/sql/execute/select': 2,
  })
})
