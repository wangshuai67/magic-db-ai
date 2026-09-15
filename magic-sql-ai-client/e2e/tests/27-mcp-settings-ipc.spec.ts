/**
 * E2E（P1-3）：MCP 设置页 → Electron preload → main IPC 全链路。
 *
 * 交接清单 §八 P1-3：MCP 侧此前只有 composable 单测（stub electronAPI）与
 * 主进程模块单测，缺少页面级证据。本用例在浏览器注入 electronAPI 替身
 * （模拟 preload 暴露的 4 个 MCP IPC 方法），锁定渲染层 → IPC 的契约：
 *   1. 设置页「MCP 服务」分区加载：HTTP 信息/工具 + runtime 信息渲染；
 *   2. 「诊断」→ window.electronAPI.runMcpDiagnostics()，检查项渲染；
 *   3. 「一键连接并验证」→ previewMcpClientConnect(request) 确认后
 *      connectMcpClient(request)，请求携带 target/transport/scope，
 *      成功结果渲染（verified）。
 * HTTP 部分走单一路由显式应答（未声明 501 末尾精确失败）。
 */
import { test, expect, type Route } from '../fixtures/authenticated.fixture'
import { ensureAuthenticated } from '../helpers/ui-helpers'

const MCP_ENDPOINT_PATH = '/api/mcp'
const RUNTIME_INFO = {
  httpEndpoint: 'http://127.0.0.1:18080/api/mcp',
  backendPort: 18080,
  backendReady: true,
  packaged: true,
  execPath: 'C:\\Programs\\MagicDB Studio.exe',
  bridgePath: 'C:\\Programs\\resources\\mcp-bridge\\mcp-stdio.cjs',
  bridgeExists: true,
  endpointFile: 'C:\\Users\\me\\.magic-sql-ai\\mcp-endpoint.json',
  endpointRecord: { schemaVersion: 1, transport: 'http', pid: 4242, instanceId: 'inst-1', port: 18080, endpoint: 'http://127.0.0.1:18080/api/mcp', hasAuthToken: true },
  platform: 'win32-x64',
  stdioVerified: true,
  appVersion: '2026.9.1401',
  lastEndpointError: ''
}
const DIAG_CHECK = { name: 'stdio-bridge', ok: true, detail: 'E2E-IPC-BRIDGE-READY' }
const CONNECT_STEPS = [{ name: 'cli get', ok: true, exitCode: 0, detail: '' }]

function apiResult(data: unknown, code = 200, message = 'success') {
  return JSON.stringify({ code, message, data, timestamp: Date.now() })
}

async function fulfillJson(route: Route, data: unknown) {
  await route.fulfill({ status: 200, contentType: 'application/json; charset=utf-8', body: apiResult(data) })
}

test.describe('MCP 设置 → Electron IPC（hermetic）', () => {
  test('诊断与一键连接经 electronAPI 发起并渲染结果', async ({ page }) => {
    const unexpected: string[] = []
    const ipc: Record<string, unknown[]> = {
      'mcp:get-runtime-info': [],
      'mcp:diagnose': [],
      'mcp:preview-connect': [],
      'mcp:connect-client': [],
    }

    await page.addInitScript(({ runtime, diagCheck, connectSteps }) => {
      localStorage.setItem('magicdb.release.lastCheckAt', String(Date.now()))
      const calls: Record<string, unknown[]> = {}
      ;(window as unknown as { __mcpIpc: typeof calls }).__mcpIpc = calls
      const record = (channel: string, payload: unknown) => {
        calls[channel] = calls[channel] || []
        calls[channel].push(payload)
      }
      Object.defineProperty(window, 'electronAPI', {
        configurable: true,
        value: {
          getBackendStatus: async () => ({ running: true }),
          getMcpRuntimeInfo: async () => {
            record('mcp:get-runtime-info', null)
            return runtime
          },
          runMcpDiagnostics: async () => {
            record('mcp:diagnose', null)
            return { status: 'ok', checks: [diagCheck] }
          },
          previewMcpClientConnect: async (payload: unknown) => {
            record('mcp:preview-connect', payload)
            return {
              target: 'claude-code', transport: 'stdio', scope: 'user', serverName: 'magicdb',
              command: 'claude', args: ['mcp', 'add', '--transport', 'stdio', 'magicdb']
            }
          },
          connectMcpClient: async (payload: unknown) => {
            record('mcp:connect-client', payload)
            return { ok: true, verified: true, code: 'OK', message: 'E2E-IPC-CONNECTED', steps: connectSteps }
          },
        },
      })
    }, { runtime: RUNTIME_INFO, diagCheck: DIAG_CHECK, connectSteps: CONNECT_STEPS })

    await page.route(/^https?:\/\/[^/]+\/api(?:\/|$)/, async route => {
      const request = route.request()
      const url = new URL(request.url())
      const method = request.method()
      const notFound = async () => {
        unexpected.push(`${method} ${url.pathname}${url.search}`)
        await route.fulfill({ status: 501, contentType: 'application/json', body: apiResult(null, 501, 'hermetic 未声明') })
      }

      if (method === 'GET' && url.pathname === '/api/users/bootstrap') {
        await fulfillJson(route, { initialized: true, hasPassword: true, username: 'e2e-mcp', displayName: 'E2E MCP', workspace: { id: 1, name: 'E2E', type: 'local', memberCount: 1 } })
        return
      }
      if (method === 'GET' && url.pathname === '/api/users/me') {
        await fulfillJson(route, { user: { id: 1, tenantId: 1, username: 'e2e-mcp', displayName: 'E2E MCP', role: 'owner', hasPassword: true }, workspace: { id: 1, name: 'E2E', type: 'local', memberCount: 1 } })
        return
      }
      if (method === 'GET' && ['/api/import/tasks', '/api/drivers/download-tasks', '/api/plugins/tools/catalog', '/api/saved-queries', '/api/datasource/list'].includes(url.pathname)) {
        await fulfillJson(route, [])
        return
      }
      if (url.pathname === '/api/settings') {
        await fulfillJson(route, '{}')
        return
      }
      if (method === 'GET' && ['/api/network-proxy/config', '/api/network-proxy/effective', '/api/system-proxy/detect'].includes(url.pathname)) {
        await fulfillJson(route, { enabled: false })
        return
      }
      if (method === 'GET' && url.pathname === '/api/settings/sql-safety') {
        await fulfillJson(route, { guardEnabled: false, readOnlyDefault: false })
        return
      }
      if (method === 'GET' && url.pathname === '/api/db-types/capabilities') {
        await fulfillJson(route, [{ databaseType: 'MYSQL', displayName: 'MySQL', knownType: true, schemaStrategy: 'CATALOG_ONLY', dialectFamily: 'MYSQL', identifierQuote: 'BACKTICK' }])
        return
      }
      if (method === 'GET' && url.pathname === '/api/ai/providers') {
        await fulfillJson(route, { defaultProvider: 'hermetic', providers: ['hermetic'] })
        return
      }
      if (method === 'GET' && url.pathname.startsWith('/api/ai/provider-configs')) {
        await fulfillJson(route, [])
        return
      }
      if (method === 'GET' && url.pathname.startsWith('/api/sql/history')) {
        await fulfillJson(route, { list: [], total: 0 })
        return
      }
      if (method === 'GET' && url.pathname === '/api/ai-chat-history/query') {
        await fulfillJson(route, { list: [], total: 0 })
        return
      }
      // MCP HTTP 面（getMcpInfo / listMcpTools）
      if (url.pathname === MCP_ENDPOINT_PATH && method === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json; charset=utf-8',
          body: JSON.stringify({ name: 'magic-db-ai-mcp', version: '1.0.0', endpoint: 'http://127.0.0.1:18080/api/mcp', transport: 'http', tools: 2, protocolVersion: '2025-06-18' }),
        })
        return
      }
      if (url.pathname === MCP_ENDPOINT_PATH && method === 'POST') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json; charset=utf-8',
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, result: { tools: [
            { name: 'metadata.tables', description: 'E2E 列出表' },
            { name: 'sql.execute_select', description: 'E2E 只读执行' },
          ] } }),
        })
        return
      }
      await notFound()
    })

    await page.goto('/settings')
    await ensureAuthenticated(page)
    await page.locator('.settings-nav .nav-item').filter({ hasText: 'MCP 服务' }).first().click()

    // 面板加载：MCP HTTP 信息与 runtime 桥都已渲染
    const panel = page.locator('.settings-mcp, [class*="mcp"]').first()
    await expect(page.getByText('magic-db-ai-mcp').first()).toBeVisible({ timeout: 15000 })
    await expect(page.getByText('metadata.tables').first()).toBeVisible({ timeout: 15000 })

    const ipcCalls = () => page.evaluate(() => (window as unknown as { __mcpIpc: Record<string, unknown[]> }).__mcpIpc)

    // runtime 信息经 IPC 获取（面板挂载即拉取）
    await expect.poll(async () => (await ipcCalls())['mcp:get-runtime-info']?.length || 0, { timeout: 10000 }).toBeGreaterThanOrEqual(1)

    // 诊断：IPC 发起 + 检查项渲染
    await page.getByRole('button', { name: '诊断', exact: true }).click()
    await expect(page.getByText('E2E-IPC-BRIDGE-READY').first()).toBeVisible({ timeout: 10000 })
    expect((await ipcCalls())['mcp:diagnose'].length).toBeGreaterThanOrEqual(1)

    // 一键连接：切到 stdio（Electron 本地进程桥）→ preview → 确认 → connect
    await page.locator('.mcp-transport-group').getByText('stdio（本地进程）').click()
    const connectBtn = page.getByRole('button', { name: '一键连接并验证', exact: true })
    await expect(connectBtn).toBeEnabled({ timeout: 10000 })
    await connectBtn.click()
    const confirmBox = page.locator('.el-message-box')
    await expect(confirmBox).toBeVisible({ timeout: 10000 })
    await confirmBox.getByRole('button', { name: '执行并验证' }).click()

    // 成功结果渲染（verified → “连接成功，已通过 get/list 验证”）
    await expect(page.locator('.mcp-connect-result').first()).toContainText('连接成功', { timeout: 10000 })
    const finalCalls = await ipcCalls()
    const previews = finalCalls['mcp:preview-connect'] as Array<Record<string, unknown>>
    const connects = finalCalls['mcp:connect-client'] as Array<Record<string, unknown>>
    expect(previews.length, 'preview 必须恰好一次').toBe(1)
    expect(connects.length, 'connect 必须恰好一次').toBe(1)
    for (const request of [previews[0], connects[0]]) {
      expect(request.target).toBe('claude-code')
      expect(request.transport).toBe('stdio')
    }

    expect(unexpected, '设置页所有 HTTP 都必须有显式 hermetic handler').toEqual([])
  })
})
