import { randomUUID } from 'node:crypto'
import {
  test,
  expect,
  type APIRequestContext,
  type APIResponse,
  type Page,
  type Route,
} from '../fixtures/authenticated.fixture'
import {
  apiGetDataSourceList,
  type DataSource,
} from '../helpers/api-helpers'
import {
  findWritablePersistedDataSource,
  loadTestServerInventory,
} from '../helpers/test-server-inventory'
import { selectDataSource as selectWorkbenchDataSource } from '../helpers/ui-helpers'

const WRITABLE_INVENTORY_NAME = 'test-server-percona'
let DATA_SOURCE_ID = 0
let DATA_SOURCE_TYPE = ''
let DATABASE_NAME = ''
const HERMETIC_PROVIDER = 'mysql-hermetic-e2e'

test.skip(!/^(1|true|yes|on)$/i.test(process.env.ENABLE_REAL_DB_TESTS?.trim() || ''), '真实 DB 测试需显式开启')
test.use({ trace: 'off', screenshot: 'off', video: 'off' })

type JsonRecord = Record<string, unknown>
type Cleanup = () => Promise<void>

interface ApiEnvelope<T> {
  code: number
  message?: string
  data: T
}

interface SqlResult {
  success: boolean
  message?: string
  columns?: string[]
  data?: JsonRecord[]
  rowCount?: number
  updateCount?: number
}

interface RemoteTableContext {
  tableName: string
  dataSource: DataSource & { id: number }
}

interface AgentEnvelope {
  eventId: number
  event: string
  runId: string
  data?: JsonRecord
}

function uniqueTableName(suffix: string) {
  const runId = `${Date.now().toString(36)}${randomUUID().replaceAll('-', '').slice(0, 8)}`.toLowerCase()
  return `mdb_e2e_${runId}_${suffix}`
}

async function envelope<T>(response: APIResponse, operation: string): Promise<T> {
  const text = await response.text()
  let payload: ApiEnvelope<T>
  try {
    payload = JSON.parse(text) as ApiEnvelope<T>
  } catch {
    throw new Error(`${operation} returned non-JSON HTTP ${response.status()}`)
  }
  if (!response.ok() || payload.code !== 200) {
    throw new Error(`${operation} failed: HTTP ${response.status()} code=${payload.code} message=${payload.message || 'unknown'}`)
  }
  return payload.data
}

async function targetDataSource(
  request: APIRequestContext,
): Promise<DataSource & { id: number }> {
  const [inventory, dataSources] = await Promise.all([
    loadTestServerInventory(),
    apiGetDataSourceList(request),
  ])
  const dataSource = findWritablePersistedDataSource(inventory, dataSources, {
    name: WRITABLE_INVENTORY_NAME,
  })
  if (!dataSource?.id) {
    test.skip(true, `RUNTIME BLOCKED：没有与严格清单 ${WRITABLE_INVENTORY_NAME} 完整匹配的持久化可写数据源`)
    throw new Error('unreachable after test.skip')
  }
  DATA_SOURCE_ID = dataSource.id
  DATA_SOURCE_TYPE = dataSource.dbType
  DATABASE_NAME = dataSource.databaseName
  return dataSource as DataSource & { id: number }
}

async function executeSql(request: APIRequestContext, sql: string) {
  const result = await envelope<SqlResult>(
    await request.post('/api/sql/execute', {
      data: { dataSourceId: DATA_SOURCE_ID, databaseName: DATABASE_NAME, sql },
    }),
    'execute MySQL write',
  )
  expect(result.success, result.message || 'MySQL write failed').toBe(true)
  return result
}

async function executeSelect(request: APIRequestContext, sql: string) {
  const result = await envelope<SqlResult>(
    await request.post('/api/sql/execute/select', {
      data: {
        dataSourceId: DATA_SOURCE_ID,
        databaseName: DATABASE_NAME,
        sql,
        limit: 50,
        maxRows: 50,
      },
    }),
    'execute MySQL select',
  )
  expect(result.success, result.message || 'MySQL select failed').toBe(true)
  return result
}

async function evictMetadataCache(request: APIRequestContext) {
  await envelope<unknown>(
    await request.post('/api/metadata/cache/evict', {
      params: { dataSourceId: DATA_SOURCE_ID },
    }),
    'evict datasource metadata cache',
  )
}

async function runCleanups(cleanups: Cleanup[], primaryError: unknown) {
  const cleanupErrors: unknown[] = []
  for (const cleanup of [...cleanups].reverse()) {
    try {
      await cleanup()
    } catch (error) {
      cleanupErrors.push(error)
    }
  }
  if (cleanupErrors.length) {
    const causes = primaryError === undefined ? cleanupErrors : [primaryError, ...cleanupErrors]
    throw new AggregateError(causes, 'MySQL AI E2E cleanup failed')
  }
}

async function withRemoteTable(
  request: APIRequestContext,
  suffix: string,
  body: (context: RemoteTableContext) => Promise<void>,
) {
  const dataSource = await targetDataSource(request)
  const tableName = uniqueTableName(suffix)
  expect(tableName).toMatch(/^mdb_e2e_[a-z0-9]+_[a-z0-9_]+$/)
  const cleanups: Cleanup[] = [
    async () => {
      await evictMetadataCache(request)
    },
    async () => {
      await executeSql(request, `DROP TABLE IF EXISTS \`${tableName}\``)
    },
  ]
  let primaryError: unknown
  try {
    await executeSql(request, `CREATE TABLE \`${tableName}\` (
      id INT PRIMARY KEY,
      region VARCHAR(32) NOT NULL,
      amount DECIMAL(10,2) NOT NULL
    )`)
    await executeSql(request, `INSERT INTO \`${tableName}\` (id, region, amount) VALUES
      (1, 'north', 12.50),
      (2, 'south', 25.75)`)
    await evictMetadataCache(request)
    await body({ tableName, dataSource })
  } catch (error) {
    primaryError = error
    throw error
  } finally {
    await runCleanups(cleanups, primaryError)
  }
}

async function fulfillJson(route: Route, data: unknown) {
  await route.fulfill({
    status: 200,
    contentType: 'application/json; charset=utf-8',
    body: JSON.stringify({ code: 200, message: 'success', data, timestamp: Date.now() }),
  })
}

async function installHermeticProvider(page: Page) {
  await page.route(/\/api\/settings\?key=global(?:&|$)/, route => (
    fulfillJson(route, route.request().method() === 'GET' ? '{}' : null)
  ))
  await page.route('**/api/ai/providers', route => fulfillJson(route, {
    defaultProvider: HERMETIC_PROVIDER,
    providers: [HERMETIC_PROVIDER],
  }))
  await page.route('**/api/ai/inline-complete', route => fulfillJson(route, {
    completion: '',
    modelProvider: HERMETIC_PROVIDER,
  }))
}

async function openAskDataTable(page: Page, dataSourceName: string, tableName: string) {
  await page.goto('/ask-data')
  await expect(page.locator('.ask-data-page')).toBeVisible({ timeout: 20_000 })

  const dataSourceSelect = page.locator('.ask-side .field-block').filter({ hasText: '数据源' }).locator('.el-select')
  await dataSourceSelect.click()
  const dataSourceOption = page.locator('.el-select-dropdown__item:visible').filter({ hasText: dataSourceName }).first()
  await expect(dataSourceOption).toBeVisible({ timeout: 15_000 })
  await dataSourceOption.click()

  const databaseSelect = page.locator('.ask-side .field-block').filter({ hasText: '数据库' }).locator('.el-select')
  await expect(databaseSelect).toBeVisible({ timeout: 60_000 })
  await databaseSelect.click()
  const databaseOption = page.locator('.el-select-dropdown__item:visible')
    .filter({ hasText: new RegExp(`^\\s*${DATABASE_NAME}\\s*$`) })
    .first()
  await expect(databaseOption).toBeVisible({ timeout: 20_000 })
  await databaseOption.click()
  await expect(databaseSelect).toContainText(DATABASE_NAME, { timeout: 60_000 })
  const tableSearch = page.getByPlaceholder('搜索表名或备注')
  await expect(tableSearch).toBeEnabled({ timeout: 60_000 })
  await tableSearch.fill(tableName)
  const tableButton = page.locator('.table-item').filter({ hasText: tableName }).first()
  await expect(tableButton).toBeVisible({ timeout: 30_000 })
  await tableButton.click()
  await expect(tableButton).toHaveClass(/active/)
}

async function openWorkbench(page: Page, dataSourceName: string) {
  await page.addInitScript(({ provider }) => {
    localStorage.removeItem('workbench.tabs')
    localStorage.removeItem('ai.sessions.workbench.v1')
    localStorage.removeItem('ai.sessions.workbench.v1.current')
    localStorage.removeItem('magic.ai.chat.mode')
    localStorage.setItem('ui.aiDefaultProvider', provider)
    localStorage.setItem('ui.aiStreaming', 'true')
  }, { provider: HERMETIC_PROVIDER })
  await page.goto('/workspace')
  await expect(page.locator('.sql-monaco-host, .monaco-editor, .editor-container').first())
    .toBeVisible({ timeout: 25_000 })
  const tabs = page.locator('.editor-tab-label')
  const initialTabCount = await tabs.count()
  await page.locator('.el-tabs__new-tab').click()
  await expect(tabs).toHaveCount(initialTabCount + 1)
  await selectWorkbenchDataSource(page, dataSourceName, 20_000)

  const databaseSelect = page.locator('.sql-db-select').first()
  await expect(databaseSelect).toBeEnabled({ timeout: 20_000 })
  await databaseSelect.click()
  const option = page.locator('.el-select-dropdown__item:visible')
    .filter({ hasText: new RegExp(`^${DATABASE_NAME}$`) })
    .first()
  await expect(option).toBeVisible({ timeout: 20_000 })
  await option.click()
  await expect(databaseSelect).toContainText(DATABASE_NAME, { timeout: 20_000 })
}

async function setEditorSql(page: Page, sql: string) {
  const monacoSet = await page.evaluate((value) => {
    const editors = (window as any).monaco?.editor?.getEditors?.() || []
    const editor = editors.find((candidate: any) => candidate.getDomNode?.()?.offsetParent !== null) || editors[0]
    if (!editor) return false
    editor.setValue(value)
    editor.focus()
    return true
  }, sql)
  if (!monacoSet) {
    const host = page.locator('.sql-monaco-host, .monaco-editor, .editor-container').first()
    await host.click()
    await page.keyboard.press('Control+a')
    await page.keyboard.press('Delete')
    await page.keyboard.insertText(sql)
  }
  await expect.poll(() => page.evaluate(() => {
    const editors = (window as any).monaco?.editor?.getEditors?.() || []
    const editor = editors.find((candidate: any) => candidate.getDomNode?.()?.offsetParent !== null) || editors[0]
    if (editor) return editor.getValue()
    const state = JSON.parse(localStorage.getItem('workbench.tabs') || 'null')
    return state?.tabs?.find((tab: any) => tab.id === state.activeTabId)?.sql || ''
  }), { timeout: 15_000 }).toBe(sql)
}

async function openAiComposer(page: Page) {
  const chip = page.locator('.ai-composer-chip').first()
  if (!(await chip.isVisible().catch(() => false))) {
    const dockButton = page.getByTestId('ai-dock-button')
    await expect(dockButton).toBeVisible({ timeout: 15_000 })
    await dockButton.click()
    const menu = page.getByTestId('ai-dock-menu')
    await expect(menu).toBeVisible({ timeout: 10_000 })
    await menu.locator('.ai-dock-entry').filter({ hasText: 'AI SQL 助手' }).click()
  }
  await expect(chip).toBeVisible({ timeout: 10_000 })
}

async function chooseAiAction(page: Page, mode: 'Ask' | 'Agent', action: string) {
  await openAiComposer(page)
  await page.locator('.ai-composer-chip').first().click()
  const popover = page.locator('.ai-mode-popover').first()
  await expect(popover).toBeVisible({ timeout: 10_000 })
  const modeButton = mode === 'Agent'
    ? popover.locator('.ai-mode-option.is-advanced')
    : popover.locator('.ai-mode-option:not(.is-advanced)').first()
  await modeButton.click()
  await popover.locator('.ai-action-item').filter({ hasText: action }).click()
  await expect(popover).toBeHidden({ timeout: 10_000 })
}

async function sendComposerPrompt(page: Page, prompt: string) {
  const input = page.locator('.ai-composer-input').first()
  await input.fill(prompt)
  await input.press('Enter')
}

function agentEvent(runId: string, eventId: number, event: string, data: JsonRecord = {}): AgentEnvelope {
  return { eventId, event, runId, data }
}

async function installControllableAgentProvider(page: Page) {
  await page.addInitScript(() => {
    const nativeFetch = window.fetch.bind(window)
    const encoder = new TextEncoder()
    const streams: Array<{
      payload: unknown
      chunks: Uint8Array[]
      waiters: Array<(result: { done: boolean; value?: Uint8Array }) => void>
      done: boolean
    }> = []
    const state = {
      streams,
      emit(index: number, envelope: AgentEnvelope) {
        const stream = streams[index]
        if (!stream) throw new Error(`missing hermetic Agent stream ${index}`)
        const chunk = encoder.encode(`event: ${envelope.event}\ndata: ${JSON.stringify(envelope)}\n\n`)
        const waiter = stream.waiters.shift()
        if (waiter) waiter({ done: false, value: chunk })
        else stream.chunks.push(chunk)
      },
      close(index: number) {
        const stream = streams[index]
        if (!stream) throw new Error(`missing hermetic Agent stream ${index}`)
        stream.done = true
        for (const waiter of stream.waiters.splice(0)) waiter({ done: true })
      },
    }
    ;(window as any).__mysqlAgentProvider = state
    window.fetch = (async (input: any, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : String(input?.url ?? input)
      const method = String(init?.method ?? input?.method ?? 'GET').toUpperCase()
      if (method !== 'POST' || !/\/api\/ai\/agent\/runs(?:\?.*)?$/.test(url)) {
        return nativeFetch(input, init)
      }
      const stream = {
        payload: typeof init?.body === 'string' ? JSON.parse(init.body) : init?.body,
        chunks: [] as Uint8Array[],
        waiters: [] as Array<(result: { done: boolean; value?: Uint8Array }) => void>,
        done: false,
      }
      streams.push(stream)
      const reader = {
        read(): Promise<{ done: boolean; value?: Uint8Array }> {
          const chunk = stream.chunks.shift()
          if (chunk) return Promise.resolve({ done: false, value: chunk })
          if (stream.done) return Promise.resolve({ done: true })
          return new Promise(resolve => stream.waiters.push(resolve))
        },
        cancel: () => Promise.resolve(),
      }
      return {
        ok: true,
        status: 200,
        body: { getReader: () => reader },
        text: async () => '',
      } as Response
    }) as typeof window.fetch
  })
}

async function waitForAgentStreams(page: Page, count: number) {
  await expect.poll(() => page.evaluate(() => (
    (window as any).__mysqlAgentProvider?.streams?.length || 0
  ))).toBe(count)
}

async function emitAgent(page: Page, streamIndex: number, envelope: AgentEnvelope) {
  await page.evaluate(({ index, event }) => {
    ;(window as any).__mysqlAgentProvider.emit(index, event)
  }, { index: streamIndex, event: envelope })
}

test.describe('MySQL AI boundary - real metadata/results with hermetic provider', () => {
  test('SQL generation and repair use real MySQL metadata and sample rows', async ({ page, request, errorMonitor }) => {
    test.slow()
    errorMonitor.allowHttp(/\/api\/sql\/execute\/select(?:\?|$)/, 500)
    errorMonitor.allowConsole(/Failed to load resource:.*500/i)
    errorMonitor.allowConsole(/Unknown column|bad SQL grammar|SQL.*failed/i)

    await withRemoteTable(request, 'ai_ask', async ({ tableName, dataSource }) => {
      const generatePayloads: JsonRecord[] = []
      const fixPayloads: JsonRecord[] = []
      const answerPayloads: JsonRecord[] = []
      const metadataRequests: string[] = []
      await installHermeticProvider(page)

      page.on('request', req => {
        if (/\/api\/metadata\/(?:table-detail|smart-schema-context)/.test(req.url())) metadataRequests.push(req.url())
      })
      await page.route('**/api/ai/generate-sql', async route => {
        generatePayloads.push(route.request().postDataJSON() as JsonRecord)
        await fulfillJson(route, {
          sql: `SELECT missing_amount FROM \`${tableName}\` ORDER BY id`,
          explanation: 'hermetic initial SQL requiring repair',
          rawResponse: `SELECT missing_amount FROM \`${tableName}\` ORDER BY id`,
          safetyCheck: { safe: true, readOnly: true, riskLevel: 'LOW' },
        })
      })
      await page.route('**/api/ai/fix-sql', async route => {
        fixPayloads.push(route.request().postDataJSON() as JsonRecord)
        await fulfillJson(route, {
          originalSql: `SELECT missing_amount FROM \`${tableName}\` ORDER BY id`,
          fixedSql: `SELECT region, amount FROM \`${tableName}\` ORDER BY id`,
          reason: 'Use columns confirmed by real MySQL metadata.',
          rawResponse: `SELECT region, amount FROM \`${tableName}\` ORDER BY id`,
        })
      })
      await page.route('**/api/ai/ask-data', async route => {
        const payload = route.request().postDataJSON() as JsonRecord
        answerPayloads.push(payload)
        const rows = Array.isArray(payload.sampleRows) ? payload.sampleRows : []
        await fulfillJson(route, {
          answer: `Hermetic answer from ${rows.length} real MySQL rows.`,
          rawResponse: 'hermetic answer',
          usedTables: [tableName],
          usedColumns: ['region', 'amount'],
          rowCount: Number(payload.rowCount || 0),
          sampleRowCount: rows.length,
          sampleRange: `1-${rows.length}`,
          elapsedMs: 1,
          confidence: 'real MySQL sample verified',
          followUps: [],
          chartSuggestion: 'table',
        })
      })

      await openAskDataTable(page, dataSource.name, tableName)
      const question = page.locator('.composer textarea').first()
      await expect(question).toBeEnabled({ timeout: 30_000 })
      await question.fill('列出 region 和 amount 两列')
      await page.getByRole('button', { name: '发送', exact: true }).click()

      await expect(page.locator('.answer-text')).toContainText('2 real MySQL rows', { timeout: 45_000 })
      await expect(page.getByText('已自动修复并重跑成功', { exact: true })).toBeVisible()
      await expect(page.getByText('Use columns confirmed by real MySQL metadata.', { exact: true })).toBeVisible()
      await expect(page.locator('.sql-details pre').first()).toContainText(tableName)
      await expect(page.locator('.sql-details pre').first()).toContainText('missing_amount')

      expect(generatePayloads).toHaveLength(1)
      expect(generatePayloads[0]).toMatchObject({
        dataSourceId: DATA_SOURCE_ID,
        databaseName: DATABASE_NAME,
        dbType: DATA_SOURCE_TYPE,
      })
      expect(String(generatePayloads[0].schemaContext)).toContain(tableName)
      expect(String(generatePayloads[0].schemaContext)).toMatch(/region/i)
      expect(String(generatePayloads[0].schemaContext)).toMatch(/amount/i)

      expect(fixPayloads).toHaveLength(1)
      expect(fixPayloads[0]).toMatchObject({ dbType: DATA_SOURCE_TYPE })
      expect(String(fixPayloads[0].errorMessage)).toMatch(/missing_amount|Unknown column/i)
      expect(String(fixPayloads[0].schemaContext)).toContain(tableName)

      expect(answerPayloads).toHaveLength(1)
      expect(answerPayloads[0]).toMatchObject({
        dataSourceId: DATA_SOURCE_ID,
        databaseName: DATABASE_NAME,
        rowCount: 2,
        tableName,
      })
      // MySQL JDBC 将 DECIMAL 以字符串返回（"12.50"），断言前归一化为数值
      const numericRows = (rows: unknown) => (Array.isArray(rows) ? rows : []).map(
        (row: JsonRecord) => ({ region: row.region, amount: Number(row.amount) }))
      expect(numericRows(answerPayloads[0].sampleRows)).toEqual([
        { region: 'north', amount: 12.5 },
        { region: 'south', amount: 25.75 },
      ])
      expect(metadataRequests.some(url => url.includes('/api/metadata/table-detail'))).toBe(true)

      const independent = await executeSelect(request, `SELECT region, amount FROM \`${tableName}\` ORDER BY id`)
      expect(numericRows(independent.data)).toEqual([
        { region: 'north', amount: 12.5 },
        { region: 'south', amount: 25.75 },
      ])
    })
  })

  test('SQL explanation receives real MySQL schema context and hermetic provider selection', async ({ page, request }) => {
    test.slow()
    await withRemoteTable(request, 'ai_explain', async ({ tableName, dataSource }) => {
      const explainPayloads: JsonRecord[] = []
      const schemaRequests: JsonRecord[] = []
      await installHermeticProvider(page)
      await page.route(/\/api\/metadata\/sql-schema-context(?:\?|$)/, async route => {
        schemaRequests.push(route.request().postDataJSON() as JsonRecord)
        await route.continue()
      })
      await page.route('**/api/ai/explain-sql/stream', async route => {
        explainPayloads.push(route.request().postDataJSON() as JsonRecord)
        await route.fulfill({
          status: 200,
          headers: { 'Content-Type': 'text/event-stream; charset=utf-8' },
          body: [
            'event: token',
            `data: ${JSON.stringify(`Hermetic MySQL explanation for ${tableName}: ordered regional amounts.`)}`,
            '',
            'event: done',
            'data: {}',
            '',
          ].join('\n'),
        })
      })

      await openWorkbench(page, dataSource.name)
      const sql = `SELECT region, amount FROM \`${tableName}\` ORDER BY id`
      await setEditorSql(page, sql)
      await chooseAiAction(page, 'Ask', '通用问答')
      await sendComposerPrompt(page, '/explain 解释当前 SQL')

      await expect(page.locator('.ai-msg.ai').last()).toContainText('Hermetic MySQL explanation', { timeout: 30_000 })
      expect(schemaRequests).toEqual([expect.objectContaining({ sql })])
      expect(explainPayloads).toHaveLength(1)
      expect(explainPayloads[0]).toMatchObject({
        sql,
        modelProvider: HERMETIC_PROVIDER,
      })
      expect(String(explainPayloads[0].schemaContext)).toContain(tableName)
      expect(String(explainPayloads[0].schemaContext)).toMatch(/region/i)
      expect(String(explainPayloads[0].schemaContext)).toMatch(/amount/i)
    })
  })

  test('Agent mode selection carries the authorized datasource and recovers after cancellation', async ({ page, request }) => {
    test.slow()
    const dataSource = await targetDataSource(request)
    await installControllableAgentProvider(page)
    await installHermeticProvider(page)
    const deletedRunIds: string[] = []
    await page.route('**/api/ai/agent/runs/*', async route => {
      if (route.request().method() !== 'DELETE') {
        await route.continue()
        return
      }
      deletedRunIds.push(new URL(route.request().url()).pathname.split('/').pop() || '')
      await fulfillJson(route, { accepted: true, status: 'CANCELLING' })
    })

    await openWorkbench(page, dataSource.name)
    await chooseAiAction(page, 'Agent', '查询数据')
    await sendComposerPrompt(page, '查询当前 MySQL 数据源')
    await waitForAgentStreams(page, 1)

    const firstPayload = await page.evaluate(() => (
      (window as any).__mysqlAgentProvider.streams[0].payload
    )) as JsonRecord
    expect(firstPayload).toMatchObject({
      prompt: '查询当前 MySQL 数据源',
      provider: HERMETIC_PROVIDER,
      context: {
        dataSourceId: DATA_SOURCE_ID,
        databaseName: DATABASE_NAME,
      },
    })

    await emitAgent(page, 0, agentEvent('mysql-run-a', 1, 'run.created'))
    await emitAgent(page, 0, agentEvent('mysql-run-a', 2, 'run.started'))
    await expect(page.locator('.ai-run-stop')).toHaveText('停止')
    await page.locator('.ai-run-stop').click()
    await expect.poll(() => deletedRunIds).toEqual(['mysql-run-a'])
    await emitAgent(page, 0, agentEvent('mysql-run-a', 3, 'run.cancelled', { status: 'CANCELLED' }))
    await expect(page.locator('.ai-run-status.is-cancelled')).toContainText('已取消')

    await sendComposerPrompt(page, '取消后恢复查询')
    await waitForAgentStreams(page, 2)
    await emitAgent(page, 1, agentEvent('mysql-run-b', 1, 'run.created'))
    await emitAgent(page, 1, agentEvent('mysql-run-b', 2, 'run.started'))
    await emitAgent(page, 1, agentEvent('mysql-run-b', 3, 'message.completed', { content: 'MySQL Agent recovered.' }))
    await emitAgent(page, 0, agentEvent('mysql-run-a', 4, 'message.completed', { content: 'stale run pollution' }))
    await emitAgent(page, 1, agentEvent('mysql-run-b', 4, 'run.completed', { status: 'COMPLETED' }))

    const latest = page.locator('.ai-msg.ai').last()
    await expect(latest).toContainText('MySQL Agent recovered.')
    await expect(latest).not.toContainText('stale run pollution')
    await expect(page.locator('.ai-chat-list')).not.toContainText('stale run pollution')
    await expect(page.locator('.ai-run-status.is-completed')).toContainText('已完成')
  })
})
