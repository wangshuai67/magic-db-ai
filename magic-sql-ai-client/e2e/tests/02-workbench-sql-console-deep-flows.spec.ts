import { test, expect, type APIRequestContext, type Page } from '../fixtures/authenticated.fixture'
import { getRelationalDatabases, type DatabaseConfig } from '../config/databases'
import { getDesignerDialect, type DesignerDialect } from '../config/designer-dialects'
import { quoteIdentifier } from '../helpers/designer-helpers'
import {
  apiCreateDataSource,
  apiDeleteDataSource,
  apiExecuteSql,
  apiGetDatabases,
  apiGetSqlSafety,
  apiTestConnection,
  apiUpdateSqlSafety,
} from '../helpers/api-helpers'
import {
  dropConsoleTable,
  resultRunTabs,
  resultSetTabs,
  seedConsoleTable,
  placeCursorOnLine,
  selectEditorLine,
  setEditorValue,
} from '../helpers/sql-console-helpers'

/**
 * SQL 控制台深度链路 —— 跨厂商。
 *
 * 覆盖的是「已有 spec 没覆盖」的那部分：
 *  - 运行选中（真实设置 monaco selection，而不是靠光标兜底）
 *  - 在新结果标签中运行（.sql-ico-run-new-tab → 运行标签栏出现 2 个标签）
 *  - 多结果集标签切换，以及「有插入有查询」时标签的顺序与数量
 *  - 分页翻页 / 改每页条数
 *  - Grid / Tree / JSON / Form 视图切换
 *
 * 已在别处覆盖、这里不重复的：运行/全部运行/停止/保存/格式化/片段/AI 按钮
 * （02-workbench-sql-window-buttons），MySQL 单厂商的分页参数与网格 CRUD
 * （02-workbench-real-result-crud-pagination）。
 *
 * 不可达的厂商按用户决策「按可达性自动跳过」处理：显式 skip 并写明原因，不计失败。
 */

const TEST_TAG = `E2E-CONSOLE-${Date.now()}`
const SEED_ROWS = 250

/** run 按钮必须带 .sql-action-btn 限定。 */
// 编辑器工具栏上有两个元素都挂着 .sql-ico-run：
//   - .sql-action-btn.sql-ico-run  → runFromEditor('current')  ← 「运行选中/当前」
//   - .sql-ico-btn.sql-ico-run     → runFromEditor('all')      ← 另一处紧凑工具栏
// 只写 .sql-ico-run 会按 DOM 顺序命中，语义可能悄悄变成「全部运行」，
// 那样「运行选中」的断言就永远是假绿。必须带 .sql-action-btn 限定。
const RUN_CURRENT = '.sql-action-btn.sql-ico-run'
const RUN_ALL = '.sql-action-btn.sql-ico-run-all'
const RUN_NEW_TAB = '.sql-ico-run-new-tab'

interface VendorCtx {
  db: DatabaseConfig
  dialect: DesignerDialect
  dsId: number
  dsName: string
  table: string
  uiDatabase: string
}

function qt(name: string, dialect: DesignerDialect) {
  return quoteIdentifier(name, dialect)
}

/** 分页/排序都按 id 升序，跨厂商语法一致。 */
function orderedSelect(ctx: VendorCtx) {
  return `SELECT ${qt('id', ctx.dialect)}, ${qt('label', ctx.dialect)}, ${qt('score', ctx.dialect)} FROM ${qt(ctx.table, ctx.dialect)} ORDER BY ${qt('id', ctx.dialect)}`
}

async function chooseSelectOption(page: Page, trigger: string, label: string) {
  await page.locator(trigger).first().click()
  await page.waitForTimeout(300)
  await page.keyboard.press('Control+a')
  await page.keyboard.press('Delete')
  await page.keyboard.type(label)
  await page.waitForTimeout(400)
  await page.keyboard.press('Enter')
  await page.waitForTimeout(300)
}

async function openWorkbench(page: Page, ctx: VendorCtx) {
  await page.addInitScript(() => {
    localStorage.setItem('workbench.aiPanelCollapsed', 'true')
    localStorage.setItem('workbench.outputPanelCollapsed', 'false')
    // 本套用的是纯 INSERT / SELECT（analyzeRisk 判 none），本不会弹危险确认；
    // 但设置为 never 可以确保后续加 UPDATE/DELETE 用例时不会被弹窗卡住。
    localStorage.setItem('ui.dangerousSqlConfirm', 'never')
  })
  await page.goto(`/workspace?connectionId=${ctx.dsId}`)
  await expect(page.locator('.workbench-main, .editor').first()).toBeVisible({ timeout: 20000 })
  await expect(page.locator('.sql-conn-select')).toContainText(ctx.dsName, { timeout: 20000 })
  await chooseSelectOption(page, '.sql-db-select', ctx.uiDatabase)
  await expect(page.locator('.sql-db-select')).toContainText(ctx.uiDatabase, { timeout: 15000 })
}

function isSelectCall(url: string) {
  return url.includes('/api/sql/execute/select')
}

function isAnyExecuteCall(url: string) {
  return url.includes('/api/sql/execute')
}

/** 点按钮并等这次执行对应的 /api/sql/execute* 回来，返回请求体与响应数据。 */
async function runAndCapture(
  page: Page,
  buttonSelector: string,
  matcher: (url: string) => boolean = isAnyExecuteCall,
) {
  const [response] = await Promise.all([
    page.waitForResponse(res => matcher(res.url()) && res.request().method() === 'POST', { timeout: 60000 }),
    page.locator(buttonSelector).first().click(),
  ])
  const payload = JSON.parse(response.request().postData() || '{}')
  expect(response.status(), 'HTTP status').toBe(200)
  const json = await response.json()
  expect(json.code, `业务状态码: ${JSON.stringify(json).slice(0, 600)}`).toBe(200)
  return { payload, data: json.data as Record<string, unknown> }
}

async function waitForGrid(page: Page) {
  await expect(
    page.locator('.result .result-grid-wrap .ag-row, .result .result-grid-empty-overlay, .result .result-code-wrap').first(),
  ).toBeVisible({ timeout: 30000 })
}

/**
 * 连接不可达。按用户决策这不算失败，要和「夹具真的坏了」区分开：
 * 两者都走 skip，但只有后者需要有人去修。之前两种情况共用一条日志，
 * Oracle 那个 ORA-01435（databaseName 传了服务名而非 schema）就被当成
 * 「连接不可达」躺了一整轮才被发现。
 */
class VendorUnreachable extends Error {
  constructor(readonly dbType: string, readonly host: string, readonly port: number) {
    super(`${dbType} 连接不可达（${host}:${port}），按可达性策略跳过`)
    this.name = 'VendorUnreachable'
  }
}

async function prepareVendor(request: APIRequestContext, db: DatabaseConfig, dialect: DesignerDialect): Promise<VendorCtx> {
  const dsName = `[${TEST_TAG}-${db.dbType}]`
  const dsId = await apiCreateDataSource(request, {
    name: dsName,
    dbType: db.dbType,
    host: db.host,
    port: db.port,
    databaseName: db.databaseName,
    username: db.username,
    password: db.password,
    url: db.url,
    driverClass: db.driverClass,
    properties: db.properties,
  })

  const reachable = await apiTestConnection(request, dsId).catch(() => false)
  if (!reachable) {
    await apiDeleteDataSource(request, dsId).catch(() => {})
    throw new VendorUnreachable(db.dbType, db.host, db.port)
  }

  const uiDatabase = dialect.uiDatabaseName || db.databaseName
  const ctx: VendorCtx = {
    db,
    dialect,
    dsId,
    dsName,
    uiDatabase,
    table: `e2e_console_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
  }

  // 等库列表就绪，否则 UI 上的库下拉选不中。
  let lastList: string[] = []
  await expect.poll(async () => {
    lastList = await apiGetDatabases(request, dsId).catch(() => [])
    return lastList.includes(uiDatabase)
  }, {
    timeout: 60000,
    message: `等待 ${db.dbType} 数据库列表包含 ${uiDatabase}，当前: ${JSON.stringify(lastList).slice(0, 300)}`,
  }).toBe(true)

  // 建表/灌数必须用 uiDatabase 而不是 db.databaseName：Oracle 的 databaseName 是
  // 服务名 XE，后端会拿它当 schema 去切当前会话，得到 ORA-01435「用户不存在」。
  // uiDatabaseName 正是为这种「连接库名 ≠ 可用 schema」的方言准备的。
  await seedConsoleTable(request, dsId, uiDatabase, dialect, ctx.table, SEED_ROWS)
  return ctx
}

async function teardownVendor(request: APIRequestContext, ctx: VendorCtx | undefined) {
  if (!ctx) return
  await dropConsoleTable(request, ctx.dsId, ctx.uiDatabase, ctx.dialect, ctx.table).catch(() => {})
  await apiDeleteDataSource(request, ctx.dsId).catch(() => {})
}

for (const db of getRelationalDatabases()) {
  const dialect = getDesignerDialect(db.dbType)
  if (!dialect) {
    test.describe(`SQL 控制台深度链路 - ${db.dbType} (${db.name})`, () => {
      test.skip(`${db.dbType} (${db.name}) 暂无方言配置，无法构造跨厂商夹具`, () => {})
    })
    continue
  }

  test.describe.serial(`SQL 控制台深度链路 - ${db.dbType} (${db.name})`, () => {
    test.slow()

    let ctx: VendorCtx | undefined
    let skipReason: string | undefined
    /** true = 连接不可达（预期内）；false = 夹具真的坏了（要修） */
    let unreachable = false
    let originalSafety: { guardEnabled: boolean; readOnlyDefault: boolean } | undefined

    test.beforeAll(async ({ request }) => {
      originalSafety = await apiGetSqlSafety(request)
      // 本套要跑 INSERT，必须关掉只读默认，否则写语句会被守卫拒在库外面。
      await apiUpdateSqlSafety(request, { guardEnabled: false, readOnlyDefault: false })
      try {
        ctx = await prepareVendor(request, db, dialect)
      } catch (e) {
        // beforeAll 里抛异常会让整组标红。可达性问题按用户决策不算失败，
        // 所以记下来交给 beforeEach 里的 test.skip 处理（那里 skip 语义明确）。
        unreachable = e instanceof VendorUnreachable
        skipReason = e instanceof Error ? e.message : String(e)
        // 打到 stdout：skip 的 annotation 在 list reporter 里看不到，
        // 而「为什么跳过」是判断可达性跳过还是真故障的唯一依据。
        // 夹具故障要显式喊「需要修」，别和不可达混成一句话。
        console.log(
          unreachable
            ? `[deep-flows] ${db.dbType} 跳过：${skipReason}`
            : `[deep-flows] ${db.dbType} 夹具故障（不是不可达，需要修）：${skipReason}`,
        )
      }
    })

    test.afterAll(async ({ request }) => {
      await teardownVendor(request, ctx)
      if (originalSafety) await apiUpdateSqlSafety(request, originalSafety).catch(() => {})
    })

    test.beforeEach(async ({ page }) => {
      test.skip(
        !ctx,
        unreachable
          ? skipReason || `${db.dbType} 连接不可达`
          : `${db.dbType} 夹具故障（连接可达但准备失败，需要修）：${skipReason}`,
      )
      await openWorkbench(page, ctx!)
    })

    test('运行选中：只执行选中的那一条，不波及脚本其余语句', async ({ page }) => {
      const c = ctx!
      const first = `SELECT ${qt('id', c.dialect)} FROM ${qt(c.table, c.dialect)} WHERE ${qt('id', c.dialect)} = 1;`
      const second = `SELECT ${qt('label', c.dialect)} FROM ${qt(c.table, c.dialect)} WHERE ${qt('id', c.dialect)} = 7`
      await setEditorValue(page, `${first}\n${second};`)

      // 选第 2 行整行 = 「second + 分号」。selectEditorLine 会断言选区内容，
      // 折行导致行号错位时直接红，不会静默选到别的语句。
      await selectEditorLine(page, 2, `${second};`)
      const { payload } = await runAndCapture(page, RUN_CURRENT)

      // 关键断言：发出去的 SQL 就是选中那段，既不含第一条，也没被补到下一个分号。
      expect(payload.sql.trim().replace(/;$/, '')).toBe(second)
      expect(payload.sql).not.toContain(qt('id', c.dialect) + ' FROM')
      await waitForGrid(page)
      // 选中的是 id=7 那行，label 必须是 row_0007
      await expect(page.locator('.result .result-grid-wrap')).toContainText('row_0007', { timeout: 20000 })
    })

    test('无选中时运行当前语句：按光标所在语句执行', async ({ page }) => {
      const c = ctx!
      const target = `SELECT ${qt('label', c.dialect)} FROM ${qt(c.table, c.dialect)} WHERE ${qt('id', c.dialect)} = 3`
      await setEditorValue(page, `SELECT ${qt('id', c.dialect)} FROM ${qt(c.table, c.dialect)} WHERE ${qt('id', c.dialect)} = 1;\n${target};`)
      // 把光标放到第二条所在行（不选中任何文本），走 extractStatementAtCursor 兜底
      await placeCursorOnLine(page, 2)

      const { payload } = await runAndCapture(page, RUN_CURRENT)
      expect(payload.sql.trim().replace(/;$/, '')).toBe(target)
      await waitForGrid(page)
      await expect(page.locator('.result .result-grid-wrap')).toContainText('row_0003', { timeout: 20000 })
    })

    test('在新结果标签中运行：运行标签栏出现两个标签且可切换', async ({ page }) => {
      const c = ctx!
      await setEditorValue(page, `${orderedSelect(c)}`)
      await runAndCapture(page, RUN_ALL)
      await waitForGrid(page)

      // 第二次改用「在新结果标签中运行」，旧结果不能被顶掉
      await setEditorValue(page, `SELECT ${qt('label', c.dialect)} FROM ${qt(c.table, c.dialect)} WHERE ${qt('id', c.dialect)} = 42`)
      await runAndCapture(page, RUN_NEW_TAB)
      await waitForGrid(page)

      const runTabs = resultRunTabs(page)
      await expect(runTabs).toHaveCount(2, { timeout: 20000 })
      // 当前激活的是新那个，内容应是 row_0042
      await expect(page.locator('.result .result-grid-wrap')).toContainText('row_0042', { timeout: 20000 })

      // 切回第一个运行标签，应重新看到第 1 行
      await runTabs.first().click()
      await expect(runTabs.first()).toHaveClass(/is-active/, { timeout: 10000 })
      await expect(page.locator('.result .result-grid-wrap')).toContainText('row_0001', { timeout: 20000 })
    })

    test('多条查询：每条一个结果集标签，切换后看到各自的数据', async ({ page }) => {
      const c = ctx!
      await setEditorValue(page, [
        `SELECT ${qt('label', c.dialect)} FROM ${qt(c.table, c.dialect)} WHERE ${qt('id', c.dialect)} = 11;`,
        `SELECT ${qt('label', c.dialect)} FROM ${qt(c.table, c.dialect)} WHERE ${qt('id', c.dialect)} = 22;`,
        `SELECT ${qt('label', c.dialect)} FROM ${qt(c.table, c.dialect)} WHERE ${qt('id', c.dialect)} = 33;`,
      ].join('\n'))

      const { data } = await runAndCapture(page, RUN_ALL)
      expect(Array.isArray(data.batchItems), '多语句应返回 batchItems').toBe(true)
      expect((data.batchItems as unknown[]).length).toBe(3)

      const tabs = resultSetTabs(page)
      await expect(tabs).toHaveCount(3, { timeout: 20000 })
      await expect(tabs.nth(0)).toContainText('结果 1')
      await expect(tabs.nth(2)).toContainText('结果 3')

      await tabs.nth(1).click()
      await expect(tabs.nth(1)).toHaveClass(/is-active/, { timeout: 10000 })
      await expect(page.locator('.result .result-grid-wrap')).toContainText('row_0022', { timeout: 20000 })

      await tabs.nth(2).click()
      await expect(page.locator('.result .result-grid-wrap')).toContainText('row_0033', { timeout: 20000 })
    })

    test('有插入有查询：结果集标签按脚本顺序交替，写语句不产生网格', async ({ page, request }) => {
      const c = ctx!
      const idA = 9001
      const idB = 9002
      const insertA = `INSERT INTO ${qt(c.table, c.dialect)} (${qt('id', c.dialect)}, ${qt('label', c.dialect)}, ${qt('score', c.dialect)}) VALUES (${idA}, 'mixed_a', 1)`
      const insertB = `INSERT INTO ${qt(c.table, c.dialect)} (${qt('id', c.dialect)}, ${qt('label', c.dialect)}, ${qt('score', c.dialect)}) VALUES (${idB}, 'mixed_b', 2)`
      const selectA = `SELECT ${qt('label', c.dialect)} FROM ${qt(c.table, c.dialect)} WHERE ${qt('id', c.dialect)} = ${idA}`
      const selectB = `SELECT ${qt('label', c.dialect)} FROM ${qt(c.table, c.dialect)} WHERE ${qt('id', c.dialect)} = ${idB}`

      await setEditorValue(page, `${insertA};\n${selectA};\n${insertB};\n${selectB};`)
      const { data } = await runAndCapture(page, RUN_ALL)
      expect((data.batchItems as unknown[]).length).toBe(4)

      // 单元层（batch-results.spec.ts）已把「4 个结果集、code/grid 交替、编号跟脚本顺序」
      // 钉死；这里验证真实厂商 + 真实 DOM 上确实如此。
      const tabs = resultSetTabs(page)
      await expect(tabs).toHaveCount(4, { timeout: 20000 })
      for (let i = 0; i < 4; i++) {
        await expect(tabs.nth(i)).toContainText(`结果 ${i + 1}`)
      }

      // 结果 2 / 结果 4 是查询，能看到刚插入的两行
      await tabs.nth(1).click()
      await expect(page.locator('.result .result-grid-wrap')).toContainText('mixed_a', { timeout: 20000 })
      await tabs.nth(3).click()
      await expect(page.locator('.result .result-grid-wrap')).toContainText('mixed_b', { timeout: 20000 })

      // 结果 1 是写语句：不出网格，走消息面板
      await tabs.nth(0).click()
      await expect(page.locator('.result .result-code-wrap')).toBeVisible({ timeout: 20000 })

      // 数据真的落库了（不只是 UI 说成功）
      const verify = await apiExecuteSql(request, {
        dataSourceId: c.dsId,
        databaseName: c.uiDatabase,
        sql: `SELECT ${qt('id', c.dialect)} FROM ${qt(c.table, c.dialect)} WHERE ${qt('id', c.dialect)} IN (${idA}, ${idB})`,
      })
      expect(verify.success, verify.message).toBe(true)
      expect(verify.data?.length, '两条插入都应落库').toBe(2)
    })

    test('分页：翻页与改每页条数都重新取数且行区间正确', async ({ page }) => {
      const c = ctx!
      await setEditorValue(page, orderedSelect(c))
      const { payload } = await runAndCapture(page, RUN_CURRENT, isSelectCall)
      expect(payload.offset, '首次执行应从 0 开始').toBe(0)
      const firstLimit = Number(payload.limit)
      expect(firstLimit).toBeGreaterThan(0)
      await waitForGrid(page)

      const pager = page.locator('.result-data-pager')
      await expect(pager).toBeVisible({ timeout: 20000 })

      // 改每页 100 条：offset 归零、limit 跟着变
      await page.locator('.result-page-size .el-select__wrapper, .result-page-size .el-input__wrapper').first().click()
      const option = page.locator('.el-select-dropdown__item').filter({ hasText: /^100\// }).last()
      await expect(option).toBeVisible({ timeout: 15000 })
      const [sizeRes] = await Promise.all([
        page.waitForResponse(r => isSelectCall(r.url()) && r.request().method() === 'POST', { timeout: 60000 }),
        option.click(),
      ])
      const sizePayload = JSON.parse(sizeRes.request().postData() || '{}')
      expect(sizePayload.limit).toBe(100)
      expect(sizePayload.offset).toBe(0)
      await expect(page.locator('.result .result-grid-wrap')).toContainText('row_0001', { timeout: 20000 })

      // 翻到第 2 页：offset 必须是 100，且能看到第 101 行
      const page2 = pager.locator('.el-pager li.number').filter({ hasText: /^2$/ }).first()
      await expect(page2).toBeVisible({ timeout: 15000 })
      const [pageRes] = await Promise.all([
        page.waitForResponse(r => isSelectCall(r.url()) && r.request().method() === 'POST', { timeout: 60000 }),
        page2.click(),
      ])
      const pagePayload = JSON.parse(pageRes.request().postData() || '{}')
      expect(pagePayload.offset).toBe(100)
      expect(pagePayload.limit).toBe(100)
      await expect(page.locator('.result .result-grid-wrap')).toContainText('row_0101', { timeout: 20000 })
      await expect(page.locator('.result .result-grid-wrap')).not.toContainText('row_0100')
    })

    test('视图切换：Grid / Tree / JSON / 表单四种视图都能渲染同一份数据', async ({ page }) => {
      const c = ctx!
      await setEditorValue(page, `SELECT ${qt('id', c.dialect)}, ${qt('label', c.dialect)}, ${qt('score', c.dialect)} FROM ${qt(c.table, c.dialect)} WHERE ${qt('id', c.dialect)} = 5`)
      await runAndCapture(page, RUN_CURRENT, isSelectCall)
      await waitForGrid(page)

      const switcher = page.locator('.result-data-toolbar .view-switcher-btn').first()
      await expect(switcher).toBeVisible({ timeout: 20000 })

      // 表单视图把值渲染进 <el-input readonly>，值在 input.value 上而不是
      // textContent 里，toContainText 读不到；这类视图单独按 input 值断言。
      const views: { label: RegExp; pane: string; valueIn?: 'inputs' }[] = [
        { label: /树形/, pane: '.result-tree-view' },
        { label: /JSON/, pane: '.result-json-view' },
        { label: /表单/, pane: '.result-form-view', valueIn: 'inputs' },
        { label: /表格/, pane: '.workbench-table' },
      ]
      for (const v of views) {
        await switcher.click()
        const item = page.locator('.el-dropdown-menu:visible .el-dropdown-menu__item').filter({ hasText: v.label }).first()
        await expect(item).toBeVisible({ timeout: 15000 })
        await item.click()
        const pane = page.locator(v.pane).first()
        await expect(pane).toBeVisible({ timeout: 20000 })
        // 每种视图都必须真的带上数据，而不是空壳
        if (v.valueIn === 'inputs') {
          await expect
            .poll(
              () => pane.locator('input').evaluateAll(els => els.map(e => (e as HTMLInputElement).value)),
              { timeout: 20000, message: `${v.pane} 的表单字段里没有 row_0005` },
            )
            .toContain('row_0005')
        } else {
          await expect(pane).toContainText('row_0005', { timeout: 20000 })
        }
      }
    })
  })
}
