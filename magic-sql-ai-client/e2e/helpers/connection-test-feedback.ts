import { expect, type Page } from '@playwright/test'

export type ConnectionTestFeedbackExpectation = {
  diagnosis?: boolean
  notification?: boolean
}

export async function dismissConnectionTestFeedback(
  page: Page,
  expected: ConnectionTestFeedbackExpectation = {},
): Promise<void> {
  const diagnosisDialog = page.locator('.el-dialog:visible')
    .filter({ has: page.locator('.ai-conn-dialog') })
    .last()

  if (expected.diagnosis) {
    await expect(diagnosisDialog, 'AI 连接诊断弹窗应出现').toBeVisible({ timeout: 10_000 })
  }
  if (await diagnosisDialog.count()) {
    const closeButton = diagnosisDialog.getByRole('button', { name: '关闭', exact: true })
    await expect(closeButton).toBeVisible()
    await closeButton.click()
    await expect(diagnosisDialog).toBeHidden()
  }

  const visibleNotifications = page.locator('.el-notification:visible')
  if (expected.notification) {
    await expect(visibleNotifications.first(), '连接测试通知应出现').toBeVisible({ timeout: 10_000 })
  }
  while (await visibleNotifications.count()) {
    const notification = visibleNotifications.first()
    const closeButton = notification.locator('.el-notification__closeBtn')
    await expect(closeButton).toBeVisible()
    await closeButton.click()
    await expect(notification).toBeHidden()
  }
  await expect(visibleNotifications).toHaveCount(0)
}
