import { expect, test } from '../fixtures/authenticated.fixture'

test('探测 BI 入口', async ({ page }) => {
  await page.goto('/tools')
  await page.waitForLoadState('networkidle')
  await page.waitForTimeout(2000)
  const dlg = page.locator('.tool-host-dialog, .el-dialog:visible').last()
  const visible = await dlg.isVisible().catch(() => false)
  console.log('[BI] /tools 直达 dialog visible:', visible)
  const btns = await page.locator('button:has-text("仪表盘"), button:has-text("BI")').allInnerTexts().catch(() => [])
  console.log('[BI] buttons:', JSON.stringify(btns.slice(0, 3)))
  const menuBtn = page.getByRole('button', { name: '插件市场', exact: true })
  console.log('[BI] 插件市场 btn visible:', await menuBtn.isVisible().catch(() => false))
  if (await menuBtn.isVisible().catch(() => false)) {
    await menuBtn.click()
    await page.waitForTimeout(1500)
    const cards = await page.locator('.tool-launcher-dialog .tool-card').allInnerTexts().catch(() => [])
    console.log('[BI] cards:', JSON.stringify(cards.map(c => c.split('\n')[0].trim()).filter(c => c.includes('BI') || c.includes('仪表'))))
  }
  await page.screenshot({ path: '.tmp/probe-bi.png' })
})
