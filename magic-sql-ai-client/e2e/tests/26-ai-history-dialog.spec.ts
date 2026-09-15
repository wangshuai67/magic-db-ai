/**
 * E2E：AI 调用历史对话框（真实后端）。
 *
 * 后端自上线起每次 AI 调用都写 ai_chat_history，但一直没有任何界面消费；
 * AiHistoryPage 上线后用本用例锁定入口可达性与数据真实渲染：
 * 顶栏「AI 历史」→ 对话框打开 → 表格渲染出后端持久化的记录（含场景列）。
 */
import { test, expect } from '../fixtures/authenticated.fixture'

test.describe('AI 调用历史', () => {
  test('顶栏入口打开对话框并渲染后端记录', async ({ page }) => {
    await page.goto('/workspace')
    const entry = page.locator('.menu-btn').filter({ hasText: 'AI 历史' })
    await expect(entry, '顶栏必须有 AI 历史入口').toBeVisible({ timeout: 15000 })
    await entry.click()

    const dialog = page.locator('.ai-history-dialog')
    await expect(dialog).toBeVisible({ timeout: 10000 })
    // 后端已有多条 AI 调用记录（sql-generate / result-question 等），表格必须渲染出真实行
    await expect(dialog.locator('.el-table__row').first()).toBeVisible({ timeout: 20000 })
    await expect(dialog).toContainText(/生成 SQL|结果问数|结果分析|sql-generate|result-question/)
  })
})
