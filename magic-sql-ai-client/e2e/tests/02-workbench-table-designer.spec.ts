import { test, expect, type APIRequestContext, type Page, type Locator } from '../fixtures/authenticated.fixture'
import { getRelationalDatabases, getDatabaseByType, type DatabaseConfig } from '../config/databases'
import { getDesignerDialect } from '../config/designer-dialects'
import { selectDataSource } from '../helpers/ui-helpers'
import {
  apiCreateDataSource,
  apiDeleteDataSource,
  apiEvictMetadataCache,
  apiExecuteSql,
  apiGetDatabases,
  apiGetSqlSafety,
  apiGetTableDetail,
  apiGetTables,
  apiTestConnection,
  apiUpdateSqlSafety,
} from '../helpers/api-helpers'
import {
  buildCreateTableSql,
  createFixtureTableForDialect,
  expectDdlContains,
  fillDesignerColumn,
  forceDropTableForDialect,
  quoteIdentifier,
} from '../helpers/designer-helpers'

const TEST_TAG = `[E2E-WB-DESIGNER-${Date.now()}]`
const MYSQL_TEST_DATABASE = 'testdata'
const MYSQL_RUN_ID = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`
const MYSQL_OBJECT_PREFIX = `mdb_e2e_${MYSQL_RUN_ID}_`
const MYSQL_OWNED_TABLE = /^mdb_e2e_[a-z0-9]+_[a-z0-9_]+$/

type CleanupStep = { label: string; run: () => Promise<unknown> }

function mysqlFixtureTableName(suffix: string): string {
  const tableName = `${MYSQL_OBJECT_PREFIX}${suffix}`
  if (!MYSQL_OWNED_TABLE.test(tableName) || tableName.length > 64) {
    throw new Error(`Invalid MySQL fixture table name: ${tableName}`)
  }
  return tableName
}

function assertMySqlFixtureScope(databaseName: string, tableName: string): void {
  if (databaseName !== MYSQL_TEST_DATABASE) {
    throw new Error(`Refusing MySQL fixture write outside ${MYSQL_TEST_DATABASE}: ${databaseName}`)
  }
  if (!tableName.startsWith(MYSQL_OBJECT_PREFIX) || !MYSQL_OWNED_TABLE.test(tableName)) {
    throw new Error(`Refusing MySQL fixture write outside this run: ${tableName}`)
  }
}

async function prepareDataSource(request: APIRequestContext) {
  const db = getDatabaseByType('MySQL')
  if (!db) throw new Error('No MySQL database config is available for table designer E2E')
  if (db.databaseName !== MYSQL_TEST_DATABASE) {
    throw new Error(`MySQL table designer E2E requires ${MYSQL_TEST_DATABASE}, received ${db.databaseName}`)
  }

  const name = `${TEST_TAG}-${db.dbType}`
  const dsId = await apiCreateDataSource(request, {
    name,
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
  return { dsId, name, db }
}

async function chooseSelectOption(page: Page, trigger: string, label: string) {
  const triggerEl = page.locator(trigger).first()
  await triggerEl.click()
  await page.waitForTimeout(500)
  // Element Plus filterable select: clear current value, type to filter, press Enter.
  await page.keyboard.press('Control+a')
  await page.keyboard.press('Delete')
  await page.keyboard.type(label)
  await page.waitForTimeout(500)
  await page.keyboard.press('Enter')
  await page.waitForTimeout(500)
}

const dbListReadyDsIds = new Set<number>()

async function openWorkbenchWithDs(page: Page, dsId: number, name: string, databaseName: string, request?: APIRequestContext) {
  await page.addInitScript(() => {
    localStorage.setItem('workbench.aiPanelCollapsed', 'true')
    localStorage.setItem('workbench.outputPanelCollapsed', 'false')
  })
  await page.goto(`/workspace?connectionId=${dsId}`)
  await expect(page.locator('.workbench-main, .editor').first()).toBeVisible({ timeout: 15000 })

  const connSelect = page.locator('.sql-conn-select')
  await expect(connSelect).toBeVisible({ timeout: 15000 })
  if (!(await connSelect.textContent())?.includes(name)) {
    await selectDataSource(page, name)
    await page.waitForTimeout(500)
  }

  if (request && !dbListReadyDsIds.has(dsId)) {
    let lastDbList: string[] = []
    await expect.poll(async () => {
      lastDbList = await apiGetDatabases(request, dsId)
      return lastDbList.includes(databaseName)
    }, {
      timeout: 60000,
      message: `等待数据源 ${dsId} 的数据库列表加载完成，当前列表: ${JSON.stringify(lastDbList)}`,
    }).toBe(true)
    dbListReadyDsIds.add(dsId)
  }

  await chooseSelectOption(page, '.sql-db-select', databaseName)
  await expect(page.locator('.sql-db-select')).toContainText(databaseName, { timeout: 10000 })
}

function exactLabelFilter(label: string | RegExp): string | RegExp {
  if (typeof label === 'string') {
    return new RegExp('^' + label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$')
  }
  return label
}

async function findTreeNode(page: Page, label: string | RegExp) {
  const labelEl = page.locator('.left-panel .tree-label, .left-panel .el-tree-node__label').filter({ hasText: exactLabelFilter(label) }).first()
  await expect(labelEl).toBeVisible({ timeout: 15000 })
  const node = labelEl.locator('xpath=ancestor::div[contains(concat(" ", normalize-space(@class), " "), " el-tree-node ")][1]')
  await expect(node).toBeVisible({ timeout: 15000 })
  return node
}

async function ensureExpanded(page: Page, node: Locator, expandTimeout = 10_000) {
  await node.scrollIntoViewIfNeeded({ block: 'center' })
  const expandIcon = node.locator('.el-tree-node__expand-icon').first()
  const isExpanded = await node.evaluate((el) => el.classList.contains('is-expanded')).catch(() => false)
  const iconCount = await expandIcon.count()
  if (!isExpanded && iconCount > 0) {
    await expandIcon.click({ force: true })
    await expect.poll(async () => await node.evaluate((el) => el.classList.contains('is-expanded')).catch(() => false), {
      timeout: expandTimeout,
      message: '等待节点展开',
    }).toBe(true)
    await page.waitForTimeout(500)
  }
}

async function findChildNode(parent: Locator, label: string | RegExp) {
  const labelEl = parent.locator('.tree-label, .el-tree-node__label').filter({ hasText: exactLabelFilter(label) }).first()
  await expect(labelEl).toBeVisible({ timeout: 15000 })
  const node = labelEl.locator('xpath=ancestor::div[contains(concat(" ", normalize-space(@class), " "), " el-tree-node ")][1]')
  await expect(node).toBeVisible({ timeout: 15000 })
  return node
}

async function openTablesFolderContextMenu(page: Page, connName: string, dbName: string, schemaName?: string, expandTimeout = 10_000) {
  const connNode = await findTreeNode(page, connName)
  await ensureExpanded(page, connNode, expandTimeout)
  let target = await findChildNode(connNode, dbName)
  await ensureExpanded(page, target, expandTimeout)
  if (schemaName) {
    target = await findChildNode(target, schemaName)
    await ensureExpanded(page, target, expandTimeout)
  }
  const folderNode = await findChildNode(target, /表|Tables/i)
  await ensureExpanded(page, folderNode, expandTimeout)
  await folderNode.scrollIntoViewIfNeeded()
  await folderNode.locator('.tree-row').first().click({ button: 'right', force: true })
  const menu = page.locator('.wb-context-menu').first()
  await expect(menu).toBeVisible({ timeout: 10000 })
  return menu
}

async function fillSecondDesignerColumn(page: Page, columnName: string) {
  const rows = page.locator('.td-col-table .el-table__row')
  await expect(rows.nth(1)).toBeVisible({ timeout: 10000 })
  const lastRow = rows.last()
  const nameInput = lastRow.locator('.el-input input:not([type="checkbox"]), input.el-input__inner:not([type="checkbox"])').first()
  await expect(nameInput).toBeVisible({ timeout: 10000 })
  await nameInput.fill(columnName)
  await nameInput.blur()
}

async function findTableNodeWithPagination(tablesFolder: Locator, tableName: string) {
  for (let batch = 0; batch < 100; batch += 1) {
    const tableLabel = tablesFolder
      .locator('.tree-label, .el-tree-node__label')
      .filter({ hasText: exactLabelFilter(tableName) })
      .first()
    if (await tableLabel.isVisible().catch(() => false)) {
      const tableNode = tableLabel.locator('xpath=ancestor::div[contains(concat(" ", normalize-space(@class), " "), " el-tree-node ")][1]')
      await expect(tableNode).toBeVisible({ timeout: 15000 })
      return tableNode
    }

    const loadMoreRow = tablesFolder.locator('.tree-row.is-load-more').first()
    if (!(await loadMoreRow.isVisible().catch(() => false))) break
    const previousRowCount = await tablesFolder.locator('.tree-row').count()
    await loadMoreRow.scrollIntoViewIfNeeded()
    await loadMoreRow.click()
    await expect.poll(
      () => tablesFolder.locator('.tree-row').count(),
      { timeout: 10000, message: `Waiting for the next table batch while locating ${tableName}` },
    ).toBeGreaterThan(previousRowCount)
  }

  return findChildNode(tablesFolder, tableName)
}

async function openTableContextMenu(page: Page, connName: string, dbName: string, tableName: string, schemaName?: string, expandTimeout = 10_000) {
  const search = page.getByPlaceholder('搜索对象…')
  if (await search.isVisible().catch(() => false)) {
    await search.fill(tableName)
    await page.waitForTimeout(800)
    const tableNodeFromSearch = await findTreeNode(page, tableName).catch(() => null)
    if (tableNodeFromSearch) {
      await tableNodeFromSearch.locator('.tree-row').first().click({ button: 'right', force: true })
      const menu = page.locator('.wb-context-menu').first()
      await expect(menu).toBeVisible({ timeout: 10000 })
      await search.clear()
      return menu
    }
    await search.clear()
  }

  const connNode = await findTreeNode(page, connName)
  await ensureExpanded(page, connNode, expandTimeout)
  let target = await findChildNode(connNode, dbName)
  await ensureExpanded(page, target, expandTimeout)
  if (schemaName) {
    target = await findChildNode(target, schemaName)
    await ensureExpanded(page, target, expandTimeout)
  }
  const folderNode = await findChildNode(target, /表|Tables/i)
  await ensureExpanded(page, folderNode, expandTimeout)
  let tableNode = await findTableNodeWithPagination(folderNode, tableName).catch(() => null)

  if (!tableNode) {
    await folderNode.locator('.tree-row').first().click({ button: 'right', force: true })
    const refreshMenu = page.locator('.wb-context-menu').first()
    await expect(refreshMenu).toBeVisible({ timeout: 10000 })
    const refreshItem = refreshMenu.locator('.ctx-item').filter({ hasText: '刷新' }).first()
    await expect(refreshItem).toBeVisible({ timeout: 10000 })
    const refreshResponse = page.waitForResponse((res) =>
      res.url().includes('/api/metadata/tables') && res.request().method() === 'GET',
      { timeout: 30000 },
    ).catch(() => null)
    await refreshItem.click()
    const response = await refreshResponse
    if (response) expect(response.ok(), await response.text()).toBeTruthy()
    await ensureExpanded(page, folderNode, expandTimeout)
    tableNode = await findTableNodeWithPagination(folderNode, tableName)
  }

  await tableNode.scrollIntoViewIfNeeded()
  await tableNode.locator('.tree-row').first().click({ button: 'right', force: true })
  const menu = page.locator('.wb-context-menu').first()
  await expect(menu).toBeVisible({ timeout: 10000 })
  return menu
}

async function createFixtureTable(request: APIRequestContext, dsId: number, databaseName: string, tableName: string) {
  assertMySqlFixtureScope(databaseName, tableName)
  const createResult = await apiExecuteSql(request, {
    dataSourceId: dsId,
    databaseName,
    sql: `CREATE TABLE \`${tableName}\` (id BIGINT NOT NULL AUTO_INCREMENT, name VARCHAR(80), val INT DEFAULT 0, PRIMARY KEY (id))`,
  })
  expect(createResult.success, createResult.message || `Failed to create fixture table ${tableName}`).toBe(true)
  const insertResult = await apiExecuteSql(request, {
    dataSourceId: dsId,
    databaseName,
    sql: `INSERT INTO \`${tableName}\` (name, val) VALUES ('alpha', 1), ('beta', 2)`,
  })
  expect(insertResult.success, insertResult.message || `Failed to seed fixture table ${tableName}`).toBe(true)
  expect(insertResult.updateCount, `Expected two fixture rows in ${tableName}`).toBe(2)
  await apiEvictMetadataCache(request, dsId)
}

async function resolvePersistedTableName(
  request: APIRequestContext,
  dsId: number,
  databaseName: string,
  requestedTableName: string,
): Promise<string> {
  await apiEvictMetadataCache(request, dsId)
  let actualTableName: string | undefined
  await expect.poll(async () => {
    const tables = (await apiGetTables(request, dsId, databaseName)).map(String)
    actualTableName = tables.find(name => name.toLowerCase() === requestedTableName.toLowerCase())
    return actualTableName
  }, {
    timeout: 30000,
    message: `Waiting for persisted table ${databaseName}.${requestedTableName}`,
  }).toBeTruthy()
  return actualTableName!
}

async function expectMySqlTableState(
  request: APIRequestContext,
  dsId: number,
  databaseName: string,
  tableName: string,
  present: boolean,
) {
  assertMySqlFixtureScope(databaseName, tableName)
  await apiEvictMetadataCache(request, dsId)
  await expect.poll(async () => {
    const tables = (await apiGetTables(request, dsId, databaseName)).map(String)
    return tables.some(name => name.toLowerCase() === tableName.toLowerCase())
  }, {
    timeout: 15000,
    message: `Waiting for metadata to ${present ? 'contain' : 'remove'} table ${tableName}`,
  }).toBe(present)

  const escapeLiteral = (value: string) => value.replace(/'/g, "''")
  const catalogResult = await apiExecuteSql(request, {
    dataSourceId: dsId,
    databaseName,
    sql: `SELECT COUNT(*) AS table_count FROM information_schema.tables WHERE table_schema = '${escapeLiteral(databaseName)}' AND table_name = '${escapeLiteral(tableName)}'`,
  })
  expect(catalogResult.success, catalogResult.message || `Failed to verify catalog state for ${tableName}`).toBe(true)
  const firstRow = catalogResult.data?.[0] || {}
  const catalogCount = Number(Object.values(firstRow)[0])
  expect(catalogCount, `Unexpected MySQL catalog state for ${databaseName}.${tableName}`).toBe(present ? 1 : 0)
}

async function expectTableMissing(request: APIRequestContext, dsId: number, databaseName: string, tableName: string) {
  await expectMySqlTableState(request, dsId, databaseName, tableName, false)
}

async function expectTablePresent(request: APIRequestContext, dsId: number, databaseName: string, tableName: string) {
  await expectMySqlTableState(request, dsId, databaseName, tableName, true)
}

async function runCleanup(steps: Array<{ label: string; run: () => Promise<unknown> }>) {
  const failures: string[] = []
  for (const step of steps) {
    try {
      await step.run()
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error)
      failures.push(`${step.label}: ${detail}`)
    }
  }
  if (failures.length > 0) {
    throw new Error(`Cleanup failed:\n${failures.join('\n')}`)
  }
}

async function runMySqlCleanupLifo(steps: CleanupStep[]) {
  const failures: string[] = []
  for (const step of [...steps].reverse()) {
    try {
      await step.run()
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error)
      failures.push(`${step.label}: ${detail}`)
    }
  }
  if (failures.length > 0) {
    throw new Error(`MySQL cleanup failed:\n${failures.join('\n')}`)
  }
}

async function forceDropTable(request: APIRequestContext, dsId: number, databaseName: string, tableName: string) {
  assertMySqlFixtureScope(databaseName, tableName)
  const original = await apiGetSqlSafety(request)
  try {
    await apiUpdateSqlSafety(request, { guardEnabled: false, readOnlyDefault: original.readOnlyDefault })
    const dropResult = await apiExecuteSql(request, {
      dataSourceId: dsId,
      databaseName,
      sql: `DROP TABLE IF EXISTS \`${tableName}\``,
    })
    expect(dropResult.success, dropResult.message || `Failed to drop fixture table ${tableName}`).toBe(true)
    await apiEvictMetadataCache(request, dsId)
  } finally {
    await apiUpdateSqlSafety(request, original)
  }
}

async function prepareDataSourceForDb(request: APIRequestContext, db: DatabaseConfig) {
  const name = `${TEST_TAG}-${db.dbType}-${Date.now()}`
  const dsId = await apiCreateDataSource(request, {
    name,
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

  const reachable = await apiTestConnection(request, dsId)
  if (!reachable) {
    await apiDeleteDataSource(request, dsId)
    test.skip(true, `${db.dbType} 数据库连接不可达，跳过测试`)
  }

  return { dsId, name }
}

test.describe.serial('MySQL 工作台表设计器与表右键高频链路', () => {
  test('右键表文件夹打开设计器，校验按钮状态，并创建新表', async ({ page, request }) => {
    const { dsId, name, db } = await prepareDataSource(request)
    const tableName = mysqlFixtureTableName('designer')
    const cleanupSteps: CleanupStep[] = [
      { label: 'delete MySQL fixture data source', run: () => apiDeleteDataSource(request, dsId) },
      { label: 'verify MySQL fixture table is absent', run: () => expectTableMissing(request, dsId, db.databaseName, tableName) },
      { label: 'drop MySQL fixture table', run: () => forceDropTable(request, dsId, db.databaseName, tableName) },
    ]

    try {
      await openWorkbenchWithDs(page, dsId, name, db.databaseName)

      const menu = await openTablesFolderContextMenu(page, name, db.databaseName)
      await menu.locator('.ctx-item').filter({ hasText: /新建\s*表/ }).first().click()

      await expect(page.locator('.td-shell')).toBeVisible({ timeout: 15000 })
      await expect(page.locator('.el-tabs__item').filter({ hasText: '新建表' }).first()).toBeVisible({ timeout: 10000 })

      const createBtn = page.getByRole('button', { name: /执行 CREATE/ })
      await expect(createBtn).toBeDisabled()
      await expect(page.locator('.td-ddl-code')).toContainText('请输入表名')

      await page.locator('.td-top-form .el-form-item').filter({ hasText: '表名' }).locator('input').first().fill(tableName)
      await expect(createBtn).toBeEnabled()

      await page.getByRole('button', { name: '添加列' }).click()
      await expect(createBtn).toBeDisabled()
      await expect(page.locator('.td-ddl-code')).toContainText('请填写所有列名')

      await fillSecondDesignerColumn(page, 'name')
      await expect(createBtn).toBeEnabled()
      await expect(page.locator('.td-ddl-code')).toContainText(`CREATE TABLE \`${tableName}\``)
      await expect(page.locator('.td-ddl-code')).toContainText('`name` VARCHAR(255)')

      await createBtn.click()
      const box = page.locator('.el-message-box').first()
      await expect(box).toBeVisible({ timeout: 10000 })
      await expect(box).toContainText(`CREATE TABLE \`${tableName}\``)

      const [response] = await Promise.all([
        page.waitForResponse((res) => res.url().includes('/api/sql/execute') && res.request().method() === 'POST', { timeout: 30000 }),
        box.locator('button').filter({ hasText: '执行' }).last().click(),
      ])
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.success ?? body.data?.success).toBe(true)

      await expect(page.locator('.el-message--success').filter({ hasText: 'CREATE 执行成功' }).first()).toBeVisible({ timeout: 15000 })
      await expectTablePresent(request, dsId, db.databaseName, tableName)
    } finally {
      await runMySqlCleanupLifo(cleanupSteps)
    }
  })

  test('从表右键菜单验证 DDL、打开数据、SQL 查询、设计保存和删除表', async ({ page, request }) => {
    test.slow()
    const { dsId, name, db } = await prepareDataSource(request)
    const tableName = mysqlFixtureTableName('table_ops')
    const cleanupSteps: CleanupStep[] = [
      { label: 'delete MySQL fixture data source', run: () => apiDeleteDataSource(request, dsId) },
    ]

    try {
      const originalSafety = await apiGetSqlSafety(request)
      cleanupSteps.push({
        label: 'restore SQL safety settings',
        run: () => apiUpdateSqlSafety(request, originalSafety),
      })
      await apiUpdateSqlSafety(request, { guardEnabled: true, readOnlyDefault: originalSafety.readOnlyDefault })

      cleanupSteps.push(
        { label: 'verify MySQL fixture table is absent', run: () => expectTableMissing(request, dsId, db.databaseName, tableName) },
        { label: 'drop MySQL fixture table', run: () => forceDropTable(request, dsId, db.databaseName, tableName) },
      )
      await createFixtureTable(request, dsId, db.databaseName, tableName)
      await expectTablePresent(request, dsId, db.databaseName, tableName)
      await openWorkbenchWithDs(page, dsId, name, db.databaseName)

      let menu = await openTableContextMenu(page, name, db.databaseName, tableName)
      for (const label of ['打开数据', '打开 SQL 查询', '设计表', '查看 DDL', '复制表名', '删除表']) {
        await expect(menu.locator('.ctx-item').filter({ hasText: label }).first(), `表右键菜单应包含 ${label}`).toBeVisible()
      }

      await menu.locator('.ctx-item').filter({ hasText: '查看 DDL' }).first().click()
      await expect(page.locator('.ddl-tab')).toBeVisible({ timeout: 15000 })
      await expect(page.locator('.ddl-object-name')).toContainText(tableName, { timeout: 10000 })
      await expect(page.locator('.ddl-tab')).toContainText(/CREATE|TABLE/i, { timeout: 15000 })

      menu = await openTableContextMenu(page, name, db.databaseName, tableName)
      await menu.locator('.ctx-item').filter({ hasText: '打开数据' }).first().click()
      await expect(page.locator('.el-tabs__item').filter({ hasText: tableName }).first()).toBeVisible({ timeout: 15000 })
      await expect(page.locator('.data-tab')).toBeVisible({ timeout: 15000 })
      await expect(page.locator('.data-tab')).toContainText('alpha', { timeout: 15000 })

      menu = await openTableContextMenu(page, name, db.databaseName, tableName)
      await menu.locator('.ctx-item').filter({ hasText: '打开 SQL 查询' }).first().click()
      await expect(page.locator('.el-tabs__item').filter({ hasText: tableName }).first()).toBeVisible({ timeout: 15000 })
      const editorText = await page.locator('.sql-monaco-host .view-lines, .monaco-editor .view-lines').first().textContent({ timeout: 15000 })
      expect((editorText || '').toLowerCase()).toContain('select')
      expect(editorText || '').toContain(tableName)

      menu = await openTableContextMenu(page, name, db.databaseName, tableName)
      await menu.locator('.ctx-item').filter({ hasText: '设计表' }).first().click()
      await expect(page.locator('.td-shell')).toBeVisible({ timeout: 15000 })
      await expect(page.locator('.td-title')).toContainText('设计表', { timeout: 10000 })
      const saveBtn = page.getByRole('button', { name: '保存' })
      await expect(saveBtn).toBeDisabled()

      await page.getByRole('button', { name: '添加列' }).click()
      await fillSecondDesignerColumn(page, 'extra_note')
      await expect(page.locator('.td-ddl-code')).toContainText('ADD COLUMN', { timeout: 10000 })
      await expect(saveBtn).toBeEnabled()

      await saveBtn.click()
      const saveBox = page.locator('.el-message-box').first()
      await expect(saveBox).toBeVisible({ timeout: 10000 })
      await expect(saveBox).toContainText('ADD COLUMN')
      const [saveResponse] = await Promise.all([
        page.waitForResponse((res) => res.url().includes('/api/sql/execute') && res.request().method() === 'POST', { timeout: 30000 }),
        saveBox.locator('button').filter({ hasText: '执行' }).last().click(),
      ])
      expect(saveResponse.status()).toBe(200)
      await expect(page.locator('.el-message--success').filter({ hasText: '保存成功' }).first()).toBeVisible({ timeout: 15000 })
      await page.waitForTimeout(2000)
      const detail = await apiGetTableDetail(request, dsId, tableName, db.databaseName) as any
      expect((detail.columns || []).map((c: any) => c.columnName)).toContain('extra_note')

      await openWorkbenchWithDs(page, dsId, name, db.databaseName)
      menu = await openTableContextMenu(page, name, db.databaseName, tableName)
      await menu.locator('.ctx-item').filter({ hasText: '删除表' }).first().click()
      const dropBox = page.locator('.el-message-box').first()
      await expect(dropBox).toBeVisible({ timeout: 10000 })
      await expect(dropBox).toContainText(tableName)
      const [dropResponse] = await Promise.all([
        page.waitForResponse((res) => res.url().includes('/api/sql/execute') && res.request().method() === 'POST', { timeout: 30000 }),
        dropBox.locator('button').filter({ hasText: '删除' }).last().click(),
      ])
      expect(dropResponse.status()).toBe(200)
      const dropBody = await dropResponse.json()
      expect(dropBody.success ?? dropBody.data?.success).toBe(false)
      await expect(page.locator('.el-message--error').filter({ hasText: /安全守卫|删除表失败/ }).first()).toBeVisible({ timeout: 15000 })
      await expectTablePresent(request, dsId, db.databaseName, tableName)
    } finally {
      await runMySqlCleanupLifo(cleanupSteps)
    }
  })
})

test.describe('表设计器 - 所有关系型数据库类型', () => {
  for (const db of getRelationalDatabases()) {
    const dialect = getDesignerDialect(db.dbType)
    if (!dialect) {
      test.skip(`${db.dbType} (${db.name}) 暂无表设计器方言配置`, () => {})
      continue
    }

    const testFn = test
    testFn(`${db.dbType} (${db.name}): 新建表、修改表、查看 DDL、清理`, async ({ page, request, errorMonitor }) => {
      test.slow()
      // TiDB 的 DDL 走全局队列，夹具建/删表后元数据请求偶发被页面导航中止
      // （net::ERR_ABORTED）；API 冷调实测 2.4s，不代表产品缺陷。仅对
      // TiDB 引擎精确认领这两类 metadata 请求，其他引擎的真 ABORT 仍拦截。
      // Oracle 同形态（XE 容器 DDL 慢，预取被中止），2026-09-09 基线实测后纳入同一认领。
      if (db.dbType === 'TiDB' || db.dbType === 'Oracle' || db.dbType === 'ClickHouse') {
        errorMonitor.allowRequestFailure(/\/api\/metadata\/tables\?/, /ERR_ABORTED/)
        errorMonitor.allowRequestFailure(/\/api\/metadata\/table-detail\?/, /ERR_ABORTED/)
      }
      // PG 系（PostgreSQL/openGauss/KingbaseES）进入设计器时会并发预取 sequences/tables，
      // 切换面板或关闭页签时预取被中止（net::ERR_ABORTED），属浏览器资源回收的良性噪声
      // （2026-09-09 基线实测三引擎同形态）。精确认领这两个端点的 ABORT，其余仍拦截。
      if (['PostgreSQL', 'openGauss', 'KingbaseES'].includes(db.dbType)) {
        errorMonitor.allowRequestFailure(/\/api\/metadata\/sequences\?/, /ERR_ABORTED/)
        errorMonitor.allowRequestFailure(/\/api\/metadata\/tables\?/, /ERR_ABORTED/)
        errorMonitor.allowRequestFailure(/\/api\/metadata\/table-detail\?/, /ERR_ABORTED/)
      }
      const { dsId, name } = await prepareDataSourceForDb(request, db)
      const tableName = `e2e_td_${db.dbType.toLowerCase()}_${Date.now()}`
      let displayTableName = (dialect.dbType === 'Oracle' || dialect.dbType === 'DM') ? tableName.toUpperCase() : tableName
      const qt = (n: string) => quoteIdentifier(n, dialect)
      const uiDbName = dialect.uiDatabaseName ?? db.databaseName

      try {
        await forceDropTableForDialect(request, dsId, uiDbName, dialect, tableName)

        // 1. 打开工作台
        await openWorkbenchWithDs(page, dsId, name, uiDbName, request)

        // 2. 右键「表」文件夹 → 新建表
        const menu = await openTablesFolderContextMenu(page, name, uiDbName, dialect.uiSchemaName, db.dbType === 'ClickHouse' ? 60_000 : 10_000)
        await menu.locator('.ctx-item').filter({ hasText: /新建\s*表/ }).first().click()
        await expect(page.locator('.td-shell')).toBeVisible({ timeout: 15000 })
        await expect(page.locator('.el-tabs__item').filter({ hasText: '新建表' }).first()).toBeVisible({ timeout: 10000 })

        // 3. 填写表名
        await page.locator('.td-top-form .el-form-item').filter({ hasText: '表名' }).locator('input').first().fill(tableName)

        // 4. 调整默认 id 列的类型以匹配当前数据库方言，然后添加第二列
        await fillDesignerColumn(page, 0, 'id', dialect.defaultPkType)
        await page.getByRole('button', { name: '添加列' }).click()
        await fillDesignerColumn(page, 1, 'extra_col', dialect.defaultStringType)
        await page.getByRole('button', { name: '添加列' }).click()
        await fillDesignerColumn(page, 2, 'drop_me_a', dialect.defaultStringType)
        await page.getByRole('button', { name: '添加列' }).click()
        await fillDesignerColumn(page, 3, 'drop_me_b', dialect.defaultStringType)
        const designerRows = page.locator('.td-col-table .el-table__row')
        await designerRows.nth(2).locator('.el-checkbox').first().click()
        await designerRows.nth(3).locator('.el-checkbox').first().click()
        await expect(page.locator('.td-selection-summary')).toContainText('已选 2 行')
        await page.getByRole('button', { name: /删除选中列 \(2\)/ }).click()
        await expect(page.locator('.td-col-table .el-table__row')).toHaveCount(2)
        await expect(page.locator('.td-ddl-code')).not.toContainText(/drop_me_a|drop_me_b/i)

        // 5. 断言 DDL 预览
        // CATALOG_THEN_SCHEMA 方言（SQLServer dbo / PG public）的建表 DDL 会带
        // schema 限定（ddlGenerator.tref），FK 引用与建表同 schema 是有意行为；
        // 断言用可选 schema 前缀兼容两种生成形式。
        const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
        // Oracle/DM（ddlGenerator UPPER_CASE_DB）预览 DDL 带大写 schema 限定且表名大写，
        // 而这两个引擎在 dialect 里不配 uiSchemaName（对象树无独立 schema 层）——
        // 用「可选 schema 前缀 + 大小写不敏感表名」正则兼容两种生成形态（2026-09-09 实测）。
        const isUpperFamily = dialect.dbType === 'Oracle' || dialect.dbType === 'DM'
        const createTablePattern = dialect.uiSchemaName
          ? new RegExp(`CREATE TABLE (\\[|")?${dialect.uiSchemaName}(\\]|")?\\.${escapeRe(qt(tableName))}`)
          : isUpperFamily
            ? new RegExp(`CREATE TABLE (["'\\]\\[\\w]+\\.)?["']?${escapeRe(tableName)}["']?`, 'i')
            : `CREATE TABLE ${qt(tableName)}`
        await expectDdlContains(page, createTablePattern)
        await expectDdlContains(page, qt('extra_col'))

        // 6. 执行 CREATE TABLE
        const createBtn = page.getByRole('button', { name: /执行 CREATE/ })
        await expect(createBtn).toBeEnabled()
        await createBtn.click()
        const box = page.locator('.el-message-box').first()
        await expect(box).toBeVisible({ timeout: 10000 })
        const [response] = await Promise.all([
          page.waitForResponse((res) => res.url().includes('/api/sql/execute') && res.request().method() === 'POST', { timeout: 30000 }),
          box.locator('button').filter({ hasText: '执行' }).last().click(),
        ])
        expect(response.status()).toBe(200)
        await expect(page.locator('.el-message--success').filter({ hasText: 'CREATE 执行成功' }).first()).toBeVisible({ timeout: 15000 })

        // 7. 重新打开工作台，确保对象树已刷新并定位到新建的表
        await openWorkbenchWithDs(page, dsId, name, uiDbName, request)

        // 8. 从表右键进入设计表，添加列
        let tableMenu = await openTableContextMenu(page, name, uiDbName, displayTableName, dialect.uiSchemaName, db.dbType === 'ClickHouse' ? 60_000 : 10_000)
        await tableMenu.locator('.ctx-item').filter({ hasText: '设计表' }).first().click()
        await expect(page.locator('.td-shell')).toBeVisible({ timeout: 15000 })
        await expect(page.locator('.td-title')).toContainText('设计表', { timeout: 10000 })

        await page.getByRole('button', { name: '添加列' }).click()
        await fillDesignerColumn(page, 2, 'note_col', dialect.defaultStringType)
        const addColumnKeyword = (dialect.dbType === 'SQLServer' || dialect.dbType === 'Oracle' || dialect.dbType === 'DM') ? 'ADD' : 'ADD COLUMN'
        await expectDdlContains(page, addColumnKeyword)
        await expectDdlContains(page, qt('note_col'))

        const saveBtn = page.getByRole('button', { name: '保存' })
        await expect(saveBtn).toBeEnabled()
        await saveBtn.click()
        const saveBox = page.locator('.el-message-box').first()
        await expect(saveBox).toBeVisible({ timeout: 10000 })
        const [saveResponse] = await Promise.all([
          page.waitForResponse((res) => res.url().includes('/api/sql/execute') && res.request().method() === 'POST', { timeout: 30000 }),
          saveBox.locator('button').filter({ hasText: '执行' }).last().click(),
        ])
        expect(saveResponse.status()).toBe(200)
        await expect(page.locator('.el-message--success').filter({ hasText: '保存成功' }).first()).toBeVisible({ timeout: 15000 })

        // 9. 重新打开工作台并查看 DDL
        await openWorkbenchWithDs(page, dsId, name, uiDbName, request)
        tableMenu = await openTableContextMenu(page, name, uiDbName, displayTableName, dialect.uiSchemaName, db.dbType === 'ClickHouse' ? 60_000 : 10_000)
        await tableMenu.locator('.ctx-item').filter({ hasText: '查看 DDL' }).first().click()
        await expect(page.locator('.ddl-tab')).toBeVisible({ timeout: 15000 })
        await expect(page.locator('.ddl-object-name')).toContainText(displayTableName, { timeout: 10000 })
        await expect(page.locator('.ddl-tab')).toContainText(/CREATE|TABLE/i, { timeout: 15000 })
      } finally {
        await runCleanup([
          { label: `${db.dbType} drop fixture table`, run: () => forceDropTableForDialect(request, dsId, uiDbName, dialect, displayTableName) },
          { label: `${db.dbType} delete fixture data source`, run: () => apiDeleteDataSource(request, dsId) },
        ])
      }
    })
  }
})

test.describe('SQLite 设计表专用链路', () => {
  test('SQLite: 删除列、重命名列并保留数据', async ({ page, request }) => {
    test.slow()
    const db = getDatabaseByType('SQLite')
    if (!db) test.skip(true, '未配置 SQLite 测试数据库')

    const dialect = getDesignerDialect('SQLite')
    if (!dialect) test.skip(true, '未配置 SQLite 设计器方言')

    const { dsId, name } = await prepareDataSourceForDb(request, db)
    const tableName = `e2e_sqlite_td_${Date.now()}`
    let originalSafety: { guardEnabled: boolean; readOnlyDefault: boolean } | undefined

    try {
      await createFixtureTableForDialect(request, dsId, db.databaseName, dialect, tableName)
      await openWorkbenchWithDs(page, dsId, name, 'main', request)

      let menu = await openTableContextMenu(page, name, 'main', tableName)
      await menu.locator('.ctx-item').filter({ hasText: '设计表' }).first().click()
      await expect(page.locator('.td-shell')).toBeVisible({ timeout: 15000 })
      await expect(page.locator('.td-title')).toContainText('设计表', { timeout: 10000 })

      const rows = page.locator('.td-col-table .el-table__row')
      await expect(rows).toHaveCount(3)

      // 删除 name 列（第二行）：点击行选中，再点删除按钮
      await rows.nth(1).click()
      await page.getByRole('button', { name: /^删除列$/ }).first().click()
      await expect(page.locator('.td-ddl-code')).toContainText('DROP COLUMN', { timeout: 10000 })

      // 重命名 val 列为 value
      const valRow = rows.nth(1)
      const nameInput = valRow.locator('.el-input input').first()
      await nameInput.fill('value')
      await nameInput.blur()
      await expect(page.locator('.td-ddl-code')).toContainText('RENAME COLUMN', { timeout: 10000 })

      // 关闭安全守卫：DROP COLUMN / RENAME COLUMN / 重建表均含 DROP 关键字
      originalSafety = await apiGetSqlSafety(request)
      await apiUpdateSqlSafety(request, { guardEnabled: false, readOnlyDefault: originalSafety.readOnlyDefault })

      const saveBtn = page.getByRole('button', { name: '保存' })
      await expect(saveBtn).toBeEnabled()
      await saveBtn.click()
      const saveBox = page.locator('.el-message-box').first()
      await expect(saveBox).toBeVisible({ timeout: 10000 })
      const [saveResponse] = await Promise.all([
        page.waitForResponse((res) => res.url().includes('/api/sql/execute') && res.request().method() === 'POST', { timeout: 30000 }),
        saveBox.locator('button').filter({ hasText: '执行' }).last().click(),
      ])
      expect(saveResponse.status()).toBe(200)
      await expect(page.locator('.el-message--success').filter({ hasText: '保存成功' }).first()).toBeVisible({ timeout: 15000 })

      // 验证表结构：应存在 value 列，不存在 name 列，数据应保留
      const detail = await apiGetTableDetail(request, dsId, tableName, db.databaseName) as any
      const columnNames = (detail.columns || []).map((c: any) => c.columnName)
      expect(columnNames).toContain('id')
      expect(columnNames).toContain('value')
      expect(columnNames).not.toContain('name')
      expect(columnNames).not.toContain('val')

      const dataRes = await apiExecuteSql(request, {
        dataSourceId: dsId,
        databaseName: db.databaseName,
        sql: `SELECT * FROM ${quoteIdentifier(tableName, dialect)}`,
      })
      expect(dataRes.success ?? dataRes.data?.success).toBe(true)
      const rowsData = dataRes.data?.data ?? dataRes.data ?? []
      expect(rowsData.length).toBeGreaterThanOrEqual(2)
    } finally {
      await runCleanup([
        ...(originalSafety ? [{
          label: 'SQLite restore SQL safety settings',
          run: () => apiUpdateSqlSafety(request, originalSafety),
        }] : []),
        { label: 'SQLite drop fixture table', run: () => forceDropTableForDialect(request, dsId, db.databaseName, dialect, tableName) },
        { label: 'SQLite delete fixture data source', run: () => apiDeleteDataSource(request, dsId) },
      ])
    }
  })
})
