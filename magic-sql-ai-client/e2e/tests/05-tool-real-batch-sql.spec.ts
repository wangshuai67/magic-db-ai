import { test, expect } from '../fixtures/authenticated.fixture'
import {
  openToolsPage,
  openToolCard,
  prepareToolDataSource,
  selectToolConnection,
  cleanupDataSource,
  closeToolDialogs,
} from '../helpers/tools-helpers'

test.describe('真实 DB - SQL 脚本执行器', () => {
  test('选择真实数据源后可执行 SQL', async ({ page, request }) => {
    const { dsId, name, db } = await prepareToolDataSource(request, 'batch-sql')
    try {
      await openToolsPage(page)
      await openToolCard(page, 'SQL 脚本执行器')
      const dialog = page.locator('.el-dialog:visible').filter({ hasText: 'SQL 脚本执行器' })
      await selectToolConnection(page, name, db.databaseName)
      await expect(dialog).toBeVisible({ timeout: 15000 })
      await dialog.locator('input[type="file"]').setInputFiles({
        name: 'e2e-select.sql',
        mimeType: 'text/plain',
        buffer: Buffer.from('SELECT 1;'),
      })
      await expect(dialog).toContainText('1 个文件')
      await expect(dialog).toContainText(/共\s*1\s*条 SQL/)
      await dialog.getByRole('button', { name: '执行脚本', exact: true }).click()
      await expect(dialog.locator('.batch-result-row')).toBeVisible({ timeout: 20000 })
    } finally {
      await closeToolDialogs(page)
      await cleanupDataSource(request, dsId)
    }
  })
})
