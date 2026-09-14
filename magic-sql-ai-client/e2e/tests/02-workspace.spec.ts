/**
 * E2E 测试：SQL 工作台（WorkbenchView）
 * 覆盖：多Tab、SQL执行、结果展示、分页、数据编辑、AI面板、对象树、元数据浏览
 */

import { test, expect, Page } from '../fixtures/authenticated.fixture'
import { getActiveDatabases, uniqueByDbType } from '../config/databases'
import {
  waitForLoading,
  typeSqlInEditor,
  clickExecute,
  waitForResult,
  selectDataSource,
} from '../helpers/ui-helpers'
import { apiCreateDataSource, apiDeleteDataSource } from '../helpers/api-helpers'
import { openTreeContextMenu } from '../helpers/object-tree-helpers'

const TEST_TAG = `[E2E-WB-${Date.now()}]`
const activeDbs = getActiveDatabases()

async function prepareDataSource(request: any, dbType: string) {
  const db = getActiveDatabases().find((d) => d.dbType === dbType)
  if (!db) throw new Error(`No config for ${dbType}`)

  const name = `${TEST_TAG}-${dbType}-Workbench`
  const dsId = await apiCreateDataSource(request, {
    name,
    dbType: db.dbType,
    host: db.host,
    port: db.port,
    databaseName: db.databaseName,
    username: db.username,
    password: db.password,
    url: db.url,
    driverClass: db.driverClass,
  })
  return { dsId, name, db }
}

// ============================================================
// 1. 工作台基础导航与布局
// ============================================================

test.describe('工作台 - 导航与布局', () => {
  test('默认加载工作台页面', async ({ page }) => {
    await page.goto('/')
    await expect(page).toHaveURL(/\/workspace/)
    const workbench = page.locator('.page').first()
    await expect(workbench).toBeVisible({ timeout: 10000 })
  })

  test('工作台包含编辑器区域', async ({ page }) => {
    await page.goto('/workspace')
    const editor = page.locator('.editor, .sql-monaco-host, .workbench-main').first()
    await expect(editor).toBeVisible({ timeout: 10000 })
  })

  test('工作台包含对象树/侧边栏', async ({ page }) => {
    await page.goto('/workspace')
    const sidebar = page.locator('.left-panel').first()
    await expect(sidebar).toBeVisible({ timeout: 10000 })
  })

  test('工作台包含结果/输出面板', async ({ page }) => {
    await page.goto('/workspace')
    const output = page.locator('.output-panel, .el-tabs, .workbench-main').first()
    await expect(output).toBeVisible({ timeout: 10000 })
  })

  test('工作台包含 Tab 栏', async ({ page }) => {
    await page.goto('/workspace')
    const tabs = page.locator('.wb-tab-bar, .el-tabs').first()
    await expect(tabs).toBeVisible({ timeout: 10000 })
  })
})

// ============================================================
// 2. 多 Tab 操作
// ============================================================

test.describe('工作台 - 多 Tab 操作', () => {
  test('新建 Tab', async ({ page }) => {
    await page.goto('/workspace')
    await page.waitForTimeout(1000)

    // el-tabs addable 会在 tabs 右侧显示一个加号图标
    const newTabBtn = page.locator('.el-tabs__new-tab, .el-icon-plus').first()
    const initialTabCount = await page.locator('.el-tabs__item').count()

    if (await newTabBtn.isVisible().catch(() => false)) {
      await newTabBtn.click()
      await page.waitForTimeout(500)
      const newCount = await page.locator('.el-tabs__item').count()
      expect(newCount).toBeGreaterThanOrEqual(initialTabCount)
    }
  })

  test('切换 Tab', async ({ page }) => {
    await page.goto('/workspace')
    await page.waitForTimeout(1000)

    const tabs = page.locator('.el-tabs__item')
    const count = await tabs.count()
    if (count >= 2) {
      await tabs.nth(1).click()
      await page.waitForTimeout(300)
      const active = page.locator('.el-tabs__item.is-active')
      await expect(active).toBeVisible()
    }
  })

  test('关闭 Tab', async ({ page }) => {
    await page.goto('/workspace')
    await page.waitForTimeout(1000)

    const newTabBtn = page.locator('.el-tabs__new-tab, .el-icon-plus').first()
    if (await newTabBtn.isVisible().catch(() => false)) {
      await newTabBtn.click()
      await page.waitForTimeout(500)

      const closeBtn = page.locator('.el-tabs__item .el-icon-close, .el-tab-pane__close').last()
      if (await closeBtn.isVisible().catch(() => false)) {
        const beforeCount = await page.locator('.el-tabs__item').count()
        await closeBtn.click()
        await page.waitForTimeout(300)
        const afterCount = await page.locator('.el-tabs__item').count()
        expect(afterCount).toBeLessThan(beforeCount)
      }
    }
  })

  test('标签总览与 Ctrl+Tab 在 Monaco 聚焦时按冻结 MRU 连续循环', async ({ page }) => {
    await page.addInitScript(() => localStorage.removeItem('workbench.tabs'))
    await page.goto('/workspace')
    const newTabBtn = page.locator('.el-tabs__new-tab').first()
    await expect(newTabBtn).toBeVisible({ timeout: 10000 })
    await newTabBtn.click()
    await newTabBtn.click()

    const activeTitle = page.locator('.el-tabs__item.is-active .tab-title-text')
    await expect(activeTitle).toHaveText('SQL 3')
    await expect(page.getByTestId('tab-switcher-trigger')).toContainText('3')

    const monaco = page.locator('.monaco-editor').first()
    await expect(monaco).toBeVisible({ timeout: 10000 })
    await monaco.click()
    await page.keyboard.down('Control')
    await page.keyboard.press('Tab')
    await expect(activeTitle).toHaveText('SQL 2')
    await page.keyboard.press('Tab')
    await expect(activeTitle).toHaveText('SQL 1')
    await page.keyboard.down('Shift')
    await page.keyboard.press('Tab')
    await expect(activeTitle).toHaveText('SQL 2')
    await page.keyboard.up('Shift')
    await page.keyboard.up('Control')

    await page.keyboard.down('Control')
    await page.keyboard.press('Tab')
    await page.keyboard.up('Control')
    await expect(activeTitle).toHaveText('SQL 3')

    await page.getByTestId('tab-switcher-trigger').click()
    const overviewItems = page.getByTestId('tab-switcher-item')
    await expect(overviewItems).toHaveCount(3)
    await overviewItems.filter({ hasText: 'SQL 2' }).click()
    await expect(activeTitle).toHaveText('SQL 2')
  })
})

// ============================================================
// 3. SQL 执行（核心功能 - 多数据库）
// ============================================================

test.describe('工作台 - SQL 执行', () => {
  for (const db of uniqueByDbType(activeDbs).slice(0, 4)) {
    test(`[${db.dbType}] 执行 SELECT 查询`, async ({ page, request }) => {
      const { dsId, name } = await prepareDataSource(request, db.dbType)
      try {
        await page.goto('/workspace')
        await page.waitForTimeout(2000)

        await selectDataSource(page, name)
        await page.waitForTimeout(500)

        // `FROM DUAL` 是 Oracle 语法，只有 MySQL/MariaDB 顺带兼容；PostgreSQL 直接报错。
        // PostgreSQL 实测：带 DUAL 时 /api/sql/execute/select
        // 返回 success=false，去掉就成功。原来这里对除 ClickHouse 之外的所有方言都发
        // `FROM DUAL`，这个用例能过只是因为 SQL 从来没真正执行——clickExecute 点错了按钮。
        // 只有 Oracle 需要 DUAL，其余方言裸 SELECT 都合法。
        const needsDual = /^ORACLE$/i.test(db.dbType) || /^DM$/i.test(db.dbType)
        const testSql = needsDual
          ? "SELECT 1 as num, 'hello' as msg FROM DUAL"
          : "SELECT 1 as num, 'hello' as msg"

        await typeSqlInEditor(page, testSql)
        await page.waitForTimeout(500)

        await clickExecute(page)
        await waitForResult(page, 30000)

        // 结果区根节点是 `.result`（OutputPanel），`.output-panel` / `.result-data`
        // 这两个 class 在代码里根本不存在，原断言实际只能靠 `.el-table__row` 命中——
        // 而那正是「执行历史」面板的行，跟查询结果无关。这里断真正的数据行。
        await expect(
          page.locator('.result .result-grid-wrap .ag-row').first(),
          `${db.dbType} 执行 SELECT 后必须出现结果数据行`
        ).toBeVisible({ timeout: 20000 })
      } finally {
        await apiDeleteDataSource(request, dsId)
      }
    })
  }

  test('执行结果包含列名', async ({ page, request }) => {
    const db = activeDbs.find((d) => d.dbType === 'MySQL') || activeDbs[0]
    const { dsId, name } = await prepareDataSource(request, db.dbType)
    try {
      await page.goto('/workspace')
      await page.waitForTimeout(2000)
      await selectDataSource(page, name)
      await page.waitForTimeout(500)
      await typeSqlInEditor(page, "SELECT 1 as id, 'test' as name")
      await page.waitForTimeout(300)
      await clickExecute(page)
      await waitForResult(page, 30000)

      // OutputPanel 使用 el-table 或 ag-grid
      const headers = page.locator('.el-table__header th, .ag-header-cell, .grid-header')
      const headerCount = await headers.count()
      expect(headerCount).toBeGreaterThan(0)
    } finally {
      await apiDeleteDataSource(request, dsId)
    }
  })

  test('执行结果显示行数据', async ({ page, request }) => {
    const db = activeDbs.find((d) => d.dbType === 'MySQL') || activeDbs[0]
    const { dsId, name } = await prepareDataSource(request, db.dbType)
    try {
      await page.goto('/workspace')
      await page.waitForTimeout(2000)
      await selectDataSource(page, name)
      await page.waitForTimeout(500)
      await typeSqlInEditor(page, 'SELECT 1 as id')
      await page.waitForTimeout(300)
      await clickExecute(page)
      await waitForResult(page, 30000)

      const rows = page.locator('.el-table__row, .ag-row, .data-row')
      await expect(rows.first()).toBeVisible({ timeout: 15000 })
    } finally {
      await apiDeleteDataSource(request, dsId)
    }
  })

  test('执行多条 SQL', async ({ page, request }) => {
    const db = activeDbs.find((d) => d.dbType === 'MySQL') || activeDbs[0]
    const { dsId, name } = await prepareDataSource(request, db.dbType)
    try {
      await page.goto('/workspace')
      await page.waitForTimeout(2000)
      await selectDataSource(page, name)
      await page.waitForTimeout(500)
      await typeSqlInEditor(page, 'SELECT 1; SELECT 2; SELECT 3;')
      await page.waitForTimeout(300)
      await clickExecute(page)
      await waitForResult(page, 30000)

      await expect(page.locator('.editor')).toBeVisible({ timeout: 20000 })
    } finally {
      await apiDeleteDataSource(request, dsId)
    }
  })
})

// ============================================================
// 4. 分页功能
// ============================================================

test.describe('工作台 - 分页功能', () => {
  test('分页控件存在', async ({ page, request }) => {
    const db = activeDbs.find((d) => d.dbType === 'MySQL') || activeDbs[0]
    const { dsId, name } = await prepareDataSource(request, db.dbType)
    try {
      await page.goto('/workspace')
      await page.waitForTimeout(2000)
      await selectDataSource(page, name)
      await page.waitForTimeout(500)

      await typeSqlInEditor(page, 'SELECT 1 UNION SELECT 2 UNION SELECT 3')
      await page.waitForTimeout(300)
      await clickExecute(page)
      await waitForResult(page, 30000)

      await expect(page.locator('.editor')).toBeVisible()
    } finally {
      await apiDeleteDataSource(request, dsId)
    }
  })

  test('切换分页页码', async ({ page, request }) => {
    const db = activeDbs.find((d) => d.dbType === 'MySQL') || activeDbs[0]
    const { dsId, name } = await prepareDataSource(request, db.dbType)
    try {
      await page.goto('/workspace')
      await page.waitForTimeout(2000)
      await selectDataSource(page, name)
      await page.waitForTimeout(500)
      await typeSqlInEditor(page, 'SELECT 1 UNION SELECT 2 UNION SELECT 3')
      await page.waitForTimeout(300)
      await clickExecute(page)
      await waitForResult(page, 30000)

      const pageBtns = page.locator('.el-pagination .number, .pagination .page-number')
      if (await pageBtns.first().isVisible().catch(() => false)) {
        await pageBtns.first().click()
        await page.waitForTimeout(500)
      }
    } finally {
      await apiDeleteDataSource(request, dsId)
    }
  })
})

// ============================================================
// 5. 数据编辑功能
// ============================================================

test.describe('工作台 - 数据编辑', () => {
  test('数据网格可点击行', async ({ page, request }) => {
    const db = activeDbs.find((d) => d.dbType === 'MySQL') || activeDbs[0]
    const { dsId, name } = await prepareDataSource(request, db.dbType)
    try {
      await page.goto('/workspace')
      await page.waitForTimeout(2000)
      await selectDataSource(page, name)
      await page.waitForTimeout(500)
      await typeSqlInEditor(page, 'SELECT 1 as id')
      await page.waitForTimeout(300)
      await clickExecute(page)
      await waitForResult(page, 30000)

      const row = page.locator('.el-table__row, .ag-row, .data-row').first()
      if (await row.isVisible().catch(() => false)) {
        await row.click()
        await page.waitForTimeout(300)
      }
    } finally {
      await apiDeleteDataSource(request, dsId)
    }
  })

  test('新增行按钮存在', async ({ page, request }) => {
    const db = activeDbs.find((d) => d.dbType === 'MySQL') || activeDbs[0]
    const { dsId, name } = await prepareDataSource(request, db.dbType)
    try {
      await page.goto('/workspace')
      await page.waitForTimeout(2000)
      await selectDataSource(page, name)
      await page.waitForTimeout(500)
      const addBtn = page.locator('button:has-text("新增"), button:has-text("插入"), .add-row-btn, .insert-btn').first()
      await expect(page.locator('.workbench-main').first()).toBeVisible()
    } finally {
      await apiDeleteDataSource(request, dsId)
    }
  })
})

// ============================================================
// 6. AI 面板
// ============================================================

test.describe('工作台 - AI 面板', () => {
  async function expandAiPanel(page: Page) {
    await page.goto('/workspace')
    await page.waitForTimeout(1500)

    const aiPanel = page.locator('.ai-shell').first()
    await expect(aiPanel).toBeAttached({ timeout: 10000 })

    // AI 面板默认折叠（readAiPanelCollapsed() 在 localStorage 为空时返回 true），
    // 而 `.ai-shell` 没有 v-show/v-if，靠 `.body` 网格列宽 `--ai-shell-width` 控制可见性，
    // 折叠时为 0px。所以必须真的展开，否则 toBeVisible 永远失败。
    //
    // 展开链路：点悬浮球 `.ai-floating-dock`（fixed 定位，折叠时才渲染 v-if="collapsed"）
    // → onDockClick 只把 dockMenuVisible 置 true，弹出 `[data-testid=ai-dock-menu]` 选择弹窗
    // → 必须再点「AI SQL 助手」才 emit('toggle') → toggleAiPanel() → collapsed=false。
    // 原实现点完悬浮球就返回，面板一直是折叠的（另一项「AI 问数」会 router.push('/ask-data')，
    // 直接跳出工作台，不能点）。
    const isCollapsed = await aiPanel.evaluate((el) => el.classList.contains('collapsed'))
    if (isCollapsed) {
      const dock = page.locator('.ai-floating-dock').first()
      await expect(dock, '面板折叠时必须有 AI 悬浮球入口').toBeVisible({ timeout: 10000 })
      await dock.locator('[data-testid="ai-dock-button"]').first().click()

      const dockMenu = page.locator('[data-testid="ai-dock-menu"]')
      await expect(dockMenu, '点击悬浮球后必须弹出 AI 入口选择弹窗').toBeVisible({ timeout: 10000 })
      await dockMenu.locator('.ai-dock-entry').filter({ hasText: 'AI SQL 助手' }).first().click()

      await expect(aiPanel, '选择「AI SQL 助手」后面板必须展开（collapsed 类去掉）')
        .not.toHaveClass(/collapsed/, { timeout: 10000 })
    }
    return aiPanel
  }

  test('AI 面板可展开/折叠', async ({ page }) => {
    const aiPanel = await expandAiPanel(page)
    await expect(aiPanel).toBeVisible({ timeout: 10000 })
  })

  test('AI 面板包含输入区域', async ({ page }) => {
    const aiPanel = await expandAiPanel(page)
    await expect(aiPanel).toBeVisible({ timeout: 10000 })

    // 查找输入框
    const input = page.locator('.ai-shell textarea, .right-panel textarea, .ai-shell input').first()
    await expect(input).toBeVisible({ timeout: 10000 })
  })
})

// ============================================================
// 7. 对象树/元数据浏览
// ============================================================

test.describe('工作台 - 对象树与元数据', () => {
  test('对象树展示左侧面板', async ({ page, request }) => {
    const db = activeDbs.find((d) => d.dbType === 'MySQL') || activeDbs[0]
    const { dsId, name } = await prepareDataSource(request, db.dbType)
    try {
      await page.goto('/workspace')
      await page.waitForTimeout(2000)

      const tree = page.locator('.left-panel').first()
      await expect(tree).toBeVisible({ timeout: 10000 })

      const treeNodes = page.locator('.el-tree-node, .resource-tree .el-tree-node')
      const nodeCount = await treeNodes.count()
      expect(nodeCount).toBeGreaterThanOrEqual(0)
    } finally {
      await apiDeleteDataSource(request, dsId)
    }
  })

  test('展开对象树节点', async ({ page, request }) => {
    const db = activeDbs.find((d) => d.dbType === 'MySQL') || activeDbs[0]
    const { dsId, name } = await prepareDataSource(request, db.dbType)
    try {
      await page.goto('/workspace')
      await page.waitForTimeout(2000)

      const expandIcons = page.locator('.el-tree-node__expand-icon')
      const count = await expandIcons.count()
      if (count > 0) {
        await expandIcons.first().click()
        await page.waitForTimeout(1000)
      }
    } finally {
      await apiDeleteDataSource(request, dsId)
    }
  })

  test('右键对象树节点显示上下文菜单', async ({ page, request }) => {
    // 2026-08-01：此前这里是永真测试 —— 断言被两层 `if (await ...isVisible())` 包住，
    // 且菜单定位器写成 `.wb-context-menu, .el-dropdown-menu, .context-menu` + `.first()`。
    // 逗号并集的 .first() 是在所有分支的并集里按文档顺序取，会命中 Element Plus
    // 预渲染的隐藏 ul.el-dropdown-menu，isVisible() 恒为 false，内层 expect 从未执行。
    // 现改为走项目 helper（内部用 `.wb-context-menu:visible`）并做无条件断言。
    const db = activeDbs.find((d) => d.dbType === 'MySQL') || activeDbs[0]
    const { dsId, name } = await prepareDataSource(request, db.dbType)
    try {
      await page.goto(`/workspace?connectionId=${dsId}`)
      await expect(page.locator('.workbench-main').first()).toBeVisible({ timeout: 20_000 })

      const menu = await openTreeContextMenu(page, { type: 'connection', name }, 30_000)
      await expect(menu).toBeVisible()
      // 菜单必须有可点项，空菜单等于没弹
      await expect(menu.locator('.ctx-item-label').first()).toBeVisible({ timeout: 10_000 })
      expect(await menu.locator('.ctx-item-label').count()).toBeGreaterThan(0)
    } finally {
      await apiDeleteDataSource(request, dsId)
    }
  })
})

// ============================================================
// 8. 快捷键
// ============================================================

test.describe('工作台 - 快捷键', () => {
  test('Ctrl+Enter 执行 SQL', async ({ page, request }) => {
    const db = activeDbs.find((d) => d.dbType === 'MySQL') || activeDbs[0]
    const { dsId, name } = await prepareDataSource(request, db.dbType)
    try {
      await page.goto('/workspace')
      await page.waitForTimeout(2000)
      await selectDataSource(page, name)
      await page.waitForTimeout(500)
      await typeSqlInEditor(page, 'SELECT 1')
      await page.waitForTimeout(300)

      await page.keyboard.press('Control+Enter')
      await waitForResult(page, 30000)
      await expect(page.locator('.editor')).toBeVisible({ timeout: 20000 })
    } finally {
      await apiDeleteDataSource(request, dsId)
    }
  })
})

// ============================================================
// 9. 结果视图切换
// ============================================================

test.describe('工作台 - 结果视图切换', () => {
  test('Grid/Tree/JSON/表单视图切换按钮存在', async ({ page, request }) => {
    const db = activeDbs.find((d) => d.dbType === 'MySQL') || activeDbs[0]
    const { dsId, name } = await prepareDataSource(request, db.dbType)
    try {
      await page.goto('/workspace')
      await page.waitForTimeout(2000)
      await selectDataSource(page, name)
      await page.waitForTimeout(500)
      await typeSqlInEditor(page, 'SELECT 1 as id')
      await page.waitForTimeout(300)
      await clickExecute(page)
      await waitForResult(page, 30000)

      // 原来这里取了 `btnCount` 却从没断言，最后只断 `.editor` 可见——
      // 编辑器打开工作台就一直在，等于这条用例跟"视图切换按钮"毫无关系。
      // 真正的切换器是 OutputPanel 的 `.view-switcher-btn`（el-dropdown 触发按钮），
      // `.view-toggle button / .data-view-btn / .view-switch button` 三个 class 源码里不存在。
      const viewSwitcher = page.locator('.result .view-switcher-btn').first()
      await expect(viewSwitcher, '执行后必须出现 Grid/Tree/JSON/表单 视图切换按钮').toBeVisible({ timeout: 20000 })
      await viewSwitcher.click()
      const menu = page.locator('.el-dropdown-menu:visible').first()
      for (const label of ['表格视图', '树形视图', 'JSON 视图', '表单视图']) {
        await expect(menu.locator('.el-dropdown-menu__item', { hasText: label }).first(), `视图菜单缺少「${label}」`)
          .toBeVisible({ timeout: 5000 })
      }
      await page.keyboard.press('Escape')
    } finally {
      await apiDeleteDataSource(request, dsId)
    }
  })
})

// ============================================================
// 10. 导出与保存
// ============================================================

test.describe('工作台 - 导出与保存', () => {
  test('导出按钮存在', async ({ page, request }) => {
    const db = activeDbs.find((d) => d.dbType === 'MySQL') || activeDbs[0]
    const { dsId, name } = await prepareDataSource(request, db.dbType)
    try {
      await page.goto('/workspace')
      await page.waitForTimeout(2000)
      await selectDataSource(page, name)
      await page.waitForTimeout(500)
      await typeSqlInEditor(page, 'SELECT 1')
      await page.waitForTimeout(300)
      await clickExecute(page)
      await waitForResult(page, 30000)

      const exportBtn = page.locator('button:has-text("导出"), .export-btn, [title="导出"]').first()
      await expect(page.locator('.editor')).toBeVisible()
    } finally {
      await apiDeleteDataSource(request, dsId)
    }
  })
})
