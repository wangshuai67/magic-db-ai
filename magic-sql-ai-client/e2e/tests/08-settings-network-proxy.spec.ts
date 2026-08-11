import { test, expect, type Page } from '../fixtures/authenticated.fixture'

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

const apiOk = (data: unknown) => ({
  code: 200,
  message: 'success',
  data,
  timestamp: Date.now()
})

/** 与后端 NetworkProxyConfigService.PASSWORD_MASK、前端 PROXY_PASSWORD_MASK 一致 */
const PASSWORD_MASK = '********'

async function mockProxyApi(
  page: Page,
  initial: ProxyConfig = { mode: 'SYSTEM' },
  /** 叠加到 /effective 响应上的新字段，模拟后端的认证标记与生效告警 */
  effectiveExtra: { authenticated?: boolean; warning?: string } = {}
) {
  let config: ProxyConfig = initial
  const saved: ProxyConfig[] = []

  await page.route('**/api/network-proxy/config', async route => {
    if (route.request().method() === 'PUT') {
      config = route.request().postDataJSON() as ProxyConfig
      saved.push(config)
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(apiOk(null))
      })
      return
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(apiOk(config))
    })
  })

  await page.route('**/api/system-proxy/detect', route => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify(apiOk({
      detected: true,
      host: 'system.proxy.local',
      port: 8080,
      type: 'HTTP',
      source: 'e2e_stub',
      raw: 'system.proxy.local:8080'
    }))
  }))

  await page.route('**/api/network-proxy/effective', route => {
    const effective = config.mode === 'MANUAL' && config.manual
      ? {
          detected: true,
          host: config.manual.host,
          port: config.manual.port,
          type: config.manual.type,
          source: 'manual',
          raw: `${config.manual.type}://${config.manual.host}:${config.manual.port}`
        }
      : config.mode === 'SYSTEM'
        ? {
            detected: true,
            host: 'system.proxy.local',
            port: 8080,
            type: 'HTTP',
            source: 'e2e_stub',
            raw: 'system.proxy.local:8080'
          }
        : {
            detected: false,
            host: null,
            port: null,
            type: null,
            source: 'direct',
            raw: null
          }
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(apiOk({ ...effective, ...effectiveExtra }))
    })
  })

  return { saved }
}

async function openSettings(page: Page) {
  await page.goto('/settings')
  await expect(page.locator('.settings-page')).toBeVisible({ timeout: 15000 })
}

async function gotoSection(page: Page, name: string) {
  const nav = page.locator('.settings-nav .nav-item').filter({ hasText: name }).first()
  await expect(nav).toBeVisible()
  await nav.click()
}

test.describe('设置 - 网络代理与日期时间格式', () => {
  test('三种代理模式、手动认证字段与保存后即时生效信息', async ({ page }) => {
    const { saved } = await mockProxyApi(page)
    await openSettings(page)
    await gotoSection(page, '网络')

    await expect(page.locator('.setting-row').filter({ hasText: '检测到的系统代理' }))
      .toContainText('HTTP://system.proxy.local:8080')

    await page.locator('.el-segmented__item').filter({ hasText: '手动配置' }).click()

    const typeRow = page.locator('.setting-row').filter({ hasText: '协议类型' })
    await typeRow.locator('.el-select').click()
    await page.locator('.el-select-dropdown__item').filter({ hasText: 'SOCKS5' }).click()

    await page.locator('.setting-row').filter({ hasText: '代理服务器' }).locator('input').fill('proxy.e2e.local')
    await page.locator('.setting-row').filter({ hasText: '端口' }).locator('input').fill('1080')

    const authRow = page.locator('.setting-row').filter({ hasText: '代理认证' })
    const authInputs = authRow.locator('input')
    await authInputs.nth(0).fill('e2e-user')
    await authInputs.nth(1).fill('e2e-password')

    await page.getByRole('button', { name: '保存代理配置' }).click()

    await expect.poll(() => saved.length).toBe(1)
    expect(saved[0]).toEqual({
      mode: 'MANUAL',
      manual: {
        type: 'SOCKS5',
        host: 'proxy.e2e.local',
        port: 1080,
        username: 'e2e-user',
        password: 'e2e-password'
      }
    })
    await expect(page.locator('.setting-row').filter({ hasText: '当前生效的代理' }))
      .toContainText('SOCKS5://proxy.e2e.local:1080')
    await expect(page.locator('.el-message__content').filter({ hasText: '代理配置已保存并立即生效' }))
      .toBeVisible()

    await page.locator('.el-segmented__item').filter({ hasText: '直连' }).click()
    await page.getByRole('button', { name: '保存代理配置' }).click()
    await expect.poll(() => saved.length).toBe(2)
    expect(saved[1]).toEqual({ mode: 'DIRECT' })
    await expect(page.locator('.setting-row').filter({ hasText: '当前生效的代理' }))
      .toContainText('直连')
  })

  test('已存密码显示为掩码并原样回传，SOCKS5 与后端告警都要提示', async ({ page }) => {
    // 后端 GET 返回掩码而不是明文密码；前端不能把掩码当成用户输入的新密码
    const { saved } = await mockProxyApi(page, {
      mode: 'MANUAL',
      manual: {
        type: 'SOCKS5',
        host: 'saved.proxy.local',
        port: 1080,
        username: 'saved-user',
        password: PASSWORD_MASK
      }
    }, { authenticated: true, warning: '后端出网不支持 SOCKS5：请求会绕过代理直连。' })

    await openSettings(page)
    await gotoSection(page, '网络')

    // 掩码提示告诉用户"不动就是沿用"，否则会以为密码丢了要重输
    await expect(page.locator('.settings-section').filter({ hasText: '代理模式' }))
      .toContainText('密码已保存，显示为掩码')
    // SOCKS5 在保存前就要警告：后端 HttpClient 会忽略它并直连
    await expect(page.locator('.el-alert__title').filter({ hasText: '后端出网不支持 SOCKS5' }).first())
      .toBeVisible()
    // 后端回传的 authenticated 标记
    await expect(page.locator('.setting-row').filter({ hasText: '当前生效的代理' }))
      .toContainText('已配置认证')

    // 只改端口，密码字段不碰：必须把掩码原样回传，后端才知道"沿用已存密码"
    await page.locator('.setting-row').filter({ hasText: '端口' }).locator('input').fill('1081')
    await page.getByRole('button', { name: '保存代理配置' }).click()

    await expect.poll(() => saved.length).toBe(1)
    expect(saved[0].manual?.password).toBe(PASSWORD_MASK)
    expect(saved[0].manual?.port).toBe(1081)
  })

  test('日期时间格式使用包含 7 个预设项的下拉框', async ({ page }) => {
    await mockProxyApi(page)
    await openSettings(page)
    await gotoSection(page, '查询与结果')

    const row = page.locator('.setting-row').filter({ hasText: '日期时间显示格式' })
    const select = row.locator('.el-select')
    await expect(select).toBeVisible()
    await select.click()

    const dropdown = page.locator('.el-select-dropdown:visible')
    const expected = [
      'YYYY-MM-DD HH:mm:ss',
      'YYYY-MM-DD HH:mm:ss.SSS',
      'YYYY/MM/DD HH:mm:ss',
      'YYYY-MM-DD',
      'YYYY/MM/DD',
      'MM-DD HH:mm',
      'HH:mm:ss'
    ]
    for (const pattern of expected) {
      await expect(dropdown.locator('.el-select-dropdown__item').filter({ hasText: pattern }).first())
        .toBeVisible()
    }
    expect(await dropdown.locator('.el-select-dropdown__item').count()).toBe(7)

    await dropdown.locator('.el-select-dropdown__item').filter({ hasText: 'YYYY-MM-DD HH:mm:ss.SSS' }).click()
    await expect.poll(() => page.evaluate(() => localStorage.getItem('ui.dateTimeDisplayFormat')))
      .toBe('YYYY-MM-DD HH:mm:ss.SSS')
  })
})
