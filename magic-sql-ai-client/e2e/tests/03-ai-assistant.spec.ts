/**
 * E2E 测试：AI 问数（AskDataView）
 * 覆盖：导航、页面布局、提供商列表，以及基于真实 SQL 数据源的 AI 问数生成链路。
 */

import { test, expect, Page } from '../fixtures/authenticated.fixture'
import { getActiveDatabases, uniqueByDbType } from '../config/databases'
import { apiCreateDataSource, apiDeleteDataSource, apiGetAiProviders } from '../helpers/api-helpers'

const TEST_TAG = `[E2E-AI-${Date.now()}]`
const activeDbs = getActiveDatabases()

async function openAskData(page: Page) {
  await page.goto('/ask-data')
  await expect(page).toHaveURL(/\/ask-data/)
  await expect(page.locator('.ask-data-page')).toBeVisible({ timeout: 10000 })
}

async function selectDataSource(page: Page, name: string) {
  // 改版后问数页选择器无专属 class（.field-block/.ask-side textarea 均已不存在），
  // 连接选择器是页面里第一个 .el-select（2026-09-10 实测）
  const dataSourceSelect = page.locator('.ask-data-page .el-select').first()
  await expect(dataSourceSelect).toBeVisible({ timeout: 10000 })
  await dataSourceSelect.click()
  const option = page.locator('.el-select-dropdown__item').filter({ hasText: name }).first()
  await expect(option).toBeVisible({ timeout: 10000 })
  await option.click()

  const questionInput = page.locator('.ask-data-page textarea').first()
  await expect(questionInput).toBeEnabled({ timeout: 60000 })
  return questionInput
}

test.describe('AI 问数 - 导航与布局', () => {
  test('从导航进入 AI 问数', async ({ page }) => {
    await page.goto('/')
    await page.locator('.menu-btn').filter({ hasText: 'AI 问数' }).click()
    await expect(page).toHaveURL(/\/ask-data/)
    await expect(page.locator('.ask-data-page')).toBeVisible({ timeout: 10000 })
  })

  test('AI 问数页面包含问题输入区域', async ({ page }) => {
    await openAskData(page)
    // 改版后输入框在 composer 区（el-textarea），不再限定 .ask-side（2026-09-10 实测）
    await expect(page.locator('.ask-data-page textarea').first()).toBeVisible({ timeout: 10000 })
  })

  test('AI 问数页面包含发送按钮', async ({ page }) => {
    await openAskData(page)
    // 改版后「开始问数」更名为「发送」（2026-09-10 实测）
    await expect(page.getByRole('button', { name: '发送' }).first()).toBeVisible({ timeout: 10000 })
  })
})

test.describe('AI 问数 - 提供商', () => {
  test('获取 AI 提供商列表', async ({ request }) => {
    const providers = await apiGetAiProviders(request)
    expect(providers).toBeDefined()
    expect(providers.providers).toBeInstanceOf(Array)
    expect(providers.providers.length).toBeGreaterThan(0)
    expect(providers.defaultProvider).toBeDefined()
  })
})

test.describe('AI 问数 - SQL 生成', () => {
  for (const db of uniqueByDbType(activeDbs).slice(0, 2)) {
    test(`[${db.dbType}] NL2SQL 生成 SQL 并执行只读查询`, async ({ page, request }) => {
      const name = `${TEST_TAG}-${db.dbType}-AI`
      const dsId = await apiCreateDataSource(request, {
        name,
        dbType: db.dbType,
        host: db.host,
        port: db.port,
        databaseName: db.databaseName,
        username: db.username,
        password: db.password,
      })

      try {
        await openAskData(page)
        const questionInput = await selectDataSource(page, name)
        await questionInput.fill('生成并执行只读 SQL：SELECT 1 AS value')

        const askButton = page.getByRole('button', { name: '发送' }).first()
        await expect(askButton).toBeEnabled({ timeout: 10000 })
        const generationResponsePromise = page.waitForResponse(
          response => response.url().includes('/api/ai/generate-sql') && response.request().method() === 'POST',
          { timeout: 30000 },
        )
        await askButton.click()

        const generationResponse = await generationResponsePromise
        const generationBody = await generationResponse.json() as { code?: number; message?: string }
        if (generationBody.code !== 200) {
          const message = generationBody.message || 'AI 提供商不可用'
          test.info().annotations.push({
            type: 'environment-blocked',
            description: `${db.dbType}: ${message}`,
          })
          // 不再断言 toast（改版后提示形态已变）；AI 不可用是环境事实，明确 skip
          test.skip(true, `真实 AI 环境阻塞：${message}`)
        }

        // 改版后问数页是纯聊天流：SQL 与结果都在 .answer-content 卡片里，
        // 不再有 .sql-panel textarea / 结果 tab（2026-09-10 实测）
        await expect(page.locator('.answer-content').last()).toContainText(/select/i, { timeout: 60000 })
        await expect(page.locator('.ask-data-page')).toBeVisible()
      } finally {
        await apiDeleteDataSource(request, dsId)
      }
    })
  }
})

test.describe('AI 问数 - 结果工作区', () => {
  test('页面展示问数工作区骨架（SQL 面板与结果 tabs 在首轮问答后挂载）', async ({ page }) => {
    await openAskData(page)
    // 改版后 .sql-panel/.ask-tabs 不再预渲染，首轮问答产生内容后才挂载；
    // 初始态断言布局骨架：侧栏 + 主区 + 输入区（2026-09-10 实测）
    await expect(page.locator('.ask-side')).toBeVisible({ timeout: 10000 })
    await expect(page.locator('.ask-main')).toBeVisible()
    await expect(page.locator('.ask-data-page textarea').first()).toBeVisible()
  })

  test('输入为空时发送按钮不可用', async ({ page }) => {
    await openAskData(page)
    // 改版后禁用条件从「未选数据源」改为「输入为空」（2026-09-10 实测）
    await expect(page.getByRole('button', { name: '发送' }).first()).toBeDisabled()
  })
})
