import { expect, test, type APIRequestContext, type Locator, type Page } from '../fixtures/authenticated.fixture'
import { apiExecuteSelect, apiExecuteSql, apiGetSqlSafety, apiUpdateSqlSafety } from '../helpers/api-helpers'
import {
  cleanupDataSource,
  closeToolDialogs,
  createTempTable,
  prepareToolDataSource,
} from '../helpers/tools-helpers'

test.skip(!/^(1|true|yes|on)$/i.test(process.env.ENABLE_REAL_DB_TESTS?.trim() || ''), '真实 DB 测试需显式开启')
test.use({ trace: 'off', screenshot: 'off', video: 'off' })

async function findTreeNode(page: Page, label: string | RegExp): Promise<Locator> {
  const labelElement = page
    .locator('.left-panel .tree-label, .left-panel .el-tree-node__label')
    .filter({ hasText: label })
    .first()
  await expect(labelElement).toBeVisible({ timeout: 20_000 })
  return labelElement.locator(
    'xpath=ancestor::div[contains(concat(" ", normalize-space(@class), " "), " el-tree-node ")][1]',
  )
}

async function expandNode(node: Locator): Promise<void> {
  if (!(await node.evaluate(element => element.classList.contains('is-expanded')).catch(() => false))) {
    const icon = node.locator('.el-tree-node__expand-icon').first()
    if (await icon.isVisible().catch(() => false)) await icon.click()
  }
}

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

async function prepareTableNode(
  page: Page,
  connectionName: string,
  databaseName: string,
  tableName: string,
) {
  const connectionNode = await findTreeNode(page, connectionName)
  await expandNode(connectionNode)
  const databaseLabel = connectionNode
    .locator('.tree-label')
    .filter({ hasText: new RegExp(`^${escapeRegExp(databaseName)}$`, 'i') })
    .first()
  await expect(databaseLabel).toBeVisible({ timeout: 20_000 })
  const databaseNode = databaseLabel.locator(
    'xpath=ancestor::div[contains(concat(" ", normalize-space(@class), " "), " el-tree-node ")][1]',
  )
  await expandNode(databaseNode)
  const tableFolderLabel = databaseNode.locator('.tree-label').filter({ hasText: /^表(?:\s*\(\d[\d,]*\))?$/ }).first()
  await expect(tableFolderLabel).toBeVisible({ timeout: 20_000 })
  const tableFolder = tableFolderLabel.locator(
    'xpath=ancestor::div[contains(concat(" ", normalize-space(@class), " "), " el-tree-node ")][1]',
  )
  await expandNode(tableFolder)
  const tableLabel = tableFolder
    .locator('.tree-label, .el-tree-node__label')
    .filter({ hasText: new RegExp(`^${escapeRegExp(tableName)}$`) })
    .first()

  for (let batch = 0; batch < 20 && !(await tableLabel.isVisible().catch(() => false)); batch += 1) {
    const loadMoreLabel = tableFolder
      .locator('.tree-label, .el-tree-node__label')
      .filter({ hasText: /^加载更多/ })
      .first()
    if (!(await loadMoreLabel.isVisible().catch(() => false))) {
      await expect(tableLabel.or(loadMoreLabel), `等待对象树加载 ${tableName}`).toBeVisible({ timeout: 10_000 })
      continue
    }
    const loadMoreNode = loadMoreLabel.locator(
      'xpath=ancestor::div[contains(concat(" ", normalize-space(@class), " "), " el-tree-node ")][1]',
    )
    const visibleLabelCount = await tableFolder.locator('.tree-label, .el-tree-node__label').count()
    await loadMoreNode.locator('.tree-row').first().click()
    await expect.poll(async () => {
      if (await tableLabel.isVisible().catch(() => false)) return true
      return await tableFolder.locator('.tree-label, .el-tree-node__label').count() > visibleLabelCount
    }, {
      timeout: 10_000,
      message: `加载更多后对象树未增加节点: ${tableName}`,
    }).toBe(true)
  }

  await expect(tableLabel, `对象树未加载表 ${tableName}`).toBeVisible({ timeout: 10_000 })
  const tableNode = tableLabel.locator(
    'xpath=ancestor::div[contains(concat(" ", normalize-space(@class), " "), " el-tree-node ")][1]',
  )
  return { tableNode, databaseNode }
}
async function openContextMenu(node: Locator, page: Page): Promise<Locator> {
  const row = node.locator('.tree-row').first()
  await row.scrollIntoViewIfNeeded()
  const box = await row.boundingBox()
  if (!box) throw new Error('tree row has no bounding box')
  await page.mouse.click(box.x + Math.min(120, box.width / 2), box.y + box.height / 2, { button: 'right' })
  const menu = page.locator('.wb-context-menu').first()
  await expect(menu).toBeVisible({ timeout: 10_000 })
  return menu
}

async function openAdvancedGeneratorFromTable(page: Page, tableNode: Locator) {
  const menu = await openContextMenu(tableNode, page)
  const parent = menu.locator('.ctx-item').filter({ hasText: /^生成测试数据/ }).first()
  await expect(parent).toBeVisible()
  await parent.hover()
  const child = parent.locator('.ctx-submenu .ctx-item').filter({ hasText: /^打开高级数据生成器/ }).first()
  await child.click()
  const dialog = page.locator('.tool-form-dialog').filter({ hasText: '数据生成器' }).last()
  await expect(dialog).toBeVisible({ timeout: 20_000 })
  return dialog
}

async function waitGeneratorTaskTerminal(request: APIRequestContext, taskId: string) {
  const terminal = new Set(['SUCCESS', 'PARTIAL_SUCCESS', 'FAILED', 'CANCELLED'])
  const started = Date.now()
  while (Date.now() - started < 60_000) {
    const response = await request.get(`/api/data-generator/tasks/${encodeURIComponent(taskId)}`)
    expect(response.ok()).toBeTruthy()
    const body = await response.json()
    expect(body?.code).toBe(200)
    if (terminal.has(String(body?.data?.status))) return body.data
    await new Promise(resolve => setTimeout(resolve, 500))
  }
  throw new Error(`Data generator task did not become terminal: ${taskId}`)
}

async function deleteGeneratorTasksViaUi(
  page: Page,
  request: APIRequestContext,
  connectionName: string,
  databaseName: string,
  tableName: string,
  taskIds: Iterable<string>,
) {
  const pendingDeletion: string[] = []
  for (const taskId of taskIds) {
    const lookup = await request.get(`/api/data-generator/tasks/${encodeURIComponent(taskId)}`)
    expect(lookup.ok()).toBeTruthy()
    const body = await lookup.json()
    if (body?.code === 404) continue
    expect(body?.code).toBe(200)
    if (['PENDING', 'RUNNING'].includes(String(body?.data?.status))) {
      const cancel = await request.post(`/api/data-generator/tasks/${encodeURIComponent(taskId)}/cancel`)
      expect(cancel.ok()).toBeTruthy()
      expect((await cancel.json())?.code).toBe(200)
      await waitGeneratorTaskTerminal(request, taskId)
    }
    pendingDeletion.push(taskId)
  }
  if (!pendingDeletion.length) return

  await closeToolDialogs(page)
  const { tableNode } = await prepareTableNode(page, connectionName, databaseName, tableName)
  const dialog = await openAdvancedGeneratorFromTable(page, tableNode)
  for (const taskId of pendingDeletion) {
    const button = dialog.getByRole('button', { name: `删除任务 ${taskId}`, exact: true })
    await expect(button).toBeVisible({ timeout: 20_000 })
    await expect(button).toBeEnabled()
    await button.click()
    const box = page.locator('.el-message-box:visible').first()
    await expect(box).toContainText('删除数据生成任务')
    const deleteResponsePromise = page.waitForResponse(response => (
      response.request().method() === 'DELETE'
      && new URL(response.url()).pathname === `/api/data-generator/tasks/${encodeURIComponent(taskId)}`
    ), { timeout: 30_000 })
    await box.getByRole('button', { name: '删除', exact: true }).click()
    const response = await deleteResponsePromise
    expect(response.ok()).toBeTruthy()
    expect((await response.json())?.code).toBe(200)
    await expect(dialog.getByRole('button', { name: `删除任务 ${taskId}`, exact: true })).toHaveCount(0)
  }
}

async function setRule(page: Page, dialog: Locator, columnName: string, label: string, param?: string) {
  const row = dialog.locator('.gen-rules .el-table__row').filter({ hasText: columnName }).first()
  await expect(row).toBeVisible({ timeout: 20_000 })
  const select = row.locator('.el-select')
  const combobox = select.locator('[role="combobox"]').first()
  const listboxId = await combobox.getAttribute('aria-controls')
  await select.locator('.el-select__wrapper').click()
  const listbox = listboxId
    ? page.locator(`#${listboxId}`)
    : page.locator('.el-select__popper:visible').last()
  await expect(listbox).toBeVisible()
  await listbox.getByRole('option', { name: label }).click()
  if (param !== undefined) {
    const input = row.locator('input').last()
    await input.fill(param)
  }
}

async function setNumber(dialog: Locator, label: string, value: string) {
  const input = dialog.locator('.el-form-item').filter({ hasText: label }).locator('input').first()
  await input.fill(value)
  await input.press('Tab')
}

function quoteTableIdentifier(tableName: string, dbType: string) {
  const normalized = dbType.toLowerCase()
  if (normalized.includes('mysql') || normalized.includes('mariadb')) {
    return '`' + tableName.replace(/`/g, '``') + '`'
  }
  if (normalized.includes('sqlserver') || normalized.includes('sql server')) {
    return '[' + tableName.replace(/]/g, ']]') + ']'
  }
  return '"' + tableName.replace(/"/g, '""') + '"'
}

function escapeSqlLiteral(value: string) {
  return value.replace(/'/g, "''")
}

function buildTableExistsSql(tableName: string, dbType: string, databaseName: string) {
  const normalized = dbType.toLowerCase()
  const table = escapeSqlLiteral(tableName)
  if (normalized.includes('mysql') || normalized.includes('mariadb')) {
    const database = escapeSqlLiteral(databaseName)
    return `SELECT COUNT(*) AS total FROM information_schema.tables WHERE table_schema = '${database}' AND table_name = '${table}'`
  }
  if (normalized.includes('postgres')) {
    return `SELECT COUNT(*) AS total FROM information_schema.tables WHERE table_name = '${table}'`
  }
  if (normalized.includes('sqlserver') || normalized.includes('sql server')) {
    return `SELECT COUNT(*) AS total FROM sys.tables WHERE name = '${table}'`
  }
  return `SELECT COUNT(*) AS total FROM sqlite_master WHERE type = 'table' AND name = '${table}'`
}

function buildGeneratorTableDdl(dbType: string) {
  const normalized = dbType.toLowerCase()
  if (normalized.includes('mysql') || normalized.includes('mariadb')) {
    return `CREATE TABLE __TABLE_NAME__ (
      id BIGINT PRIMARY KEY AUTO_INCREMENT,
      seq_no BIGINT NOT NULL UNIQUE,
      name VARCHAR(255) NOT NULL,
      email VARCHAR(320) NOT NULL UNIQUE,
      enabled BOOLEAN NOT NULL,
      created_at DATETIME NOT NULL,
      fixed_tag VARCHAR(255) NOT NULL
    )`
  }
  if (normalized.includes('postgres')) {
    return `CREATE TABLE __TABLE_NAME__ (
      id BIGSERIAL PRIMARY KEY,
      seq_no BIGINT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      email VARCHAR(320) NOT NULL UNIQUE,
      enabled BOOLEAN NOT NULL,
      created_at TIMESTAMP NOT NULL,
      fixed_tag TEXT NOT NULL
    )`
  }
  if (normalized.includes('sqlserver') || normalized.includes('sql server')) {
    return `CREATE TABLE __TABLE_NAME__ (
      id BIGINT IDENTITY(1,1) PRIMARY KEY,
      seq_no BIGINT NOT NULL UNIQUE,
      name NVARCHAR(255) NOT NULL,
      email NVARCHAR(320) NOT NULL UNIQUE,
      enabled BIT NOT NULL,
      created_at DATETIME2 NOT NULL,
      fixed_tag NVARCHAR(255) NOT NULL
    )`
  }
  return `CREATE TABLE __TABLE_NAME__ (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    seq_no INTEGER NOT NULL UNIQUE,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    enabled INTEGER NOT NULL,
    created_at TEXT NOT NULL,
    fixed_tag TEXT NOT NULL
  )`
}

test.describe('真实 DB - 数据生成器加固', () => {
  test('对象树进入、预览零副作用、任务统计、失败统计和刷新恢复均与数据库一致', async ({ page, request }) => {
    test.setTimeout(180_000)
    const { dsId, name, db } = await prepareToolDataSource(request, 'data-generator-hardening', 'Percona Server for MySQL', 'magic_test')
    const createdTaskIds = new Set<string>()
    let tableName = ''

    try {
      tableName = await createTempTable(
        request,
        dsId,
        db.databaseName,
        buildGeneratorTableDdl(db.dbType),
      )
      const tableIdentifier = quoteTableIdentifier(tableName, db.dbType)
      await page.setViewportSize({ width: 1600, height: 1200 })
      await page.addInitScript(() => {
        sessionStorage.setItem('session.localUnlocked', '1')
        localStorage.setItem('workbench.aiPanelCollapsed', 'true')
      })
      await page.goto('/workspace?connectionId=' + dsId)
      const { tableNode, databaseNode } = await prepareTableNode(page, name, db.databaseName, tableName)

      const databaseMenu = await openContextMenu(databaseNode, page)
      await expect(databaseMenu.locator('.ctx-item-label').filter({ hasText: /^批量数据生成/ })).toBeVisible()
      await expect(databaseMenu.locator('.ctx-item-label').filter({ hasText: /^查看数据生成任务$/ })).toBeVisible()
      await page.keyboard.press('Escape')

      const dialog = await openAdvancedGeneratorFromTable(page, tableNode)
      await expect(dialog.locator('.el-select').nth(0)).toContainText(name)
      await expect(dialog.locator('.el-select').nth(1)).toContainText(db.databaseName)
      await expect(dialog.locator('.el-select').nth(2)).toContainText(tableName)
      await expect(dialog.locator('.gen-rules .el-table__row')).toHaveCount(7, { timeout: 20_000 })

      await setRule(page, dialog, 'seq_no', '序列递增', '100')
      await setRule(page, dialog, 'name', '随机姓名')
      await setRule(page, dialog, 'email', '随机邮箱')
      await setRule(page, dialog, 'enabled', '布尔值')
      await setRule(page, dialog, 'created_at', '随机时间')
      await setRule(page, dialog, 'fixed_tag', '固定值', 'E2E_GENERATED')
      await setNumber(dialog, '生成行数', '5')
      await setNumber(dialog, '空值比例', '0')

      await dialog.getByRole('button', { name: '预览数据' }).click()
      await expect(dialog.locator('.gen-preview .el-table__row')).toHaveCount(5, { timeout: 20_000 })
      const before = await apiExecuteSelect(request, {
        dataSourceId: dsId,
        databaseName: db.databaseName,
        sql: `SELECT COUNT(*) AS total FROM ${tableIdentifier}`,
      })
      expect(before.success, before.message).toBe(true)
      expect(Number(before.data[0].total)).toBe(0)

      await dialog.getByRole('button', { name: '生成并插入' }).click()
      const firstCreateResponse = page.waitForResponse(response => (
        response.request().method() === 'POST'
        && new URL(response.url()).pathname === '/api/data-generator/tasks'
      ))
      await page.locator('.el-message-box').getByRole('button', { name: '确定' }).click()
      const firstCreateBody = await (await firstCreateResponse).json()
      const firstTaskId = String(firstCreateBody?.data?.taskId || '')
      expect(firstTaskId).not.toBe('')
      createdTaskIds.add(firstTaskId)
      await expect(dialog.locator('.gen-task')).toContainText('已完成', { timeout: 60_000 })
      await expect(dialog.locator('.gen-task')).toContainText('5 / 5 行')

      const generated = await apiExecuteSelect(request, {
        dataSourceId: dsId,
        databaseName: db.databaseName,
        sql: `SELECT seq_no, name, email, enabled, created_at, fixed_tag FROM ${tableIdentifier} ORDER BY seq_no`,
      })
      expect(generated.success, generated.message).toBe(true)
      expect(generated.data).toHaveLength(5)
      expect(generated.data.map(row => Number(row.seq_no))).toEqual([100, 101, 102, 103, 104])
      expect(new Set(generated.data.map(row => Number(row.seq_no))).size).toBe(5)
      for (const row of generated.data) {
        expect(row.name).not.toBeNull()
        expect(String(row.email)).toMatch(/^[a-z]+@[a-z0-9.-]+\.[a-z]{2,}$/i)
        expect(row.enabled).not.toBeNull()
        expect(row.created_at).not.toBeNull()
        expect(row.fixed_tag).toBe('E2E_GENERATED')
      }

      const existingEmail = String(generated.data[0].email)
      await setRule(page, dialog, 'email', '固定值', existingEmail)
      const strategy = dialog.locator('.el-form-item').filter({ hasText: '错误处理' }).locator('.el-select')
      await strategy.click()
      await page.locator('.el-select-dropdown__item:visible').filter({ hasText: '跳过错误行继续' }).last().click()
      await dialog.getByRole('button', { name: '生成并插入' }).click()
      const secondCreateResponse = page.waitForResponse(response => (
        response.request().method() === 'POST'
        && new URL(response.url()).pathname === '/api/data-generator/tasks'
      ))
      await page.locator('.el-message-box').getByRole('button', { name: '确定' }).click()
      const secondCreateBody = await (await secondCreateResponse).json()
      const secondTaskId = String(secondCreateBody?.data?.taskId || '')
      expect(secondTaskId).not.toBe('')
      createdTaskIds.add(secondTaskId)
      await expect(dialog.locator('.gen-task')).toContainText('部分完成', { timeout: 60_000 })
      await expect(dialog.locator('.gen-task')).toContainText('跳过 5 行')
      await expect(dialog.locator('.gen-task .task-errors')).toBeVisible()

      const afterConflict = await apiExecuteSelect(request, {
        dataSourceId: dsId,
        databaseName: db.databaseName,
        sql: `SELECT COUNT(*) AS total FROM ${tableIdentifier}`,
      })
      expect(afterConflict.success, afterConflict.message).toBe(true)
      expect(Number(afterConflict.data[0].total)).toBe(5)

      await closeToolDialogs(page)
      await page.reload()
      const refreshed = await prepareTableNode(page, name, db.databaseName, tableName)
      const menu = await openContextMenu(refreshed.databaseNode, page)
      await menu.locator('.ctx-item').filter({ hasText: /^查看数据生成任务$/ }).click()
      const recoveredDialog = page.locator('.tool-form-dialog').filter({ hasText: '数据生成器' }).last()
      await expect(recoveredDialog).toBeVisible({ timeout: 20_000 })
      await expect(recoveredDialog.locator('.gen-task-list')).toContainText(tableName)
      await expect(recoveredDialog.locator('.gen-task-list')).toContainText('部分完成')
      await expect(recoveredDialog.locator('.gen-task-list')).toContainText('已完成')

      await deleteGeneratorTasksViaUi(page, request, name, db.databaseName, tableName, createdTaskIds)
      for (const taskId of createdTaskIds) {
        const lookup = await request.get(`/api/data-generator/tasks/${encodeURIComponent(taskId)}`)
        expect(lookup.ok()).toBeTruthy()
        expect((await lookup.json())?.code).toBe(404)
      }
      createdTaskIds.clear()
    } finally {
      try {
        if (tableName && createdTaskIds.size) {
          await deleteGeneratorTasksViaUi(page, request, name, db.databaseName, tableName, createdTaskIds)
        }
      } finally {
        await closeToolDialogs(page)
        try {
          if (tableName) {
            const originalSafety = await apiGetSqlSafety(request)
            try {
              await apiUpdateSqlSafety(request, {
                guardEnabled: false,
                readOnlyDefault: originalSafety.readOnlyDefault,
              })
              await apiExecuteSql(request, {
                dataSourceId: dsId,
                databaseName: db.databaseName,
                sql: `DROP TABLE IF EXISTS ${quoteTableIdentifier(tableName, db.dbType)}`,
              })
              const cleanupCheck = await apiExecuteSelect(request, {
                dataSourceId: dsId,
                databaseName: db.databaseName,
                sql: buildTableExistsSql(tableName, db.dbType, db.databaseName),
              })
              expect(cleanupCheck.success, cleanupCheck.message).toBe(true)
              expect(Number(cleanupCheck.data[0].total), `Temporary table cleanup failed: ${tableName}`).toBe(0)
            } finally {
              await apiUpdateSqlSafety(request, originalSafety)
            }
          }
        } finally {
          await cleanupDataSource(request, dsId)
        }
      }
    }
  })
})