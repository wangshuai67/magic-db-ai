import { test, expect } from '../fixtures/authenticated.fixture'
import {
  openToolsPage,
  openToolCard,
  prepareToolDataSource,
  selectToolConnection,
  cleanupDataSource,
  closeToolDialogs,
} from '../helpers/tools-helpers'

test.describe('真实 DB - 数据导入', () => {
  test('选择数据源后打开导入向导', async ({ page, request }) => {
    const { dsId, name, db } = await prepareToolDataSource(request, 'data-import')
    try {
      await openToolsPage(page)
      await openToolCard(page, '数据导入')
      await selectToolConnection(page, name, db.databaseName)

      const dialog = page.locator('.import-wizard-dialog').last()
      await expect(dialog).toBeVisible({ timeout: 15000 })

      // 验证步骤1：文件上传区
      await expect(dialog.locator('.el-upload-dragger')).toBeVisible()
      await expect(dialog.locator('.el-steps')).toContainText('选择文件')
      await expect(dialog.locator('.el-steps')).toContainText('预览数据')

      // 未上传文件时下一步应禁用
      await expect(dialog.getByRole('button', { name: '下一步' })).toBeDisabled()
    } finally {
      await closeToolDialogs(page)
      await cleanupDataSource(request, dsId)
    }
  })
})
