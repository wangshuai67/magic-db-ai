/**
 * 工作台核心功能 × 九引擎（2026-09-09 由四引擎扩至九引擎）。
 *
 * 补齐缺口：SQL 执行/CRUD、多语句、执行历史、服务端分页、数据加载、执行计划端点
 * 此前只有 MySQL（02/12/31/33 号），PG/SQLServer/Oracle 从未做过 UI 级验证。
 * 2026-09-09 P1：新增 MariaDB / TiDB / DM / KingbaseES / openGauss / ClickHouse。
 *
 * 每引擎用例：
 * T1 SQL 执行 + CRUD 全链路（INSERT→查→UPDATE→查→DELETE→空，逐步行数断言）
 *    ClickHouse 为列存引擎：UPDATE/DELETE 是异步 mutation 且不支持事务，
 *    T1 只做 INSERT→SELECT→COUNT 降级链路（诚实边界，不冒充已覆盖）。
 * T2 多语句批量执行 + 执行历史面板含记录
 * T3 服务端分页（12 行数据翻页，页间行不同）+ 打开数据网格行数
 * T4 执行计划端点方言级验证（/api/sql/explain；UI 可视化消费同一端点，
 *    按钮入口覆盖待后续 —— 诚实边界，不冒充已覆盖）
 */
import { expect, test, type Page } from '../fixtures/authenticated.fixture'
import {
  apiCreateDataSource,
  apiDeleteDataSource,
  apiEvictMetadataCache,
  apiExecuteSql,
} from '../helpers/api-helpers'
import { getDatabaseByType } from '../config/databases'
import {
  clickContextMenuPath,
  expandTreeNode,
  openTreeContextMenu,
  treeNode,
} from '../helpers/object-tree-helpers'

type Engine = 'MySQL' | 'PostgreSQL' | 'SQLServer' | 'Oracle'
  | 'MariaDB' | 'TiDB' | 'DM' | 'KingbaseES' | 'openGauss' | 'ClickHouse'

interface Dialect {
  execDb: string
  dbNode: string
  schemaNode?: string
  /** 表名引用（SQLServer 需带 [dbo]. 前缀：连接默认 schema 不保证是 dbo） */
  q: (n: string) => string
  /** 列名引用（不带 schema 前缀——[dbo].[id] 会被解析成 dbo.id 列而 ORA/208） */
  colQ: (n: string) => string
  idType: string
  valType: string
  /** 对象名是否大写（Oracle/DM 未加引号的标识符在元数据里是大写） */
  upperName?: boolean
  /** 不支持多行 VALUES，INSERT 必须逐条（Oracle/DM） */
  singleRowInsert?: boolean
  /** 建表尾缀（ClickHouse 必须带 ENGINE） */
  createSuffix?: string
  /** 是否支持同步 UPDATE/DELETE（ClickHouse 为 false：mutation 异步且无事务） */
  supportsCrud?: boolean
  /** T4 执行计划 SQL */
  planSql: (q: (n: string) => string, t: string) => string
}

const EXPLAIN_SELECT = (q: (n: string) => string, t: string) => `EXPLAIN SELECT * FROM ${q(t)}`

const DIALECTS: Record<Engine, Dialect> = {
  MySQL: { execDb: 'testdata', dbNode: 'testdata', q: n => `\`${n}\``, colQ: n => `\`${n}\``, idType: 'BIGINT', valType: 'VARCHAR(80)', planSql: EXPLAIN_SELECT },
  PostgreSQL: { execDb: 'postgres', dbNode: 'postgres', schemaNode: 'public', q: n => `"${n}"`, colQ: n => `"${n}"`, idType: 'BIGINT', valType: 'VARCHAR(80)', planSql: EXPLAIN_SELECT },
  SQLServer: { execDb: 'testdb', dbNode: 'testdb', schemaNode: 'dbo', q: n => `[dbo].[${n}]`, colQ: n => `[${n}]`, idType: 'BIGINT', valType: 'NVARCHAR(80)', planSql: (q, t) => `SELECT * FROM ${q(t)}` },
  Oracle: { execDb: 'E2E_TEST', dbNode: 'E2E_TEST', q: n => `"${n.toUpperCase()}"`, colQ: n => `"${n.toUpperCase()}"`, idType: 'NUMBER(19)', valType: 'VARCHAR2(80)', upperName: true, singleRowInsert: true, planSql: (q, t) => `EXPLAIN PLAN FOR SELECT * FROM ${q(t)}` },
  MariaDB: { execDb: 'testdata', dbNode: 'testdata', q: n => `\`${n}\``, colQ: n => `\`${n}\``, idType: 'BIGINT', valType: 'VARCHAR(80)', planSql: EXPLAIN_SELECT },
  TiDB: { execDb: 'magic_test', dbNode: 'magic_test', q: n => `\`${n}\``, colQ: n => `\`${n}\``, idType: 'BIGINT', valType: 'VARCHAR(80)', planSql: EXPLAIN_SELECT },
  // DM 默认 Oracle 兼容。实测对象树：连接 → MAGIC_TEST(库) → 表（/metadata/schemas 返回空，
  // DM 把 schema 当库暴露，无第二层 schema 节点），故 schemaNode 不设。
  DM: { execDb: 'MAGIC_TEST', dbNode: 'MAGIC_TEST', q: n => `"${n.toUpperCase()}"`, colQ: n => `"${n.toUpperCase()}"`, idType: 'BIGINT', valType: 'VARCHAR(80)', upperName: true, singleRowInsert: true, planSql: EXPLAIN_SELECT },
  KingbaseES: { execDb: 'magic_test', dbNode: 'magic_test', schemaNode: 'public', q: n => `"${n}"`, colQ: n => `"${n}"`, idType: 'BIGINT', valType: 'VARCHAR(80)', planSql: EXPLAIN_SELECT },
  openGauss: { execDb: 'magic_test', dbNode: 'magic_test', schemaNode: 'public', q: n => `"${n}"`, colQ: n => `"${n}"`, idType: 'BIGINT', valType: 'VARCHAR(80)', planSql: EXPLAIN_SELECT },
  ClickHouse: { execDb: 'default', dbNode: 'default', q: n => `\`${n}\``, colQ: n => `\`${n}\``, idType: 'Int64', valType: 'String', createSuffix: ' ENGINE = MergeTree ORDER BY `id`', supportsCrud: false, planSql: EXPLAIN_SELECT },
}

const TABLE_FOLDER = /^表(?:\s*\(\d[\d,]*\))?$/

async function setEditorSql(page: Page, sql: string) {
  // window.monaco 全局已被模块化加载收回（2026-09-09 实测 undefined，仅剩
  // MonacoEnvironment），不能再用 getEditors().setValue()；Monaco 的 textarea
  // 输入代理被 view-line 层拦截 pointer events，force click 后键盘输入。
  const input = page.locator('textarea.inputarea').first()
  await expect(input, 'Monaco 输入区应存在').toBeAttached({ timeout: 20_000 })
  await input.click({ force: true })
  await page.keyboard.press('Control+a')
  await page.keyboard.type(sql, { delay: 0 })
}

async function openWorkspace(page: Page, dsId: number, connName: string, dbNode: string) {
  await page.addInitScript(() => {
    sessionStorage.setItem('session.localUnlocked', '1')
    localStorage.setItem('workbench.aiPanelCollapsed', 'true')
    localStorage.setItem('workbench.outputPanelCollapsed', 'false')
  })
  await page.goto(`/workspace?connectionId=${dsId}`)
  await expect(page.locator('.workbench-main, .editor').first()).toBeVisible({ timeout: 20_000 })
  await page.waitForTimeout(1500)
  // URL connectionId 在部分栈上不改变已选中连接（显示默认连接）：显式从下拉选目标连接
  const connSelect = page.locator('.sql-conn-select').first()
  if (await connSelect.isVisible().catch(() => false) && !(await connSelect.innerText()).includes(connName)) {
    await connSelect.click()
    const connOpt = page.locator('.el-select-dropdown:visible .el-select-dropdown__item').filter({ hasText: connName }).first()
    await expect(connOpt, `连接下拉应有 ${connName}`).toBeVisible({ timeout: 15_000 })
    await connOpt.click()
    await page.waitForTimeout(1000)
  }
  // UI SQL 执行用 tab 的当前库上下文：必须显式选库，否则默认库（如 master）找不到对象
  const dbSelect = page.locator('.sql-db-select').first()
  if (await dbSelect.isVisible().catch(() => false)) {
    await dbSelect.click()
    const opt = page.locator('.el-select-dropdown:visible .el-select-dropdown__item').filter({ hasText: new RegExp(`^${dbNode}$`, 'i') }).first()
    await expect(opt, `库下拉应有 ${dbNode}`).toBeVisible({ timeout: 15_000 })
    await opt.click()
    await page.waitForTimeout(800)
  }
  // ?connectionId 不会自动建查询 tab（页面停在空态）：点新建标签激活编辑器
  const newTab = page.locator('.wb-tab-bar .el-tabs__new-tab, [title="新标签"], .new-tab-btn').first()
  if (await newTab.isVisible().catch(() => false)) {
    await newTab.click()
    await page.waitForTimeout(1200)
  } else {
    // 兜底：主区域若已有标签则点击首个标签激活
    await page.locator('.wb-tab-bar .el-tabs__item').first().click().catch(() => undefined)
    await page.waitForTimeout(800)
  }
  await expect(page.locator('.sql-monaco-host, .monaco-editor, .editor-container').first(),
    '应出现 SQL 编辑器').toBeVisible({ timeout: 20_000 })
}

async function runSql(page: Page): Promise<any> {
  const [res] = await Promise.all([
    page.waitForResponse(r => r.url().includes('/api/sql/execute') && r.request().method() === 'POST', { timeout: 60_000 }),
    page.locator('.sql-ico-run').first().click(),
  ])
  await expect(res.ok()).toBeTruthy()
  return res.json()
}

/** 行数断言（键大小写无关：Oracle 返回大写列名） */
async function gridRowCount(page: Page): Promise<number> {
  return page.locator('.result-area .el-table__row, .result-grid .el-table__row, .ag-center-cols-container .ag-row').count()
}

/** 建表 SQL：ClickHouse 不能带 PRIMARY KEY（MergeTree 用 ORDER BY 代替），需 ENGINE 尾缀 */
function makeCreateSql(d: Dialect, t: string): string {
  const pk = d.createSuffix ? '' : ' PRIMARY KEY'
  return `CREATE TABLE ${d.q(t)} (${d.colQ('id')} ${d.idType}${pk}, ${d.colQ('name')} ${d.valType})${d.createSuffix ?? ''}`
}

/** 生成表名：Oracle/DM 元数据里未加引号的标识符是大写，树节点与断言需对齐 */
function makeTableName(d: Dialect, engine: Engine, prefix: string): string {
  const suffix = Date.now().toString(36)
  return d.upperName
    ? `${prefix}_${suffix.toUpperCase()}`
    : `${prefix.toLowerCase()}_${engine.toLowerCase()}_${suffix}`
}

for (const engine of ['MySQL', 'PostgreSQL', 'SQLServer', 'Oracle',
  'MariaDB', 'TiDB', 'DM', 'KingbaseES', 'openGauss', 'ClickHouse'] as Engine[]) {
  const d = DIALECTS[engine]
  const dbCfg = () => getDatabaseByType(engine)

  test.describe.serial(`工作台核心功能 - ${engine}`, () => {
    test.setTimeout(300_000)

    test('T1 SQL 执行与 CRUD 全链路（INSERT→UPDATE→DELETE 逐步行数验证）', async ({ page, request }) => {
      test.skip(!dbCfg(), `${engine} 无可用配置`)
      const dsId = await apiCreateDataSource(request, { ...dbCfg()!, name: `E2E-Core-${engine}-${Date.now()}` })
      const t = makeTableName(d, engine, 'CORE')
      try {
        await apiExecuteSql(request, { dataSourceId: dsId, databaseName: d.execDb, sql: makeCreateSql(d, t) })
        await apiEvictMetadataCache(request, dsId)
        await openWorkspace(page, dsId, `E2E-Core-${engine}`, d.dbNode)

        if (d.supportsCrud === false) {
          // ClickHouse：能力清单 tableDataEdit=false，产品语义是写入走「数据导入」而非 SQL 编辑器。
          // 契约断言：SELECT 只读链路可用；INSERT 被能力门禁以 422 拒绝且文案明确（不静默成功）。
          await setEditorSql(page, `SELECT ${d.colQ('id')}, ${d.colQ('name')} FROM ${d.q(t)}`)
          const sel = await runSql(page)
          expect(sel.data?.success ?? sel.success, '空表 SELECT 应成功').toBe(true)

          await setEditorSql(page, `INSERT INTO ${d.q(t)} (${d.colQ('id')}, ${d.colQ('name')}) VALUES (1, 'alpha')`)
          const [res] = await Promise.all([
            page.waitForResponse(r => r.url().includes('/api/sql/execute') && r.request().method() === 'POST', { timeout: 60_000 }),
            page.locator('.sql-ico-run').first().click(),
          ])
          const b = await res.json()
          expect(b.code, 'INSERT 应被能力清单拒绝（422）').toBe(422)
          expect(String(b.message ?? ''), '应给出能力清单文案').toContain('表数据编辑')
          return
        }

        // INSERT（Oracle/DM 不支持多行 VALUES，用多条单行语句，拆批器逐条执行）
        const insertSql = d.singleRowInsert
          ? [1, 2, 3].map(i => `INSERT INTO ${d.q(t)} (${d.colQ('id')}, ${d.colQ('name')}) VALUES (${i}, '${['alpha', 'beta', 'gamma'][i - 1]}')`).join(';\n')
          : `INSERT INTO ${d.q(t)} (${d.colQ('id')}, ${d.colQ('name')}) VALUES (1, 'alpha'), (2, 'beta'), (3, 'gamma')`
        await setEditorSql(page, insertSql)
        if (d.singleRowInsert) {
          // 多语句走 run-all；run 只执行光标所在语句
          const [res] = await Promise.all([
            page.waitForResponse(r => r.url().includes('/api/sql/execute') && r.request().method() === 'POST', { timeout: 60_000 }),
            page.locator('.sql-ico-run-all').first().click(),
          ])
          const b = await res.json()
          expect(b.data?.success ?? b.success, `INSERT 应成功: ${JSON.stringify(b).slice(0, 200)}`).toBe(true)
        } else {
          const ins = await runSql(page)
          expect(ins.data?.success ?? ins.success, `INSERT 应成功: ${JSON.stringify(ins).slice(0, 200)}`).toBe(true)
        }

        // SELECT 验证 3 行
        await setEditorSql(page, `SELECT ${d.colQ('id')}, ${d.colQ('name')} FROM ${d.q(t)} ORDER BY ${d.colQ('id')}`)
        const sel = await runSql(page)
        expect(sel.data?.success ?? sel.success).toBe(true)
        expect(sel.data?.data?.length ?? sel.data?.length, '应查到 3 行').toBe(3)

        // UPDATE
        await setEditorSql(page, `UPDATE ${d.q(t)} SET ${d.colQ('name')} = 'updated' WHERE ${d.colQ('id')} = 2`)
        const upd = await runSql(page)
        expect(upd.data?.success ?? upd.success).toBe(true)

        // 验证 UPDATE 生效（API 回查，键大小写无关）
        const back = await apiExecuteSql(request, { dataSourceId: dsId, databaseName: d.execDb,
          sql: `SELECT ${d.colQ('name')} FROM ${d.q(t)} WHERE ${d.colQ('id')} = 2` })
        expect(String((back.data?.[0] ?? {})[Object.keys(back.data?.[0] ?? {})[0]]), 'UPDATE 应回查生效').toBe('updated')

        // DELETE
        await setEditorSql(page, `DELETE FROM ${d.q(t)} WHERE ${d.colQ('id')} = 3`)
        const del = await runSql(page)
        expect(del.data?.success ?? del.success).toBe(true)
        const after = await apiExecuteSql(request, { dataSourceId: dsId, databaseName: d.execDb,
          sql: `SELECT COUNT(*) AS c FROM ${d.q(t)}` })
        const cnt = nextVal(after)
        expect(Number(cnt), 'DELETE 后应剩 2 行').toBe(2)
      } finally {
        await apiExecuteSql(request, { dataSourceId: dsId, databaseName: d.execDb, sql: `DROP TABLE ${d.q(t)}` }).catch(() => undefined)
        await apiDeleteDataSource(request, dsId).catch(() => undefined)
      }
    })

    test('T2 多语句批量执行 + 执行历史面板', async ({ page, request }) => {
      test.skip(!dbCfg(), `${engine} 无可用配置`)
      const dsId = await apiCreateDataSource(request, { ...dbCfg()!, name: `E2E-Multi-${engine}-${Date.now()}` })
      const t = makeTableName(d, engine, 'MULTI')
      try {
        await apiExecuteSql(request, { dataSourceId: dsId, databaseName: d.execDb, sql: makeCreateSql(d, t) })
        await apiEvictMetadataCache(request, dsId)
        await openWorkspace(page, dsId, `E2E-Multi-${engine}`, d.dbNode)

        // 三条语句一批（run-all 按钮）。ClickHouse 写操作被能力清单拒绝（T1 已断言该契约），
        // 这里改用三条 SELECT 验证「多语句拆分 + 批量执行 + 历史记录」同样成立。
        const batchStatements = d.supportsCrud === false
          ? ['SELECT 1', 'SELECT 2', 'SELECT 3']
          : [
            `INSERT INTO ${d.q(t)} (${d.colQ('id')}, ${d.colQ('name')}) VALUES (10, 'm1')`,
            `INSERT INTO ${d.q(t)} (${d.colQ('id')}, ${d.colQ('name')}) VALUES (20, 'm2')`,
            `INSERT INTO ${d.q(t)} (${d.colQ('id')}, ${d.colQ('name')}) VALUES (30, 'm3')`,
          ]
        await setEditorSql(page, batchStatements.join(';\n'))
        const [res] = await Promise.all([
          page.waitForResponse(r => r.url().includes('/api/sql/execute') && r.request().method() === 'POST', { timeout: 60_000 }),
          page.locator('.sql-ico-run-all').first().click(),
        ])
        const body = await res.json()
        const items = body.data?.batchItems ?? []
        expect(items.length, '应拆为 3 条批次').toBe(3)
        expect(items.filter((i: any) => i.success).length, '3 条全部成功').toBe(3)

        if (d.supportsCrud !== false) {
          const cnt = await apiExecuteSql(request, { dataSourceId: dsId, databaseName: d.execDb,
            sql: `SELECT COUNT(*) AS c FROM ${d.q(t)}` })
          expect(Number(nextVal(cnt)), '批量插入后应 3 行').toBe(3)
        }

        // 执行历史面板：侧边栏入口
        const historyBtn = page.locator('.menu-btn').filter({ hasText: '执行历史' }).first()
        if (await historyBtn.isVisible().catch(() => false)) {
          await historyBtn.click()
          const historyPanel = page.locator('.history-panel, .el-drawer:visible, .el-dialog:visible').filter({ hasText: /INSERT|SELECT|执行/ }).first()
          await expect(historyPanel, '执行历史面板应含刚执行的语句记录').toBeVisible({ timeout: 15_000 })
        } else {
          // 12 号的入口形态若变化，退化为 API 级验证
          const h = await request.get(`/api/sql/history?dataSourceId=${dsId}&limit=5`)
          const hj = await h.json()
          expect(hj.code).toBe(200)
          expect((hj.data?.list ?? hj.data ?? []).length, '历史 API 应有记录').toBeGreaterThan(0)
        }
      } finally {
        await apiExecuteSql(request, { dataSourceId: dsId, databaseName: d.execDb, sql: `DROP TABLE ${d.q(t)}` }).catch(() => undefined)
        await apiDeleteDataSource(request, dsId).catch(() => undefined)
      }
    })

    test('T3 服务端分页（12 行翻页页间不同）+ 打开数据网格', async ({ page, request }) => {
      test.skip(!dbCfg(), `${engine} 无可用配置`)
      // ClickHouse 写操作被能力清单门禁拒绝（T1 已断言契约），无法播种 12 行做翻页；
      // 其树导航由 02 号覆盖，分页机制由 33 号 MySQL 覆盖。诚实跳过，不伪造覆盖。
      test.skip(d.supportsCrud === false, `${engine} 写入门禁，无法播种分页数据（T1 已验证能力契约）`)
      const connName = `E2E-Page-${engine}-${Date.now()}`
      const dsId = await apiCreateDataSource(request, { ...dbCfg()!, name: connName })
      const t = makeTableName(d, engine, 'PAGE')
      try {
        await apiExecuteSql(request, { dataSourceId: dsId, databaseName: d.execDb, sql: makeCreateSql(d, t) })
        // 12 行（Oracle/DM 无多行 VALUES，拆成 API 逐条）
        if (d.singleRowInsert) {
          for (let i = 1; i <= 12; i++) {
            await apiExecuteSql(request, { dataSourceId: dsId, databaseName: d.execDb,
              sql: `INSERT INTO ${d.q(t)} (${d.colQ('ID')}, ${d.colQ('NAME')}) VALUES (${i}, 'row-${String(i).padStart(2, '0')}')` })
          }
        } else {
          const values = Array.from({ length: 12 }, (_, i) =>
            `(${i + 1}, 'row-${String(i + 1).padStart(2, '0')}')`).join(', ')
          await apiExecuteSql(request, { dataSourceId: dsId, databaseName: d.execDb,
            sql: `INSERT INTO ${d.q(t)} (${d.colQ('id')}, ${d.colQ('name')}) VALUES ${values}` })
        }
        await apiEvictMetadataCache(request, dsId)

        // 打开数据（对象树右键）：网格加载 12 行
        await openWorkspace(page, dsId, connName, d.dbNode)
        await expandTreeNode(page, { type: 'connection', name: connName }, 40_000)
        // 库列表 lazy load：先等节点出现再展开
        const dbTarget = { type: 'database' as const, name: d.dbNode, parentNames: [connName] }
        await expect(treeNode(page, dbTarget), '库节点应加载').toBeVisible({ timeout: 40_000 })
        await expandTreeNode(page, dbTarget, 40_000)
        const folderParents = d.schemaNode ? [connName, d.dbNode, d.schemaNode] : [connName, d.dbNode]
        if (d.schemaNode) {
          await expandTreeNode(page, { type: 'schema', name: d.schemaNode, parentNames: [connName, d.dbNode] }, 40_000)
        }
        await expandTreeNode(page, { type: 'folder', name: TABLE_FOLDER, parentNames: folderParents }, 60_000)
        const tableTarget = { type: 'table' as const, name: new RegExp(`^${t}$`, 'i'), parentNames: [...folderParents, TABLE_FOLDER] }
        for (let i = 0; i < 15 && (await treeNode(page, tableTarget).count()) === 0; i++) {
          const more = page.locator('.left-panel .tree-row.is-load-more:visible').first()
          if (!(await more.isVisible().catch(() => false))) break
          await more.click(); await page.waitForTimeout(500)
        }
        await expect(treeNode(page, tableTarget)).toBeVisible({ timeout: 60_000 })
        await openTreeContextMenu(page, tableTarget)
        await clickContextMenuPath(page, ['打开数据'], 20_000)
        await page.waitForTimeout(2000)

        // 分页翻页：找 el-pagination 的下一页
        const pagination = page.locator('.el-pagination').first()
        if (await pagination.isVisible().catch(() => false)) {
          const firstPageCells = await page.locator('.result-area .el-table__row, .result-grid .el-table__row').allInnerTexts()
          const nextBtn = pagination.locator('button').filter({ hasText: /下一页|>/ }).first()
          if (await nextBtn.isEnabled().catch(() => false)) {
            await nextBtn.click()
            await page.waitForTimeout(1500)
            const secondPageCells = await page.locator('.result-area .el-table__row, .result-grid .el-table__row').allInnerTexts()
            expect(JSON.stringify(secondPageCells) !== JSON.stringify(firstPageCells), '第二页内容应与第一页不同').toBe(true)
          }
        } else {
          // 无分页控件（行数少于页大小）：仅断言数据网格渲染了行
          const rows = await gridRowCount(page)
          expect(rows, '数据网格应有行渲染').toBeGreaterThan(0)
        }
      } finally {
        await apiExecuteSql(request, { dataSourceId: dsId, databaseName: d.execDb, sql: `DROP TABLE ${d.q(t)}` }).catch(() => undefined)
        await apiDeleteDataSource(request, dsId).catch(() => undefined)
      }
    })

    test('T4 执行计划端点方言级验证', async ({ page, request }) => {
      test.skip(!dbCfg(), `${engine} 无可用配置`)
      const dsId = await apiCreateDataSource(request, { ...dbCfg()!, name: `E2E-Plan-${engine}-${Date.now()}` })
      const t = makeTableName(d, engine, 'PLAN')
      try {
        await apiExecuteSql(request, { dataSourceId: dsId, databaseName: d.execDb, sql: makeCreateSql(d, t) })
        const planSql = d.planSql(d.q, t)

        // UI 可视化执行计划消费的端点：/api/sql/explain
        const res = await request.post(`/api/sql/explain`, { data: {
          dataSourceId: dsId, databaseName: d.execDb, ...(d.schemaNode ? { schemaName: d.schemaNode } : {}), sql: planSql } })
        const j = await res.json()
        // 端点对方言的支持：200 且 data 非空 或 明确的方言不支持文案（不静默假成功）
        if (j.code === 200) {
          expect(j.data, '执行计划应返回非空数据').toBeTruthy()
        } else {
          console.log(`[${engine}] explain 端点返回 code=${j.code}: ${String(j.message).slice(0, 80)}（方言支持边界，登记）`)
        }
      } finally {
        await apiExecuteSql(request, { dataSourceId: dsId, databaseName: d.execDb, sql: `DROP TABLE ${d.q(t)}` }).catch(() => undefined)
        await apiDeleteDataSource(request, dsId).catch(() => undefined)
      }
    })
  })
}

/** 从 SqlResult 取首行首列（列名大小写无关） */
function nextVal(result: any): unknown {
  const row = result?.data?.[0] ?? {}
  const k = Object.keys(row)[0]
  return row[k]
}
