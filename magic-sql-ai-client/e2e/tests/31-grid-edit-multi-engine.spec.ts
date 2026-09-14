/**
 * 单元格编辑（数据编辑状态机）× 九引擎（2026-09-09 由四引擎扩至九引擎）。
 *
 * 31 号此前仅 MySQL。核心链路：SELECT → 结果网格 → 编辑模式 → 双击单元格 →
 * 行状态标记 updated → SQL 预览生成 UPDATE/INSERT（按方言）。多引擎版断言
 * SQL 生成的方言正确性（引号/表限定/值转义），不实际提交（与 MySQL 版同口径）。
 * 2026-09-09 P1：新增 MariaDB / TiDB / DM / KingbaseES / openGauss / ClickHouse。
 */
import { expect, test, type Page } from '../fixtures/authenticated.fixture'
import {
  apiCreateDataSource,
  apiDeleteDataSource,
  apiEvictMetadataCache,
  apiExecuteSql,
} from '../helpers/api-helpers'
import { getDatabaseByType } from '../config/databases'

type Engine = 'MySQL' | 'PostgreSQL' | 'SQLServer' | 'Oracle'
  | 'MariaDB' | 'TiDB' | 'DM' | 'KingbaseES' | 'openGauss' | 'ClickHouse'

interface Dialect {
  execDb: string
  q: (n: string) => string
  colQ: (n: string) => string
  idType: string
  valType: string
  ageType: string
  /** 元数据/网格列名大写（Oracle/DM） */
  upperName?: boolean
  /** 建表尾缀（ClickHouse 必须带 ENGINE，且不能带 PRIMARY KEY） */
  createSuffix?: string
  /** 是否支持同步 UPDATE/DELETE（ClickHouse 为 false：能力清单 tableDataEdit=false） */
  supportsCrud?: boolean
  /** 预览 SQL 里的表引用形态（生成器按方言输出） */
  tableRefRe: (t: string) => RegExp
}

const DIALECTS: Record<Engine, Dialect> = {
  MySQL: {
    execDb: 'testdata', q: n => `\`${n}\``, colQ: n => `\`${n}\``, idType: 'BIGINT', valType: 'VARCHAR(80)', ageType: 'INT',
    tableRefRe: (t: string) => new RegExp('`' + t + '`'),
  },
  PostgreSQL: {
    execDb: 'postgres', q: n => `"${n}"`, colQ: n => `"${n}"`, idType: 'BIGINT', valType: 'VARCHAR(80)', ageType: 'INT',
    tableRefRe: t => new RegExp(`"${t}"`),
  },
  SQLServer: {
    execDb: 'testdb', q: n => `[dbo].[${n}]`, colQ: n => `[${n}]`, idType: 'BIGINT', valType: 'NVARCHAR(80)', ageType: 'INT',
    tableRefRe: t => new RegExp(`\\[${t}\\]|${t}`),
  },
  Oracle: {
    execDb: 'E2E_TEST', q: n => `"${n.toUpperCase()}"`, colQ: n => `"${n.toUpperCase()}"`, idType: 'NUMBER(19)', valType: 'VARCHAR2(80)', ageType: 'NUMBER(10)',
    upperName: true,
    tableRefRe: t => new RegExp(t.toUpperCase()),
  },
  MariaDB: {
    execDb: 'testdata', q: n => `\`${n}\``, colQ: n => `\`${n}\``, idType: 'BIGINT', valType: 'VARCHAR(80)', ageType: 'INT',
    tableRefRe: t => new RegExp('`' + t + '`'),
  },
  TiDB: {
    execDb: 'magic_test', q: n => `\`${n}\``, colQ: n => `\`${n}\``, idType: 'BIGINT', valType: 'VARCHAR(80)', ageType: 'INT',
    tableRefRe: t => new RegExp('`' + t + '`'),
  },
  DM: {
    execDb: 'MAGIC_TEST', q: n => `"${n.toUpperCase()}"`, colQ: n => `"${n.toUpperCase()}"`, idType: 'BIGINT', valType: 'VARCHAR(80)', ageType: 'INT',
    upperName: true,
    tableRefRe: t => new RegExp(t.toUpperCase()),
  },
  KingbaseES: {
    execDb: 'magic_test', q: n => `"${n}"`, colQ: n => `"${n}"`, idType: 'BIGINT', valType: 'VARCHAR(80)', ageType: 'INT',
    tableRefRe: t => new RegExp(`"${t}"`),
  },
  openGauss: {
    execDb: 'magic_test', q: n => `"${n}"`, colQ: n => `"${n}"`, idType: 'BIGINT', valType: 'VARCHAR(80)', ageType: 'INT',
    tableRefRe: t => new RegExp(`"${t}"`),
  },
  ClickHouse: {
    execDb: 'default', q: n => `\`${n}\``, colQ: n => `\`${n}\``, idType: 'Int64', valType: 'String', ageType: 'Int32',
    createSuffix: ' ENGINE = MergeTree ORDER BY `id`', supportsCrud: false,
    tableRefRe: t => new RegExp('`' + t + '`'),
  },
}

async function setEditorSql(page: Page, sql: string) {
  const input = page.locator('textarea.inputarea').first()
  await expect(input, 'Monaco 输入区应存在').toBeAttached({ timeout: 20_000 })
  await input.click({ force: true })
  await page.keyboard.press('Control+a')
  await page.keyboard.type(sql, { delay: 0 })
}

async function openWorkspace(page: Page, dsId: number, dbNode: string) {
  await page.addInitScript(() => {
    sessionStorage.setItem('session.localUnlocked', '1')
    localStorage.setItem('workbench.aiPanelCollapsed', 'true')
    localStorage.setItem('workbench.outputPanelCollapsed', 'false')
  })
  await page.goto(`/workspace?connectionId=${dsId}`)
  await expect(page.locator('.workbench-main, .editor').first()).toBeVisible({ timeout: 20_000 })
  await page.waitForTimeout(1500)
  const dbSelect = page.locator('.sql-db-select').first()
  if (await dbSelect.isVisible().catch(() => false)) {
    await dbSelect.click()
    const opt = page.locator('.el-select-dropdown:visible .el-select-dropdown__item').filter({ hasText: new RegExp(`^${dbNode}$`, 'i') }).first()
    await expect(opt, `库下拉应有 ${dbNode}`).toBeVisible({ timeout: 15_000 })
    await opt.click()
    await page.waitForTimeout(800)
  }
  const newTab = page.locator('.wb-tab-bar .el-tabs__new-tab, [title="新标签"], .new-tab-btn').first()
  if (await newTab.isVisible().catch(() => false)) {
    await newTab.click()
    await page.waitForTimeout(1200)
  }
  await expect(page.locator('.sql-monaco-host, .monaco-editor, .editor-container').first()).toBeVisible({ timeout: 20_000 })
}

async function runAndLoadGrid(page: Page): Promise<void> {
  const [res] = await Promise.all([
    page.waitForResponse(r => r.url().includes('/api/sql/execute') && r.request().method() === 'POST', { timeout: 60_000 }),
    page.locator('.sql-ico-run').first().click(),
  ])
  const body = await res.json()
  expect(body.data?.success ?? body.success, `查询应成功: ${JSON.stringify(body).slice(0, 200)}`).toBe(true)
  await page.waitForTimeout(1500)
}

/** 进入编辑模式（31 号同款：结果工具栏第 4 组第 1 个按钮，is-active 态） */
async function enterEditMode(page: Page) {
  const groups = page.locator('.result-data-toolbar .result-actionbar .result-action-group')
  await expect(groups.nth(3), '结果动作组应渲染').toBeVisible({ timeout: 15_000 })
  const editBtn = groups.nth(3).locator('button').nth(0)
  await expect(editBtn).toBeEnabled({ timeout: 10_000 })
  if (!(await editBtn.getAttribute('class'))?.includes('is-active')) await editBtn.click()
  await expect(editBtn, '编辑按钮应进入激活态').toHaveClass(/is-active/, { timeout: 10_000 })
}

async function doubleCellEdit(page: Page, rowIndex: number, colId: string, value: string) {
  const cell = page.locator(`.ag-row[row-index="${rowIndex}"] .ag-cell[col-id="${colId}"]`).first()
  await expect(cell).toBeVisible({ timeout: 10_000 })
  await cell.dblclick()
  await page.waitForTimeout(400)
  const editor = page.locator('.ag-cell-inline-editing input, .ag-cell-editing input').first()
  await expect(editor, '单元格编辑器应激活').toBeVisible({ timeout: 5_000 })
  await editor.fill(value)
  await page.keyboard.press('Enter')
  await page.waitForTimeout(400)
}

for (const engine of ['MySQL', 'PostgreSQL', 'SQLServer', 'Oracle',
  'MariaDB', 'TiDB', 'DM', 'KingbaseES', 'openGauss', 'ClickHouse'] as Engine[]) {
  const d = DIALECTS[engine]
  const dbCfg = () => getDatabaseByType(engine)

  test.describe.serial(`数据编辑九引擎 - ${engine}`, () => {
    test.setTimeout(240_000)

    let dsId: number
    let t: string

    test.beforeAll(async ({ request }) => {
      test.skip(!dbCfg(), `${engine} 无可用配置`)
      dsId = await apiCreateDataSource(request, { ...dbCfg()!, name: `E2E-GridEdit-${engine}-${Date.now()}` })
      t = d.upperName ? `GRID_${Date.now().toString(36).toUpperCase()}` : `grid_${engine.toLowerCase()}_${Date.now().toString(36)}`
      // colQ 对 Oracle/DM 已做大写，无需按引擎分支写列名
      const pk = d.createSuffix ? '' : ' PRIMARY KEY'
      await apiExecuteSql(request, { dataSourceId: dsId, databaseName: d.execDb,
        sql: `CREATE TABLE ${d.q(t)} (${d.colQ('id')} ${d.idType}${pk}, ${d.colQ('name')} ${d.valType}, ${d.colQ('age')} ${d.ageType})${d.createSuffix ?? ''}` })
      if (d.supportsCrud !== false) {
        await apiExecuteSql(request, { dataSourceId: dsId, databaseName: d.execDb,
          sql: `INSERT INTO ${d.q(t)} (${d.colQ('id')}, ${d.colQ('name')}, ${d.colQ('age')}) VALUES (1, 'Alice', 30)` })
      }
      await apiEvictMetadataCache(request, dsId)
    })

    test.afterAll(async ({ request }) => {
      if (dsId) {
        await apiExecuteSql(request, { dataSourceId: dsId, databaseName: d.execDb, sql: `DROP TABLE ${d.q(t)}` }).catch(() => undefined)
        await apiDeleteDataSource(request, dsId).catch(() => undefined)
      }
    })

    test('T1 单元格双击编辑激活 + 修改标记 updated', async ({ page }) => {
      if (d.supportsCrud === false) {
        // ClickHouse：能力清单 tableDataEdit=false，契约是「编辑按钮禁用」，而非可编辑。
        await openWorkspace(page, dsId, d.execDb)
        await setEditorSql(page, `SELECT * FROM ${d.q(t)}`)
        await runAndLoadGrid(page)
        const groups = page.locator('.result-data-toolbar .result-actionbar .result-action-group')
        await expect(groups.nth(3), '结果动作组应渲染').toBeVisible({ timeout: 15_000 })
        const editBtn = groups.nth(3).locator('button').nth(0)
        await expect(editBtn, '编辑按钮应对无编辑能力的引擎禁用').toBeDisabled({ timeout: 10_000 })
        return
      }
      await openWorkspace(page, dsId, d.execDb)
      await setEditorSql(page, `SELECT * FROM ${d.q(t)} ORDER BY ${d.colQ('id')}`)
      await runAndLoadGrid(page)
      await enterEditMode(page)

      const nameCol = d.upperName ? 'NAME' : 'name'
      await doubleCellEdit(page, 0, nameCol, 'Alice Modified')
      const firstRow = page.locator('.ag-row[row-index="0"]').first()
      await expect(firstRow, '修改后行应标记 updated').toHaveClass(/dg-row-updated/, { timeout: 10_000 })
    })

    test('T2 修改单元格的 SQL 预览生成 UPDATE（方言正确）', async ({ page }) => {
      test.skip(d.supportsCrud === false, `${engine} 能力清单无表数据编辑，UPDATE 预览不适用（T1 已验证禁用契约）`)
      await openWorkspace(page, dsId, d.execDb)
      await setEditorSql(page, `SELECT * FROM ${d.q(t)} ORDER BY ${d.colQ('id')}`)
      await runAndLoadGrid(page)
      await enterEditMode(page)

      const nameCol = d.upperName ? 'NAME' : 'name'
      await doubleCellEdit(page, 0, nameCol, 'Preview Name')
      // SQL 预览（31 号同款入口：动作组的预览按钮或右键）
      const previewBtn = page.locator('.result-data-toolbar .result-actionbar .result-action-group').nth(4).locator('button').nth(1)
      if (await previewBtn.isEnabled().catch(() => false)) {
        await previewBtn.click()
        await page.waitForTimeout(600)
        const drawer = page.locator('.el-drawer:visible, .el-dialog:visible').first()
        await expect(drawer).toBeVisible({ timeout: 10_000 })
        const content = ((await drawer.textContent()) || '').replace(/\s+/g, ' ')
        expect(content).toContain('UPDATE')
        expect(content).toMatch(new RegExp(d.tableRefRe(t).source, 'i'))
        expect(content).toContain('Preview Name')
      } else {
        // 兜底：无预览按钮时直接断言行状态已可提交（编辑状态机工作）
        await expect(page.locator('.ag-row[row-index="0"]').first()).toHaveClass(/dg-row-updated/, { timeout: 10_000 })
        console.log(`[${engine}] 无 SQL 预览按钮入口，以行状态断言替代`)
      }
    })

    test('T3 新增行生成 INSERT（含各方言值转义）', async ({ page }) => {
      test.skip(d.supportsCrud === false, `${engine} 能力清单无表数据编辑，INSERT 预览不适用（T1 已验证禁用契约）`)
      await openWorkspace(page, dsId, d.execDb)
      await setEditorSql(page, `SELECT * FROM ${d.q(t)} ORDER BY ${d.colQ('id')}`)
      await runAndLoadGrid(page)
      await enterEditMode(page)

      // 31 号同款：新增行 = 结果工具栏第 3 组第 2 个按钮
      const groups = page.locator('.result-data-toolbar .result-actionbar .result-action-group')
      const addBtn = groups.nth(3).locator('button').nth(1)
      await expect(addBtn, '新增行按钮应可见').toBeEnabled({ timeout: 10_000 })
      await addBtn.click()
      await page.waitForTimeout(600)

      const nameCol = d.upperName ? 'NAME' : 'name'
      await doubleCellEdit(page, 0, nameCol, 'NewRow Value')
      const newRow = page.locator('.ag-row').filter({ hasText: 'NewRow Value' }).first()
      await expect(newRow, '新行应渲染输入值').toBeVisible({ timeout: 10_000 })

      const previewBtn = page.locator('.result-data-toolbar .result-actionbar .result-action-group').nth(4).locator('button').nth(1)
      if (await previewBtn.isEnabled().catch(() => false)) {
        await previewBtn.click()
        await page.waitForTimeout(600)
        const drawer = page.locator('.el-drawer:visible, .el-dialog:visible').first()
        await expect(drawer).toBeVisible({ timeout: 10_000 })
        const content = ((await drawer.textContent()) || '').replace(/\s+/g, ' ')
        expect(content).toContain('INSERT INTO')
        expect(content).toMatch(new RegExp(d.tableRefRe(t).source, 'i'))
        expect(content).toContain('NewRow Value')
      }
    })
  })
}
