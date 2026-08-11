/**
 * E2E 测试：SQL 代码片段（保存查询）
 * 覆盖：创建、查询、分类、删除
 * 注意：创建的数据不删除，供用户查看
 */

import { test, expect } from '../fixtures/authenticated.fixture'
import { apiCreateSnippet, apiGetSnippets, apiDeleteSnippet } from '../helpers/api-helpers'
import { closeToolDialogs, openToolCard, openToolsPage } from '../helpers/tools-helpers'

const TEST_TAG = `E2E_SNIPPET_${Date.now()}`

test.describe('保存查询 - CRUD', () => {
  test('创建 SQL 代码片段', async ({ request }) => {
    const id = await apiCreateSnippet(request, {
      title: `${TEST_TAG}_查询所有用户`,
      content: "SELECT * FROM users WHERE status = 'active' ORDER BY created_at DESC",
      category: '用户管理',
      tags: 'user,query,active',
    })
    expect(id).toBeGreaterThan(0)
    console.log(`创建片段 ID: ${id}`)
  })

  test('创建带数据源的 SQL 片段', async ({ request }) => {
    const id = await apiCreateSnippet(request, {
      title: `${TEST_TAG}_按日期统计订单`,
      content: `SELECT DATE(created_at) AS dt, COUNT(*) AS cnt, SUM(amount) AS total\nFROM orders\nGROUP BY DATE(created_at)\nORDER BY dt DESC`,
      category: '统计分析',
      tags: 'order,stats,daily',
    })
    expect(id).toBeGreaterThan(0)
  })

  test('按分类查询片段', async ({ request }) => {
    await apiCreateSnippet(request, {
      title: `${TEST_TAG}_分类A_片段1`,
      content: 'SELECT 1',
      category: '测试分类A',
    })
    await apiCreateSnippet(request, {
      title: `${TEST_TAG}_分类A_片段2`,
      content: 'SELECT 2',
      category: '测试分类A',
    })
    await apiCreateSnippet(request, {
      title: `${TEST_TAG}_分类B_片段1`,
      content: 'SELECT 3',
      category: '测试分类B',
    })

    const snippetsA = await apiGetSnippets(request, '测试分类A')
    expect(snippetsA.length).toBeGreaterThanOrEqual(2)

    const snippetsB = await apiGetSnippets(request, '测试分类B')
    expect(snippetsB.length).toBeGreaterThanOrEqual(1)

    console.log(`分类A片段数: ${snippetsA.length}, 分类B片段数: ${snippetsB.length}`)
  })

  test('关键字搜索片段', async ({ request }) => {
    await apiCreateSnippet(request, {
      title: `${TEST_TAG}_搜索测试_用户查询`,
      content: 'SELECT * FROM users',
      category: '搜索测试',
    })

    const results = await apiGetSnippets(request, undefined, 'users')
    expect(results.length).toBeGreaterThan(0)
    console.log(`搜索 'users' 返回 ${results.length} 条`)
  })

  test('查询分类列表', async ({ request }) => {
    const res = await request.get('http://localhost:18080/api/snippets/categories')
    const json = await res.json()
    expect(json.code).toBe(200)
    expect(json.data).toBeInstanceOf(Array)
    console.log(`片段分类: ${json.data.join(', ')}`)
  })
})

test.describe('保存查询 - UI 验证', () => {
  test('片段管理页面可访问', async ({ page }) => {
    try {
      await openToolsPage(page)
      await openToolCard(page, 'SQL 代码片段')
      await expect(page.locator('.tool-host-dialog').filter({ hasText: 'SQL 代码片段' }).last()).toBeVisible({ timeout: 15000 })
      await expect(page.locator('body')).toContainText('新建片段')
    } finally {
      await closeToolDialogs(page)
    }
  })
})
