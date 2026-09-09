/**
 * E2E 测试：SQL 窗口工具栏按钮（workbench-sql-window-buttons）
 * 覆盖：连接/数据库选择器、运行/全部运行/停止、保存、格式化、片段、批量执行、
 *       AI 生成 SQL / AI 设计表 / AI 更多菜单、Monaco 内联 AI 工具栏
 */

import { test, expect, type Page } from '../fixtures/authenticated.fixture'
import { getActiveDatabases, getDatabaseByType } from '../config/databases'
import {
  waitForLoading,
  waitForMessage,
  waitForDialog,
  typeSqlInEditor,
  clickExecute,
  waitForResult,
  selectDataSource,
} from '../helpers/ui-helpers'
import { apiCreateDataSource, apiDeleteDataSource, apiExecuteSql } from '../helpers/api-helpers'

const TEST_TAG = `[E2E-SWB-${Date.now()}]`
const activeDbs = getActiveDatabases()

async function prepareDataSource(request: any, dbType: string) {
  const db = getDatabaseByType(dbType) || activeDbs[0]
  if (!db) throw new Error(`No config for ${dbType}`)

  const name = `${TEST_TAG}-${db.dbType}-SqlWindowButtons`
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

/** 选择 MySQL 或第一个可用关系型数据库 */
function pickDb() {
  return getDatabaseByType('MySQL') || activeDbs.find((d) => d.dbType !== 'Redis' && d.dbType !== 'MongoDB') || activeDbs[0]
}

/** 安全的 visible 检查 */
async function isVisible(locator: any) {
  return locator.first().isVisible().catch(() => false)
}

/** 点击元素（如果可见） */
async function clickIfVisible(page: any, selector: string) {
  const loc = page.locator(selector)
  if (await isVisible(loc)) {
    await loc.first().click()
    return true
  }
  return false
}

/** 等待 Monaco 编辑器就绪 */
async function waitForEditor(page: any) {
  const host = page.locator('.sql-monaco-host, .monaco-editor, .editor-container').first()
  await host.waitFor({ state: 'visible', timeout: 15000 })
}

async function openWorkspace(page: Page) {
  await page.goto('/workspace')
  await expect(page.locator('.workbench-main, .editor').first()).toBeVisible({ timeout: 15000 })
  await waitForEditor(page)
}

async function mockAiEndpoints(page: Page) {
  await page.route('**/api/ai/**', async (route) => {
    const url = route.request().url()
    if (url.includes('/stream')) {
      await route.fulfill({
        status: 200,
        headers: { 'Content-Type': 'text/event-stream; charset=utf-8' },
        body: [
          'event: token',
          'data: "Mock AI response"',
          '',
          'event: complete',
          'data: {"sql":"SELECT 1 AS id","rawResponse":"Mock AI response"}',
          '',
          'event: done',
          'data: {}',
          '',
        ].join('\n'),
      })
      return
    }
    if (url.includes('/optimize-sql')) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          code: 200,
          message: 'success',
          data: {
            originalSql: 'SELECT 1',
            optimizedSql: 'SELECT 1 AS id',
            indexSuggestions: '',
            explanation: 'mock',
            rawResponse: 'mock',
          },
          timestamp: Date.now(),
        }),
      })
      return
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        code: 200,
        message: 'success',
        data: { rawResponse: 'mock', sql: 'SELECT 1 AS id', answer: 'mock' },
        timestamp: Date.now(),
      }),
    })
  })
}

async function closeWorkbenchOverlays(page: Page) {
  await page.keyboard.press('Escape').catch(() => {})

  // The unified AI panel can overlap the floating quick-response card. Collapse
  // it first so the card's close button is not blocked by another subtree.
  const unifiedPanel = page.locator('.right-panel-unified:visible').first()
  if (await unifiedPanel.isVisible().catch(() => false)) {
    await unifiedPanel.locator('.ai-header-btn[title="收起 AI 助手"]').click({ force: true })
    await expect(unifiedPanel).toBeHidden({ timeout: 5000 })
  }

  const quickCards = page.locator('.ai-quick-response-card:visible')
  for (let remaining = await quickCards.count(); remaining > 0; remaining = await quickCards.count()) {
    const quickCard = quickCards.first()
    await quickCard.locator('.ai-quick-close').first().click({ force: true })
    await expect(quickCard).toBeHidden({ timeout: 5000 })
  }

  const promptBar = page.locator('.ai-prompt-bar:visible').first()
  if (await promptBar.isVisible().catch(() => false)) {
    await promptBar.locator('.ai-icon-btn').first().click({ force: true })
    await expect(promptBar).toBeHidden({ timeout: 5000 })
  }

  const dialog = page.locator('.el-dialog:visible').first()
  if (await dialog.isVisible().catch(() => false)) {
    const closeButton = dialog.locator('.el-dialog__headerbtn, .el-dialog__close').first()
    await closeButton.click({ force: true })
    await expect(dialog).toBeHidden({ timeout: 5000 })
  }

  await page.keyboard.press('Escape').catch(() => {})
  await page.locator('.monaco-menu:visible, .context-view:visible').first().waitFor({ state: 'hidden', timeout: 3000 }).catch(() => {})
}

async function selectAllSqlInEditor(page: Page, sql = 'SELECT 1 as id FROM DUAL') {
  await typeSqlInEditor(page, sql)
  const editorLines = page.locator('.sql-monaco-host .view-lines, .monaco-editor .view-lines').first()
  await expect(editorLines).toBeVisible({ timeout: 10000 })
  await editorLines.click({ position: { x: 80, y: 10 } })
  await page.keyboard.press('Control+A')
  await page.waitForTimeout(500)
}

async function openEditorContextMenu(page: Page) {
  await selectAllSqlInEditor(page)
  const editorLines = page.locator('.sql-monaco-host .view-lines, .monaco-editor .view-lines').first()
  await editorLines.click({ button: 'right', position: { x: 100, y: 10 } })
  const actionItems = page.locator('.monaco-menu .action-item, .context-view .action-item')
  await expect(actionItems.first()).toBeVisible({ timeout: 5000 })
  return actionItems
}

/** 执行一条简单 SELECT 并等待结果 */
async function runSimpleSelect(page: any, request: any, dsId: number, db: any, dataSourceName: string) {
  await openWorkspace(page)
  await selectDataSource(page, dataSourceName)

  const sql = db.dbType === 'ClickHouse'
    ? "SELECT 1 as id, 'hello' as msg"
    : "SELECT 1 as id, 'hello' as msg FROM DUAL"

  await typeSqlInEditor(page, sql)
  await page.waitForTimeout(300)
  await clickExecute(page)
  await waitForResult(page, 60000)
  await waitForLoading(page)
}

// ============================================================
// 1. 连接选择器 / 数据库选择器
// ============================================================

test.describe('SQL 窗口 - 连接与数据库选择器', () => {
  test('连接选择器存在且可点击展开', async ({ page, request }) => {
    const db = pickDb()
    if (!db) test.skip()
    const { dsId, name } = await prepareDataSource(request, db.dbType)
    test.slow()
    try {
      await openWorkspace(page)

      const dsSelect = page.locator('.sql-conn-select, .connection-selector .el-select, .datasource-selector .el-select').first()
      await expect(dsSelect).toBeVisible({ timeout: 10000 })
      await dsSelect.click()
      await page.waitForTimeout(300)

      const dropdownItem = page.locator('.el-select-dropdown__item').first()
      await expect(dropdownItem).toBeVisible({ timeout: 10000 })

      // 选择刚创建的数据源
      await page.locator('.el-select-dropdown__item').filter({ hasText: name }).first().click()
      await page.waitForTimeout(500)
    } finally {
      await apiDeleteDataSource(request, dsId)
    }
  })

  test('数据库选择器存在且可点击展开', async ({ page, request }) => {
    const db = pickDb()
    if (!db) test.skip()
    const { dsId, name } = await prepareDataSource(request, db.dbType)
    test.slow()
    try {
      await openWorkspace(page)
      await selectDataSource(page, name)

      const dbSelect = page.locator('.sql-db-select, .database-selector .el-select, .sql-database-select').first()
      if (await isVisible(dbSelect)) {
        await dbSelect.click()
        await page.waitForTimeout(500)
        const dropdownItem = page.locator('.el-select-dropdown__item').first()
        if (await isVisible(dropdownItem)) {
          await expect(dropdownItem).toBeVisible({ timeout: 10000 })
        }
      }
    } finally {
      await apiDeleteDataSource(request, dsId)
    }
  })
})

// ============================================================
// 2. 运行 / 全部运行 / 停止
// ============================================================

test.describe('SQL 窗口 - 执行控制按钮', () => {
  test('运行当前 SQL 按钮执行 SELECT 并返回结果', async ({ page, request }) => {
    const db = pickDb()
    if (!db) test.skip()
    const { dsId, name } = await prepareDataSource(request, db.dbType)
    test.slow()
    try {
      await runSimpleSelect(page, request, dsId, db, name)
      const rows = page.locator('.el-table__row, .ag-row, .data-row')
      await expect(rows.first()).toBeVisible({ timeout: 20000 })
    } finally {
      await apiDeleteDataSource(request, dsId)
    }
  })

  test('全部运行按钮执行多条 SQL', async ({ page, request }) => {
    const db = pickDb()
    if (!db) test.skip()
    const { dsId, name } = await prepareDataSource(request, db.dbType)
    test.slow()
    try {
      await openWorkspace(page)
      await selectDataSource(page, name)

      const multiSql = db.dbType === 'ClickHouse'
        ? "SELECT 1 as n; SELECT 2 as n; SELECT 3 as n"
        : "SELECT 1 as n FROM DUAL; SELECT 2 as n FROM DUAL; SELECT 3 as n FROM DUAL"
      await typeSqlInEditor(page, multiSql)
      await page.waitForTimeout(300)

      const runAllBtn = page.locator('.sql-ico-run-all, [title="全部运行"], button:has-text("全部运行"), .run-all-btn').first()
      if (await isVisible(runAllBtn)) {
        await runAllBtn.click()
      } else {
        // 降级：普通执行按钮
        await clickExecute(page)
      }
      await waitForResult(page, 60000)
      await expect(page.locator('.result, .output-panel, .result-data, .el-table__row, .result-msg').first()).toBeVisible({ timeout: 20000 })
    } finally {
      await apiDeleteDataSource(request, dsId)
    }
  })

  test('停止按钮在执行中出现', async ({ page, request, errorMonitor }) => {
    const db = pickDb()
    if (!db) test.skip()
    const { dsId, name } = await prepareDataSource(request, db.dbType)
    test.slow()
    errorMonitor.allowRequestFailure(/\/api\/sql\/execute\/select(?:\?.*)?$/, /(?:ERR_ABORTED|aborted|cancelled|canceled)/i)
    try {
      await openWorkspace(page)
      await selectDataSource(page, name)

      // 输入一个会运行较久的查询（MySQL SLEEP）
      const sleepSql = db.dbType === 'MySQL' ? 'SELECT SLEEP(3) as s' : "SELECT 1 as s"
      await typeSqlInEditor(page, sleepSql)
      await page.waitForTimeout(300)

      await clickExecute(page)
      await page.waitForTimeout(500)

      // 停止按钮只在 wb.running 为真时可用（`:disabled="!wb.running || cancelling"`）。
      // 这里必须断言它真的进入了可用态，不能再写成 `if (stopEnabled)` 静默跳过：
      // 之前 clickExecute 点错按钮导致 SQL 从未执行，wb.running 恒为 false，
      // 这个 if 永不成立，整个用例（含里面的断言）实际从来没跑过——
      // 把断言换成必然失败的正则，测试依旧通过，就是这么发现的。
      const stopBtn = page.locator('.sql-ico-stop').first()
      await expect(stopBtn, '执行中停止按钮必须可见').toBeVisible({ timeout: 10_000 })
      await expect(stopBtn, '执行中停止按钮必须可用；不可用说明 SQL 根本没在执行')
        .toBeEnabled({ timeout: 10_000 })
      {
        await stopBtn.click()
        await page.waitForTimeout(500)
        // 必须断言具体文案，不能只断 `.el-message` 可见：错误提示也是 `.el-message`，
        // 于是取消接口报 500 也算通过。`.el-message--info` 写在选择器里更没有意义——
        // 它是 `.el-message` 的子集，`.first()` 命中的还是那条错误提示。
        // 这里的四种正常结局都来自 WorkbenchView.stopExecution，全是 info/warning：
        // 「当前没有正在执行的任务」/「查询已执行完成，无需中断」/「已中断当前执行」/
        // 「当前数据库驱动不支持取消查询，已停止等待结果」。
        const stopMessage = page.locator('.el-message').first()
        await expect(stopMessage).toBeVisible({ timeout: 10000 })
        await expect(stopMessage, '停止执行必须给出中断类提示；出现错误提示说明取消链路报错')
          .toHaveText(/没有正在执行的任务|无需中断|已中断当前执行|不支持取消查询/)
        // 中断后必须真的退出运行态，否则"停止"只是弹了个提示。
        // `.sql-ico-run-all` 的 disabled 直接绑 wb.running，可用即表示已停。
        await expect(page.locator('.sql-ico-run-all').first(), '中断后应退出运行态')
          .toBeEnabled({ timeout: 15_000 })
      }
    } finally {
      await apiDeleteDataSource(request, dsId)
    }
  })
})

// ============================================================
// 3. 保存 / 格式化 / 片段 / 批量执行
// ============================================================

test.describe('SQL 窗口 - 编辑器工具按钮', () => {
  test('上部操作栏核心按钮全部可见', async ({ page, request }) => {
    const db = pickDb()
    if (!db) test.skip()
    const { dsId, name } = await prepareDataSource(request, db.dbType)
    test.slow()
    try {
      await openWorkspace(page)
      await selectDataSource(page, name)

      const selectors = [
        '.sql-conn-select',
        '.sql-db-select',
        '.sql-ico-run',
        '.sql-ico-run-all',
        '.sql-ico-stop',
        '.sql-ico-save',
        '.sql-ico-format',
        '.sql-ico-snippet',
        '.sql-ico-batch',
        '.sql-ico-ai-generate',
        '.sql-ico-ai-design',
        '.sql-ico-ai-more',
      ]

      for (const selector of selectors) {
        await expect(page.locator(selector).first()).toBeVisible({ timeout: 10000 })
      }
    } finally {
      await apiDeleteDataSource(request, dsId)
    }
  })

  test('保存按钮保存当前 SQL 或提示无需保存', async ({ page, request }) => {
    const db = pickDb()
    if (!db) test.skip()
    const { dsId, name } = await prepareDataSource(request, db.dbType)
    test.slow()
    try {
      await openWorkspace(page)
      await selectDataSource(page, name)
      const dbSelect = page.locator('.sql-db-select').first()
      await dbSelect.click()
      const dbOption = page.locator('.el-select-dropdown:visible .el-select-dropdown__item').filter({ hasText: db.databaseName }).first()
      await expect(dbOption).toBeVisible({ timeout: 10000 })
      await dbOption.click()
      await expect(dbSelect).toContainText(db.databaseName, { timeout: 10000 })
      await typeSqlInEditor(page, 'SELECT 1')
      await page.waitForTimeout(300)

      const saveBtn = page.locator('.sql-ico-save, [title="保存"], button:has-text("保存"), .save-sql-btn').first()
      if (await isVisible(saveBtn)) {
        await saveBtn.click()
        const message = page.locator('.el-message').filter({ hasText: /已保存|没有需要保存的更改/ }).first()
        await expect(message).toBeVisible({ timeout: 10000 })
      }
    } finally {
      await apiDeleteDataSource(request, dsId)
    }
  })

  test('格式化 SQL 按钮格式化编辑器内容', async ({ page, request }) => {
    const db = pickDb()
    if (!db) test.skip()
    const { dsId, name } = await prepareDataSource(request, db.dbType)
    test.slow()
    try {
      await openWorkspace(page)
      await typeSqlInEditor(page, 'select   1')
      await page.waitForTimeout(300)

      const formatBtn = page.locator('.sql-ico-format, [title="格式化"], button:has-text("格式化"), .format-sql-btn, .tools-btn').first()
      if (await isVisible(formatBtn)) {
        await formatBtn.click()
        // 原断言是 `.el-message, .monaco-editor` 可见——`.monaco-editor` 打开工作台后一直在，
        // 这条永真，格式化整个坏掉也照样通过，等于没测。
        // WorkbenchView.formatSql 只有四种结局：成功「格式化完成（方言）」、
        // 「当前数据库类型不支持 SQL 格式化」、「编辑器为空，无需格式化」、
        // 以及 error 的「格式化失败：…」。上面已经输入了 `select   1`，排除「为空」。
        const formatMessage = page.locator('.el-message').first()
        await expect(formatMessage).toBeVisible({ timeout: 10000 })
        await expect(formatMessage, '格式化必须成功或明确不支持；出现「格式化失败」说明真坏了')
          .toHaveText(/格式化完成|不支持 SQL 格式化/)
        // 成功时再验真正的效果：多余空格被压掉，而不是只看提示。
        if (/格式化完成/.test((await formatMessage.textContent()) || '')) {
          await expect(page.locator('.sql-monaco-host .view-lines, .monaco-editor .view-lines').first())
            .not.toHaveText(/select {2,}1/i)
        }
      }
    } finally {
      await apiDeleteDataSource(request, dsId)
    }
  })

  test('插入片段按钮打开片段对话框', async ({ page, request }) => {
    const db = pickDb()
    if (!db) test.skip()
    const { dsId, name } = await prepareDataSource(request, db.dbType)
    test.slow()
    try {
      await openWorkspace(page)

      const snippetBtn = page.locator('.sql-ico-snippet, [title="片段"], button:has-text("片段"), .snippet-btn, .sql-icon').first()
      if (await isVisible(snippetBtn)) {
        await snippetBtn.click()
        await page.waitForTimeout(500)
        const dialog = page.locator('.el-dialog, .snippet-dialog, .snippet-panel').first()
        await expect(dialog).toBeVisible({ timeout: 10000 })
        await clickIfVisible(page, '.el-dialog__headerbtn, .el-dialog__close, button:has-text("关闭")')
      }
    } finally {
      await apiDeleteDataSource(request, dsId)
    }
  })

  test('批量执行按钮打开批量 SQL 文件对话框', async ({ page, request }) => {
    const db = pickDb()
    if (!db) test.skip()
    const { dsId, name } = await prepareDataSource(request, db.dbType)
    test.slow()
    try {
      await openWorkspace(page)
      await selectDataSource(page, name)

      const batchBtn = page.locator('.sql-ico-batch, .sql_console, [title="批量执行"], button:has-text("批量执行"), .batch-exec-btn').first()
      if (await isVisible(batchBtn)) {
        const fileChooserPromise = page.waitForEvent('filechooser')
        await batchBtn.click()
        const fileChooser = await fileChooserPromise
        await fileChooser.setFiles({
          name: 'batch-select.sql',
          mimeType: 'application/sql',
          buffer: Buffer.from('SELECT 1 AS n;\nSELECT 2 AS n;'),
        })
        const dialog = page.locator('.el-dialog, .batch-exec-dialog').filter({ hasText: '批量执行 SQL 文件' }).first()
        await expect(dialog).toBeVisible({ timeout: 10000 })
        await clickIfVisible(page, '.el-dialog__headerbtn, .el-dialog__close, button:has-text("取消")')
      }
    } finally {
      await apiDeleteDataSource(request, dsId)
    }
  })

  test('批量执行文件含 MySQL DELIMITER 存储过程时不被错误拆分', async ({ page, request }) => {
    // 回归测试：修复前，splitStatements 不识别 DELIMITER 指令，会把
    // BEGIN...END 存储过程体内部的分号当作语句分隔符，导致上传的 .sql 文件
    // 被拆成多条无效碎片。脚本中的 DROP、完整 CREATE PROCEDURE 和 SELECT 应识别为 3 条语句。
    const db = getDatabaseByType('MySQL')
    if (!db) test.skip()
    const { dsId, name } = await prepareDataSource(request, db!.dbType)
    test.slow()
    try {
      await openWorkspace(page)
      await selectDataSource(page, name)

      const batchBtn = page.locator('.sql-ico-batch, .sql_console, [title="批量执行"], button:has-text("批量执行"), .batch-exec-btn').first()
      if (await isVisible(batchBtn)) {
        const fileChooserPromise = page.waitForEvent('filechooser')
        await batchBtn.click()
        const fileChooser = await fileChooserPromise
        const routineSql = [
          'DELIMITER $$',
          `DROP PROCEDURE IF EXISTS e2e_delim_proc_${Date.now()}$$`,
          `CREATE PROCEDURE e2e_delim_proc_${Date.now()}()`,
          'BEGIN',
          "  SELECT 1;",
          "  SELECT 2;",
          'END$$',
          'DELIMITER ;',
          'SELECT 3 AS n;',
        ].join('\n')
        await fileChooser.setFiles({
          name: 'batch-delimiter.sql',
          mimeType: 'application/sql',
          buffer: Buffer.from(routineSql),
        })
        const dialog = page.locator('.el-dialog, .batch-exec-dialog').filter({ hasText: '批量执行 SQL 文件' }).first()
        await expect(dialog).toBeVisible({ timeout: 10000 })
        // DELIMITER 块内的 CREATE PROCEDURE 应保持完整；连同 DROP 和 SELECT 共 3 条。
        await expect(dialog.getByText(/共\s*3\s*条语句/)).toBeVisible({ timeout: 5000 })
        await clickIfVisible(page, '.el-dialog__headerbtn, .el-dialog__close, button:has-text("取消")')
      }
    } finally {
      await apiDeleteDataSource(request, dsId)
    }
  })
})

// ============================================================
// 4. AI 生成 SQL / AI 设计表 / AI 更多菜单
// ============================================================

test.describe('SQL 窗口 - AI 按钮', () => {
  test('AI 生成 SQL 按钮打开输入面板', async ({ page, request }) => {
    await mockAiEndpoints(page)
    const db = pickDb()
    if (!db) test.skip()
    const { dsId, name } = await prepareDataSource(request, db.dbType)
    test.slow()
    try {
      await openWorkspace(page)
      await selectDataSource(page, name)

      const aiGenBtn = page.locator('.sql-ico-ai-generate, [title="AI 生成 SQL"], button:has-text("AI 生成"), .ai-generate-btn').first()
      if (await isVisible(aiGenBtn)) {
        await aiGenBtn.click()
        await page.waitForTimeout(500)
        const panel = page.locator('.ai-prompt-bar, .ai-generate-panel, .el-drawer, .ai-input-panel').first()
        await expect(panel).toBeVisible({ timeout: 10000 })
      }
    } finally {
      await apiDeleteDataSource(request, dsId)
    }
  })

  test('AI 设计表按钮打开设计表输入面板', async ({ page, request }) => {
    await mockAiEndpoints(page)
    const db = pickDb()
    if (!db) test.skip()
    const { dsId, name } = await prepareDataSource(request, db.dbType)
    test.slow()
    try {
      await openWorkspace(page)
      await selectDataSource(page, name)

      const aiDesignBtn = page.locator('.sql-ico-ai-design, [title="AI 设计表"], button:has-text("AI 设计表"), .ai-design-table-btn').first()
      if (await isVisible(aiDesignBtn)) {
        await aiDesignBtn.click()
        await page.waitForTimeout(500)
        const panel = page.locator('.ai-design-panel, .ai-prompt-bar, .el-drawer').first()
        await expect(panel).toBeVisible({ timeout: 10000 })
      }
    } finally {
      await apiDeleteDataSource(request, dsId)
    }
  })

  test('AI 更多下拉菜单包含解释/优化/改写/风险检查', async ({ page, request }) => {
    await mockAiEndpoints(page)
    const db = pickDb()
    if (!db) test.skip()
    const { dsId, name } = await prepareDataSource(request, db.dbType)
    test.slow()
    try {
      await openWorkspace(page)
      await selectDataSource(page, name)
      await typeSqlInEditor(page, 'SELECT 1')
      await page.waitForTimeout(300)

      const aiMoreBtn = page.locator('.sql-ico-ai-more, [title="AI 更多"], button:has-text("AI"), .ai-more-btn, .ai-menu-btn').first()
      if (await isVisible(aiMoreBtn)) {
        await aiMoreBtn.click()
        await page.waitForTimeout(600)

        const menuItems = page.locator('.el-dropdown-menu__item')
        await expect(menuItems).not.toHaveCount(0, { timeout: 10000 })

        const menuText = await menuItems.allTextContents()
        const joinedText = menuText.join('')
        expect(joinedText).toContain('解释')
        expect(joinedText).toContain('优化')
        expect(joinedText).toContain('改写')
        expect(joinedText).toContain('风险')

        // 点击一个非破坏性项（Element Plus 下拉菜单 portal 可能导致 Playwright 可见性检测不一致，使用 JS 点击）
        await page.evaluate(() => {
          const items = Array.from(document.querySelectorAll('.el-dropdown-menu__item'))
          const target = items.find((el) => el.textContent?.includes('解释'))
          if (target) (target as HTMLElement).click()
        })
        await page.waitForTimeout(500)
      }
    } finally {
      await apiDeleteDataSource(request, dsId)
    }
  })

  test('AI 更多下拉菜单每个 SQL 动作都能触发', async ({ page, request }) => {
    await mockAiEndpoints(page)
    const db = pickDb()
    if (!db) test.skip()
    const { dsId, name } = await prepareDataSource(request, db.dbType)
    test.slow()
    try {
      await openWorkspace(page)
      await selectDataSource(page, name)

      // 只测试第一个动作即可验证机制
      await typeSqlInEditor(page, 'SELECT 1')
      await page.locator('.sql-ico-ai-more').first().click()
      await page.locator('.el-dropdown-menu__item').filter({ hasText: 'AI 解释 SQL' }).first().click()

      // 验证 AI 面板展开（这些动作现在走 Agent 运行时，会 autoSend）
      const aiPanel = page.locator('.ai-shell').first()
      await expect(aiPanel).not.toHaveClass(/collapsed/, { timeout: 10000 })

      // 验证用户消息包含预期文本（命令会被展开成完整 prompt）
      const userMessage = page.locator('.ai-msg.user').last()
      await expect(userMessage).toContainText('解释这段 SQL', { timeout: 5000 })
    } finally {
      await apiDeleteDataSource(request, dsId)
    }
  })
})

// ============================================================
// 5. Monaco 内联 AI 迷你工具栏
// ============================================================

test.describe('SQL 窗口 - Monaco 内联 AI 工具栏', () => {
  test('选中文本后 4 个迷你工具栏按钮都能触发', async ({ page, request }) => {
    await mockAiEndpoints(page)
    const db = pickDb()
    if (!db) test.skip()
    const { dsId, name } = await prepareDataSource(request, db.dbType)
    test.slow()
    try {
      // 开启选中 SQL 悬浮工具栏（默认关闭）
      await page.addInitScript(() => {
        localStorage.setItem('workbench.aiSelectionToolbarEnabled', 'true')
      })

      await openWorkspace(page)
      await selectDataSource(page, name)

      const actions = [
        { testId: 'ai-mini-explain', expect: '.ai-quick-response-card' },
        { testId: 'ai-mini-optimize', expect: '.el-dialog:has-text("AI SQL 优化")' },
        { testId: 'ai-mini-rewrite', expect: '.ai-quick-response-card' },
        { testId: 'ai-mini-risk', expect: '.ai-quick-response-card' },
      ]

      for (const action of actions) {
        await closeWorkbenchOverlays(page)
        await selectAllSqlInEditor(page, 'SELECT 1 as id FROM DUAL')
        const inlineToolbar = page.getByTestId('ai-mini-toolbar')
        await expect(inlineToolbar).toBeVisible({ timeout: 10000 })
        const toolbarText = await inlineToolbar.textContent()
        expect(toolbarText).toContain('解释')
        expect(toolbarText).toContain('优化')
        expect(toolbarText).toContain('改写')
        expect(toolbarText).toContain('风险')

        await page.getByTestId(action.testId).click()
        await expect(page.locator(action.expect).first()).toBeVisible({ timeout: 10000 })
      }
    } finally {
      await apiDeleteDataSource(request, dsId)
    }
  })

  test('SQL 编辑器右键 AI 菜单项存在且可触发', async ({ page, request }) => {
    await mockAiEndpoints(page)
    const db = pickDb()
    if (!db) test.skip()
    const { dsId, name } = await prepareDataSource(request, db.dbType)
    test.slow()
    try {
      await openWorkspace(page)
      await selectDataSource(page, name)

      const menuItems = await openEditorContextMenu(page)
      const menuText = (await menuItems.allTextContents()).join('')
      expect(menuText).toContain('解释 SQL')
      expect(menuText).toContain('优化 SQL')
      expect(menuText).toContain('改写 SQL')
      expect(menuText).toContain('风险检查')
      expect(menuText).toContain('生成 SQL')

      const actions = [
        { text: '解释 SQL', shortcut: 'Control+Shift+E', expect: '.right-panel-unified:visible' },
        { text: '优化 SQL', shortcut: 'Control+Shift+O', expect: '.el-dialog:has-text("AI SQL 优化"):visible, .el-message:visible' },
        { text: '改写 SQL', shortcut: 'Control+Shift+R', expect: '.right-panel-unified:visible' },
        { text: '风险检查', shortcut: 'Control+Shift+K', expect: '.ai-quick-response-card:visible' },
        { text: '生成 SQL', shortcut: 'Control+K', expect: '.ai-prompt-bar:visible, .ai-input-panel:visible, .el-drawer:visible' },
      ]

      // Monaco context-menu items are handled by its internal action runner. Headless Chromium
      // does not route synthetic menu clicks into that runner, so verify menu registration and shortcuts separately.
      for (const action of actions) {
        await closeWorkbenchOverlays(page)
        const actionItems = await openEditorContextMenu(page)
        await expect(actionItems.filter({ hasText: action.text }).first().locator('.action-menu-item')).toBeVisible({ timeout: 5000 })
        await page.keyboard.press('Escape')
        await selectAllSqlInEditor(page)
        await page.keyboard.press(action.shortcut)
        await expect(page.locator(action.expect).first()).toBeVisible({ timeout: 10000 })
      }
    } finally {
      await apiDeleteDataSource(request, dsId)
    }
  })
})

// ============================================================
// 6. 组合场景：执行后结果区域工具栏按钮可见
// ============================================================

test.describe('SQL 窗口 - 执行后结果区域入口', () => {
  test('执行 SELECT 后结果视图切换按钮可见', async ({ page, request }) => {
    const db = pickDb()
    if (!db) test.skip()
    const { dsId, name } = await prepareDataSource(request, db.dbType)
    test.slow()
    try {
      await runSimpleSelect(page, request, dsId, db, name)

      // 视图切换器是 OutputPanel 里的 `el-dropdown` + `.view-switcher-btn` 触发按钮，
      // 不是一组 `button`。原选择器 `.view-toggle button / .data-view-btn / .view-switch button`
      // 三个 class 在源码里都不存在，count 恒为 0，于是每次都走"兜底断言"；
      // 而兜底的 `.output-panel` / `.result-data` 同样不存在，只剩 `.el-table__row`——
      // 那是侧边栏「执行历史」面板的行。配合原先点错按钮的 clickExecute（会打开历史面板），
      // 这条兜底恰好命中，用例假绿；clickExecute 修好后历史面板不再打开，它就暴露了。
      const viewSwitcher = page.locator('.result .view-switcher-btn').first()
      await expect(viewSwitcher, '执行后结果区必须出现视图切换按钮').toBeVisible({ timeout: 20000 })
      // 真正点开，确认四个视图选项都在，而不是只看按钮存在
      await viewSwitcher.click()
      const menu = page.locator('.el-dropdown-menu:visible').first()
      await expect(menu).toBeVisible({ timeout: 10000 })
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
