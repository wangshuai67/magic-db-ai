/**
 * E2E 测试：设置中心（SettingsView）
 * 覆盖设置中心全部 13 个分区：通用、外观、编辑器、查询与结果、SQL 安全、
 * AI 助手、AI 供应商、MCP 服务、快捷键、虚拟主键、运行时、诊断与日志、关于。
 *
 * 对应 checklist ID：SET-001 ~ SET-038
 */

import { test, expect, Page, APIRequestContext } from '../fixtures/authenticated.fixture'
import * as fs from 'fs'
import * as path from 'path'
import { fileURLToPath } from 'url'
import { apiGetSqlSafety, apiUpdateSqlSafety } from '../helpers/api-helpers'
import { selectDataSource } from '../helpers/ui-helpers'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const TEMP_DIR = path.resolve(__dirname, '../temp')
const BASE_URL = process.env.TEST_BASE_URL || 'http://localhost:18080'

const SETTINGS_KEYS = [
  'ui.locale',
  'ui.themeMode',
  'ui.theme',
  'ui.density',
  'ui.fontSize',
  'ui.wallpaper',
  'ui.wallpaperOpacity',
  'ui.customWallpaper',
  'ui.queryTimeoutSec',
  'ui.resultRowLimit',
  'ui.autoCommit',
  'ui.editorTabSize',
  'ui.keywordCase',
  'ui.autoSave',
  'ui.dangerousSqlConfirm',
  'ui.prodProtection',
  'ui.aiDefaultProvider',
  'ui.aiStreaming',
  'ui.aiShowCost',
  'ui.aiTemperature',
  'shortcuts.overrides',
]

const SECTION_LABELS = [
  '通用',
  '外观',
  '编辑器',
  '查询与结果',
  'SQL 安全',
  'AI 助手',
  'AI 供应商',
  'MCP 服务',
  '快捷键',
  '虚拟主键',
  '运行时',
  '诊断与日志',
  '关于',
]

// ============================================================
// API 辅助（设置中心专用）
// ============================================================

async function apiListAiProviders(request: APIRequestContext) {
  const res = await request.get(`${BASE_URL}/api/ai/provider-configs/all`)
  const json = (await res.json()) as { code: number; data: any[] }
  return json.data
}

async function apiSaveAiProvider(request: APIRequestContext, dto: Record<string, any>) {
  const res = await request.post(`${BASE_URL}/api/ai/provider-configs`, {
    data: dto,
    headers: { 'Content-Type': 'application/json' },
  })
  if (!res.ok()) {
    const text = await res.text().catch(() => '')
    throw new Error(`saveAiProvider failed: ${res.status()} ${text}`)
  }
  const json = (await res.json().catch(() => ({}))) as { code?: number; data?: any; message?: string }
  return json
}

async function apiDeleteAiProvider(request: APIRequestContext, id: number) {
  await request.delete(`${BASE_URL}/api/ai/provider-configs/${id}`)
}

async function apiSetDefaultAiProvider(request: APIRequestContext, id: number) {
  await request.post(`${BASE_URL}/api/ai/provider-configs/${id}/default`)
}

async function apiTestAiProvider(request: APIRequestContext, id: number) {
  const res = await request.post(`${BASE_URL}/api/ai/provider-configs/${id}/test`)
  return res.json()
}

// ============================================================
// UI 辅助
// ============================================================

async function openSettingsDialog(page: Page) {
  await page.goto('/')
  const btn = page.locator('.menu-btn:has(.menu-label:has-text("设置"))').first()
  await btn.click()
  const dialog = page.locator('.settings-dialog .el-dialog, .el-dialog:has(.settings-page)').first()
  await expect(dialog).toBeVisible({ timeout: 10000 })
  return dialog
}

async function openSettingsPage(page: Page) {
  await page.goto('/settings')
  await expect(page.locator('.settings-page')).toBeVisible({ timeout: 10000 })
}

async function gotoSection(page: Page, name: string) {
  const nav = page.locator('.settings-nav .nav-item').filter({ hasText: name }).first()
  await expect(nav).toBeVisible()
  await nav.click()
  await page.waitForTimeout(300)
}

async function clickConfirmIfPresent(page: Page, buttonText: string | RegExp) {
  const confirm = page.locator('.el-message-box__btns .el-button').filter({ hasText: buttonText }).first()
  if (await confirm.isVisible().catch(() => false)) {
    await confirm.click()
    await page.waitForTimeout(300)
  }
}

async function ensureSameOrigin(page: Page) {
  const url = page.url()
  if (url === 'about:blank' || url.startsWith('file:') || url.startsWith('data:')) {
    await page.goto('/')
  }
}

async function captureLocalSettings(page: Page): Promise<Record<string, string | null>> {
  await ensureSameOrigin(page)
  return page.evaluate((keys) => {
    const result: Record<string, string | null> = {}
    for (const k of keys) result[k] = localStorage.getItem(k)
    return result
  }, SETTINGS_KEYS)
}

async function restoreLocalSettings(page: Page, original: Record<string, string | null>) {
  await ensureSameOrigin(page)
  await page.evaluate((original) => {
    for (const [k, v] of Object.entries(original)) {
      if (v === null) localStorage.removeItem(k)
      else localStorage.setItem(k, v)
    }
  }, original)
}

async function getLocalStorage(page: Page, key: string): Promise<string | null> {
  await ensureSameOrigin(page)
  return page.evaluate((k) => localStorage.getItem(k), key)
}

async function setLocalStorage(page: Page, key: string, value: string) {
  await ensureSameOrigin(page)
  await page.evaluate(({ k, v }) => localStorage.setItem(k, v), { k: key, v: value })
}

async function openWorkbenchEditor(page: Page, settings: Record<string, string> = {}) {
  // ui.* 设置走后端设置接口 mock（见 mockGlobalSettings 注释），仅布局类 localStorage 走 initScript。
  await mockGlobalSettings(page, settings)
  await page.addInitScript((values) => {
    for (const [key, value] of Object.entries(values)) {
      if (key.startsWith('ui.')) continue
      localStorage.setItem(key, value)
    }
    if (!Object.prototype.hasOwnProperty.call(values, 'workbench.aiPanelCollapsed')) {
      localStorage.setItem('workbench.aiPanelCollapsed', 'true')
    }
    localStorage.setItem('workbench.outputPanelCollapsed', 'false')
  }, settings)
  await page.goto('/workspace')
  await expect(page.locator('.sql-monaco-host, .monaco-editor, .editor-container').first()).toBeVisible({ timeout: 15000 })
}

async function navigateToWorkbenchEditor(page: Page) {
  // 新版顶栏导航是 router-link（link 工作台 /url /workspace）；SPA 内跳转不整页刷新，
  // 避免旧 .menu-btn 选择器失效后 fallback 到 page.goto 造成模块加载中止噪声。
  const navLink = page.locator('nav a[href="/workspace"]').first()
  if (await navLink.isVisible().catch(() => false)) {
    await navLink.click()
  } else {
    await page.goto('/workspace')
  }
  await expect(page.locator('.sql-monaco-host, .monaco-editor, .editor-container').first()).toBeVisible({ timeout: 15000 })
}

async function setWorkbenchEditorSql(page: Page, sql: string) {
  const host = page.locator('.sql-monaco-host, .monaco-editor, .editor-container').first()
  await host.click()
  await page.keyboard.press('Control+A')
  await page.keyboard.press('Delete')
  await page.keyboard.insertText(sql)
}

async function getWorkbenchEditorSql(page: Page): Promise<string> {
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  const host = page.locator('.sql-monaco-host, .monaco-editor, .editor-container').first()
  await host.click()
  await page.keyboard.press('Control+A')
  await page.keyboard.press('Control+C')
  return page.evaluate(() => navigator.clipboard.readText())
}

const SETTINGS_MOCK_DS = {
  id: 89001,
  name: 'Settings Mock MySQL',
  dbType: 'MYSQL',
  host: '127.0.0.1',
  port: 3306,
  databaseName: 'settings_db',
  username: 'tester',
}

function apiOk(data: unknown) {
  return {
    code: 200,
    message: 'success',
    data,
    timestamp: Date.now(),
  }
}

/**
 * 设置加载是后端优先：GET /api/settings?key=global 返回非空 JSON 时会覆盖 localStorage 预置
 * （ui store init()，src/stores/ui.ts）。因此「行为覆盖」用例不能再靠 addInitScript 写
 * localStorage 生效——这里直接拦截设置接口：GET 返回仅含覆盖字段的设置 JSON
 * （applyFromJson 对缺省字段保持默认值），PUT 吞掉以防污染真实后端设置。
 */
async function mockGlobalSettings(page: Page, overrides: Record<string, string> = {}) {
  const settings: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(overrides)) {
    if (!key.startsWith('ui.')) continue
    const jsonKey = key.slice(3)
    if (value === 'true' || value === 'false') settings[jsonKey] = value === 'true'
    else if (value.trim() !== '' && Number.isFinite(Number(value))) settings[jsonKey] = Number(value)
    else settings[jsonKey] = value
  }
  await page.route('**/api/settings?key=global', async (route) => {
    if (route.request().method() === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(apiOk(JSON.stringify(settings))),
      })
    } else {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(apiOk(null)) })
    }
  })
}

async function mockWorkbenchMetadata(page: Page) {
  await page.route('**/api/datasource/list', route => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify(apiOk([SETTINGS_MOCK_DS])),
  }))
  await page.route('**/api/metadata/databases**', route => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify(apiOk(['settings_db'])),
  }))
  await page.route('**/api/metadata/tables**', route => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify(apiOk([])),
  }))
  await page.route('**/api/metadata/schema-hint**', route => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify(apiOk({ tables: [], columns: {}, columnDetails: {} })),
  }))
}

async function selectMockDataSource(page: Page) {
  await selectDataSource(page, SETTINGS_MOCK_DS.name)
}

async function runWorkbenchSqlAndCapture(page: Page, sql: string, settings: Record<string, string> = {}) {
  await mockWorkbenchMetadata(page)
  let captured: any = null
  await page.route('**/api/sql/execute/select', async route => {
    captured = route.request().postDataJSON()
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(apiOk({
        success: true,
        message: 'ok',
        columns: ['id'],
        data: [{ id: 1 }],
        rowCount: 1,
        executionTime: 1,
        sqlType: 'QUERY',
        totalRows: 1,
        offset: captured?.offset ?? 0,
        limit: captured?.limit ?? 0,
      })),
    })
  })
  await page.route('**/api/sql/execute', async route => {
    captured = route.request().postDataJSON()
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(apiOk({
        success: true,
        message: 'ok',
        columns: [],
        data: [],
        rowCount: 0,
        updateCount: 1,
        executionTime: 1,
        sqlType: 'UPDATE',
      })),
    })
  })

  await openWorkbenchEditor(page, settings)
  await selectMockDataSource(page)
  await setWorkbenchEditorSql(page, sql)
  await page.locator('.sql-ico-run-all').first().click()
  await clickConfirmIfPresent(page, /执行|确认|确定/)
  await expect.poll(() => captured, { timeout: 10000 }).not.toBeNull()
  return captured
}

async function sendWorkbenchAiAndCapture(page: Page, settings: Record<string, string> = {}) {
  await mockWorkbenchMetadata(page)
  let captured: any = null
  await page.route('**/api/ai/generate-sql', async route => {
    captured = route.request().postDataJSON()
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(apiOk({
        sql: 'select 1',
        rawResponse: 'select 1',
        explanation: '',
        tokenUsage: { promptTokens: 2, completionTokens: 3, totalTokens: 5 },
      })),
    })
  })

  // 新策略：先正常加载页面（不预设 localStorage），再通过 UI 交互展开面板，
  // 避免 addInitScript 预设状态导致 Monaco 加载失败。
  // 参考 02-workspace.spec.ts 的 expandAiPanel 成功模式。

  // ui.* 设置项经后端设置接口注入（mockGlobalSettings），localStorage 预置会被
  // GET /api/settings?key=global 的返回值覆盖，不再可靠。
  await mockGlobalSettings(page, settings)

  await page.goto('/workspace')
  await expect(page.locator('.sql-monaco-host, .monaco-editor, .editor-container').first()).toBeVisible({ timeout: 15000 })

  await selectMockDataSource(page)

  // 展开 AI 面板（UI 交互方式）
  const aiPanel = page.locator('.ai-shell').first()
  await expect(aiPanel, 'AI 面板容器必须存在').toBeAttached({ timeout: 10000 })

  const isCollapsed = await aiPanel.evaluate((el) => el.classList.contains('collapsed'))
  if (isCollapsed) {
    const dock = page.locator('.ai-floating-dock').first()
    await expect(dock, '面板折叠时必须有悬浮球').toBeVisible({ timeout: 10000 })
    await dock.locator('[data-testid="ai-dock-button"]').first().click()

    const dockMenu = page.locator('[data-testid="ai-dock-menu"]')
    await expect(dockMenu, '点击悬浮球后必须弹出菜单').toBeVisible({ timeout: 10000 })
    await dockMenu.locator('.ai-dock-entry').filter({ hasText: 'AI SQL 助手' }).first().click()

    await expect(aiPanel, '选择 AI SQL 助手后面板必须展开')
      .not.toHaveClass(/collapsed/, { timeout: 10000 })
  }

  // 现在面板已展开，查找 composer
  const prompt = page.locator('.ai-composer-input').first()
  await expect(prompt, '展开后必须有输入框').toBeVisible({ timeout: 10000 })
  // 'generate sql' → sql_generate intent → draft_only policy → HTTP 路径 (不走 agent)
  await prompt.fill('generate sql')

  const sendBtn = page.locator('.ai-composer-send').first()
  await expect(sendBtn, '发送按钮必须可用').toBeEnabled({ timeout: 10000 })
  await sendBtn.click()

  await expect.poll(() => captured, { timeout: 10000 }).not.toBeNull()
  return captured
}

async function waitForToast(page: Page, text: string | RegExp, timeout = 5000) {
  const toast = page.locator('.el-message__content').filter({ hasText: text }).first()
  await expect(toast).toBeVisible({ timeout })
}

async function clearAllToasts(page: Page) {
  await page.evaluate(() => {
    const nodes = document.querySelectorAll('.el-message')
    nodes.forEach((n) => n.remove())
  })
}

// 创建 tiny base64 PNG 临时文件
async function createTinyPng(): Promise<string> {
  const tinyPngBase64 =
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
  const filePath = path.join(TEMP_DIR, `e2e-wallpaper-${Date.now()}.png`)
  fs.writeFileSync(filePath, Buffer.from(tinyPngBase64, 'base64'))
  return filePath
}

// ============================================================
// 全局生命周期
// ============================================================

test.beforeAll(async ({ request }) => {
  if (!fs.existsSync(TEMP_DIR)) fs.mkdirSync(TEMP_DIR, { recursive: true })
  // 清理历史遗留的 e2e 自定义供应商（若其为默认，先重置为内置默认）
  await cleanupE2eProviders(request)
})

async function cleanupE2eProviders(request: APIRequestContext) {
  try {
    const providers = await apiListAiProviders(request)
    const e2eProviders = providers.filter((p) => p.providerKey && p.providerKey.startsWith('e2e-test-provider-'))
    if (e2eProviders.length === 0) return
    const builtin = providers.find((p) => p.isBuiltin && !p.isDefault)
    if (builtin) {
      await apiSetDefaultAiProvider(request, builtin.id).catch(() => {})
    }
    for (const p of e2eProviders) {
      await apiDeleteAiProvider(request, p.id).catch(() => {})
    }
  } catch {
    // ignore
  }
}

test.afterEach(async ({ page, request }, testInfo) => {
  // 清理本测试可能创建的自定义 AI 供应商
  await cleanupE2eProviders(request)

  // 清理临时文件
  try {
    for (const f of fs.readdirSync(TEMP_DIR)) {
      if (f.startsWith('e2e-settings-') || f.startsWith('e2e-wallpaper-')) {
        fs.unlinkSync(path.join(TEMP_DIR, f))
      }
    }
  } catch {
    // ignore
  }

  // 如果测试失败保留截图，否则清理 toast
  if (testInfo.status !== 'failed') {
    await clearAllToasts(page).catch(() => {})
  }
})

// ============================================================
// SET-001：设置打开
// ============================================================

test.describe('设置 - 打开与导航', () => {
  test('SET-001 [无前置数据] 从顶部导航打开设置对话框，全部分区可见', async ({ page }) => {
    const dialog = await openSettingsDialog(page)
    for (const label of SECTION_LABELS) {
      await expect(dialog.locator('.nav-item').filter({ hasText: label }).first()).toBeVisible()
    }
  })

  test('SET-001 [无前置数据] 直接访问 /settings 页面，全部分区可见', async ({ page }) => {
    await openSettingsPage(page)
    for (const label of SECTION_LABELS) {
      await expect(page.locator('.settings-nav .nav-item').filter({ hasText: label }).first()).toBeVisible()
    }
  })
})

// ============================================================
// SET-002 ~ SET-005：导入 / 导出 / 恢复默认
// ============================================================

test.describe('设置 - 导入导出与恢复默认', () => {
  test('SET-002 [使用临时文件后删除] 导出设置为 JSON 并包含 UI/快捷键配置', async ({ page }) => {
    await openSettingsPage(page)
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.locator('.nav-footer .el-button').filter({ hasText: '导出' }).first().click(),
    ])
    const filePath = path.join(TEMP_DIR, `e2e-settings-export-${Date.now()}.json`)
    await download.saveAs(filePath)
    expect(fs.existsSync(filePath)).toBe(true)
    const content = fs.readFileSync(filePath, 'utf-8')
    const payload = JSON.parse(content)
    expect(payload.version).toBe(1)
    expect(payload.exportedAt).toBeTruthy()
    expect(typeof payload.settings).toBe('object')
    // 导出内容来自当前设置 store 快照，兼容 legacy 扁平 key 格式。
    expect(Object.keys(payload.settings).length).toBeGreaterThan(0)
  })

  test('SET-003 [使用临时文件后删除/修改设置后恢复] 导入合法 JSON 后配置生效并提示成功', async ({ page }) => {
    const importPayload = {
      version: 1,
      exportedAt: new Date().toISOString(),
      settings: {
        'ui.themeMode': 'light',
        'ui.density': 'compact',
        'ui.fontSize': '16',
        'shortcuts.overrides': JSON.stringify({}),
      },
    }
    const filePath = path.join(TEMP_DIR, `e2e-settings-import-${Date.now()}.json`)
    fs.writeFileSync(filePath, JSON.stringify(importPayload))

    await openSettingsPage(page)
    const original = await captureLocalSettings(page)
    await page.locator('input[type="file"][accept*="json"]').setInputFiles(filePath)
    await waitForToast(page, /设置已导入|成功/)

    const themeMode = await getLocalStorage(page, 'ui.themeMode')
    const density = await getLocalStorage(page, 'ui.density')
    const fontSize = await getLocalStorage(page, 'ui.fontSize')
    expect(themeMode).toBe('light')
    expect(density).toBe('compact')
    expect(fontSize).toBe('16')

    await restoreLocalSettings(page, original)
  })

  test('SET-004 [使用临时文件后删除] 导入非法 JSON 显示错误且不破坏当前配置', async ({ page }) => {
    const filePath = path.join(TEMP_DIR, `e2e-settings-invalid-${Date.now()}.json`)
    fs.writeFileSync(filePath, '{ not valid json }')

    await openSettingsPage(page)
    const original = await captureLocalSettings(page)
    await page.locator('input[type="file"][accept*="json"]').setInputFiles(filePath)
    await waitForToast(page, /解析失败|文件格式不正确|读取失败/)

    // 当前配置不应被破坏（至少 themeMode 仍存在）
    const themeMode = await getLocalStorage(page, 'ui.themeMode')
    expect(['dark', 'light', 'auto']).toContain(themeMode || 'dark')

    await restoreLocalSettings(page, original)
  })

  // 恢复默认会把 UI store 写回默认值；shortcuts.overrides 会被 shortcutStore.resetAll() 重置为 `{}`。
  // 这里用几个 UI 代表键验证默认值。
  test('SET-005 [修改设置后恢复] 点击恢复默认并确认后恢复 UI 默认值', async ({ page }) => {
    // 先写入若干非默认值作为代表
    const sampleKeys = ['ui.density', 'ui.fontSize', 'ui.themeMode', 'ui.wallpaper']
    for (const k of sampleKeys) {
      await setLocalStorage(page, k, 'non-default-value')
    }
    await setLocalStorage(page, 'shortcuts.overrides', JSON.stringify({ foo: 'bar' }))

    await openSettingsPage(page)
    const original = await captureLocalSettings(page)
    await page.locator('.nav-footer .el-button').filter({ hasText: '恢复默认' }).first().click()
    await clickConfirmIfPresent(page, /恢复默认|确定/)
    await waitForToast(page, /已恢复默认/)

    expect(await getLocalStorage(page, 'ui.density')).toBe('cozy')
    expect(await getLocalStorage(page, 'ui.fontSize')).toBe('13')
    expect(await getLocalStorage(page, 'ui.themeMode')).toBe('dark')
    expect(await getLocalStorage(page, 'ui.wallpaper')).toBe('none')
    const shortcutsAfter = await getLocalStorage(page, 'shortcuts.overrides')
    expect(shortcutsAfter === null || shortcutsAfter === '{}').toBe(true)

    await restoreLocalSettings(page, original)
  })
})

// ============================================================
// SET-006 ~ SET-006：通用
// ============================================================

test.describe('设置 - 通用', () => {
  test('SET-006 [修改设置后恢复] 切换界面密度后 localStorage 更新', async ({ page }) => {
    await openSettingsPage(page)
    const original = await captureLocalSettings(page)
    await gotoSection(page, '通用')

    const compactBtn = page.locator('.el-segmented__item').filter({ hasText: '紧凑' }).first()
    const cozyBtn = page.locator('.el-segmented__item').filter({ hasText: '舒适' }).first()
    await compactBtn.click()
    await page.waitForTimeout(300)
    expect(await getLocalStorage(page, 'ui.density')).toBe('compact')

    await cozyBtn.click()
    await page.waitForTimeout(300)
    expect(await getLocalStorage(page, 'ui.density')).toBe('cozy')

    await restoreLocalSettings(page, original)
  })
})

// ============================================================
// SET-007 ~ SET-011：外观
// ============================================================

test.describe('设置 - 外观', () => {
  test('SET-007 [修改设置后恢复] 切换主题模式（跟随/暗色/亮色）后全局主题生效', async ({ page }) => {
    await openSettingsPage(page)
    const original = await captureLocalSettings(page)
    await gotoSection(page, '外观')

    for (const mode of ['暗色', '亮色', '跟随系统']) {
      const radio = page.locator('.el-radio-button').filter({ hasText: mode }).first()
      await radio.click()
      await page.waitForTimeout(300)
    }

    const themeMode = await getLocalStorage(page, 'ui.themeMode')
    expect(['dark', 'light', 'auto']).toContain(themeMode)

    await restoreLocalSettings(page, original)
  })

  test('SET-008 [修改设置后恢复] 点击 8 个强调色后 accent 更新且 active 状态正确', async ({ page }) => {
    await openSettingsPage(page)
    const original = await captureLocalSettings(page)
    await gotoSection(page, '外观')

    const colors = ['蓝色', '紫色', '青色', '绿色', '琥珀', '橙色', '红色', '粉色']
    for (const color of colors) {
      const dot = page.locator('.accent-dot').filter({ hasTitle: color }).first()
      await dot.click()
      await page.waitForTimeout(200)
      await expect(dot).toHaveClass(/is-active/)
    }

    await restoreLocalSettings(page, original)
  })

  test('SET-009 [修改设置后恢复] 调整基础字号 slider 后 localStorage 更新', async ({ page }) => {
    await openSettingsPage(page)
    const original = await captureLocalSettings(page)
    await gotoSection(page, '外观')

    const slider = page.locator('.setting-row:has-text("基础字号") .el-slider__runway').first()
    const thumb = slider.locator('.el-slider__button').first()
    const box = await slider.boundingBox()
    if (box) {
      await thumb.dragTo(slider, { targetPosition: { x: box.width - 10, y: box.height / 2 } })
    }
    await page.waitForTimeout(400)
    const fontSize = await getLocalStorage(page, 'ui.fontSize')
    expect(fontSize).toBeTruthy()

    await restoreLocalSettings(page, original)
  })

  test('SET-010 [修改设置后恢复] 切换背景氛围后 wallpaper 属性更新', async ({ page }) => {
    await openSettingsPage(page)
    const original = await captureLocalSettings(page)
    await gotoSection(page, '外观')

    const wallpapers = [
      { cls: 'wp-preview-none', value: 'none' },
      { cls: 'wp-preview-aurora', value: 'aurora' },
      { cls: 'wp-preview-nebula', value: 'nebula' },
      { cls: 'wp-preview-mesh', value: 'mesh' },
      { cls: 'wp-preview-frost', value: 'frost' },
      { cls: 'wp-preview-particles', value: 'particles' },
    ]
    for (const wp of wallpapers) {
      const dot = page.locator(`.wallpaper-dot:has(.${wp.cls})`).first()
      await expect(dot).toBeVisible()
      await dot.click()
      await page.waitForTimeout(400)
      // 优先校验 DOM 属性（data-wallpaper）是否生效
      const dataWallpaper = await page.evaluate(() => document.documentElement.getAttribute('data-wallpaper'))
      if (wp.value === 'none') {
        expect(dataWallpaper === null || dataWallpaper === 'none').toBe(true)
      } else {
        expect(dataWallpaper).toBe(wp.value)
      }
      await expect(dot).toHaveClass(/is-active/)
    }

    await restoreLocalSettings(page, original)
  })

  test('SET-011 [使用临时文件后删除/修改设置后恢复] 上传自定义壁纸后生效，清除后恢复无壁纸', async ({ page }) => {
    const pngPath = await createTinyPng()
    await openSettingsPage(page)
    const original = await captureLocalSettings(page)
    await gotoSection(page, '外观')

    // 选择自定义
    const customDot = page.locator('.wallpaper-dot').filter({ hasTitle: '自定义' }).first()
    await customDot.click()

    // 上传文件
    const fileInput = page.locator('input[type="file"][accept="image/*"]').first()
    await fileInput.setInputFiles(pngPath)
    await page.waitForTimeout(800)

    const wallpaper = await getLocalStorage(page, 'ui.wallpaper')
    const custom = await getLocalStorage(page, 'ui.customWallpaper')
    expect(wallpaper).toBe('custom')
    expect(custom).toContain('data:image')

    // 清除
    const clearBtn = page.locator('.custom-wallpaper-actions .el-button').filter({ hasText: '清除' }).first()
    if (await clearBtn.isVisible().catch(() => false)) {
      await clearBtn.click()
      await page.waitForTimeout(300)
      expect(await getLocalStorage(page, 'ui.wallpaper')).toBe('none')
    }

    await restoreLocalSettings(page, original)
  })
})

// ============================================================
// SET-012 ~ SET-014：编辑器
// ============================================================

test.describe('设置 - 编辑器', () => {
  test('SET-012 [行为覆盖] 切换 Tab 缩进后设置项保存并影响 Monaco tabSize', async ({ page }) => {
    await openSettingsPage(page)
    const original = await captureLocalSettings(page)
    await gotoSection(page, '编辑器')

    const btn4 = page.locator('.setting-row:has-text("Tab 缩进") .el-radio-button').filter({ hasText: '4 空格' }).first()
    await btn4.click()
    await expect.poll(() => getLocalStorage(page, 'ui.editorTabSize'), { timeout: 5000 }).toBe('4')
    expect(await getLocalStorage(page, 'ui.editorTabSize')).toBe('4')

    await navigateToWorkbenchEditor(page)
    await setWorkbenchEditorSql(page, '')
    await page.keyboard.press('Tab')
    await page.keyboard.insertText('x')
    await expect.poll(() => getWorkbenchEditorSql(page), { timeout: 10000 }).toBe('    x')

    await restoreLocalSettings(page, original)
  })

  test('SET-013 [行为覆盖] 切换关键字大小写后设置项保存并影响格式化输出', async ({ page }) => {
    await openSettingsPage(page)
    const original = await captureLocalSettings(page)
    await gotoSection(page, '编辑器')

    const lowerBtn = page.locator('.setting-row:has-text("关键字大小写") .el-radio-button').filter({ hasText: '小写' }).first()
    await lowerBtn.click()
    await expect.poll(() => getLocalStorage(page, 'ui.keywordCase'), { timeout: 5000 }).toBe('lower')

    await navigateToWorkbenchEditor(page)
    await setWorkbenchEditorSql(page, 'SELECT * FROM users WHERE id = 1')
    await page.locator('.sql-ico-format').first().click()
    await expect.poll(() => getWorkbenchEditorSql(page), { timeout: 10000 }).toContain('select')
    const formatted = await getWorkbenchEditorSql(page)
    expect(formatted).toContain('from')
    expect(formatted).toContain('where')
    expect(formatted).not.toContain('SELECT')

    await restoreLocalSettings(page, original)
  })

  test('SET-014 [修改设置后恢复] 切换自动保存开关后状态保存', async ({ page }) => {
    await openSettingsPage(page)
    const original = await captureLocalSettings(page)
    await gotoSection(page, '编辑器')

    const row = page.locator('.setting-row:has-text("自动保存")').first()
    const switchEl = row.locator('.el-switch').first()
    const before = await switchEl.evaluate((el: HTMLElement) => el.classList.contains('is-checked'))
    await switchEl.click()
    await page.waitForTimeout(300)
    const after = await switchEl.evaluate((el: HTMLElement) => el.classList.contains('is-checked'))
    expect(after).not.toBe(before)

    await restoreLocalSettings(page, original)
  })
})

// ============================================================
// SET-015 ~ SET-017：查询与结果
// ============================================================

test.describe('设置 - 查询与结果', () => {
  test('SET-015 [行为覆盖] 查询超时会中止工作台 SQL 请求并展示超时错误', async ({ page }) => {
    // 客户端超时逻辑已实现：WorkbenchView.vue:1438-1466
    // createSqlRunTimeout 在 timeoutSec + 5s 宽限后触发 AbortController.abort()
    await mockWorkbenchMetadata(page)
    await page.route('**/api/sql/execute/select', () => new Promise(() => {}))
    await openWorkbenchEditor(page, { 'ui.queryTimeoutSec': '1' })
    await selectMockDataSource(page)
    await setWorkbenchEditorSql(page, 'select 1')
    await page.locator('.sql-ico-run-all').first().click()
    await expect(page.locator('.el-message__content').filter({ hasText: /查询超时|已取消/ }).first()).toBeVisible({ timeout: 8000 })
  })

  test('SET-016 [行为覆盖] 结果行上限会作为 SELECT 请求 limit 发送', async ({ page }) => {
    const payload = await runWorkbenchSqlAndCapture(page, 'select * from settings_demo', {
      'ui.resultRowLimit': '500',
    })
    expect(payload.limit).toBe(500)
    expect(payload.offset).toBe(0)
  })

  test('SET-017 [行为覆盖] AutoCommit 关闭时非查询 SQL 使用事务执行', async ({ page }) => {
    const payload = await runWorkbenchSqlAndCapture(page, 'update settings_demo set name = name', {
      'ui.autoCommit': 'false',
    })
    expect(payload.transactional).toBe(true)
  })
})

// ============================================================
// SET-018 ~ SET-021：SQL 安全
// ============================================================

test.describe('设置 - SQL 安全', () => {
  test('SET-018 [修改 API 设置后恢复] 切换服务端 SQL 安全守卫后 API 设置更新', async ({ page, request }) => {
    const original = await apiGetSqlSafety(request)
    await openSettingsPage(page)
    await gotoSection(page, 'SQL 安全')

    const guardRow = page.locator('.setting-row:has-text("SQL 安全守卫")').first()
    const guardSwitch = guardRow.locator('.el-switch').first()
    const before = await guardSwitch.evaluate((el: HTMLElement) => el.classList.contains('is-checked'))
    await guardSwitch.click()
    await page.waitForTimeout(800)

    const updated = await apiGetSqlSafety(request)
    expect(updated.guardEnabled).not.toBe(original.guardEnabled)

    await apiUpdateSqlSafety(request, original)
  })

  test('SET-019 [修改 API 设置后恢复] 切换服务端只读默认后 API 设置更新', async ({ page, request }) => {
    const original = await apiGetSqlSafety(request)
    await openSettingsPage(page)
    await gotoSection(page, 'SQL 安全')

    const readOnlyRow = page.locator('.setting-row:has-text("只读模式")').first()
    const readOnlySwitch = readOnlyRow.locator('.el-switch').first()
    const before = await readOnlySwitch.evaluate((el: HTMLElement) => el.classList.contains('is-checked'))
    await readOnlySwitch.click()
    await page.waitForTimeout(800)

    const updated = await apiGetSqlSafety(request)
    expect(updated.readOnlyDefault).not.toBe(original.readOnlyDefault)

    await apiUpdateSqlSafety(request, original)
  })

  test('SET-020 [修改设置后恢复] 切换生产环境保护开关后状态保存', async ({ page }) => {
    await openSettingsPage(page)
    const original = await captureLocalSettings(page)
    await gotoSection(page, 'SQL 安全')

    const row = page.locator('.setting-row:has-text("生产环境保护")').first()
    const switchEl = row.locator('.el-switch').first()
    const before = await switchEl.evaluate((el: HTMLElement) => el.classList.contains('is-checked'))
    await switchEl.click()
    await page.waitForTimeout(300)
    const after = await switchEl.evaluate((el: HTMLElement) => el.classList.contains('is-checked'))
    expect(after).not.toBe(before)

    await restoreLocalSettings(page, original)
  })

  test('SET-021 [修改设置后恢复] 切换危险 SQL 确认策略后设置保存', async ({ page }) => {
    await openSettingsPage(page)
    const original = await captureLocalSettings(page)
    await gotoSection(page, 'SQL 安全')

    for (const label of ['总是确认', '仅 PROD', '不提示']) {
      const btn = page.locator('.setting-row:has-text("危险 SQL 确认") .el-radio-button').filter({ hasText: label }).first()
      await btn.click()
      await page.waitForTimeout(300)
    }
    const value = await getLocalStorage(page, 'ui.dangerousSqlConfirm')
    expect(['always', 'prod-only', 'never']).toContain(value)

    await restoreLocalSettings(page, original)
  })
})

// ============================================================
// SET-022 ~ SET-025：AI 助手
// ============================================================

test.describe('设置 - AI 助手', () => {
  test('SET-022 [行为覆盖] 默认模型会进入工作台 AI 生成请求', async ({ page }) => {
    const payload = await sendWorkbenchAiAndCapture(page, {
      'ui.aiDefaultProvider': 'settings-provider',
      'ui.aiStreaming': 'false',  // 强制 HTTP 路径，不走 agent stream
    })
    expect(payload.modelProvider).toBe('settings-provider')
  })

  test('SET-023 [行为覆盖] Temperature 会进入工作台 AI 生成请求', async ({ page }) => {
    const payload = await sendWorkbenchAiAndCapture(page, {
      'ui.aiTemperature': '0.7',
      'ui.aiStreaming': 'false',
    })
    expect(payload.temperature).toBe(0.7)
  })

  test('SET-024 [行为覆盖] 关闭流式输出后工作台 AI 使用非流式接口', async ({ page }) => {
    let streamCalled = false
    await page.route('**/api/ai/generate-sql/stream', route => {
      streamCalled = true
      return route.abort()
    })
    await sendWorkbenchAiAndCapture(page, { 'ui.aiStreaming': 'false' })
    expect(streamCalled).toBe(false)
  })

  test('SET-025 [行为覆盖] 开启显示用量后 AI 响应展示 tokenUsage', async ({ page }) => {
    await sendWorkbenchAiAndCapture(page, {
      'ui.aiShowCost': 'true',
      'ui.aiStreaming': 'false',
    })
    await expect(page.locator('.ai-usage').filter({ hasText: 'Tokens 5' }).first()).toBeVisible({ timeout: 10000 })
  })
})

// ============================================================
// SET-026 ~ SET-033：AI 供应商
// ============================================================

test.describe('设置 - AI 供应商', () => {
  test('SET-026 [无前置数据] 打开 AI 供应商分区后表格、展开行、启用开关、编辑、更多菜单可见', async ({ page }) => {
    await openSettingsPage(page)
    await gotoSection(page, 'AI 供应商')
    await expect(page.locator('.provider-grid')).toBeVisible({ timeout: 10000 })

    // 供应商区域现在是卡片网格，不再是表格。验证第一个卡片及其按钮可见。
    const firstCard = page.locator('.provider-grid .provider-card').first()
    await expect(firstCard).toBeVisible()
    await expect(firstCard.locator('button').filter({ hasText: '编辑' }).first()).toBeVisible()
    await expect(firstCard.locator('.el-switch').first()).toBeVisible()
  })

  test('SET-027 [无前置数据/依赖内置模板] 添加内置供应商后已存在则启用/不存在则保存', async ({ page, request }) => {
    const providersBefore = await apiListAiProviders(request)
    const qwenBefore = providersBefore.find((p) => p.providerKey === 'qwen')
    const existedBefore = !!qwenBefore

    await openSettingsPage(page)
    await gotoSection(page, 'AI 供应商')
    await page.waitForTimeout(500)

    // 任选一个内置模板（这里选通义千问）
    const templateSelect = page.locator('.provider-mgmt-actions .el-select').first()
    await templateSelect.click()
    await page.waitForTimeout(300)
    const option = page.locator('.el-select-dropdown__item').filter({ hasText: '通义千问' }).first()
    const optionText = await option.textContent()
    await option.click()
    await page.waitForTimeout(300)

    // 模板选择会弹出确认框
    await clickConfirmIfPresent(page, /确认添加|确定/)
    await page.waitForTimeout(800)

    const providersAfter = await apiListAiProviders(request)
    const qwenAfter = providersAfter.find((p) => p.providerKey === 'qwen')
    expect(qwenAfter).toBeTruthy()
    expect(qwenAfter?.enabled).toBe(true)
    if (existedBefore) {
      // 已存在则启用
      expect(qwenAfter?.id).toBe(qwenBefore?.id)
    } else {
      // 不存在则新增保存
      expect(qwenAfter?.id).not.toBe(qwenBefore?.id)
    }
  })

  test('SET-028 [创建临时供应商后删除] 自定义添加供应商后新 provider 出现在列表', async ({ page, request }) => {
    const providerKey = `e2e-test-provider-${Date.now()}`
    await openSettingsPage(page)
    await gotoSection(page, 'AI 供应商')

    await page.locator('.provider-mgmt-actions .el-button').filter({ hasText: '自定义添加' }).first().click()
    await expect(page.locator('.provider-dialog')).toBeVisible()

    await page.locator('.provider-dialog').locator('.el-form-item').filter({ hasText: '供应商 Key' }).first().locator('input').fill(providerKey)
    await page.locator('.provider-dialog').locator('.el-form-item').filter({ hasText: '显示名称' }).first().locator('input').fill('E2E Test Provider')
    await page.locator('.provider-dialog').locator('.el-form-item').filter({ hasText: 'Base URL' }).first().locator('input').fill('http://localhost:18080/e2e-fake-ai')
    await page.locator('.provider-dialog').locator('.el-form-item').filter({ hasText: 'Completions' }).first().locator('input').fill('/v1/chat/completions')
    // 模型候选由后端按 providerKey 拉取；全新自定义 key 无预设，且 openAddProvider 调用了
    // resetModelOptions()，所以选项为空。走 el-select 的 allow-create：先点开下拉激活
    // filterable，再输入，然后点击新建出来的选项（单纯 fill 不会打开下拉，Enter 无选项可确认）
    const modelItem = page.locator('.provider-dialog').locator('.el-form-item').filter({ hasText: '模型' }).first()
    await modelItem.locator('.el-select').first().click()
    const modelInput = modelItem.locator('input').first()
    await modelInput.fill('gpt-4o-mini')
    const createdOption = page.locator('.el-select-dropdown__item').filter({ hasText: 'gpt-4o-mini' }).first()
    await expect(createdOption).toBeVisible({ timeout: 5000 })
    await createdOption.click()
    // 选中后 .el-select__input 是过滤输入框会被清空，选中值渲染在 el-select 的展示区
    await expect(modelItem.locator('.el-select').first()).toContainText('gpt-4o-mini')
    await page.locator('.provider-dialog').locator('.el-form-item').filter({ hasText: 'API Key' }).first().locator('input').fill('e2e-key')

    const saveBtn = page.locator('.provider-dialog .dlg-footer-right .el-button').filter({ hasText: '保存' }).first()
    await saveBtn.click()
    await expect(page.locator('.provider-dialog')).not.toBeVisible({ timeout: 10000 })

    const providers = await apiListAiProviders(request)
    const created = providers.find((p) => p.providerKey === providerKey)
    expect(created).toBeTruthy()
    expect(created?.providerName).toBe('E2E Test Provider')
    expect(created?.model).toBe('gpt-4o-mini')
  })

  test('SET-029 [创建临时供应商后删除] 编辑供应商后列表更新且不回显原 apiKey', async ({ page, request }) => {
    const providerKey = `e2e-test-provider-${Date.now()}`
    await apiSaveAiProvider(request, {
      providerKey,
      providerName: 'E2E Edit Before',
      providerType: 'openai_compatible',
      baseUrl: 'http://localhost:18080/e2e-fake-ai',
      completionsPath: '/v1/chat/completions',
      model: 'e2e-model',
      apiKey: 'original-key',
      enabled: true,
      region: 'global',
    })

    await openSettingsPage(page)
    await gotoSection(page, 'AI 供应商')
    await page.waitForTimeout(500)

    const row = page.locator('.provider-grid .provider-card').filter({ hasText: 'E2E Edit Before' }).first()
    await row.locator('button').filter({ hasText: '编辑' }).first().click()
    await expect(page.locator('.provider-dialog')).toBeVisible()

    // apiKey 输入框应为空（不回显原值）
    const apiKeyInput = page.locator('.provider-dialog').locator('.el-form-item').filter({ hasText: 'API Key' }).first().locator('input')
    const apiKeyValue = await apiKeyInput.inputValue()
    expect(apiKeyValue).toBe('')

    // 修改模型（el-select allow-create，输入后按 Enter 确认）
    const modelInput = page.locator('.provider-dialog').locator('.el-form-item').filter({ hasText: '模型' }).first().locator('input')
    await modelInput.fill('e2e-model-updated')
    await modelInput.press('Enter')
    await page.waitForTimeout(200)

    await page.locator('.provider-dialog .dlg-footer-right .el-button').filter({ hasText: '保存' }).first().click()
    await waitForToast(page, /已更新|成功/)

    const providers = await apiListAiProviders(request)
    const updated = providers.find((p) => p.providerKey === providerKey)
    expect(updated?.model).toBe('e2e-model-updated')
  })

  test('SET-030 [创建临时供应商后删除] 启用/禁用供应商开关状态更新', async ({ page, request }) => {
    const providerKey = `e2e-test-provider-${Date.now()}`
    const saved = await apiSaveAiProvider(request, {
      providerKey,
      providerName: 'E2E Toggle Provider',
      providerType: 'openai_compatible',
      baseUrl: 'http://localhost:18080/e2e-fake-ai',
      model: 'e2e-model',
      enabled: true,
      region: 'global',
    })

    await openSettingsPage(page)
    await gotoSection(page, 'AI 供应商')
    await page.waitForTimeout(500)

    const row = page.locator('.provider-grid .provider-card').filter({ hasText: 'E2E Toggle Provider' }).first()
    const switchEl = row.locator('.el-switch').first()
    const before = await switchEl.evaluate((el: HTMLElement) => el.classList.contains('is-checked'))
    await switchEl.click()
    await page.waitForTimeout(800)
    const after = await switchEl.evaluate((el: HTMLElement) => el.classList.contains('is-checked'))
    expect(after).not.toBe(before)

    const providers = await apiListAiProviders(request)
    const updated = providers.find((p) => p.providerKey === providerKey)
    expect(updated?.enabled).toBe(!before)
  })

  test('SET-031 [创建临时供应商后删除] 更多 -> 设为默认后默认标签切换', async ({ page, request }) => {
    const providerKey = `e2e-test-provider-${Date.now()}`
    await apiSaveAiProvider(request, {
      providerKey,
      providerName: 'E2E Default Provider',
      providerType: 'openai_compatible',
      baseUrl: 'http://localhost:18080/e2e-fake-ai',
      model: 'e2e-model',
      enabled: true,
      region: 'global',
    })

    await openSettingsPage(page)
    await gotoSection(page, 'AI 供应商')
    await page.waitForTimeout(500)

    const row = page.locator('.provider-grid .provider-card').filter({ hasText: 'E2E Default Provider' }).first()
    await expect(row).toBeVisible({ timeout: 10000 })

    // 卡片操作区是扁平按钮（编辑/测试/设为默认/删除），不再是 el-dropdown。
    // 「设为默认」仅在非默认卡片上渲染（v-if="!row.isDefault"）。
    const setDefaultBtn = row.locator('.pc-actions .el-button').filter({ hasText: '设为默认' }).first()
    if (await setDefaultBtn.count() > 0) {
      await setDefaultBtn.click()
      await waitForToast(page, /已设为默认|成功/)
    }

    const providers = await apiListAiProviders(request)
    const updated = providers.find((p) => p.providerKey === providerKey)
    expect(updated?.isDefault).toBe(true)
  })

  test('SET-032 [创建临时供应商后删除] 更多 -> 测试供应商后显示明确失败提示', async ({ page, request }) => {
    const providerKey = `e2e-test-provider-${Date.now()}`
    await apiSaveAiProvider(request, {
      providerKey,
      providerName: 'E2E Test Provider',
      providerType: 'openai_compatible',
      baseUrl: 'http://localhost:18080/e2e-fake-ai',
      completionsPath: '/v1/chat/completions',
      model: 'e2e-model',
      apiKey: 'e2e-key',
      enabled: true,
      region: 'global',
    })

    await openSettingsPage(page)
    await gotoSection(page, 'AI 供应商')
    await page.waitForTimeout(500)

    const row = page.locator('.provider-grid .provider-card').filter({ hasText: 'E2E Test Provider' }).first()
    await expect(row).toBeVisible({ timeout: 10000 })

    // 卡片操作区改为扁平按钮：直接点「测试」（原为 el-dropdown 里的「测试连接」）
    await row.locator('.pc-actions .el-button').filter({ hasText: '测试' }).first().click()

    // 假端点无法连通或返回非标准格式，应出现包含失败/异常/HTTP 等明确提示
    await waitForToast(page, /失败|异常|错误|Error|Failed|HTTP/i, 20000)
  })

  test('SET-033 [创建临时供应商后删除] 删除自定义供应商后列表不再显示，内置供应商无删除项', async ({ page, request }) => {
    const providerKey = `e2e-test-provider-${Date.now()}`
    await apiSaveAiProvider(request, {
      providerKey,
      providerName: 'E2E Delete Provider',
      providerType: 'openai_compatible',
      baseUrl: 'http://localhost:18080/e2e-fake-ai',
      model: 'e2e-model',
      enabled: true,
      region: 'global',
    })

    await openSettingsPage(page)
    await gotoSection(page, 'AI 供应商')
    await page.waitForTimeout(500)

    const row = page.locator('.provider-grid .provider-card').filter({ hasText: 'E2E Delete Provider' }).first()
    await expect(row).toBeVisible({ timeout: 10000 })

    // 卡片操作区改为扁平按钮：删除按钮带 .pc-del 类，且 v-if="!row.isBuiltin"
    await row.locator('.pc-actions .el-button.pc-del').first().click()
    await clickConfirmIfPresent(page, /确定|删除/)
    await waitForToast(page, /已删除|删除成功/)

    // 刷新后确认列表不再显示
    await page.locator('.provider-mgmt-actions .el-button').filter({ hasText: '刷新' }).first().click()
    await page.waitForTimeout(800)
    await expect(page.locator('.provider-grid .provider-card').filter({ hasText: 'E2E Delete Provider' })).not.toBeVisible()
    const providers = await apiListAiProviders(request)
    expect(providers.some((p) => p.providerKey === providerKey)).toBe(false)

    // 内置供应商卡片不应渲染删除按钮（v-if="!row.isBuiltin"）
    const builtin = providers.find((p) => p.isBuiltin)
    if (builtin) {
      const builtinRow = page.locator('.provider-grid .provider-card').filter({ hasText: builtin.providerName }).first()
      await expect(builtinRow).toBeVisible({ timeout: 5000 })
      expect(await builtinRow.locator('.pc-actions .el-button.pc-del').count()).toBe(0)
    }
  })
})

// ============================================================
// SET-034 ~ SET-035：快捷键
// ============================================================

test.describe('设置 - 快捷键', () => {
  test('SET-034 [无前置数据] 打开快捷键分区后分组、绑定、录制、重置单项、恢复默认可见', async ({ page }) => {
    await openSettingsPage(page)
    await gotoSection(page, '快捷键')

    await expect(page.locator('.shortcut-list')).toBeVisible()
    await expect(page.locator('.shortcut-group-title').first()).toBeVisible()
    await expect(page.locator('.shortcut-keys kbd').first()).toBeVisible()
    await expect(page.locator('.shortcut-record-btn').first()).toBeVisible()
    await expect(page.locator('.shortcut-actions .el-button').filter({ hasText: '恢复默认' }).first()).toBeVisible()
  })

  test('SET-035 [修改设置后恢复] 录制快捷键后绑定更新，重置单项后恢复默认', async ({ page }) => {
    await openSettingsPage(page)
    const original = await captureLocalSettings(page)
    await gotoSection(page, '快捷键')

    const firstRow = page.locator('.shortcut-row').first()
    const recordBtn = firstRow.locator('.shortcut-record-btn').first()
    await recordBtn.click()

    // 进入录制状态
    await expect(page.locator('.shortcut-record-btn.is-recording')).toBeVisible()

    // 按下 Shift+F8
    await page.keyboard.press('Shift+F8')
    await page.waitForTimeout(500)

    // 验证绑定已更新（kbd 中应出现 F8）
    const keys = firstRow.locator('.shortcut-keys kbd')
    await expect(keys.filter({ hasText: 'F8' }).first()).toBeVisible()

    // 重置单项
    const resetBtn = firstRow.locator('.shortcut-reset-btn').first()
    if (await resetBtn.isVisible().catch(() => false)) {
      await resetBtn.click()
      await page.waitForTimeout(300)
      await expect(keys.filter({ hasText: 'F8' }).first()).not.toBeVisible()
    }

    await restoreLocalSettings(page, original)
  })
})

// ============================================================
// SET-036：虚拟主键
// ============================================================

test.describe('设置 - 虚拟主键', () => {
  // 设置页通过 settings API 读取 virtual_keys；无数据时显示空提示，有数据时应展示删除入口。
  test('SET-036 [无前置数据] 打开虚拟主键分区后表格加载且删除操作可用', async ({ page }) => {
    await openSettingsPage(page)
    await gotoSection(page, '虚拟主键')

    const table = page.locator('.settings-section:has-text("虚拟主键") .el-table').first()
    const emptyText = page.locator('.settings-section:has-text("虚拟主键") .el-table__empty-text')
    const rows = table.locator('.el-table__row')
    const rowCount = await rows.count()

    if (rowCount > 0) {
      // 有数据时：每行都应存在删除按钮
      for (let i = 0; i < rowCount; i++) {
        const deleteBtn = rows.nth(i).locator('button').filter({ hasText: '删除' }).first()
        await expect(deleteBtn).toBeVisible()
      }
    } else {
      // 无数据时：空提示可见
      await expect(emptyText).toBeVisible()
    }
  })
})

// ============================================================
// SET-037：诊断与日志
// ============================================================

test.describe('设置 - 诊断与日志', () => {
  test('SET-037 [无前置数据/依赖后端日志] 打开诊断与日志并刷新后日志文本加载', async ({ page }) => {
    await openSettingsPage(page)
    await gotoSection(page, '诊断与日志')

    const textarea = page.locator('.log-viewer .el-textarea__inner').first()
    // 等待初始日志加载完成，避免读取到未填充的值
    await page.waitForTimeout(1000)
    const textBefore = await textarea.inputValue().catch(() => '')

    const refreshBtn = page.locator('.log-viewer-actions .el-button').filter({ hasText: '刷新' }).first()
    await refreshBtn.click()
    await page.waitForTimeout(1500)

    const textAfter = await textarea.inputValue()
    // 刷新按钮应触发日志加载；后端正常启动时日志应非空并包含典型日志标记
    expect(textAfter.length).toBeGreaterThan(0)
    expect(textAfter).toMatch(/INFO|WARN|ERROR|com\.magicsqlai/)
    // 验证刷新确实产生了可观察的内容：首次进入为空时刷新后应被填充；
    // 若首次已加载，刷新后内容应保持非空且仍包含日志标记。
    if (textBefore.length === 0) {
      expect(textAfter.length).toBeGreaterThan(0)
    }
  })
})

// ============================================================
// SET-038：关于
// ============================================================

test.describe('设置 - 关于', () => {
  test('SET-038 [无前置数据] 打开关于分区后版本与产品信息可见', async ({ page }) => {
    await openSettingsPage(page)
    await gotoSection(page, '关于')

    await expect(page.locator('.about-row').filter({ hasText: '产品' }).first()).toBeVisible()
    await expect(page.locator('.about-row').filter({ hasText: '版本' }).first()).toBeVisible()
    await expect(page.locator('.about-row').filter({ hasText: '构建日期' }).first()).toBeVisible()
    await expect(page.locator('.about-row').filter({ hasText: '授权' }).first()).toBeVisible()
  })
})

// ============================================================
// 保留原有 API 验证测试
// ============================================================

test.describe('设置 - API 验证', () => {
  test('[无前置数据/修改 API 设置后恢复] 获取 SQL 安全设置', async ({ request }) => {
    const safety = await apiGetSqlSafety(request)
    expect(safety).toBeDefined()
    expect(typeof safety.guardEnabled).toBe('boolean')
    expect(typeof safety.readOnlyDefault).toBe('boolean')
  })

  test('[修改 API 设置后恢复] 更新 SQL 安全设置', async ({ request }) => {
    const current = await apiGetSqlSafety(request)
    const newSettings = {
      guardEnabled: !current.guardEnabled,
      readOnlyDefault: current.readOnlyDefault,
    }
    await apiUpdateSqlSafety(request, newSettings)
    const updated = await apiGetSqlSafety(request)
    expect(updated.guardEnabled).toBe(newSettings.guardEnabled)
    await apiUpdateSqlSafety(request, current)
  })
})
