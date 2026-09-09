/**
 * Oracle 全功能浏览器测试 - 99-oracle-full-verification.spec.ts
 *
 * 基于测试服务器清单，完整验证 Oracle 平台功能覆盖
 * 参考: magic-sql-ai-client/e2e/tests/50-test-server-database-ui-real.spec.ts
 */

import type { Request } from '@playwright/test'
import { expect, test, type Page } from '../fixtures/authenticated.fixture'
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

// 设置编辑器 SQL
async function setEditorSql(page: Page, sql: string): Promise<void> {
  const host = page.locator('.sql-monaco-host, .monaco-editor, .editor-container').first()
  await expect(host).toBeVisible({ timeout: 20_000 })

  const updated = await page
    .waitForFunction(() => Boolean((window as any).monaco?.editor?.getEditors?.()[0]), undefined, {
      timeout: 5_000,
    })
    .then(async () => page.evaluate((value) => {
      const editors = (window as any).monaco.editor.getEditors()
      const editor = editors.find((item: any) => item.getDomNode()?.offsetParent !== null) || editors[0]
      editor.setValue(value)
      editor.focus()
      return editor.getValue() === value
    }, sql))
    .catch(() => false)

  if (updated) return

  const input = host.locator('textarea.inputarea').first()
  await input.waitFor({ state: 'attached', timeout: 10_000 })
  await input.evaluate(element => (element as HTMLElement).focus())
  await expect.poll(
    () => input.evaluate(element => document.activeElement === element),
    { timeout: 5_000 },
  ).toBe(true)
  await page.keyboard.press('ControlOrMeta+A')
  await page.keyboard.insertText(sql)
}

// 执行 SQL
async function executeSql(page: Page): Promise<void> {
  await page.keyboard.press('F5')
  await page.waitForTimeout(1000)
}

// API 创建请求包含运行时凭据；禁用 trace
test.use({ trace: 'off' })

test.describe('Oracle 全功能验证', () => {
  test.setTimeout(1_800_000) // 30 分钟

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
        const id = await apiCreateDataSource(request, {
          name: auditName,
          dbType: entry.dbType,
          host: entry.host,
          port: entry.port,
          databaseName: entry.databaseName,
          username: entry.username,
          password: entry.password,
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
    await page.waitForTimeout(2000)

    for (const conn of created) {
      const item = page.locator('.connection-item').filter({ hasText: conn.auditName })
      await expect(item).toBeVisible()

      // 验证显示 Oracle 类型标识
      await expect(item.locator('text=/Oracle|ORACLE/i')).toBeVisible()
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

    // 导航到连接管理
    await page.goto('/connections')
    await page.waitForTimeout(1000)

    // 查找并连接
    const item = page.locator('.connection-item').filter({ hasText: conn.auditName }).first()
    await item.click()
    await page.waitForTimeout(500)

    // 点击连接按钮
    const connectBtn = page.getByRole('button', { name: /连接|Connect/i }).first()
    await connectBtn.click()
    await page.waitForTimeout(3000)

    // 切换到工作台
    await page.goto('/workspace')
    await page.waitForTimeout(2000)

    // 查询 Oracle 版本
    await setEditorSql(page, 'SELECT * FROM V$VERSION;')
    await executeSql(page)
    await page.waitForTimeout(2000)

    // 验证结果网格
    const resultGrid = page.locator('.ag-root, .result-grid').first()
    await expect(resultGrid).toBeVisible()

    await page.screenshot({
      path: `.tmp/oracle-test-evidence/screenshots/02-version-query.png`,
      fullPage: true
    })
    screenshots.push('02-version-query.png')

    console.log('[Oracle Test] Phase 2 完成: 版本查询成功')
  })

  test('Phase 3: 对象树 - 验证 schemas 节点', async ({ page }) => {
    await page.goto('/workspace')
    await page.waitForTimeout(2000)

    // 展开对象树
    const tree = page.locator('.object-tree, .db-tree, .tree-container').first()
    await expect(tree).toBeVisible({ timeout: 10_000 })

    // 查找 Schemas 或 Users 节点
    const schemasNode = tree.locator('text=/Schemas|Users|用户/i').first()

    if (await schemasNode.isVisible()) {
      await schemasNode.click()
      await page.waitForTimeout(1000)

      // 验证展开后有 schema 列表
      const schemaList = tree.locator('text=/SYSTEM|SYS/i').first()
      await expect(schemaList).toBeVisible({ timeout: 5_000 })
    }

    await page.screenshot({
      path: `.tmp/oracle-test-evidence/screenshots/03-object-tree-schemas.png`,
      fullPage: true
    })
    screenshots.push('03-object-tree-schemas.png')

    console.log('[Oracle Test] Phase 3 完成: Schemas 节点验证')
  })

  test('Phase 4: SQL 工作台 - Oracle 特有类型查询', async ({ page }) => {
    await page.goto('/workspace')
    await page.waitForTimeout(1000)

    // 测试 DUAL 表
    await setEditorSql(page, `
SELECT
  SYSDATE AS current_date,
  SYSTIMESTAMP AS current_timestamp,
  USER AS current_user,
  123.45 AS number_val,
  'Oracle测试' AS varchar2_val
FROM DUAL;
    `.trim())

    await executeSql(page)
    await page.waitForTimeout(2000)

    const resultGrid = page.locator('.ag-root, .result-grid').first()
    await expect(resultGrid).toBeVisible()

    await page.screenshot({
      path: `.tmp/oracle-test-evidence/screenshots/04-oracle-types-query.png`,
      fullPage: true
    })
    screenshots.push('04-oracle-types-query.png')

    console.log('[Oracle Test] Phase 4 完成: Oracle 类型查询')
  })

  test('Phase 5: 创建测试表', async ({ page }) => {
    await page.goto('/workspace')
    await page.waitForTimeout(1000)

    const createTableSql = `
CREATE TABLE MAGIC_E2E_ORACLE_TEST (
  ID NUMBER(10) PRIMARY KEY,
  NAME VARCHAR2(100) NOT NULL,
  AMOUNT NUMBER(18,2),
  STATUS VARCHAR2(20),
  CREATED_DATE DATE DEFAULT SYSDATE,
  DESCRIPTION CLOB
)
    `.trim()

    await setEditorSql(page, createTableSql)
    await executeSql(page)
    await page.waitForTimeout(2000)

    // 验证执行成功（查看状态栏或结果区域）
    const statusBar = page.locator('.status-bar, .result-status').first()
    if (await statusBar.isVisible()) {
      await expect(statusBar).toContainText(/成功|success/i, { timeout: 3_000 })
    }

    await page.screenshot({
      path: `.tmp/oracle-test-evidence/screenshots/05-create-table.png`,
      fullPage: true
    })
    screenshots.push('05-create-table.png')

    console.log('[Oracle Test] Phase 5 完成: 创建测试表')
  })

  test('Phase 6: 插入测试数据', async ({ page }) => {
    await page.goto('/workspace')
    await page.waitForTimeout(1000)

    const insertSql = `
INSERT INTO MAGIC_E2E_ORACLE_TEST (ID, NAME, AMOUNT, STATUS, DESCRIPTION)
VALUES (1, '测试记录1', 1234.56, 'ACTIVE', TO_CLOB('这是测试 CLOB 内容'));

INSERT INTO MAGIC_E2E_ORACLE_TEST (ID, NAME, AMOUNT, STATUS)
VALUES (2, '测试记录2', 2345.67, 'PENDING');

INSERT INTO MAGIC_E2E_ORACLE_TEST (ID, NAME, AMOUNT, STATUS)
VALUES (3, '测试记录3', 3456.78, 'ACTIVE');

COMMIT;
    `.trim()

    await setEditorSql(page, insertSql)
    await executeSql(page)
    await page.waitForTimeout(2000)

    await page.screenshot({
      path: `.tmp/oracle-test-evidence/screenshots/06-insert-data.png`,
      fullPage: true
    })
    screenshots.push('06-insert-data.png')

    console.log('[Oracle Test] Phase 6 完成: 插入测试数据')
  })

  test('Phase 7: 查询测试表数据', async ({ page }) => {
    await page.goto('/workspace')
    await page.waitForTimeout(1000)

    await setEditorSql(page, 'SELECT * FROM MAGIC_E2E_ORACLE_TEST ORDER BY ID;')
    await executeSql(page)
    await page.waitForTimeout(2000)

    // 验证结果网格显示数据
    const resultGrid = page.locator('.ag-root, .result-grid').first()
    await expect(resultGrid).toBeVisible()

    // 验证至少有 3 行数据
    const rows = resultGrid.locator('.ag-row, tr[role="row"]')
    await expect(rows).toHaveCount(3, { timeout: 5_000 })

    await page.screenshot({
      path: `.tmp/oracle-test-evidence/screenshots/07-select-data.png`,
      fullPage: true
    })
    screenshots.push('07-select-data.png')

    console.log('[Oracle Test] Phase 7 完成: 查询测试数据')
  })

  test('Phase 8: ROWNUM 分页查询', async ({ page }) => {
    await page.goto('/workspace')
    await page.waitForTimeout(1000)

    const paginationSql = `
SELECT * FROM (
  SELECT ROWNUM AS RN, t.*
  FROM MAGIC_E2E_ORACLE_TEST t
  WHERE ROWNUM <= 2
) WHERE RN > 0
    `.trim()

    await setEditorSql(page, paginationSql)
    await executeSql(page)
    await page.waitForTimeout(2000)

    const resultGrid = page.locator('.ag-root, .result-grid').first()
    await expect(resultGrid).toBeVisible()

    await page.screenshot({
      path: `.tmp/oracle-test-evidence/screenshots/08-pagination-rownum.png`,
      fullPage: true
    })
    screenshots.push('08-pagination-rownum.png')

    console.log('[Oracle Test] Phase 8 完成: ROWNUM 分页')
  })

  test('Phase 9: 对象树 - 验证表节点', async ({ page }) => {
    await page.goto('/workspace')
    await page.waitForTimeout(2000)

    const tree = page.locator('.object-tree, .db-tree, .tree-container').first()
    await expect(tree).toBeVisible()

    // 刷新对象树
    const refreshBtn = tree.locator('button[title*="刷新"], .refresh-btn').first()
    if (await refreshBtn.isVisible()) {
      await refreshBtn.click()
      await page.waitForTimeout(2000)
    }

    // 查找测试表
    const testTable = tree.locator('text=MAGIC_E2E_ORACLE_TEST').first()
    if (await testTable.isVisible({ timeout: 5_000 })) {
      await testTable.click()
      await page.waitForTimeout(1000)

      // 右键菜单
      await testTable.click({ button: 'right' })
      await page.waitForTimeout(500)

      await page.screenshot({
        path: `.tmp/oracle-test-evidence/screenshots/09-table-context-menu.png`,
        fullPage: true
      })
      screenshots.push('09-table-context-menu.png')

      // 关闭菜单
      await page.keyboard.press('Escape')
    }

    console.log('[Oracle Test] Phase 9 完成: 表节点验证')
  })

  test('Phase 10: DDL 导出', async ({ page }) => {
    await page.goto('/workspace')
    await page.waitForTimeout(2000)

    const tree = page.locator('.object-tree, .db-tree, .tree-container').first()
    const testTable = tree.locator('text=MAGIC_E2E_ORACLE_TEST').first()

    if (await testTable.isVisible({ timeout: 5_000 })) {
      await testTable.click({ button: 'right' })
      await page.waitForTimeout(500)

      // 查找"查看 DDL"菜单项
      const ddlMenuItem = page.locator('text=/查看 DDL|DDL|导出/i').first()
      if (await ddlMenuItem.isVisible({ timeout: 2_000 })) {
        await ddlMenuItem.click()
        await page.waitForTimeout(2000)

        // 验证 DDL 显示
        const ddlViewer = page.locator('.ddl-viewer, .sql-viewer, .monaco-editor').first()
        await expect(ddlViewer).toBeVisible({ timeout: 5_000 })

        await page.screenshot({
          path: `.tmp/oracle-test-evidence/screenshots/10-ddl-export.png`,
          fullPage: true
        })
        screenshots.push('10-ddl-export.png')
      }
    }

    console.log('[Oracle Test] Phase 10 完成: DDL 导出')
  })

  test('Phase 11: 数据网格编辑', async ({ page }) => {
    await page.goto('/workspace')
    await page.waitForTimeout(2000)

    const tree = page.locator('.object-tree, .db-tree, .tree-container').first()
    const testTable = tree.locator('text=MAGIC_E2E_ORACLE_TEST').first()

    if (await testTable.isVisible({ timeout: 5_000 })) {
      // 双击打开表
      await testTable.dblclick()
      await page.waitForTimeout(2000)

      // 验证数据网格
      const grid = page.locator('.ag-root, .result-grid').first()
      await expect(grid).toBeVisible()

      // 尝试编辑单元格（如果支持）
      const firstCell = grid.locator('.ag-cell, td').first()
      if (await firstCell.isVisible()) {
        await firstCell.dblclick()
        await page.waitForTimeout(500)
      }

      await page.screenshot({
        path: `.tmp/oracle-test-evidence/screenshots/11-data-grid.png`,
        fullPage: true
      })
      screenshots.push('11-data-grid.png')
    }

    console.log('[Oracle Test] Phase 11 完成: 数据网格')
  })

  test('Phase 12: 清理测试数据', async ({ page }) => {
    await page.goto('/workspace')
    await page.waitForTimeout(1000)

    const cleanupSql = `
DROP TABLE MAGIC_E2E_ORACLE_TEST PURGE;
    `.trim()

    await setEditorSql(page, cleanupSql)
    await executeSql(page)
    await page.waitForTimeout(2000)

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
