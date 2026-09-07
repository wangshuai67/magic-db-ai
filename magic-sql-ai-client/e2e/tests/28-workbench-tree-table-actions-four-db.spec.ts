import { expect, test, type APIRequestContext, type Locator, type Page } from '../fixtures/authenticated.fixture'
import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import {
  apiCreateDataSource,
  apiDeleteDataSource,
  apiEvictMetadataCache,
  apiExecuteSelect,
  apiExecuteSql,
  apiGetDatabases,
  apiGetSqlSafety,
  apiGetTables,
  apiUpdateSqlSafety,
} from '../helpers/api-helpers'
import { collectCleanupFailures } from '../helpers/cleanup-helpers'
import {
  captureDownload,
  clickContextMenuPath,
  expandTreeNode,
  openTreeContextMenu,
  treeNode,
  type ObjectTreeNodeTarget,
} from '../helpers/object-tree-helpers'
import { assertSuccessfulSqlResult, createRunId } from '../helpers/real-db-context'
import { getDatabaseByType, type DatabaseConfig } from '../config/databases'

/**
 * 工作台对象树表节点右键菜单 —— MySQL / PostgreSQL / Oracle / SQLServer 真实覆盖。
 *
 * 这个 spec 只验证表节点，不复用库节点或工具中心的深流程：
 * - 先固定断言表节点最终可见菜单和每个可用叶子；
 * - 核心 SQL/DDL 走真实执行并回查数据库；
 * - 导入、导出、字典、生成器、对比、ER 等只验证从表节点发起时的上下文和
 *   结果契约，重任务深流程由各工具自己的 real spec 负责。
 *
 * 每个方言都创建独立数据源和唯一表名。配置不完整的方言由 config/databases.ts
 * 标记为 skip，不会创建共享连接，也不会留下清理副作用。
 */

type SupportedDbType = 'MySQL' | 'PostgreSQL' | 'Oracle' | 'SQLServer'

const TABLE_FOLDER = /^表(?:\s*\(\d[\d,]*\))?$/
const DB_NODE_CANDIDATES: Record<SupportedDbType, string[]> = {
  MySQL: ['testdata', 'test'],
  PostgreSQL: ['postgres'],
  Oracle: ['MAGIC_TEST', 'XE'],
  SQLServer: ['testdb', 'E2E_TEST', 'master'],
}

interface Dialect {
  dbType: SupportedDbType
  databaseName: string
  schemaName?: string
  suffix: string
  normalizeName(name: string): string
  quoteColumn(name: string): string
  qualify(tableName: string): string
  createTableSql(tableName: string): string
  createParentSql(tableName: string): string
  createChildSql(tableName: string, parentName: string): string
  insertSql(tableName: string, id: number, name: string, qty: number): string
  updateSql(tableName: string, id: number, name: string, qty: number): string
  selectSql(tableName: string): string
  dropSql(tableName: string): string
}

interface FixtureState {
  api: APIRequestContext
  dataSourceId: number
  connectionName: string
  dataDir: string
  dialect: Dialect
  createdTables: Set<string>
}

function quoteFor(dbType: SupportedDbType, name: string): string {
  if (dbType === 'MySQL') return `\`${name.replace(/`/g, '``')}\``
  if (dbType === 'SQLServer') return `[${name.replace(/]/g, ']]')}]`
  if (dbType === 'Oracle') return name.toUpperCase()
  return `"${name.replace(/"/g, '""')}"`
}

function buildDialect(
  dbType: SupportedDbType,
  databaseName: string,
  suffix: string,
): Dialect {
  const schemaName = dbType === 'PostgreSQL' ? 'public' : dbType === 'SQLServer' ? 'dbo' : undefined
  const normalizeName = (name: string) => (dbType === 'Oracle' ? name.toUpperCase() : name)
  const quote = (name: string) => quoteFor(dbType, name)
  const quoteColumn = quote
  const qualify = (tableName: string) => {
    const normalized = normalizeName(tableName)
    if (dbType === 'MySQL') return `${quote(databaseName)}.${quote(normalized)}`
    if (schemaName) return `${quote(schemaName)}.${quote(normalized)}`
    return quote(normalized)
  }
  const column = (name: string) => quoteColumn(dbType === 'Oracle' ? name.toUpperCase() : name)
  const names = {
    id: column('id'),
    name: column('name'),
    qty: column('qty'),
    parentId: column('parent_id'),
  }

  let createTableSql: (tableName: string) => string
  let createParentSql: (tableName: string) => string
  let createChildSql: (tableName: string, parentName: string) => string
  if (dbType === 'Oracle') {
    createTableSql = table => `CREATE TABLE ${qualify(table)} (${names.id} NUMBER(10) NOT NULL PRIMARY KEY, ${names.name} VARCHAR2(120) NOT NULL, ${names.qty} NUMBER(10) NOT NULL)`
    createParentSql = table => `CREATE TABLE ${qualify(table)} (${names.id} NUMBER(10) NOT NULL PRIMARY KEY, ${names.name} VARCHAR2(120) NOT NULL)`
    createChildSql = (table, parent) => `CREATE TABLE ${qualify(table)} (${names.id} NUMBER(10) NOT NULL PRIMARY KEY, ${names.parentId} NUMBER(10) NOT NULL, ${names.name} VARCHAR2(120) NOT NULL, CONSTRAINT ${quote(`FK_${suffix}_E2E`)} FOREIGN KEY (${names.parentId}) REFERENCES ${qualify(parent)} (${names.id}))`
  } else if (dbType === 'SQLServer') {
    createTableSql = table => `CREATE TABLE ${qualify(table)} (${names.id} INT NOT NULL PRIMARY KEY, ${names.name} NVARCHAR(120) NOT NULL, ${names.qty} INT NOT NULL)`
    createParentSql = table => `CREATE TABLE ${qualify(table)} (${names.id} INT NOT NULL PRIMARY KEY, ${names.name} NVARCHAR(120) NOT NULL)`
    createChildSql = (table, parent) => `CREATE TABLE ${qualify(table)} (${names.id} INT NOT NULL PRIMARY KEY, ${names.parentId} INT NOT NULL, ${names.name} NVARCHAR(120) NOT NULL, CONSTRAINT ${quote(`FK_${suffix}_E2E`)} FOREIGN KEY (${names.parentId}) REFERENCES ${qualify(parent)} (${names.id}))`
  } else if (dbType === 'PostgreSQL') {
    createTableSql = table => `CREATE TABLE ${qualify(table)} (${names.id} INTEGER NOT NULL PRIMARY KEY, ${names.name} VARCHAR(120) NOT NULL, ${names.qty} INTEGER NOT NULL)`
    createParentSql = table => `CREATE TABLE ${qualify(table)} (${names.id} INTEGER NOT NULL PRIMARY KEY, ${names.name} VARCHAR(120) NOT NULL)`
    createChildSql = (table, parent) => `CREATE TABLE ${qualify(table)} (${names.id} INTEGER NOT NULL PRIMARY KEY, ${names.parentId} INTEGER NOT NULL, ${names.name} VARCHAR(120) NOT NULL, CONSTRAINT ${quote(`fk_${suffix}_e2e`)} FOREIGN KEY (${names.parentId}) REFERENCES ${qualify(parent)} (${names.id}))`
  } else {
    createTableSql = table => `CREATE TABLE ${qualify(table)} (${names.id} INT NOT NULL PRIMARY KEY, ${names.name} VARCHAR(120) NOT NULL, ${names.qty} INT NOT NULL)`
    createParentSql = table => `CREATE TABLE ${qualify(table)} (${names.id} INT NOT NULL PRIMARY KEY, ${names.name} VARCHAR(120) NOT NULL)`
    createChildSql = (table, parent) => `CREATE TABLE ${qualify(table)} (${names.id} INT NOT NULL PRIMARY KEY, ${names.parentId} INT NOT NULL, ${names.name} VARCHAR(120) NOT NULL, CONSTRAINT ${quote(`fk_${suffix}_e2e`)} FOREIGN KEY (${names.parentId}) REFERENCES ${qualify(parent)} (${names.id}))`
  }

  const literal = (value: string) => `'${value.replace(/'/g, "''")}'`
  return {
    dbType,
    databaseName,
    schemaName,
    suffix,
    normalizeName,
    quoteColumn,
    qualify,
    createTableSql,
    createParentSql,
    createChildSql,
    insertSql: (table, id, name, qty) => `INSERT INTO ${qualify(table)} (${names.id}, ${names.name}, ${names.qty}) VALUES (${id}, ${literal(name)}, ${qty})`,
    updateSql: (table, id, name, qty) => `UPDATE ${qualify(table)} SET ${names.name} = ${literal(name)}, ${names.qty} = ${qty} WHERE ${names.id} = ${id}`,
    selectSql: table => `SELECT * FROM ${qualify(table)}`,
    dropSql: table => {
      const q = qualify(table)
      if (dbType === 'Oracle') return `BEGIN EXECUTE IMMEDIATE 'DROP TABLE ${normalizeName(table)} CASCADE CONSTRAINTS'; EXCEPTION WHEN OTHERS THEN IF SQLCODE != -942 THEN RAISE; END IF; END;`
      if (dbType === 'SQLServer') return `IF OBJECT_ID('${schemaName}.${normalizeName(table)}','U') IS NOT NULL DROP TABLE ${q}`
      return `DROP TABLE IF EXISTS ${q}${dbType === 'PostgreSQL' ? ' CASCADE' : ''}`
    },
  }
}

async function resolveDatabaseName(
  request: APIRequestContext,
  dataSourceId: number,
  dbType: SupportedDbType,
  config: DatabaseConfig,
): Promise<string> {
  const candidates = dbType === 'Oracle'
    ? [config.username.toUpperCase(), config.databaseName, ...DB_NODE_CANDIDATES[dbType]]
    : [config.databaseName, ...DB_NODE_CANDIDATES[dbType]]
  const listed = await apiGetDatabases(request, dataSourceId, 90_000).catch(() => [])
  const match = candidates.find(candidate => listed.some(item => item.toLowerCase() === candidate.toLowerCase()))
  return match || candidates[0]
}

function tableName(dialect: Dialect, prefix: string): string {
  return dialect.normalizeName(`e2e_${prefix}_${dialect.suffix}`)
}

function tableTarget(state: FixtureState, name: string): ObjectTreeNodeTarget {
  const { dialect, connectionName } = state
  const parents = dialect.schemaName
    ? [connectionName, dialect.databaseName, dialect.schemaName, TABLE_FOLDER]
    : [connectionName, dialect.databaseName, TABLE_FOLDER]
  return { type: 'table', name: dialect.normalizeName(name), parentNames: parents }
}

async function createTable(state: FixtureState, name: string, rows = true): Promise<void> {
  const table = state.dialect.normalizeName(name)
  assertSuccessfulSqlResult(
    await apiExecuteSql(state.api, {
      dataSourceId: state.dataSourceId,
      databaseName: state.dialect.databaseName,
      schemaName: state.dialect.schemaName,
      sql: state.dialect.createTableSql(table),
    }),
    `create ${table}`,
  )
  state.createdTables.add(table)
  if (rows) {
    assertSuccessfulSqlResult(
      await apiExecuteSql(state.api, {
        dataSourceId: state.dataSourceId,
        databaseName: state.dialect.databaseName,
        schemaName: state.dialect.schemaName,
        sql: state.dialect.insertSql(table, 1, `alpha-${state.dialect.suffix}`, 11),
      }),
      `seed ${table} row 1`,
    )
    assertSuccessfulSqlResult(
      await apiExecuteSql(state.api, {
        dataSourceId: state.dataSourceId,
        databaseName: state.dialect.databaseName,
        schemaName: state.dialect.schemaName,
        sql: state.dialect.insertSql(table, 2, `beta-${state.dialect.suffix}`, 22),
      }),
      `seed ${table} row 2`,
    )
  }
  await apiEvictMetadataCache(state.api, state.dataSourceId)
  await expect.poll(
    async () => (await apiGetTables(
      state.api,
      state.dataSourceId,
      state.dialect.databaseName,
      state.dialect.schemaName,
    )).map(String),
    { timeout: 60_000, message: `${table} 应进入元数据表列表` },
  ).toContain(table)
}

async function createRelationFixture(state: FixtureState, parent: string, child: string): Promise<void> {
  const parentName = state.dialect.normalizeName(parent)
  const childName = state.dialect.normalizeName(child)
  assertSuccessfulSqlResult(
    await apiExecuteSql(state.api, {
      dataSourceId: state.dataSourceId,
      databaseName: state.dialect.databaseName,
      schemaName: state.dialect.schemaName,
      sql: state.dialect.createParentSql(parentName),
    }),
    `create ${parentName}`,
  )
  state.createdTables.add(parentName)
  assertSuccessfulSqlResult(
    await apiExecuteSql(state.api, {
      dataSourceId: state.dataSourceId,
      databaseName: state.dialect.databaseName,
      schemaName: state.dialect.schemaName,
      sql: state.dialect.createChildSql(childName, parentName),
    }),
    `create ${childName}`,
  )
  state.createdTables.add(childName)
  assertSuccessfulSqlResult(
    await apiExecuteSql(state.api, {
      dataSourceId: state.dataSourceId,
      databaseName: state.dialect.databaseName,
      schemaName: state.dialect.schemaName,
      sql: `INSERT INTO ${state.dialect.qualify(parentName)} (${state.dialect.quoteColumn('id')}, ${state.dialect.quoteColumn('name')}) VALUES (1, 'parent-${state.dialect.suffix}')`,
    }),
    `seed ${parentName}`,
  )
  assertSuccessfulSqlResult(
    await apiExecuteSql(state.api, {
      dataSourceId: state.dataSourceId,
      databaseName: state.dialect.databaseName,
      schemaName: state.dialect.schemaName,
      sql: `INSERT INTO ${state.dialect.qualify(childName)} (${state.dialect.quoteColumn('id')}, ${state.dialect.quoteColumn('parent_id')}, ${state.dialect.quoteColumn('name')}) VALUES (1, 1, 'child-${state.dialect.suffix}')`,
    }),
    `seed ${childName}`,
  )
  await apiEvictMetadataCache(state.api, state.dataSourceId)
}

async function dropTable(state: FixtureState, name: string): Promise<void> {
  const table = state.dialect.normalizeName(name)
  const result = await apiExecuteSql(state.api, {
    dataSourceId: state.dataSourceId,
    databaseName: state.dialect.databaseName,
    schemaName: state.dialect.schemaName,
    sql: state.dialect.dropSql(table),
  })
  assertSuccessfulSqlResult(result, `drop ${table}`)
  state.createdTables.delete(table)
  await apiEvictMetadataCache(state.api, state.dataSourceId)
}

async function cleanupTables(state: FixtureState): Promise<void> {
  const failures = await collectCleanupFailures(
    [...state.createdTables].reverse().map(name => ({
      label: `drop ${name}`,
      run: () => dropTable(state, name),
    })),
  )
  if (failures.length) throw new Error(JSON.stringify(failures))
}

async function expandTableFolder(page: Page, state: FixtureState): Promise<void> {
  await expandTreeNode(page, { type: 'connection', name: state.connectionName }, 45_000)
  await expandTreeNode(page, {
    type: 'database',
    name: state.dialect.databaseName,
    parentNames: [state.connectionName],
  },
  45_000)
  if (state.dialect.schemaName) {
    await expandTreeNode(page, {
      type: 'schema',
      name: state.dialect.schemaName,
      parentNames: [state.connectionName, state.dialect.databaseName],
    }, 45_000)
  }
  await expandTreeNode(page, {
    type: 'folder',
    name: TABLE_FOLDER,
    parentNames: state.dialect.schemaName
      ? [state.connectionName, state.dialect.databaseName, state.dialect.schemaName]
      : [state.connectionName, state.dialect.databaseName],
  }, 60_000)
}

async function openWorkspace(page: Page, state: FixtureState): Promise<void> {
  await page.addInitScript(() => {
    sessionStorage.setItem('session.localUnlocked', '1')
    localStorage.setItem('workbench.aiPanelCollapsed', 'true')
    localStorage.setItem('workbench.outputPanelCollapsed', 'false')
  })
  await page.goto(`/workspace?connectionId=${state.dataSourceId}`)
  await expect(page.locator('.workbench-main, .editor').first()).toBeVisible({ timeout: 30_000 })
  await expandTableFolder(page, state)
}

async function revealTable(page: Page, state: FixtureState, name: string): Promise<void> {
  const search = page.locator('.left-panel input').first()
  await expect(search).toBeVisible({ timeout: 15_000 })
  await search.fill('')
  await expandTableFolder(page, state)
  const target = treeNode(page, tableTarget(state, name))
  const tableFolder = treeNode(page, {
    type: 'folder',
    name: TABLE_FOLDER,
    parentNames: state.dialect.schemaName
      ? [state.connectionName, state.dialect.databaseName, state.dialect.schemaName]
      : [state.connectionName, state.dialect.databaseName],
  })
  for (let batch = 0; batch < 20 && await target.count() === 0; batch += 1) {
    const loadMore = tableFolder.locator('.tree-row.is-load-more').first()
    await expect.poll(
      async () => await target.count() > 0 || await loadMore.isVisible().catch(() => false),
      { timeout: 60_000, message: `等待对象树挂载 ${name} 或加载更多节点` },
    ).toBe(true)
    if (await target.count() > 0) break
    const previousRowCount = await tableFolder.locator('.tree-row').count()
    await loadMore.scrollIntoViewIfNeeded()
    await loadMore.click()
    await expect.poll(
      () => tableFolder.locator('.tree-row').count(),
      { timeout: 15_000, message: `加载更多后对象树未增加节点: ${name}` },
    ).toBeGreaterThan(previousRowCount)
  }
  await expect(target, `${name} 应已挂载到对象树`).toHaveCount(1, { timeout: 60_000 })
  await search.fill(state.dialect.normalizeName(name))
  await expect(target).toBeVisible({ timeout: 30_000 })
}

async function openTableMenu(page: Page, state: FixtureState, name: string): Promise<Locator> {
  await revealTable(page, state, name)
  return openTreeContextMenu(page, tableTarget(state, name), 30_000)
}

async function closeTopDialog(page: Page): Promise<void> {
  const dialog = page.locator('.el-dialog:visible, .el-drawer:visible').last()
  if (!(await dialog.isVisible().catch(() => false))) return
  const close = dialog.locator('.el-dialog__headerbtn, .el-drawer__close-btn').first()
  if (await close.isVisible().catch(() => false)) await close.click()
  else await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden({ timeout: 20_000 })
}

function normalizeEditorText(text: string): string {
  return text.replace(/[   -   　]/g, ' ')
}

async function editorText(page: Page): Promise<string> {
  const lines = page.locator('.sql-monaco-host .view-lines, .monaco-editor .view-lines').first()
  await expect(lines).toBeVisible({ timeout: 20_000 })
  return normalizeEditorText((await lines.textContent()) || '')
}

async function setEditorText(page: Page, sql: string): Promise<void> {
  const host = page.locator('.sql-monaco-host, .monaco-editor').first()
  await expect(host).toBeVisible({ timeout: 20_000 })
  await host.click()
  await page.keyboard.press('Control+a')
  await page.keyboard.insertText(sql)
  await expect.poll(() => editorText(page), { timeout: 15_000 }).toContain(sql.split(/\s+/)[0])
}

async function runSelectedSql(page: Page): Promise<Record<string, unknown>> {
  const host = page.locator('.sql-monaco-host, .monaco-editor').first()
  await host.click()
  await page.keyboard.press('Control+a')
  const responsePromise = page.waitForResponse(
    response => response.url().includes('/api/sql/execute') && response.request().method() === 'POST',
    { timeout: 60_000 },
  )
  await page.locator('.sql-action-btn.sql-ico-run').first().click()
  const confirm = page.locator('.el-message-box:visible').last()
  if (await confirm.isVisible().catch(() => false)) {
    await confirm.getByRole('button', { name: /确定|确认|执行/ }).last().click()
  }
  const response = await responsePromise
  expect(response.status()).toBe(200)
  const body = await response.json() as Record<string, any>
  expect(body.code, JSON.stringify(body).slice(0, 800)).toBe(200)
  expect(body.data?.success ?? body.success, JSON.stringify(body).slice(0, 800)).toBe(true)
  return body
}

async function selectInFormItem(scope: Locator, label: string, option: string | RegExp): Promise<void> {
  const page = scope.page()
  const item = scope.locator('.el-form-item').filter({ hasText: label }).first()
  const select = item.locator('.el-select').first()
  await expect(select, `应有「${label}」下拉`).toBeVisible({ timeout: 30_000 })
  await select.click()
  const dropdownItem = page.locator('.el-select-dropdown:visible .el-select-dropdown__item').filter({ hasText: option }).last()
  await expect(dropdownItem, `「${label}」下拉应有 ${String(option)}`).toBeVisible({ timeout: 60_000 })
  if (await dropdownItem.getAttribute('aria-selected') !== 'true') await dropdownItem.click()
  await expect(select).toContainText(option, { timeout: 20_000 })
  if (await page.locator('.el-select-dropdown:visible').first().isVisible().catch(() => false)) {
    const neutral = scope.locator('.el-dialog__header, .el-drawer__header').first()
    if (await neutral.isVisible().catch(() => false)) await neutral.click({ position: { x: 4, y: 4 } })
    else await item.locator('.el-form-item__label').first().click()
    await expect(page.locator('.el-select-dropdown:visible'), `「${label}」下拉应已收起`).toHaveCount(0, { timeout: 10_000 })
  }
}

async function clipboardText(page: Page, mustContain: string): Promise<string> {
  let text = ''
  await expect.poll(async () => {
    text = await page.evaluate(() => navigator.clipboard.readText()).catch(() => '')
    return text
  }, { timeout: 30_000, message: `剪贴板应包含 ${mustContain}` }).toContain(mustContain)
  return text
}

const EXPECTED_TABLE_TOOLS = [
  '数据同步', '数据对比', '数据传输', '数据迁移', '大数据导出', '数据导入', '数据生成器',
  '结构变更追踪', 'ER 图', 'ER 建模', '数据字典', 'SQL 代码片段', '可视化执行计划',
]

async function expectMenuInventory(page: Page, state: FixtureState, table: string): Promise<void> {
  const menu = await openTableMenu(page, state, table)
  const labels = await menu.locator(':scope > .ctx-item > .ctx-item-label').allTextContents()
  const expectedTop = [
    '打开数据', '打开 SQL 查询', '设计表', '生成 SELECT', '生成 INSERT', '生成 UPDATE', '查看 DDL',
    '重命名', '导入数据…', '导出数据', '复制为', '数据对比…', '数据字典', '复制表名', '生成测试数据', 'ER 图…', '删除表',
    '更多工具与插件',
  ]
  expect(labels, `表节点菜单顺序或入口不完整: ${labels.join(' / ')}`).toEqual(expectedTop)
  expect(await menu.locator('.ctx-item.is-disabled').count(), '四个主流方言的支持动作不应被禁用').toBe(0)

  const expectedChildren: Record<string, string[]> = {
    导出数据: ['快速导出 CSV', '快速导出 JSON', '导出 XLSX', '导出 INSERT SQL', '高级导出…', '加载到结果面板'],
    复制为: ['CSV', 'JSON', 'INSERT SQL'],
    数据字典: ['查看表数据字典…', '导出当前表 HTML', '导出当前表 Markdown', '复制字段说明…'],
    生成测试数据: ['快速生成 10 行', '快速生成 100 行', '使用上次规则生成', '打开高级数据生成器…'],
  }
  for (const [parentLabel, children] of Object.entries(expectedChildren)) {
    const label = menu.locator(':scope > .ctx-item > .ctx-item-label').filter({ hasText: new RegExp(`^${parentLabel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) })
    const parent = label.locator('..')
    await expect(parent, `缺少菜单分组 ${parentLabel}`).toBeVisible()
    const actual = await parent.locator(':scope > .ctx-submenu > .ctx-item > .ctx-item-label').allTextContents()
    expect(actual, `${parentLabel} 子菜单顺序或入口不完整`).toEqual(children)
  }

  const moreLabel = menu.locator(':scope > .ctx-item > .ctx-item-label').filter({ hasText: /^更多工具与插件$/ })
  const moreItems = moreLabel.locator('..').locator(':scope > .ctx-submenu > .ctx-item')
  const toolLabels = await moreItems.locator(':scope > .ctx-item-label').allTextContents()
  expect(toolLabels.slice(0, EXPECTED_TABLE_TOOLS.length), '内置表级工具入口不完整').toEqual(EXPECTED_TABLE_TOOLS)
  expect(toolLabels.length, '更多工具与插件不得为空').toBeGreaterThanOrEqual(EXPECTED_TABLE_TOOLS.length)
  for (const label of toolLabels) expect(label.trim().length, '工具入口名称不得为空').toBeGreaterThan(0)
  expect(await moreLabel.locator('..').locator(':scope > .ctx-submenu > .ctx-item.is-disabled').count(), '表级工具入口不应禁用').toBe(0)

  const submenus = menu.locator('.ctx-submenu')
  for (let i = 0; i < await submenus.count(); i += 1) {
    expect(await submenus.nth(i).locator(':scope > .ctx-item').count(), '不得出现空子菜单').toBeGreaterThan(0)
  }
  await page.keyboard.press('Escape')
}

for (const dbType of ['MySQL', 'PostgreSQL', 'Oracle', 'SQLServer'] as const) {
  test.describe(`表节点右键自动化覆盖 - ${dbType}`, () => {
    const configured = getDatabaseByType(dbType)
    const runId = createRunId()
    const suffix = runId.replace(/[^a-zA-Z0-9_]/g, '_').slice(-8).toLowerCase()
    const connectionName = `E2E-TableActions-${dbType}-${runId}`
    let apiContext: APIRequestContext | undefined
    let dataSourceId: number | undefined
    let dataDir: string | undefined
    let state: FixtureState | undefined
    let originalSqlSafety: { guardEnabled: boolean; readOnlyDefault: boolean } | undefined

    test.beforeAll(async ({ playwright }) => {
      test.skip(!configured, `未配置真实 ${dbType} 数据库`)
      apiContext = await playwright.request.newContext()
      originalSqlSafety = await apiGetSqlSafety(apiContext)
      if (originalSqlSafety.guardEnabled || originalSqlSafety.readOnlyDefault) {
        await apiUpdateSqlSafety(apiContext, { guardEnabled: false, readOnlyDefault: false })
      }
      dataSourceId = await apiCreateDataSource(apiContext, {
        ...configured!,
        name: connectionName,
      })
      const databaseName = await resolveDatabaseName(apiContext, dataSourceId, dbType, configured!)
      const dialect = buildDialect(dbType, databaseName, suffix)
      dataDir = path.resolve(process.cwd(), '..', '.data', `table-actions-${dbType}-${suffix}`)
      await fs.mkdir(dataDir, { recursive: true })
      state = {
        api: apiContext,
        dataSourceId,
        connectionName,
        dataDir,
        dialect,
        createdTables: new Set(),
      }
    })

    test.afterAll(async () => {
      if (!apiContext) return
      const failures = await collectCleanupFailures([
        {
          label: 'drop table fixtures',
          run: async () => {
            if (state) await cleanupTables(state)
          },
        },
        {
          label: 'evict metadata cache',
          run: async () => {
            if (dataSourceId !== undefined) await apiEvictMetadataCache(apiContext!, dataSourceId)
          },
        },
        {
          label: 'restore SQL safety settings',
          run: async () => {
            if (originalSqlSafety) await apiUpdateSqlSafety(apiContext!, originalSqlSafety)
          },
        },
        {
          label: 'delete isolated data source',
          run: async () => {
            if (dataSourceId !== undefined) await apiDeleteDataSource(apiContext!, dataSourceId)
          },
        },
        {
          label: 'remove temporary files',
          run: async () => {
            if (dataDir) await fs.rm(dataDir, { recursive: true, force: true })
          },
        },
      ])
      await apiContext.dispose()
      expect(failures, `afterAll cleanup failed: ${JSON.stringify(failures)}`).toEqual([])
    })

    test.beforeEach(() => {
      test.setTimeout(300_000)
    })

    test('完整菜单：所有可用入口显示，所有分组均有真实叶子', async ({ page }) => {
      test.skip(!state, `未创建 ${dbType} 真实测试数据源`)
      const table = tableName(state!.dialect, 'menu')
      try {
        await createTable(state!, table)
        await openWorkspace(page, state!)
        await expectMenuInventory(page, state!, table)
      } finally {
        await dropTable(state!, table).catch(() => undefined)
      }
    })

    test('核心读写：打开数据/SQL/设计表/生成并执行 SELECT INSERT UPDATE', async ({ page, request }) => {
      test.skip(!state, `未创建 ${dbType} 真实测试数据源`)
      const table = tableName(state!.dialect, 'core')
      const insertedName = `ui-insert-${suffix}`
      const updatedName = `ui-update-${suffix}`
      try {
        await createTable(state!, table)
        await openWorkspace(page, state!)

        await openTableMenu(page, state!, table)
        await clickContextMenuPath(page, ['打开数据'])
        const dataTab = page.locator('.data-tab').last()
        await expect(dataTab).toBeVisible({ timeout: 30_000 })
        await expect(dataTab).toContainText(`alpha-${suffix}`, { timeout: 45_000 })
        await expect(page.locator('.wb-tab-bar .el-tabs__item').filter({ hasText: state!.dialect.normalizeName(table) }).last()).toBeVisible({ timeout: 20_000 })

        await openTableMenu(page, state!, table)
        await clickContextMenuPath(page, ['打开 SQL 查询'])
        await expect(page.locator('.sql-monaco-host .view-lines, .monaco-editor .view-lines').first()).toBeVisible({ timeout: 30_000 })
        await expect.poll(() => editorText(page), { timeout: 20_000 }).toContain(state!.dialect.normalizeName(table))

        await openTableMenu(page, state!, table)
        await clickContextMenuPath(page, ['设计表'])
        await expect(page.locator('.designer-tab').last()).toBeVisible({ timeout: 30_000 })
        await expect(page.locator('.designer-tab .td-meta .el-form-item').filter({ hasText: '表名' }).locator('input').last())
          .toHaveValue(state!.dialect.normalizeName(table), { timeout: 30_000 })

        // 回到 SQL 查询标签，避免设计器标签没有 Monaco 编辑器。
        await openTableMenu(page, state!, table)
        await clickContextMenuPath(page, ['打开 SQL 查询'])
        await openTableMenu(page, state!, table)
        await clickContextMenuPath(page, ['生成 SELECT'])
        await expect.poll(() => editorText(page), { timeout: 20_000 }).toContain('SELECT')
        expect(await editorText(page)).toContain(state!.dialect.qualify(table))
        const selectBody = await runSelectedSql(page)
        const selectRows = selectBody.data?.data ?? selectBody.data?.batchItems?.[0]?.data ?? []
        expect(JSON.stringify(selectRows)).toContain(`alpha-${suffix}`)

        await openTableMenu(page, state!, table)
        await clickContextMenuPath(page, ['生成 INSERT'])
        await expect.poll(() => editorText(page), { timeout: 20_000 }).toContain('INSERT INTO')
        await setEditorText(page, state!.dialect.insertSql(table, 90, insertedName, 90))
        await runSelectedSql(page)
        const inserted = await apiExecuteSelect(request, {
          dataSourceId: state!.dataSourceId,
          databaseName: state!.dialect.databaseName,
          schemaName: state!.dialect.schemaName,
          sql: `${state!.dialect.selectSql(table)} WHERE ${state!.dialect.quoteColumn('id')} = 90`,
        })
        expect(inserted.data).toHaveLength(1)
        expect(Object.values(inserted.data[0]).map(String)).toContain(insertedName)

        await openTableMenu(page, state!, table)
        await clickContextMenuPath(page, ['生成 UPDATE'])
        await expect.poll(() => editorText(page), { timeout: 20_000 }).toContain('UPDATE')
        await setEditorText(page, state!.dialect.updateSql(table, 90, updatedName, 91))
        await runSelectedSql(page)
        const updated = await apiExecuteSelect(request, {
          dataSourceId: state!.dataSourceId,
          databaseName: state!.dialect.databaseName,
          schemaName: state!.dialect.schemaName,
          sql: `${state!.dialect.selectSql(table)} WHERE ${state!.dialect.quoteColumn('id')} = 90`,
        })
        expect(updated.data).toHaveLength(1)
        expect(Object.values(updated.data[0]).map(String)).toContain(updatedName)
      } finally {
        await dropTable(state!, table).catch(() => undefined)
      }
    })

    test('DDL 与对象生命周期：查看 DDL、复制表名、重命名、删除及 API 回查', async ({ page, request, context }) => {
      test.skip(!state, `未创建 ${dbType} 真实测试数据源`)
      const oldName = tableName(state!.dialect, 'old')
      const newName = tableName(state!.dialect, 'new')
      const dropName = tableName(state!.dialect, 'del')
      try {
        await createTable(state!, oldName)
        await createTable(state!, dropName)
        await openWorkspace(page, state!)
        await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(page.url()).origin })

        await openTableMenu(page, state!, oldName)
        await clickContextMenuPath(page, ['查看 DDL'])
        const ddlTab = page.locator('.ddl-tab').last()
        await expect(ddlTab).toBeVisible({ timeout: 30_000 })
        await expect(ddlTab.locator('.ddl-object-name')).toContainText(state!.dialect.normalizeName(oldName), { timeout: 30_000 })
        await expect(ddlTab.locator('.ddl-editor-wrap')).toBeVisible({ timeout: 30_000 })

        await openTableMenu(page, state!, oldName)
        await clickContextMenuPath(page, ['复制表名'])
        await clipboardText(page, state!.dialect.normalizeName(oldName))

        await openTableMenu(page, state!, oldName)
        await clickContextMenuPath(page, ['重命名'])
        const prompt = page.locator('.el-message-box:visible').last()
        await expect(prompt).toContainText(state!.dialect.normalizeName(oldName), { timeout: 15_000 })
        await prompt.locator('input').first().fill(state!.dialect.normalizeName(newName))
        const renameResponse = page.waitForResponse(
          response => response.url().includes('/api/metadata/rename') && response.request().method() === 'POST',
          { timeout: 60_000 },
        )
        await prompt.getByRole('button', { name: '确认' }).last().click()
        const response = await renameResponse
        expect(response.status()).toBe(200)
        const renameBody = await response.json() as Record<string, any>
        expect(renameBody.code).toBe(200)
        state!.createdTables.delete(state!.dialect.normalizeName(oldName))
        state!.createdTables.add(state!.dialect.normalizeName(newName))
        await expect(page.locator('.el-message--success').filter({ hasText: state!.dialect.normalizeName(newName) }).last()).toBeVisible({ timeout: 20_000 })
        await revealTable(page, state!, newName)
        await expect(treeNode(page, tableTarget(state!, oldName))).toHaveCount(0, { timeout: 15_000 })
        await apiEvictMetadataCache(request, state!.dataSourceId)
        const renamedTables = await apiGetTables(request, state!.dataSourceId, state!.dialect.databaseName, state!.dialect.schemaName)
        expect(renamedTables.map(String)).toContain(state!.dialect.normalizeName(newName))
        expect(renamedTables.map(String)).not.toContain(state!.dialect.normalizeName(oldName))
        const preserved = await apiExecuteSelect(request, {
          dataSourceId: state!.dataSourceId,
          databaseName: state!.dialect.databaseName,
          schemaName: state!.dialect.schemaName,
          sql: `${state!.dialect.selectSql(newName)} WHERE ${state!.dialect.quoteColumn('id')} = 1`,
        })
        expect(preserved.data).toHaveLength(1)
        await dropTable(state!, newName)

        await openTableMenu(page, state!, dropName)
        await clickContextMenuPath(page, ['删除表'])
        const confirm = page.locator('.el-message-box:visible').last()
        await expect(confirm).toContainText(state!.dialect.normalizeName(dropName), { timeout: 15_000 })
        const dropResponse = page.waitForResponse(
          response => response.url().includes('/api/sql/execute') && response.request().method() === 'POST',
          { timeout: 60_000 },
        )
        await confirm.getByRole('button', { name: '删除' }).last().click()
        const dropJson = await (await dropResponse).json() as Record<string, any>
        expect(dropJson.code).toBe(200)
        state!.createdTables.delete(state!.dialect.normalizeName(dropName))
        await expect(page.locator('.el-message--success').filter({ hasText: '已删除' }).last()).toBeVisible({ timeout: 20_000 })
        await apiEvictMetadataCache(request, state!.dataSourceId)
        const remaining = await apiGetTables(request, state!.dataSourceId, state!.dialect.databaseName, state!.dialect.schemaName)
        expect(remaining.map(String)).not.toContain(state!.dialect.normalizeName(dropName))
      } finally {
        await dropTable(state!, oldName).catch(() => undefined)
        await dropTable(state!, newName).catch(() => undefined)
        await dropTable(state!, dropName).catch(() => undefined)
      }
    })

    test('数据导入、导出、加载结果与复制格式：表节点上下文和真实内容一致', async ({ page, request, context }) => {
      test.skip(!state, `未创建 ${dbType} 真实测试数据源`)
      const table = tableName(state!.dialect, 'io')
      try {
        await createTable(state!, table)
        await openWorkspace(page, state!)
        await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(page.url()).origin })
        await openTableMenu(page, state!, table)
        await clickContextMenuPath(page, ['打开 SQL 查询'])

        const csv = await captureDownload(page, async () => {
          await openTableMenu(page, state!, table)
          await clickContextMenuPath(page, ['导出数据', '快速导出 CSV'])
        }, state!.dataDir)
        const csvText = await fs.readFile(csv.filePath, 'utf8')
        expect(csvText).toContain('alpha-')
        expect(csvText.toLowerCase()).toContain('qty')

        const jsonDownload = await captureDownload(page, async () => {
          await openTableMenu(page, state!, table)
          await clickContextMenuPath(page, ['导出数据', '快速导出 JSON'])
        }, state!.dataDir)
        const jsonRows = JSON.parse((await fs.readFile(jsonDownload.filePath, 'utf8')).replace(/^\uFEFF/, '')) as Array<Record<string, unknown>>
        expect(jsonRows.length).toBe(2)
        expect(JSON.stringify(jsonRows)).toContain(`beta-${suffix}`)

        const xlsxDownload = await captureDownload(page, async () => {
          await openTableMenu(page, state!, table)
          await clickContextMenuPath(page, ['导出数据', '导出 XLSX'])
        }, state!.dataDir)
        expect((await fs.stat(xlsxDownload.filePath)).size).toBeGreaterThan(0)
        expect((await fs.readFile(xlsxDownload.filePath)).subarray(0, 2).toString('ascii')).toBe('PK')

        const insertDownload = await captureDownload(page, async () => {
          await openTableMenu(page, state!, table)
          await clickContextMenuPath(page, ['导出数据', '导出 INSERT SQL'])
        }, state!.dataDir)
        const insertText = await fs.readFile(insertDownload.filePath, 'utf8')
        expect(insertText.toUpperCase()).toContain('INSERT INTO')
        expect(insertText).toContain(`alpha-${suffix}`)

        await openTableMenu(page, state!, table)
        await clickContextMenuPath(page, ['导出数据', '加载到结果面板'])
        await expect(page.locator('.output-panel, .result').first()).toContainText(`alpha-${suffix}`, { timeout: 45_000 })

        const copy = async (label: string): Promise<string> => {
          await openTableMenu(page, state!, table)
          await clickContextMenuPath(page, ['复制为', label])
          await expect(page.locator('.el-message--success').filter({ hasText: '已复制' }).last()).toBeVisible({ timeout: 30_000 })
          return clipboardText(page, label === 'JSON' ? `beta-${suffix}` : `alpha-${suffix}`)
        }
        const copiedCsv = await copy('CSV')
        expect(copiedCsv.toLowerCase()).toContain('qty')
        const copiedJson = await copy('JSON')
        expect(() => JSON.parse(copiedJson)).not.toThrow()
        const copiedInsert = await copy('INSERT SQL')
        expect(copiedInsert.toUpperCase()).toContain('INSERT INTO')

        await openTableMenu(page, state!, table)
        await clickContextMenuPath(page, ['导出数据', '高级导出…'])
        const bigExport = page.locator('.tool-host-dialog:visible').filter({ hasText: '大数据导出' }).last()
        await expect(bigExport).toBeVisible({ timeout: 30_000 })
        await expect(bigExport.locator('.big-export')).toBeVisible()
        await expect(bigExport.locator('.el-form-item').filter({ hasText: '数据源' }).first().locator('.el-select')).toContainText(state!.connectionName, { timeout: 30_000 })
        await expect(bigExport.locator('.el-form-item').filter({ hasText: '数据库' }).first().locator('.el-select')).toContainText(state!.dialect.databaseName, { timeout: 30_000 })
        await expect(bigExport.locator('.el-form-item').filter({ hasText: '来源' }).locator('.el-radio-button.is-active')).toContainText('表', { timeout: 30_000 })
        const exportTableLabel = bigExport.locator('.el-form-item__label').filter({ hasText: /^表$/ })
        const exportTableItem = exportTableLabel.locator('..')
        await expect(exportTableItem.locator('.el-select')).toContainText(state!.dialect.normalizeName(table), { timeout: 60_000 })
        await closeTopDialog(page)

        const importFile = path.join(state!.dataDir, `${table}-import.csv`)
        await fs.writeFile(importFile, `id,name,qty\n90,import-${suffix},90\n`, 'utf8')
        await openTableMenu(page, state!, table)
        await clickContextMenuPath(page, ['导入数据…'])
        const importDialog = page.locator('.import-wizard-dialog:visible').last()
        await expect(importDialog).toContainText(`目标表：${state!.dialect.normalizeName(table)}`, { timeout: 20_000 })
        await importDialog.locator('input[type="file"]').setInputFiles(importFile)
        const next = importDialog.getByRole('button', { name: '下一步', exact: true })
        await next.click()
        await expect(importDialog.locator('.iw-preview-table')).toBeVisible({ timeout: 15_000 })
        await next.click()
        await expect(importDialog.locator('.iw-map-table')).toBeVisible({ timeout: 15_000 })
        const autoMap = importDialog.getByRole('button', { name: '自动映射' })
        if (await autoMap.isVisible().catch(() => false)) await autoMap.click()
        await next.click()
        await expect(importDialog.locator('.iw-options-form')).toBeVisible({ timeout: 15_000 })
        await importDialog.getByRole('button', { name: '执行导入', exact: true }).click()
        await expect(importDialog.locator('.iw-result')).toBeVisible({ timeout: 90_000 })
        const imported = await apiExecuteSelect(request, {
          dataSourceId: state!.dataSourceId,
          databaseName: state!.dialect.databaseName,
          schemaName: state!.dialect.schemaName,
          sql: `${state!.dialect.selectSql(table)} WHERE ${state!.dialect.quoteColumn('id')} = 90`,
        })
        expect(imported.data).toHaveLength(1)
        await closeTopDialog(page)
      } finally {
        await dropTable(state!, table).catch(() => undefined)
      }
    })

    test('数据对比、字典、生成器和 ER：所有静态叶子带入正确表上下文', async ({ page, context }) => {
      test.skip(!state, `未创建 ${dbType} 真实测试数据源`)
      test.setTimeout(600_000)
      const parent = tableName(state!.dialect, 'par')
      const child = tableName(state!.dialect, 'child')
      try {
        await createRelationFixture(state!, parent, child)
        await openWorkspace(page, state!)
        await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(page.url()).origin })

        await openTableMenu(page, state!, child)
        await clickContextMenuPath(page, ['数据对比…'])
        const compareDialog = page.locator('.el-dialog:visible').filter({ hasText: '数据对比' }).last()
        await expect(compareDialog).toBeVisible({ timeout: 30_000 })
        await expect(compareDialog.locator('.dc-source-info')).toContainText(state!.connectionName, { timeout: 30_000 })
        await expect(compareDialog.locator('.dc-source-info')).toContainText(state!.dialect.databaseName)
        await selectInFormItem(compareDialog, '目标数据源', state!.connectionName)
        await selectInFormItem(compareDialog, '目标数据库', new RegExp(`^${state!.dialect.databaseName}$`))
        await selectInFormItem(compareDialog, '对比表', state!.dialect.normalizeName(child))
        const compareButton = compareDialog.getByRole('button', { name: '开始对比' })
        await expect(compareButton).toBeEnabled({ timeout: 30_000 })
        const [compareResponse] = await Promise.all([
          page.waitForResponse(
            response => /\/api\/data-compare\/compare(-batch)?$/.test(new URL(response.url()).pathname) && response.request().method() === 'POST',
            { timeout: 180_000 },
          ),
          compareButton.click(),
        ])
        expect(compareResponse.ok(), await compareResponse.text().catch(() => '')).toBeTruthy()
        const compareBody = await compareResponse.json() as Record<string, any>
        expect(compareBody.code, JSON.stringify(compareBody).slice(0, 500)).toBe(200)
        const compareSummary = compareDialog.locator('.dc-summary')
        await expect(compareSummary).toBeVisible({ timeout: 120_000 })
        await expect(compareSummary).toContainText(/新增\s*0\s*行/)
        await expect(compareSummary).toContainText(/删除\s*0\s*行/)
        await expect(compareSummary).toContainText(/修改\s*0\s*行/)
        await expect(compareSummary).toContainText(/一致\s*1\s*行/)
        await closeTopDialog(page)

        const html = await captureDownload(page, async () => {
          await openTableMenu(page, state!, child)
          await clickContextMenuPath(page, ['数据字典', '导出当前表 HTML'])
        }, state!.dataDir)
        const htmlText = await fs.readFile(html.filePath, 'utf8')
        expect(htmlText).toContain(state!.dialect.normalizeName(child))
        expect(htmlText.toLowerCase()).toContain('parent_id')
        await closeTopDialog(page)

        const markdown = await captureDownload(page, async () => {
          await openTableMenu(page, state!, child)
          await clickContextMenuPath(page, ['数据字典', '导出当前表 Markdown'])
        }, state!.dataDir)
        const markdownText = (await fs.readFile(markdown.filePath, 'utf8')).replace(/\\/g, '')
        expect(markdownText).toContain(state!.dialect.normalizeName(child))
        expect(markdownText.toLowerCase()).toContain('parent_id')
        await closeTopDialog(page)

        await openTableMenu(page, state!, child)
        await clickContextMenuPath(page, ['数据字典', '查看表数据字典…'])
        const dictionary = page.locator('.tool-form-dialog:visible').filter({ has: page.locator('.mock-dict') }).last()
        await expect(dictionary).toBeVisible({ timeout: 30_000 })
        await expect(dictionary.locator('.conn-info')).toContainText(state!.connectionName, { timeout: 45_000 })
        await expect(dictionary.locator('.conn-info')).toContainText(state!.dialect.databaseName)
        await expect(dictionary.locator('.dict-table-item.active')).toContainText(state!.dialect.normalizeName(child), { timeout: 60_000 })
        await closeTopDialog(page)

        await openTableMenu(page, state!, child)
        await clickContextMenuPath(page, ['数据字典', '复制字段说明…'])
        const copyDictionary = page.locator('.tool-form-dialog:visible').filter({ has: page.locator('.mock-dict') }).last()
        await expect(copyDictionary).toBeVisible({ timeout: 30_000 })
        await expect(copyDictionary.locator('.dict-table-item.active')).toContainText(state!.dialect.normalizeName(child), { timeout: 60_000 })
        await copyDictionary.getByRole('button', { name: '复制字段说明', exact: true }).click()
        const expectedTableName = state!.dialect.normalizeName(child)
        const copiedDictionary = await clipboardText(page, expectedTableName.replace(/_/g, '\\_'))
        expect(copiedDictionary.replace(/\\/g, '')).toContain(expectedTableName)
        await closeTopDialog(page)

        const expectGeneratorContext = async (): Promise<Locator> => {
          const generator = page.locator('.tool-form-dialog:visible').filter({ has: page.locator('.mock-generator') }).last()
          await expect(generator).toBeVisible({ timeout: 45_000 })
          await expect(generator.locator('.gen-control--source')).toContainText(state!.connectionName, { timeout: 45_000 })
          await expect(generator.locator('.gen-control--medium').first()).toContainText(state!.dialect.databaseName, { timeout: 45_000 })
          await expect(generator.locator('.gen-control--medium').nth(1)).toContainText(state!.dialect.normalizeName(child), { timeout: 60_000 })
          return generator
        }

        await openTableMenu(page, state!, child)
        await clickContextMenuPath(page, ['生成测试数据', '打开高级数据生成器…'])
        await expectGeneratorContext()
        await closeTopDialog(page)

        for (const [action, rows] of [['快速生成 10 行', 10], ['快速生成 100 行', 100]] as const) {
          await openTableMenu(page, state!, child)
          await clickContextMenuPath(page, ['生成测试数据', action])
          const confirmation = page.locator('.el-message-box:visible').filter({ hasText: '确认向' }).last()
          await expect(confirmation).toContainText(state!.dialect.normalizeName(child), { timeout: 90_000 })
          await expect(confirmation).toContainText(`插入 ${rows} 行数据`)
          await expectGeneratorContext()
          await confirmation.getByRole('button', { name: '取消', exact: true }).click()
          await closeTopDialog(page)
        }

        await openTableMenu(page, state!, child)
        await clickContextMenuPath(page, ['生成测试数据', '使用上次规则生成'])
        await expect(page.locator('.el-message--warning').filter({ hasText: '当前表还没有可复用的上次生成规则' }).last()).toBeVisible({ timeout: 90_000 })
        await expectGeneratorContext()
        await closeTopDialog(page)

        await openTableMenu(page, state!, child)
        await clickContextMenuPath(page, ['ER 图…'])
        const erDialog = page.locator('.er-dialog:visible').last()
        const erWarning = page.locator('.el-message-box:visible').filter({ hasText: '表数量较多' }).last()
        await expect.poll(async () => (await erDialog.count()) + (await erWarning.count()), { timeout: 90_000 }).toBeGreaterThan(0)
        if (await erWarning.isVisible().catch(() => false)) {
          await erWarning.getByRole('button', { name: '继续', exact: true }).click()
        }
        await expect(erDialog).toBeVisible({ timeout: 60_000 })
        await expect(erDialog.locator('.er-workspace')).toBeVisible({ timeout: 180_000 })
        const childNode = erDialog.locator('.er-node').filter({ hasText: state!.dialect.normalizeName(child) })
        const parentNode = erDialog.locator('.er-node').filter({ hasText: state!.dialect.normalizeName(parent) })
        await expect(childNode).toBeVisible()
        await expect(parentNode).toBeVisible()
        await expect(childNode).toContainText(/FK/)
        await expect(childNode).toContainText(/parent_id/i)
        expect(await erDialog.locator('.vue-flow__edge').count(), '外键夹具应渲染至少一条 ER 关系').toBeGreaterThan(0)
        await closeTopDialog(page)
      } finally {
        await dropTable(state!, child).catch(() => undefined)
        await dropTable(state!, parent).catch(() => undefined)
      }
    })

    test('更多工具与插件：十三个内置表级叶子均可启动并继承可用上下文', async ({ page }) => {
      test.skip(!state, `未创建 ${dbType} 真实测试数据源`)
      test.setTimeout(600_000)
      const table = tableName(state!.dialect, 'tools')
      const launch = async (label: string): Promise<void> => {
        await openWorkspace(page, state!)
        await openTableMenu(page, state!, table)
        await clickContextMenuPath(page, ['更多工具与插件', label])
      }
      try {
        await createTable(state!, table)

        await launch('数据同步')
        const sync = page.locator('.el-dialog:visible').filter({ hasText: '数据同步' }).last()
        await expect(sync.locator('.ds-source-info')).toContainText(state!.connectionName, { timeout: 45_000 })
        await expect(sync.locator('.ds-source-info')).toContainText(state!.dialect.databaseName)
        await closeTopDialog(page)

        await launch('数据对比')
        const compare = page.locator('.el-dialog:visible').filter({ hasText: '数据对比' }).last()
        await expect(compare.locator('.dc-source-info')).toContainText(state!.connectionName, { timeout: 45_000 })
        await expect(compare.locator('.dc-source-info')).toContainText(state!.dialect.databaseName)
        await closeTopDialog(page)

        for (const label of ['数据传输', '数据迁移']) {
          await launch(label)
          const transfer = page.locator('.data-transfer-dialog:visible').filter({ hasText: label }).last()
          await expect(transfer).toBeVisible({ timeout: 45_000 })
          await expect(transfer.locator('.el-form-item').filter({ hasText: '源数据源' }).locator('input')).toHaveValue(new RegExp(state!.connectionName))
          await expect(transfer.locator('.el-form-item').filter({ hasText: '源数据源' }).locator('input')).toHaveValue(new RegExp(state!.dialect.databaseName))
          await closeTopDialog(page)
        }

        await launch('大数据导出')
        const exportHost = page.locator('.tool-host-dialog:visible').filter({ hasText: '大数据导出' }).last()
        await expect(exportHost.locator('.big-export')).toBeVisible({ timeout: 45_000 })
        await expect(exportHost.locator('.el-form-item').filter({ hasText: '数据源' }).first().locator('.el-select')).toContainText(state!.connectionName)
        await expect(exportHost.locator('.el-form-item').filter({ hasText: '数据库' }).first().locator('.el-select')).toContainText(state!.dialect.databaseName)
        await closeTopDialog(page)

        await launch('数据导入')
        const importDialog = page.locator('.import-wizard-dialog:visible').last()
        await expect(importDialog).toContainText(`目标表：${state!.dialect.normalizeName(table)}`, { timeout: 60_000 })
        await closeTopDialog(page)

        await launch('数据生成器')
        const generatorHost = page.locator('.tool-host-dialog:visible').filter({ has: page.locator('.mock-generator') }).last()
        await expect(generatorHost).toBeVisible({ timeout: 45_000 })
        await expect(generatorHost.locator('.gen-control--source')).toContainText(state!.connectionName, { timeout: 45_000 })
        await expect(generatorHost.locator('.gen-control--medium').first()).toContainText(state!.dialect.databaseName, { timeout: 45_000 })
        await closeTopDialog(page)

        await openWorkspace(page, state!)
        await openTableMenu(page, state!, table)
        const historyResponse = page.waitForResponse(
          response => response.url().includes('/api/schema-change-ddl/history') && response.request().method() === 'GET',
          { timeout: 60_000 },
        )
        await clickContextMenuPath(page, ['更多工具与插件', '结构变更追踪'])
        const history = await historyResponse
        expect(history.ok(), await history.text().catch(() => '')).toBeTruthy()
        await expect(page).toHaveURL(/\/schema-change-history$/, { timeout: 30_000 })
        await expect(page.locator('.schema-change-history')).toBeVisible({ timeout: 30_000 })

        await launch('ER 图')
        const dynamicEr = page.locator('.er-dialog:visible').last()
        await expect(dynamicEr).toBeVisible({ timeout: 60_000 })
        await closeTopDialog(page)

        await launch('ER 建模')
        const modeling = page.locator('.er-modeling-dialog:visible').last()
        await expect(modeling).toBeVisible({ timeout: 60_000 })
        await modeling.locator('.er-table-selector').click()
        await expect(page.locator('.el-select-dropdown:visible .el-select-dropdown__item').filter({ hasText: state!.dialect.normalizeName(table) }).last()).toBeVisible({ timeout: 60_000 })
        await page.keyboard.press('Escape')
        await closeTopDialog(page)

        await launch('数据字典')
        const dictionaryHost = page.locator('.tool-host-dialog:visible').filter({ has: page.locator('.mock-dict') }).last()
        await expect(dictionaryHost).toBeVisible({ timeout: 45_000 })
        await expect(dictionaryHost.locator('.conn-info')).toContainText(state!.connectionName, { timeout: 60_000 })
        await expect(dictionaryHost.locator('.conn-info')).toContainText(state!.dialect.databaseName)
        await closeTopDialog(page)

        await launch('SQL 代码片段')
        const snippets = page.locator('.tool-host-dialog:visible').filter({ hasText: 'SQL 代码片段' }).last()
        await expect(snippets.locator('.sn-page')).toBeVisible({ timeout: 30_000 })
        await closeTopDialog(page)

        await launch('可视化执行计划')
        const execPlan = page.locator('.tool-host-dialog:visible').filter({ hasText: '可视化执行计划' }).last()
        await expect(execPlan.locator('.exec-plan')).toBeVisible({ timeout: 30_000 })
        await closeTopDialog(page)
      } finally {
        await dropTable(state!, table).catch(() => undefined)
      }
    })
  })
}
