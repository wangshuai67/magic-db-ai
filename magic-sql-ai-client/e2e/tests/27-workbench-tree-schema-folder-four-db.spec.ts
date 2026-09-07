import {
  expect,
  test,
  type APIRequestContext,
  type APIResponse,
  type Download,
  type Locator,
  type Page,
} from '../fixtures/authenticated.fixture'
import {
  apiCreateDataSource,
  apiDeleteDataSource,
  apiEvictMetadataCache,
  apiExecuteSql,
  apiGetDatabases,
  apiGetSqlSafety,
  apiGetTables,
  apiUpdateSqlSafety,
} from '../helpers/api-helpers'
import { collectCleanupFailures, type CleanupAction } from '../helpers/cleanup-helpers'
import {
  clickContextMenuPath,
  expandTreeNode,
  openTreeContextMenu,
  treeNode,
  type ObjectTreeNodeTarget,
} from '../helpers/object-tree-helpers'
import { getDatabasesByType, type DatabaseConfig } from '../config/databases'
import { assertSuccessfulSqlResult, createRunId } from '../helpers/real-db-context'

/**
 * Schema / 对象目录右键菜单 —— MySQL、PostgreSQL、Oracle、SQLServer 真实库回归。
 *
 * 每个方言使用独立数据源和唯一哨兵表；PostgreSQL / SQLServer 另外创建唯一 schema，
 * 以真实树层级验证 database 与 schema 两个上下文槽位。MySQL / Oracle 则反向锁定：
 * database 节点下必须直接出现对象目录，不能为了统一测试写出产品中不存在的 schema 层。
 *
 * 目录刷新会先预热对应元数据缓存，再点真实「刷新」，最后要求同一元数据端点再次携带
 * 正确 database/schema 参数发出请求。这样既验证树重建，也能捕获只清旧 functionsMap、
 * 却遗漏强类型 objectsMap 之类的“界面提示刷新成功但仍读旧缓存”问题。
 */

type SupportedDbType = 'MySQL' | 'PostgreSQL' | 'Oracle' | 'SQLServer'
type FolderKind = 'tables' | 'views' | 'functions' | 'procedures' | 'packages' | 'triggers' | 'queries'

interface FolderContract {
  kind: FolderKind
  label: string
  targetName: string | RegExp
  createEnabled: boolean
  tabTitle?: string
}

interface DbFixture {
  dbType: SupportedDbType
  config: DatabaseConfig
  dataSourceId: number
  connectionName: string
  databaseName: string
  schemaName?: string
  runSuffix: string
  sentinelTable: string
  schemaCreated: boolean
  tableCreated: boolean
}

interface TreeTargets {
  connection: ObjectTreeNodeTarget
  database: ObjectTreeNodeTarget
  schema?: ObjectTreeNodeTarget
}

interface MetadataRequestSpec {
  path: string
  objectKind?: string
  savedQueries?: boolean
}

interface RefreshObjectPlan {
  name: string
  createSql: string[]
  dropSql: string[]
}

const API_BASE_URL = process.env.TEST_BASE_URL || 'http://localhost:18080'
const TABLE_FOLDER = /^表(?:\s*\(\d[\d,]*\))?$/
const DB_TYPES: SupportedDbType[] = ['MySQL', 'PostgreSQL', 'Oracle', 'SQLServer']
const SCHEMA_MENU_LABELS = [
  '切换为当前 Schema',
  '打开 SQL 窗口',
  '刷新',
  '复制 Schema 名',
  'ER 图',
  '快速导出 Schema',
  'Schema / DDL',
  '数据同步…',
  '数据传输…',
  '数据对比…',
  '数据字典',
  '批量数据生成…',
  '查看数据生成任务',
  'ER 建模…',
  '备份与恢复…',
  '更多工具与插件',
]
const SCHEMA_DDL_LABELS = [
  '高级 DDL 导出…',
  '复制全部 DDL',
  '仅导出表',
  '导出表和索引',
  '导出完整对象',
  '发送到 SQL 编辑器',
  '发送到结构同步',
]
const DATA_DICTIONARY_LABELS = [
  '打开数据字典…',
  '快速导出 HTML',
  '快速导出 Markdown',
  '复制数据字典…',
]

function databaseConfig(dbType: SupportedDbType): DatabaseConfig | undefined {
  const configs = getDatabasesByType(dbType)
  return configs.find(config => config.name.includes('Clean')) || configs[0]
}

function folderContracts(dbType: SupportedDbType): FolderContract[] {
  const folders: FolderContract[] = [
    { kind: 'tables', label: '表', targetName: TABLE_FOLDER, createEnabled: true, tabTitle: '新建表' },
    { kind: 'views', label: '视图', targetName: '视图', createEnabled: true, tabTitle: '新建视图' },
    { kind: 'functions', label: '函数', targetName: '函数', createEnabled: true, tabTitle: '新建函数' },
    { kind: 'procedures', label: '存储过程', targetName: '存储过程', createEnabled: true, tabTitle: '新建存储过程' },
    { kind: 'triggers', label: '触发器', targetName: '触发器', createEnabled: true, tabTitle: '新建触发器' },
    // 「查询」不是数据库元数据对象，而是按当前 database/schema 过滤保存查询的虚拟目录；
    // 产品仍把它作为 buildDbChildren 的直属 folder 节点生成，因此必须按同一真实层级覆盖。
    { kind: 'queries', label: '查询', targetName: '查询', createEnabled: true, tabTitle: '新建查询' },
  ]
  if (dbType === 'Oracle') {
    folders.splice(4, 0, {
      kind: 'packages',
      label: '程序包',
      targetName: '程序包',
      // 当前 Package P0 只开放规范/包体 DDL 浏览，目录存在但创建必须置灰。
      createEnabled: false,
    })
  }
  return folders
}

function expectedScopeFolderLabels(dbType: SupportedDbType): string[] {
  return folderContracts(dbType).map(folder => folder.label)
}

function normalizeFolderLabel(label: string): string {
  return TABLE_FOLDER.test(label.trim()) ? '表' : label.trim()
}

/** 独立编码测试侧方言契约，避免导入生产 quoteIdentifier 形成同源断言。 */
function quoteId(dbType: SupportedDbType, name: string): string {
  if (dbType === 'MySQL') return `\`${name.replace(/`/g, '``')}\``
  if (dbType === 'SQLServer') return `[${name.replace(/]/g, ']]')}]`
  const identifier = dbType === 'Oracle' ? name.toUpperCase() : name
  return `"${identifier.replace(/"/g, '""')}"`
}

function qualifiedTable(fixture: DbFixture): string {
  const table = quoteId(fixture.dbType, fixture.sentinelTable)
  return fixture.schemaName ? `${quoteId(fixture.dbType, fixture.schemaName)}.${table}` : table
}

function createTableSql(fixture: DbFixture): string {
  return `CREATE TABLE ${qualifiedTable(fixture)} (${quoteId(fixture.dbType, 'id')} INT NOT NULL PRIMARY KEY)`
}

function dropTableSql(fixture: DbFixture): string {
  const table = qualifiedTable(fixture)
  if (fixture.dbType === 'Oracle') return `DROP TABLE ${table} CASCADE CONSTRAINTS`
  if (fixture.dbType === 'SQLServer') {
    return `IF OBJECT_ID(N'${fixture.schemaName}.${fixture.sentinelTable}', N'U') IS NOT NULL DROP TABLE ${table}`
  }
  return `DROP TABLE IF EXISTS ${table}${fixture.dbType === 'PostgreSQL' ? ' CASCADE' : ''}`
}

function createSchemaSql(fixture: DbFixture): string {
  return `CREATE SCHEMA ${quoteId(fixture.dbType, fixture.schemaName!)}`
}

function dropSchemaSql(fixture: DbFixture): string {
  if (fixture.dbType === 'PostgreSQL') {
    return `DROP SCHEMA IF EXISTS ${quoteId(fixture.dbType, fixture.schemaName!)} CASCADE`
  }
  return `IF EXISTS (SELECT 1 FROM sys.schemas WHERE name = N'${fixture.schemaName}') EXEC(N'DROP SCHEMA ${quoteId(fixture.dbType, fixture.schemaName!)}')`
}

async function executeFixtureSql(
  request: APIRequestContext,
  fixture: DbFixture,
  sql: string,
  includeSchema = true,
): Promise<void> {
  assertSuccessfulSqlResult(
    await apiExecuteSql(request, {
      dataSourceId: fixture.dataSourceId,
      databaseName: fixture.databaseName,
      schemaName: includeSchema ? fixture.schemaName : undefined,
      sql,
    }),
    sql,
  )
}

async function resolveTreeDatabase(
  request: APIRequestContext,
  dataSourceId: number,
  dbType: SupportedDbType,
  config: DatabaseConfig,
): Promise<string> {
  const databases = await apiGetDatabases(request, dataSourceId, 120_000)
  const expected = dbType === 'Oracle' ? config.username : config.databaseName
  const match = databases.find(name => name.toLowerCase() === expected.toLowerCase())
  if (!match) {
    throw new Error(
      `${dbType} 对象树未返回配置目标 ${expected}；为避免在错误库创建夹具，已停止。实际节点：${databases.join(', ')}`,
    )
  }
  return match
}

async function createFixture(
  request: APIRequestContext,
  dbType: SupportedDbType,
  config: DatabaseConfig,
  onDataSourceCreated: (dataSourceId: number) => void,
  onFixturePrepared: (fixture: DbFixture) => void,
): Promise<DbFixture> {
  const runId = createRunId()
  const suffix = runId.replace(/[^a-zA-Z0-9]/g, '').slice(-8).toLowerCase()
  const connectionName = `E2E-SchemaFolder-${dbType}-${runId}`
  const dataSourceId = await apiCreateDataSource(request, {
    name: connectionName,
    dbType: config.dbType,
    host: config.host,
    port: config.port,
    databaseName: config.databaseName,
    username: config.username,
    password: config.password,
    driverClass: config.driverClass,
    url: config.url,
    properties: config.properties,
  })
  // 后续任一步失败，afterAll 仍必须知道刚创建的数据源 ID。
  onDataSourceCreated(dataSourceId)
  const databaseName = await resolveTreeDatabase(request, dataSourceId, dbType, config)
  const schemaName = dbType === 'PostgreSQL' || dbType === 'SQLServer' ? `e2e_sf_${suffix}` : undefined
  const rawTable = `e2e_sf_table_${suffix}`
  const fixture: DbFixture = {
    dbType,
    config,
    dataSourceId,
    connectionName,
    databaseName,
    schemaName,
    runSuffix: suffix,
    sentinelTable: dbType === 'Oracle' ? rawTable.toUpperCase() : rawTable,
    schemaCreated: false,
    tableCreated: false,
  }
  // schema / 表创建途中失败时也保留已完成步骤的清理标记。
  onFixturePrepared(fixture)

  if (schemaName) {
    // schema 尚未创建，不能把 schemaName 作为执行上下文传给后端。
    await executeFixtureSql(request, fixture, createSchemaSql(fixture), false)
    fixture.schemaCreated = true
  }
  await executeFixtureSql(request, fixture, createTableSql(fixture))
  fixture.tableCreated = true
  await apiEvictMetadataCache(request, dataSourceId)

  const tables = await apiGetTables(request, dataSourceId, databaseName, schemaName)
  expect(tables, `${dbType} 夹具表应进入目标 database/schema 元数据`).toContain(fixture.sentinelTable)
  return fixture
}

function treeTargets(fixture: DbFixture): TreeTargets {
  const connection: ObjectTreeNodeTarget = { type: 'connection', name: fixture.connectionName }
  const database: ObjectTreeNodeTarget = {
    type: 'database',
    name: fixture.databaseName,
    parentNames: [fixture.connectionName],
  }
  const schema = fixture.schemaName
    ? ({
        type: 'schema',
        name: fixture.schemaName,
        parentNames: [fixture.connectionName, fixture.databaseName],
      } as ObjectTreeNodeTarget)
    : undefined
  return { connection, database, schema }
}

function folderTarget(fixture: DbFixture, folder: FolderContract): ObjectTreeNodeTarget {
  return {
    type: 'folder',
    name: folder.targetName,
    parentNames: fixture.schemaName
      ? [fixture.connectionName, fixture.databaseName, fixture.schemaName]
      : [fixture.connectionName, fixture.databaseName],
  }
}

function folderObjectTarget(
  fixture: DbFixture,
  folder: FolderContract,
  name: string,
): ObjectTreeNodeTarget {
  return {
    type: folder.kind === 'tables' ? 'table' : folder.kind === 'queries' ? 'query' : folder.kind.slice(0, -1) as ObjectTreeNodeTarget['type'],
    name,
    parentNames: [...(folderTarget(fixture, folder).parentNames || []), folder.targetName],
  }
}

async function openWorkspace(page: Page, fixture: DbFixture): Promise<TreeTargets> {
  await page.addInitScript(() => {
    sessionStorage.setItem('session.localUnlocked', '1')
    localStorage.setItem('workbench.aiPanelCollapsed', 'true')
    localStorage.setItem('workbench.outputPanelCollapsed', 'true')
  })
  // URL 自动恢复展开也可能触发冷缓存请求；监听必须早于 goto 和后续显式 expand。
  const initialTables = waitForFolderMetadata(page, fixture, 'tables')
  const initialSavedQueries = waitForFolderMetadata(page, fixture, 'queries')
  await page.goto(`/workspace?connectionId=${fixture.dataSourceId}`)
  await expect(page.locator('.workbench-main, .editor').first()).toBeVisible({ timeout: 30_000 })

  const targets = treeTargets(fixture)
  await expandTreeNode(page, targets.connection, 60_000)
  await expandTreeNode(page, targets.database, 120_000)
  if (targets.schema) await expandTreeNode(page, targets.schema, 120_000)
  await assertMetadataResponses(await initialTables, `${fixture.dbType}/tables 初次元数据加载`)
  await assertMetadataResponses(await initialSavedQueries, `${fixture.dbType}/queries 初次应用数据加载`)
  return targets
}

async function collapseTreeNode(page: Page, target: ObjectTreeNodeTarget): Promise<void> {
  const node = treeNode(page, target)
  await expect(node).toBeVisible({ timeout: 30_000 })
  const switcher = node.locator(':scope > .el-tree-node__content .el-tree-node__expand-icon').first()
  if (await node.evaluate(element => element.classList.contains('is-expanded')) && await switcher.isVisible().catch(() => false)) {
    await switcher.click()
    await expect(node).not.toHaveClass(/is-expanded/, { timeout: 20_000 })
  }
}

async function directChildLabels(page: Page, target: ObjectTreeNodeTarget): Promise<string[]> {
  const node = treeNode(page, target)
  await expect(node).toBeVisible({ timeout: 30_000 })
  return node
    .locator(':scope > .el-tree-node__children > .el-tree-node > .el-tree-node__content .tree-label')
    .allTextContents()
}

function topLevelLabels(menu: Locator): Promise<string[]> {
  return menu.locator(':scope > .ctx-item > .ctx-item-label').allTextContents()
}

function topLevelItem(menu: Locator, label: string): Locator {
  return menu
    .locator(':scope > .ctx-item > .ctx-item-label')
    .filter({ hasText: new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) })
    .first()
    .locator('..')
}

async function expectSubmenuLabels(menu: Locator, label: string, expected: string[]): Promise<void> {
  const item = topLevelItem(menu, label)
  await expect(item).toBeVisible({ timeout: 20_000 })
  await item.hover()
  const submenu = item.locator(':scope > .ctx-submenu')
  await expect(submenu).toBeVisible({ timeout: 20_000 })
  await expect.poll(
    () => submenu.locator(':scope > .ctx-item > .ctx-item-label').allTextContents(),
    { timeout: 20_000, message: `${label} 子菜单应完整且顺序固定` },
  ).toEqual(expected)
}

function metadataRequestSpecs(kind: FolderKind): MetadataRequestSpec[] {
  switch (kind) {
    case 'tables': return [{ path: '/metadata/tables' }]
    case 'views': return [{ path: '/metadata/views' }]
    case 'functions': return [{ path: '/metadata/objects', objectKind: 'function' }]
    case 'procedures': return [{ path: '/metadata/objects', objectKind: 'procedure' }]
    case 'packages': return [
      { path: '/metadata/objects', objectKind: 'package' },
      { path: '/metadata/objects', objectKind: 'package_body' },
    ]
    case 'triggers': return [{ path: '/metadata/triggers' }]
    // 保存查询来自应用自己的 CRUD，不携带 database/schema 查询参数；响应中的记录再按作用域过滤。
    case 'queries': return [{ path: '/saved-queries', savedQueries: true }]
  }
}

function matchesMetadataRequest(
  method: string,
  rawUrl: string,
  fixture: DbFixture,
  spec: MetadataRequestSpec,
): boolean {
  if (method !== 'GET') return false
  const url = new URL(rawUrl)
  if (!url.pathname.endsWith(spec.path)) return false
  if (spec.savedQueries) return true
  if (url.searchParams.get('dataSourceId') !== String(fixture.dataSourceId)) return false
  if (url.searchParams.get('databaseName') !== fixture.databaseName) return false
  if ((url.searchParams.get('schemaName') || undefined) !== fixture.schemaName) return false
  return !spec.objectKind || url.searchParams.get('objectKind') === spec.objectKind
}

function responseMatchesMetadata(response: APIResponse, fixture: DbFixture, spec: MetadataRequestSpec): boolean {
  return matchesMetadataRequest(response.request().method(), response.url(), fixture, spec)
}

function waitForFolderMetadata(page: Page, fixture: DbFixture, kind: FolderKind): Promise<APIResponse[]> {
  return Promise.all(
    metadataRequestSpecs(kind).map(spec => page.waitForResponse(
      response => responseMatchesMetadata(response, fixture, spec),
      { timeout: 120_000 },
    )),
  ).catch(error => {
    throw new Error(
      `${fixture.dbType}/${kind} 在 120 秒内未按真实 database/schema 作用域重拉目录数据`,
      { cause: error },
    )
  })
}

async function assertMetadataResponses(
  responses: APIResponse[],
  label: string,
  expected?: { name: string; present: boolean; fixture: DbFixture },
): Promise<void> {
  for (const response of responses) {
    expect(response.ok(), `${label} HTTP ${response.status()}: ${response.url()}`).toBeTruthy()
    const json = await response.json()
    expect(json.code, `${label} 业务响应: ${JSON.stringify(json).slice(0, 600)}`).toBe(200)
    expect(Array.isArray(json.data), `${label} 应返回对象数组`).toBeTruthy()
    if (expected) {
      const scopedItems = response.url().endsWith('/api/saved-queries')
        ? json.data.filter((item: Record<string, unknown>) =>
            Number(item.dataSourceId) === expected.fixture.dataSourceId
            && String(item.databaseName || '') === expected.fixture.databaseName
            && String(item.schemaName || '') === String(expected.fixture.schemaName || ''))
        : json.data
      const names = scopedItems.map((item: unknown) => {
        if (typeof item === 'string') return item
        if (item && typeof item === 'object' && 'name' in item) return String(item.name)
        return ''
      })
      if (expected.present) expect(names, `${label} 应包含新对象 ${expected.name}`).toContain(expected.name)
      else expect(names, `${label} 不应继续返回已删除对象 ${expected.name}`).not.toContain(expected.name)
    }
  }
}

function waitForCacheEviction(page: Page, fixture: DbFixture): Promise<APIResponse> {
  return page.waitForResponse(response => {
    if (response.request().method() !== 'POST') return false
    const url = new URL(response.url())
    return url.pathname.endsWith('/metadata/cache/evict')
      && url.searchParams.get('dataSourceId') === String(fixture.dataSourceId)
  }, { timeout: 120_000 })
}

async function assertCacheEvictionResponse(response: APIResponse, label: string): Promise<void> {
  expect(response.ok(), `${label} HTTP ${response.status()}: ${response.url()}`).toBeTruthy()
  const body = await response.json()
  expect(body.code, `${label} 业务响应: ${JSON.stringify(body).slice(0, 600)}`).toBe(200)
}

function qualifiedObject(fixture: DbFixture, name: string): string {
  const objectName = quoteId(fixture.dbType, name)
  return fixture.schemaName ? `${quoteId(fixture.dbType, fixture.schemaName)}.${objectName}` : objectName
}

function oracleDrop(dropSql: string, missingCode: number): string {
  return `BEGIN
  EXECUTE IMMEDIATE '${dropSql.replace(/'/g, "''")}';
EXCEPTION
  WHEN OTHERS THEN
    IF SQLCODE != ${missingCode} THEN RAISE; END IF;
END;`
}

function refreshObjectName(fixture: DbFixture, kind: FolderKind): string {
  const prefix: Record<FolderKind, string> = {
    tables: 't',
    views: 'v',
    functions: 'fn',
    procedures: 'pr',
    packages: 'pkg',
    triggers: 'tr',
    queries: 'q',
  }
  const raw = `e2e_sf_${prefix[kind]}_${fixture.runSuffix}`
  return fixture.dbType === 'Oracle' && kind !== 'queries' ? raw.toUpperCase() : raw
}

function refreshObjectPlan(fixture: DbFixture, kind: FolderKind): RefreshObjectPlan {
  const name = refreshObjectName(fixture, kind)
  const q = (value: string) => quoteId(fixture.dbType, value)
  const fq = (value: string) => qualifiedObject(fixture, value)
  const sentinel = fq(fixture.sentinelTable)

  if (kind === 'queries') return { name, createSql: [], dropSql: [] }

  if (kind === 'tables') {
    const dropSql = fixture.dbType === 'Oracle'
      ? oracleDrop(`DROP TABLE ${fq(name)} CASCADE CONSTRAINTS PURGE`, -942)
      : fixture.dbType === 'SQLServer'
        ? `IF OBJECT_ID(N'${fq(name)}', N'U') IS NOT NULL DROP TABLE ${fq(name)}`
        : `DROP TABLE IF EXISTS ${fq(name)}${fixture.dbType === 'PostgreSQL' ? ' CASCADE' : ''}`
    return { name, createSql: [`CREATE TABLE ${fq(name)} (${q('id')} INT NOT NULL PRIMARY KEY)`], dropSql: [dropSql] }
  }

  if (kind === 'views') {
    const dropSql = fixture.dbType === 'Oracle'
      ? oracleDrop(`DROP VIEW ${fq(name)}`, -942)
      : fixture.dbType === 'SQLServer'
        ? `IF OBJECT_ID(N'${fq(name)}', N'V') IS NOT NULL DROP VIEW ${fq(name)}`
        : `DROP VIEW IF EXISTS ${fq(name)}${fixture.dbType === 'PostgreSQL' ? ' CASCADE' : ''}`
    return {
      name,
      createSql: [`CREATE VIEW ${fq(name)} AS SELECT ${q('id')} FROM ${sentinel}`],
      dropSql: [dropSql],
    }
  }

  if (kind === 'functions') {
    const createSql = fixture.dbType === 'MySQL'
      ? `CREATE FUNCTION ${fq(name)}() RETURNS INT DETERMINISTIC RETURN 1`
      : fixture.dbType === 'PostgreSQL'
        ? `CREATE FUNCTION ${fq(name)}() RETURNS INTEGER LANGUAGE SQL IMMUTABLE AS 'SELECT 1'`
        : fixture.dbType === 'Oracle'
          ? `CREATE OR REPLACE FUNCTION ${fq(name)} RETURN NUMBER IS BEGIN RETURN 1; END;`
          : `CREATE FUNCTION ${fq(name)}() RETURNS INT AS BEGIN RETURN 1 END`
    const dropSql = fixture.dbType === 'Oracle'
      ? oracleDrop(`DROP FUNCTION ${fq(name)}`, -4043)
      : fixture.dbType === 'SQLServer'
        ? `IF OBJECT_ID(N'${fq(name)}', N'FN') IS NOT NULL DROP FUNCTION ${fq(name)}`
        : fixture.dbType === 'PostgreSQL'
          ? `DROP FUNCTION IF EXISTS ${fq(name)}() CASCADE`
          : `DROP FUNCTION IF EXISTS ${fq(name)}`
    return { name, createSql: [createSql], dropSql: [dropSql] }
  }

  if (kind === 'procedures') {
    const createSql = fixture.dbType === 'MySQL'
      ? `CREATE PROCEDURE ${fq(name)}() SELECT 1 AS result_value`
      : fixture.dbType === 'PostgreSQL'
        ? `CREATE PROCEDURE ${fq(name)}() LANGUAGE plpgsql AS 'BEGIN NULL; END'`
        : fixture.dbType === 'Oracle'
          ? `CREATE OR REPLACE PROCEDURE ${fq(name)} IS BEGIN NULL; END;`
          : `CREATE PROCEDURE ${fq(name)} AS BEGIN SET NOCOUNT ON; SELECT 1 AS result_value; END`
    const dropSql = fixture.dbType === 'Oracle'
      ? oracleDrop(`DROP PROCEDURE ${fq(name)}`, -4043)
      : fixture.dbType === 'SQLServer'
        ? `IF OBJECT_ID(N'${fq(name)}', N'P') IS NOT NULL DROP PROCEDURE ${fq(name)}`
        : fixture.dbType === 'PostgreSQL'
          ? `DROP PROCEDURE IF EXISTS ${fq(name)}() CASCADE`
          : `DROP PROCEDURE IF EXISTS ${fq(name)}`
    return { name, createSql: [createSql], dropSql: [dropSql] }
  }

  if (kind === 'triggers') {
    if (fixture.dbType === 'PostgreSQL') {
      const helper = `${name}_fn`
      return {
        name,
        createSql: [
          `CREATE FUNCTION ${fq(helper)}() RETURNS TRIGGER LANGUAGE plpgsql AS 'BEGIN RETURN NEW; END'`,
          `CREATE TRIGGER ${q(name)} BEFORE INSERT ON ${sentinel} FOR EACH ROW EXECUTE FUNCTION ${fq(helper)}()`,
        ],
        dropSql: [
          `DROP TRIGGER IF EXISTS ${q(name)} ON ${sentinel}`,
          `DROP FUNCTION IF EXISTS ${fq(helper)}() CASCADE`,
        ],
      }
    }
    const createSql = fixture.dbType === 'MySQL'
      ? `CREATE TRIGGER ${fq(name)} BEFORE INSERT ON ${sentinel} FOR EACH ROW SET NEW.${q('id')} = NEW.${q('id')}`
      : fixture.dbType === 'Oracle'
        ? `CREATE OR REPLACE TRIGGER ${fq(name)} BEFORE INSERT ON ${sentinel} FOR EACH ROW BEGIN NULL; END;`
        : `CREATE TRIGGER ${fq(name)} ON ${sentinel} AFTER INSERT AS BEGIN SET NOCOUNT ON; END`
    const dropSql = fixture.dbType === 'Oracle'
      ? oracleDrop(`DROP TRIGGER ${fq(name)}`, -4080)
      : fixture.dbType === 'SQLServer'
        ? `IF OBJECT_ID(N'${fq(name)}', N'TR') IS NOT NULL DROP TRIGGER ${fq(name)}`
        : `DROP TRIGGER IF EXISTS ${fq(name)}`
    return { name, createSql: [createSql], dropSql: [dropSql] }
  }

  if (fixture.dbType !== 'Oracle') throw new Error(`${fixture.dbType} 不应生成 Package 刷新计划`)
  return {
    name,
    createSql: [
      `CREATE OR REPLACE PACKAGE ${fq(name)} AS FUNCTION PING RETURN NUMBER; END ${q(name)};`,
      `CREATE OR REPLACE PACKAGE BODY ${fq(name)} AS FUNCTION PING RETURN NUMBER IS BEGIN RETURN 1; END PING; END ${q(name)};`,
    ],
    dropSql: [oracleDrop(`DROP PACKAGE ${fq(name)}`, -4043)],
  }
}

async function createSavedQueryFixture(request: APIRequestContext, fixture: DbFixture, name: string): Promise<number> {
  const response = await request.post(`${API_BASE_URL}/api/saved-queries`, {
    data: {
      name,
      sqlContent: `SELECT 27 AS folder_refresh_marker`,
      dataSourceId: fixture.dataSourceId,
      databaseName: fixture.databaseName,
      schemaName: fixture.schemaName,
    },
    headers: { 'Content-Type': 'application/json' },
  })
  const body = await response.json()
  if (!response.ok() || body.code !== 200 || !body.data?.id) {
    throw new Error(`创建保存查询失败：HTTP ${response.status()} ${JSON.stringify(body).slice(0, 800)}`)
  }
  return Number(body.data.id)
}

async function deleteSavedQueryFixture(request: APIRequestContext, id: number): Promise<void> {
  const response = await request.delete(`${API_BASE_URL}/api/saved-queries/${id}`)
  const body = await response.json()
  if (!response.ok() || body.code !== 200) {
    throw new Error(`删除保存查询 ${id} 失败：HTTP ${response.status()} ${JSON.stringify(body).slice(0, 800)}`)
  }
}

async function refreshFolderAndAssert(
  page: Page,
  fixture: DbFixture,
  folder: FolderContract,
  objectName: string,
  present: boolean,
): Promise<void> {
  const target = folderTarget(fixture, folder)
  await collapseTreeNode(page, target)

  // 两个监听都在右键刷新及后续显式 expand 前安装，覆盖冷缓存和空目录的快速响应。
  const eviction = waitForCacheEviction(page, fixture)
  const rootReload = waitForFolderMetadata(page, fixture, 'tables')
  const folderReload = folder.kind === 'tables'
    ? rootReload
    : waitForFolderMetadata(page, fixture, folder.kind)

  await openTreeContextMenu(page, target, 30_000)
  await clickContextMenuPath(page, ['刷新'], 20_000)
  await assertCacheEvictionResponse(await eviction, `${fixture.dbType}/${folder.label} 缓存驱逐`)

  const rootResponses = await rootReload
  if (folder.kind === 'tables') {
    await assertMetadataResponses(
      rootResponses,
      `${fixture.dbType}/${folder.label} 刷新元数据`,
      { name: objectName, present, fixture },
    )
  } else {
    await assertMetadataResponses(rootResponses, `${fixture.dbType}/${folder.label} 刷新后的树根加载`)
  }

  await expect(treeNode(page, target)).toBeVisible({ timeout: 120_000 })
  await expandTreeNode(page, target, 120_000)
  if (folder.kind !== 'tables') {
    await assertMetadataResponses(
      await folderReload,
      `${fixture.dbType}/${folder.label} 刷新元数据`,
      { name: objectName, present, fixture },
    )
  }

  const objectNode = treeNode(page, folderObjectTarget(fixture, folder, objectName))
  if (present) await expect(objectNode, `刷新后应出现 ${folder.label} ${objectName}`).toBeVisible({ timeout: 60_000 })
  else await expect(objectNode, `刷新后不应残留 ${folder.label} ${objectName}`).toHaveCount(0, { timeout: 60_000 })
  await expect(page.locator('.el-message--success').filter({ hasText: '对象树已刷新' }).last())
    .toBeVisible({ timeout: 30_000 })
}

function canonicalSql(sql: string): string {
  return sql.replace(/[   -   　]/g, ' ').replace(/\s+/g, ' ').trim()
}

async function editorSql(page: Page): Promise<string> {
  const editor = page.locator('.sql-monaco-host .view-lines, .monaco-editor .view-lines').first()
  await expect(editor).toBeVisible({ timeout: 30_000 })
  return canonicalSql((await editor.innerText()) || '')
}

function templateSql(dbType: SupportedDbType, kind: Exclude<FolderKind, 'tables' | 'packages' | 'queries'>): string {
  const q = (name: string) => quoteId(dbType, name)
  if (kind === 'views') return `CREATE VIEW ${q('new_view')} AS\nSELECT * FROM ${q('table_name')};\n`
  if (kind === 'functions') {
    if (dbType === 'MySQL') {
      return `DELIMITER $$\nCREATE FUNCTION ${q('new_function')}() RETURNS INT\nBEGIN\n  RETURN 1;\nEND$$\nDELIMITER ;\n`
    }
    if (dbType === 'Oracle') {
      return `CREATE OR REPLACE FUNCTION ${q('new_function')} RETURN NUMBER IS\nBEGIN\n  RETURN 1;\nEND;\n/\n`
    }
    if (dbType === 'SQLServer') {
      return `CREATE FUNCTION dbo.${q('new_function')}()\nRETURNS INT\nAS\nBEGIN\n  RETURN 1;\nEND;\nGO\n`
    }
    return `CREATE FUNCTION ${q('new_function')}() RETURNS INT AS $$\nBEGIN\n  RETURN 1;\nEND;\n$$ LANGUAGE plpgsql;\n`
  }
  if (kind === 'procedures') {
    if (dbType === 'MySQL') {
      return `DELIMITER $$\nCREATE PROCEDURE ${q('new_procedure')}()\nBEGIN\n  -- 在此处添加逻辑\nEND$$\nDELIMITER ;\n`
    }
    if (dbType === 'Oracle') {
      return `CREATE OR REPLACE PROCEDURE ${q('new_procedure')} IS\nBEGIN\n  -- 在此处添加逻辑\n  NULL;\nEND;\n/\n`
    }
    if (dbType === 'SQLServer') {
      return `CREATE PROCEDURE dbo.${q('new_procedure')}\nAS\nBEGIN\n  -- 在此处添加逻辑\n  SELECT 1;\nEND;\nGO\n`
    }
    return `CREATE PROCEDURE ${q('new_procedure')}()\nLANGUAGE plpgsql AS $$\nBEGIN\n  -- 在此处添加逻辑\nEND;\n$$;\n`
  }
  if (dbType === 'MySQL') {
    return `DELIMITER $$\nCREATE TRIGGER ${q('new_trigger')}\n  BEFORE INSERT ON ${q('table_name')}\n  FOR EACH ROW\nBEGIN\n  -- 在此处添加逻辑\nEND$$\nDELIMITER ;\n`
  }
  if (dbType === 'Oracle') {
    return `CREATE OR REPLACE TRIGGER ${q('new_trigger')}\n  BEFORE INSERT ON ${q('table_name')}\n  FOR EACH ROW\nBEGIN\n  -- 在此处添加逻辑\n  NULL;\nEND;\n/\n`
  }
  if (dbType === 'SQLServer') {
    return `CREATE TRIGGER ${q('new_trigger')}\n  ON dbo.${q('table_name')}\n  AFTER INSERT\nAS\nBEGIN\n  -- 在此处添加逻辑\nEND;\nGO\n`
  }
  return `CREATE TRIGGER ${q('new_trigger')}\n  BEFORE INSERT ON ${q('table_name')}\n  FOR EACH ROW\n  EXECUTE FUNCTION trigger_function();\n`
}

async function downloadText(download: Download): Promise<string> {
  const stream = await download.createReadStream()
  if (!stream) throw new Error(`无法读取下载文件：${download.suggestedFilename()}`)
  const chunks: Buffer[] = []
  for await (const chunk of stream) chunks.push(Buffer.from(chunk))
  return Buffer.concat(chunks).toString('utf8')
}

for (const dbType of DB_TYPES) {
  test.describe(`Schema / 对象目录右键真实回归 - ${dbType}`, () => {
    // 全局 workers=1 已避免四库互相干扰；不使用 serial，单条失败不能把同组后续用例标成 skip。
    test.describe.configure({ retries: 0 })

    const config = databaseConfig(dbType)
    const pendingRefreshSqlCleanup = new Set<string>()
    const pendingSavedQueryCleanup = new Set<number>()
    let apiContext: APIRequestContext | undefined
    let fixture: DbFixture | undefined
    let dataSourceId: number | undefined
    let originalSqlSafety: { guardEnabled: boolean; readOnlyDefault: boolean } | undefined

    test.beforeAll(async ({ playwright }) => {
      test.skip(!config, `未提供完整的真实 ${dbType} 数据库配置`)
      if (!config) return

      apiContext = await playwright.request.newContext()
      originalSqlSafety = await apiGetSqlSafety(apiContext)
      if (originalSqlSafety.guardEnabled || originalSqlSafety.readOnlyDefault) {
        await apiUpdateSqlSafety(apiContext, { guardEnabled: false, readOnlyDefault: false })
      }

      fixture = await createFixture(
        apiContext,
        dbType,
        config,
        id => { dataSourceId = id },
        prepared => { fixture = prepared },
      )
    })

    test.afterAll(async () => {
      const actions: CleanupAction[] = []
      if (apiContext) {
        for (const id of pendingSavedQueryCleanup) {
          actions.push({
            label: `delete ${dbType} refresh saved query ${id}`,
            run: () => deleteSavedQueryFixture(apiContext!, id),
          })
        }
        for (const sql of pendingRefreshSqlCleanup) {
          actions.push({
            label: `drop ${dbType} refresh object: ${sql.slice(0, 80)}`,
            run: () => executeFixtureSql(apiContext!, fixture!, sql),
          })
        }
      }
      if (fixture?.tableCreated && apiContext) {
        actions.push({
          label: `drop ${dbType} sentinel table`,
          run: () => executeFixtureSql(apiContext!, fixture!, dropTableSql(fixture!)),
        })
      }
      if (fixture?.schemaCreated && apiContext) {
        actions.push({
          label: `drop ${dbType} fixture schema`,
          run: () => executeFixtureSql(apiContext!, fixture!, dropSchemaSql(fixture!), false),
        })
      }
      if ((fixture?.dataSourceId || dataSourceId) && apiContext) {
        const id = fixture?.dataSourceId || dataSourceId!
        actions.push({
          label: `evict ${dbType} fixture metadata`,
          run: () => apiEvictMetadataCache(apiContext!, id),
        })
        actions.push({
          label: `delete ${dbType} fixture data source`,
          run: () => apiDeleteDataSource(apiContext!, id),
        })
      }
      if (originalSqlSafety && apiContext) {
        actions.push({
          label: 'restore SQL safety settings',
          run: () => apiUpdateSqlSafety(apiContext!, originalSqlSafety!),
        })
      }

      let failures: Awaited<ReturnType<typeof collectCleanupFailures>> = []
      try {
        failures = await collectCleanupFailures(actions)
      } finally {
        await apiContext?.dispose()
      }
      expect(failures, `${dbType} afterAll cleanup failed: ${JSON.stringify(failures)}`).toEqual([])
    })

    test.beforeEach(() => {
      test.setTimeout(600_000)
    })

    test('树层级与实际方言策略一致，不制造伪 schema / 伪目录', async ({ page }) => {
      const current = fixture!
      const targets = await openWorkspace(page, current)
      const scopeTarget = targets.schema || targets.database
      const labels = (await directChildLabels(page, scopeTarget)).map(normalizeFolderLabel)
      expect(labels, `${dbType} 作用域下对象目录应按能力矩阵精确呈现`).toEqual(expectedScopeFolderLabels(dbType))

      if (dbType === 'PostgreSQL' || dbType === 'SQLServer') {
        expect(targets.schema, `${dbType} 必须使用真实独立 schema 节点`).toBeTruthy()
        const databaseChildren = await directChildLabels(page, targets.database)
        expect(databaseChildren, `${dbType} database 节点下应包含隔离 schema`).toContain(current.schemaName)
      } else {
        expect(targets.schema, `${dbType} 不应伪造独立 schema 层`).toBeUndefined()
        // CATALOG_ONLY / SCHEMA_ONLY 的 database 节点必须直接挂目录；若中间多造一层
        // schema，这里的完整直属子节点契约会立刻失败。
        expect(labels[0]).toBe('表')
      }
    })

    if (dbType === 'PostgreSQL' || dbType === 'SQLServer') {
      test('真实 schema 节点：完整菜单契约与关键 database/schema 上下文', async ({ page, context }) => {
        const current = fixture!
        const targets = await openWorkspace(page, current)
        const schemaTarget = targets.schema!
        await context.grantPermissions(['clipboard-read', 'clipboard-write'], {
          origin: new URL(page.url()).origin,
        })

        let menu = await openTreeContextMenu(page, schemaTarget, 30_000)
        await expect.poll(
          () => topLevelLabels(menu),
          { timeout: 30_000, message: `${dbType} schema 顶层菜单应完整且顺序固定` },
        ).toEqual(SCHEMA_MENU_LABELS)
        await expectSubmenuLabels(menu, 'Schema / DDL', SCHEMA_DDL_LABELS)
        await page.keyboard.press('Escape')

        menu = await openTreeContextMenu(page, schemaTarget, 30_000)
        await expectSubmenuLabels(menu, '数据字典', DATA_DICTIONARY_LABELS)
        await page.keyboard.press('Escape')

        await openTreeContextMenu(page, schemaTarget, 30_000)
        await clickContextMenuPath(page, ['切换为当前 Schema'])
        await expect(page.locator('.sql-db-select').first()).toContainText(current.databaseName, { timeout: 30_000 })
        await expect(page.locator('.sql-schema-select').first()).toContainText(current.schemaName!, { timeout: 30_000 })

        const tabsBefore = await page.locator('.wb-tab-bar .el-tabs__item').count()
        await openTreeContextMenu(page, schemaTarget, 30_000)
        await clickContextMenuPath(page, ['打开 SQL 窗口'])
        await expect.poll(
          () => page.locator('.wb-tab-bar .el-tabs__item').count(),
          { timeout: 30_000, message: 'schema 的「打开 SQL 窗口」应新建 Tab' },
        ).toBeGreaterThan(tabsBefore)
        await expect(page.locator('.wb-tab-bar .el-tabs__item.is-active')).toContainText(current.schemaName!)
        await expect(page.locator('.sql-db-select').first()).toContainText(current.databaseName)
        await expect(page.locator('.sql-schema-select').first()).toContainText(current.schemaName!)

        await openTreeContextMenu(page, schemaTarget, 30_000)
        await clickContextMenuPath(page, ['复制 Schema 名'])
        await expect.poll(
          () => page.evaluate(() => navigator.clipboard.readText()).catch(() => ''),
          { timeout: 20_000, message: '复制 Schema 名应写入真实 schema 节点名' },
        ).toBe(current.schemaName)

        const ddlResponsePromise = page.waitForResponse(response => {
          if (response.request().method() !== 'GET') return false
          const url = new URL(response.url())
          return url.pathname.endsWith('/metadata/ddl/database')
            && url.searchParams.get('dataSourceId') === String(current.dataSourceId)
            && url.searchParams.get('databaseName') === current.databaseName
            && url.searchParams.get('schemaName') === current.schemaName
            && url.searchParams.get('includeIndexes') === 'true'
            && url.searchParams.get('includeForeignKeys') === 'true'
        }, { timeout: 180_000 })
        const downloadPromise = page.waitForEvent('download', { timeout: 180_000 })
        await openTreeContextMenu(page, schemaTarget, 30_000)
        await clickContextMenuPath(page, ['快速导出 Schema'])
        const [ddlResponse, download] = await Promise.all([ddlResponsePromise, downloadPromise])
        expect(ddlResponse.ok(), `schema DDL 导出 HTTP ${ddlResponse.status()}`).toBeTruthy()
        const ddlJson = await ddlResponse.json()
        expect(ddlJson.code, JSON.stringify(ddlJson).slice(0, 600)).toBe(200)
        expect(download.suggestedFilename()).toBe(`${current.schemaName}_schema.sql`)
        expect(await downloadText(download), 'schema 导出应包含隔离作用域中的哨兵表').toContain(current.sentinelTable)
      })
    }

    test('每个实际对象目录只显示精确“新建 + 刷新”契约，Package 创建置灰', async ({ page }) => {
      const current = fixture!
      await openWorkspace(page, current)

      for (const folder of folderContracts(dbType)) {
        const menu = await openTreeContextMenu(page, folderTarget(current, folder), 30_000)
        await expect.poll(
          () => topLevelLabels(menu),
          { timeout: 20_000, message: `${dbType}/${folder.label} 目录菜单必须精确` },
        ).toEqual([`新建 ${folder.label}…`, '刷新'])
        const createItem = topLevelItem(menu, `新建 ${folder.label}…`)
        if (folder.createEnabled) await expect(createItem).not.toHaveClass(/is-disabled/)
        else await expect(createItem).toHaveClass(/is-disabled/)
        await page.keyboard.press('Escape')
        await expect(page.locator('.wb-context-menu:visible')).toHaveCount(0)
      }
    })

    test('目录“新建”：表进入设计器，其余进入绑定方言和作用域的模板 Tab', async ({ page }) => {
      const current = fixture!
      await openWorkspace(page, current)

      for (const folder of folderContracts(dbType)) {
        const target = folderTarget(current, folder)
        const tabsBefore = await page.locator('.wb-tab-bar .el-tabs__item').count()
        const menu = await openTreeContextMenu(page, target, 30_000)
        const createLabel = `新建 ${folder.label}…`
        const createItem = topLevelItem(menu, createLabel)

        if (!folder.createEnabled) {
          await expect(createItem).toHaveClass(/is-disabled/)
          await createItem.click()
          await expect(page.locator('.wb-context-menu:visible')).toBeVisible()
          expect(await page.locator('.wb-tab-bar .el-tabs__item').count()).toBe(tabsBefore)
          await page.keyboard.press('Escape')
          continue
        }

        await clickContextMenuPath(page, [createLabel], 20_000)
        await expect.poll(
          () => page.locator('.wb-tab-bar .el-tabs__item').count(),
          { timeout: 30_000, message: `${dbType}/${folder.label} 新建动作应新增 Tab` },
        ).toBeGreaterThan(tabsBefore)
        await expect(page.locator('.wb-tab-bar .el-tabs__item.is-active')).toContainText(folder.tabTitle!)

        if (folder.kind === 'tables') {
          await expect(page.locator('.td-shell')).toBeVisible({ timeout: 30_000 })
          await expect(page.locator('.td-title')).toHaveText('新建表')
          continue
        }

        if (folder.kind === 'queries') {
          await expect.poll(
            () => editorSql(page),
            { timeout: 30_000, message: `${dbType}/查询 应创建空白 SQL Tab` },
          ).toBe('')
        } else {
          const expected = canonicalSql(templateSql(
            dbType,
            folder.kind as Exclude<FolderKind, 'tables' | 'packages' | 'queries'>,
          ))
          await expect.poll(
            () => editorSql(page),
            { timeout: 30_000, message: `${dbType}/${folder.label} 应载入完整方言模板` },
          ).toBe(expected)
        }
        await expect(page.locator('.sql-db-select').first()).toContainText(current.databaseName)
        if (current.schemaName) {
          await expect(page.locator('.sql-schema-select').first()).toContainText(current.schemaName)
        }
      }
    })

    test('目录“刷新”：预热后真实增删对象，驱逐缓存并验证新元数据出现和消失', async ({ page }) => {
      const current = fixture!
      await openWorkspace(page, current)

      for (const folder of folderContracts(dbType)) {
        const target = folderTarget(current, folder)
        const plan = refreshObjectPlan(current, folder.kind)
        let savedQueryId: number | undefined

        if (folder.kind === 'tables') {
          await expandTreeNode(page, target, 120_000)
          await expect(treeNode(page, folderObjectTarget(current, folder, current.sentinelTable)))
            .toBeVisible({ timeout: 60_000 })
        } else if (folder.kind === 'queries') {
          // 保存查询在页面进入时已从应用 CRUD 预热；展开只消费按 database/schema 过滤后的本地快照。
          await expandTreeNode(page, target, 120_000)
        } else {
          // 监听先于显式展开安装，确保冷缓存请求再快也不会丢失。
          const initialMetadata = waitForFolderMetadata(page, current, folder.kind)
          await expandTreeNode(page, target, 120_000)
          await assertMetadataResponses(await initialMetadata, `${dbType}/${folder.label} 初次元数据加载`)
        }
        await expect(treeNode(page, folderObjectTarget(current, folder, plan.name))).toHaveCount(0)

        if (folder.kind === 'queries') {
          savedQueryId = await createSavedQueryFixture(apiContext!, current, plan.name)
          pendingSavedQueryCleanup.add(savedQueryId)
        } else {
          plan.dropSql.forEach(sql => pendingRefreshSqlCleanup.add(sql))
          for (const sql of plan.createSql) await executeFixtureSql(apiContext!, current, sql)
        }

        await refreshFolderAndAssert(page, current, folder, plan.name, true)

        if (folder.kind === 'queries') {
          await deleteSavedQueryFixture(apiContext!, savedQueryId!)
          pendingSavedQueryCleanup.delete(savedQueryId!)
        } else {
          for (const sql of plan.dropSql) await executeFixtureSql(apiContext!, current, sql)
          plan.dropSql.forEach(sql => pendingRefreshSqlCleanup.delete(sql))
        }

        await refreshFolderAndAssert(page, current, folder, plan.name, false)
      }
    })
  })
}
