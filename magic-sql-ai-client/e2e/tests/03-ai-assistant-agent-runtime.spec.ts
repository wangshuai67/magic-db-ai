import {
  test,
  expect,
  type Page,
  type Route,
} from '../fixtures/authenticated.fixture'
import { ensureAuthenticated } from '../helpers/ui-helpers'

const AI_CHAT_MODE_STORAGE_KEY = 'magic.ai.chat.mode'
const AI_SESSIONS_STORAGE_KEY = 'ai.sessions.workbench.v1'

interface AgentRunPayload {
  prompt: string
  context: {
    dataSourceId: number | null
    databaseName: string | null
    schemaName: string | null
    workbenchTabId: string | null
  }
  provider?: string
}

interface AgentEventEnvelope {
  eventId: number
  event: string
  runId: string
  data?: Record<string, unknown>
}

function agentEvent(
  runId: string,
  eventId: number,
  event: string,
  data: Record<string, unknown> = {},
): AgentEventEnvelope {
  return { eventId, event, runId, data }
}

function agentSse(...events: AgentEventEnvelope[]): string {
  return events
    .map((envelope) => `event: ${envelope.event}\ndata: ${JSON.stringify(envelope)}\n\n`)
    .join('')
}

function legacySseToken(text: string): string {
  return [
    'event: token',
    `data: ${JSON.stringify(text)}`,
    '',
    'event: done',
    'data: {}',
    '',
  ].join('\n')
}

async function fulfillAgentSse(route: Route, ...events: AgentEventEnvelope[]) {
  await route.fulfill({
    status: 200,
    headers: { 'Content-Type': 'text/event-stream; charset=utf-8' },
    body: agentSse(...events),
  })
}

async function fulfillApiResult(route: Route, data: unknown) {
  await route.fulfill({
    status: 200,
    contentType: 'application/json; charset=utf-8',
    body: JSON.stringify({ code: 200, message: 'success', data, timestamp: Date.now() }),
  })
}

async function prepareWorkspace(page: Page) {
  await page.addInitScript(({ modeKey, sessionsKey }) => {
    localStorage.removeItem(modeKey)
    localStorage.removeItem(sessionsKey)
    localStorage.removeItem(`${sessionsKey}.current`)
    localStorage.removeItem('ui.aiDefaultProvider')
    localStorage.setItem('ui.aiStreaming', 'true')
  }, { modeKey: AI_CHAT_MODE_STORAGE_KEY, sessionsKey: AI_SESSIONS_STORAGE_KEY })

  await page.goto('/workspace')
  await ensureAuthenticated(page)
  await expect(page.locator('.sql-monaco-host, .monaco-editor, .editor-container').first())
    .toBeVisible({ timeout: 20000 })
}

async function openAiComposer(page: Page) {
  const chip = page.locator('.ai-composer-chip').first()
  if (!(await chip.isVisible().catch(() => false))) {
    const dock = page.locator('.ai-floating-dock').first()
    await expect(dock).toBeVisible({ timeout: 15000 })
    await dock.locator('[data-testid="ai-dock-button"]').first().click()
    const dockMenu = page.locator('.ai-dock-modal-mask').first()
    await expect(dockMenu).toBeVisible({ timeout: 10000 })
    await dockMenu.locator('.ai-dock-entry').filter({ hasText: 'AI SQL 助手' }).first().click()
  }
  await expect(chip).toBeVisible({ timeout: 10000 })
}

// 2026-09-10 改版对齐：模式项为 .ai-mode-option（智能/执行/草稿/工具），
// 旧 Ask → 草稿模式、旧 Agent → 工具模式；选模式菜单保持打开，选动作才关闭。
async function chooseModeAction(page: Page, mode: '草稿模式' | '工具模式' | '智能模式' | '执行模式', action: string) {
  await openAiComposer(page)
  await page.locator('.ai-composer-chip').first().click()
  let popover = page.locator('.ai-mode-popover').first()
  await expect(popover).toBeVisible({ timeout: 10000 })
  await popover.locator('.ai-mode-option').filter({ hasText: mode }).first().click()
  // 模式切换重渲染弹层，旧引用会脱离文档，必须重新查询
  popover = page.locator('.ai-mode-popover').first()
  await expect(popover).toBeVisible({ timeout: 10000 })
  await popover.locator('.ai-action-item').filter({ hasText: action }).first().click()
  await expect(page.locator('.ai-mode-popover').first()).toBeHidden({ timeout: 10000 })
}

async function sendPrompt(page: Page, prompt: string) {
  const input = page.locator('.ai-composer-input').first()
  await input.fill(prompt)
  await page.locator('.ai-composer-send:not(.is-stop)').first().click()
}

async function sendAgentQuery(page: Page, prompt: string) {
  await chooseModeAction(page, '工具模式', '查询数据')
  await sendPrompt(page, prompt)
}

async function setEditorSql(page: Page, sql: string) {
  const host = page.locator('.sql-monaco-host, .monaco-editor').first()
  await expect(host).toBeVisible()
  await host.click()
  await page.keyboard.press('Control+A')
  await page.keyboard.press('Delete')
  await page.keyboard.type(sql)
  await expect(host.locator('.view-lines')).toContainText(sql)
}

/**
 * 安装一个只接管 Agent POST 的浏览器 fetch 状态机。
 * reader.cancel() 故意不销毁 mock 队列，用来模拟 transport abort 后仍抵达的迟到 chunk；
 * 生产代码的 closed/runId 防线必须保证这些 chunk 不进入当前 UI。
 */
async function installControllableAgentFetch(page: Page) {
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
      emit(index: number, envelope: AgentEventEnvelope) {
        const stream = streams[index]
        if (!stream) throw new Error(`Agent mock stream ${index} 不存在`)
        const chunk = encoder.encode(
          `event: ${envelope.event}\ndata: ${JSON.stringify(envelope)}\n\n`,
        )
        const waiter = stream.waiters.shift()
        if (waiter) waiter({ done: false, value: chunk })
        else stream.chunks.push(chunk)
      },
      close(index: number) {
        const stream = streams[index]
        if (!stream) throw new Error(`Agent mock stream ${index} 不存在`)
        stream.done = true
        for (const waiter of stream.waiters.splice(0)) waiter({ done: true })
      },
    }

    ;(window as any).__agentFetchMock = state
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
          return new Promise((resolve) => stream.waiters.push(resolve))
        },
        cancel(): Promise<void> {
          return Promise.resolve()
        },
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

async function waitForMockStreams(page: Page, count: number) {
  await expect.poll(() => page.evaluate(() => {
    return (window as any).__agentFetchMock?.streams?.length ?? 0
  })).toBe(count)
}

async function emitMockAgentEvent(
  page: Page,
  streamIndex: number,
  envelope: AgentEventEnvelope,
) {
  await page.evaluate(({ index, event }) => {
    ;(window as any).__agentFetchMock.emit(index, event)
  }, { index: streamIndex, event: envelope })
}

test.describe('AI 助手 Agent Runtime - mock 路由与状态机', () => {
  test('Agent · 查询数据 POST /api/ai/agent/runs 并携带当前上下文 payload', async ({ page }) => {
    const captured: AgentRunPayload[] = []
    await page.route('**/api/ai/agent/runs', async (route) => {
      captured.push(route.request().postDataJSON() as AgentRunPayload)
      await fulfillAgentSse(
        route,
        agentEvent('run-query', 1, 'run.created', { maxTurns: 12 }),
        agentEvent('run-query', 2, 'run.started'),
        agentEvent('run-query', 3, 'message.completed', { content: '查询完成：共有 42 条订单。' }),
        agentEvent('run-query', 4, 'run.completed', { status: 'COMPLETED', turns: 1 }),
      )
    })

    await prepareWorkspace(page)
    await sendAgentQuery(page, '统计今天订单数量')

    await expect.poll(() => captured.length).toBe(1)
    expect(captured[0].prompt).toBe('统计今天订单数量')
    // 环境里有连接时上下文带当前库名（string），没有则为 null——两种都合法，
    // 不能假设空环境（2026-09-10 基线环境残留连接后此断言误红）
    expect(
      captured[0].context.databaseName === null || typeof captured[0].context.databaseName === 'string'
    ).toBe(true)
    expect(
      captured[0].context.schemaName === null || typeof captured[0].context.schemaName === 'string'
    ).toBe(true)
    expect(
      captured[0].context.dataSourceId === null
      || (
        typeof captured[0].context.dataSourceId === 'number'
        && Number.isInteger(captured[0].context.dataSourceId)
        && captured[0].context.dataSourceId > 0
      ),
    ).toBe(true)
    expect(
      captured[0].context.workbenchTabId === null
      || typeof captured[0].context.workbenchTabId === 'string',
    ).toBe(true)
    await expect(page.locator('.ai-run-status.is-completed')).toContainText('已完成')
    await expect(page.locator('.ai-msg.ai').last()).toContainText('查询完成：共有 42 条订单。')
  })

  test('草稿模式 · 生成 SQL 只生成不执行（回落 generate SSE），且不请求 agent runs', async ({ page }) => {
    const generatePayloads: Array<Record<string, unknown>> = []
    let agentRunCount = 0
    await page.route('**/api/ai/agent/runs', async (route) => {
      agentRunCount += 1
      await fulfillAgentSse(
        route,
        agentEvent('unexpected-agent', 1, 'run.failed', { errorMessage: '不应启动 Agent' }),
      )
    })
    await page.route('**/api/ai/generate-sql/stream', async (route) => {
      generatePayloads.push(route.request().postDataJSON() as Record<string, unknown>)
      await route.fulfill({
        status: 200,
        headers: { 'Content-Type': 'text/event-stream; charset=utf-8' },
        body: [
          'event: complete',
          `data: ${JSON.stringify({
            sql: 'SELECT id FROM users',
            rawResponse: 'SELECT id FROM users',
          })}`,
          '',
        ].join('\n'),
      })
    })

    await prepareWorkspace(page)
    await chooseModeAction(page, '草稿模式', '生成 SQL')
    await sendPrompt(page, '生成一条 users 查询')

    await expect.poll(() => generatePayloads.length).toBe(1)
    expect(String(generatePayloads[0].description)).toContain('生成一条 users 查询')
    expect(agentRunCount).toBe(0)
    await expect(page.locator('.ai-msg.ai').last()).toContainText('SELECT id FROM users')
  })

  test('智能模式（默认）下 /agent 命令强制进入 Agent Runtime 并剥离命令前缀', async ({ page }) => {
    const captured: AgentRunPayload[] = []
    await page.route('**/api/ai/agent/runs', async (route) => {
      captured.push(route.request().postDataJSON() as AgentRunPayload)
      await fulfillAgentSse(
        route,
        agentEvent('run-slash-agent', 1, 'run.created'),
        agentEvent('run-slash-agent', 2, 'message.completed', { content: '已通过 Agent 统计。' }),
        agentEvent('run-slash-agent', 3, 'run.completed', { status: 'COMPLETED' }),
      )
    })

    await prepareWorkspace(page)
    await openAiComposer(page)
    await expect(page.locator('.ai-composer-chip')).toContainText('智能模式 · 通用问答')
    await sendPrompt(page, '/agent 统计今天订单')

    await expect.poll(() => captured.length).toBe(1)
    expect(captured[0].prompt).toBe('统计今天订单')
    await expect(page.locator('.ai-msg.ai').last()).toContainText('已通过 Agent 统计。')
  })

  test('工具模式下 /explain 不再回落旧端点，进入 Agent Runtime（2026-09-10 改版后实测）', async ({ page }) => {
    // 改版前：工具（Agent）模式下 /explain 回落 /api/ai/explain-sql/stream；
    // 改版后：斜杠命令在工具模式统一进入 Agent Runtime，旧端点不再被调用。
    const captured: AgentRunPayload[] = []
    let explainCallCount = 0
    await page.route('**/api/ai/agent/runs', async (route) => {
      captured.push(route.request().postDataJSON() as AgentRunPayload)
      await fulfillAgentSse(
        route,
        agentEvent('run-slash-explain', 1, 'run.created'),
        agentEvent('run-slash-explain', 2, 'message.completed', { content: '已通过 Agent 解释：返回常量 42。' }),
        agentEvent('run-slash-explain', 3, 'run.completed', { status: 'COMPLETED' }),
      )
    })
    await page.route('**/api/ai/explain-sql/stream', async (route) => {
      explainCallCount += 1
      await route.fulfill({
        status: 200,
        headers: { 'Content-Type': 'text/event-stream; charset=utf-8' },
        body: legacySseToken('不应回落旧 explain 端点。'),
      })
    })

    await prepareWorkspace(page)
    await setEditorSql(page, 'SELECT 42 AS answer')
    await chooseModeAction(page, '工具模式', '通用问答')
    await sendPrompt(page, '/explain 说明这段 SQL')

    await expect.poll(() => captured.length).toBe(1)
    expect(String(captured[0].prompt)).toContain('说明这段 SQL')
    expect(explainCallCount, '旧 explain 端点不应再被调用').toBe(0)
    await expect(page.locator('.ai-msg.ai').last()).toContainText('已通过 Agent 解释：返回常量 42。')
  })

  test('同一 run 的重复 eventId 只应用一次，不重复追加回答', async ({ page }) => {
    await page.route('**/api/ai/agent/runs', async (route) => {
      await fulfillAgentSse(
        route,
        agentEvent('run-dedup', 1, 'run.created'),
        agentEvent('run-dedup', 2, 'message.completed', { content: '唯一回答' }),
        agentEvent('run-dedup', 2, 'message.completed', { content: '重复事件污染' }),
        agentEvent('run-dedup', 3, 'run.completed', { status: 'COMPLETED' }),
      )
    })

    await prepareWorkspace(page)
    await sendAgentQuery(page, '验证 SSE 去重')

    const answer = page.locator('.ai-msg.ai').last()
    await expect(answer).toContainText('唯一回答')
    await expect(answer).not.toContainText('重复事件污染')
    await expect(answer.getByText('唯一回答', { exact: true })).toHaveCount(1)
  })

  test('tool.started → tool.completed 合并为一张成功步骤卡', async ({ page }) => {
    await page.route('**/api/ai/agent/runs', async (route) => {
      await fulfillAgentSse(
        route,
        agentEvent('run-tool', 1, 'run.created'),
        agentEvent('run-tool', 2, 'tool.started', {
          toolCallId: 'tool-1',
          toolName: 'sql.execute_select',
          argumentsSummary: 'SELECT COUNT(*) FROM orders',
        }),
        agentEvent('run-tool', 3, 'tool.completed', {
          toolCallId: 'tool-1',
          toolName: 'sql.execute_select',
          resultSummary: 'count=42',
          durationMs: 18,
        }),
        agentEvent('run-tool', 4, 'message.completed', { content: '工具查询完成。' }),
        agentEvent('run-tool', 5, 'run.completed', { status: 'COMPLETED', toolCalls: 1 }),
      )
    })

    await prepareWorkspace(page)
    await sendAgentQuery(page, '调用查询工具')

    const cards = page.locator('.ai-msg.ai').last().locator('.ai-step-card')
    await expect(cards).toHaveCount(1)
    await expect(cards.first()).toHaveClass(/tone-success/)
    await expect(cards.first()).toContainText('执行查询')
    await expect(cards.first()).toContainText('sql.execute_select')
    await cards.first().locator('.ai-step-head').click()
    await expect(cards.first().locator('.ai-step-body')).toContainText('count=42')
  })

  test('run.failed 在状态栏和当前 AI 消息显示后端失败原因', async ({ page }) => {
    await page.route('**/api/ai/agent/runs', async (route) => {
      await fulfillAgentSse(
        route,
        agentEvent('run-failed', 1, 'run.created'),
        agentEvent('run-failed', 2, 'run.failed', {
          status: 'FAILED',
          errorCode: 'PROVIDER_TIMEOUT',
          errorMessage: '测试供应商响应超时',
        }),
      )
    })

    await prepareWorkspace(page)
    await sendAgentQuery(page, '制造失败状态')

    await expect(page.locator('.ai-run-status.is-failed')).toContainText('测试供应商响应超时')
    await expect(page.locator('.ai-msg.ai').last()).toContainText('测试供应商响应超时')
  })

  test('点击运行状态栏停止按钮发送 DELETE /api/ai/agent/runs/{runId}', async ({ page }) => {
    await installControllableAgentFetch(page)
    const deletedRunIds: string[] = []
    await page.route('**/api/ai/agent/runs/*', async (route) => {
      if (route.request().method() !== 'DELETE') {
        await route.continue()
        return
      }
      deletedRunIds.push(new URL(route.request().url()).pathname.split('/').pop() ?? '')
      await fulfillApiResult(route, { accepted: true, status: 'CANCELLING' })
    })

    await prepareWorkspace(page)
    await sendAgentQuery(page, '运行一个可取消任务')
    await waitForMockStreams(page, 1)
    await emitMockAgentEvent(page, 0, agentEvent('run-stop-1', 1, 'run.created'))
    await emitMockAgentEvent(page, 0, agentEvent('run-stop-1', 2, 'run.started'))

    const stop = page.locator('.ai-run-stop')
    await expect(stop).toHaveText('停止')
    await stop.click()

    await expect.poll(() => deletedRunIds).toEqual(['run-stop-1'])
    await expect(page.locator('.ai-run-status.is-cancelling')).toContainText('正在停止')
  })

  test('run A 取消后启动 B，A 的迟到事件不污染 B 的消息和状态', async ({ page }) => {
    await installControllableAgentFetch(page)
    const deletedRunIds: string[] = []
    await page.route('**/api/ai/agent/runs/*', async (route) => {
      if (route.request().method() !== 'DELETE') {
        await route.continue()
        return
      }
      deletedRunIds.push(new URL(route.request().url()).pathname.split('/').pop() ?? '')
      await fulfillApiResult(route, { accepted: true, status: 'CANCELLING' })
    })

    await prepareWorkspace(page)
    await sendAgentQuery(page, '启动 run A')
    await waitForMockStreams(page, 1)
    await emitMockAgentEvent(page, 0, agentEvent('run-A', 1, 'run.created'))
    await emitMockAgentEvent(page, 0, agentEvent('run-A', 2, 'run.started'))
    await page.locator('.ai-run-stop').click()
    await expect.poll(() => deletedRunIds).toEqual(['run-A'])
    await emitMockAgentEvent(page, 0, agentEvent('run-A', 3, 'run.cancelled', {
      status: 'CANCELLED',
      errorCode: 'RUN_CANCELLED',
    }))
    await expect(page.locator('.ai-run-status.is-cancelled')).toContainText('已取消')

    await sendPrompt(page, '启动 run B')
    await waitForMockStreams(page, 2)
    await emitMockAgentEvent(page, 1, agentEvent('run-B', 1, 'run.created'))
    await emitMockAgentEvent(page, 1, agentEvent('run-B', 2, 'run.started'))
    await emitMockAgentEvent(page, 1, agentEvent('run-B', 3, 'message.completed', {
      content: 'B 的正确回答',
    }))

    // startRun(B) 已 abort A 的 transport；mock 仍投递 chunk，验证 closed/runId 双重防线。
    await emitMockAgentEvent(page, 0, agentEvent('run-A', 4, 'message.completed', {
      content: 'A 的迟到污染',
    }))
    await emitMockAgentEvent(page, 1, agentEvent('run-B', 4, 'run.completed', {
      status: 'COMPLETED',
    }))

    const latestAnswer = page.locator('.ai-msg.ai').last()
    await expect(latestAnswer).toContainText('B 的正确回答')
    await expect(latestAnswer).not.toContainText('A 的迟到污染')
    await expect(page.locator('.ai-chat-list')).not.toContainText('A 的迟到污染')
    await expect(page.locator('.ai-run-status.is-completed')).toContainText('已完成')
  })
})
