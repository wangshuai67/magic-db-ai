/**
 * E2E（P1-2）：Monaco 内联补全 —— ghost text 渲染、Tab 接受、Esc 拒绝。
 *
 * 交接清单 §八 P1-2：内联补全此前只有 composable 单测（防抖/缓存/限频），
 * 缺少页面级 ghost text 与按键行为证据。本用例补齐（全 hermetic）：
 *   1. 选中数据源后键入尾随空格的 SQL 前缀（空格结尾不触发 SQL suggest 部件，
 *      否则 Tab 会先被建议列表吃掉），300ms 防抖后 POST /api/ai/inline-complete，
 *      payload 携带 sqlPrefix/sqlSuffix/数据源上下文；
 *   2. ghost text 渲染进 .view-lines（textContent 含补全片段）；
 *   3. Tab 接受 → 编辑器真实文本包含补全；
 *   4. Esc 拒绝 → 文本不变、ghost 消失。
 */
import { test, expect, type Route } from '../fixtures/authenticated.fixture'
import { ensureAuthenticated } from '../helpers/ui-helpers'

const DATA_SOURCE = {
  id: 4602,
  name: 'Hermetic-InlineAI-4602',
  dbType: 'MYSQL',
  host: '127.0.0.1',
  port: 3306,
  databaseName: 'sales',
  username: 'e2e',
  status: 'CONNECTED',
}
const DATABASE = 'sales'
const PREFIX = 'SELECT * '
const COMPLETION = 'FROM orders WHERE id > 10'
const REJECT_PREFIX = 'SELECT id, name '
const REJECT_COMPLETION = 'FROM orders ORDER BY id DESC'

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

async function setupWorkspace(page: import('@playwright/test').Page, calls: Array<Record<string, unknown>>) {
  await page.addInitScript(() => {
    localStorage.setItem('magicdb.release.lastCheckAt', String(Date.now()))
    localStorage.removeItem('ai.sessions.workbench.v1')
    localStorage.removeItem('ai.sessions.workbench.v1.current')
    localStorage.setItem('workbench.aiPanelCollapsed', 'true')
    localStorage.setItem('workbench.outputPanelCollapsed', 'true')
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
      await route.fulfill({ status: 501, contentType: 'application/json', body: apiResult(null, 501, 'hermetic 未声明') })
    }

    if (method === 'GET' && url.pathname === '/api/users/bootstrap') {
      await fulfillJson(route, {
        initialized: true, hasPassword: true, username: 'e2e-inline-ai',
        displayName: 'E2E 内联补全', workspace: { id: 1, name: 'E2E', type: 'local', memberCount: 1 },
      })
      return
    }
    if (method === 'GET' && url.pathname === '/api/users/me') {
      await fulfillJson(route, {
        user: { id: 1, tenantId: 1, username: 'e2e-inline-ai', displayName: 'E2E 内联补全', role: 'owner', hasPassword: true },
        workspace: { id: 1, name: 'E2E', type: 'local', memberCount: 1 },
      })
      return
    }
    if (method === 'GET' && ['/api/import/tasks', '/api/drivers/download-tasks', '/api/plugins/tools/catalog', '/api/saved-queries'].includes(url.pathname)) {
      await fulfillJson(route, [])
      return
    }
    if (url.pathname === '/api/settings') {
      await fulfillJson(route, '{}')
      return
    }
    if (method === 'GET' && url.pathname === '/api/settings/sql-safety') {
      await fulfillJson(route, { guardEnabled: false, readOnlyDefault: false })
      return
    }
    if (method === 'GET' && url.pathname === '/api/db-types/capabilities') {
      await fulfillJson(route, [
        { databaseType: 'MYSQL', displayName: 'MySQL', knownType: true, schemaStrategy: 'CATALOG_ONLY', dialectFamily: 'MYSQL', identifierQuote: 'BACKTICK' },
      ])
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
    if (method === 'GET' && ['/api/metadata/schemas', '/api/metadata/tables', '/api/metadata/objects'].includes(url.pathname)) {
      await fulfillJson(route, [])
      return
    }
    if (method === 'GET' && ['/api/metadata/schema-hint', '/api/metadata/smart-schema-context'].includes(url.pathname)) {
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
    if (method === 'POST' && url.pathname === '/api/ai/inline-complete') {
      const body = (payload || {}) as { sqlPrefix?: string }
      // 按前缀区分两个场景，避免命中 composable 的前缀缓存
      const completion = (body.sqlPrefix || '').startsWith(REJECT_PREFIX.trim())
        ? REJECT_COMPLETION
        : COMPLETION
      await fulfillJson(route, { completion, modelProvider: 'hermetic' })
      return
    }
    await notFound()
  })

  await page.goto('/workspace')
  await ensureAuthenticated(page)
  const editor = page.locator('.sql-monaco-host, .monaco-editor, .editor-container').first()
  await expect(editor).toBeVisible({ timeout: 20000 })

  const connSelect = page.locator('.sql-conn-select').first()
  await expect(connSelect).toBeVisible({ timeout: 15000 })
  await connSelect.click()
  await page.locator('.el-select-dropdown__item').filter({ hasText: DATA_SOURCE.name }).first().click()
  await expect(connSelect).toContainText(DATA_SOURCE.name)
  const dbSelect = page.locator('.sql-db-select').first()
  await dbSelect.click()
  await page.locator('.el-select-dropdown__item').filter({ hasText: DATABASE }).first().click()

  // 聚焦编辑器隐藏输入框（键盘事件落点）
  const input = page.locator('.sql-monaco-host textarea.inputarea, .monaco-editor textarea.inputarea, .editor-container textarea.inputarea').first()
  await input.waitFor({ state: 'attached', timeout: 15000 })
  await input.evaluate(el => (el as HTMLElement).focus())
}

/** 读取 Monaco 渲染层文本（含 ghost text；ghost 不是模型内容，不进 getValue）。
 *  Monaco 按 token 分 span 渲染，token 间是不换行空格等非标准空白，必须归一化后再比较。 */
async function renderedLines(page: import('@playwright/test').Page): Promise<string> {
  return page.evaluate(() =>
    Array.from(document.querySelectorAll('.monaco-editor .view-lines'))
      .map(el => (el.textContent || '').replace(/\s+/g, ' '))
      .join('\n'))
}

/** 经隐藏 textarea 的选区读回编辑器真实内容（模型值，不含 ghost） */
async function editorValue(page: import('@playwright/test').Page): Promise<string> {
  await page.keyboard.press('Control+A')
  const input = page.locator('.sql-monaco-host textarea.inputarea, .monaco-editor textarea.inputarea, .editor-container textarea.inputarea').first()
  const value = await input.evaluate(el => {
    const t = el as HTMLTextAreaElement
    return t.value.substring(t.selectionStart ?? 0, t.selectionEnd ?? 0)
  })
  await page.keyboard.press('Control+End')
  return value
}

test.describe('Monaco 内联补全（hermetic）', () => {
  test('键入前缀出现 ghost text，Tab 接受后进入编辑器内容', async ({ page }) => {
    const calls: Array<Record<string, unknown>> = []
    await setupWorkspace(page, calls)

    await page.keyboard.type(PREFIX, { delay: 150 })

    // 300ms 防抖 + Monaco 触发：ghost text 出现在渲染层
    await expect
      .poll(() => renderedLines(page), { timeout: 15000, message: 'ghost text 未渲染' })
      .toContain('FROM orders WHERE id > 10')

    // 请求契约：sqlPrefix/sqlSuffix 与数据源上下文
    const inlineCalls = calls.filter(call => call.path === '/api/ai/inline-complete')
    expect(inlineCalls.length, '至少一次内联补全请求').toBeGreaterThanOrEqual(1)
    const payload = inlineCalls[inlineCalls.length - 1].payload as Record<string, unknown>
    expect(String(payload.sqlPrefix)).toContain('SELECT * ')
    expect(String(payload.dbType || '').toUpperCase()).toBe('MYSQL')

    await page.keyboard.press('Tab')
    await expect
      .poll(() => editorValue(page), { timeout: 10000, message: 'Tab 接受后补全未进入编辑器内容' })
      .toBe(`${PREFIX.trim()} ${COMPLETION}`)
  })

  test('Esc 拒绝：ghost 消失且不进入编辑器内容', async ({ page }) => {
    const calls: Array<Record<string, unknown>> = []
    await setupWorkspace(page, calls)

    await page.keyboard.type(REJECT_PREFIX, { delay: 150 })

    await expect
      .poll(() => renderedLines(page), { timeout: 15000, message: 'ghost text 未渲染' })
      .toContain(REJECT_COMPLETION)

    await page.keyboard.press('Escape')
    // ghost 从渲染层消失
    await expect
      .poll(() => renderedLines(page), { timeout: 10000, message: 'Esc 后 ghost text 仍在渲染层' })
      .not.toContain(REJECT_COMPLETION)
    // 拒绝后不进入编辑器内容（保留键入的原文，含尾随空格）
    expect(await editorValue(page)).toBe(REJECT_PREFIX)
  })
})
