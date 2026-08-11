import { test, expect } from '../fixtures/authenticated.fixture'
import { openToolsPage, openToolCard, closeToolDialogs } from '../helpers/tools-helpers'
import { apiGetSnippets, apiDeleteSnippet } from '../helpers/api-helpers'

test.describe('真实 DB - SQL 代码片段', () => {
  test('可新建、展示并删除 SQL 片段', async ({ page, request }) => {
    const snippetTitle = `E2E-${Date.now().toString().slice(-6)}-snippet`
    const snippetSql = `SELECT * FROM users WHERE id = ${Date.now()};`
    let snippetId: number | undefined

    try {
      await openToolsPage(page)
      await openToolCard(page, 'SQL 代码片段')
      const dialog = page.locator('.tool-host-dialog').filter({ hasText: 'SQL 代码片段' }).last()
      await expect(dialog).toBeVisible()

      await dialog.locator('button:has-text("新建片段")').click()
      const editor = page.locator('.el-dialog.tool-form-dialog').filter({ hasText: '新建片段' }).last()
      await expect(editor).toBeVisible({ timeout: 15000 })

      await editor.locator('.el-form-item').filter({ hasText: '标题' }).locator('input').fill(snippetTitle)
      await editor.locator('.el-form-item').filter({ hasText: '标签' }).locator('input').fill('e2e')
      await editor.locator('.el-form-item').filter({ hasText: 'SQL' }).locator('textarea').fill(snippetSql)
      await editor.locator('button:has-text("保存")').click()
      await editor.waitFor({ state: 'hidden', timeout: 15000 })

      await expect(dialog.locator('.sn-item-name').filter({ hasText: snippetTitle })).toBeVisible({ timeout: 15000 })
      await dialog.locator('.sn-item-name').filter({ hasText: snippetTitle }).click()
      await expect(dialog.locator('.sn-detail')).toContainText(snippetSql)

      // 通过 API 清理
      const list = await apiGetSnippets(request, undefined, snippetTitle)
      snippetId = list.find((s) => s.title === snippetTitle)?.id
    } finally {
      await closeToolDialogs(page)
      if (snippetId) {
        try {
          await apiDeleteSnippet(request, snippetId)
        } catch {
          // ignore
        }
      }
    }
  })
})
