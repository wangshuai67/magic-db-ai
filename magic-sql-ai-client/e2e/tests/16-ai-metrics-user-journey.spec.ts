import { expect, test, type Page, type Route } from '../fixtures/authenticated.fixture'

type MetricsRecord = {
  function: string
  provider: string
  success: boolean
  elapsedMs: number
  startTime: number
}

type MetricsPayload = {
  totalCalls: number
  successCalls: number
  failedCalls: number
  avgLatencyMs: number
  p95LatencyMs: number
  functionDistribution: Record<string, number>
  providerDistribution: Record<string, number>
  recentRecords: MetricsRecord[]
}

function apiResult(data: unknown) {
  return JSON.stringify({ code: 200, message: 'success', data })
}

async function fulfillJson(route: Route, data: unknown) {
  await route.fulfill({ status: 200, contentType: 'application/json', body: apiResult(data) })
}

async function installMetricsRoutes(page: Page) {
  const today = Date.now()
  let loadCount = 0
  let resetCount = 0
  let metrics: MetricsPayload = {
    totalCalls: 12,
    successCalls: 9,
    failedCalls: 3,
    avgLatencyMs: 850,
    p95LatencyMs: 2100,
    functionDistribution: { NL2SQL: 7, inlineCompletion: 3, explainSql: 2 },
    providerDistribution: { openai: 8, deepseek: 4 },
    recentRecords: [
      { function: 'inlineCompletion', provider: 'openai', success: true, elapsedMs: 120, startTime: today },
      { function: 'inlineCompletion', provider: 'openai', success: false, elapsedMs: 180, startTime: today - 1_000 },
      { function: 'NL2SQL', provider: 'deepseek', success: true, elapsedMs: 1300, startTime: today - 2_000 },
    ],
  }

  await page.route('**/api/ai/metrics', async route => {
    if (route.request().method() === 'GET') {
      loadCount += 1
      await fulfillJson(route, metrics)
      return
    }
    await route.fallback()
  })

  await page.route('**/api/ai/metrics/reset', async route => {
    resetCount += 1
    metrics = {
      totalCalls: 0,
      successCalls: 0,
      failedCalls: 0,
      avgLatencyMs: 0,
      p95LatencyMs: 0,
      functionDistribution: {},
      providerDistribution: {},
      recentRecords: [],
    }
    await fulfillJson(route, null)
  })

  return {
    getLoadCount: () => loadCount,
    getResetCount: () => resetCount,
    replaceMetrics(next: MetricsPayload) {
      metrics = next
    },
  }
}

test.describe('AI 使用统计 - 用户完整链路', () => {
  test('加载统计后展示 KPI、分布、内联补全和最近调用终态', async ({ page }) => {
    const routes = await installMetricsRoutes(page)
    await page.goto('/ai-metrics')

    const pageRoot = page.locator('.ai-metrics-page')
    await expect(pageRoot).toBeVisible()
    await expect(pageRoot.locator('.kpi-card').filter({ hasText: '总调用' })).toContainText('12')
    await expect(pageRoot.locator('.kpi-card').filter({ hasText: '成功率' })).toContainText('75%')
    await expect(pageRoot.locator('.kpi-card').filter({ hasText: '平均耗时' })).toContainText('850 ms')
    await expect(pageRoot.locator('.kpi-card').filter({ hasText: '今日调用' })).toContainText('3')
    await expect(pageRoot).toContainText('NL2SQL')
    await expect(pageRoot).toContainText('openai')
    await expect(pageRoot.locator('.inline-stats')).toContainText('2')
    await expect(pageRoot.locator('.inline-stats')).toContainText('50%')
    await expect(pageRoot.locator('.inline-stats')).toContainText('150 ms')

    const recentTable = pageRoot.locator('.records-table')
    await expect(recentTable).toContainText('inlineCompletion')
    await expect(recentTable).toContainText('deepseek')
    await expect(recentTable).toContainText('成功')
    await expect(recentTable).toContainText('失败')
    expect(routes.getLoadCount()).toBe(1)
  })

  test('刷新会读取最新统计，确认重置后清空页面并显示成功反馈', async ({ page }) => {
    const routes = await installMetricsRoutes(page)
    await page.goto('/ai-metrics')
    await expect(page.locator('.kpi-card').filter({ hasText: '总调用' })).toContainText('12')

    routes.replaceMetrics({
      totalCalls: 20,
      successCalls: 20,
      failedCalls: 0,
      avgLatencyMs: 500,
      p95LatencyMs: 900,
      functionDistribution: { NL2SQL: 20 },
      providerDistribution: { openai: 20 },
      recentRecords: [],
    })

    await page.getByRole('button', { name: '刷新' }).click()
    await expect(page.locator('.kpi-card').filter({ hasText: '总调用' })).toContainText('20')
    await expect(page.locator('.kpi-card').filter({ hasText: '成功率' })).toContainText('100%')
    expect(routes.getLoadCount()).toBe(2)

    await page.getByRole('button', { name: '重置' }).click()
    const confirm = page.locator('.el-message-box').filter({ hasText: '确认清空当前 AI 使用统计？' })
    await expect(confirm).toBeVisible()
    await Promise.all([
      page.waitForResponse(response => response.url().endsWith('/api/ai/metrics/reset') && response.request().method() === 'POST'),
      confirm.getByRole('button', { name: '重置' }).click(),
    ])

    await expect(page.locator('.el-message')).toContainText('AI 使用统计已重置')
    await expect(page.locator('.kpi-card').filter({ hasText: '总调用' })).toContainText('0')
    await expect(page.locator('.records-table')).toContainText('暂无 AI 调用记录')
    expect(routes.getResetCount()).toBe(1)
    expect(routes.getLoadCount()).toBe(3)
  })
})
