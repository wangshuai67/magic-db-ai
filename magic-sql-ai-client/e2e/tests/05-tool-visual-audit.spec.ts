import { test, expect, type Locator, type Page, type TestInfo } from '../fixtures/authenticated.fixture'
import { TOOL_CATALOG } from '../../src/tool-center/catalog'

type ThemeMode = 'dark' | 'light'

type ToolCase = {
  name: string
  title: string
  snapshot?: string
  expectedTexts?: string[]
}

const TEXT = {
  toolCenter: '\u5de5\u5177\u4e2d\u5fc3',
  pluginMarket: '\u63d2\u4ef6\u5e02\u573a',
  chooseDatasource: '\u9009\u62e9\u6570\u636e\u6e90',
  confirm: '\u786e\u5b9a',
  usageRecords: '\u4f7f\u7528\u8bb0\u5f55',
  schemaHistory: '\u7ed3\u6784\u53d8\u66f4\u8ffd\u8e2a',
  emptySchemaHistory: '\u6682\u65e0 DDL \u53d8\u66f4\u8bb0\u5f55',
  batchSql: 'SQL \u811a\u672c\u6267\u884c\u5668',
  moveUp: '\u4e0a\u79fb',
  moveDown: '\u4e0b\u79fb',
  remove: '\u5220\u9664',
  close: '\u5173\u95ed',
  executionStrategy: '\u6267\u884c\u7b56\u7565',
  errorStrategy: '\u9519\u8bef\u7b56\u7565',
  localTools: '\u672c\u5730\u5de5\u5177',
  onlineMarket: '\u5728\u7ebf\u5e02\u573a',
  install: '\u5b89\u88c5',
  disable: '\u505c\u7528',
  uninstall: '\u5378\u8f7d',
  unreleased: '\u672a\u53d1\u5e03',
}

const HOSTED_TOOLS: ToolCase[] = [
  { name: '\u7ed3\u6784\u5bf9\u6bd4', title: '\u7ed3\u6784\u5bf9\u6bd4', expectedTexts: ['\u6e90\u6570\u636e\u5e93', '\u76ee\u6807\u6570\u636e\u5e93'] },
  { name: '\u6570\u636e\u5907\u4efd\u4e0e\u6062\u590d', title: '\u6570\u636e\u5907\u4efd\u4e0e\u6062\u590d', expectedTexts: ['\u6570\u636e\u6e90', '\u8fde\u63a5'] },
  { name: '\u670d\u52a1\u5668\u76d1\u63a7', title: '\u670d\u52a1\u5668\u76d1\u63a7' },
  { name: '\u6570\u636e\u5b57\u5178', title: '\u6570\u636e\u5b57\u5178', snapshot: 'data-dictionary', expectedTexts: ['\u9009\u62e9\u6570\u636e\u6e90\u548c\u6570\u636e\u5e93\u4ee5\u751f\u6210\u6570\u636e\u5b57\u5178', '\u8fde\u63a5\u72b6\u6001'] },
  { name: 'SQL \u4ee3\u7801\u7247\u6bb5', title: 'SQL \u4ee3\u7801\u7247\u6bb5' },
  { name: '\u53ef\u89c6\u5316\u6267\u884c\u8ba1\u5212', title: '\u53ef\u89c6\u5316\u6267\u884c\u8ba1\u5212', expectedTexts: ['SQL'] },
  { name: '\u6570\u636e\u751f\u6210\u5668', title: '\u6570\u636e\u751f\u6210\u5668', snapshot: 'data-generator', expectedTexts: ['\u5217\u751f\u6210\u89c4\u5219', '\u9884\u89c8\u6570\u636e'] },
  { name: '\u5927\u6570\u636e\u5bfc\u51fa', title: '\u5927\u6570\u636e\u5bfc\u51fa', snapshot: 'big-data-export', expectedTexts: ['\u5bfc\u51fa SQL'] },
  { name: '\u5bfc\u51fa\u4efb\u52a1', title: '\u5bfc\u51fa\u4efb\u52a1', expectedTexts: ['\u4efb\u52a1\u72b6\u6001'] },
  { name: '\u8fc1\u79fb\u517c\u5bb9\u6027\u8bc4\u4f30', title: '\u8fc1\u79fb\u517c\u5bb9\u6027\u8bc4\u4f30', expectedTexts: ['\u76ee\u6807\u6570\u636e\u5e93', '\u5f00\u59cb\u8bc4\u4f30'] },
  { name: '\u8fc1\u79fb\u6267\u884c\u5411\u5bfc', title: '\u8fc1\u79fb\u6267\u884c\u5411\u5bfc', expectedTexts: ['\u9009\u62e9\u6570\u636e\u6e90', '\u6267\u884c\u8fc1\u79fb'] },
  { name: '\u8fc1\u79fb\u4e00\u81f4\u6027\u6821\u9a8c', title: '\u8fc1\u79fb\u4e00\u81f4\u6027\u6821\u9a8c', expectedTexts: ['\u76ee\u6807\u6570\u636e\u5e93', '\u5f00\u59cb\u6821\u9a8c'] },
  { name: 'SQL\u517c\u5bb9\u6027\u6539\u5199', title: 'SQL\u517c\u5bb9\u6027\u6539\u5199', expectedTexts: ['\u6e90 SQL', '\u5f00\u59cb\u6539\u5199'] },
]

const CONNECTED_TOOLS: ToolCase[] = [
  { name: '\u6570\u636e\u540c\u6b65', title: '\u6570\u636e\u540c\u6b65', expectedTexts: ['\u6e90\u6570\u636e\u6e90', '\u76ee\u6807\u6570\u636e\u6e90'] },
  { name: '\u6570\u636e\u5bf9\u6bd4', title: '\u6570\u636e\u5bf9\u6bd4', snapshot: 'data-compare', expectedTexts: ['\u6e90\u6570\u636e\u6e90', '\u76ee\u6807\u6570\u636e\u6e90'] },
  { name: '\u6570\u636e\u4f20\u8f93', title: '\u6570\u636e\u4f20\u8f93', expectedTexts: ['\u6e90\u6570\u636e\u6e90', '\u76ee\u6807\u6570\u636e\u6e90'] },
  { name: '\u6570\u636e\u8fc1\u79fb', title: '\u6570\u636e\u8fc1\u79fb' },
  { name: '\u6570\u636e\u5bfc\u5165', title: '\u6570\u636e\u5bfc\u5165', snapshot: 'data-import', expectedTexts: ['\u9009\u62e9\u6587\u4ef6', '\u62d6\u62fd\u6587\u4ef6\u5230\u6b64\u5904'] },
  { name: 'ER \u56fe', title: 'ER \u56fe', snapshot: 'er-diagram', expectedTexts: ['2 \u5f20\u8868', 'users', 'orders', '\u5bfc\u51fa PNG'] },
  { name: 'DDL \u5bfc\u51fa', title: 'DDL \u5bfc\u51fa', expectedTexts: ['\u6570\u636e\u6e90', '\u5bfc\u51fa SQL \u6587\u4ef6'] },
  { name: 'ER \u5efa\u6a21', title: 'ER \u5efa\u6a21', expectedTexts: ['2 \u5f20\u8868', 'users', 'orders', '\u5bfc\u51fa SVG', '\u70b9\u51fb\u753b\u5e03\u4e2d\u7684\u8868\u8282\u70b9'] },
  { name: 'SQL \u811a\u672c\u6267\u884c\u5668', title: 'SQL \u811a\u672c\u6267\u884c\u5668', snapshot: 'batch-sql', expectedTexts: ['\u6267\u884c\u7b56\u7565', '\u9519\u8bef\u7b56\u7565'] },
]

const AI_TOOLS: ToolCase[] = [
  { name: 'AI \u63a8\u8350\u540c\u6b65\u7b56\u7565', title: 'AI \u63a8\u8350\u540c\u6b65\u7b56\u7565' },
  { name: 'AI \u89e3\u91ca\u5dee\u5f02\u539f\u56e0', title: 'AI \u89e3\u91ca\u5dee\u5f02\u539f\u56e0' },
  { name: 'AI \u63a8\u65ad\u751f\u6210\u89c4\u5219', title: '\u6570\u636e\u751f\u6210\u5668', expectedTexts: ['\u5217\u751f\u6210\u89c4\u5219', '\u9884\u89c8\u6570\u636e'] },
]

const ROUTED_TOOLS = [
  { name: 'AI \u95ee\u6570', route: /\/ask-data$/, expectedTexts: ['Visual QA MySQL', 'qa_db', 'users', 'status', '\u5168\u90e8\u8868'] },
]

const EXPECTED_PAGE_TOOL_NAMES = TOOL_CATALOG
  .filter(tool => !tool.surfaces?.length || tool.surfaces.includes('page'))
  .map(tool => tool.name)
const EXPECTED_LAUNCHER_TOOL_NAMES = TOOL_CATALOG
  .filter(tool => !tool.surfaces?.length || tool.surfaces.includes('launcher'))
  .map(tool => tool.name)
const EXPECTED_UNRELEASED_LAUNCHER_TOOLS = TOOL_CATALOG
  .filter(tool => tool.status === 'dev' && (!tool.surfaces?.length || tool.surfaces.includes('launcher')))
  .map(tool => tool.name)
const AUDITED_PAGE_TOOL_NAMES = [
  ...HOSTED_TOOLS.map(tool => tool.name),
  ...CONNECTED_TOOLS.map(tool => tool.name),
  ...AI_TOOLS.map(tool => tool.name),
  ...ROUTED_TOOLS.map(tool => tool.name),
  TEXT.schemaHistory,
]

const datasource = {
  id: 1,
  name: 'Visual QA MySQL',
  dbType: 'MySQL',
  databaseName: 'qa_db',
  host: '127.0.0.1',
  port: 3306,
  username: 'qa',
  status: 1,
}

const localSession = {
  user: {
    id: 1,
    tenantId: 1,
    username: 'admin',
    displayName: '\u672c\u5730\u7ba1\u7406\u5458',
    email: 'local@magicdb',
    role: 'owner',
    hasPassword: false,
  },
  workspace: {
    id: 1,
    name: '\u672c\u5730\u5de5\u4f5c\u533a',
    type: 'local',
    memberCount: 1,
  },
}

const tableDetail = {
  tableName: 'users',
  tableComment: 'Visual QA users',
  columns: [
    { columnName: 'id', dataType: 'BIGINT', columnSize: 20, decimalDigits: 0, nullable: false, defaultValue: '', columnComment: 'ID', primaryKey: true, autoIncrement: true },
    { columnName: 'name', dataType: 'VARCHAR', columnSize: 120, decimalDigits: null, nullable: false, defaultValue: '', columnComment: 'Name', primaryKey: false, autoIncrement: false },
    { columnName: 'status', dataType: 'VARCHAR', columnSize: 24, decimalDigits: null, nullable: true, defaultValue: 'ACTIVE', columnComment: 'Status', primaryKey: false, autoIncrement: false },
  ],
  indices: [{ indexName: 'PRIMARY', unique: true, columnNames: ['id'] }],
  foreignKeys: [],
  checkConstraints: [],
  triggers: [],
}

function apiPayload(pathname: string) {
  const path = pathname.replace(/^\/api/, '')
  if (path === '/users/bootstrap') {
    return {
      initialized: true,
      hasPassword: false,
      username: localSession.user.username,
      displayName: localSession.user.displayName,
      workspace: localSession.workspace,
    }
  }
  if (path === '/users/me') return localSession
  if (path === '/datasource/list') return [datasource]
  if (path === '/metadata/databases') return ['qa_db']
  if (path === '/metadata/strategy') return 'CATALOG_ONLY'
  if (path === '/metadata/schemas') return ['public']
  if (path === '/metadata/tables') return ['users', 'orders']
  if (path === '/metadata/table-detail') return tableDetail
  if (path === '/metadata/views' || path === '/metadata/functions' || path === '/metadata/procedures' || path === '/metadata/triggers') return []
  if (path === '/backup/list') return []
  if (path === '/monitoring/status') {
    return { dbType: 'MySQL', host: '127.0.0.1', port: 3306, uptime: '1d', metrics: [] }
  }
  if (path === '/monitoring/process-list' || path === '/monitoring/slow-queries') return []
  if (path === '/monitoring/variables') return {}
  if (path === '/snippets' || path === '/snippets/categories') return []
  if (path === '/data-export/tasks') return { records: [], total: 0, page: 1, pageSize: 20 }
  if (path === '/tool-records') return { records: [], total: 0, page: 1, pageSize: 20 }
  if (path === '/plugins/market') {
    return [
      {
        pluginKey: 'data-quality',
        name: '\u6570\u636e\u8d28\u91cf\u5de1\u68c0',
        description: '\u68c0\u67e5\u7a7a\u503c\u3001\u91cd\u590d\u503c\u548c\u5f02\u5e38\u5206\u5e03',
        version: '1.2.0',
        author: 'MagicDB',
        category: '\u6570\u636e\u6cbb\u7406',
        iconName: 'check',
        installed: false,
      },
      {
        pluginKey: 'lineage-viewer',
        name: '\u6570\u636e\u8840\u7f18\u5206\u6790',
        description: '\u8ffd\u8e2a\u8868\u3001\u89c6\u56fe\u4e0e\u4efb\u52a1\u7684\u4e0a\u4e0b\u6e38\u5173\u7cfb',
        version: '2.0.1',
        author: 'MagicDB',
        category: '\u5143\u6570\u636e',
        iconName: 'connections',
        installed: true,
        installedPluginId: 7,
        installedStatus: 'ENABLED',
      },
    ]
  }
  if (path === '/plugins/tools/catalog') return []
  if (path === '/schema-change-ddl/history') return { records: [], total: 0, page: 1, pageSize: 20 }
  if (path.startsWith('/data-generator/tasks')) return { records: [], total: 0 }
  if (path === '/data-generator/infer-rules') return []
  if (path.startsWith('/sync-profile')) return []
  return []
}

async function mockToolWorkspace(page: Page, theme: ThemeMode) {
  await page.emulateMedia({ colorScheme: theme })
  await page.addInitScript((themeMode) => {
    localStorage.setItem('ui.themeMode', themeMode)
    sessionStorage.setItem('session.localUnlocked', '1')
  }, theme)

  await page.route('https://magic-db-official-site.pages.dev/release.json**', route => route.fulfill({
    status: 200,
    contentType: 'application/json; charset=utf-8',
    body: JSON.stringify({
      version: '0.0.0',
      versionLabel: '0.0.0',
      publishedAt: '2020-01-01T00:00:00.000Z',
      downloadUrl: 'https://example.invalid/magicdb.exe',
    }),
  }))

  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url())
    if (!url.pathname.startsWith('/api/')) {
      await route.continue()
      return
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json; charset=utf-8',
      body: JSON.stringify({ code: 200, message: 'ok', data: apiPayload(url.pathname) }),
    })
  })
}

async function expectThemeApplied(page: Page, theme: ThemeMode) {
  await expect.poll(
    () => page.evaluate(() => ({
      attribute: document.documentElement.getAttribute('data-theme'),
      stored: localStorage.getItem('ui.themeMode'),
    })),
    { message: `Expected the ${theme} theme to be fully applied before visual assertions` },
  ).toEqual({ attribute: theme, stored: theme })
}

async function openToolsPage(page: Page, theme: ThemeMode) {
  await page.goto('/tools')
  await expect(page.getByRole('heading', { name: TEXT.toolCenter })).toBeVisible()
  await expect(page.locator('.tools-page .tool-card').first()).toBeVisible()
  await expectThemeApplied(page, theme)
}

function toolCard(page: Page, name: string) {
  return page.locator('.tools-page .tool-card').filter({ hasText: name }).first()
}

async function findVisibleDialog(page: Page, title: string, timeout = 5000) {
  const dialog = page.locator('.el-dialog:visible').filter({ hasText: title }).last()
  await dialog.waitFor({ state: 'visible', timeout })
  return dialog
}

async function closeDialog(dialog: Locator) {
  const close = dialog.locator('.el-dialog__headerbtn').first()
  await expect(close, 'dialog close button should be available').toBeVisible({ timeout: 5000 })
  await close.click({ force: true })
  await expect(dialog).toBeHidden({ timeout: 5000 })
}

async function chooseConnection(
  page: Page,
  toolName: string,
  auditSelector?: (selectorDialog: Locator) => Promise<void>,
) {
  const selectorDialog = await findVisibleDialog(page, `${TEXT.chooseDatasource} \u2014 ${toolName}`)
  const selects = selectorDialog.locator('.el-select')
  await expect(selects).toHaveCount(2)

  await selects.nth(0).click()
  await page.locator('.el-select-dropdown:visible .el-select-dropdown__item').filter({ hasText: 'Visual QA MySQL' }).click()

  await expect(selects.nth(1)).not.toHaveClass(/is-disabled/)
  await selects.nth(1).click()
  await page.locator('.el-select-dropdown:visible .el-select-dropdown__item').filter({ hasText: 'qa_db' }).click()
  if (auditSelector) await auditSelector(selectorDialog)
  await selectorDialog.getByRole('button', { name: TEXT.confirm, exact: true }).click()
  await selectorDialog.waitFor({ state: 'hidden', timeout: 5000 })
}

async function waitForStableSurface(page: Page, surface: Locator) {
  await page.evaluate(async () => { await document.fonts.ready })
  await expect(page.locator('.el-loading-mask:visible'), 'loading overlays should finish before visual assertions').toHaveCount(0)
  await expect.poll(async () => {
    const sample = async () => surface.evaluate(root => {
      const rect = root.getBoundingClientRect()
      const pendingImages = [...root.querySelectorAll<HTMLImageElement>('img')]
        .filter(image => !image.complete || image.naturalWidth === 0)
        .length
      return JSON.stringify({
        width: Math.round(rect.width * 10) / 10,
        height: Math.round(rect.height * 10) / 10,
        scrollWidth: root.scrollWidth,
        scrollHeight: root.scrollHeight,
        text: (root.textContent || '').replace(/\s+/g, ' ').trim(),
        pendingImages,
      })
    })
    const first = await sample()
    await page.waitForTimeout(120)
    return first === await sample()
  }, { message: 'visual surface should stop resizing and changing text before capture' }).toBe(true)
}

async function expectToolContent(dialog: Locator, tool: ToolCase) {
  await expect(dialog.locator('.el-dialog__header').first(), `${tool.name}: title should be visible in the dialog header`).toContainText(tool.title)
  for (const text of tool.expectedTexts || []) {
    await expect(dialog, `${tool.name}: expected content ${text}`).toContainText(text)
  }
}

async function openHostedTool(page: Page, tool: ToolCase) {
  await toolCard(page, tool.name).click()
  const dialog = await findVisibleDialog(page, tool.title)
  await expectToolContent(dialog, tool)
  await waitForStableSurface(page, dialog)
  return dialog
}

async function openConnectedTool(
  page: Page,
  tool: ToolCase,
  auditSelector?: (selectorDialog: Locator) => Promise<void>,
) {
  await toolCard(page, tool.name).click()
  await chooseConnection(page, tool.name, auditSelector)
  const dialog = await findVisibleDialog(page, tool.title, 10000)
  await expectToolContent(dialog, tool)
  await waitForStableSurface(page, dialog)
  return dialog
}

async function measureVisibleToolSurface(dialog: Locator) {
  return dialog.evaluate(root => {
    const isVisible = (element: Element) => {
      const node = element as HTMLElement
      const rect = node.getBoundingClientRect()
      const style = getComputedStyle(node)
      return rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' && style.display !== 'none'
    }
    const rect = root.getBoundingClientRect()
    const body = root.querySelector<HTMLElement>('.el-dialog__body')
    if (!body) throw new Error('Visible dialog has no body')
    const bodyRect = body.getBoundingClientRect()
    const directContent = [...body.children].filter(isVisible) as HTMLElement[]
    const contentRight = directContent.length ? Math.max(...directContent.map(node => node.getBoundingClientRect().right)) : bodyRect.right
    const contentLeft = directContent.length ? Math.min(...directContent.map(node => node.getBoundingClientRect().left)) : bodyRect.left

    const controls = [...root.querySelectorAll<HTMLElement>(
      '.el-input__wrapper, .el-select__wrapper, .el-input-number, .el-date-editor, .dlg-btn',
    )].filter(isVisible)
    const labels = [...root.querySelectorAll<HTMLElement>('.el-form-item__label')].filter(isVisible)
    const footer = root.querySelector<HTMLElement>('.el-dialog__footer')
    const footerRect = footer && isVisible(footer) ? footer.getBoundingClientRect() : null
    const scrollOwners = [...root.querySelectorAll<HTMLElement>('*')]
      .filter(isVisible)
      .filter(node => {
        const style = getComputedStyle(node)
        return /(auto|scroll)/.test(style.overflowY) && node.scrollHeight > node.clientHeight + 2
      })
      .map(node => node.className || node.tagName.toLowerCase())
      .slice(0, 12)

    const controlMetrics = controls
      .map(node => ({ name: node.className || node.tagName.toLowerCase(), height: node.getBoundingClientRect().height }))
      .sort((a, b) => a.height - b.height)
    const text = root.textContent || ''
    const bodyText = body.innerText.replace(/\s+/g, ' ').trim()
    return {
      dialogWidth: rect.width,
      dialogHeight: rect.height,
      bodyWidth: bodyRect.width,
      bodyHeight: bodyRect.height,
      bodyTextLength: bodyText.length,
      horizontalOverflow: Math.max(0, body.scrollWidth - body.clientWidth),
      contentOutsideBody: Math.max(0, bodyRect.left - contentLeft, contentRight - bodyRect.right),
      bodyOutsideDialog: Math.max(0, rect.left - bodyRect.left, bodyRect.right - rect.right, rect.top - bodyRect.top, bodyRect.bottom - rect.bottom),
      outsideViewport: Math.max(0, -rect.left, rect.right - innerWidth, -rect.top, rect.bottom - innerHeight),
      labelOverflow: labels.reduce((max, label) => Math.max(max, label.scrollWidth - label.clientWidth), 0),
      footerOutsideDialog: footerRect ? Math.max(0, rect.left - footerRect.left, footerRect.right - rect.right, footerRect.bottom - rect.bottom) : 0,
      minimumControlHeight: controlMetrics[0]?.height ?? null,
      minimumControl: controlMetrics[0] ?? null,
      controlCount: controls.length,
      scrollOwners,
      hasReplacementCharacter: text.includes('\ufffd'),
      hasMojibakeMarker: /\u951f\u65a4\u62f7|\u5a34\u5b2d\u762f|\u9422\u71b8\u579a|\u6fb6\u8fab\u89e6/.test(text),
    }
  })
}

function expectSurfaceContract(toolName: string, layout: Awaited<ReturnType<typeof measureVisibleToolSurface>>) {
  expect.soft(layout.dialogWidth, `${toolName}: dialog is too narrow`).toBeGreaterThanOrEqual(300)
  expect.soft(layout.dialogHeight, `${toolName}: dialog is too short`).toBeGreaterThanOrEqual(150)
  expect.soft(layout.bodyWidth, `${toolName}: dialog body is too narrow`).toBeGreaterThanOrEqual(240)
  expect.soft(layout.bodyHeight, `${toolName}: dialog body is too short`).toBeGreaterThanOrEqual(60)
  expect.soft(layout.bodyTextLength, `${toolName}: dialog body has no semantic content`).toBeGreaterThan(0)
  expect.soft(layout.outsideViewport, `${toolName}: dialog exceeds viewport`).toBeLessThanOrEqual(1)
  expect.soft(layout.horizontalOverflow, `${toolName}: dialog body has horizontal overflow`).toBeLessThanOrEqual(1)
  expect.soft(layout.contentOutsideBody, `${toolName}: content exceeds dialog body`).toBeLessThanOrEqual(2)
  expect.soft(layout.bodyOutsideDialog, `${toolName}: dialog body exceeds dialog bounds`).toBeLessThanOrEqual(1)
  expect.soft(layout.labelOverflow, `${toolName}: form label is clipped`).toBeLessThanOrEqual(1)
  expect.soft(layout.footerOutsideDialog, `${toolName}: footer exceeds dialog`).toBeLessThanOrEqual(1)
  expect.soft(layout.hasReplacementCharacter, `${toolName}: replacement character found`).toBe(false)
  expect.soft(layout.hasMojibakeMarker, `${toolName}: mojibake marker found`).toBe(false)
  if (layout.minimumControlHeight != null) {
    expect.soft(layout.minimumControlHeight, `${toolName}: control height is too small`).toBeGreaterThanOrEqual(28)
  }
}

async function attachAudit(testInfo: TestInfo, name: string, report: unknown) {
  await testInfo.attach(name, {
    body: Buffer.from(JSON.stringify(report, null, 2), 'utf8'),
    contentType: 'application/json',
  })
}

async function attachSurfaceScreenshot(testInfo: TestInfo, name: string, surface: Locator) {
  await waitForStableSurface(surface.page(), surface)
  await testInfo.attach(`${name}.png`, {
    body: await surface.screenshot({ animations: 'disabled' }),
    contentType: 'image/png',
  })
}

async function prepareBatchSqlAudit(dialog: Locator) {
  await dialog.locator('input[type="file"]').setInputFiles([
    { name: '01-create.sql', mimeType: 'text/plain', buffer: Buffer.from('CREATE TABLE visual_a(id INT);', 'utf8') },
    { name: '02-insert.sql', mimeType: 'text/plain', buffer: Buffer.from('INSERT INTO visual_a VALUES (1);', 'utf8') },
  ])
  await expect(dialog.getByRole('button', { name: TEXT.moveUp, exact: true }).first()).toBeVisible()
  await expect(dialog.getByRole('button', { name: TEXT.moveDown, exact: true }).first()).toBeVisible()
  await expect(dialog.getByRole('button', { name: TEXT.remove, exact: true }).first()).toBeVisible()
  await expect(dialog.getByRole('button', { name: TEXT.close, exact: true })).toBeVisible()
  await expect(dialog.locator('.script-strategy-form .el-form-item__label')).toHaveText([
    TEXT.executionStrategy,
    TEXT.errorStrategy,
  ])
}

function observePageErrors(page: Page) {
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', message => {
    if (message.type() === 'error') errors.push(message.text())
  })
  return errors
}

test.describe('Tool center full visual audit', () => {
  test.use({ storageState: { cookies: [], origins: [] } })

  for (const scenario of [
    { id: 'desktop-dark', width: 1387, height: 671, theme: 'dark' as ThemeMode },
    { id: 'compact-light', width: 720, height: 900, theme: 'light' as ThemeMode },
  ]) {
    test(`${scenario.id}: tools page grid and launcher`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width: scenario.width, height: scenario.height })
      await mockToolWorkspace(page, scenario.theme)
      const pageErrors = observePageErrors(page)
      await openToolsPage(page, scenario.theme)
      const toolsPage = page.locator('.tools-page')
      await waitForStableSurface(page, toolsPage)

      expect([...new Set(AUDITED_PAGE_TOOL_NAMES)].sort()).toEqual([...EXPECTED_PAGE_TOOL_NAMES].sort())

      const grid = await toolsPage.evaluate(root => {
        const cards = [...root.querySelectorAll<HTMLElement>('.tool-card')].filter(card => card.offsetParent !== null)
        const widths = cards.map(card => card.getBoundingClientRect().width)
        return {
          cardCount: cards.length,
          cardNames: cards.map(card => card.querySelector<HTMLElement>('.card-name__text')?.textContent?.trim() || ''),
          minCardWidth: widths.length ? Math.min(...widths) : 0,
          maxCardWidth: widths.length ? Math.max(...widths) : 0,
          horizontalOverflow: Math.max(0, document.documentElement.scrollWidth - innerWidth),
          hasReplacementCharacter: (root.textContent || '').includes('\ufffd'),
          hasMojibakeMarker: /\u951f\u65a4\u62f7|\u5a34\u5b2d\u762f|\u9422\u71b8\u579a|\u6fb6\u8fab\u89e6/.test(root.textContent || ''),
        }
      })
      expect.soft(grid.cardCount).toBe(EXPECTED_PAGE_TOOL_NAMES.length)
      expect.soft([...grid.cardNames].sort()).toEqual([...EXPECTED_PAGE_TOOL_NAMES].sort())
      expect.soft(grid.minCardWidth).toBeGreaterThanOrEqual(scenario.width <= 720 ? 600 : 250)
      expect.soft(grid.horizontalOverflow).toBeLessThanOrEqual(1)
      expect.soft(grid.hasReplacementCharacter).toBe(false)
      expect.soft(grid.hasMojibakeMarker).toBe(false)
      await expect(page).toHaveScreenshot(`${scenario.id}-tools-page.png`, {
        animations: 'disabled',
        caret: 'hide',
        threshold: 0.2,
        maxDiffPixelRatio: 0.005,
      })

      const routedLayouts: Record<string, unknown> = {}
      for (const routedTool of ROUTED_TOOLS) {
        await toolCard(page, routedTool.name).click()
        await expect(page).toHaveURL(routedTool.route)
        const routedSurface = page.locator('.ask-data-page')
        await expect(routedSurface.getByRole('heading', { name: routedTool.name })).toBeVisible()
        for (const text of routedTool.expectedTexts) await expect(routedSurface).toContainText(text)
        await waitForStableSurface(page, routedSurface)
        const routedLayout = await routedSurface.evaluate(root => ({
          width: root.getBoundingClientRect().width,
          horizontalOverflow: Math.max(0, document.documentElement.scrollWidth - innerWidth),
          outsideViewport: Math.max(0, -root.getBoundingClientRect().left, root.getBoundingClientRect().right - innerWidth),
        }))
        expect.soft(routedLayout.width, `${routedTool.name}: page is too narrow`).toBeGreaterThanOrEqual(scenario.width - 80)
        expect.soft(routedLayout.horizontalOverflow, `${routedTool.name}: page has horizontal overflow`).toBeLessThanOrEqual(1)
        expect.soft(routedLayout.outsideViewport, `${routedTool.name}: page exceeds viewport`).toBeLessThanOrEqual(1)
        routedLayouts[routedTool.name] = routedLayout
        await attachSurfaceScreenshot(testInfo, `${scenario.id}-${routedTool.name}`, routedSurface)
        await openToolsPage(page, scenario.theme)
      }

      await page.getByRole('button', { name: TEXT.pluginMarket, exact: true }).click()
      const launcher = await findVisibleDialog(page, TEXT.pluginMarket)
      await expectThemeApplied(page, scenario.theme)
      await waitForStableSurface(page, launcher)
      const launcherLayout = await measureVisibleToolSurface(launcher)
      expectSurfaceContract(TEXT.pluginMarket, launcherLayout)
      const launcherCardNames = await launcher.locator('.tool-card:visible .card-name__text').allTextContents()
      const launcherCardCount = launcherCardNames.length
      expect.soft(launcherCardCount).toBe(EXPECTED_LAUNCHER_TOOL_NAMES.length)
      expect.soft([...launcherCardNames].sort()).toEqual([...EXPECTED_LAUNCHER_TOOL_NAMES].sort())
      await expect(launcher).toHaveScreenshot(`${scenario.id}-launcher.png`, {
        animations: 'disabled',
        caret: 'hide',
        threshold: 0.2,
        maxDiffPixelRatio: 0.005,
      })

      await launcher.getByText(TEXT.onlineMarket, { exact: true }).click()
      const marketCards = launcher.locator('.market-card:visible')
      await expect(marketCards).toHaveCount(2)
      await expect(marketCards.nth(0)).toContainText('\u6570\u636e\u8d28\u91cf\u5de1\u68c0')
      await expect(marketCards.nth(0)).toContainText('1.2.0')
      await expect(marketCards.nth(1)).toContainText('\u6570\u636e\u8840\u7f18\u5206\u6790')
      await expect(marketCards.nth(1)).toContainText('2.0.1')
      const marketCardCount = await marketCards.count()
      await expect(launcher.getByRole('button', { name: TEXT.install, exact: true })).toHaveCount(1)
      await expect(launcher.getByRole('button', { name: TEXT.disable, exact: true })).toHaveCount(1)
      await expect(launcher.getByRole('button', { name: TEXT.uninstall, exact: true })).toHaveCount(1)
      await waitForStableSurface(page, launcher)
      const marketLayout = await measureVisibleToolSurface(launcher)
      expectSurfaceContract(`${TEXT.pluginMarket}-${TEXT.onlineMarket}`, marketLayout)
      await attachSurfaceScreenshot(testInfo, `${scenario.id}-online-market`, launcher)
      await expect(launcher).toHaveScreenshot(`${scenario.id}-online-market.png`, {
        animations: 'disabled',
        caret: 'hide',
        threshold: 0.2,
        maxDiffPixelRatio: 0.005,
      })

      await launcher.getByText(TEXT.localTools, { exact: true }).click()
      await expect(launcher.locator('.tool-card:visible')).toHaveCount(EXPECTED_LAUNCHER_TOOL_NAMES.length)
      for (const toolName of EXPECTED_UNRELEASED_LAUNCHER_TOOLS) {
        const urlBeforeClick = page.url()
        await launcher.locator('.tool-card:visible').filter({ hasText: toolName }).click()
        await expect(page).toHaveURL(urlBeforeClick)
        await expect(launcher).toBeVisible()
        await expect(page.locator('.el-dialog:visible')).toHaveCount(1)
        await expect(page.locator('.el-message:visible').filter({ hasText: `${toolName} ${TEXT.unreleased}` }).last()).toBeVisible()
      }
      await expect(page.locator('.el-message:visible')).toHaveCount(0)

      await attachSurfaceScreenshot(testInfo, `${scenario.id}-tools-page`, toolsPage)
      await attachSurfaceScreenshot(testInfo, `${scenario.id}-launcher`, launcher)
      await closeDialog(launcher)

      await toolCard(page, TEXT.schemaHistory).click()
      await expect(page).toHaveURL(/\/schema-change-history$/)
      const schemaHistorySurface = page.locator('.schema-change-history')
      await expect(schemaHistorySurface).toBeVisible()
      await expect(schemaHistorySurface.locator('.scope-alert')).toContainText('DDL')
      await expect(schemaHistorySurface).toContainText(TEXT.emptySchemaHistory)
      await waitForStableSurface(page, schemaHistorySurface)
      const schemaHistoryLayout = await schemaHistorySurface.evaluate(root => ({
        width: root.getBoundingClientRect().width,
        horizontalOverflow: Math.max(0, document.documentElement.scrollWidth - innerWidth),
        contentOutsideViewport: Math.max(0, root.getBoundingClientRect().right - innerWidth, -root.getBoundingClientRect().left),
        hasReplacementCharacter: (root.textContent || '').includes('\ufffd'),
        hasMojibakeMarker: /\u951f\u65a4\u62f7|\u5a34\u5b2d\u762f|\u9422\u71b8\u579a|\u6fb6\u8fab\u89e6/.test(root.textContent || ''),
      }))
      expect.soft(schemaHistoryLayout.width, `${TEXT.schemaHistory}: page content is too narrow`).toBeGreaterThanOrEqual(scenario.width - 80)
      expect.soft(schemaHistoryLayout.horizontalOverflow, `${TEXT.schemaHistory}: page has horizontal overflow`).toBeLessThanOrEqual(1)
      expect.soft(schemaHistoryLayout.contentOutsideViewport, `${TEXT.schemaHistory}: content exceeds viewport`).toBeLessThanOrEqual(1)
      expect.soft(schemaHistoryLayout.hasReplacementCharacter, `${TEXT.schemaHistory}: replacement character found`).toBe(false)
      expect.soft(schemaHistoryLayout.hasMojibakeMarker, `${TEXT.schemaHistory}: mojibake marker found`).toBe(false)
      await attachSurfaceScreenshot(testInfo, `${scenario.id}-schema-change-history`, schemaHistorySurface)
      await expect(page).toHaveScreenshot(`${scenario.id}-schema-change-history.png`, {
        animations: 'disabled',
        caret: 'hide',
        threshold: 0.2,
        maxDiffPixelRatio: 0.005,
      })

      expect(pageErrors, `${scenario.id}: browser errors`).toEqual([])
      await attachAudit(testInfo, `${scenario.id}-grid-launcher.json`, {
        grid,
        launcherLayout,
        launcherCardCount,
        launcherCardNames,
        marketLayout,
        marketCardCount,
        routedLayouts,
        schemaHistoryLayout,
        pageErrors,
      })
    })

    test(`${scenario.id}: all hosted tools`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width: scenario.width, height: scenario.height })
      await mockToolWorkspace(page, scenario.theme)
      const pageErrors = observePageErrors(page)
      await openToolsPage(page, scenario.theme)
      const report: Record<string, unknown> = {}

      for (const tool of HOSTED_TOOLS) {
        await test.step(tool.name, async () => {
          const dialog = await openHostedTool(page, tool)
          const layout = await measureVisibleToolSurface(dialog)
          report[tool.name] = layout
          console.info('[tool-audit][hosted]', scenario.id, tool.name, JSON.stringify(layout))
          expectSurfaceContract(tool.name, layout)
          await attachSurfaceScreenshot(testInfo, `${scenario.id}-hosted-${tool.name}`, dialog)
          if (tool.snapshot) {
            await expect(dialog).toHaveScreenshot(`${scenario.id}-${tool.snapshot}.png`, {
              animations: 'disabled',
              caret: 'hide',
              threshold: 0.2,
              maxDiffPixelRatio: 0.005,
            })
          }
          await closeDialog(dialog)
        })
      }

      await page.getByRole('button', { name: TEXT.usageRecords, exact: true }).click()
      const records = await findVisibleDialog(page, '\u5de5\u5177\u4f7f\u7528\u8bb0\u5f55')
      await expect(records).toContainText('\u5de5\u5177\u7c7b\u578b')
      await expect(records).toContainText('\u6e05\u7a7a\u8bb0\u5f55')
      await expect(records).toContainText('\u6570\u636e\u5e93')
      await waitForStableSurface(page, records)
      const recordsLayout = await measureVisibleToolSurface(records)
      report[TEXT.usageRecords] = recordsLayout
      expectSurfaceContract(TEXT.usageRecords, recordsLayout)
      await attachSurfaceScreenshot(testInfo, `${scenario.id}-usage-records`, records)
      await expect(records).toHaveScreenshot(`${scenario.id}-usage-records.png`, {
        animations: 'disabled',
        caret: 'hide',
        threshold: 0.2,
        maxDiffPixelRatio: 0.005,
      })
      await closeDialog(records)

      expect(pageErrors, `${scenario.id}: hosted tools browser errors`).toEqual([])
      report.pageErrors = pageErrors
      await attachAudit(testInfo, `${scenario.id}-hosted-tools.json`, report)
    })

    test(`${scenario.id}: all connection-context tools`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width: scenario.width, height: scenario.height })
      await mockToolWorkspace(page, scenario.theme)
      const pageErrors = observePageErrors(page)
      await openToolsPage(page, scenario.theme)
      const report: Record<string, unknown> = {}
      let selectorAudited = false

      for (const tool of CONNECTED_TOOLS) {
        await test.step(tool.name, async () => {
          const dialog = await openConnectedTool(page, tool, selectorAudited ? undefined : async selectorDialog => {
            await expect(selectorDialog).toContainText('Visual QA MySQL')
            await expect(selectorDialog).toContainText('qa_db')
            await waitForStableSurface(page, selectorDialog)
            const selectorLayout = await measureVisibleToolSurface(selectorDialog)
            report[`${TEXT.chooseDatasource} \u2014 ${tool.name}`] = selectorLayout
            expectSurfaceContract(`${TEXT.chooseDatasource} \u2014 ${tool.name}`, selectorLayout)
            await attachSurfaceScreenshot(testInfo, `${scenario.id}-connection-selector`, selectorDialog)
            await expect(selectorDialog).toHaveScreenshot(`${scenario.id}-connection-selector.png`, {
              animations: 'disabled',
              caret: 'hide',
              threshold: 0.2,
              maxDiffPixelRatio: 0.005,
            })
            selectorAudited = true
          })
          if (tool.name === TEXT.batchSql) {
            await prepareBatchSqlAudit(dialog)
            await waitForStableSurface(page, dialog)
          }
          const layout = await measureVisibleToolSurface(dialog)
          report[tool.name] = layout
          console.info('[tool-audit][connected]', scenario.id, tool.name, JSON.stringify(layout))
          expectSurfaceContract(tool.name, layout)
          await attachSurfaceScreenshot(testInfo, `${scenario.id}-connected-${tool.name}`, dialog)
          if (tool.snapshot) {
            await expect(dialog).toHaveScreenshot(`${scenario.id}-${tool.snapshot}.png`, {
              animations: 'disabled',
              caret: 'hide',
              threshold: 0.2,
              maxDiffPixelRatio: 0.005,
            })
          }
          await closeDialog(dialog)
        })
      }

      expect(selectorAudited).toBe(true)
      expect(pageErrors, `${scenario.id}: connection tools browser errors`).toEqual([])
      report.pageErrors = pageErrors
      await attachAudit(testInfo, `${scenario.id}-connected-tools.json`, report)
    })
  }

  test('launch mapping: AI tools open a real surface', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1387, height: 671 })
    await mockToolWorkspace(page, 'dark')
    const pageErrors = observePageErrors(page)
    await openToolsPage(page, 'dark')
    const report: Record<string, unknown> = {}

    for (const tool of AI_TOOLS) {
      await test.step(tool.name, async () => {
        await toolCard(page, tool.name).click()
        const dialog = await findVisibleDialog(page, tool.title)
        await expectToolContent(dialog, tool)
        await waitForStableSurface(page, dialog)
        const layout = await measureVisibleToolSurface(dialog)
        report[tool.name] = layout
        expectSurfaceContract(tool.name, layout)
        await attachSurfaceScreenshot(testInfo, `launch-ai-${tool.name}`, dialog)
        await closeDialog(dialog)
      })
    }

    expect(pageErrors, 'AI tool launch browser errors').toEqual([])
    report.pageErrors = pageErrors
    await attachAudit(testInfo, 'launch-mapping.json', report)
  })
})
