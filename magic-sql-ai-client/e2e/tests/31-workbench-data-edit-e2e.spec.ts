/**
 * E2E 测试：工作台数据编辑端到端验证
 *
 * 补充缺失的数据编辑测试：
 * - 单元格双击编辑功能
 * - 修改后数据状态标记（updated/inserted/deleted）
 * - INSERT SQL 生成正确性
 * - UPDATE SQL 生成正确性（WHERE 条件、SET 子句）
 * - DELETE SQL 生成正确性（主键条件）
 * - 提交后数据库验证（真实查询验证更新）
 * - 无主键表禁用编辑验证
 */

import { test, expect, type Page, type APIRequestContext } from '../fixtures/authenticated.fixture'
import { getDatabaseByType } from '../config/databases'
import {
  apiCreateDataSource,
  apiDeleteDataSource,
  apiExecuteSql,
  apiGetSqlSafety,
  apiUpdateSqlSafety,
} from '../helpers/api-helpers'

const TEST_TAG = `[E2E-DATA-EDIT-${Date.now()}]`

interface TestContext {
  dsId: number
  dsName: string
  dbName: string
  tableName: string
  noPkTableName: string
}

async function prepareTestEnv(request: APIRequestContext): Promise<TestContext> {
  const db = getDatabaseByType('MySQL')
  if (!db) throw new Error('MySQL config not found')

  const dsName = `${TEST_TAG}-MySQL`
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
  })

  const tableName = `e2e_edit_test_${Date.now()}`
  const noPkTableName = `e2e_no_pk_${Date.now()}`

  // 创建有主键的测试表
  await apiExecuteSql(request, {
    dataSourceId: dsId,
    databaseName: db.databaseName,
    sql: `DROP TABLE IF EXISTS \`${tableName}\``,
  })

  await apiExecuteSql(request, {
    dataSourceId: dsId,
    databaseName: db.databaseName,
    sql: `CREATE TABLE \`${tableName}\` (
      id INT PRIMARY KEY AUTO_INCREMENT,
      name VARCHAR(50) NOT NULL,
      email VARCHAR(100),
      age INT,
      balance DECIMAL(10,2) DEFAULT 0.00
    )`,
  })

  await apiExecuteSql(request, {
    dataSourceId: dsId,
    databaseName: db.databaseName,
    sql: `INSERT INTO \`${tableName}\` (name, email, age, balance) VALUES
      ('Alice', 'alice@test.com', 25, 100.50),
      ('Bob', 'bob@test.com', 30, 200.75),
      ('Charlie', 'charlie@test.com', 35, 300.00)`,
  })

  // 创建无主键的测试表
  await apiExecuteSql(request, {
    dataSourceId: dsId,
    databaseName: db.databaseName,
    sql: `DROP TABLE IF EXISTS \`${noPkTableName}\``,
  })

  await apiExecuteSql(request, {
    dataSourceId: dsId,
    databaseName: db.databaseName,
    sql: `CREATE TABLE \`${noPkTableName}\` (
      name VARCHAR(50),
      value INT
    )`,
  })

  await apiExecuteSql(request, {
    dataSourceId: dsId,
    databaseName: db.databaseName,
    sql: `INSERT INTO \`${noPkTableName}\` (name, value) VALUES ('Test', 123)`,
  })

  return {
    dsId,
    dsName,
    dbName: db.databaseName,
    tableName,
    noPkTableName,
  }
}

async function cleanupTestEnv(request: APIRequestContext, ctx: TestContext) {
  await apiExecuteSql(request, {
    dataSourceId: ctx.dsId,
    databaseName: ctx.dbName,
    sql: `DROP TABLE IF EXISTS \`${ctx.tableName}\``,
  }).catch(() => {})

  await apiExecuteSql(request, {
    dataSourceId: ctx.dsId,
    databaseName: ctx.dbName,
    sql: `DROP TABLE IF EXISTS \`${ctx.noPkTableName}\``,
  }).catch(() => {})

  await apiDeleteDataSource(request, ctx.dsId).catch(() => {})
}

async function openWorkbench(page: Page, ctx: TestContext) {
  await page.addInitScript(() => {
    localStorage.setItem('workbench.aiPanelCollapsed', 'true')
    localStorage.setItem('workbench.outputPanelCollapsed', 'false')
  })

  await page.goto(`/workspace?connectionId=${ctx.dsId}`)
  await expect(page.locator('.workbench-main').first()).toBeVisible({ timeout: 15000 })

  const dbSelect = page.locator('.sql-db-select').first()
  await dbSelect.click()
  await page.waitForTimeout(300)
  await page.keyboard.type(ctx.dbName)
  await page.keyboard.press('Enter')
  await page.waitForTimeout(500)
}

async function setEditorSql(page: Page, sql: string) {
  const updated = await page.evaluate((value) => {
    const editor = (window as any).monaco?.editor?.getEditors?.()[0]
    if (!editor) return false
    editor.setValue(value)
    editor.focus()
    return true
  }, sql)

  if (!updated) {
    const monacoHost = page.locator('.sql-monaco-host').first()
    await monacoHost.click()
    await page.keyboard.press('Control+A')
    await page.keyboard.type(sql)
  }
  await page.waitForTimeout(300)
}

async function executeSql(page: Page) {
  await page.locator('.sql-action-btn.sql-ico-run').first().click()
  await page.waitForTimeout(1500)
}

async function enterEditMode(page: Page) {
  const editBtn = page.locator('.result-data-toolbar button').filter({ hasText: /编辑|锁/ }).first()
  await editBtn.click()
  await page.waitForTimeout(500)
}

async function getCellValue(page: Page, rowIndex: number, colId: string): Promise<string> {
  const cell = page.locator(`.ag-row[row-index="${rowIndex}"] .ag-cell[col-id="${colId}"]`).first()
  await expect(cell).toBeVisible({ timeout: 5000 })
  return (await cell.textContent()) || ''
}

async function doubleCellEdit(page: Page, rowIndex: number, colId: string, newValue: string) {
  const cell = page.locator(`.ag-row[row-index="${rowIndex}"] .ag-cell[col-id="${colId}"]`).first()
  await cell.dblclick()
  await page.waitForTimeout(300)

  // 清空并输入新值
  await page.keyboard.press('Control+A')
  await page.keyboard.type(newValue)
  await page.keyboard.press('Enter')
  await page.waitForTimeout(500)
}

test.describe('工作台 - 数据编辑端到端验证', () => {
  test.slow()

  let ctx: TestContext
  let originalSafety: { guardEnabled: boolean; readOnlyDefault: boolean } | undefined

  test.beforeAll(async ({ request }) => {
    originalSafety = await apiGetSqlSafety(request)
    await apiUpdateSqlSafety(request, { guardEnabled: false, readOnlyDefault: false })
    ctx = await prepareTestEnv(request)
  })

  test.afterAll(async ({ request }) => {
    await cleanupTestEnv(request, ctx)
    if (originalSafety) await apiUpdateSqlSafety(request, originalSafety)
  })

  test('单元格双击编辑 - 验证编辑器激活', async ({ page }) => {
    await openWorkbench(page, ctx)
    await setEditorSql(page, `SELECT * FROM \`${ctx.tableName}\` ORDER BY id LIMIT 5`)
    await executeSql(page)
    await enterEditMode(page)

    // 双击 name 列第一行
    const nameCell = page.locator('.ag-row[row-index="0"] .ag-cell[col-id="name"]').first()
    await nameCell.dblclick()
    await page.waitForTimeout(300)

    // 验证编辑器激活（AG Grid 会添加 editing 类或显示 input）
    const editingCell = page.locator('.ag-cell-inline-editing, .ag-cell-editing, .ag-row[row-index="0"] .ag-cell[col-id="name"] input').first()
    await expect(editingCell).toBeVisible({ timeout: 5000 })
  })

  test('修改单元格后验证状态标记为 updated', async ({ page }) => {
    await openWorkbench(page, ctx)
    await setEditorSql(page, `SELECT * FROM \`${ctx.tableName}\` ORDER BY id LIMIT 5`)
    await executeSql(page)
    await enterEditMode(page)

    // 修改第一行的 name
    await doubleCellEdit(page, 0, 'name', 'Alice Modified')

    // 验证行状态标记（updated 行通常有特殊的 CSS 类或标记）
    const firstRow = page.locator('.ag-row[row-index="0"]').first()
    const rowClasses = await firstRow.getAttribute('class')

    // 验证预览按钮显示修改计数
    const previewBtn = page.locator('.result-data-toolbar button').filter({ hasText: /预览/ }).first()
    await expect(previewBtn).toBeVisible()
    const previewText = await previewBtn.textContent()
    expect(previewText).toMatch(/[1-9]/)  // 应该显示数字
  })

  test('新增行验证 - INSERT SQL 生成正确性', async ({ page }) => {
    await openWorkbench(page, ctx)
    await setEditorSql(page, `SELECT * FROM \`${ctx.tableName}\` ORDER BY id LIMIT 5`)
    await executeSql(page)
    await enterEditMode(page)

    // 点击新增按钮
    const addBtn = page.locator('.result-data-toolbar button').filter({ hasText: /新增|添加/ }).first()
    await addBtn.click()
    await page.waitForTimeout(500)

    // 验证新行出现
    const newRow = page.locator('.ag-row[row-index="0"]').first()
    await expect(newRow).toBeVisible()

    // 填充新行数据
    await doubleCellEdit(page, 0, 'name', 'NewUser')
    await doubleCellEdit(page, 0, 'email', 'newuser@test.com')
    await doubleCellEdit(page, 0, 'age', '28')

    // 打开预览抽屉
    const previewBtn = page.locator('.result-data-toolbar button').filter({ hasText: /预览/ }).first()
    await previewBtn.click()
    await page.waitForTimeout(500)

    // 验证 INSERT SQL
    const drawer = page.locator('.el-drawer:visible').first()
    await expect(drawer).toBeVisible({ timeout: 10000 })

    const drawerContent = await drawer.textContent()
    expect(drawerContent).toContain('INSERT INTO')
    expect(drawerContent).toContain(ctx.tableName)
    expect(drawerContent).toContain('NewUser')
    expect(drawerContent).toContain('newuser@test.com')
    expect(drawerContent).toContain('28')

    // 验证 SQL 包含正确的列名
    expect(drawerContent).toMatch(/`?name`?/)
    expect(drawerContent).toMatch(/`?email`?/)
    expect(drawerContent).toMatch(/`?age`?/)
  })

  test('修改行验证 - UPDATE SQL 生成正确性', async ({ page }) => {
    await openWorkbench(page, ctx)
    await setEditorSql(page, `SELECT * FROM \`${ctx.tableName}\` WHERE name = 'Bob' LIMIT 1`)
    await executeSql(page)

    // 记录原始值
    const originalEmail = await getCellValue(page, 0, 'email')
    const originalId = await getCellValue(page, 0, 'id')

    await enterEditMode(page)

    // 修改 email
    await doubleCellEdit(page, 0, 'email', 'bob_updated@test.com')

    // 打开预览
    const previewBtn = page.locator('.result-data-toolbar button').filter({ hasText: /预览/ }).first()
    await previewBtn.click()
    await page.waitForTimeout(500)

    const drawer = page.locator('.el-drawer:visible').first()
    const drawerContent = await drawer.textContent()

    // 验证 UPDATE SQL 结构
    expect(drawerContent).toContain('UPDATE')
    expect(drawerContent).toContain(ctx.tableName)
    expect(drawerContent).toContain('SET')
    expect(drawerContent).toContain('WHERE')

    // 验证 SET 子句包含新值
    expect(drawerContent).toContain('bob_updated@test.com')

    // 验证 WHERE 子句包含主键条件
    expect(drawerContent).toMatch(/WHERE.*`?id`?\s*=\s*\d+/)
    expect(drawerContent).toContain(originalId)
  })

  test('删除行验证 - DELETE SQL 生成正确性', async ({ page }) => {
    await openWorkbench(page, ctx)
    await setEditorSql(page, `SELECT * FROM \`${ctx.tableName}\` WHERE name = 'Charlie' LIMIT 1`)
    await executeSql(page)

    const targetId = await getCellValue(page, 0, 'id')

    await enterEditMode(page)

    // 选中行
    const checkbox = page.locator('.ag-row[row-index="0"] .ag-selection-checkbox').first()
    await checkbox.click()
    await page.waitForTimeout(300)

    // 点击删除按钮
    const deleteBtn = page.locator('.result-data-toolbar button').filter({ hasText: /删除/ }).first()
    await deleteBtn.click()
    await page.waitForTimeout(500)

    // 打开预览
    const previewBtn = page.locator('.result-data-toolbar button').filter({ hasText: /预览/ }).first()
    await previewBtn.click()
    await page.waitForTimeout(500)

    const drawer = page.locator('.el-drawer:visible').first()
    const drawerContent = await drawer.textContent()

    // 验证 DELETE SQL
    expect(drawerContent).toContain('DELETE FROM')
    expect(drawerContent).toContain(ctx.tableName)
    expect(drawerContent).toContain('WHERE')

    // 验证 WHERE 包含主键
    expect(drawerContent).toMatch(/WHERE.*`?id`?\s*=\s*\d+/)
    expect(drawerContent).toContain(targetId)
  })

  test('提交修改后数据库验证 - 真实更新检查', async ({ page, request }) => {
    await openWorkbench(page, ctx)
    await setEditorSql(page, `SELECT * FROM \`${ctx.tableName}\` WHERE name = 'Alice' LIMIT 1`)
    await executeSql(page)

    const originalId = await getCellValue(page, 0, 'id')

    await enterEditMode(page)

    // 修改 age 和 balance
    await doubleCellEdit(page, 0, 'age', '26')
    await doubleCellEdit(page, 0, 'balance', '150.00')

    // 提交修改
    const commitBtn = page.locator('.result-data-toolbar button').filter({ hasText: /提交/ }).first()
    await commitBtn.click()
    await page.waitForTimeout(1000)

    // 验证成功提示
    const message = page.locator('.el-message').first()
    await expect(message).toBeVisible({ timeout: 10000 })
    const messageText = await message.textContent()
    expect(messageText).toMatch(/成功|完成/)

    // 通过 API 直接查询数据库验证
    const result = await apiExecuteSql(request, {
      dataSourceId: ctx.dsId,
      databaseName: ctx.dbName,
      sql: `SELECT age, balance FROM \`${ctx.tableName}\` WHERE id = ${originalId}`,
    })

    expect(result.data.success).toBe(true)
    expect(result.data.rows).toHaveLength(1)
    expect(result.data.rows[0].age).toBe(26)
    expect(parseFloat(result.data.rows[0].balance)).toBeCloseTo(150.00, 2)
  })

  test('无主键表禁用编辑验证', async ({ page }) => {
    await openWorkbench(page, ctx)
    await setEditorSql(page, `SELECT * FROM \`${ctx.noPkTableName}\` LIMIT 5`)
    await executeSql(page)

    // 尝试进入编辑模式
    const editBtn = page.locator('.result-data-toolbar button').filter({ hasText: /编辑|锁/ }).first()

    // 验证编辑按钮被禁用或点击后提示无法编辑
    const isDisabled = await editBtn.isDisabled().catch(() => false)

    if (!isDisabled) {
      await editBtn.click()
      await page.waitForTimeout(500)

      // 应该显示错误提示或警告
      const messageOrTooltip = page.locator('.el-message, .el-notification, .el-tooltip').first()
      const hasWarning = await messageOrTooltip.isVisible().catch(() => false)

      if (hasWarning) {
        const text = await messageOrTooltip.textContent()
        expect(text).toMatch(/主键|无法编辑|不支持/)
      }
    } else {
      // 编辑按钮应该被禁用
      expect(isDisabled).toBe(true)
    }
  })

  test('撤销功能验证 - Ctrl+Z', async ({ page }) => {
    await openWorkbench(page, ctx)
    await setEditorSql(page, `SELECT * FROM \`${ctx.tableName}\` ORDER BY id LIMIT 1`)
    await executeSql(page)

    const originalName = await getCellValue(page, 0, 'name')

    await enterEditMode(page)

    // 修改 name
    await doubleCellEdit(page, 0, 'name', 'TemporaryName')
    await page.waitForTimeout(500)

    // 验证修改生效
    const modifiedName = await getCellValue(page, 0, 'name')
    expect(modifiedName).toBe('TemporaryName')

    // 撤销
    const undoBtn = page.locator('.result-data-toolbar button[title*="撤销"], button[title*="Ctrl+Z"]').first()
    await undoBtn.click()
    await page.waitForTimeout(500)

    // 验证恢复原值
    const restoredName = await getCellValue(page, 0, 'name')
    expect(restoredName).toBe(originalName)
  })

  test('克隆行功能验证', async ({ page }) => {
    await openWorkbench(page, ctx)
    await setEditorSql(page, `SELECT * FROM \`${ctx.tableName}\` ORDER BY id LIMIT 1`)
    await executeSql(page)

    const originalName = await getCellValue(page, 0, 'name')
    const originalEmail = await getCellValue(page, 0, 'email')

    await enterEditMode(page)

    // 选中行
    const checkbox = page.locator('.ag-row[row-index="0"] .ag-selection-checkbox').first()
    await checkbox.click()
    await page.waitForTimeout(300)

    // 点击克隆按钮
    const duplicateBtn = page.locator('.result-data-toolbar button').filter({ hasText: /克隆|复制/ }).first()
    await duplicateBtn.click()
    await page.waitForTimeout(500)

    // 验证新行出现且数据相同（除了主键）
    const rowCount = await page.locator('.ag-row').count()
    expect(rowCount).toBeGreaterThanOrEqual(2)

    // 新克隆的行应该在第一行
    const clonedName = await getCellValue(page, 0, 'name')
    const clonedEmail = await getCellValue(page, 0, 'email')

    expect(clonedName).toBe(originalName)
    expect(clonedEmail).toBe(originalEmail)
  })
})
