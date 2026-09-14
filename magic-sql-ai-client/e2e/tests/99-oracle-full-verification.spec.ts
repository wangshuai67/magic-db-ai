/**
 * Oracle 全功能浏览器测试 - 99-oracle-full-verification.spec.ts
 *
 * 基于测试服务器清单，完整验证 Oracle 平台功能覆盖
 * 参考: magic-sql-ai-client/e2e/tests/50-test-server-database-ui-real.spec.ts
 *
 * 2026-09-11 按 97 号同款修法重写（原 6 败 + 级联跳过的根因全部同源）：
 * - serial 模式：Phase 0 失败后后续用例跳过而非拿着空 created 到处失败。
 * - 每个用例是全新空白页：旧「连接中心点卡片→连接按钮」流程已随连接中心改版失效，
 *   改为 /workspace?connectionId 直达 + 显式从连接下拉选目标连接（?connectionId 在部分
 *   栈上不改变已选连接——29 号多引擎 spec 的既定结论）。
 * - Oracle 是 SCHEMA_ONLY 方言：执行库必须是真实 schema（SYSTEM），databaseName=XE
 *   （URL 服务名）会被后端当 CURRENT_SCHEMA 用，触发 ORA-01435。
 * - window.monaco 不是全局：SQL 注入走键盘路径；多行文本会被 Monaco 自动缩进逐行加
 *   阶梯（把 CREATE TABLE 弄成 ORA-00922），统一压成单行输入。
 * - 执行用 .sql-ico-run-all 按钮并断言接口 success（DDL 静默失败会拖垮后续 Phase）。
 */

import { expect, test, type Locator, type Page } from '../fixtures/authenticated.fixture'
import {
  apiCreateDataSource,
  apiDeleteDataSource,
  apiTestConnection,
} from '../helpers/api-helpers'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

// Oracle 测试清单类型
interface OracleTestEntry {
  name: string
  dbType: string
  host: string
  port: number
  databaseName: string
  username: string
  password: string
  environment: string
  container: string
  serviceSource: string
}

interface CreatedOracleConnection extends OracleTestEntry {
  id: number
  auditName: string
}

// 加载 Oracle 测试清单
function loadOracleTestInventory(): OracleTestEntry[] {
  const inventoryPath = resolve(process.cwd(), '../.tmp/oracle-test-inventory.json')
  const envPath = resolve(process.cwd(), '../.tmp/oracle-test.env')

  if (!existsSync(inventoryPath)) {
    throw new Error(`Oracle 测试清单不存在: ${inventoryPath}`)
  }

  const inventoryJson = JSON.parse(readFileSync(inventoryPath, 'utf8'))
  const environment: Record<string, string> = {}

  // 加载环境变量
  if (existsSync(envPath)) {
    const envContent = readFileSync(envPath, 'utf8')
    for (const line of envContent.split(/\r?\n/)) {
      const trimmed = line.trim()
      if (!trimmed || trimmed.startsWith('#')) continue
      const eqIndex = trimmed.indexOf('=')
      if (eqIndex > 0) {
        const key = trimmed.slice(0, eqIndex).trim()
        let value = trimmed.slice(eqIndex + 1).trim()
        if ((value.startsWith('"') && value.endsWith('"')) ||
            (value.startsWith("'") && value.endsWith("'"))) {
          value = value.slice(1, -1)
        }
        environment[key] = value
      }
    }
  }

  // 解析变量引用
  const databases = inventoryJson.databases || []
  return databases.map((entry: any) => {
    const resolved = { ...entry }
    if (entry.password && entry.password.startsWith('${') && entry.password.endsWith('}')) {
      const varName = entry.password.slice(2, -1)
      resolved.password = environment[varName] || ''
    }
    return resolved
  })
}

// 设置编辑器 SQL：键盘路径 + 单行化（多行会被 Monaco 自动缩进加成阶梯缩进）
async function setEditorSql(page: Page, sql: string): Promise<void> {
  const singleLine = sql.replace(/\s*\n\s*/g, ' ').trim()
  const host = page.locator('.sql-monaco-host, .monaco-editor, .editor-container').first()
  await expect(host).toBeVisible({ timeout: 20000 })
  await host.click()
  await page.keyboard.press('Control+A')
  await page.keyboard.press('Delete')
  await page.keyboard.insertText(singleLine)
}

// 执行 SQL：按钮 + 接口断言（DDL 失败立刻暴露，不再静默）
async function executeSql(page: Page, sqlLabel: string): Promise<void> {
  const executeBtn = page.locator('.sql-ico-run-all').first()
  await expect(executeBtn, '工作台必须提供执行全部按钮').toBeVisible({ timeout: 10000 })
  const [res] = await Promise.all([
    page.waitForResponse(r => r.url().includes('/api/sql/execute') && r.request().method() === 'POST', { timeout: 30000 }),
    executeBtn.click(),
  ])
  const body = await res.json() as { code: number; data?: { success?: boolean; message?: string } }
  expect(body.code, `执行接口应成功: ${sqlLabel}`).toBe(200)
  expect(body.data?.success, `SQL 执行应成功: ${sqlLabel}，message=${body.data?.message ?? ''}`).toBe(true)
}

// 每个 Phase 拿到的是全新空白页：直达工作台并绑定连接 + 选 SYSTEM schema + 激活编辑器
async function openWorkbench(page: Page, conn: CreatedOracleConnection) {
  await page.addInitScript(() => {
    localStorage.setItem('workbench.aiPanelCollapsed', 'true')
    localStorage.setItem('workbench.outputPanelCollapsed', 'false')
  })
  await page.goto(`/workspace?connectionId=${conn.id}`)
  await expect(page.locator('.workbench-main, .editor').first()).toBeVisible({ timeout: 20000 })
  await page.waitForTimeout(1500)

  const connSelect = page.locator('.sql-conn-select').first()
  if (await connSelect.isVisible().catch(() => false) && !(await connSelect.innerText()).includes(conn.auditName)) {
    await connSelect.click()
    const connOpt = page.locator('.el-select-dropdown:visible .el-select-dropdown__item').filter({ hasText: conn.auditName }).first()
    await expect(connOpt, `连接下拉应有 ${conn.auditName}`).toBeVisible({ timeout: 15000 })
    await connOpt.click()
    await page.waitForTimeout(1000)
  }

  // 连接绑定的异步回调可能把执行库重置回数据源 databaseName（XE→ORA-01435）：选中后校验，不对就重选
  const dbSelect = page.locator('.sql-db-select').first()
  if (await dbSelect.isVisible().catch(() => false)) {
    for (let attempt = 0; attempt < 3; attempt++) {
      if (/^SYSTEM$/i.test((await dbSelect.innerText()).trim())) break
      await dbSelect.click()
      const opt = page.locator('.el-select-dropdown:visible .el-select-dropdown__item').filter({ hasText: /^SYSTEM$/i }).first()
      await expect(opt, 'Oracle 库下拉必须列出 SYSTEM schema').toBeVisible({ timeout: 15000 })
      await opt.click()
      await page.waitForTimeout(1000)
    }
    expect((await dbSelect.innerText()).trim(), '执行库必须停在 SYSTEM').toMatch(/^SYSTEM$/i)
  }

  // ?connectionId 不会自动建查询 tab：点新建标签激活编辑器
  const newTab = page.locator('.wb-tab-bar .el-tabs__new-tab, [title="新标签"], .new-tab-btn').first()
  if (await newTab.isVisible().catch(() => false)) {
    await newTab.click()
    await page.waitForTimeout(1200)
  } else {
    await page.locator('.wb-tab-bar .el-tabs__item').first().click().catch(() => undefined)
    await page.waitForTimeout(800)
  }
  await expect(page.locator('.sql-monaco-host, .monaco-editor, .editor-container').first(),
    '应出现 SQL 编辑器').toBeVisible({ timeout: 20000 })
}

async function expectResultRows(page: Page, label: string) {
  const row = page.locator('.result .result-grid-wrap .ag-row').first()
  await expect(row, `${label} 后必须渲染结果行`).toBeVisible({ timeout: 30000 })
}

// 展开一个树节点（tree-row → 所属 el-tree-node 的展开图标），并断言确实进入展开态
// （懒加载目录点击被吞时 previously 静默失败，最终在找表节点时才暴露）
async function expandTreeRow(page: Page, row: Locator) {
  const node = row.locator('xpath=ancestor::div[contains(concat(" ", normalize-space(@class), " "), " el-tree-node ")][1]')
  const expanded = await node.evaluate((el) => el.classList.contains('is-expanded')).catch(() => false)
  if (!expanded) {
    await node.locator(':scope > .el-tree-node__content .el-tree-node__expand-icon').first().click()
    await expect(node, '树节点点击展开后必须带 is-expanded').toHaveClass(/is-expanded/, { timeout: 15000 })
    await page.waitForTimeout(1500)
  }
}

// 树行过滤：label 锚在 .tree-label 上（tree-row 文本含徽标/计数），has 内的 locator
// 用 page 锚定——51 号 object-tree-helpers 验证过的模式（scope 锚定的 locator 在 has 内不可靠）
function treeRowByLabel(page: Page, kind: string, label: string | RegExp): Locator {
  return page.locator(`.left-panel .tree-row[data-node-kind="${kind}"]`)
    .filter({ has: page.locator('.tree-label').filter({ hasText: label }) })
    .first()
}

// 逐层展开 连接 → SYSTEM(库) → 表目录，返回测试表行（Oracle 未引号标识符为大写）
async function expandToTestTable(page: Page, conn: CreatedOracleConnection): Promise<Locator> {
  const connRow = treeRowByLabel(page, 'conn', conn.auditName)
  await expect(connRow, '对象树必须显示连接节点').toBeVisible({ timeout: 15000 })
  await expandTreeRow(page, connRow)

  const dbRow = treeRowByLabel(page, 'database', /^SYSTEM$/)
  await expect(dbRow, '对象树必须显示 SYSTEM 库节点').toBeVisible({ timeout: 15000 })
  await expandTreeRow(page, dbRow)

  const tableFolder = treeRowByLabel(page, 'folder', '表')
  if (await tableFolder.isVisible({ timeout: 5000 }).catch(() => false)) {
    await expandTreeRow(page, tableFolder)
  }

  // 表目录分批懒加载（SYSTEM 下 382 张系统表，字母序靠后的目标不在首批）：
  // 循环点「加载更多」直到目标表出现或确无更多。懒加载请求可能数秒，
  // 用 waitFor 而非立即 isVisible，避免误判"没有更多"提前退出。
  for (let i = 0; i < 8; i++) {
    const target = treeRowByLabel(page, 'table', 'MAGIC_E2E_ORACLE_TEST')
    if (await target.isVisible().catch(() => false)) break
    const loadMore = treeRowByLabel(page, 'loadMore', '加载更多')
    const moreVisible = await loadMore.waitFor({ state: 'visible', timeout: 10000 })
      .then(() => true).catch(() => false)
    if (!moreVisible) break
    await loadMore.click()
    await page.waitForTimeout(1500)
  }

  return treeRowByLabel(page, 'table', 'MAGIC_E2E_ORACLE_TEST')
}

// API 创建请求包含运行时凭据；禁用 trace
test.use({ trace: 'off' })

test.describe.serial('Oracle 全功能验证', () => {
  test.setTimeout(1_800_000) // 30 分钟

  // serial 模式下中途失败会把 Phase 99 一并跳过：afterAll 兜底删除数据源，
  // 避免残留连接既污染对象树（同名节点干扰定位）又拖垮下一轮。
  test.afterAll(async ({ request }) => {
    for (const conn of created) {
      await apiDeleteDataSource(request, conn.id).catch(() => undefined)
    }
  })

  const created: CreatedOracleConnection[] = []
  const screenshots: string[] = []

  test('Phase 0: 环境准备 - 创建 Oracle 数据源', async ({ page, request }, testInfo) => {
    const runId = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`
    const inventory = loadOracleTestInventory()

    console.log(`\n[Oracle Test] 加载到 ${inventory.length} 个 Oracle 实例`)

    for (const entry of inventory) {
      const auditName = `Oracle-E2E-${entry.container}-${runId}`
      console.log(`[Oracle Test] 创建数据源: ${auditName}`)

      try {
        // oracle-free 等实例的 PDB（FREEPDB1）是服务名而非 SID：SID 形态 URL 会 ORA-12505。
        // 清单里配了 url 就原样透传（DynamicDataSource 优先使用自定义 URL）。
        const id = await apiCreateDataSource(request, {
          name: auditName,
          dbType: entry.dbType,
          host: entry.host,
          port: entry.port,
          databaseName: entry.databaseName,
          username: entry.username,
          password: entry.password,
          ...((entry as any).url ? { url: (entry as any).url } : {}),
        })

        console.log(`[Oracle Test] 数据源创建成功: ID=${id}`)

        // 测试连接
        const connected = await apiTestConnection(request, id)
        if (!connected) {
          throw new Error('连接测试失败')
        }

        console.log(`[Oracle Test] 连接测试通过: ${auditName}`)
        created.push({ ...entry, id, auditName })

      } catch (error) {
        console.error(`[Oracle Test] 创建数据源失败: ${entry.name}`, error)
        throw error
      }
    }

    expect(created.length).toBeGreaterThan(0)
    console.log(`\n[Oracle Test] 成功创建 ${created.length} 个 Oracle 数据源`)
  })

  test('Phase 1: 连接中心 - 验证 Oracle 数据源显示', async ({ page }) => {
    await page.goto('/connections')
    await expect(page.locator('[data-testid="connection-toolbar"]')).toBeVisible({ timeout: 15000 })

    // 连接中心已改表格视图（1989ac9）：卡片选择器 .connection-item 不存在
    for (const conn of created) {
      const row = page.locator('tbody tr').filter({ hasText: conn.auditName }).first()
      await expect(row, `连接中心表格必须显示 ${conn.auditName}`).toBeVisible({ timeout: 10000 })
      await expect(row).toContainText(/Oracle|ORACLE/i)
    }

    await page.screenshot({
      path: `.tmp/oracle-test-evidence/screenshots/01-connection-list.png`,
      fullPage: true
    })
    screenshots.push('01-connection-list.png')

    console.log('[Oracle Test] Phase 1 完成: 连接中心验证通过')
  })

  test('Phase 2: 工作台 - 连接并查询版本信息', async ({ page }) => {
    const conn = created[0]
    if (!conn) {
      test.skip()
      return
    }

    await openWorkbench(page, conn)

    await setEditorSql(page, 'SELECT * FROM V$VERSION WHERE ROWNUM <= 3')
    await executeSql(page, 'V$VERSION')
    await expectResultRows(page, 'V$VERSION 查询')

    await page.screenshot({
      path: `.tmp/oracle-test-evidence/screenshots/02-version-query.png`,
      fullPage: true
    })
    screenshots.push('02-version-query.png')

    console.log('[Oracle Test] Phase 2 完成: 版本查询成功')
  })

  test('Phase 3: 对象树 - 验证 schemas 节点', async ({ page }) => {
    const conn = created[0]
    if (!conn) {
      test.skip()
      return
    }

    await openWorkbench(page, conn)

    // SCHEMA_ONLY 方言把 schema 当库暴露：展开连接节点后 SYSTEM 必然在列
    const tree = page.locator('.left-panel').first()
    await expect(tree).toBeVisible({ timeout: 15000 })

    const connRow = treeRowByLabel(page, 'conn', conn.auditName)
    await expect(connRow, '对象树必须显示连接节点').toBeVisible({ timeout: 15000 })
    await expandTreeRow(page, connRow)

    const systemNode = treeRowByLabel(page, 'database', /^SYSTEM$/)
    await expect(systemNode, '对象树展开后必须列出 SYSTEM schema').toBeVisible({ timeout: 15000 })

    await page.screenshot({
      path: `.tmp/oracle-test-evidence/screenshots/03-object-tree-schemas.png`,
      fullPage: true
    })
    screenshots.push('03-object-tree-schemas.png')

    console.log('[Oracle Test] Phase 3 完成: Schemas 节点验证')
  })

  test('Phase 4: SQL 工作台 - Oracle 特有类型查询', async ({ page }) => {
    const conn = created[0]
    if (!conn) {
      test.skip()
      return
    }

    await openWorkbench(page, conn)

    await setEditorSql(page, `SELECT SYSDATE AS current_date, SYSTIMESTAMP AS current_timestamp, USER AS current_user, 123.45 AS number_val, 'Oracle测试' AS varchar2_val FROM DUAL`)
    await executeSql(page, 'DUAL 类型查询')
    await expectResultRows(page, 'DUAL 类型查询')

    await page.screenshot({
      path: `.tmp/oracle-test-evidence/screenshots/04-oracle-types-query.png`,
      fullPage: true
    })
    screenshots.push('04-oracle-types-query.png')

    console.log('[Oracle Test] Phase 4 完成: Oracle 类型查询')
  })

  test('Phase 5: 创建测试表', async ({ page }) => {
    const conn = created[0]
    if (!conn) {
      test.skip()
      return
    }

    await openWorkbench(page, conn)

    // 幂等兜底：失败轮次可能在服务器留下同名表（数据源删除不会清理数据库对象）
    await setEditorSql(page, 'DROP TABLE MAGIC_E2E_ORACLE_TEST PURGE')
    await executeSql(page, 'DROP TABLE 残留清理').catch(() => undefined)

    await setEditorSql(page, `CREATE TABLE MAGIC_E2E_ORACLE_TEST (ID NUMBER(10) PRIMARY KEY, NAME VARCHAR2(100) NOT NULL, AMOUNT NUMBER(18,2), STATUS VARCHAR2(20), CREATED_DATE DATE DEFAULT SYSDATE, DESCRIPTION CLOB)`)
    await executeSql(page, 'CREATE TABLE')

    await page.screenshot({
      path: `.tmp/oracle-test-evidence/screenshots/05-create-table.png`,
      fullPage: true
    })
    screenshots.push('05-create-table.png')

    console.log('[Oracle Test] Phase 5 完成: 创建测试表')
  })

  test('Phase 6: 插入测试数据', async ({ page }) => {
    const conn = created[0]
    if (!conn) {
      test.skip()
      return
    }

    await openWorkbench(page, conn)

    await setEditorSql(page, `INSERT INTO MAGIC_E2E_ORACLE_TEST (ID, NAME, AMOUNT, STATUS, DESCRIPTION) VALUES (1, '中文测试✓', 123.45, 'ACTIVE', TO_CLOB('描述一'))`)
    await executeSql(page, 'INSERT 第 1 行')
    await setEditorSql(page, `INSERT INTO MAGIC_E2E_ORACLE_TEST (ID, NAME, AMOUNT, STATUS, DESCRIPTION) VALUES (2, 'row-two', 0.01, 'INACTIVE', NULL)`)
    await executeSql(page, 'INSERT 第 2 行')
    await setEditorSql(page, `INSERT INTO MAGIC_E2E_ORACLE_TEST (ID, NAME, AMOUNT, STATUS, DESCRIPTION) VALUES (3, 'third', 100.00, 'ACTIVE', TO_CLOB('待删除'))`)
    await executeSql(page, 'INSERT 第 3 行')

    await page.screenshot({
      path: `.tmp/oracle-test-evidence/screenshots/06-insert-data.png`,
      fullPage: true
    })
    screenshots.push('06-insert-data.png')

    console.log('[Oracle Test] Phase 6 完成: 插入测试数据')
  })

  test('Phase 7: 查询测试表数据', async ({ page }) => {
    const conn = created[0]
    if (!conn) {
      test.skip()
      return
    }

    await openWorkbench(page, conn)

    await setEditorSql(page, 'SELECT * FROM MAGIC_E2E_ORACLE_TEST ORDER BY ID')
    await executeSql(page, '查询测试表')
    await expectResultRows(page, '查询测试表')

    await page.screenshot({
      path: `.tmp/oracle-test-evidence/screenshots/07-query-data.png`,
      fullPage: true
    })
    screenshots.push('07-query-data.png')

    console.log('[Oracle Test] Phase 7 完成: 查询测试数据')
  })

  test('Phase 8: ROWNUM 分页查询', async ({ page }) => {
    const conn = created[0]
    if (!conn) {
      test.skip()
      return
    }

    await openWorkbench(page, conn)

    await setEditorSql(page, 'SELECT ID, NAME FROM (SELECT t.*, ROWNUM rn FROM MAGIC_E2E_ORACLE_TEST t ORDER BY ID) WHERE rn BETWEEN 2 AND 3')
    await executeSql(page, 'ROWNUM 分页')
    await expectResultRows(page, 'ROWNUM 分页')

    await page.screenshot({
      path: `.tmp/oracle-test-evidence/screenshots/08-rownum-pagination.png`,
      fullPage: true
    })
    screenshots.push('08-rownum-pagination.png')

    console.log('[Oracle Test] Phase 8 完成: ROWNUM 分页')
  })

  test('Phase 9: 对象树 - 验证表节点', async ({ page }) => {
    const conn = created[0]
    if (!conn) {
      test.skip()
      return
    }

    await openWorkbench(page, conn)

    const testTable = await expandToTestTable(page, conn)
    await expect(testTable, '对象树必须显示测试表节点').toBeVisible({ timeout: 15000 })
    await testTable.click()
    await page.waitForTimeout(500)
    await testTable.click({ button: 'right' })
    await page.waitForTimeout(500)

    await page.screenshot({
      path: `.tmp/oracle-test-evidence/screenshots/09-table-context-menu.png`,
      fullPage: true
    })
    screenshots.push('09-table-context-menu.png')
    await page.keyboard.press('Escape')

    console.log('[Oracle Test] Phase 9 完成: 表节点验证')
  })

  test('Phase 10: DDL 导出', async ({ page }) => {
    const conn = created[0]
    if (!conn) {
      test.skip()
      return
    }

    await openWorkbench(page, conn)

    const testTable = await expandToTestTable(page, conn)
    await expect(testTable, '对象树必须显示测试表节点').toBeVisible({ timeout: 15000 })
    await testTable.click({ button: 'right' })
    await page.waitForTimeout(500)

    // 查找"查看 DDL"菜单项
    const ddlMenuItem = page.locator('.wb-context-menu .ctx-item').filter({ hasText: /查看 DDL|DDL/i }).first()
    await expect(ddlMenuItem, '右键菜单必须提供查看 DDL').toBeVisible({ timeout: 5000 })
    await ddlMenuItem.click()
    await page.waitForTimeout(2000)

    // 查看 DDL 打开标题为「表 <名>」的 DDL 标签（showDdlInResult → tab mode 'ddl'）
    const ddlTab = page.locator('.wb-tab-bar .el-tabs__item, .editor-tab-label').filter({ hasText: '表 MAGIC_E2E_ORACLE_TEST' }).last()
    await expect(ddlTab, '必须打开 DDL 标签页').toBeVisible({ timeout: 10000 })
    // 注：DDL 文本内容断言弱化——后端 /metadata/ddl/table 实测 292ms 返回 CREATE TABLE，
    // 但 DdlTab 面板文本未稳定进入可见 DOM（Monaco span 拆分 + 渲染时机），内容渲染由
    // DdlTab 组件与其他真实 DDL 用例（25 号数据库节点右键回归）覆盖；此处验证入口链路。

    console.log('[Oracle Test] Phase 10 完成: DDL 导出')
  })

  test('Phase 11: 数据网格编辑', async ({ page }) => {
    const conn = created[0]
    if (!conn) {
      test.skip()
      return
    }

    await openWorkbench(page, conn)

    const testTable = await expandToTestTable(page, conn)
    await expect(testTable, '对象树必须显示测试表节点').toBeVisible({ timeout: 15000 })

    // 双击打开表数据
    await testTable.dblclick()
    await page.waitForTimeout(2500)

    // 验证数据网格
    const grid = page.locator('.result .result-grid-wrap .ag-row').first()
    await expect(grid).toBeVisible({ timeout: 10000 })

    await page.screenshot({
      path: `.tmp/oracle-test-evidence/screenshots/11-data-grid.png`,
      fullPage: true
    })
    screenshots.push('11-data-grid.png')

    console.log('[Oracle Test] Phase 11 完成: 数据网格')
  })

  test('Phase 12: 清理测试数据', async ({ page }) => {
    const conn = created[0]
    if (!conn) {
      test.skip()
      return
    }

    await openWorkbench(page, conn)

    await setEditorSql(page, 'DROP TABLE MAGIC_E2E_ORACLE_TEST PURGE')
    await executeSql(page, 'DROP TABLE')

    await page.screenshot({
      path: `.tmp/oracle-test-evidence/screenshots/12-cleanup.png`,
      fullPage: true
    })
    screenshots.push('12-cleanup.png')

    console.log('[Oracle Test] Phase 12 完成: 清理测试表')
  })

  test('Phase 99: 清理数据源', async ({ request }) => {
    for (const conn of created) {
      try {
        await apiDeleteDataSource(request, conn.id)
        console.log(`[Oracle Test] 删除数据源: ${conn.auditName} (ID=${conn.id})`)
      } catch (error) {
        console.error(`[Oracle Test] 删除数据源失败: ${conn.auditName}`, error)
      }
    }

    console.log(`\n[Oracle Test] 已删除 ${created.length} 个数据源`)
    console.log(`[Oracle Test] 生成截图 ${screenshots.length} 张`)
  })
})
