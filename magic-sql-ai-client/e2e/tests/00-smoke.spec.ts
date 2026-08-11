import { test, expect } from '../fixtures/authenticated.fixture'

test.describe('Navigation', () => {
  test('loads the app and shows workspace by default', async ({ page }) => {
    await page.goto('/')
    await expect(page).toHaveURL(/\/workspace/)
    await expect(page.locator('.page')).toBeVisible({ timeout: 10000 })
  })

  test('navigates to each main page via top menu', async ({ page }) => {
    await page.goto('/')
    // 顶部导航中的路由页面
    const routePages = [
      { label: '工作台', path: '/workspace', check: '.page' },
      { label: '驱动中心', path: '/driver-center', check: '.page' },
    ]
    for (const { label, path, check } of routePages) {
      await page.locator(`.menu-btn:has(.menu-label:has-text("${label}"))`).first().click()
      await expect(page).toHaveURL(path)
      if (check) {
        await expect(page.locator(check).first()).toBeVisible({ timeout: 10000 })
      }
    }

    // 顶部导航中对话框模式的页面
    const dialogPages = [
      { label: '连接中心', title: '连接中心', cls: '.connections-dialog' },
      { label: '执行历史', title: 'SQL 执行历史', cls: '.sql-history-dialog', titleSel: '.sql-history-title' },
      { label: '插件市场', title: '插件市场', cls: '.tool-launcher-dialog' },
      { label: '设置', title: '设置', cls: '.settings-dialog' },
    ]
    for (const { label, title, cls, titleSel } of dialogPages) {
      await page.locator(`.menu-btn:has(.menu-label:has-text("${label}"))`).first().click()
      await page.waitForTimeout(500)
      await expect(page.locator(cls)).toBeVisible({ timeout: 10000 })
      const titleLocator = titleSel
        ? page.locator(`${cls} ${titleSel}`)
        : page.locator(`${cls} .el-dialog__title`).filter({ hasText: title })
      await expect(titleLocator.first()).toBeVisible({ timeout: 10000 })
      await page.keyboard.press('Escape')
      await page.waitForTimeout(300)
    }
  })

  test('brand logo navigates back to workspace', async ({ page }) => {
    await page.goto('/settings')
    await page.click('.brand')
    await expect(page).toHaveURL(/\/workspace/)
  })

  test('unknown URL redirects to workspace', async ({ page }) => {
    await page.goto('/nonexistent-page')
    await expect(page).toHaveURL(/\/workspace/)
  })
})

test.describe('Direct Pages', () => {
  test('product center loads', async ({ page }) => {
    await page.goto('/product-center')
    await expect(page.locator('.page')).toBeVisible({ timeout: 10000 })
  })

  test('schema compare loads', async ({ page }) => {
    await page.goto('/schema-compare')
    await expect(page.locator('.page')).toBeVisible({ timeout: 10000 })
  })

  test('AI metrics loads', async ({ page }) => {
    await page.goto('/ai-metrics')
    await expect(page.locator('.ai-metrics-page')).toBeVisible({ timeout: 10000 })
  })
})

test.describe('Connection Management', () => {
  test('shows connection list dialog', async ({ page }) => {
    await page.goto('/')
    await page.click('.menu-btn:has(.menu-label:has-text("连接中心"))')
    await expect(page.locator('.el-dialog')).toBeVisible({ timeout: 10000 })
  })

  test('shows create connection dialog', async ({ page }) => {
    await page.goto('/')
    await page.click('.menu-btn:has(.menu-label:has-text("连接中心"))')
    const createBtn = page.locator('.el-dialog button:has-text("新建连接"), .el-dialog button:has-text("创建")').first()
    await expect(createBtn).toBeVisible({ timeout: 10000 })
    await createBtn.click()
    await expect(page.locator('.conn-dialog')).toBeVisible()
  })
})

test.describe('Workspace', () => {
  test('shows SQL editor area', async ({ page }) => {
    await page.goto('/workspace')
    await expect(page.locator('.workbench-main')).toBeVisible({ timeout: 10000 })
  })
})

test.describe('Tool Center', () => {
  test('shows tool dialog', async ({ page }) => {
    await page.goto('/')
    await page.click('.menu-btn:has(.menu-label:has-text("插件市场"))')
    await expect(page.locator('.el-dialog')).toBeVisible({ timeout: 10000 })
  })
})

test.describe('Driver Center', () => {
  test('shows driver list', async ({ page }) => {
    await page.goto('/driver-center')
    await expect(page.locator('.page')).toBeVisible({ timeout: 10000 })
    await expect(page.locator('.driver-list-panel')).toBeVisible()
    await expect(page.locator('.driver-card').first()).toBeVisible({ timeout: 15000 })
    await expect(page.locator('.driver-detail-panel').first()).toBeVisible()
  })
})

test.describe('Settings', () => {
  test('shows settings dialog', async ({ page }) => {
    await page.goto('/')
    await page.click('.menu-btn:has(.menu-label:has-text("设置"))')
    await expect(page.locator('.el-dialog')).toBeVisible({ timeout: 10000 })
  })
})
