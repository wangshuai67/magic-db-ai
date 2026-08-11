/**
 * E2E 测试：工具中心（ToolsPage / 插件市场）
 * 覆盖：工具分类展示、搜索过滤、工具打开、工具使用记录 API
 */

import { test, expect } from '../fixtures/authenticated.fixture'
import { apiGetToolRecords } from '../helpers/api-helpers'
import { openToolCard, openToolsPage, closeToolDialogs } from '../helpers/tools-helpers'

async function getToolCardNames(page: any) {
  const dialog = page.locator('.tool-launcher-dialog').first()
  await dialog.evaluate((el: HTMLElement) => { el.scrollTop = el.scrollHeight })
  await page.waitForTimeout(300)
  const cards = await dialog.locator('.tool-card').all()
  const names: string[] = []
  for (const card of cards) {
    const text = await card.locator('.card-name').innerText().catch(() => '')
    const clean = text.replace(/\n已上线|\n未发布/g, '').trim()
    if (clean) names.push(clean)
  }
  return names
}

test.describe('工具中心 - 导航与布局', () => {
  test('从导航打开工具中心弹窗', async ({ page }) => {
    await openToolsPage(page)
    await expect(page.locator('.tool-launcher-dialog')).toBeVisible({ timeout: 15000 })
    await expect(page.locator('.tool-launcher-dialog .el-dialog__title')).toContainText('插件市场')
  })

  test('展示工具分类', async ({ page }) => {
    await openToolsPage(page)
    await expect(page.locator('.tool-section .section-title').filter({ hasText: '数据工具' })).toBeVisible()
    await expect(page.locator('.tool-section .section-title').filter({ hasText: '结构工具' })).toBeVisible()
    await expect(page.locator('.tool-section .section-title').filter({ hasText: '运维工具' })).toBeVisible()
  })

  test('展示全部本地工具卡片', async ({ page }) => {
    await openToolsPage(page)
    const names = await getToolCardNames(page)
    const expected = [
      '数据同步', '数据对比', '数据传输', '数据迁移', '大数据导出', '导出任务',
      '数据导入', '数据生成器', '数据备份与恢复',
      '结构对比', '结构变更追踪', 'ER 图', 'DDL 导出', 'ER 建模', '数据字典',
      'SQL 脚本执行器', '服务器监控',
      'SQL 代码片段', '可视化执行计划',
    ]
    for (const name of expected) {
      expect(names).toContain(name)
    }
  })

  test('工具卡片显示上线状态标签', async ({ page }) => {
    await openToolsPage(page)
    const firstCard = page.locator('.tool-launcher-dialog .tool-card').first()
    const tagText = await firstCard.locator('.el-tag').innerText().catch(() => '')
    expect(['已上线', '未发布']).toContain(tagText)
  })
})

test.describe('工具中心 - 搜索过滤', () => {
  test('搜索工具按名称过滤', async ({ page }) => {
    await openToolsPage(page)
    const searchInput = page.locator('.tool-launcher-dialog .el-input__inner[placeholder*="搜索"]')
    await searchInput.fill('数据同步')
    await expect(page.locator('.tool-launcher-dialog .tool-card').filter({ hasText: '数据同步' })).toBeVisible()
    await expect(page.locator('.tool-launcher-dialog .tool-card').filter({ hasText: 'ER 图' })).toBeHidden()
  })

  test('清空搜索后展示所有工具', async ({ page }) => {
    await openToolsPage(page)
    const searchInput = page.locator('.tool-launcher-dialog .el-input__inner[placeholder*="搜索"]')
    await searchInput.fill('不存在此工具')
    await expect(page.locator('.tool-launcher-dialog .tool-card')).toBeHidden()
    await page.locator('.tool-launcher-dialog .el-input__clear').click()
    await expect(page.locator('.tool-launcher-dialog .tool-card').first()).toBeVisible()
  })
})

test.describe('工具中心 - 工具点击', () => {
  test('点击首个工具卡片出现响应', async ({ page }) => {
    await openToolsPage(page)
    const firstTool = page.locator('.tool-launcher-dialog .tool-card').first()
    await firstTool.click()
    await page.waitForTimeout(800)
    const hasDialog = await page.locator('.el-dialog').first().isVisible().catch(() => false)
    const hasMessage = await page.locator('.el-message').first().isVisible().catch(() => false)
    expect(hasDialog || hasMessage || page.url() !== '/').toBeTruthy()
    await closeToolDialogs(page)
  })

  test('已上线内嵌工具统一在插件市场弹窗内打开', async ({ page }) => {
    const tools = [
      '结构对比', '数据生成器', '数据备份与恢复', '数据字典',
      '服务器监控', 'SQL 代码片段', '可视化执行计划',
    ]
    for (const tool of tools) {
      await openToolsPage(page)
      await openToolCard(page, tool)
      const hostDialog = page.locator('.tool-host-dialog').filter({ hasText: tool }).last()
      await expect(hostDialog).toBeVisible({ timeout: 15000 })
    }
  })
})

test.describe('工具中心 - 工具使用记录 API', () => {
  test('获取工具使用记录列表', async ({ request }) => {
    const result = await apiGetToolRecords(request)
    expect(result).toBeDefined()
    expect(result.records).toBeInstanceOf(Array)
    expect(result.total).toBeGreaterThanOrEqual(0)
  })

  test('按工具类型筛选记录', async ({ request }) => {
    const result = await apiGetToolRecords(request, { toolType: 'SCHEMA_COMPARE', page: 1, pageSize: 10 })
    expect(result).toBeDefined()
    expect(result.records).toBeInstanceOf(Array)
  })

  test('按状态筛选记录', async ({ request }) => {
    const result = await apiGetToolRecords(request, { status: 1, page: 1, pageSize: 10 })
    expect(result).toBeDefined()
    expect(result.records).toBeInstanceOf(Array)
  })

  test('工具记录分页', async ({ request }) => {
    const result = await apiGetToolRecords(request, { page: 1, pageSize: 5 })
    expect(result).toBeDefined()
    expect(result.records.length).toBeLessThanOrEqual(5)
  })
})
