import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import {
  expect,
  test,
  type APIRequestContext,
  type APIResponse,
  type Locator,
  type Page,
} from '../fixtures/authenticated.fixture'
import {
  apiCreateDataSource,
  apiDeleteDataSource,
  apiEvictMetadataCache,
  apiExecuteSql,
  apiGetDatabases,
  apiGetFunctions,
  apiGetProcedures,
  apiGetSqlSafety,
  apiGetTables,
  apiGetTriggers,
  apiGetViews,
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
 * “我的连接”对象树叶子与特殊节点 —— MySQL / PostgreSQL / Oracle / SQLServer 真库 E2E。
 *
 * 这里不把“菜单出现”当成成功：可执行入口必须命中真实后端、下载/剪贴板必须包含
 * 夹具数据、写操作必须用元数据或系统表回查。菜单集合严格按客户端 capability
 * matrix 裁剪；动态追加的“更多工具与插件”另行验证非空、启用状态、真实启动及对象上下文。
 */

type SupportedDbType = 'MySQL' | 'PostgreSQL' | 'Oracle' | 'SQLServer'
type RoutineKind = 'function' | 'procedure'
type OptionalObjectKind = RoutineKind | 'trigger'
type ObjectListLoader = (
  request: APIRequestContext,
  dataSourceId: number,
  databaseName?: string,
  schemaName?: string,
) => Promise<string[]>

interface FixtureNames {
  parentTable: string
  table: string
  partitionTable: string
  view: string
  renamedView: string
  func: string
  procedure: string
  trigger: string
  triggerHelper: string
  package: string
  savedQuery: string
  renamedQuery: string
}

interface DialectPlan {
  requiredCreateStatements: string[]
  functionCreateStatements: string[]
  procedureCreateStatements: string[]
  triggerCreateStatements: string[]
  cleanupStatements: string[]
  functionCall: string
  procedureCall: string
  packageFunctionCall?: string
  packageProcedureCall?: string
}

interface OptionalFixtureStatus {
  available: boolean
  reason?: string
}

interface BrowserContextSnapshot {
  connectionId: number
  connectionName: string
  database: string
  schemaName?: string
  objectName?: string
  objectKind?: string
  source?: string
}

const API_BASE_URL = process.env.TEST_BASE_URL || 'http://localhost:18080'
const TARGET_DB_TYPES: readonly SupportedDbType[] = ['MySQL', 'PostgreSQL', 'Oracle', 'SQLServer']
const DYNAMIC_CONTEXT_MENU_LABEL = '更多工具与插件'
const DYNAMIC_CONTEXT_TOOL_LABEL = 'SQL 代码片段'
const TABLE_FOLDER = /^表(?:\s*\(\d[\d,]*\))?$/
const LOAD_MORE_LABEL = /^加载更多…（已显示 200 \/ \d[\d,]*）$/
const DOWNLOAD_ROOT = path.resolve(process.cwd(), 'e2e', '.tmp', 'tree-object-actions-29')

function exactText(text: string): RegExp {
  return new RegExp(`^${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`)
}

function normalizeNames(names: string[]): string[] {
  return names.map(name => name.trim()).filter(Boolean)
}

function containsName(names: string[], expected: string): boolean {
  return names.some(name => name.toLocaleUpperCase() === expected.toLocaleUpperCase())
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function quoteFor(dbType: SupportedDbType, identifier: string): string {
  if (dbType === 'MySQL') return `\`${identifier.replace(/`/g, '``')}\``
  if (dbType === 'SQLServer') return `[${identifier.replace(/]/g, ']]')}]`
  return `"${identifier.replace(/"/g, '""')}"`
}

function qualifiedName(
  dbType: SupportedDbType,
  databaseName: string,
  schemaName: string | undefined,
  objectName: string,
): string {
  const q = (value: string) => quoteFor(dbType, value)
  if (dbType === 'MySQL') return `${q(databaseName)}.${q(objectName)}`
  if (dbType === 'PostgreSQL' || dbType === 'SQLServer') return `${q(schemaName!)}.${q(objectName)}`
  return q(objectName)
}

function oracleDrop(dropSql: string, missingCode: number): string {
  return `BEGIN
  EXECUTE IMMEDIATE '${dropSql.replace(/'/g, "''")}';
EXCEPTION
  WHEN OTHERS THEN
    IF SQLCODE != ${missingCode} THEN RAISE; END IF;
END;`
}

function postgresDropTrigger(schemaName: string, triggerName: string, tableName: string): string {
  return `DO $$
BEGIN
  IF to_regclass('"${schemaName}"."${tableName}"') IS NOT NULL THEN
    EXECUTE 'DROP TRIGGER IF EXISTS "${triggerName}" ON "${schemaName}"."${tableName}"';
  END IF;
END $$;`
}

function buildDialectPlan(
  dbType: SupportedDbType,
  databaseName: string,
  schemaName: string | undefined,
  names: FixtureNames,
  marker: string,
): DialectPlan {
  const q = (value: string) => quoteFor(dbType, value)
  const fq = (value: string) => qualifiedName(dbType, databaseName, schemaName, value)

  if (dbType === 'MySQL') {
    return {
      requiredCreateStatements: [
        `CREATE TABLE ${fq(names.parentTable)} (id INT NOT NULL PRIMARY KEY)`,
        `CREATE TABLE ${fq(names.table)} (
          id INT NOT NULL PRIMARY KEY,
          parent_id INT NULL,
          marker VARCHAR(100) NOT NULL,
          CONSTRAINT ${q(`FK_${names.table}`)} FOREIGN KEY (parent_id) REFERENCES ${fq(names.parentTable)} (id)
        )`,
        `CREATE INDEX ${q(`IX_${names.table}`)} ON ${fq(names.table)} (marker)`,
        `INSERT INTO ${fq(names.parentTable)} (id) VALUES (1)`,
        `INSERT INTO ${fq(names.table)} (id, parent_id, marker) VALUES (1, 1, '${marker}')`,
        `CREATE VIEW ${fq(names.view)} AS SELECT id, marker FROM ${fq(names.table)}`,
        `CREATE TABLE ${fq(names.partitionTable)} (
          id INT NOT NULL,
          marker VARCHAR(40),
          PRIMARY KEY (id)
        )
        PARTITION BY RANGE (id)
        SUBPARTITION BY HASH (id)
        (
          PARTITION p0 VALUES LESS THAN (100)
            (SUBPARTITION p0s0, SUBPARTITION p0s1),
          PARTITION pmax VALUES LESS THAN MAXVALUE
            (SUBPARTITION pms0, SUBPARTITION pms1)
        )`,
      ],
      functionCreateStatements: [
        `CREATE FUNCTION ${fq(names.func)}(p_value INT) RETURNS INT DETERMINISTIC RETURN p_value + 1`,
      ],
      procedureCreateStatements: [
        `CREATE PROCEDURE ${fq(names.procedure)}(IN p_value INT) SELECT p_value AS result_value`,
      ],
      triggerCreateStatements: [
        `CREATE TRIGGER ${fq(names.trigger)} BEFORE INSERT ON ${fq(names.table)}
          FOR EACH ROW SET NEW.marker = COALESCE(NEW.marker, 'triggered')`,
      ],
      cleanupStatements: [
        `DROP VIEW IF EXISTS ${fq(names.renamedView)}`,
        `DROP VIEW IF EXISTS ${fq(names.view)}`,
        `DROP TRIGGER IF EXISTS ${fq(names.trigger)}`,
        `DROP PROCEDURE IF EXISTS ${fq(names.procedure)}`,
        `DROP FUNCTION IF EXISTS ${fq(names.func)}`,
        `DROP TABLE IF EXISTS ${fq(names.partitionTable)}`,
        `DROP TABLE IF EXISTS ${fq(names.table)}`,
        `DROP TABLE IF EXISTS ${fq(names.parentTable)}`,
      ],
      functionCall: `SELECT ${fq(names.func)}(29) AS result_value`,
      procedureCall: `CALL ${fq(names.procedure)}(29)`,
    }
  }

  if (dbType === 'PostgreSQL') {
    return {
      requiredCreateStatements: [
        `CREATE SCHEMA ${q(schemaName!)}`,
        `CREATE TABLE ${fq(names.parentTable)} (id INTEGER PRIMARY KEY)`,
        `CREATE TABLE ${fq(names.table)} (
          id INTEGER PRIMARY KEY,
          parent_id INTEGER REFERENCES ${fq(names.parentTable)} (id),
          marker VARCHAR(100) NOT NULL
        )`,
        `CREATE INDEX ${q(`IX_${names.table}`)} ON ${fq(names.table)} (marker)`,
        `INSERT INTO ${fq(names.parentTable)} (id) VALUES (1)`,
        `INSERT INTO ${fq(names.table)} (id, parent_id, marker) VALUES (1, 1, '${marker}')`,
        `CREATE VIEW ${fq(names.view)} AS SELECT id, marker FROM ${fq(names.table)}`,
      ],
      functionCreateStatements: [
        `CREATE FUNCTION ${fq(names.func)}(p_value INTEGER) RETURNS INTEGER
          LANGUAGE SQL IMMUTABLE AS 'SELECT p_value + 1'`,
      ],
      procedureCreateStatements: [
        `CREATE PROCEDURE ${fq(names.procedure)}(p_value INTEGER)
          LANGUAGE plpgsql AS $$ BEGIN PERFORM p_value; END $$`,
      ],
      triggerCreateStatements: [
        `CREATE FUNCTION ${fq(names.triggerHelper)}() RETURNS TRIGGER
          LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END $$`,
        `CREATE TRIGGER ${q(names.trigger)} BEFORE INSERT ON ${fq(names.table)}
          FOR EACH ROW EXECUTE FUNCTION ${fq(names.triggerHelper)}()`,
      ],
      cleanupStatements: [
        `DROP VIEW IF EXISTS ${fq(names.renamedView)}`,
        `DROP VIEW IF EXISTS ${fq(names.view)}`,
        postgresDropTrigger(schemaName!, names.trigger, names.table),
        `DROP FUNCTION IF EXISTS ${fq(names.triggerHelper)}()`,
        `DROP PROCEDURE IF EXISTS ${fq(names.procedure)}(INTEGER)`,
        `DROP FUNCTION IF EXISTS ${fq(names.func)}(INTEGER)`,
        `DROP TABLE IF EXISTS ${fq(names.table)} CASCADE`,
        `DROP TABLE IF EXISTS ${fq(names.parentTable)} CASCADE`,
        `DROP SCHEMA IF EXISTS ${q(schemaName!)} CASCADE`,
      ],
      functionCall: `SELECT ${fq(names.func)}(29) AS result_value`,
      procedureCall: `CALL ${fq(names.procedure)}(29)`,
    }
  }

  if (dbType === 'Oracle') {
    return {
      requiredCreateStatements: [
        `CREATE TABLE ${fq(names.parentTable)} (id NUMBER PRIMARY KEY)`,
        `CREATE TABLE ${fq(names.table)} (
          id NUMBER PRIMARY KEY,
          parent_id NUMBER,
          marker VARCHAR2(100) NOT NULL,
          CONSTRAINT ${q(`FK_${names.table}`)} FOREIGN KEY (parent_id) REFERENCES ${fq(names.parentTable)} (id)
        )`,
        `CREATE INDEX ${q(`IX_${names.table}`)} ON ${fq(names.table)} (marker)`,
        `INSERT INTO ${fq(names.parentTable)} (id) VALUES (1)`,
        `INSERT INTO ${fq(names.table)} (id, parent_id, marker) VALUES (1, 1, '${marker}')`,
        'COMMIT',
        `CREATE VIEW ${fq(names.view)} AS SELECT id, marker FROM ${fq(names.table)}`,
        `CREATE OR REPLACE PACKAGE ${fq(names.package)} AS
          PROCEDURE TOUCH(p_value IN NUMBER);
          FUNCTION VALUE(p_value IN NUMBER) RETURN NUMBER;
        END ${q(names.package)};`,
        `CREATE OR REPLACE PACKAGE BODY ${fq(names.package)} AS
          PROCEDURE TOUCH(p_value IN NUMBER) IS
          BEGIN
            NULL;
          END TOUCH;
          FUNCTION VALUE(p_value IN NUMBER) RETURN NUMBER IS
          BEGIN
            RETURN p_value + 1;
          END VALUE;
        END ${q(names.package)};`,
      ],
      functionCreateStatements: [
        `CREATE OR REPLACE FUNCTION ${fq(names.func)}(p_value IN NUMBER) RETURN NUMBER IS
        BEGIN
          RETURN p_value + 1;
        END;`,
      ],
      procedureCreateStatements: [
        `CREATE OR REPLACE PROCEDURE ${fq(names.procedure)}(p_value IN NUMBER) IS
        BEGIN
          NULL;
        END;`,
      ],
      triggerCreateStatements: [
        `CREATE OR REPLACE TRIGGER ${fq(names.trigger)} BEFORE INSERT ON ${fq(names.table)}
          FOR EACH ROW
        BEGIN
          NULL;
        END;`,
      ],
      cleanupStatements: [
        oracleDrop(`DROP VIEW ${q(names.renamedView)}`, -942),
        oracleDrop(`DROP VIEW ${q(names.view)}`, -942),
        oracleDrop(`DROP PACKAGE ${q(names.package)}`, -4043),
        oracleDrop(`DROP TRIGGER ${q(names.trigger)}`, -4080),
        oracleDrop(`DROP PROCEDURE ${q(names.procedure)}`, -4043),
        oracleDrop(`DROP FUNCTION ${q(names.func)}`, -4043),
        oracleDrop(`DROP TABLE ${q(names.table)} CASCADE CONSTRAINTS PURGE`, -942),
        oracleDrop(`DROP TABLE ${q(names.parentTable)} CASCADE CONSTRAINTS PURGE`, -942),
      ],
      functionCall: `SELECT ${fq(names.func)}(29) AS result_value FROM DUAL`,
      procedureCall: `BEGIN ${fq(names.procedure)}(29); END;`,
      packageFunctionCall: `SELECT ${fq(names.package)}.${q('VALUE')}(29) AS result_value FROM DUAL`,
      packageProcedureCall: `BEGIN ${fq(names.package)}.${q('TOUCH')}(29); END;`,
    }
  }

  return {
    requiredCreateStatements: [
      `CREATE SCHEMA ${q(schemaName!)}`,
      `CREATE TABLE ${fq(names.parentTable)} (id INT PRIMARY KEY)`,
      `CREATE TABLE ${fq(names.table)} (
        id INT PRIMARY KEY,
        parent_id INT NULL,
        marker VARCHAR(100) NOT NULL,
        CONSTRAINT ${q(`FK_${names.table}`)} FOREIGN KEY (parent_id) REFERENCES ${fq(names.parentTable)} (id)
      )`,
      `CREATE INDEX ${q(`IX_${names.table}`)} ON ${fq(names.table)} (marker)`,
      `INSERT INTO ${fq(names.parentTable)} (id) VALUES (1)`,
      `INSERT INTO ${fq(names.table)} (id, parent_id, marker) VALUES (1, 1, '${marker}')`,
      `CREATE VIEW ${fq(names.view)} AS SELECT id, marker FROM ${fq(names.table)}`,
    ],
    functionCreateStatements: [
      `CREATE FUNCTION ${fq(names.func)} (@p_value INT) RETURNS INT AS
      BEGIN
        RETURN @p_value + 1
      END`,
    ],
    procedureCreateStatements: [
      `CREATE PROCEDURE ${fq(names.procedure)} @p_value INT AS
      BEGIN
        SET NOCOUNT ON;
        SELECT @p_value AS result_value;
      END`,
    ],
    triggerCreateStatements: [
      `CREATE TRIGGER ${fq(names.trigger)} ON ${fq(names.table)} AFTER INSERT AS
      BEGIN
        SET NOCOUNT ON;
      END`,
    ],
    cleanupStatements: [
      `IF OBJECT_ID(N'${fq(names.renamedView)}', N'V') IS NOT NULL DROP VIEW ${fq(names.renamedView)}`,
      `IF OBJECT_ID(N'${fq(names.view)}', N'V') IS NOT NULL DROP VIEW ${fq(names.view)}`,
      `IF OBJECT_ID(N'${fq(names.trigger)}', N'TR') IS NOT NULL DROP TRIGGER ${fq(names.trigger)}`,
      `IF OBJECT_ID(N'${fq(names.procedure)}', N'P') IS NOT NULL DROP PROCEDURE ${fq(names.procedure)}`,
      `IF OBJECT_ID(N'${fq(names.func)}', N'FN') IS NOT NULL DROP FUNCTION ${fq(names.func)}`,
      `IF OBJECT_ID(N'${fq(names.table)}', N'U') IS NOT NULL DROP TABLE ${fq(names.table)}`,
      `IF OBJECT_ID(N'${fq(names.parentTable)}', N'U') IS NOT NULL DROP TABLE ${fq(names.parentTable)}`,
      `IF SCHEMA_ID(N'${schemaName!}') IS NOT NULL EXEC(N'DROP SCHEMA ${q(schemaName!)}')`,
    ],
    functionCall: `SELECT ${fq(names.func)}(29) AS result_value`,
    procedureCall: `EXEC ${fq(names.procedure)} @p_value = 29`,
  }
}

function chooseTargetDatabase(
  dbType: SupportedDbType,
  config: DatabaseConfig,
  databases: string[],
): { databaseName?: string; reason?: string } {
  const configured = config.databaseName.trim()
  const envName = `TEST_DB_${dbType.toLocaleUpperCase()}_DATABASE`
  const systemNames: Record<SupportedDbType, ReadonlySet<string>> = {
    MySQL: new Set(['INFORMATION_SCHEMA', 'MYSQL', 'PERFORMANCE_SCHEMA', 'SYS']),
    PostgreSQL: new Set(['POSTGRES', 'TEMPLATE0', 'TEMPLATE1']),
    Oracle: new Set(['SYS', 'SYSTEM']),
    SQLServer: new Set(['MASTER', 'MODEL', 'MSDB', 'TEMPDB']),
  }
  if (systemNames[dbType].has(configured.toLocaleUpperCase())) {
    return { reason: `[${dbType}] ${envName}="${configured}" 指向系统库，拒绝创建 E2E 对象` }
  }
  const matched = databases.find(database => database.toLocaleUpperCase() === configured.toLocaleUpperCase())
  if (!matched) {
    return {
      reason: `[${dbType}] ${envName}="${configured}" 不在元数据数据库列表中；拒绝猜测其他库（元数据：${databases.join(', ') || '<empty>'}）`,
    }
  }
  return { databaseName: matched }
}

async function executeRequired(
  request: APIRequestContext,
  dataSourceId: number,
  databaseName: string,
  schemaName: string | undefined,
  sql: string,
): Promise<void> {
  const result = await apiExecuteSql(request, { dataSourceId, databaseName, schemaName, sql })
  assertSuccessfulSqlResult(result, sql)
}

async function executeCleanup(
  request: APIRequestContext,
  dataSourceId: number,
  databaseName: string,
  schemaName: string | undefined,
  sql: string,
): Promise<void> {
  const result = await apiExecuteSql(request, { dataSourceId, databaseName, schemaName, sql })
  if (!result.success) throw new Error(result.message || `cleanup SQL returned success=false: ${sql}`)
}

async function menuLabels(menu: Locator): Promise<string[]> {
  return normalizeNames(await menu.locator(':scope > .ctx-item > .ctx-item-label').allTextContents())
}

async function expectCoreMenu(
  page: Page,
  target: ObjectTreeNodeTarget,
  expected: string[],
): Promise<Locator> {
  const menu = await openTreeContextMenu(page, target)
  const labels = await menuLabels(menu)
  expect(labels.slice(0, -1), `核心菜单应精确匹配 capability：${String(target.name)}`).toEqual(expected)
  expect(labels.at(-1), `${String(target.name)} 应追加动态工具分组`).toBe(DYNAMIC_CONTEXT_MENU_LABEL)
  await expect(
    menu.locator(':scope > .ctx-item.is-disabled, :scope > .ctx-item[aria-disabled="true"]'),
    `可见菜单不得用 disabled 冒充 capability 裁剪：${String(target.name)}`,
  ).toHaveCount(0)
  return menu
}

async function readWorkbenchBrowserContext(page: Page): Promise<BrowserContextSnapshot | null> {
  return page.evaluate(() => {
    const appRoot = document.querySelector('#app') as HTMLElement & {
      __vue_app__?: { _context?: { provides?: Record<PropertyKey, unknown> } }
    }
    const provides = appRoot?.__vue_app__?._context?.provides
    if (!provides) return null
    const pinia = Reflect.ownKeys(provides)
      .map(key => provides[key])
      .find(candidate => candidate && typeof candidate === 'object' && '_s' in candidate) as
        | { _s?: Map<string, { browserContext?: unknown }> }
        | undefined
    const context = pinia?._s?.get('workbench')?.browserContext
    return context ? JSON.parse(JSON.stringify(context)) : null
  })
}

async function expectDynamicContextTool(
  page: Page,
  target: ObjectTreeNodeTarget,
  expected: {
    connectionId: number
    connectionName: string
    database: string
    schemaName?: string
    objectName: string
    objectKind: string
  },
): Promise<void> {
  const menu = await openTreeContextMenu(page, target)
  const moreLabel = menu
    .locator(':scope > .ctx-item > .ctx-item-label')
    .filter({ hasText: exactText(DYNAMIC_CONTEXT_MENU_LABEL) })
    .first()
  await expect(moreLabel).toBeVisible()
  const moreItem = moreLabel.locator('..')
  await expect(moreItem).not.toHaveClass(/is-disabled/)
  await moreItem.hover()
  const submenu = moreItem.locator(':scope > .ctx-submenu')
  await expect(submenu).toBeVisible()
  const dynamicItems = submenu.locator(':scope > .ctx-item')
  expect(await dynamicItems.count(), `${String(target.name)} 的动态工具分组不得为空`).toBeGreaterThan(0)
  await expect(
    submenu.locator(':scope > .ctx-item.is-disabled, :scope > .ctx-item[aria-disabled="true"]'),
    `${String(target.name)} 的动态工具入口不得禁用`,
  ).toHaveCount(0)
  const dynamicLabels = normalizeNames(await dynamicItems.locator(':scope > .ctx-item-label').allTextContents())
  expect(dynamicLabels, `${String(target.name)} 应提供可真实启动的上下文工具`).toContain(DYNAMIC_CONTEXT_TOOL_LABEL)

  await clickContextMenuPath(page, [DYNAMIC_CONTEXT_MENU_LABEL, DYNAMIC_CONTEXT_TOOL_LABEL])
  const dialog = page.locator('.tool-host-dialog:visible').filter({ hasText: DYNAMIC_CONTEXT_TOOL_LABEL }).last()
  await expect(dialog, `${String(target.name)} 的动态工具入口应真实打开工具`).toBeVisible({ timeout: 20_000 })

  let snapshot: BrowserContextSnapshot | null = null
  await expect.poll(async () => {
    snapshot = await readWorkbenchBrowserContext(page)
    return snapshot?.objectName
  }, { timeout: 20_000 }).toBe(expected.objectName)
  expect(snapshot).toEqual(expect.objectContaining({
    connectionId: expected.connectionId,
    connectionName: expected.connectionName,
    database: expected.database,
    objectName: expected.objectName,
    objectKind: expected.objectKind,
    source: 'tree',
  }))
  expect(snapshot?.schemaName).toBe(expected.schemaName)

  await dialog.locator('.el-dialog__headerbtn').click()
  await expect(dialog).toBeHidden()
}

async function expectSubmenu(
  page: Page,
  target: ObjectTreeNodeTarget,
  parentLabel: string,
  expected: string[],
): Promise<void> {
  const menu = await openTreeContextMenu(page, target)
  const label = menu
    .locator(':scope > .ctx-item > .ctx-item-label')
    .filter({ hasText: exactText(parentLabel) })
    .first()
  await expect(label).toBeVisible()
  const item = label.locator('..')
  await item.hover()
  const submenu = item.locator(':scope > .ctx-submenu')
  await expect(submenu).toBeVisible()
  expect(normalizeNames(await submenu.locator(':scope > .ctx-item > .ctx-item-label').allTextContents())).toEqual(expected)
  await page.keyboard.press('Escape')
  await expect(page.locator('.wb-context-menu:visible')).toHaveCount(0)
}

async function closeContextMenu(page: Page): Promise<void> {
  if (await page.locator('.wb-context-menu:visible').count()) await page.keyboard.press('Escape')
  await expect(page.locator('.wb-context-menu:visible')).toHaveCount(0)
}

async function assertNoContextMenu(page: Page, target: ObjectTreeNodeTarget): Promise<void> {
  await closeContextMenu(page)
  const node = treeNode(page, target)
  await expect(node).toBeVisible({ timeout: 20_000 })
  const row = node.locator(':scope > .el-tree-node__content > .tree-row').first()
  await row.scrollIntoViewIfNeeded()
  await row.click({ button: 'right' })
  await expect(page.locator('.wb-context-menu:visible'), `空菜单不应为 ${String(target.name)} 弹出`).toHaveCount(0)
}

async function assertSqlResponse(response: APIResponse, operation: string): Promise<any> {
  expect(response.status(), `${operation} HTTP status`).toBe(200)
  const body = await response.json()
  expect(body.code, `${operation} business code: ${JSON.stringify(body).slice(0, 800)}`).toBe(200)
  expect(
    body.data?.success ?? body.success,
    `${operation} SQL success: ${JSON.stringify(body).slice(0, 800)}`,
  ).toBe(true)
  return body
}

async function waitForSqlAction(
  page: Page,
  trigger: () => Promise<void>,
  operation: string,
): Promise<any> {
  const [response] = await Promise.all([
    page.waitForResponse(
      response => response.url().includes('/api/sql/execute') && response.request().method() === 'POST',
      { timeout: 45_000 },
    ),
    trigger(),
  ])
  return assertSqlResponse(response, operation)
}

async function editorText(page: Page): Promise<string> {
  const text = await page.locator('.sql-monaco-host:visible .view-lines').first().textContent()
  return (text || '').replace(/[   -   　]/g, ' ')
}

async function expectEditorContains(page: Page, expected: string | RegExp): Promise<void> {
  await expect(page.locator('.sql-monaco-host:visible .view-lines').first()).toBeVisible({ timeout: 20_000 })
  if (typeof expected === 'string') {
    await expect.poll(() => editorText(page), { timeout: 20_000 }).toContain(expected)
  } else {
    await expect.poll(() => editorText(page), { timeout: 20_000 }).toMatch(expected)
  }
}

async function expectDdlAction(
  page: Page,
  target: ObjectTreeNodeTarget,
  objectName: string,
  sourceNeedle: string | RegExp = objectName,
): Promise<void> {
  await openTreeContextMenu(page, target)
  await clickContextMenuPath(page, ['查看 DDL'])
  const ddl = page.locator('.ddl-tab:visible').first()
  await expect(ddl).toBeVisible({ timeout: 20_000 })
  await expect(ddl.locator('.ddl-object-name')).toHaveText(objectName)
  await expect(ddl.locator('.ddl-tab-status')).toHaveCount(0, { timeout: 45_000 })
  const source = ddl.locator('.ddl-editor-wrap .view-lines').first()
  await expect(source).toBeVisible({ timeout: 20_000 })
  if (typeof sourceNeedle === 'string') {
    await expect.poll(async () => (await source.textContent()) || '', { timeout: 20_000 }).toContain(sourceNeedle)
  } else {
    await expect.poll(async () => (await source.textContent()) || '', { timeout: 20_000 }).toMatch(sourceNeedle)
  }
}

async function expectSuccessMessage(page: Page, text: string | RegExp, timeout = 20_000): Promise<void> {
  await expect(page.locator('.el-message--success').filter({ hasText: text }).last()).toBeVisible({ timeout })
}

async function readClipboard(page: Page, expected?: string): Promise<string> {
  let clipboard = ''
  await expect.poll(async () => {
    clipboard = await page.evaluate(() => navigator.clipboard.readText()).catch(() => '')
    return clipboard
  }, { timeout: 20_000 }).toEqual(expected === undefined ? expect.any(String) : expect.stringContaining(expected))
  return clipboard
}

async function copyNodeName(page: Page, target: ObjectTreeNodeTarget, menuLabel: string, expected: string): Promise<void> {
  await openTreeContextMenu(page, target)
  await clickContextMenuPath(page, [menuLabel])
  await expect.poll(
    () => page.evaluate(() => navigator.clipboard.readText()).catch(() => ''),
    { timeout: 20_000 },
  ).toBe(expected)
}

async function createSavedQuery(
  request: APIRequestContext,
  payload: {
    name: string
    sqlContent: string
    dataSourceId: number
    databaseName: string
    schemaName?: string
  },
): Promise<number> {
  const response = await request.post(`${API_BASE_URL}/api/saved-queries`, {
    data: payload,
    headers: { 'Content-Type': 'application/json' },
  })
  const body = await response.json()
  if (!response.ok() || body.code !== 200 || !body.data?.id) {
    throw new Error(`创建保存查询失败：HTTP ${response.status()} ${JSON.stringify(body).slice(0, 800)}`)
  }
  return Number(body.data.id)
}

async function listSavedQueries(request: APIRequestContext): Promise<Array<Record<string, any>>> {
  const response = await request.get(`${API_BASE_URL}/api/saved-queries`)
  const body = await response.json()
  if (!response.ok() || body.code !== 200 || !Array.isArray(body.data)) {
    throw new Error(`读取保存查询失败：HTTP ${response.status()} ${JSON.stringify(body).slice(0, 800)}`)
  }
  return body.data
}

async function deleteSavedQuery(request: APIRequestContext, id: number): Promise<void> {
  const response = await request.delete(`${API_BASE_URL}/api/saved-queries/${id}`)
  const rawBody = await response.text()
  let body: { code?: number; message?: string } | undefined
  try {
    body = rawBody ? JSON.parse(rawBody) : undefined
  } catch {
    body = undefined
  }
  // cleanup 允许对象已由测试主体删除；除此之外 HTTP 与业务 code 都必须成功。
  if (response.status() === 404) return
  if (!response.ok() || body?.code !== 200) {
    throw new Error(`删除保存查询 ${id} 失败：HTTP ${response.status()} ${rawBody.slice(0, 500)}`)
  }
}

for (const dbType of TARGET_DB_TYPES) {
  const db = getDatabaseByType(dbType)
  if (!db) {
    test.describe(`对象树对象叶子与特殊节点 - ${dbType} [SKIPPED]`, () => {
      test.skip(`缺少完整 TEST_DB_${dbType.toLocaleUpperCase()}_* 配置`, () => {})
    })
    continue
  }

  test.describe(`对象树对象叶子与特殊节点 - ${dbType}`, () => {
    test.describe.configure({ retries: 0 })

    const runId = createRunId()
    const suffix = runId.replace(/[^a-zA-Z0-9]/g, '').slice(-7).toLocaleUpperCase()
    const connectionName = `E2E-${dbType}-ObjectActions-${runId}`
    const marker = `TREE29_${suffix}`
    const names: FixtureNames = {
      parentTable: `E29_P_${suffix}`,
      table: `E29_T_${suffix}`,
      partitionTable: `E29_PT_${suffix}`,
      view: `E29_V_${suffix}`,
      renamedView: `E29_VR_${suffix}`,
      func: `E29_F_${suffix}`,
      procedure: `E29_R_${suffix}`,
      trigger: `E29_G_${suffix}`,
      triggerHelper: `E29_GH_${suffix}`,
      package: `E29_K_${suffix}`,
      savedQuery: `E29_Q_${suffix}`,
      renamedQuery: `E29_QR_${suffix}`,
    }
    const downloadDir = path.join(DOWNLOAD_ROOT, `${dbType}-${suffix}`)

    let dataSourceId: number | undefined
    let databaseName = db.databaseName
    const schemaName: string | undefined = dbType === 'PostgreSQL' || dbType === 'SQLServer'
      ? `E29_S_${suffix}`
      : undefined
    let originalSqlSafety: { guardEnabled: boolean; readOnlyDefault: boolean } | undefined
    let plan: DialectPlan | undefined
    let setupSkipReason: string | undefined
    let savedQueryId: number | undefined
    const optionalFixtures: Record<OptionalObjectKind, OptionalFixtureStatus> = {
      function: { available: false, reason: `[${dbType}] function fixture 尚未尝试创建` },
      procedure: { available: false, reason: `[${dbType}] procedure fixture 尚未尝试创建` },
      trigger: { available: false, reason: `[${dbType}] trigger fixture 尚未尝试创建` },
    }

    const hierarchyParents = () => schemaName
      ? [connectionName, databaseName, schemaName]
      : [connectionName, databaseName]

    function folderTarget(label: string | RegExp): ObjectTreeNodeTarget {
      return { type: 'folder', name: label, parentNames: hierarchyParents() }
    }

    function objectTarget(kind: 'view' | 'function' | 'procedure' | 'trigger' | 'query', name: string): ObjectTreeNodeTarget {
      const folderByKind: Record<typeof kind, string> = {
        view: '视图',
        function: '函数',
        procedure: '存储过程',
        trigger: '触发器',
        query: '查询',
      }
      return { type: kind, name, parentNames: [...hierarchyParents(), folderByKind[kind]] }
    }

    function tableTarget(name: string): ObjectTreeNodeTarget {
      return { type: 'table', name, parentNames: [...hierarchyParents(), TABLE_FOLDER] }
    }

    function metaTarget(tableName: string, metaName: string): ObjectTreeNodeTarget {
      return { type: 'meta', name: metaName, parentNames: [...hierarchyParents(), TABLE_FOLDER, tableName] }
    }

    function packageGroupTarget(): ObjectTreeNodeTarget {
      return { type: 'package', name: names.package, parentNames: [...hierarchyParents(), '程序包'] }
    }

    function packageObjectTarget(name: '包规范' | '包体'): ObjectTreeNodeTarget {
      return {
        type: name === '包体' ? 'package_body' : 'package',
        name,
        parentNames: [...hierarchyParents(), '程序包', names.package],
      }
    }

    function packageMemberTarget(name: string | RegExp): ObjectTreeNodeTarget {
      return {
        type: 'packageMember',
        name,
        parentNames: [...hierarchyParents(), '程序包', names.package],
      }
    }

    async function openWorkbench(page: Page): Promise<void> {
      await page.addInitScript(() => {
        sessionStorage.setItem('session.localUnlocked', '1')
        localStorage.setItem('workbench.aiPanelCollapsed', 'true')
        localStorage.setItem('workbench.outputPanelCollapsed', 'false')
      })
      await page.goto(`/workspace?connectionId=${dataSourceId}`)
      await expect(page.locator('.workbench-main, .editor').first()).toBeVisible({ timeout: 30_000 })
    }

    async function treeSearch(page: Page): Promise<Locator> {
      const search = page.locator('.left-panel input').first()
      await expect(search).toBeVisible({ timeout: 20_000 })
      return search
    }

    async function expandHierarchy(page: Page): Promise<void> {
      const search = await treeSearch(page)
      await search.fill('')
      await expandTreeNode(page, { type: 'connection', name: connectionName })
      await expandTreeNode(page, { type: 'database', name: databaseName, parentNames: [connectionName] })
      if (schemaName) {
        await expandTreeNode(page, {
          type: 'schema',
          name: schemaName,
          parentNames: [connectionName, databaseName],
        })
      }
    }

    async function expandObject(page: Page, kind: 'view' | 'function' | 'procedure' | 'trigger' | 'query', name: string): Promise<ObjectTreeNodeTarget> {
      await expandHierarchy(page)
      const target = objectTarget(kind, name)
      await expandTreeNode(page, folderTarget({ view: '视图', function: '函数', procedure: '存储过程', trigger: '触发器', query: '查询' }[kind]))
      await (await treeSearch(page)).fill(name)
      await expect(treeNode(page, target)).toBeVisible({ timeout: 30_000 })
      return target
    }

    async function expandTable(page: Page, tableName: string): Promise<ObjectTreeNodeTarget> {
      await expandHierarchy(page)
      await expandTreeNode(page, folderTarget(TABLE_FOLDER))
      const search = await treeSearch(page)
      await search.fill(tableName)
      const target = tableTarget(tableName)
      await expandTreeNode(page, target)
      await search.fill('')
      return target
    }

    async function expandPackage(page: Page): Promise<void> {
      await expandHierarchy(page)
      await expandTreeNode(page, folderTarget('程序包'))
      await expandTreeNode(page, packageGroupTarget(), 30_000)
    }

    async function grantClipboard(page: Page, context: { grantPermissions: (permissions: string[], options?: { origin?: string }) => Promise<void> }): Promise<void> {
      await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(page.url()).origin })
    }

    test.beforeAll(async ({ request }) => {
      test.setTimeout(300_000)
      originalSqlSafety = await apiGetSqlSafety(request)
      await apiUpdateSqlSafety(request, { guardEnabled: false, readOnlyDefault: false })
      dataSourceId = await apiCreateDataSource(request, {
        name: connectionName,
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

      const databases = await apiGetDatabases(request, dataSourceId)
      const targetDatabase = chooseTargetDatabase(dbType, db, databases)
      if (!targetDatabase.databaseName) {
        setupSkipReason = targetDatabase.reason || `[${dbType}] 未配置可用的目标数据库`
        console.log(`[tree-object-actions-29] database skip: ${setupSkipReason}`)
        return
      }
      databaseName = targetDatabase.databaseName
      plan = buildDialectPlan(dbType, databaseName, schemaName, names, marker)

      for (const sql of plan.cleanupStatements) {
        await executeCleanup(request, dataSourceId, databaseName, schemaName, sql)
      }
      // 表、数据、视图、MySQL 分区、Oracle Package 以及保存查询都是本规格的强制夹具；失败必须使规格报错。
      for (const sql of plan.requiredCreateStatements) {
        await executeRequired(request, dataSourceId, databaseName, schemaName, sql)
      }
      savedQueryId = await createSavedQuery(request, {
        name: names.savedQuery,
        sqlContent: `SELECT 29 AS SAVED_MARKER /* ${marker} */`,
        dataSourceId,
        databaseName,
        schemaName,
      })

      const optionalCreates: Record<OptionalObjectKind, string[]> = {
        function: plan.functionCreateStatements,
        procedure: plan.procedureCreateStatements,
        trigger: plan.triggerCreateStatements,
      }
      for (const kind of ['function', 'procedure', 'trigger'] as const) {
        try {
          for (const sql of optionalCreates[kind]) {
            await executeRequired(request, dataSourceId, databaseName, schemaName, sql)
          }
          optionalFixtures[kind] = { available: true }
          console.log(`[tree-object-actions-29] ${dbType} ${kind}: available`)
        } catch (error) {
          const reason = `[${dbType}] ${kind} fixture 不可用：${errorMessage(error)}`
          optionalFixtures[kind] = { available: false, reason }
          console.log(`[tree-object-actions-29] ${dbType} ${kind}: unavailable; ${reason}`)
        }
      }
      await apiEvictMetadataCache(request, dataSourceId)
    })

    test.beforeEach(() => {
      test.setTimeout(300_000)
      test.skip(Boolean(setupSkipReason), setupSkipReason || '')
      if (!dataSourceId || !plan) throw new Error(`[${dbType}] fixture 未完成初始化`)
    })

    test.afterAll(async ({ request }) => {
      test.setTimeout(300_000)
      const cleanupActions = [] as Array<{ label: string; run: () => Promise<void> }>
      if (savedQueryId) {
        cleanupActions.push({
          label: `delete saved query ${savedQueryId}`,
          run: () => deleteSavedQuery(request, savedQueryId!),
        })
      }
      if (dataSourceId && plan) {
        for (const sql of plan.cleanupStatements) {
          cleanupActions.push({
            label: `${dbType} cleanup: ${sql.replace(/\s+/g, ' ').slice(0, 160)}`,
            run: () => executeCleanup(request, dataSourceId!, databaseName, schemaName, sql),
          })
        }
      }
      cleanupActions.push({
        label: `delete download dir ${downloadDir}`,
        run: () => fs.rm(downloadDir, { recursive: true, force: true }),
      })
      if (dataSourceId) {
        cleanupActions.push({ label: `delete data source ${dataSourceId}`, run: () => apiDeleteDataSource(request, dataSourceId!) })
      }
      if (originalSqlSafety) {
        cleanupActions.push({ label: 'restore SQL safety settings', run: () => apiUpdateSqlSafety(request, originalSqlSafety!) })
      }
      const failures = await collectCleanupFailures(cleanupActions)
      expect(failures, `[${dbType}] afterAll cleanup failed: ${JSON.stringify(failures)}`).toEqual([])
    })

    test('视图：核心菜单精确裁剪，打开/生成/DDL/导出/复制均落到真实数据', async ({ page, request, context }) => {
      await openWorkbench(page)
      await grantClipboard(page, context)
      const target = await expandObject(page, 'view', names.view)
      const expectedMenu = [
        '打开数据',
        '打开 SQL 查询',
        ...(dbType === 'SQLServer' ? [] : ['查看 DDL']),
        '生成 SELECT',
        '导出数据',
        '复制为',
        '复制名',
        '重命名',
        '删除视图',
      ]
      await expectCoreMenu(page, target, expectedMenu)
      if (dbType === 'SQLServer') {
        expect(await menuLabels(page.locator('.wb-context-menu:visible').first())).not.toContain('查看 DDL')
      }
      await closeContextMenu(page)
      await expectSubmenu(page, target, '导出数据', [
        '快速导出 CSV',
        '快速导出 JSON',
        '导出 XLSX',
        '导出 INSERT SQL',
        '高级导出…',
        '加载到结果面板',
      ])
      await expectSubmenu(page, target, '复制为', ['CSV', 'JSON', 'INSERT SQL'])

      const openBody = await waitForSqlAction(page, async () => {
        await openTreeContextMenu(page, target)
        await clickContextMenuPath(page, ['打开数据'])
      }, `${dbType} view open data`)
      expect(JSON.stringify(openBody)).toContain(marker)

      await openTreeContextMenu(page, target)
      await clickContextMenuPath(page, ['打开 SQL 查询'])
      await expectEditorContains(page, names.view)

      await openTreeContextMenu(page, target)
      await clickContextMenuPath(page, ['生成 SELECT'])
      await expectEditorContains(page, new RegExp(`SELECT[\\s\\S]*${names.view}`, 'i'))

      if (dbType !== 'SQLServer') await expectDdlAction(page, target, names.view)

      // 回到绑定该视图的 SQL tab，后续导出把真实查询结果写入该 tab 的 result state。
      await openTreeContextMenu(page, target)
      await clickContextMenuPath(page, ['打开 SQL 查询'])
      await expectEditorContains(page, names.view)

      const exported = new Map<string, string>()
      for (const label of ['快速导出 CSV', '快速导出 JSON', '导出 XLSX', '导出 INSERT SQL']) {
        const { filePath } = await captureDownload(page, async () => {
          await openTreeContextMenu(page, target)
          await clickContextMenuPath(page, ['导出数据', label])
        }, downloadDir)
        exported.set(label, filePath)
      }
      const csv = await fs.readFile(exported.get('快速导出 CSV')!, 'utf8')
      expect(csv).toContain(marker)
      expect(csv.toLocaleLowerCase()).toContain('marker')
      const json = JSON.parse((await fs.readFile(exported.get('快速导出 JSON')!, 'utf8')).replace(/^\uFEFF/, ''))
      expect(JSON.stringify(json)).toContain(marker)
      const insertSql = await fs.readFile(exported.get('导出 INSERT SQL')!, 'utf8')
      expect(insertSql).toContain('INSERT INTO')
      expect(insertSql).toContain(marker)
      const xlsxStat = await fs.stat(exported.get('导出 XLSX')!)
      expect(xlsxStat.isFile()).toBe(true)
      expect(xlsxStat.size).toBeGreaterThan(0)

      await openTreeContextMenu(page, target)
      await clickContextMenuPath(page, ['导出数据', '高级导出…'])
      const advanced = page.locator('.tool-host-dialog:visible').filter({ hasText: '大数据导出' }).last()
      await expect(advanced).toBeVisible({ timeout: 20_000 })
      await expect(advanced.locator('.big-export')).toBeVisible()
      await advanced.locator('.el-dialog__headerbtn').click()
      await expect(advanced).toBeHidden()

      const loadBody = await waitForSqlAction(page, async () => {
        await openTreeContextMenu(page, target)
        await clickContextMenuPath(page, ['导出数据', '加载到结果面板'])
      }, `${dbType} view load into result panel`)
      expect(JSON.stringify(loadBody)).toContain(marker)
      await expectSuccessMessage(page, '已加载表数据')

      for (const [label, expected] of [
        ['CSV', marker],
        ['JSON', marker],
        ['INSERT SQL', marker],
      ] as const) {
        await openTreeContextMenu(page, target)
        await clickContextMenuPath(page, ['复制为', label])
        await expectSuccessMessage(page, '已复制')
        const clipboard = await readClipboard(page, expected)
        if (label === 'JSON') expect(JSON.parse(clipboard)).toEqual(expect.arrayContaining([expect.objectContaining({})]))
        if (label === 'INSERT SQL') expect(clipboard).toContain('INSERT INTO')
      }
      await copyNodeName(page, target, '复制名', names.view)

      // API 再回查，避免仅凭 DOM/下载内容放行。
      const views = await apiGetViews(request, dataSourceId!, databaseName, schemaName)
      expect(containsName(views, names.view)).toBe(true)
    })

    test('函数与过程：参数元数据、真实调用、复制、删除及 capability 菜单', async ({ page, request, context }) => {
      await openWorkbench(page)
      await grantClipboard(page, context)

      const exerciseRoutine = async (
        kind: RoutineKind,
        objectName: string,
        callSql: string,
        loader: ObjectListLoader,
      ) => {
        const target = await expandObject(page, kind, objectName)
        const invokeLabel = kind === 'function' ? '调用' : '执行'
        const deleteLabel = kind === 'function' ? '删除函数' : '删除存储过程'
        const expected = [
          ...(dbType === 'SQLServer' ? [] : ['查看 DDL']),
          invokeLabel,
          '复制名',
          deleteLabel,
        ]
        await expectCoreMenu(page, target, expected)
        await closeContextMenu(page)
        if (dbType !== 'SQLServer') await expectDdlAction(page, target, objectName)
        await copyNodeName(page, target, '复制名', objectName)

        await openTreeContextMenu(page, target)
        await clickContextMenuPath(page, [invokeLabel])
        const dialog = page.locator('.el-dialog:visible').filter({ has: page.locator('.routine-exec') }).last()
        await expect(dialog).toBeVisible({ timeout: 20_000 })
        await expect(dialog).toContainText(/P_VALUE/i, { timeout: 30_000 })
        const sqlInput = dialog.locator('textarea[data-testid="routine-sql"]')
        await expect(sqlInput).toBeVisible()
        await sqlInput.fill(callSql)
        const body = await waitForSqlAction(page, async () => {
          await dialog.locator('[data-testid="routine-execute"]').click()
        }, `${dbType} ${kind} invoke`)
        if (kind === 'function') expect(JSON.stringify(body)).toContain('30')
        const titlePrefix = kind === 'function' ? '调用' : '执行'
        await expect(page.locator('.wb-tab-bar .el-tabs__item.is-active .tab-title-text')).toHaveText(`${titlePrefix} ${objectName}`)

        const refreshedTarget = await expandObject(page, kind, objectName)
        await openTreeContextMenu(page, refreshedTarget)
        await clickContextMenuPath(page, [deleteLabel])
        const confirm = page.locator('.el-message-box:visible').last()
        await expect(confirm).toContainText(objectName)
        await waitForSqlAction(page, async () => {
          await confirm.locator('button').filter({ hasText: '删除' }).last().click()
        }, `${dbType} ${kind} drop`)
        await expectSuccessMessage(page, objectName)
        await expect.poll(async () => {
          await apiEvictMetadataCache(request, dataSourceId!)
          return containsName(await loader(request, dataSourceId!, databaseName, schemaName), objectName)
        }, { timeout: 30_000 }).toBe(false)
      }

      await exerciseRoutine('function', names.func, plan!.functionCall, apiGetFunctions)
      await exerciseRoutine('procedure', names.procedure, plan!.procedureCall, apiGetProcedures)
    })

    test('触发器：DDL capability、复制、删除；仅 Oracle 可真实启停', async ({ page, request, context }) => {
      await openWorkbench(page)
      await grantClipboard(page, context)
      const target = await expandObject(page, 'trigger', names.trigger)
      const expected = [
        ...(dbType === 'SQLServer' ? [] : ['查看 DDL']),
        ...(dbType === 'Oracle' ? ['启用触发器', '禁用触发器'] : []),
        '复制名',
        '删除触发器',
      ]
      const menu = await expectCoreMenu(page, target, expected)
      const labels = await menuLabels(menu)
      if (dbType !== 'Oracle') {
        expect(labels).not.toContain('启用触发器')
        expect(labels).not.toContain('禁用触发器')
      }
      await closeContextMenu(page)
      if (dbType !== 'SQLServer') await expectDdlAction(page, target, names.trigger)
      await copyNodeName(page, target, '复制名', names.trigger)

      if (dbType === 'Oracle') {
        const triggerStatus = async (): Promise<string> => {
          const result = assertSuccessfulSqlResult(await apiExecuteSql(request, {
            dataSourceId: dataSourceId!,
            databaseName,
            schemaName,
            sql: `SELECT STATUS FROM USER_TRIGGERS WHERE TRIGGER_NAME = '${names.trigger}'`,
          }), 'query Oracle trigger status')
          const row = result.data[0]
          return String(row?.STATUS ?? row?.status ?? Object.values(row || {})[0] ?? '').toLocaleUpperCase()
        }

        await waitForSqlAction(page, async () => {
          await openTreeContextMenu(page, target)
          await clickContextMenuPath(page, ['禁用触发器'])
        }, 'Oracle disable trigger')
        await expectSuccessMessage(page, '触发器已禁用')
        await expect.poll(triggerStatus).toBe('DISABLED')

        await waitForSqlAction(page, async () => {
          await openTreeContextMenu(page, target)
          await clickContextMenuPath(page, ['启用触发器'])
        }, 'Oracle enable trigger')
        await expectSuccessMessage(page, '触发器已启用')
        await expect.poll(triggerStatus).toBe('ENABLED')
      }

      const currentTarget = await expandObject(page, 'trigger', names.trigger)
      await openTreeContextMenu(page, currentTarget)
      await clickContextMenuPath(page, ['删除触发器'])
      const confirm = page.locator('.el-message-box:visible').last()
      await waitForSqlAction(page, async () => {
        await confirm.locator('button').filter({ hasText: '删除' }).last().click()
      }, `${dbType} drop trigger`)
      await expectSuccessMessage(page, names.trigger)
      await expect.poll(async () => {
        await apiEvictMetadataCache(request, dataSourceId!)
        return containsName(await apiGetTriggers(request, dataSourceId!, databaseName, schemaName), names.trigger)
      }, { timeout: 30_000 }).toBe(false)
    })

    test('保存查询：打开、重命名、删除均走 /api/saved-queries 真 CRUD', async ({ page, request }) => {
      expect(savedQueryId).toBeTruthy()
      await openWorkbench(page)
      let target = await expandObject(page, 'query', names.savedQuery)
      await expectCoreMenu(page, target, ['打开', '重命名', '删除'])
      await closeContextMenu(page)

      await openTreeContextMenu(page, target)
      await clickContextMenuPath(page, ['打开'])
      await expectEditorContains(page, marker)
      await expect(page.locator('.wb-tab-bar .el-tabs__item.is-active .tab-title-text')).toHaveText(names.savedQuery)

      target = await expandObject(page, 'query', names.savedQuery)
      await openTreeContextMenu(page, target)
      await clickContextMenuPath(page, ['重命名'])
      const rename = page.locator('.el-message-box:visible').last()
      await expect(rename).toContainText(`将查询 "${names.savedQuery}" 重命名为`)
      await rename.locator('input').fill(names.renamedQuery)
      const [renameResponse] = await Promise.all([
        page.waitForResponse(response =>
          response.url().includes(`/api/saved-queries/${savedQueryId}`) && response.request().method() === 'PUT',
        ),
        rename.locator('button').filter({ hasText: '确认' }).last().click(),
      ])
      expect(renameResponse.status()).toBe(200)
      expect((await renameResponse.json()).code).toBe(200)
      await expectSuccessMessage(page, names.renamedQuery)
      await expect.poll(async () => {
        const item = (await listSavedQueries(request)).find(query => Number(query.id) === savedQueryId)
        return item?.name
      }).toBe(names.renamedQuery)

      target = await expandObject(page, 'query', names.renamedQuery)
      await openTreeContextMenu(page, target)
      await clickContextMenuPath(page, ['删除'])
      const confirm = page.locator('.el-message-box:visible').last()
      const [deleteResponse] = await Promise.all([
        page.waitForResponse(response =>
          response.url().includes(`/api/saved-queries/${savedQueryId}`) && response.request().method() === 'DELETE',
        ),
        confirm.locator('button').filter({ hasText: '删除' }).last().click(),
      ])
      expect(deleteResponse.status()).toBe(200)
      expect((await deleteResponse.json()).code).toBe(200)
      await expectSuccessMessage(page, '已删除查询')
      await expect.poll(async () =>
        (await listSavedQueries(request)).some(query => Number(query.id) === savedQueryId),
      ).toBe(false)
      savedQueryId = undefined
    })

    test('表 meta：列/索引/外键（MySQL 含分区）复制与刷新均有效', async ({ page, context }) => {
      await openWorkbench(page)
      await grantClipboard(page, context)
      const metaNames = ['列', '索引', '外键', ...(dbType === 'MySQL' ? ['分区'] : [])]
      for (const metaName of metaNames) {
        await expandTable(page, names.table)
        const target = metaTarget(names.table, metaName)
        await expect(treeNode(page, target)).toBeVisible({ timeout: 20_000 })
        await expectCoreMenu(page, target, ['复制名', '刷新'])
        await closeContextMenu(page)
        await copyNodeName(page, target, '复制名', metaName)
        const [response] = await Promise.all([
          page.waitForResponse(result => result.url().includes('/api/metadata/cache/evict') && result.request().method() === 'POST'),
          (async () => {
            await openTreeContextMenu(page, target)
            await clickContextMenuPath(page, ['刷新'])
          })(),
        ])
        expect(response.status()).toBe(200)
        expect((await response.json()).code).toBe(200)
        await expectSuccessMessage(page, '对象树已刷新')
      }
    })

    if (dbType === 'MySQL') {
      test('MySQL partition/subpartition 节点右键不弹空菜单', async ({ page }) => {
        await openWorkbench(page)
        await expandTable(page, names.partitionTable)
        const partitionMeta = metaTarget(names.partitionTable, '分区')
        await expandTreeNode(page, partitionMeta, 30_000)
        const partition: ObjectTreeNodeTarget = {
          type: 'partition',
          name: 'p0',
          parentNames: [...hierarchyParents(), TABLE_FOLDER, names.partitionTable, '分区'],
        }
        await assertNoContextMenu(page, partition)
        await expandTreeNode(page, partition)
        const subpartition: ObjectTreeNodeTarget = {
          type: 'subpartition',
          name: 'p0s0',
          parentNames: [...hierarchyParents(), TABLE_FOLDER, names.partitionTable, '分区', 'p0'],
        }
        await assertNoContextMenu(page, subpartition)
      })
    }

    test('loadMore 节点右键不弹空菜单（真实库超过 200 表时验证）', async ({ page, request }) => {
      const tables = await apiGetTables(request, dataSourceId!, databaseName, schemaName)
      test.skip(tables.length <= 200, `[${dbType}] 当前目标库仅 ${tables.length} 张表，没有真实 loadMore 节点`)
      await openWorkbench(page)
      await expandHierarchy(page)
      await expandTreeNode(page, folderTarget(TABLE_FOLDER))
      const target: ObjectTreeNodeTarget = {
        type: 'loadMore',
        name: LOAD_MORE_LABEL,
        parentNames: [...hierarchyParents(), TABLE_FOLDER],
      }
      await assertNoContextMenu(page, target)
    })

    if (dbType === 'Oracle') {
      test('Oracle Package：分组、规范、包体及过程/函数成员菜单与真实动作', async ({ page, context }) => {
        await openWorkbench(page)
        await grantClipboard(page, context)
        await expandPackage(page)

        const group = packageGroupTarget()
        await expectCoreMenu(page, group, ['复制程序包名', '刷新'])
        await closeContextMenu(page)
        await copyNodeName(page, group, '复制程序包名', names.package)
        const [refreshResponse] = await Promise.all([
          page.waitForResponse(response => response.url().includes('/api/metadata/cache/evict') && response.request().method() === 'POST'),
          (async () => {
            await openTreeContextMenu(page, group)
            await clickContextMenuPath(page, ['刷新'])
          })(),
        ])
        expect(refreshResponse.status()).toBe(200)
        await expectSuccessMessage(page, '对象树已刷新')

        await expandPackage(page)
        for (const [label, kind] of [['包规范', 'PACKAGE'], ['包体', 'PACKAGE BODY']] as const) {
          const target = packageChildTarget(label)
          await expectCoreMenu(page, target, ['查看 DDL', '复制名'])
          await closeContextMenu(page)
          await expectDdlAction(page, target, names.package, new RegExp(kind, 'i'))
          await copyNodeName(page, target, '复制名', names.package)
        }

        const exerciseMember = async (
          memberLabel: RegExp,
          memberName: string,
          invokeLabel: '调用' | '执行',
          callSql: string,
        ) => {
          await expandPackage(page)
          const target = packageChildTarget(memberLabel)
          await expectCoreMenu(page, target, ['查看 DDL', invokeLabel, '复制名'])
          await closeContextMenu(page)
          await expectDdlAction(page, target, memberName, new RegExp(`${names.package}|${memberName}`, 'i'))
          await copyNodeName(page, target, '复制名', memberName)
          await openTreeContextMenu(page, target)
          await clickContextMenuPath(page, [invokeLabel])
          const dialog = page.locator('.el-dialog:visible').filter({ has: page.locator('.routine-exec') }).last()
          await expect(dialog).toContainText(/P_VALUE/i, { timeout: 30_000 })
          await dialog.locator('textarea[data-testid="routine-sql"]').fill(callSql)
          const body = await waitForSqlAction(page, async () => {
            await dialog.locator('[data-testid="routine-execute"]').click()
          }, `Oracle package ${memberName} invoke`)
          if (invokeLabel === '调用') expect(JSON.stringify(body)).toContain('30')
        }

        await exerciseMember(/^PROCEDURE TOUCH(?:\(.*\))?$/i, 'TOUCH', '执行', plan!.packageProcedureCall!)
        await exerciseMember(/^FUNCTION VALUE(?:\(.*\))?(?: RETURN .*)?$/i, 'VALUE', '调用', plan!.packageFunctionCall!)
      })
    }

    test('视图重命名与删除：真实 metadata/SQL 执行并回查对象消失', async ({ page, request }) => {
      await openWorkbench(page)
      let target = await expandObject(page, 'view', names.view)
      await openTreeContextMenu(page, target)
      await clickContextMenuPath(page, ['重命名'])
      const rename = page.locator('.el-message-box:visible').last()
      await expect(rename).toContainText(`将 视图 "${names.view}" 重命名为`)
      await rename.locator('input').fill(names.renamedView)
      const [renameResponse] = await Promise.all([
        page.waitForResponse(response => response.url().includes('/api/metadata/rename') && response.request().method() === 'POST'),
        rename.locator('button').filter({ hasText: '确认' }).last().click(),
      ])
      expect(renameResponse.status()).toBe(200)
      expect((await renameResponse.json()).code).toBe(200)
      await expectSuccessMessage(page, names.renamedView)
      await expect.poll(async () => {
        await apiEvictMetadataCache(request, dataSourceId!)
        const views = await apiGetViews(request, dataSourceId!, databaseName, schemaName)
        return {
          old: containsName(views, names.view),
          renamed: containsName(views, names.renamedView),
        }
      }, { timeout: 30_000 }).toEqual({ old: false, renamed: true })

      target = await expandObject(page, 'view', names.renamedView)
      await openTreeContextMenu(page, target)
      await clickContextMenuPath(page, ['删除视图'])
      const confirm = page.locator('.el-message-box:visible').last()
      await expect(confirm).toContainText(names.renamedView)
      await waitForSqlAction(page, async () => {
        await confirm.locator('button').filter({ hasText: '删除' }).last().click()
      }, `${dbType} drop renamed view`)
      await expectSuccessMessage(page, names.renamedView)
      await expect.poll(async () => {
        await apiEvictMetadataCache(request, dataSourceId!)
        return containsName(await apiGetViews(request, dataSourceId!, databaseName, schemaName), names.renamedView)
      }, { timeout: 30_000 }).toBe(false)
    })
  })
}
