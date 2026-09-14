/**
 * 执行计划可视化 / 数据导入 / Schema 对比 × 九引擎（2026-09-09 由四引擎扩至九引擎）。
 *
 * 补齐最后三块仅 MySQL 的覆盖（29 号补齐了 SQL 执行/CRUD/分页/历史/计划端点）：
 * T1 执行计划可视化（工具中心 exec-plan → ExecPlan 弹窗 → 填 SELECT → 分析 → 计划展示）
 * T2 数据导入完整链路（CSV 上传 → 预览 → 执行 → 库内回查行数；05 号只测了向导打开）
 *    ClickHouse 的导入恰是其官方写入路径（能力清单 importData=true、tableDataEdit=false）。
 * T3 Schema 对比（同引擎两数据源、目标多一张表 → 比较出差异）
 * 2026-09-09 P1：新增 MariaDB / TiDB / DM / KingbaseES / openGauss / ClickHouse。
 */
import { expect, test } from '../fixtures/authenticated.fixture'
import {
  apiCreateDataSource,
  apiDeleteDataSource,
  apiEvictMetadataCache,
  apiExecuteSql,
} from '../helpers/api-helpers'
import { getDatabaseByType } from '../config/databases'
import { expandTreeNode, treeNode, openTreeContextMenu, clickContextMenuPath } from '../helpers/object-tree-helpers'
import * as fs from 'node:fs/promises'
import * as path from 'node:path'

type Engine = 'MySQL' | 'PostgreSQL' | 'SQLServer' | 'Oracle'
  | 'MariaDB' | 'TiDB' | 'DM' | 'KingbaseES' | 'openGauss' | 'ClickHouse'

interface Dialect {
  execDb: string
  q: (n: string) => string
  colQ: (n: string) => string
  idType: string
  valType: string
  /** 分析执行计划可直接执行的语句（后端 /sql/explain 做方言转换） */
  planSql: string
  /** 元数据/列名大写（Oracle/DM）：CSV 头与表列都需大写 */
  upperName?: boolean
  /** 建表尾缀（ClickHouse 必须带 ENGINE，且不能带 PRIMARY KEY） */
  createSuffix?: string
  /** 建表/DROP 用的限定表名（openGauss 默认 schema 是用户名而非 public，需显式限定） */
  qualified?: (t: string) => string
  /** 工作台三级 schema 下拉要选的值（PG 系/SQLServer/DM）：让工具上下文的
      getTables 带 schemaName，否则 openGauss 这类实例的「无 schema 表列表」
      会跨 schema 混杂，向导自动取的第一张表不可控 */
  ctxSchema?: string
}

const DIALECTS: Record<Engine, Dialect> = {
  MySQL: {
    execDb: 'testdata', q: n => `\`${n}\``, colQ: n => `\`${n}\``, idType: 'BIGINT', valType: 'VARCHAR(80)',
    planSql: 'SELECT * FROM `magic_users` LIMIT 10',
  },
  PostgreSQL: {
    ctxSchema: 'public',
    execDb: 'postgres', q: n => `"${n}"`, colQ: n => `"${n}"`, idType: 'BIGINT', valType: 'VARCHAR(80)',
    planSql: 'SELECT * FROM "users" LIMIT 10',
  },
  SQLServer: {
    ctxSchema: 'dbo',
    execDb: 'testdb', q: n => `[dbo].[${n}]`, colQ: n => `[${n}]`, idType: 'BIGINT', valType: 'NVARCHAR(80)',
    planSql: 'SELECT TOP 10 * FROM [dbo].[spt_values]',
  },
  Oracle: {
    execDb: 'E2E_TEST', q: n => `"${n.toUpperCase()}"`, colQ: n => `"${n.toUpperCase()}"`, idType: 'NUMBER(19)', valType: 'VARCHAR2(80)',
    planSql: 'SELECT * FROM "MAGIC_USERS" WHERE ROWNUM <= 10',
    upperName: true,
  },
  MariaDB: {
    execDb: 'testdata', q: n => `\`${n}\``, colQ: n => `\`${n}\``, idType: 'BIGINT', valType: 'VARCHAR(80)',
    planSql: 'SELECT 1',
  },
  TiDB: {
    execDb: 'magic_test', q: n => `\`${n}\``, colQ: n => `\`${n}\``, idType: 'BIGINT', valType: 'VARCHAR(80)',
    planSql: 'SELECT 1',
  },
  DM: {
    // DM 元数据模型是「库即 Schema」，连接/工具选择器无第二级 Schema 字段。
    execDb: 'MAGIC_TEST', q: n => `"${n.toUpperCase()}"`, colQ: n => `"${n.toUpperCase()}"`, idType: 'BIGINT', valType: 'VARCHAR(80)',
    planSql: 'SELECT 1 FROM DUAL',
    upperName: true,
  },
  KingbaseES: {
    ctxSchema: 'public',
    execDb: 'magic_test', q: n => `"${n}"`, colQ: n => `"${n}"`, idType: 'BIGINT', valType: 'VARCHAR(80)',
    planSql: 'SELECT 1',
  },
  openGauss: {
    ctxSchema: 'public',
    execDb: 'magic_test', q: n => `"${n}"`, colQ: n => `"${n}"`, idType: 'BIGINT', valType: 'VARCHAR(80)',
    planSql: 'SELECT 1',
    // openGauss 用户 magic_test 的默认 schema 是 magic_test（不是 public），不限定则
    // 表落进用户 schema，导入向导列 public 的表就找不到夹具表（实测选中 proc_coverage）
    qualified: t => `"public"."${t}"`,
  },
  ClickHouse: {
    execDb: 'default', q: n => `\`${n}\``, colQ: n => `\`${n}\``, idType: 'Int64', valType: 'String',
    planSql: 'SELECT 1',
    createSuffix: ' ENGINE = MergeTree ORDER BY `id`',
  },
}

// 工具启动器入口用共享 helpers（点「插件市场」按钮弹出 .tool-launcher-dialog）
import { openToolsPage, openToolCard, selectToolConnection } from '../helpers/tools-helpers'

async function openLauncherTool(page: import('@playwright/test').Page, name: string, opts: { reload?: boolean } = {}) {
  if (opts.reload === false) {
    // 已在工作台且上下文已就位：不再 goto('/') 重载页面。重载会中止进行中的元数据
    // 请求（ERR_ABORTED 触发错误门禁），ClickHouse 这类慢驱动还会拖死 networkidle。
    const menuBtn = page.getByRole('button', { name: '插件市场', exact: true })
    await expect(menuBtn).toBeVisible({ timeout: 20_000 })
    await menuBtn.click()
    await page.locator('.tool-launcher-dialog').waitFor({ state: 'visible', timeout: 15_000 })
  } else {
    await openToolsPage(page)
  }
  await openToolCard(page, name)
}

for (const engine of ['MySQL', 'PostgreSQL', 'SQLServer', 'Oracle',
  'MariaDB', 'TiDB', 'DM', 'KingbaseES', 'openGauss', 'ClickHouse'] as Engine[]) {
  const d = DIALECTS[engine]
  const dbCfg = () => getDatabaseByType(engine)

  test.describe.serial(`三工具九引擎 - ${engine}`, () => {
    test.setTimeout(300_000)

    test('T1 执行计划可视化：弹窗 + 分析 + 计划展示', async ({ page, request }) => {
      test.skip(!dbCfg(), `${engine} 无可用配置`)
      const dsId = await apiCreateDataSource(request, { ...dbCfg()!, name: `E2E-PlanUI-${engine}-${Date.now()}` })
      const t = d.upperName ? `PLANUI_${Date.now().toString(36).toUpperCase()}` : `planui_${engine.toLowerCase()}_${Date.now().toString(36)}`
      const qt = (n: string) => (d.qualified ? d.qualified(n) : d.q(n))
      try {
        const pk = d.createSuffix ? '' : ' PRIMARY KEY'
        const created = await apiExecuteSql(request, { dataSourceId: dsId, databaseName: d.execDb,
          sql: `CREATE TABLE ${qt(t)} (${d.colQ('id')} ${d.idType}${pk}, ${d.colQ('name')} ${d.valType})${d.createSuffix ?? ''}` })
        expect(created.success, created.message).toBe(true)
        // 先进入工作台（T1 无表树交互，仅需登录态页面），再就地打开插件市场：
        // openToolsPage 的 goto('/')+networkidle 在部分引擎上会因长连接拖死（2026-09-10 实测）。
        await page.addInitScript(() => {
          sessionStorage.setItem('session.localUnlocked', '1')
          localStorage.setItem('workbench.aiPanelCollapsed', 'true')
        })
        await page.goto(`/workspace?connectionId=${dsId}`)
        await expect(page.locator('.workbench-main, .editor').first()).toBeVisible({ timeout: 20_000 })
        await page.waitForTimeout(1000)
        await openLauncherTool(page, '可视化执行计划', { reload: false })
        const dlg = page.locator('.tool-host-dialog, .el-dialog:visible').filter({ hasText: /可视化执行计划|执行计划/ }).last()
        await expect(dlg, '执行计划弹窗应打开').toBeVisible({ timeout: 20_000 })

        // ExecPlan 顶部是裸 el-select（placeholder=选择数据源，无 el-form-item 包裹）；
        // selectedDs 为空时 capability 判定直接禁用分析按钮，必须先选数据源
        const dsSelect = dlg.locator('.el-select').filter({ has: dlg.locator('input[placeholder*="选择数据源"]') }).first()
        const fallbackSelect = dlg.locator('.el-select').first()
        const target = (await dsSelect.count()) > 0 ? dsSelect : fallbackSelect
        await target.click()
        const opt = page.locator('.el-select-dropdown:visible .el-select-dropdown__item')
          .filter({ hasText: `E2E-PlanUI-${engine}` }).last()
        await expect(opt, `计划数据源下拉应有 E2E-PlanUI-${engine}`).toBeVisible({ timeout: 15_000 })
        await opt.click()
        await page.waitForTimeout(800)
        const planDbSelect = dlg.locator('.ep-sql-actions .el-select').nth(1)
        await expect(planDbSelect, '执行计划必须选择数据库上下文').toBeVisible()
        await planDbSelect.click()
        const planDbOption = page.locator('.el-select-dropdown:visible .el-select-dropdown__item')
          .filter({ hasText: new RegExp(`^${d.execDb}$`, 'i') }).first()
        // ClickHouse 的 /metadata/databases 实测 ~30s：下拉项出现要等元数据返回
        await expect(planDbOption, `执行计划数据库下拉应有 ${d.execDb}`).toBeVisible({ timeout: engine === 'ClickHouse' ? 60_000 : 15_000 })
        await planDbOption.click()
        await expect(dlg.getByRole('button', { name: /分析执行计划/ }), '选数据源后分析按钮应启用').toBeEnabled({ timeout: 10_000 })

        // 填 SELECT 并分析
        const sqlBox = dlg.locator('textarea').first()
        await expect(sqlBox).toBeVisible({ timeout: 10_000 })
        await sqlBox.fill(`SELECT * FROM ${qt(t)}`)
        const [res] = await Promise.all([
          page.waitForResponse(r => r.url().includes('/api/sql/explain') && r.request().method() === 'POST', { timeout: 60_000 }),
          dlg.getByRole('button', { name: /分析执行计划/ }).click(),
        ])
        const body = await res.json()
        if (engine === 'DM') {
          // DM8 能力边界（2026-09-10 实测）：EXPLAIN PLAN FOR 报 -2007、ET() 需 INI 开启、
          // V$SQL_PLAN 无 DBA 权限。后端已改为显式报错；契约断言 = 明确失败而非空 data 假成功。
          expect(body.code, 'DM explain 应显式报能力边界错误').not.toBe(200)
          expect(String(body.message ?? ''), 'DM 应给出明确原因').toContain('不支持执行计划')
          await expect
            .poll(async () => dlg.innerText(), { timeout: 20_000, message: '弹窗应显示错误而非空态' })
            .not.toContain('输入 SQL 后点击')
          return
        }
        expect(body.code, `${engine} explain failed: ${String(body.message).slice(0, 160)}`).toBe(200)
        // 有效计划验收：nodes 至少一个节点（operation/table/文本任一）或 rawText 非空；
        // 弹窗渲染要能对应其中内容，不允许仅凭弹窗有文字通过。
        const plan = (body.data ?? {}) as { nodes?: Array<{ operation?: string; table?: string }>; rawText?: string }
        const nodeTexts = (plan.nodes ?? [])
          .map(n => [n.operation, n.table].filter(Boolean).join(' '))
          .filter(Boolean)
        const rawText = String(plan.rawText ?? '').trim()
        expect(
          nodeTexts.length > 0 || rawText.length > 0,
          `${engine} explain 应返回计划节点或原始计划文本，而非空 data`,
        ).toBe(true)
        await expect
          .poll(async () => dlg.innerText(), { timeout: 20_000, message: '计划结果应替换初始空状态' })
          .not.toContain('输入 SQL 后点击')
        const rendered = await dlg.innerText()
        if (nodeTexts.length > 0) {
          const readableParts = (plan.nodes ?? []).flatMap(node => [node.operation, node.table]).filter(Boolean) as string[]
          expect(readableParts.some(part => rendered.includes(part)), `${engine} 应渲染 operation 或 table`).toBe(true)
        } else {
          expect(rendered, `${engine} 应回退显示 rawText 中的目标表`).toContain(t)
        }
      } finally {
        await apiExecuteSql(request, { dataSourceId: dsId, databaseName: d.execDb, sql: `DROP TABLE ${qt(t)}` }).catch(() => undefined)
        await apiDeleteDataSource(request, dsId).catch(() => undefined)
      }
    })

    test('T2 数据导入完整链路：CSV 上传→预览→执行→回查', async ({ page, request }) => {
      test.skip(!dbCfg(), `${engine} 无可用配置`)
      const connName = `E2E-Imp-${engine}-${Date.now()}`
      const dsId = await apiCreateDataSource(request, { ...dbCfg()!, name: connName })
      // 上下文对话框无表选择：ImportWizard 自动取 getTables 字母序第一张表。
      // 夹具表用 aaa 前缀确保排最前（testdata 有 addresses、E2E_TEST 有大写残留表）。
      // Oracle/DM 标识符大写 + 列名大小写敏感：CSV 头与表列都必须大写。
      const t = d.upperName ? `AAAIMP_${Date.now().toString(36).toUpperCase()}` : `aaa_imp_${Date.now().toString(36)}`
      const artifactDir = path.resolve('.tmp', 'imp-30', engine)
      const qt = (n: string) => (d.qualified ? d.qualified(n) : d.q(n))
      try {
        const pk = d.createSuffix ? '' : ' PRIMARY KEY'
        await apiExecuteSql(request, { dataSourceId: dsId, databaseName: d.execDb,
          sql: `CREATE TABLE ${qt(t)} (${d.colQ('id')} ${d.idType}${pk}, ${d.colQ('name')} ${d.valType})${d.createSuffix ?? ''}` })
        await apiEvictMetadataCache(request, dsId)

        await fs.mkdir(artifactDir, { recursive: true })
        const csvPath = path.join(artifactDir, `${t}.csv`)
        const idCol = d.upperName ? 'ID' : 'id'
        const nameCol = d.upperName ? 'NAME' : 'name'
        await fs.writeFile(csvPath, `${idCol},${nameCol}\r\n1,alpha\r\n2,beta\r\n3,gamma\r\n`, 'utf8')

        // 先在工作台建立目标引擎的活动上下文（tab 持久化到 localStorage，reload 后恢复）。
        // 有 ctx 时插件市场工具直接继承当前连接/库（真实用户主路径），不再弹「选择数据源」。
        // 原先依赖「无 ctx 弹选择器」的环境假设在 2026-09-09 被击穿：后端元数据库里残留
        // 任意连接（如 Kafka）都会让 activeCtx 非空，关系型守卫直接拦截。「无 ctx 弹选择器」
        // 路径由 05 号 hermetic mock 覆盖，这里不重复。
        await page.addInitScript(() => {
          sessionStorage.setItem('session.localUnlocked', '1')
          localStorage.setItem('workbench.aiPanelCollapsed', 'true')
        })
        await page.goto(`/workspace?connectionId=${dsId}`)
        await expect(page.locator('.workbench-main, .editor').first()).toBeVisible({ timeout: 20_000 })
        await page.waitForTimeout(1500)
        // 顺序敏感：必须先建 tab 再选连接/库/schema。后选的操作要落在已存在的 activeTab
        // 上，ctx.schemaName 才会流进工具的 getTables（实测先选 schema 再建 tab 会丢 schema）。
        const newTab = page.locator('.wb-tab-bar .el-tabs__new-tab, [title="新标签"], .new-tab-btn').first()
        if (await newTab.isVisible().catch(() => false)) {
          await newTab.click()
          await page.waitForTimeout(1000)
        }
        const connSelect = page.locator('.sql-conn-select').first()
        if (await connSelect.isVisible().catch(() => false) && !(await connSelect.innerText()).includes(connName)) {
          await connSelect.click()
          const connOpt = page.locator('.el-select-dropdown:visible .el-select-dropdown__item').filter({ hasText: connName }).first()
          await expect(connOpt, `连接下拉应有 ${connName}`).toBeVisible({ timeout: 15_000 })
          await connOpt.click()
          await page.waitForTimeout(1000)
        }
        const dbSelect = page.locator('.sql-db-select').first()
        if (await dbSelect.isVisible().catch(() => false)) {
          await dbSelect.click()
          const dbOpt = page.locator('.el-select-dropdown:visible .el-select-dropdown__item').filter({ hasText: new RegExp(`^${d.execDb}$`, 'i') }).first()
          await expect(dbOpt, `库下拉应有 ${d.execDb}`).toBeVisible({ timeout: 15_000 })
          await dbOpt.click()
          await page.waitForTimeout(1200)
        }
        if (d.ctxSchema) {
          const schemaSelect = page.locator('.sql-schema-select').first()
          if (await schemaSelect.isVisible().catch(() => false)) {
            await schemaSelect.click()
            const schemaOpt = page.locator('.el-select-dropdown:visible .el-select-dropdown__item').filter({ hasText: new RegExp(`^${d.ctxSchema}$`, 'i') }).first()
            await expect(schemaOpt, `schema 下拉应有 ${d.ctxSchema}`).toBeVisible({ timeout: 15_000 })
            await schemaOpt.click()
            await page.waitForTimeout(800)
          }
        }

        await openLauncherTool(page, '数据导入', { reload: false })
        // 目标表夹具已在对象树中创建并点击；对 ClickHouse/慢引擎，优先直接继承
        // activeCtx，避免选择器元数据加载阻断。若仍弹选择器则走显式表选。
        const selectorDialog = page.locator('.el-dialog').filter({ hasText: '选择数据源' }).last()
        if (await selectorDialog.isVisible().catch(() => false)) {
          await selectToolConnection(page, connName, d.execDb, {
            schemaName: d.ctxSchema,
            tableName: t,
          })
        }

        const dlg = page.locator('.import-wizard-dialog').last()
        await expect(dlg, '导入向导应打开').toBeVisible({ timeout: 20_000 })
        await expect(dlg, '禁止向其他表导入测试数据').toContainText(`目标表：${t}`)

        // 上传 CSV
        const uploadInput = dlg.locator('input[type="file"]').first()
        await uploadInput.setInputFiles(csvPath)
        await page.waitForTimeout(1500)

        // 步骤向导：上传→预览→映射→执行。所有引擎都必须真实点击「执行导入」；
        // 目标表已由上方向导断言锁定为本轮夹具表，到达按钮不算导入成功。
        for (let step = 0; step < 10; step += 1) {
          const runBtn = dlg.getByRole('button', { name: /执行导入/ }).first()
          if (await runBtn.isVisible().catch(() => false)) {
            await expect(runBtn, `${engine} 执行导入按钮应可用`).toBeEnabled()
            await runBtn.click()
            // ClickHouse 强制走后台导入，结果展示在 .iw-background-task；普通引擎小文件
            // 仍走 .iw-result。两者都必须出现完成状态后才允许库内回查。
            const resultPanel = dlg.locator('.iw-result, .iw-background-task').first()
            await expect(resultPanel, `${engine} 导入结果应显示`).toBeVisible({ timeout: 60_000 })
            if (engine === 'ClickHouse') {
              await expect(resultPanel).toContainText(/后台导入已完成|成功写入: 3/, { timeout: 60_000 })
            }
            break
          }
          const next = dlg.getByRole('button', { name: /下一步/ }).first()
          if (!(await next.isVisible().catch(() => false))) break
          if (await next.isDisabled().catch(() => true)) break
          await next.click()
          await page.waitForTimeout(1800)
        }

        // 行数终验：所有引擎都必须落库 3 行
        await expect
          .poll(async () => {
            const r = await apiExecuteSql(request, { dataSourceId: dsId, databaseName: d.execDb,
              sql: `SELECT COUNT(*) AS c FROM ${qt(t)}` })
            const row = r.data?.[0] ?? {}
            return Number(row[Object.keys(row)[0]] ?? -1)
          }, { timeout: 90_000, message: `${engine} 导入后目标表应为 3 行` })
          .toBe(3)

        // 内容回查：逐行核对导入值，不只数行数（Oracle/DM 列名大写由 colQ 保证）
        const back = await apiExecuteSql(request, { dataSourceId: dsId, databaseName: d.execDb,
          sql: `SELECT ${d.colQ('id')}, ${d.colQ('name')} FROM ${qt(t)} ORDER BY ${d.colQ('id')}` })
        const rows = (back.data ?? []) as Array<Record<string, unknown>>
        const pick = (row: Record<string, unknown>, col: string) => {
          const key = Object.keys(row).find(k => k.toLowerCase() === col.toLowerCase())
          return row[key ?? '']
        }
        expect(rows.map(r => String(pick(r, 'id'))), `${engine} 导入 id 应为 1/2/3`).toEqual(['1', '2', '3'])
        expect(rows.map(r => String(pick(r, 'name'))), `${engine} 导入 name 应逐行一致`).toEqual(['alpha', 'beta', 'gamma'])
      } finally {
        await apiExecuteSql(request, { dataSourceId: dsId, databaseName: d.execDb, sql: `DROP TABLE ${qt(t)}` }).catch(() => undefined)
        await apiDeleteDataSource(request, dsId).catch(() => undefined)
      }
    })

  })
}
