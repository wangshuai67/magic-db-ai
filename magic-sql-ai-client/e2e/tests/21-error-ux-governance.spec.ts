/**
 * E2E 测试：错误提示治理 P0-06 集成回归
 *
 * 验证 docs/全平台错误提示与通知体验治理实施文档 的 P0 验收场景，走真实前端 +
 * 真实 request.ts 拦截器 + 真实 WorkbenchView 逻辑。
 *
 * 设计原则（避免"沉默即通过"的假绿）：
 * - 用真实 SQLite 数据源 + 真实错误 SQL，让真实后端返回真实的 `no such table` 错误，
 *   从而真实触发 WorkbenchView 的自动 AI 修复链路（triggerAiAutoFix）。
 * - 只对 /api/ai/fix-sql 打桩为失败，模拟"未配置 AI Key"，验证 P0-02 的静默降级。
 * - 每个场景都断言"触发条件确实发生了"（fixSqlCalled / execute 命中），
 *   而不是仅断言"没有坏通知"——否则条件没触发时会假绿。
 *
 * 只有经 axios（src/utils/request.ts）发出的请求才会触发 ElNotification。
 * 拦截器细节、去重、silent 透传已由单测
 * requestError.test.ts / pollingSilent.test.ts / aiFixSilent.test.ts 覆盖，
 * 此处聚焦"真实运行时组合行为"。
 */

import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import {
  test,
  expect,
  type APIResponse,
  type ErrorAllowRule,
  type Page,
  type Route,
} from '../fixtures/authenticated.fixture'
import { getDatabaseByType } from '../config/databases'
import { apiCreateDataSource, apiDeleteDataSource } from '../helpers/api-helpers'
import { createRunId, RealDbTestContext } from '../helpers/real-db-context'

const TRACE = '801980ce0a2c4687a1458664611688c9'
const FIX_SQL_URL = /^https?:\/\/[^/]+\/api\/ai\/fix-sql(?:\?.*)?$/
const FIX_SQL_ERROR_ALLOWLIST: ErrorAllowRule[] = [
  { kind: 'http', url: FIX_SQL_URL, status: 500 },
  {
    kind: 'console.error',
    url: FIX_SQL_URL,
    text: /Failed to load resource:.*(?:status of 500|500 \(Internal Server Error\))/i,
  },
  {
    kind: 'console.error',
    text: /^\[API\] <<< POST \/ai\/fix-sql \| error=500 \| traceId=801980ce0a2c4687a1458664611688c9 \| msg=未配置 AI 提供商 API Key: qwen$/,
  },
]

type FixSqlRequestPayload = {
  sql?: string
  errorMessage?: string
  dbType?: string
  schemaContext?: string
}

type SqlExecuteRequestPayload = {
  dataSourceId?: number
  sql?: string
  offset?: number
  limit?: number
}

type SqlExecuteEnvelope = {
  code?: number
  message?: string
  success?: boolean
  data?: {
    success?: boolean
    message?: string
  }
}

async function notificationTexts(page: Page): Promise<string> {
  const nodes = await page.locator('.el-notification').allInnerTexts()
  return nodes.join('\n')
}

/** 把 /api/ai/fix-sql 打桩为"未配置 Key"失败，并保留真实请求负载供断言。 */
async function stubFixSqlFailure(page: Page): Promise<{ count: () => number; calls: () => FixSqlRequestPayload[] }> {
  const calls: FixSqlRequestPayload[] = []
  await page.route('**/api/ai/fix-sql**', async (route: Route) => {
    calls.push(route.request().postDataJSON() as FixSqlRequestPayload)
    await route.fulfill({
      status: 500,
      contentType: 'application/json',
      body: JSON.stringify({
        code: 500,
        message: '未配置 AI 提供商 API Key: qwen',
        traceId: TRACE,
        timestamp: Date.now(),
      }),
    })
  })
  return {
    count: () => calls.length,
    calls: () => [...calls],
  }
}

function isFixtureExecuteResponse(response: APIResponse, dataSourceId: number, sql: string): boolean {
  const url = new URL(response.url())
  if (url.pathname !== '/api/sql/execute/select' || response.request().method() !== 'POST') return false
  try {
    const payload = response.request().postDataJSON() as SqlExecuteRequestPayload
    return payload.dataSourceId === dataSourceId && payload.sql?.trim() === sql.trim()
  } catch {
    return false
  }
}

async function bindUnlockedWorkspace(page: Page, dsId: number) {
  await page.addInitScript(() => {
    sessionStorage.setItem('session.localUnlocked', '1')
    localStorage.setItem('workbench.aiPanelCollapsed', 'true')
  })
  await page.goto('/workspace?connectionId=' + dsId)

  // 乐观解锁标志依赖 getLocalSession() 成功；会话 cookie 失效时会退回登录门。
  // 兜底：若出现密码门，用真实密码解锁（与 global-setup 一致）。
  const pwd = page.locator('input[type="password"]').first()
  if (await pwd.isVisible({ timeout: 3000 }).catch(() => false)) {
    const password = process.env.MAGIC_LOCAL_PASSWORD || ''
    await pwd.fill(password)
    await page.locator('button:has-text("解锁"), button:has-text("进入"), button:has-text("登录")').first().click()
    await pwd.waitFor({ state: 'hidden', timeout: 15000 })
  }

  await expect(page.locator('.workbench-main, .editor').first()).toBeVisible({ timeout: 20000 })
  await page.locator('.sql-monaco-host, .monaco-editor').first().waitFor({ state: 'visible', timeout: 20000 })
  // 等连接绑定（URL 上的 connectionId 触发 createTab + selectedConn）
  await page.waitForTimeout(1500)
}

async function setEditorSql(page: Page, sql: string) {
  // 应用未把 monaco 暴露到 window（import 为模块），直接走键盘输入。
  const host = page.locator('.sql-monaco-host, .monaco-editor').first()
  await host.click()
  await page.keyboard.press('Control+A')
  await page.keyboard.press('Delete')
  await page.keyboard.type(sql)
  // 断言编辑器确实拿到了本次调用的完整 SQL，避免 helper 依赖全局固定表名而假失败。
  await expect(page.locator('.sql-monaco-host .view-lines, .monaco-editor .view-lines').first())
    .toContainText(sql, { timeout: 5000 })
}

/** 点可见的运行按钮，回退到 Ctrl+Enter 快捷键。 */
async function clickRun(page: Page) {
  const runBtn = page.locator('.sql-ico-run:visible, .sql-ico-run-all:visible').first()
  if (await runBtn.count() > 0) {
    await runBtn.click()
  } else {
    await page.locator('.sql-monaco-host, .monaco-editor').first().click()
    await page.keyboard.press('Control+Enter')
  }
}

test.describe('错误提示治理 P0-06 集成回归', () => {
  let dsId = 0
  let dataDir = ''
  let missingTable = ''

  test.beforeAll(async ({ request }) => {
    const db = getDatabaseByType('SQLite')
    if (!db) throw new Error('SQLite 测试配置缺失，无法运行 P0-06 回归')
    const suffix = createRunId().replace(/[^a-zA-Z0-9]/g, '').slice(-9).toLowerCase()
    const anchorTable = `error_anchor_${suffix}`
    missingTable = `error_missing_${suffix}`
    dataDir = path.resolve(process.cwd(), '..', '.data', `error-ux-e2e-${suffix}`)
    const sqliteFile = path.join(dataDir, 'error-ux.db')
    await fs.mkdir(dataDir, { recursive: true })

    try {
      dsId = await apiCreateDataSource(request, {
        name: `[P0-06]-SQLite-${suffix}`,
        dbType: 'SQLite',
        host: '',
        port: 0,
        databaseName: sqliteFile,
        username: '',
        password: '',
        url: `jdbc:sqlite:${sqliteFile.replace(/\\/g, '/')}`,
        driverClass: db.driverClass || 'org.sqlite.JDBC',
      })
      const fixtureDb = new RealDbTestContext(request, {
        dataSourceId: dsId,
        databaseName: 'main',
        dbType: 'SQLite',
      })
      await fixtureDb.execute(`CREATE TABLE "${anchorTable}" (id INTEGER PRIMARY KEY, note TEXT)`)
      await fixtureDb.refreshMetadata()
      expect(await fixtureDb.tables(), 'P0-06 应绑定到本用例独立 SQLite 文件，且缺失表必须真实不存在')
        .toEqual([anchorTable])
    } catch (error) {
      if (dsId) await apiDeleteDataSource(request, dsId).catch(() => undefined)
      await fs.rm(dataDir, { recursive: true, force: true })
      throw error
    }
  })

  test.afterAll(async ({ request }) => {
    const failures: string[] = []
    if (dsId) {
      await apiDeleteDataSource(request, dsId).catch(error => {
        failures.push(`delete datasource: ${error instanceof Error ? error.message : String(error)}`)
      })
    }
    if (dataDir) {
      await fs.rm(dataDir, { recursive: true, force: true }).catch(error => {
        failures.push(`remove fixture dir: ${error instanceof Error ? error.message : String(error)}`)
      })
    }
    expect(failures, `P0-06 夹具清理失败：\n${failures.join('\n')}`).toEqual([])
  })

  // 头条场景：错误 SQL + AI 未配置。单次工作台启动内一并验证 P0-02 的三条断言，
  // 避免二次重启动带来的启动竞态 flaky，同时也更省时。
  test('场景1: 错误 SQL + AI 未配置 —— 自动修复静默降级、不弹抽屉、无全局通知/traceId', async ({ page, errorMonitor }) => {
    test.setTimeout(90_000)
    FIX_SQL_ERROR_ALLOWLIST.forEach(rule => errorMonitor.allow(rule))
    const fixSqlStub = await stubFixSqlFailure(page)
    const sql = `SELECT * FROM "${missingTable}";`

    await bindUnlockedWorkspace(page, dsId)
    await setEditorSql(page, sql)
    const executeResponsePromise = page.waitForResponse(
      response => isFixtureExecuteResponse(response, dsId, sql),
      { timeout: 20_000 },
    )
    await clickRun(page)

    const executeResponse = await executeResponsePromise
    const executeRequest = executeResponse.request().postDataJSON() as SqlExecuteRequestPayload
    expect(new URL(executeResponse.url()).pathname).toBe('/api/sql/execute/select')
    expect(executeRequest, 'SQL execute 请求必须携带本用例数据源和完整错误 SQL').toMatchObject({
      dataSourceId: dsId,
      sql,
    })

    const executeText = await executeResponse.text()
    let executeBody: SqlExecuteEnvelope
    try {
      executeBody = JSON.parse(executeText) as SqlExecuteEnvelope
    } catch {
      throw new Error(`SQL execute 应返回 JSON：HTTP ${executeResponse.status()} body=${executeText.slice(0, 500)}`)
    }
    expect(executeResponse.status(), `SQL execute HTTP 响应异常：${executeText}`).toBe(200)
    expect(executeBody.code, `SQL execute 外层业务码异常：${executeText}`).toBe(200)
    expect(executeBody.data?.success, `SQL execute 应通过 data.success=false 返回 SQL 错误：${executeText}`).toBe(false)
    const executeError = executeBody.data?.message?.trim()
    if (!executeError) throw new Error(`SQL execute 错误体缺少 data.message：${executeText}`)

    // SQL 主错误必须在结果区的真实错误卡片展示，且内容来自本次 execute 响应。
    const errorCard = page.locator('.result-code-card.is-error').last()
    await expect(errorCard.locator('.result-code-title')).toHaveText('执行失败')
    await expect(errorCard.locator('.result-code')).toHaveText(executeError)

    // 自动 AI 修复是 SQL 失败后的副作用；请求必须携带同一 SQL 和同一用户可见错误。
    await expect
      .poll(fixSqlStub.count, { timeout: 20_000, message: '自动 AI 修复链路未触发，触发条件未满足，测试无效' })
      .toBeGreaterThanOrEqual(1)
    const fixCall = fixSqlStub.calls().find(call => call.sql?.trim() === sql.trim())
    expect(fixCall, '自动 AI 修复请求应关联本次错误 SQL').toBeDefined()
    expect(fixCall).toMatchObject({ sql, errorMessage: executeError, dbType: 'SQLite' })
    await expect(errorCard.getByRole('button', { name: 'AI 一键修复' })).toBeVisible({ timeout: 10_000 })

    // P0-02 断言 A：AI 修复失败是 silent，不应弹全局通知含配置错误 / traceId
    const notifText = await notificationTexts(page)
    expect(notifText, 'AI 配置错误不应出现在全局通知').not.toContain('未配置 AI 提供商')
    expect(notifText, 'traceId 不应出现在任何全局通知正文').not.toContain(TRACE)

    // P0-02 断言 B：自动触发（auto:true）不应打开 AI 修复抽屉（drawer），不打断用户
    const drawerVisible = await page
      .locator('.ai-fix-dialog, .el-drawer:has-text("AI SQL 修复")')
      .isVisible()
      .catch(() => false)
    expect(drawerVisible, '自动修复失败不应弹出 AI 修复抽屉').toBe(false)

    // P0-02 断言 C：页面仍可编辑，并保留本次错误 SQL。
    const editor = page.locator('.sql-monaco-host, .monaco-editor').first()
    await expect(editor).toBeVisible()
    await expect(page.locator('.sql-monaco-host .view-lines, .monaco-editor .view-lines').first()).toContainText(sql)
  })
})
