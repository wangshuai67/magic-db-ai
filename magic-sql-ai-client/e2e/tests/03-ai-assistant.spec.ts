/**
 * E2E 测试：AI 问数（AskDataView）
 * 覆盖：导航、页面布局、提供商列表，以及基于真实 SQL 数据源的 AI 问数生成链路。
 */

import { test, expect, Page } from '../fixtures/authenticated.fixture'
import { getActiveDatabases } from '../config/databases'
import { apiCreateDataSource, apiDeleteDataSource, apiGetAiProviders } from '../helpers/api-helpers'

const TEST_TAG = `[E2E-AI-${Date.now()}]`
const activeDbs = getActiveDatabases()

async function openAskData(page: Page) {
  await page.goto('/ask-data')
  await expect(page).toHaveURL(/\/ask-data/)
  await expect(page.locator('.ask-data-page')).toBeVisible({ timeout: 10000 })
}

async function selectDataSource(page: Page, name: string) {
  const dataSourceSelect = page.locator('.ask-side .field-block').first().locator('.el-select')
  await expect(dataSourceSelect).toBeVisible({ timeout: 10000 })
  await dataSourceSelect.click()
  const option = page.locator('.el-select-dropdown__item').filter({ hasText: name }).first()
  await expect(option).toBeVisible({ timeout: 10000 })
  await option.click()

  const questionInput = page.locator('.ask-side textarea').first()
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
    await expect(page.locator('.ask-side textarea').first()).toBeVisible({ timeout: 10000 })
  })

  test('AI 问数页面包含开始问数按钮', async ({ page }) => {
    await openAskData(page)
    await expect(page.getByRole('button', { name: '开始问数' })).toBeVisible({ timeout: 10000 })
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
  for (const db of activeDbs.slice(0, 2)) {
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

        const askButton = page.getByRole('button', { name: '开始问数' })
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
          await expect(page.locator('.el-message').filter({ hasText: message }).first()).toBeVisible({ timeout: 10000 })
          await expect(askButton).toBeEnabled({ timeout: 10000 })
          test.skip(true, `真实 AI 环境阻塞：${message}`)
        }

        const generatedSql = page.locator('.sql-panel textarea').first()
        await expect(generatedSql).toHaveValue(/select/i, { timeout: 30000 })
        await expect(page.getByRole('tab', { name: '结果' })).toBeVisible({ timeout: 30000 })
        await expect(page.locator('.ask-data-page')).toBeVisible()      } finally {
        await apiDeleteDataSource(request, dsId)
      }
    })
  }
})

test.describe('AI 问数 - 结果工作区', () => {
  test('页面展示 SQL、AI 回答和结果区域', async ({ page }) => {
    await openAskData(page)
    await expect(page.locator('.sql-panel')).toContainText('生成 SQL')
    await expect(page.locator('.ask-tabs')).toContainText('AI 回答')
    await expect(page.locator('.ask-tabs')).toContainText('结果')
  })

  test('未选择数据源时开始问数按钮不可用', async ({ page }) => {
    await openAskData(page)
    await expect(page.getByRole('button', { name: '开始问数' })).toBeDisabled()
  })
})
