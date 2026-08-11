import { test, expect } from '../fixtures/authenticated.fixture'

/**
 * 验证工作台全量导出时发布通知，NotificationCenter 能接收并轮询更新
 */
test.describe('工作台导出通知', () => {
  test('全量导出创建任务后右上角出现通知', async ({ page }) => {
    await page.goto('http://localhost:3000/workspace')
    await page.waitForLoadState('networkidle')

    // 1. 在编辑器写一条简单 SQL
    const editor = page.locator('.monaco-editor').first()
    await editor.click()
    await page.keyboard.type('SELECT 1 as test')
    await page.keyboard.press('F5')
    await page.waitForTimeout(1000)

    // 2. 点击导出按钮，选择"全量导出(.csv)"
    const exportBtn = page.locator('button:has-text("导出")').first()
    await exportBtn.click()

    const fullExportItem = page.locator('text=全量导出(.csv)').first()
    await fullExportItem.click()

    // 3. 确认导出对话框（如果预估行数小于阈值，会弹确认框）
    const confirmBtn = page.locator('button:has-text("后台导出")').or(page.locator('button:has-text("确定")'))
    if (await confirmBtn.isVisible({ timeout: 2000 })) {
      await confirmBtn.click()
    }

    // 4. 等待通知出现：右上角铃铛的 badge 应该显示未读数
    const notificationBadge = page.locator('.notification-badge .el-badge__content')
    await expect(notificationBadge).toBeVisible({ timeout: 5000 })

    // 5. 点击铃铛打开通知面板
    const bellBtn = page.locator('.notification-trigger')
    await bellBtn.click()

    // 6. 验证通知标题包含"导出任务已创建"
    const notificationItem = page.locator('.notification-item').first()
    await expect(notificationItem.locator('.notification-item-title')).toContainText('导出任务已创建')

    // 7. 验证通知有"查看任务"操作按钮
    await expect(notificationItem.locator('.notification-action:has-text("查看任务")')).toBeVisible()
  })
})
