import { expect, test, type Page } from '../fixtures/authenticated.fixture'
import { closeToolDialogs, fulfill, installCommonToolMocks } from '../helpers/tools-helpers'

async function openDataGenerator(page: Page) {
  await page.goto('/tools')
  await expect(page.locator('.tools-page')).toBeVisible({ timeout: 20000 })
  const card = page.locator('.tools-page .tool-card').filter({ hasText: '数据生成器' }).first()
  await card.click()
  const dialog = page.locator('.tool-host-dialog').filter({ hasText: '数据生成器' }).last()
  await expect(dialog).toBeVisible()
  return dialog
}

async function chooseOption(page: Page, dialog: ReturnType<Page['locator']>, index: number, text: string) {
  await dialog.locator('.el-select').nth(index).click()
  await page.locator('.el-select-dropdown__item:visible').filter({ hasText: text }).last().click()
}

test.describe('后台任务 - 取消与恢复', () => {
  test('数据生成任务运行中可取消，最终状态稳定为已取消', async ({ page }) => {
    await installCommonToolMocks(page)
    let cancelCount = 0
    let taskState = 'RUNNING'

    await page.route(/\/api\/data-generator\/infer-rules(?:\?|$)/, route => fulfill(route, [
      { columnName: 'id', ruleType: 'SEQUENCE', params: { start: '1', step: '1' } },
      { columnName: 'name', ruleType: 'RANDOM_NAME', params: {} },
    ]))
    await page.route(/\/api\/data-generator\/tasks(?:\?|$)/, async route => {
      if (route.request().method() === 'POST') {
        await fulfill(route, { taskId: 'cancel-task-1', status: 'RUNNING', tableName: 'users', totalRows: 5000, insertedRows: 120, progress: 2 })
        return
      }
      await fulfill(route, [])
    })
    await page.route('**/api/data-generator/tasks/cancel-task-1/cancel', async route => {
      cancelCount += 1
      taskState = 'CANCELLED'
      await fulfill(route, { taskId: 'cancel-task-1', status: 'CANCELLED', tableName: 'users', totalRows: 5000, insertedRows: 120, progress: 2, message: 'cancelled by user' })
    })
    await page.route('**/api/data-generator/tasks/cancel-task-1', route => fulfill(route, {
      taskId: 'cancel-task-1',
      status: taskState,
      tableName: 'users',
      totalRows: 5000,
      insertedRows: 120,
      progress: 2,
      message: taskState === 'CANCELLED' ? 'cancelled by user' : 'running',
    }))

    const dialog = await openDataGenerator(page)
    try {
      await chooseOption(page, dialog, 0, 'E2E Mock MySQL')
      await chooseOption(page, dialog, 1, 'test_db')
      await chooseOption(page, dialog, 2, 'users')
      await dialog.locator('.el-form-item').filter({ hasText: '生成行数' }).locator('input').fill('5000')

      await dialog.getByRole('button', { name: '生成并插入' }).click()
      await page.locator('.el-message-box').getByRole('button', { name: '确定' }).click()
      await expect(dialog.locator('.gen-task')).toContainText('运行中')
      await expect(dialog.locator('.gen-task').getByRole('button', { name: '取消任务' })).toBeVisible()

      await Promise.all([
        page.waitForResponse(response => response.url().endsWith('/api/data-generator/tasks/cancel-task-1/cancel')),
        dialog.locator('.gen-task').getByRole('button', { name: '取消任务' }).click(),
      ])

      await expect(dialog.locator('.gen-task')).toContainText('已取消')
      await expect(dialog.locator('.gen-task')).toContainText('cancelled by user')
      await expect(dialog.locator('.gen-task').getByRole('button', { name: '取消任务' })).toHaveCount(0)
      expect(cancelCount).toBe(1)
    } finally {
      await closeToolDialogs(page)
    }
  })
})
