import {
  expect,
  test,
  type Page,
  type Route,
} from '../fixtures/authenticated.fixture'

type ProxyMode = 'SYSTEM' | 'MANUAL' | 'DIRECT'
type ProxyConfig = {
  mode: ProxyMode
  manual?: {
    type: string
    host: string
    port: number
    username?: string
    password?: string
  }
}

type EffectiveProxy = {
  detected: boolean
  host: string | null
  port: number | null
  type: string | null
  source: string
  raw: string | null
}

type ApiCall = {
  method: string
  path: string
  payload: unknown
}

const MANUAL_CONFIG: ProxyConfig = {
  mode: 'MANUAL',
  manual: {
    type: 'SOCKS5',
    host: 'proxy.rollback.e2e',
    port: 1080,
    username: 'rollback-user',
    password: 'rollback-password',
  },
}
const DIRECT_CONFIG: ProxyConfig = { mode: 'DIRECT' }
const MANUAL_EFFECTIVE: EffectiveProxy = {
  detected: true,
  host: 'proxy.rollback.e2e',
  port: 1080,
  type: 'SOCKS5',
  source: 'manual',
  raw: 'SOCKS5://proxy.rollback.e2e:1080',
}
const SYSTEM_EFFECTIVE: EffectiveProxy = {
  detected: true,
  host: 'system.proxy.e2e',
  port: 8080,
  type: 'HTTP',
  source: 'e2e_stub',
  raw: 'system.proxy.e2e:8080',
}
const APP_SHELL_USER = {
  user: {
    id: 44,
    tenantId: 1,
    username: 'proxy-rollback-e2e',
    displayName: '代理回滚 E2E',
    email: 'proxy-rollback@example.test',
    role: 'owner',
    hasPassword: true,
  },
  workspace: {
    id: 44,
    name: '代理回滚 E2E 工作区',
    type: 'local',
    memberCount: 1,
  },
}
const DIRECT_FAILURE = 'E2E：直连代理配置保存失败'
const DIRECT_FAILURE_CONSOLE = new RegExp(
  `^(?:Failed to save proxy config: Error|Failed to save proxy config: Error: ${DIRECT_FAILURE}(?:\\n\\s+at .*)*)$`,
)

function apiEnvelope(code: number, message: string, data: unknown) {
  return {
    code,
    message,
    data,
    timestamp: 1_786_000_000_000,
    traceId: 'e2e-network-proxy-rollback',
    success: code === 200,
  }
}

async function fulfillJson(route: Route, body: unknown) {
  await route.fulfill({
    status: 200,
    contentType: 'application/json; charset=utf-8',
    body: JSON.stringify(body),
  })
}

async function openNetworkSettings(page: Page) {
  await page.goto('/settings')
  await expect(page.locator('.settings-page')).toBeVisible()
  const networkNav = page.locator('.settings-nav .nav-item').filter({ hasText: '网络' }).first()
  await expect(networkNav).toBeVisible()
  await networkNav.click()
}

function proxyMode(page: Page, label: string) {
  return page.locator('.el-segmented__item').filter({ hasText: label }).first()
}

function effectiveProxyRow(page: Page) {
  return page.locator('.setting-row').filter({ hasText: '当前生效的代理' })
}

function normalizeConcurrentProbeOrder(calls: ApiCall[]): ApiCall[] {
  const normalized = [...calls]
  for (let index = 0; index < normalized.length - 1; index += 1) {
    if (
      normalized[index].path === '/api/system-proxy/detect'
      && normalized[index + 1].path === '/api/system/instance'
    ) {
      ;[normalized[index], normalized[index + 1]] = [normalized[index + 1], normalized[index]]
      index += 1
    }
  }
  return normalized
}

test('MANUAL 持久化后 DIRECT 业务失败保留编辑态，刷新从 GET 恢复旧配置', async ({ page, errorMonitor }) => {
  let persistedConfig: ProxyConfig = { mode: 'SYSTEM' }
  let persistedEffective: EffectiveProxy = SYSTEM_EFFECTIVE
  let putCount = 0
  const calls: ApiCall[] = []
  const unexpectedCalls: ApiCall[] = []

  // 避免通知中心在本测试访问外部 release.json；每次 reload 都写入刚检查过的时间戳。
  await page.addInitScript(() => {
    localStorage.setItem('magicdb.release.lastCheckAt', String(Date.now()))
  })

  // 所有 API 都由同一个 hermetic 路由显式响应；未声明请求会被记录并返回失败，不能静默漏过。
  await page.route(/^https?:\/\/[^/]+\/api(?:\/|$)/, async route => {
    const request = route.request()
    const url = new URL(request.url())
    const method = request.method()
    const path = `${url.pathname}${url.search}`
    let payload: unknown = null
    if (request.postData() !== null) {
      try {
        payload = request.postDataJSON()
      } catch {
        payload = request.postData()
      }
    }
    const call = { method, path, payload }
    calls.push(call)

    if (method === 'GET' && path === '/api/settings?key=global') {
      await fulfillJson(route, apiEnvelope(200, 'success', '{}'))
      return
    }
    if (method === 'GET' && path === '/api/settings?key=shortcuts') {
      await fulfillJson(route, apiEnvelope(200, 'success', '{}'))
      return
    }
    // app shell 在 main.ts 里无条件拉一次能力清单，与代理无关，给空数组即可
    if (method === 'GET' && path === '/api/db-types/capabilities') {
      await fulfillJson(route, apiEnvelope(200, 'success', []))
      return
    }
    if (method === 'GET' && path === '/api/users/bootstrap') {
      await fulfillJson(route, apiEnvelope(200, 'success', {
        initialized: true,
        hasPassword: true,
        username: APP_SHELL_USER.user.username,
        displayName: APP_SHELL_USER.user.displayName,
        workspace: APP_SHELL_USER.workspace,
      }))
      return
    }
    if (method === 'GET' && path === '/api/users/me') {
      await fulfillJson(route, apiEnvelope(200, 'success', APP_SHELL_USER))
      return
    }
    if (method === 'GET' && path === '/api/import/tasks?limit=20') {
      await fulfillJson(route, apiEnvelope(200, 'success', []))
      return
    }
    if (method === 'GET' && path === '/api/drivers/download-tasks?limit=20') {
      await fulfillJson(route, apiEnvelope(200, 'success', []))
      return
    }
    if (method === 'GET' && path === '/api/plugins/tools/catalog') {
      await fulfillJson(route, apiEnvelope(200, 'success', []))
      return
    }
    if (method === 'GET' && path === '/api/system/instance') {
      await fulfillJson(route, apiEnvelope(200, 'success', {
        startupToken: null,
        pid: 4400,
      }))
      return
    }
    if (method === 'GET' && path === '/api/network-proxy/config') {
      await fulfillJson(route, apiEnvelope(200, 'success', persistedConfig))
      return
    }
    if (method === 'GET' && path === '/api/system-proxy/detect') {
      await fulfillJson(route, apiEnvelope(200, 'success', SYSTEM_EFFECTIVE))
      return
    }
    if (method === 'GET' && path === '/api/network-proxy/effective') {
      await fulfillJson(route, apiEnvelope(200, 'success', persistedEffective))
      return
    }
    if (method === 'PUT' && path === '/api/network-proxy/config') {
      putCount += 1
      if (putCount === 1) {
        persistedConfig = structuredClone(payload as ProxyConfig)
        persistedEffective = structuredClone(MANUAL_EFFECTIVE)
        await fulfillJson(route, apiEnvelope(200, 'success', null))
        return
      }
      if (putCount === 2) {
        await fulfillJson(route, apiEnvelope(500, DIRECT_FAILURE, null))
        return
      }
    }

    unexpectedCalls.push(call)
    await route.fulfill({
      status: 501,
      contentType: 'application/json; charset=utf-8',
      body: JSON.stringify(apiEnvelope(501, `未声明的 E2E API：${method} ${path}`, null)),
    })
  })

  await openNetworkSettings(page)
  await expect.poll(() => calls.filter(call => call.path === '/api/network-proxy/effective').length).toBe(1)
  await expect.poll(() => calls.filter(call => call.path === '/api/plugins/tools/catalog').length).toBe(1)
  await expect.poll(() => calls.filter(call => call.path === '/api/users/me').length).toBe(1)
  await expect(effectiveProxyRow(page)).toContainText('HTTP://system.proxy.e2e:8080')

  await proxyMode(page, '手动配置').click()
  const typeRow = page.locator('.setting-row').filter({ hasText: '协议类型' })
  await typeRow.locator('.el-select').click()
  await page.locator('.el-select-dropdown__item').filter({ hasText: 'SOCKS5' }).click()
  await page.locator('.setting-row').filter({ hasText: '代理服务器' }).locator('input').fill(MANUAL_CONFIG.manual!.host)
  await page.locator('.setting-row').filter({ hasText: '端口' }).locator('input').fill(String(MANUAL_CONFIG.manual!.port))
  const authInputs = page.locator('.setting-row').filter({ hasText: '代理认证' }).locator('input')
  await authInputs.nth(0).fill(MANUAL_CONFIG.manual!.username!)
  await authInputs.nth(1).fill(MANUAL_CONFIG.manual!.password!)
  await page.getByRole('button', { name: '保存代理配置' }).click()

  await expect.poll(() => putCount).toBe(1)
  await expect(page.locator('.el-message__content')).toHaveText('代理配置已保存并立即生效')
  await expect(effectiveProxyRow(page)).toContainText('SOCKS5://proxy.rollback.e2e:1080')

  // 首次刷新必须由独立的 config/effective GET 回显持久化后的 MANUAL，而不是沿用页面内存。
  await page.reload()
  await expect(page.locator('.settings-page')).toBeVisible()
  await page.locator('.settings-nav .nav-item').filter({ hasText: '网络' }).first().click()
  await expect.poll(() => calls.filter(call => call.path === '/api/network-proxy/effective').length).toBe(3)
  await expect.poll(() => calls.filter(call => call.path === '/api/plugins/tools/catalog').length).toBe(2)
  await expect.poll(() => calls.filter(call => call.path === '/api/users/me').length).toBe(2)
  await expect(proxyMode(page, '手动配置')).toHaveClass(/is-selected/)
  await expect(page.locator('.setting-row').filter({ hasText: '代理服务器' }).locator('input')).toHaveValue(MANUAL_CONFIG.manual!.host)
  await expect(page.locator('.setting-row').filter({ hasText: '端口' }).locator('input')).toHaveValue(String(MANUAL_CONFIG.manual!.port))
  await expect(effectiveProxyRow(page)).toContainText('SOCKS5://proxy.rollback.e2e:1080')

  // 业务失败是 HTTP 200 + code 500；只精确认领 SettingsView 预期写出的这一条 console.error。
  errorMonitor.allow({
    kind: 'console.error',
    text: DIRECT_FAILURE_CONSOLE,
  })
  await proxyMode(page, '直连').click()
  await page.getByRole('button', { name: '保存代理配置' }).click()

  await expect.poll(() => putCount).toBe(2)
  await expect(page.locator('.el-notification').filter({ hasText: DIRECT_FAILURE })).toContainText('请求失败')
  await expect(page.locator('.el-message--error .el-message__content')).toHaveText(DIRECT_FAILURE)
  await expect(proxyMode(page, '直连')).toHaveClass(/is-selected/)
  await expect(effectiveProxyRow(page)).toContainText('SOCKS5://proxy.rollback.e2e:1080')
  expect(calls.filter(call => call.method === 'GET' && call.path === '/api/network-proxy/effective')).toHaveLength(3)
  expect(errorMonitor.events().filter(event => event.kind === 'console.error' && DIRECT_FAILURE_CONSOLE.test(event.text))).toHaveLength(1)

  // 失败后编辑表单暂不回滚；再次刷新才由 GET 把 DIRECT 编辑态回滚为旧 MANUAL。
  await page.reload()
  await expect(page.locator('.settings-page')).toBeVisible()
  await page.locator('.settings-nav .nav-item').filter({ hasText: '网络' }).first().click()
  await expect.poll(() => calls.filter(call => call.path === '/api/network-proxy/effective').length).toBe(4)
  await expect.poll(() => calls.filter(call => call.path === '/api/plugins/tools/catalog').length).toBe(3)
  await expect.poll(() => calls.filter(call => call.path === '/api/users/me').length).toBe(3)
  await expect(proxyMode(page, '手动配置')).toHaveClass(/is-selected/)
  await expect(page.locator('.setting-row').filter({ hasText: '代理服务器' }).locator('input')).toHaveValue(MANUAL_CONFIG.manual!.host)
  await expect(page.locator('.setting-row').filter({ hasText: '端口' }).locator('input')).toHaveValue(String(MANUAL_CONFIG.manual!.port))
  await expect(effectiveProxyRow(page)).toContainText('SOCKS5://proxy.rollback.e2e:1080')

  expect(unexpectedCalls).toEqual([])
  // 两个 GET 来自独立并发任务；仅规范化 Firefox 已观察到的相邻反序，其余 34 次调用仍逐项锁定。
  expect(normalizeConcurrentProbeOrder(calls)).toEqual([
    { method: 'GET', path: '/api/settings?key=global', payload: null },
    { method: 'GET', path: '/api/settings?key=shortcuts', payload: null },
    { method: 'GET', path: '/api/db-types/capabilities', payload: null },
    { method: 'GET', path: '/api/users/bootstrap', payload: null },
    { method: 'GET', path: '/api/import/tasks?limit=20', payload: null },
    { method: 'GET', path: '/api/drivers/download-tasks?limit=20', payload: null },
    { method: 'GET', path: '/api/users/me', payload: null },
    { method: 'GET', path: '/api/network-proxy/config', payload: null },
    { method: 'GET', path: '/api/plugins/tools/catalog', payload: null },
    { method: 'GET', path: '/api/system/instance', payload: null },
    { method: 'GET', path: '/api/system-proxy/detect', payload: null },
    { method: 'GET', path: '/api/network-proxy/effective', payload: null },
    { method: 'PUT', path: '/api/network-proxy/config', payload: MANUAL_CONFIG },
    { method: 'GET', path: '/api/network-proxy/effective', payload: null },
    { method: 'GET', path: '/api/settings?key=global', payload: null },
    { method: 'GET', path: '/api/settings?key=shortcuts', payload: null },
    { method: 'GET', path: '/api/db-types/capabilities', payload: null },
    { method: 'GET', path: '/api/users/bootstrap', payload: null },
    { method: 'GET', path: '/api/import/tasks?limit=20', payload: null },
    { method: 'GET', path: '/api/drivers/download-tasks?limit=20', payload: null },
    { method: 'GET', path: '/api/users/me', payload: null },
    { method: 'GET', path: '/api/network-proxy/config', payload: null },
    { method: 'GET', path: '/api/plugins/tools/catalog', payload: null },
    { method: 'GET', path: '/api/system/instance', payload: null },
    { method: 'GET', path: '/api/system-proxy/detect', payload: null },
    { method: 'GET', path: '/api/network-proxy/effective', payload: null },
    { method: 'PUT', path: '/api/network-proxy/config', payload: DIRECT_CONFIG },
    { method: 'GET', path: '/api/settings?key=global', payload: null },
    { method: 'GET', path: '/api/settings?key=shortcuts', payload: null },
    { method: 'GET', path: '/api/db-types/capabilities', payload: null },
    { method: 'GET', path: '/api/users/bootstrap', payload: null },
    { method: 'GET', path: '/api/import/tasks?limit=20', payload: null },
    { method: 'GET', path: '/api/drivers/download-tasks?limit=20', payload: null },
    { method: 'GET', path: '/api/users/me', payload: null },
    { method: 'GET', path: '/api/network-proxy/config', payload: null },
    { method: 'GET', path: '/api/plugins/tools/catalog', payload: null },
    { method: 'GET', path: '/api/system/instance', payload: null },
    { method: 'GET', path: '/api/system-proxy/detect', payload: null },
    { method: 'GET', path: '/api/network-proxy/effective', payload: null },
  ])
  expect(Object.fromEntries(
    [...new Set(calls.map(call => `${call.method} ${call.path}`))]
      .map(key => [key, calls.filter(call => `${call.method} ${call.path}` === key).length]),
  )).toEqual({
    'GET /api/settings?key=global': 3,
    'GET /api/settings?key=shortcuts': 3,
    'GET /api/db-types/capabilities': 3,
    'GET /api/users/bootstrap': 3,
    'GET /api/import/tasks?limit=20': 3,
    'GET /api/drivers/download-tasks?limit=20': 3,
    'GET /api/users/me': 3,
    'GET /api/network-proxy/config': 3,
    'GET /api/plugins/tools/catalog': 3,
    'GET /api/system/instance': 3,
    'GET /api/system-proxy/detect': 3,
    'GET /api/network-proxy/effective': 4,
    'PUT /api/network-proxy/config': 2,
  })
})
