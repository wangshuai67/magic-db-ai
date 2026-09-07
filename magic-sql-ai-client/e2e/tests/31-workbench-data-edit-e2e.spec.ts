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
import {
  apiExecuteSql,
  apiGetDataSourceList,
  type SqlResult,
} from '../helpers/api-helpers'
import { runCleanupActions, runSuccessfulCleanup } from '../helpers/cleanup-helpers'

const TARGET_DATASOURCE_ID = 1
const TARGET_DATABASE_NAME = 'testdata'
const RUN_ID = `${Date.now()}_${Math.random().toString(36).slice(2, 10)}`
const OBJECT_PREFIX = `mdb_e2e_${RUN_ID}`

interface TestContext {
  dsId: number
  dbName: string
  objectPrefix: string
  tableName: string
  noPkTableName: string
}

async function assertTargetDataSource(request: APIRequestContext) {
  const dataSources = await apiGetDataSourceList(request)
  const target = dataSources.find(dataSource => dataSource.id === TARGET_DATASOURCE_ID)
  if (!target) throw new Error(`Target datasource ${TARGET_DATASOURCE_ID} not found`)
  if (target.dbType.toUpperCase() !== 'MYSQL' || target.databaseName !== TARGET_DATABASE_NAME) {
    throw new Error(`Datasource ${TARGET_DATASOURCE_ID} must be MYSQL/${TARGET_DATABASE_NAME}`)
  }
}

async function executeSqlOrThrow(
  request: APIRequestContext,
  ctx: Pick<TestContext, 'dsId' | 'dbName'>,
  sql: string,
  operation: string,
): Promise<SqlResult> {
  const result = await apiExecuteSql(request, {
    dataSourceId: ctx.dsId,
    databaseName: ctx.dbName,
    sql,
  })
  if (!result.success) throw new Error(`${operation} returned success=false: ${result.message || 'no message'}`)
  return result
}

async function assertNoCatalogResidue(request: APIRequestContext, ctx: TestContext) {
  const prefixLength = ctx.objectPrefix.length
  const result = await executeSqlOrThrow(
    request,
    ctx,
    `SELECT TABLE_TYPE AS object_type, TABLE_NAME AS object_name
       FROM information_schema.TABLES
      WHERE TABLE_SCHEMA = '${ctx.dbName}'
        AND LEFT(TABLE_NAME, ${prefixLength}) = '${ctx.objectPrefix}'`,
    'verify data-edit catalog residue',
  )
  if (result.data.length > 0) {
    const residues = result.data.map(row => `${String(row.object_type)}:${String(row.object_name)}`)
    throw new Error(`Data-edit catalog residue found: ${residues.join(', ')}`)
  }
}

async function cleanupTestEnv(request: APIRequestContext, ctx: TestContext) {
  await runCleanupActions([
    {
      label: `drop table ${ctx.noPkTableName}`,
      run: () => runSuccessfulCleanup(`drop table ${ctx.noPkTableName}`, () => apiExecuteSql(request, {
        dataSourceId: ctx.dsId,
        databaseName: ctx.dbName,
        sql: `DROP TABLE IF EXISTS \`${ctx.noPkTableName}\``,
      })),
    },
    {
      label: `drop table ${ctx.tableName}`,
      run: () => runSuccessfulCleanup(`drop table ${ctx.tableName}`, () => apiExecuteSql(request, {
        dataSourceId: ctx.dsId,
        databaseName: ctx.dbName,
        sql: `DROP TABLE IF EXISTS \`${ctx.tableName}\``,
      })),
    },
    {
      label: `verify zero catalog residue for ${ctx.objectPrefix}`,
      run: () => assertNoCatalogResidue(request, ctx),
    },
  ], 'workbench data-edit suite')
}

async function prepareTestEnv(request: APIRequestContext): Promise<TestContext> {
  const ctx: TestContext = {
    dsId: TARGET_DATASOURCE_ID,
    dbName: TARGET_DATABASE_NAME,
    objectPrefix: OBJECT_PREFIX,
    tableName: `${OBJECT_PREFIX}_edit`,
    noPkTableName: `${OBJECT_PREFIX}_no_pk`,
  }
  let setupError: unknown

  try {
    await executeSqlOrThrow(request, ctx, `CREATE TABLE \`${ctx.tableName}\` (
      id INT PRIMARY KEY AUTO_INCREMENT,
      name VARCHAR(50) NOT NULL,
      email VARCHAR(100),
      age INT,
      balance DECIMAL(10,2) DEFAULT 0.00
    )`, 'create editable table')

    await executeSqlOrThrow(request, ctx, `INSERT INTO \`${ctx.tableName}\` (name, email, age, balance) VALUES
      ('Alice', 'alice@test.com', 25, 100.50),
      ('Bob', 'bob@test.com', 30, 200.75),
      ('Charlie', 'charlie@test.com', 35, 300.00)`, 'seed editable table')

    await executeSqlOrThrow(request, ctx, `CREATE TABLE \`${ctx.noPkTableName}\` (
      name VARCHAR(50),
      value INT
    )`, 'create no-primary-key table')

    await executeSqlOrThrow(
      request,
      ctx,
      `INSERT INTO \`${ctx.noPkTableName}\` (name, value) VALUES ('Test', 123)`,
      'seed no-primary-key table',
    )
    return ctx
  } catch (error) {
    setupError = error
    throw error
  } finally {
    if (setupError) {
      try {
        await cleanupTestEnv(request, ctx)
      } catch (cleanupError) {
        throw new AggregateError(
          [setupError, cleanupError],
          'Workbench data-edit setup failed and cleanup also failed',
        )
      }
    }
  }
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

function resultActionGroups(page: Page) {
  return page.locator('.result-data-toolbar .result-actionbar .result-action-group')
}

async function enterEditMode(page: Page) {
  const editBtn = resultActionGroups(page).nth(3).locator('button').nth(0)
  await expect(editBtn).toBeEnabled()
  if (!(await editBtn.getAttribute('class'))?.includes('is-active')) await editBtn.click()
  await expect(editBtn).toHaveClass(/is-active/)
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

  let ctx!: TestContext
  let envPrepared = false

  test.beforeAll(async ({ request }) => {
    await assertTargetDataSource(request)
    ctx = await prepareTestEnv(request)
    envPrepared = true
  })

  test.afterAll(async ({ request }) => {
    if (envPrepared) await cleanupTestEnv(request, ctx)
  })

  test.beforeEach(async ({ errorMonitor }) => {
    errorMonitor.allowRequestFailure(/\/api\/ai\/inline-complete(?:\?|$)/, /ERR_ABORTED|aborted/i)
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

    const firstRow = page.locator('.ag-row[row-index="0"]').first()
    await expect(firstRow).toHaveClass(/dg-row-updated/)

    const previewBtn = resultActionGroups(page).nth(4).locator('button').nth(1)
    await expect(previewBtn).toBeEnabled()
  })

  test('新增行验证 - INSERT SQL 生成正确性', async ({ page }) => {
    await openWorkbench(page, ctx)
    await setEditorSql(page, `SELECT * FROM \`${ctx.tableName}\` ORDER BY id LIMIT 5`)
    await executeSql(page)
    await enterEditMode(page)

    const addBtn = resultActionGroups(page).nth(3).locator('button').nth(1)
    await expect(addBtn).toBeEnabled()
    await addBtn.click()

    // 验证新行出现
    const newRow = page.locator('.ag-row[row-index="0"]').first()
    await expect(newRow).toBeVisible()

    // 填充新行数据
    await doubleCellEdit(page, 0, 'name', 'NewUser')
    await doubleCellEdit(page, 0, 'email', 'newuser@test.com')
    await doubleCellEdit(page, 0, 'age', '28')

    // 打开预览抽屉
    const previewBtn = resultActionGroups(page).nth(4).locator('button').nth(1)
    await previewBtn.click()
    await page.waitForTimeout(500)

    // 验证 INSERT SQL
    const drawer = page.locator('.el-drawer:visible').first()
    await expect(drawer).toBeVisible({ timeout: 10000 })

    const drawerContent = (await drawer.textContent() || '').replace(/\s+/g, ' ')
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
    const previewBtn = resultActionGroups(page).nth(4).locator('button').nth(1)
    await previewBtn.click()
    await page.waitForTimeout(500)

    const drawer = page.locator('.el-drawer:visible').first()
    const drawerContent = (await drawer.textContent() || '').replace(/\s+/g, ' ')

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

    const deleteBtn = resultActionGroups(page).nth(3).locator('button').nth(2)
    await expect(deleteBtn).toBeEnabled()
    await deleteBtn.click()

    // 打开预览
    const previewBtn = resultActionGroups(page).nth(4).locator('button').nth(1)
    await previewBtn.click()
    await page.waitForTimeout(500)

    const drawer = page.locator('.el-drawer:visible').first()
    const drawerContent = (await drawer.textContent() || '').replace(/\s+/g, ' ')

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

    const commitBtn = resultActionGroups(page).nth(4).locator('button').nth(2)
    await expect(commitBtn).toBeEnabled()
    await commitBtn.click()

    const confirmBox = page.locator('.commit-confirm-box')
    await expect(confirmBox).toBeVisible()
    const confirmBtn = confirmBox.locator('.el-message-box__btns button.el-button--primary')
    const responsePromise = page.waitForResponse(
      response => response.url().includes('/api/sql/execute')
        && !response.url().includes('/api/sql/execute/select')
        && response.request().method() === 'POST',
      { timeout: 30000 },
    )
    await confirmBtn.click()
    const response = await responsePromise
    expect(response.status()).toBe(200)
    const responseBody = await response.json()
    expect(responseBody.code).toBe(200)
    expect(responseBody.data?.success, responseBody.data?.message).toBe(true)

    const message = page.locator('.el-message').first()
    await expect(message).toContainText(/成功|完成/, { timeout: 10000 })

    // 通过 API 直接查询数据库验证
    const result = await executeSqlOrThrow(
      request,
      ctx,
      `SELECT age, balance FROM \`${ctx.tableName}\` WHERE id = ${originalId}`,
      'verify committed row update',
    )

    expect(result.data).toHaveLength(1)
    expect(result.data[0].age).toBe(26)
    expect(parseFloat(String(result.data[0].balance))).toBeCloseTo(150.00, 2)
  })

  test('无主键表禁用编辑验证', async ({ page }) => {
    await openWorkbench(page, ctx)
    await setEditorSql(page, `SELECT * FROM \`${ctx.noPkTableName}\` LIMIT 5`)
    await executeSql(page)

    const editBtn = resultActionGroups(page).nth(3).locator('button').nth(0)
    await expect(editBtn).toBeVisible()
    await expect(editBtn).toBeDisabled()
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

    const undoBtn = resultActionGroups(page).nth(4).locator('button').nth(0)
    await expect(undoBtn).toBeEnabled()
    await undoBtn.click()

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

    const duplicateBtn = resultActionGroups(page).nth(3).locator('button').nth(3)
    await expect(duplicateBtn).toBeEnabled()
    await duplicateBtn.click()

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
