import { expect, test, type APIRequestContext, type APIResponse, type Page } from '../fixtures/authenticated.fixture'
import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import {
  apiCreateDataSource,
  apiDeleteDataSource,
  apiEvictMetadataCache,
  apiGetDataSourceList,
  apiGetSqlSafety,
  apiUpdateSqlSafety,
} from '../helpers/api-helpers'
import { getDatabaseByType, type DatabaseConfig } from '../config/databases'
import { createRunId, RealDbTestContext } from '../helpers/real-db-context'
import { clickContextMenuPath, expandTreeNode, openTreeContextMenu, treeNode, type ObjectTreeNodeTarget } from '../helpers/object-tree-helpers'
import { parseSvgFile, renderSvgToPng, validateSqlFile } from '../helpers/file-validators'
import { rethrowWithCleanupFailures } from '../helpers/cleanup-helpers'

type DbType = 'SQLite' | 'MySQL' | 'PostgreSQL' | 'Oracle' | 'SQLServer'

/**
 * 库节点名。Oracle 是 SCHEMA_ONLY，库节点就是 schema，不能用配置里的 SID(XE)；
 * SQLServer 用独立测试库，避免往 master 里建表。
 */
const DB_NODE: Partial<Record<DbType, string>> = {
  Oracle: 'MAGIC_TEST',
  SQLServer: 'testdb',
}
type Fixture = {
  dbType: DbType
  dataSourceId: number
  connectionName: string
  databaseName: string
  schemaName?: string
  mysqlPrefix?: string
  mysqlParentUniqueIndex?: string
  mysqlForeignKeyName?: string
  parentTable: string
  childTable: string
  dataDir: string
  db: RealDbTestContext
}

const MYSQL_TEST_DATABASE = 'testdata'
const MYSQL_OWNED_NAME = /^mdb_e2e_[a-z0-9_]+$/

function requireDatabase(dbType: DbType): DatabaseConfig {
  const config = getDatabaseByType(dbType)
  if (!config) throw new Error(`未配置真实 ${dbType} 数据库`)
  if (dbType === 'MySQL' && config.databaseName !== MYSQL_TEST_DATABASE) {
    throw new Error(`MySQL ER 真实测试只允许写入 ${MYSQL_TEST_DATABASE}，实际配置为 ${config.databaseName}`)
  }
  return config
}

function quoteOwnedMysqlIdentifier(prefix: string, name: string): string {
  if (!name.startsWith(`${prefix}_`) || !MYSQL_OWNED_NAME.test(name)) {
    throw new Error(`拒绝操作非本轮 MySQL ER 对象：${name}`)
  }
  return `\`${name}\``
}

function sqlLiteral(value: string): string {
  return `'${value.replace(/'/g, "''")}'`
}

async function createDataSource(request: APIRequestContext, config: DatabaseConfig, name: string, sqliteFile?: string) {
  return apiCreateDataSource(request, sqliteFile ? {
    name, dbType: 'SQLite', host: '', port: 0, databaseName: sqliteFile,
    username: '', password: '', driverClass: 'org.sqlite.JDBC',
    url: `jdbc:sqlite:${sqliteFile.replace(/\\/g, '/')}`,
  } : {
    name, dbType: config.dbType, host: config.host, port: config.port,
    databaseName: config.databaseName, username: config.username, password: config.password,
    url: config.url, driverClass: config.driverClass, properties: config.properties,
  })
}

async function createFixture(request: APIRequestContext, dbType: DbType): Promise<Fixture> {
  const config = requireDatabase(dbType)
  const runId = createRunId()
  const suffix = runId.replace(/[^a-zA-Z0-9]/g, '').slice(-9).toLowerCase()
  const mysqlPrefix = `mdb_e2e_${runId.toLowerCase()}`
  const mysqlParentUniqueIndex = `${mysqlPrefix}_uk_parent_code`
  const mysqlForeignKeyName = `${mysqlPrefix}_fk_child_parent`
  // Oracle 元数据一律大写回传，表名直接建成大写，断言口径才一致
  const up = (name: string) => (dbType === 'Oracle' ? name.toUpperCase() : name)
  const parentTable = up(dbType === 'MySQL' ? `${mysqlPrefix}_er_parent` : `er_parent_${suffix}`)
  const childTable = up(dbType === 'MySQL' ? `${mysqlPrefix}_er_child` : `er_child_${suffix}`)
  // PG/SQLServer 是 CATALOG_THEN_SCHEMA，建独立 schema 隔离；Oracle 的库节点本身就是 schema。
  const schemaName = dbType === 'PostgreSQL' || dbType === 'SQLServer' ? `e2e_er_${suffix}` : undefined
  const connectionName = `E2E-ER-${dbType}-${runId}`
  const dataDir = path.resolve(process.cwd(), '..', '.data', `er-e2e-${dbType.toLowerCase()}-${suffix}`)
  const sqliteFile = dbType === 'SQLite' ? path.join(dataDir, 'er.db') : undefined
  await fs.mkdir(dataDir, { recursive: true })
  const dataSourceId = await createDataSource(request, config, connectionName, sqliteFile)
  const databaseName = dbType === 'SQLite' ? 'main' : (DB_NODE[dbType] ?? config.databaseName)
  const db = new RealDbTestContext(request, { dataSourceId, databaseName, dbType })
  const fixture: Fixture = {
    dbType,
    dataSourceId,
    connectionName,
    databaseName,
    schemaName,
    mysqlPrefix: dbType === 'MySQL' ? mysqlPrefix : undefined,
    mysqlParentUniqueIndex: dbType === 'MySQL' ? mysqlParentUniqueIndex : undefined,
    mysqlForeignKeyName: dbType === 'MySQL' ? mysqlForeignKeyName : undefined,
    parentTable,
    childTable,
    dataDir,
    db,
  }
  // Oracle 的 schema 就是库节点自己
  const schemaOf = schemaName ?? databaseName
  try {
    if (dbType === 'PostgreSQL') {
      await db.execute(`CREATE SCHEMA "${schemaName}"`)
      db.switchContext({ schemaName })
      await db.execute(`CREATE TABLE "${schemaName}"."${parentTable}" (id BIGINT PRIMARY KEY, code VARCHAR(40) NOT NULL UNIQUE)`)
      await db.execute(`CREATE TABLE "${schemaName}"."${childTable}" (id BIGINT PRIMARY KEY, parent_id BIGINT NOT NULL, note VARCHAR(80), CONSTRAINT "fk_${suffix}" FOREIGN KEY (parent_id) REFERENCES "${schemaName}"."${parentTable}" (id))`)
    } else if (dbType === 'MySQL') {
      const parent = quoteOwnedMysqlIdentifier(mysqlPrefix, parentTable)
      const child = quoteOwnedMysqlIdentifier(mysqlPrefix, childTable)
      const parentUniqueIndex = quoteOwnedMysqlIdentifier(mysqlPrefix, mysqlParentUniqueIndex)
      const childForeignKey = quoteOwnedMysqlIdentifier(mysqlPrefix, mysqlForeignKeyName)
      await db.execute(`CREATE TABLE ${parent} (id BIGINT PRIMARY KEY, code VARCHAR(40) NOT NULL, UNIQUE KEY ${parentUniqueIndex} (code)) ENGINE=InnoDB`)
      await db.execute(`CREATE TABLE ${child} (id BIGINT PRIMARY KEY, parent_id BIGINT NOT NULL, note VARCHAR(80), CONSTRAINT ${childForeignKey} FOREIGN KEY (parent_id) REFERENCES ${parent} (id)) ENGINE=InnoDB`)
    } else if (dbType === 'Oracle') {
      // 库节点就是 schema，直接建在 MAGIC_TEST 下。列名加引号保持小写，
      // 断言里的 [data-column-name="id"] / "parent_id" 才对得上。
      await db.execute(`CREATE TABLE "${schemaOf}"."${parentTable}" ("id" NUMBER(19) PRIMARY KEY, "code" VARCHAR2(40) NOT NULL UNIQUE)`)
      await db.execute(`CREATE TABLE "${schemaOf}"."${childTable}" ("id" NUMBER(19) PRIMARY KEY, "parent_id" NUMBER(19) NOT NULL, "note" VARCHAR2(80), CONSTRAINT "FK_${suffix.toUpperCase()}" FOREIGN KEY ("parent_id") REFERENCES "${schemaOf}"."${parentTable}" ("id"))`)
    } else if (dbType === 'SQLServer') {
      await db.execute(`CREATE SCHEMA [${schemaName}]`)
      // 和 PG 一样把上下文收敛到夹具 schema，否则整库所有 schema 的表都会进选择器。
      db.switchContext({ schemaName })
      await db.execute(`CREATE TABLE [${schemaName}].[${parentTable}] (id BIGINT NOT NULL PRIMARY KEY, code NVARCHAR(40) NOT NULL UNIQUE)`)
      await db.execute(`CREATE TABLE [${schemaName}].[${childTable}] (id BIGINT NOT NULL PRIMARY KEY, parent_id BIGINT NOT NULL, note NVARCHAR(80), CONSTRAINT [fk_${suffix}] FOREIGN KEY (parent_id) REFERENCES [${schemaName}].[${parentTable}] (id))`)
    } else {
      await db.execute('PRAGMA foreign_keys = ON')
      await db.execute(`CREATE TABLE "${parentTable}" (id INTEGER PRIMARY KEY, code TEXT NOT NULL UNIQUE)`)
      await db.execute(`CREATE TABLE "${childTable}" (id INTEGER PRIMARY KEY, parent_id INTEGER NOT NULL, note TEXT, FOREIGN KEY (parent_id) REFERENCES "${parentTable}" (id))`)
    }
    await apiEvictMetadataCache(request, dataSourceId)
    return fixture
  } catch (error) {
    const cleanupFailures = await cleanupFixture(request, fixture)
    rethrowWithCleanupFailures('real ER fixture setup', error, cleanupFailures)
  }
}

type ReverseTableDetail = {
  columns?: Array<{ columnName: string; primaryKey?: boolean }>
  foreignKeys?: Array<{ columnName: string; referencedTableName: string; referencedColumnName: string }>
}

async function assertFixtureMetadata(fixture: Fixture): Promise<void> {
  await fixture.db.refreshMetadata()
  const tableNames = (await fixture.db.tables()).map(String)
  expect(tableNames).toContain(fixture.parentTable)
  expect(tableNames).toContain(fixture.childTable)
  if (fixture.dbType === 'SQLite') {
    expect([...tableNames].sort(), 'SQLite ER 夹具文件应只包含本用例创建的两张表')
      .toEqual([fixture.parentTable, fixture.childTable].sort())
  }

  const parentDetail = await fixture.db.tableDetail(fixture.parentTable) as ReverseTableDetail
  const childDetail = await fixture.db.tableDetail(fixture.childTable) as ReverseTableDetail
  expect(parentDetail.columns?.map(column => column.columnName.toLowerCase())).toEqual(['id', 'code'])
  expect(childDetail.columns?.map(column => column.columnName.toLowerCase())).toEqual(['id', 'parent_id', 'note'])
  expect(parentDetail.columns?.find(column => column.columnName.toLowerCase() === 'id')?.primaryKey).toBe(true)
  expect(childDetail.foreignKeys?.some(foreignKey =>
    foreignKey.columnName.toLowerCase() === 'parent_id'
    && foreignKey.referencedTableName.toLowerCase() === fixture.parentTable.toLowerCase()
    && foreignKey.referencedColumnName.toLowerCase() === 'id'
  ), 'ER 夹具 metadata 应包含 child.parent_id → parent.id 外键').toBe(true)
}

async function assertMysqlErObjectsAbsent(
  request: APIRequestContext,
  fixture: Fixture,
  tableNames: string[],
  relatedObjectNames: string[],
): Promise<void> {
  const prefix = fixture.mysqlPrefix
  if (!prefix || fixture.databaseName !== MYSQL_TEST_DATABASE) {
    throw new Error(`拒绝在非 ${MYSQL_TEST_DATABASE} MySQL 上核验 ER 清理`)
  }
  for (const name of [...tableNames, ...relatedObjectNames]) quoteOwnedMysqlIdentifier(prefix, name)

  const residualCount = Number(await fixture.db.scalar(
    `SELECT (`
    + `SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = ${sqlLiteral(fixture.databaseName)}`
    + ` AND table_name IN (${tableNames.map(sqlLiteral).join(', ')})`
    + `) + (`
    + `SELECT COUNT(*) FROM information_schema.statistics WHERE table_schema = ${sqlLiteral(fixture.databaseName)}`
    + ` AND index_name IN (${relatedObjectNames.map(sqlLiteral).join(', ')})`
    + `) + (`
    + `SELECT COUNT(*) FROM information_schema.table_constraints WHERE constraint_schema = ${sqlLiteral(fixture.databaseName)}`
    + ` AND constraint_name IN (${relatedObjectNames.map(sqlLiteral).join(', ')})`
    + `) AS residual_count`,
  ))
  if (residualCount !== 0) throw new Error(`information_schema 仍有 ${residualCount} 个本轮 ER 对象`)

  await apiEvictMetadataCache(request, fixture.dataSourceId)
  const remaining = (await fixture.db.tables()).map(String)
  const leaked = tableNames.filter(name => remaining.includes(name))
  if (leaked.length) throw new Error(`metadata 仍返回本轮 ER 表: ${leaked.join(', ')}`)
}

async function cleanupFixture(request: APIRequestContext, fixture: Fixture | undefined): Promise<string[]> {
  if (!fixture) return []
  const failures: string[] = []
  const attempt = async (label: string, action: () => Promise<void>) => {
    try {
      await action()
    } catch (error) {
      failures.push(`${label}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  let originalSafety: { guardEnabled: boolean; readOnlyDefault: boolean } | undefined
  await attempt('disable SQL safety for cleanup', async () => {
    originalSafety = await apiGetSqlSafety(request)
    if (originalSafety.guardEnabled) {
      await apiUpdateSqlSafety(request, { ...originalSafety, guardEnabled: false })
    }
  })

  try {
    if (fixture.dbType === 'PostgreSQL') {
      await attempt('drop PostgreSQL schema', async () => {
        fixture.db.switchContext({ schemaName: undefined })
        await fixture.db.execute(`DROP SCHEMA IF EXISTS "${fixture.schemaName}" CASCADE`)
      })
      await attempt('verify PostgreSQL schema cleanup', async () => {
        const count = Number(await fixture.db.scalar(
          `SELECT COUNT(*) AS schema_count FROM information_schema.schemata WHERE schema_name = '${fixture.schemaName}'`,
        ))
        if (count !== 0) throw new Error(`schema still exists: ${fixture.schemaName}`)
      })
    } else if (fixture.dbType === 'SQLServer') {
      // SQLServer 的 DROP SCHEMA 要求 schema 已空，先按依赖顺序删表。
      await attempt('drop SQLServer tables', async () => {
        await fixture.db.execute(`DROP TABLE IF EXISTS [${fixture.schemaName}].[${fixture.childTable}]`)
        await fixture.db.execute(`DROP TABLE IF EXISTS [${fixture.schemaName}].[${fixture.parentTable}]`)
      })
      await attempt('drop SQLServer schema', () => fixture.db.execute(`DROP SCHEMA IF EXISTS [${fixture.schemaName}]`))
      await attempt('verify SQLServer schema cleanup', async () => {
        const count = Number(await fixture.db.scalar(
          `SELECT COUNT(*) AS schema_count FROM sys.schemas WHERE name = '${fixture.schemaName}'`,
        ))
        if (count !== 0) throw new Error(`schema still exists: ${fixture.schemaName}`)
      })
    } else if (fixture.dbType === 'Oracle') {
      // Oracle 不认 DROP TABLE IF EXISTS，只容忍「对象本来就不在」。
      const dropOracle = async (table: string) => {
        try {
          await fixture.db.execute(`DROP TABLE "${fixture.databaseName}"."${table}" CASCADE CONSTRAINTS`)
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error)
          if (!/ORA-00942|不存在|does not exist/i.test(message)) throw error
        }
      }
      await attempt('drop Oracle child table', () => dropOracle(fixture.childTable))
      await attempt('drop Oracle parent table', () => dropOracle(fixture.parentTable))
      await attempt('verify Oracle table cleanup', async () => {
        const count = Number(await fixture.db.scalar(
          `SELECT COUNT(*) AS c FROM ALL_TABLES WHERE OWNER = '${fixture.databaseName}'`
          + ` AND TABLE_NAME IN ('${fixture.parentTable}', '${fixture.childTable}')`,
        ))
        if (count !== 0) throw new Error(`tables still exist in ${fixture.databaseName}`)
      })
    } else if (fixture.dbType === 'MySQL') {
      const prefix = fixture.mysqlPrefix
      if (!prefix) {
        failures.push('drop MySQL ER fixture tables: missing owned object prefix')
      } else {
        for (const tableName of [fixture.parentTable, fixture.childTable].reverse()) {
          await attempt(`drop MySQL ER fixture table ${tableName}`, () => fixture.db.execute(
            `DROP TABLE IF EXISTS ${quoteOwnedMysqlIdentifier(prefix, tableName)}`,
          ))
        }
      }
      await attempt('verify MySQL ER fixture cleanup', () => assertMysqlErObjectsAbsent(
        request,
        fixture,
        [fixture.parentTable, fixture.childTable],
        [fixture.mysqlParentUniqueIndex!, fixture.mysqlForeignKeyName!],
      ))
    } else {
      await attempt('drop child table', () => fixture.db.execute(`DROP TABLE IF EXISTS "${fixture.childTable}"`))
      await attempt('drop parent table', () => fixture.db.execute(`DROP TABLE IF EXISTS "${fixture.parentTable}"`))
      await attempt('verify table cleanup', async () => {
        await apiEvictMetadataCache(request, fixture.dataSourceId)
        const remaining = (await fixture.db.tables()).map(String)
        const leaked = [fixture.childTable, fixture.parentTable].filter(name => remaining.includes(name))
        if (leaked.length) throw new Error(`tables still exist: ${leaked.join(', ')}`)
      })
    }
  } finally {
    if (originalSafety) {
      await attempt('restore SQL safety after cleanup', () => apiUpdateSqlSafety(request, originalSafety!))
    }
  }

  await attempt('evict metadata', () => apiEvictMetadataCache(request, fixture.dataSourceId))
  await attempt('delete datasource', () => apiDeleteDataSource(request, fixture.dataSourceId))
  if (fixture.dbType === 'MySQL') {
    await attempt('verify MySQL datasource cleanup', async () => {
      const leaked = (await apiGetDataSourceList(request)).find(dataSource => dataSource.id === fixture.dataSourceId)
      if (leaked) throw new Error(`data source still exists: ${fixture.dataSourceId}/${fixture.connectionName}`)
    })
  }
  await attempt('remove data dir', () => fs.rm(fixture.dataDir, { recursive: true, force: true }))
  return failures
}

function scopeTarget(fixture: Fixture): { connection: ObjectTreeNodeTarget; database: ObjectTreeNodeTarget; schema?: ObjectTreeNodeTarget; scope: ObjectTreeNodeTarget } {
  const connection: ObjectTreeNodeTarget = { type: 'connection', name: fixture.connectionName }
  const database: ObjectTreeNodeTarget = { type: 'database', name: fixture.databaseName, parentNames: [fixture.connectionName] }
  const schema = fixture.schemaName ? { type: 'schema' as const, name: fixture.schemaName, parentNames: [fixture.connectionName, fixture.databaseName] } : undefined
  return { connection, database, schema, scope: schema || database }
}

async function selectTables(page: Page, dialog: ReturnType<Page['locator']>, names: string[]) {
  const selector = dialog.locator('.er-table-selector')
  for (const name of names) {
    await selector.click()
    const input = selector.locator('input').first()
    await input.fill(name)
    const option = page.locator('.el-select-dropdown:visible .el-select-dropdown__item').filter({ hasText: new RegExp(`^${name}$`) }).first()
    await expect(option).toBeVisible({ timeout: 10_000 })
    await option.click()
  }
  await page.keyboard.press('Escape')
}

type TableDetailResponseEnvelope = {
  code?: number
  message?: string
  data?: ReverseTableDetail
}

function waitForFixtureTableDetails(page: Page, fixture: Fixture, tableNames: string[]): Array<Promise<APIResponse>> {
  return tableNames.map(tableName => page.waitForResponse(response => {
    const url = new URL(response.url())
    return url.pathname === '/api/metadata/table-detail'
      && response.request().method() === 'GET'
      && url.searchParams.get('dataSourceId') === String(fixture.dataSourceId)
      && url.searchParams.get('tableName') === tableName
  }, { timeout: 90_000 }))
}

async function assertTableDetailResponse(response: APIResponse, fixture: Fixture, tableName: string): Promise<void> {
  let body: TableDetailResponseEnvelope
  try {
    body = await response.json() as TableDetailResponseEnvelope
  } catch (error) {
    throw new Error(`ER table-detail 返回非 JSON：HTTP ${response.status()} ${response.url()} ${error instanceof Error ? error.message : String(error)}`)
  }
  expect(response.ok(), `ER table-detail HTTP 失败：${response.status()} ${response.url()} body=${JSON.stringify(body)}`).toBe(true)
  expect(body.code, `ER table-detail 业务失败：${JSON.stringify(body)}`).toBe(200)
  expect(body.data, `ER table-detail 缺少 data：${JSON.stringify(body)}`).toBeDefined()

  const expectedColumns = tableName === fixture.parentTable ? ['id', 'code'] : ['id', 'parent_id', 'note']
  expect(body.data?.columns?.map(column => column.columnName.toLowerCase())).toEqual(expectedColumns)
  if (tableName === fixture.childTable) {
    expect(body.data?.foreignKeys?.some(foreignKey =>
      foreignKey.columnName.toLowerCase() === 'parent_id'
      && foreignKey.referencedTableName.toLowerCase() === fixture.parentTable.toLowerCase()
      && foreignKey.referencedColumnName.toLowerCase() === 'id'
    ), `ER table-detail 响应应返回 ${fixture.childTable}.parent_id → ${fixture.parentTable}.id`).toBe(true)
  }
}

for (const dbType of ['SQLite', 'MySQL', 'PostgreSQL', 'Oracle', 'SQLServer'] as const) {
  test.describe(`T7 ER 真实逆向 - ${dbType}`, () => {
    test('对象树上下文加载节点、PK/FK、索引和 parent→child 关系', async ({ page, request }) => {
      test.setTimeout(240_000)
      let fixture: Fixture | undefined
      let cleanupFailures: string[] = []
      try {
        fixture = await createFixture(request, dbType)
        if (dbType === 'SQLite') await assertFixtureMetadata(fixture)
        await page.addInitScript(() => {
          sessionStorage.setItem('session.localUnlocked', '1')
          localStorage.setItem('workbench.aiPanelCollapsed', 'true')
          localStorage.setItem('workbench.outputPanelCollapsed', 'true')
        })
        await page.goto(`/workspace?connectionId=${fixture.dataSourceId}`)
        const targets = scopeTarget(fixture)
        await expandTreeNode(page, targets.connection)
        await expandTreeNode(page, targets.database)
        if (targets.schema) await expandTreeNode(page, targets.schema)
        await expect(treeNode(page, targets.scope)).toBeVisible({ timeout: 20_000 })

        const sqliteAutoResponses = dbType === 'SQLite'
          ? waitForFixtureTableDetails(page, fixture, [fixture.parentTable, fixture.childTable])
          : undefined
        await openTreeContextMenu(page, targets.scope)
        await clickContextMenuPath(page, ['ER 建模…'])

        const dialog = page.locator('.er-modeling-dialog').last()
        await expect(dialog).toBeVisible({ timeout: 20_000 })
        const loading = dialog.locator('.er-loading')
        if (dbType === 'SQLite') {
          const responses = await Promise.all(sqliteAutoResponses!)
          await Promise.all(responses.map((response, index) =>
            assertTableDetailResponse(response, fixture!, [fixture!.parentTable, fixture!.childTable][index])))
        } else {
          if (await loading.isVisible().catch(() => false)) await expect(loading).toBeHidden({ timeout: 90_000 })
          await selectTables(page, dialog, [fixture.parentTable, fixture.childTable])
          const tableDetailResponses = [fixture.parentTable, fixture.childTable].map(tableName =>
            page.waitForResponse(response => {
              if (!response.url().includes('/metadata/table-detail')) return false
              return new URL(response.url()).searchParams.get('tableName') === tableName
            }, { timeout: 90_000 })
          )
          await dialog.getByRole('button', { name: '只加载选中表' }).click()
          for (const response of await Promise.all(tableDetailResponses)) {
            expect(response.ok(), `Table detail request failed: ${response.status()} ${response.url()}`).toBe(true)
          }
        }
        await expect(dialog.locator('.er-info')).toContainText('2 张表 / 1 个关系', { timeout: 90_000 })
        await expect(loading).toBeHidden()
        await expect(dialog.locator('.er-load-failures')).toHaveCount(0)

        const parent = dialog.locator(`[data-table-name="${fixture.parentTable}"]`)
        const child = dialog.locator(`[data-table-name="${fixture.childTable}"]`)
        await expect(parent).toBeVisible()
        await expect(child).toBeVisible()
        await expect(parent.locator('[data-column-name]')).toHaveCount(2)
        await expect(child.locator('[data-column-name]')).toHaveCount(3)
        await expect(parent.locator('[data-column-name="id"] .er-col-badge')).toHaveText('PK')
        await expect(child.locator('[data-column-name="parent_id"] .er-col-badge')).toHaveText('FK')

        const relation = dialog.locator('[data-testid="er-relation-list"] .er-relation-item')
        await expect(relation).toHaveCount(1)
        await expect(relation).toHaveAttribute('data-source-table', fixture.parentTable)
        await expect(relation).toHaveAttribute('data-target-table', fixture.childTable)
        await expect(relation).toContainText(`${fixture.parentTable}.id`)
        await expect(relation).toContainText(`${fixture.childTable}.parent_id`)

        await parent.click()
        await expect(dialog.locator('[data-testid="er-indexes"]')).toBeVisible()
        const parentBox = await parent.boundingBox()
        const childBox = await child.boundingBox()
        expect(parentBox).not.toBeNull()
        expect(childBox).not.toBeNull()
        expect(parentBox!.x !== childBox!.x || parentBox!.y !== childBox!.y).toBe(true)
      } finally {
        cleanupFailures = await cleanupFixture(request, fixture)
      }
      expect(cleanupFailures, `ER \u771f\u5b9e\u6d4b\u8bd5\u6e05\u7406\u5931\u8d25:\n${cleanupFailures.join('\n')}`).toEqual([])
    })
  })
}


async function openFixtureEr(page: Page, fixture: Fixture) {
  await page.goto(`/workspace?connectionId=${fixture.dataSourceId}`)
  const targets = scopeTarget(fixture)
  await expandTreeNode(page, targets.connection)
  await expandTreeNode(page, targets.database)
  if (targets.schema) await expandTreeNode(page, targets.schema)
  await expect(treeNode(page, targets.scope)).toBeVisible({ timeout: 20_000 })
  await openTreeContextMenu(page, targets.scope)
  await clickContextMenuPath(page, ['ER 建模…'])
  const dialog = page.locator('.er-modeling-dialog').last()
  await expect(dialog).toBeVisible({ timeout: 20_000 })
  const loading = dialog.locator('.er-loading')
  if (await loading.isVisible().catch(() => false)) await expect(loading).toBeHidden({ timeout: 90_000 })
  return dialog
}

async function loadFixtureTables(page: Page, dialog: ReturnType<Page['locator']>, fixture: Fixture) {
  await selectTables(page, dialog, [fixture.parentTable, fixture.childTable])
  const responses = [fixture.parentTable, fixture.childTable].map(tableName => page.waitForResponse(response => {
    if (!response.url().includes('/metadata/table-detail')) return false
    return new URL(response.url()).searchParams.get('tableName') === tableName
  }, { timeout: 90_000 }))
  await dialog.getByRole('button', { name: '只加载选中表' }).click()
  for (const response of await Promise.all(responses)) expect(response.ok()).toBe(true)
  await expect(dialog.locator('.er-info')).toContainText('2 张表 / 1 个关系', { timeout: 90_000 })
}

async function chooseSelectOption(page: Page, select: ReturnType<Page['locator']>, label: string) {
  await select.click()
  const option = page.locator('.el-select-dropdown:visible .el-select-dropdown__item').filter({ hasText: new RegExp(`^${label}$`) }).first()
  await expect(option).toBeVisible({ timeout: 10_000 })
  await option.click()
}

async function downloadModelJson(page: Page, dialog: ReturnType<Page['locator']>) {
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    dialog.getByTestId('er-export-json').click(),
  ])
  const downloadPath = await download.path()
  expect(downloadPath).not.toBeNull()
  return JSON.parse(await fs.readFile(downloadPath!, 'utf8')) as {
    name: string
    tables: Array<{ id: string; name: string; columns: Array<{ name: string }> }>
    relations: unknown[]
    nodePositions: Record<string, { x: number; y: number }>
    viewport: { x: number; y: number; zoom: number }
  }
}

test.describe('T8 ER 模型持久化与 JSON 往返', () => {
  test('真实模型保存、重开、删除、导入及数据源隔离', async ({ page, request }) => {
    test.setTimeout(300_000)
    let primary: Fixture | undefined
    let isolated: Fixture | undefined
    let cleanupFailures: string[] = []
    try {
      primary = await createFixture(request, 'SQLite')
      isolated = await createFixture(request, 'SQLite')
      await page.addInitScript(() => {
        sessionStorage.setItem('session.localUnlocked', '1')
        localStorage.setItem('workbench.aiPanelCollapsed', 'true')
        localStorage.setItem('workbench.outputPanelCollapsed', 'true')
      })
      let dialog = await openFixtureEr(page, primary)
      await loadFixtureTables(page, dialog, primary)

      const customTable = `er_model_${createRunId().replace(/[^a-zA-Z0-9]/g, '').slice(-8).toLowerCase()}`
      await dialog.getByRole('button', { name: '添加表' }).click()
      await dialog.locator('.er-props input[placeholder="表名"]').fill(customTable)
      await dialog.getByRole('button', { name: '添加列' }).click()
      let editForm = dialog.locator('.col-edit')
      await editForm.locator('.el-form-item').nth(0).locator('input').fill('id')
      await editForm.locator('.el-form-item').nth(1).locator('input').fill('INTEGER')
      await editForm.locator('.el-form-item').filter({ hasText: '主键' }).locator('.el-switch').click()
      await dialog.getByRole('button', { name: '添加列' }).click()
      editForm = dialog.locator('.col-edit')
      await editForm.locator('.el-form-item').nth(0).locator('input').fill('parent_id')
      await editForm.locator('.el-form-item').nth(1).locator('input').fill('INTEGER')

      await dialog.getByRole('button', { name: '添加关系' }).click()
      const relationDialog = page.getByRole('dialog', { name: '添加关系' })
      await expect(relationDialog).toBeVisible()
      const relationItems = relationDialog.locator('.el-form-item')
      await chooseSelectOption(page, relationItems.nth(0).locator('.el-select'), primary.parentTable)
      await chooseSelectOption(page, relationItems.nth(1).locator('.el-select'), 'id')
      await chooseSelectOption(page, relationItems.nth(2).locator('.el-select'), customTable)
      await chooseSelectOption(page, relationItems.nth(3).locator('.el-select'), 'parent_id')
      await relationDialog.getByRole('button', { name: '确定' }).click()
      await expect(dialog.locator('.er-info')).toContainText('3 张表 / 2 个关系')

      const customNode = dialog.locator(`[data-table-name="${customTable}"]`)
      await expect(customNode).toBeVisible()
      const draggableNode = customNode.locator('xpath=ancestor::*[contains(@class,"vue-flow__node")][1]')
      const beforeBox = await draggableNode.boundingBox()
      const headerBox = await customNode.locator('.er-node-header').boundingBox()
      const nodeId = await draggableNode.getAttribute('data-id')
      expect(beforeBox).not.toBeNull()
      expect(headerBox).not.toBeNull()
      expect(nodeId).toBeTruthy()
      const dragStart = { x: headerBox!.x + headerBox!.width / 2, y: headerBox!.y + headerBox!.height / 2 }
      await expect.poll(async () => page.evaluate(({ x, y }) => {
        return document.elementFromPoint(x, y)?.closest('.vue-flow__node')?.getAttribute('data-id') ?? null
      }, dragStart)).toBe(nodeId)
      await page.mouse.move(dragStart.x, dragStart.y)
      await page.mouse.down()
      await page.mouse.move(dragStart.x + 160, dragStart.y + 80, { steps: 12 })
      await page.mouse.up()
      await expect.poll(async () => (await draggableNode.boundingBox())?.x).not.toBe(beforeBox!.x)
      const transformationPane = dialog.locator('.vue-flow__transformationpane')
      const transformBeforeZoom = await transformationPane.evaluate(element => getComputedStyle(element).transform)
      await dialog.locator('.vue-flow__controls-zoomin').click()
      await expect.poll(
        () => transformationPane.evaluate(element => getComputedStyle(element).transform),
        { message: '缩放控件应真实更新 Vue Flow viewport' },
      ).not.toBe(transformBeforeZoom)

      const modelName = `持久化模型-${createRunId()}`
      await dialog.getByTestId('er-save-as-model').click()
      const prompt = page.locator('.el-message-box')
      await expect(prompt).toBeVisible()
      await prompt.locator('input').fill(modelName)
      await prompt.getByRole('button', { name: '保存' }).click()
      await expect(page.getByText('ER 模型已另存为新模型')).toBeVisible()
      const exported = await downloadModelJson(page, dialog)
      expect(exported.name).toBe(modelName)
      expect(exported.tables.map(table => table.name)).toContain(customTable)
      expect(exported.relations).toHaveLength(2)
      expect(exported.viewport.zoom).not.toBe(0.7)
      const customId = exported.tables.find(table => table.name === customTable)!.id
      expect(exported.nodePositions[customId]).toBeDefined()

      await dialog.locator('.el-dialog__headerbtn').click()
      await expect(dialog).toBeHidden()
      await page.reload()
      dialog = await openFixtureEr(page, primary)
      await expect(dialog.getByTestId('er-model-name')).toHaveValue(modelName)
      await expect(dialog.locator('.er-info')).toContainText('3 张表 / 2 个关系')
      const reopened = await downloadModelJson(page, dialog)
      expect(reopened.nodePositions[customId]).toEqual(exported.nodePositions[customId])
      expect(reopened.viewport).toEqual(exported.viewport)

      await dialog.getByTestId('er-model-list-button').click()
      const listDialog = page.locator('.er-model-list-dialog')
      const row = listDialog.locator('.el-table__row').filter({ hasText: modelName })
      await expect(row).toHaveCount(1)
      await row.getByRole('button', { name: '删除' }).click()
      await page.locator('.el-message-box').getByRole('button', { name: '确定' }).click()
      await expect(row).toHaveCount(0)
      await listDialog.locator('.el-dialog__headerbtn').click()

      const jsonPath = path.join(primary.dataDir, 'round-trip-model.json')
      await fs.writeFile(jsonPath, JSON.stringify(exported), 'utf8')
      await dialog.locator('input[type="file"]').setInputFiles(jsonPath)
      await expect(page.getByText('ER 模型 JSON 已导入')).toBeVisible()
      await expect(dialog.locator('.er-info')).toContainText('3 张表 / 2 个关系')
      const imported = await downloadModelJson(page, dialog)
      expect(imported.tables.map(table => table.name)).toEqual(exported.tables.map(table => table.name))
      expect(imported.relations).toHaveLength(exported.relations.length)

      await dialog.locator('.el-dialog__headerbtn').click()
      dialog = await openFixtureEr(page, isolated)
      await expect(dialog.getByTestId('er-model-name')).toHaveValue('未命名模型')
      await dialog.getByTestId('er-model-list-button').click()
      await expect(page.locator('.er-model-list-dialog [data-testid="er-saved-models"] .el-table__row')).toHaveCount(0)
    } finally {
      cleanupFailures.push(...await cleanupFixture(request, isolated))
      cleanupFailures.push(...await cleanupFixture(request, primary))
    }
    expect(cleanupFailures, `T8 真实测试清理失败:\n${cleanupFailures.join('\n')}`).toEqual([])
  })
})


type ForwardTableDetail = {
  columns?: Array<{ columnName: string; dataType: string; columnSize?: number | null; nullable?: boolean; defaultValue?: unknown; primaryKey?: boolean }>
  indices?: Array<{ indexName: string; unique?: boolean; columnNames?: string[] }>
  foreignKeys?: Array<{ columnName: string; referencedTableName: string; referencedColumnName: string }>
}


type SqlExecutionEnvelope = {
  code?: number
  success?: boolean
  message?: string
  data?: {
    success?: boolean
    hasErrors?: boolean
    message?: string
    batchItems?: Array<{ success?: boolean; message?: string }>
  }
}

async function assertSuccessfulSqlExecutionResponse(response: APIResponse): Promise<void> {
  let body: SqlExecutionEnvelope
  try {
    body = await response.json() as SqlExecutionEnvelope
  } catch (error) {
    throw new Error(`Forward-engineering SQL API returned non-JSON: HTTP ${response.status()} ${error instanceof Error ? error.message : String(error)}`)
  }
  expect(response.ok(), `Forward-engineering SQL API HTTP failure: ${response.status()} body=${JSON.stringify(body)}`).toBe(true)
  expect(body.code, `Forward-engineering SQL API business code failure: ${JSON.stringify(body)}`).toBe(200)
  expect(body.success, `Forward-engineering SQL API envelope failure: ${JSON.stringify(body)}`).toBe(true)
  expect(body.data, `Forward-engineering SQL API missing data: ${JSON.stringify(body)}`).toBeDefined()
  expect(body.data?.success, `Forward-engineering SQL execution failed: ${body.data?.message || body.message || JSON.stringify(body)}`).toBe(true)
  expect(body.data?.hasErrors, `Forward-engineering SQL batch reported hasErrors: ${JSON.stringify(body.data)}`).not.toBe(true)
  const failedItems = body.data?.batchItems?.filter(item => item.success !== true) || []
  expect(failedItems, `Forward-engineering SQL has failed batch items: ${JSON.stringify(failedItems)}`).toEqual([])
}

function forwardObjectNames(fixture: Fixture, parentTable: string, childTable: string) {
  if (fixture.dbType === 'MySQL') {
    const prefix = fixture.mysqlPrefix
    if (!prefix) throw new Error('MySQL ER fixture missing owned object prefix')
    return {
      parentIndex: `${prefix}_uk_forward_code`,
      childIndex: `${prefix}_idx_forward_parent`,
      foreignKey: `${prefix}_fk_forward_child_parent`,
    }
  }
  return {
    parentIndex: 'uk_' + parentTable + '_code',
    childIndex: 'idx_' + childTable + '_parent',
    foreignKey: undefined,
  }
}

function buildForwardModel(fixture: Fixture, parentTable: string, childTable: string) {
  const now = new Date().toISOString()
  const objectNames = forwardObjectNames(fixture, parentTable, childTable)
  return {
    id: 'forward-' + createRunId(),
    name: '正向工程-' + fixture.dbType,
    dataSourceId: fixture.dataSourceId,
    databaseName: fixture.databaseName,
    schemaName: fixture.schemaName,
    dbType: fixture.dbType,
    version: 1,
    createdAt: now,
    updatedAt: now,
    tables: [
      {
        id: 'forward-parent', name: parentTable, fromDb: false,
        columns: [
          { id: 'parent-id', name: 'id', dataType: 'INTEGER', nullable: false, defaultValue: '', comment: '', primaryKey: true, autoIncrement: false, foreignKey: false },
          { id: 'parent-code', name: 'code', dataType: 'VARCHAR(120)', nullable: false, defaultValue: 'seed', comment: '业务编码', primaryKey: false, autoIncrement: false, foreignKey: false },
        ],
        indices: [{ name: objectNames.parentIndex, unique: true, columns: ['code'] }],
      },
      {
        id: 'forward-child', name: childTable, fromDb: false,
        columns: [
          { id: 'child-id', name: 'id', dataType: 'INTEGER', nullable: false, defaultValue: '', comment: '', primaryKey: true, autoIncrement: false, foreignKey: false },
          { id: 'child-parent', name: 'parent_id', dataType: 'INTEGER', nullable: false, defaultValue: '', comment: '', primaryKey: false, autoIncrement: false, foreignKey: true },
          { id: 'child-note', name: 'note', dataType: 'VARCHAR(80)', nullable: true, defaultValue: 'draft', comment: '', primaryKey: false, autoIncrement: false, foreignKey: false },
        ],
        indices: [{ name: objectNames.childIndex, unique: false, columns: ['parent_id'] }],
      },
    ],
    relations: [{
      id: 'forward-relation', sourceTable: 'forward-parent', sourceColumn: 'id', targetTable: 'forward-child', targetColumn: 'parent_id',
      columnMappings: [{ sourceColumn: 'id', targetColumn: 'parent_id' }],
    }],
    nodePositions: { 'forward-parent': { x: 80, y: 100 }, 'forward-child': { x: 520, y: 180 } },
    viewport: { x: 0, y: 0, zoom: 0.8 },
  }
}

async function dropForwardTables(
  request: APIRequestContext,
  fixture: Fixture | undefined,
  tableNames: string[],
  relatedObjectNames: string[],
): Promise<string[]> {
  // PG 的正向表建在夹具 schema 里，cleanupFixture 的 DROP SCHEMA ... CASCADE 一并带走。
  // SQLServer 不行：DROP SCHEMA 要求 schema 已空，必须先在这里删干净。
  if (!fixture || fixture.dbType === 'PostgreSQL' || !tableNames.length) return []
  const failures: string[] = []
  const attempt = async (label: string, action: () => Promise<void>) => {
    try {
      await action()
    } catch (error) {
      failures.push(`${label}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  const quote = (name: string) => {
    if (fixture.dbType === 'MySQL') {
      if (!fixture.mysqlPrefix) throw new Error('MySQL ER fixture missing owned object prefix')
      return quoteOwnedMysqlIdentifier(fixture.mysqlPrefix, name)
    }
    if (fixture.dbType === 'SQLServer') return '[' + fixture.schemaName + '].[' + name + ']'
    if (fixture.dbType === 'Oracle') return '"' + fixture.databaseName + '"."' + name + '"'
    return '"' + name + '"'
  }
  let originalSafety: { guardEnabled: boolean; readOnlyDefault: boolean } | undefined

  await attempt('disable SQL safety for forward cleanup', async () => {
    originalSafety = await apiGetSqlSafety(request)
    if (originalSafety.guardEnabled) {
      await apiUpdateSqlSafety(request, { ...originalSafety, guardEnabled: false })
    }
  })

  try {
    for (const tableName of [...tableNames].reverse()) {
      await attempt(`drop forward table ${tableName}`, async () => {
        if (fixture.dbType !== 'Oracle') {
          await fixture.db.execute(`DROP TABLE IF EXISTS ${quote(tableName)}`)
          return
        }
        // Oracle 不认 IF EXISTS，只容忍「对象本来就不在」
        try {
          await fixture.db.execute(`DROP TABLE ${quote(tableName)} CASCADE CONSTRAINTS`)
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error)
          if (!/ORA-00942|不存在|does not exist/i.test(message)) throw error
        }
      })
    }
    if (fixture.dbType === 'MySQL') {
      await attempt('verify MySQL forward ER cleanup', () => assertMysqlErObjectsAbsent(
        request,
        fixture,
        tableNames,
        relatedObjectNames,
      ))
    } else {
      await attempt('verify forward table cleanup', async () => {
        await apiEvictMetadataCache(request, fixture.dataSourceId)
        const remaining = (await fixture.db.tables()).map(String)
        const leaked = tableNames.filter(name => remaining.includes(name))
        if (leaked.length) throw new Error(`tables still exist: ${leaked.join(', ')}`)
      })
    }
  } finally {
    if (originalSafety) {
      await attempt('restore SQL safety after forward cleanup', () => apiUpdateSqlSafety(request, originalSafety!))
    }
  }
  return failures
}

for (const dbType of ['SQLite', 'MySQL', 'PostgreSQL', 'Oracle', 'SQLServer'] as const) {
  test.describe('T9 ER 正向 DDL 与完整 SVG - ' + dbType, () => {
    test('模型 DDL 下载、真实执行、metadata 回查、再次逆向与非空白 PNG', async ({ page, request }, testInfo) => {
      test.setTimeout(360_000)
      let fixture: Fixture | undefined
      let forwardTables: string[] = []
      let forwardRelatedObjects: string[] = []
      const cleanupFailures: string[] = []
      try {
        fixture = await createFixture(request, dbType)
        const suffix = createRunId().replace(/[^a-zA-Z0-9]/g, '').slice(-8).toLowerCase()
        // Oracle 的标识符走大写规范化（ddlGenerator 对 Oracle 一律 toUpperCase），
        // 建出来的表名/列名/索引名都是大写，期望值必须跟着走同一口径。
        const up = (name: string) => (dbType === 'Oracle' ? name.toUpperCase() : name)
        // Oracle 11g/XE 标识符上限 30 个字符，而夹具会派生出 `uk_<表名>_code` 这种索引名，
        // 所以 Oracle 上用短表名（uk_er_fwd_p_xxxxxxxx_code = 26 字符），其它方言保留可读的长名。
        const shortNames = dbType === 'Oracle'
        const mysqlPrefix = fixture.mysqlPrefix
        if (dbType === 'MySQL' && !mysqlPrefix) throw new Error('MySQL ER fixture missing owned object prefix')
        const forwardParent = up(dbType === 'MySQL'
          ? `${mysqlPrefix}_er_forward_parent`
          : (shortNames ? 'er_fwd_p_' : 'er_forward_parent_') + suffix)
        const forwardChild = up(dbType === 'MySQL'
          ? `${mysqlPrefix}_er_forward_child`
          : (shortNames ? 'er_fwd_c_' : 'er_forward_child_') + suffix)
        const scopedNames = forwardObjectNames(fixture, forwardParent, forwardChild)
        forwardTables = [forwardParent, forwardChild]
        if (dbType === 'MySQL') {
          forwardRelatedObjects = [scopedNames.parentIndex, scopedNames.childIndex, scopedNames.foreignKey!]
          for (const name of [...forwardTables, ...forwardRelatedObjects]) quoteOwnedMysqlIdentifier(mysqlPrefix!, name)
        }
        await page.addInitScript(() => {
          sessionStorage.setItem('session.localUnlocked', '1')
          localStorage.setItem('workbench.aiPanelCollapsed', 'true')
          localStorage.setItem('workbench.outputPanelCollapsed', 'true')
        })
        let dialog = await openFixtureEr(page, fixture)
        const modelPath = path.join(fixture.dataDir, 'forward-model.json')
        await fs.writeFile(modelPath, JSON.stringify(buildForwardModel(fixture, forwardParent, forwardChild)), 'utf8')
        await dialog.locator('input[type="file"]').setInputFiles(modelPath)
        await expect(page.getByText('ER 模型 JSON 已导入')).toBeVisible()
        await expect(dialog.locator('.er-info')).toContainText('2 张表 / 1 个关系')

        await dialog.getByTestId('er-forward-engineering').click()
        const forwardDialog = page.locator('.el-dialog').filter({ has: page.getByTestId('er-forward-summary') }).last()
        await expect(forwardDialog).toBeVisible()
        await expect(forwardDialog.getByTestId('er-forward-summary')).toContainText('2 张新表')
        await expect(forwardDialog.getByTestId('er-forward-summary')).toContainText('1 个外键关系')
        const sqlEditor = forwardDialog.locator(
          'textarea[data-testid="er-forward-sql"], [data-testid="er-forward-sql"] textarea',
        )
        await expect(sqlEditor, 'ER 正向 SQL 必须唯一定位到真实 textarea').toHaveCount(1)
        await expect(sqlEditor).toBeVisible()
        await expect(sqlEditor, 'ER 正向 SQL 实际输入控件必须保持 readonly').toHaveAttribute('readonly', '')
        const previewSql = await sqlEditor.inputValue()
        expect(previewSql.trim(), 'ER 正向工程必须生成非空 SQL').not.toBe('')
        let executionSql = previewSql
        if (dbType === 'MySQL') {
          const generatedForeignKey = /CONSTRAINT\s+`[^`]+`\s+FOREIGN KEY/i
          expect(previewSql).toMatch(generatedForeignKey)
          executionSql = previewSql.replace(
            generatedForeignKey,
            `CONSTRAINT ${quoteOwnedMysqlIdentifier(mysqlPrefix!, scopedNames.foreignKey!)} FOREIGN KEY`,
          )
          expect(executionSql).toContain(scopedNames.parentIndex)
          expect(executionSql).toContain(scopedNames.childIndex)
          expect(executionSql).toContain(scopedNames.foreignKey!)
        }
        expect(previewSql).toContain(forwardParent)
        expect(previewSql).toContain(forwardChild)
        expect(previewSql).toContain('VARCHAR(120)')
        expect(previewSql.indexOf(forwardParent)).toBeLessThan(previewSql.indexOf(forwardChild))

        const ddlPath = testInfo.outputPath(dbType.toLowerCase() + '-er-forward.sql')
        const [ddlDownload] = await Promise.all([
          page.waitForEvent('download'),
          forwardDialog.getByTestId('er-forward-download').click(),
        ])
        await ddlDownload.saveAs(ddlPath)
        const downloadedSql = await validateSqlFile(ddlPath, [forwardParent, forwardChild, 'VARCHAR(120)'])
        expect(downloadedSql).toBe(previewSql)
        await testInfo.attach(dbType + ' ER forward DDL', { path: ddlPath, contentType: 'application/sql' })

        if (dbType === 'MySQL') {
          await fixture.db.execute(executionSql)
        } else {
          const executeResponse = page.waitForResponse(response =>
            response.url().includes('/api/sql/execute') && response.request().method() === 'POST',
            { timeout: 120_000 },
          )
          await forwardDialog.getByTestId('er-forward-execute').click()
          const response = await executeResponse
          await assertSuccessfulSqlExecutionResponse(response)
          await expect(page.getByText(/正向工程执行成功，已通过 metadata 验证 2 张表/)).toBeVisible({ timeout: 120_000 })
        }

        await fixture.db.refreshMetadata()
        const tableNames = await fixture.db.tables()
        expect(tableNames).toContain(forwardParent)
        expect(tableNames).toContain(forwardChild)
        const parentDetail = await fixture.db.tableDetail(forwardParent) as ForwardTableDetail
        const childDetail = await fixture.db.tableDetail(forwardChild) as ForwardTableDetail
        const codeColumn = parentDetail.columns?.find(column => column.columnName.toLowerCase() === 'code')
        const noteColumn = childDetail.columns?.find(column => column.columnName.toLowerCase() === 'note')
        expect(codeColumn?.dataType.toUpperCase()).toContain('VARCHAR')
        expect(Number(codeColumn?.columnSize)).toBe(120)
        expect(codeColumn?.nullable).toBe(false)
        expect(String(noteColumn?.defaultValue || '').toLowerCase()).toContain('draft')
        // Oracle 会把索引名整体大写，比较统一降为小写口径
        const sameName = (left: string | undefined, right: string) => (left || '').toLowerCase() === right.toLowerCase()
        expect(parentDetail.indices?.some(index => sameName(index.indexName, scopedNames.parentIndex) && Boolean(index.unique))).toBe(true)
        expect(childDetail.indices?.some(index => sameName(index.indexName, scopedNames.childIndex))).toBe(true)
        expect(childDetail.foreignKeys?.some(foreignKey =>
          foreignKey.columnName.toLowerCase() === 'parent_id' &&
          foreignKey.referencedTableName.toLowerCase() === forwardParent.toLowerCase() &&
          foreignKey.referencedColumnName.toLowerCase() === 'id'
        )).toBe(true)

        if (dbType === 'MySQL') {
          await expect(forwardDialog.getByText('正向工程 · DDL 预览', { exact: true })).toBeVisible()
          await forwardDialog.locator('.el-dialog__headerbtn').click()
          await expect(forwardDialog, 'MySQL 正向工程 DDL 预览对话框必须先关闭').toBeHidden()
        }
        await dialog.locator('.el-dialog__headerbtn').click()
        dialog = await openFixtureEr(page, fixture)
        await selectTables(page, dialog, [forwardParent, forwardChild])
        const reverseResponses = [forwardParent, forwardChild].map(tableName => page.waitForResponse(candidate => {
          if (!candidate.url().includes('/metadata/table-detail')) return false
          return new URL(candidate.url()).searchParams.get('tableName') === tableName
        }, { timeout: 90_000 }))
        await dialog.getByRole('button', { name: '只加载选中表' }).click()
        for (const reverseResponse of await Promise.all(reverseResponses)) expect(reverseResponse.ok()).toBe(true)
        await expect(dialog.locator('.er-info')).toContainText('2 张表 / 1 个关系', { timeout: 90_000 })
        await expect(dialog.locator('[data-table-name="' + forwardParent + '"] [data-column-name="' + up('code') + '"]')).toBeVisible()
        await expect(dialog.locator('[data-table-name="' + forwardChild + '"] [data-column-name="' + up('parent_id') + '"] .er-col-badge')).toHaveText('FK')

        const svgPath = testInfo.outputPath(dbType.toLowerCase() + '-er-model.svg')
        const [svgDownload] = await Promise.all([
          page.waitForEvent('download'),
          dialog.getByTestId('er-export-svg').click(),
        ])
        await svgDownload.saveAs(svgPath)
        const svgDocument = await parseSvgFile(svgPath)
        const svgRoot = svgDocument.documentElement
        expect(Number(svgRoot.getAttribute('width'))).toBeGreaterThan(0)
        expect(Number(svgRoot.getAttribute('height'))).toBeGreaterThan(0)
        expect(svgRoot.getAttribute('viewBox')).toMatch(/^0 0 \d+ \d+$/)
        expect(svgRoot.textContent).toContain(forwardParent)
        expect(svgRoot.textContent).toContain(forwardChild)
        expect(svgRoot.getElementsByTagName('path').length).toBeGreaterThanOrEqual(2)
        await testInfo.attach(dbType + ' ER SVG', { path: svgPath, contentType: 'image/svg+xml' })

        const pngPath = testInfo.outputPath(dbType.toLowerCase() + '-er-model.png')
        const png = await renderSvgToPng(page, svgPath, pngPath)
        expect(png.length).toBeGreaterThan(100)
        await testInfo.attach(dbType + ' ER PNG', { path: pngPath, contentType: 'image/png' })
      } finally {
        cleanupFailures.push(...await dropForwardTables(request, fixture, forwardTables, forwardRelatedObjects))
        cleanupFailures.push(...await cleanupFixture(request, fixture))
      }
      expect(cleanupFailures, 'T9 真实测试清理失败:\n' + cleanupFailures.join('\n')).toEqual([])
    })
  })
}
