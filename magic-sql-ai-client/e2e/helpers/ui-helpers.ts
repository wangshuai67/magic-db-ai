/**
 * UI 辅助函数：封装通用的前端交互操作
 */

import { expect, Page, Locator } from '@playwright/test'

/** 本地管理员密码，通过环境变量提供 */
const LOCAL_PASSWORD = process.env.MAGIC_LOCAL_PASSWORD || ''

/**
 * 确保当前页面已完成本地账号认证。
 * 全局 setup 通常已经处理过登录，此函数作为单个测试的兜底。
 */
export async function ensureAuthenticated(page: Page, timeout = 15000): Promise<void> {

  // 等待页面稳定
  await page.waitForLoadState('domcontentloaded')

  // 通用解锁/登录：只要页面有密码输入框和提交按钮就尝试
  const passwordInput = page.locator('input[type="password"]').first()
  const isPasswordVisible = await passwordInput.isVisible().catch(() => false)
  if (isPasswordVisible) {
    if (!LOCAL_PASSWORD) {
      throw new Error('页面需要本地账号密码，但环境变量 MAGIC_LOCAL_PASSWORD 未设置')
    }
    await passwordInput.fill(LOCAL_PASSWORD)
    // 优先匹配"解锁"，再匹配其他提交按钮
    const submitBtn = page.locator('button:has-text("解锁"), button:has-text("进入"), button:has-text("登录"), button:has-text("确认"), button:has-text("完成")').first()
    if (await submitBtn.isVisible().catch(() => false)) {
      await submitBtn.click()
      await passwordInput.waitFor({ state: 'hidden', timeout })
      if (!/\/workspace/.test(page.url())) {
        await page.waitForURL(/\/workspace/, { timeout })
      }
    }
    return
  }

  // 设置本地账号（首次启动，可能没有密码框或密码框可选）
  const setupForm = page.locator('.local-auth-setup, .setup-form').first()
  if (await setupForm.isVisible().catch(() => false)) {
    const pwdInput = page.locator('input[type="password"]').first()
    if (await pwdInput.isVisible().catch(() => false) && LOCAL_PASSWORD) {
      await pwdInput.fill(LOCAL_PASSWORD)
      const confirmInput = page.locator('input[type="password"]').nth(1)
      if (await confirmInput.isVisible().catch(() => false)) {
        await confirmInput.fill(LOCAL_PASSWORD)
      }
    }
    await page.locator('button:has-text("进入"), button:has-text("完成"), button:has-text("确认")').first().click()
    await page.waitForURL(/\/workspace/, { timeout })
  }
}

/** 等待 Element Plus 消息提示 */
export async function waitForMessage(page: Page, text?: string, timeout = 10000) {
  const msg = page.locator('.el-message').first()
  if (text) {
    await page.waitForSelector(`.el-message:has-text("${text}")`, { timeout })
  } else {
    await msg.waitFor({ state: 'visible', timeout })
  }
  return msg
}

/** 等待 Element Plus 成功消息 */
export async function waitForSuccess(page: Page, text?: string, timeout = 10000) {
  const msg = page.locator('.el-message--success').first()
  if (text) {
    await page.waitForSelector(`.el-message--success:has-text("${text}")`, { timeout })
  } else {
    await msg.waitFor({ state: 'visible', timeout })
  }
  return msg
}

/** 等待 Element Plus 错误消息 */
export async function waitForError(page: Page, text?: string, timeout = 10000) {
  const msg = page.locator('.el-message--error').first()
  if (text) {
    await page.waitForSelector(`.el-message--error:has-text("${text}")`, { timeout })
  } else {
    await msg.waitFor({ state: 'visible', timeout })
  }
  return msg
}

/** 等待对话框/抽屉出现并返回 */
export async function waitForDialog(page: Page, timeout = 10000): Promise<Locator> {
  const dialog = page.locator('.el-dialog, .el-drawer, .el-overlay .el-dialog').first()
  await dialog.waitFor({ state: 'visible', timeout })
  return dialog
}

/** 等待对话框/抽屉消失 */
export async function waitForDialogClose(page: Page, timeout = 10000) {
  const dialog = page.locator('.el-dialog, .el-drawer').first()
  await dialog.waitFor({ state: 'hidden', timeout })
}

/** 在对话框中查找按钮 */
export function dialogButton(dialog: Locator, text: string): Locator {
  return dialog.locator(`button:has-text("${text}")`)
}

/** 等待表格加载完成（有行数据） */
export async function waitForTableRows(page: Page, minRows = 1, timeout = 15000) {
  await page.waitForFunction(
    (count) => document.querySelectorAll('.el-table__row').length >= count,
    minRows,
    { timeout }
  )
}

/** 获取表格所有行 */
export function getTableRows(page: Page): Locator {
  return page.locator('.el-table__row')
}

/**
 * 点击顶部导航菜单
 * 注意：工具/设置/执行历史/连接中心 点击后打开对话框，不是路由导航
 */
export async function clickNavMenu(page: Page, label: string) {
  const menuBtn = page.locator(`.menu-btn:has(.menu-label:has-text("${label}"))`).first()
  await menuBtn.click()
}

/** 判断菜单是否是对话框模式（不切换路由） */
const DIALOG_MENUS = ['工具', '设置', '执行历史', '连接中心']
export function isDialogMenu(label: string): boolean {
  return DIALOG_MENUS.includes(label)
}

/** 等待页面 URL 包含指定路径 */
export async function waitForUrl(page: Page, path: string, timeout = 10000) {
  await page.waitForURL(new RegExp(path.replace(/\//g, '\\/')), { timeout })
}

/** 等待 loading 消失 */
export async function waitForLoading(page: Page, timeout = 30000) {
  const loading = page.locator('.el-loading-mask')
  try {
    await loading.waitFor({ state: 'hidden', timeout })
  } catch {
    // loading 可能已经不存在
  }
}

/** 工作台：在新 Tab 中输入 SQL */
export async function openNewSqlTab(page: Page) {
  const newTabBtn = page.locator('.tab-bar .new-tab-btn, .tab-item:has-text("+")').first()
  if (await newTabBtn.isVisible().catch(() => false)) {
    await newTabBtn.click()
  }
}

/** 工作台：在编辑器中输入 SQL */
export async function typeSqlInEditor(page: Page, sql: string) {
  // 等待 Monaco Editor 挂载点出现
  const monacoHost = page.locator('.sql-monaco-host, .monaco-editor, .editor-container').first()
  await monacoHost.waitFor({ state: 'visible', timeout: 10000 })

  // 尝试通过 window.monaco 设置值
  const monacoSet = await page.evaluate((text) => {
    const monacoEditor = (window as any).monaco?.editor?.getEditors?.()[0]
    if (monacoEditor) {
      monacoEditor.setValue(text)
      return true
    }
    return false
  }, sql)

  if (!monacoSet) {
    // 回退：点击编辑器区域后键盘输入
    await monacoHost.click()
    await page.keyboard.press('Control+a')
    await page.keyboard.press('Delete')
    await page.keyboard.type(sql)
  }
}

/** 工作台：点击执行按钮 */
export async function clickExecute(page: Page) {
  // 只能用 `.sql-ico-run`，不能再带 `button:has-text("运行"/"执行")` 之类的兜底：
  // Playwright 的逗号选择器按 **DOM 顺序** 取 `.first()`，不是按选择器书写顺序。
  // 侧边栏那个「执行历史」按钮在 DOM 里排在运行按钮前面，也命中 `has-text("执行")`，
  // 于是 `.first()` 一直点的是「执行历史」——真正的 SQL 从来没执行过：
  // 探针实测点完只发出 `GET /api/sql/history/search`，没有任何 /api/sql/execute 请求，
  // 而历史面板渲染出 20 行（pageSize=20）刚好被 waitForResult 当成"有结果了"，
  // 于是 02-workspace 等用例全程假绿。
  // `.sql-ico-run` 与 `.sql-ico-run-all` 是两个不同的 class token，不会互相命中。
  const execBtn = page.locator('.sql-ico-run').first()
  await expect(execBtn, '运行按钮必须可见；找不到说明工具栏结构变了，不能静默跳过').toBeVisible({ timeout: 10000 })
  await expect(execBtn, '运行按钮必须可用').toBeEnabled({ timeout: 10000 })
  await execBtn.click()
}

/**
 * 工作台：等待执行结果
 *
 * 不能再等 `.el-table__row`：任何一张 el-table 的行都算，包括侧边栏「执行历史」面板
 * 那 20 行。配合原来点错按钮的 clickExecute，这条等待等于永真——SQL 没执行也通过。
 * 结果区是 AG Grid（`.ag-root`/`.ag-row`）或 `.output-panel` 内的结果，限定在结果区里等。
 */
export async function waitForResult(page: Page, timeout = 30000) {
  // 三种都是"真的执行完了"：网格出了数据行 / 空结果覆盖层 / 非查询语句的代码结果卡片。
  // 全部限定在 OutputPanel 的 `.result` 里，避免命中执行历史面板的 el-table。
  await page.waitForSelector(
    '.result .result-grid-wrap .ag-row, .result .result-grid-empty-overlay, .result .result-code-wrap',
    { timeout }
  )
  await waitForLoading(page)
}

/**
 * 选择数据源下拉框
 *
 * 原实现是 `if (await dsSelect.isVisible()) { ... }`：找不到选择器就静默什么都不做，
 * 后面的用例照常跑——在"没选连接"的状态下点运行，SQL 根本发不出去，却不会有人失败。
 * 全部 30 个调用点都在 `/workspace`（`.sql-conn-select` 必然存在），
 * 所以这里改成硬断言：选不上就是环境/UI 坏了，必须让用例红。
 */
export async function selectDataSource(page: Page, dataSourceName: string, timeout = 10000) {
  // 工作台使用 .sql-conn-select
  const dsSelect = page.locator('.sql-conn-select, .datasource-selector .el-select, .connection-selector .el-select, .datasource-select').first()
  await expect(dsSelect, '连接选择器必须可见；找不到说明页面没进工作台或结构变了').toBeVisible({ timeout })
  await dsSelect.click()
  const option = page.locator('.el-select-dropdown__item').filter({ hasText: dataSourceName }).first()
  await expect(option, `连接下拉里必须有「${dataSourceName}」；没有通常是它建在了另一个后端上（前端代理与 TEST_BASE_URL 不是同一个后端）`)
    .toBeVisible({ timeout })
  await option.click()
  // 确认选中真的生效：Element Plus 的 filterable select 内层 input 的 value 始终是空的，
  // 显示文本在外层包裹节点的 innerText 上，所以断包裹节点而不是 input。
  await expect(dsSelect, '点了下拉项但选择器没显示该连接，选中没生效').toContainText(dataSourceName, { timeout })
  await page.waitForTimeout(500)
}

/** 确认弹窗（Element Plus confirm） */
export async function clickConfirm(page: Page, confirmText = '确认') {
  const confirmBtn = page.locator('.el-message-box__btns button:has-text("确认"), .el-message-box__btns button:has-text("确定"), .el-message-box__btns button:has-text("' + confirmText + '")').first()
  if (await confirmBtn.isVisible().catch(() => false)) {
    await confirmBtn.click()
  }
}

/** 取消弹窗 */
export async function clickCancel(page: Page) {
  const cancelBtn = page.locator('.el-message-box__btns button:has-text("取消")').first()
  if (await cancelBtn.isVisible().catch(() => false)) {
    await cancelBtn.click()
  }
}

/** 打开连接中心并等待表格可见 */
export async function openConnectionCenter(page: Page) {
  await page.goto('/')
  await page.locator('.menu-btn:has(.menu-label:has-text("连接中心"))').first().waitFor({ state: 'visible', timeout: 10000 })
  await clickNavMenu(page, '连接中心')
  await page.locator('.connections-dialog .el-table').waitFor({ state: 'visible', timeout: 10000 })
}

/** 按名称定位连接表格行 */
export function findConnectionRow(page: Page, name: string): Locator {
  return page.locator('.el-table__row').filter({ hasText: name }).first()
}

/** 右键表格行打开上下文菜单，返回菜单 locator */
export async function openRowContextMenu(page: Page, row: Locator): Promise<Locator> {
  await row.click({ button: 'right' })
  const menu = page.locator('.conn-context-menu').first()
  await menu.waitFor({ state: 'visible', timeout: 5000 })
  return menu
}

/** 等待行内状态标签变为指定状态 */
export async function waitForStatusPill(row: Locator, status: string, timeout = 10000) {
  const pill = row.locator('.status-pill').first()
  await pill.waitFor({ state: 'visible', timeout })
  await expect(pill).toHaveAttribute('data-status', status, { timeout })
  return pill
}

/** 按 Escape 关闭对话框/菜单 */
export async function closeAllMenus(page: Page) {
  await page.keyboard.press('Escape')
  await page.waitForTimeout(200)
}
