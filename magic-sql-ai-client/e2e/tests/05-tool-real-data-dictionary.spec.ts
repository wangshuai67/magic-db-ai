import { expect, test, type APIRequestContext, type Page } from '../fixtures/authenticated.fixture'
import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import { marked } from 'marked'
import {
  apiCreateDataSource,
  apiDeleteDataSource,
  apiEvictMetadataCache,
  apiGetDataSourceList,
  apiGetTableDetail,
  apiGetSqlSafety,
  apiUpdateSqlSafety,
} from '../helpers/api-helpers'
import { getDatabaseByType, type DatabaseConfig } from '../config/databases'
import { assertSuccessfulSqlResult, createRunId, RealDbTestContext } from '../helpers/real-db-context'
import { collectCleanupFailures } from '../helpers/cleanup-helpers'
import {
  captureDownload,
  clickContextMenuPath,
  expandTreeNode,
  openTreeContextMenu,
  treeNode,
  type ObjectTreeNodeTarget,
} from '../helpers/object-tree-helpers'

type SupportedDbType = 'SQLite' | 'MySQL' | 'PostgreSQL' | 'Oracle' | 'SQLServer'

/**
 * 库节点名。Oracle 是 SCHEMA_ONLY，库节点就是 schema，所以不能用配置里的 SID(XE)；
 * SQLServer 用独立测试库，避免往 master 里建表。
 */
const DB_NODE: Partial<Record<SupportedDbType, string>> = {
  Oracle: 'MAGIC_TEST',
  SQLServer: 'testdb',
}

/** 注释能否被 table-detail 回传：SQLite 没有注释语法；其余四种后端都有显式读取路径。 */
const COMMENT_READBACK: Record<SupportedDbType, boolean> = {
  SQLite: false,
  MySQL: true,
  PostgreSQL: true,
  Oracle: true,
  SQLServer: true,
}

/** Oracle 元数据一律大写回传，断言前统一口径。 */
function expectedName(dbType: SupportedDbType, name: string): string {
  return dbType === 'Oracle' ? name.toUpperCase() : name
}

type DictionaryTableDetail = {
  tableName: string
  tableComment?: string | null
  columns: Array<{
    columnName: string
    dataType?: string | null
    columnSize?: number | null
    decimalDigits?: number | null
    nullable?: boolean | null
    defaultValue?: string | null
    columnComment?: string | null
    primaryKey?: boolean | null
  }>
  indices?: Array<{ indexName: string; unique?: boolean | null; columnNames?: string[] | null }>
  foreignKeys?: Array<{
    constraintName: string
    columnName: string
    referencedTableName: string
    referencedColumnName: string
  }>
}

type DictionaryFixture = {
  dbType: SupportedDbType
  dataSourceId: number
  connectionName: string
  databaseName: string
  schemaName?: string
  mysqlPrefix?: string
  customerTable: string
  orderTable: string
  customerIndex: string
  customerUniqueIndex: string
  orderIndex: string
  foreignKeyName: string
  dataDir: string
  downloadDir: string
  db: RealDbTestContext
}

const TABLE_FOLDER = /^表(?:\s*\(\d[\d,]*\))?$/
const SPECIAL_COMMENT = '客户|备注 <&> 中文'
const MYSQL_TEST_DATABASE = 'testdata'
const MYSQL_OWNED_NAME = /^mdb_e2e_[a-z0-9_]+$/

function requireDatabase(dbType: SupportedDbType): DatabaseConfig {
  const database = getDatabaseByType(dbType)
  if (!database) throw new Error(`未配置真实 ${dbType} 数据库`)
  if (dbType === 'MySQL' && database.databaseName !== MYSQL_TEST_DATABASE) {
    throw new Error(`MySQL 数据字典真实测试只允许写入 ${MYSQL_TEST_DATABASE}，实际配置为 ${database.databaseName}`)
  }
  return database
}

function quoteOwnedMysqlIdentifier(prefix: string, name: string): string {
  if (!name.startsWith(`${prefix}_`) || !MYSQL_OWNED_NAME.test(name)) {
    throw new Error(`拒绝操作非本轮 MySQL 数据字典对象：${name}`)
  }
  return `\`${name}\``
}

function sqlLiteral(value: string): string {
  return `'${value.replace(/'/g, "''")}'`
}

/**
 * SQL Server 的注释就是 MS_Description 扩展属性（没有 COMMENT ON 语法）。
 * 省略 column 时写表级注释。
 */
function addMsDescription(schema: string, table: string, value: string, column?: string): string {
  const base = `EXEC sp_addextendedproperty @name=N'MS_Description', @value=N'${value.replace(/'/g, "''")}',`
    + ` @level0type=N'SCHEMA', @level0name=N'${schema}',`
    + ` @level1type=N'TABLE', @level1name=N'${table}'`
  return column ? `${base}, @level2type=N'COLUMN', @level2name=N'${column}'` : base
}

async function createDataSource(request: APIRequestContext, config: DatabaseConfig, name: string, sqliteFile?: string): Promise<number> {
  return apiCreateDataSource(request, sqliteFile
    ? {
        name,
        dbType: 'SQLite',
        host: '',
        port: 0,
        databaseName: sqliteFile,
        username: '',
        password: '',
        driverClass: 'org.sqlite.JDBC',
        url: `jdbc:sqlite:${sqliteFile.replace(/\\/g, '/')}`,
      }
    : {
        name,
        dbType: config.dbType,
        host: config.host,
        port: config.port,
        databaseName: config.databaseName,
        username: config.username,
        password: config.password,
        url: config.url,
        driverClass: config.driverClass,
        properties: config.properties,
      })
}

async function createFixture(request: APIRequestContext, dbType: SupportedDbType): Promise<DictionaryFixture> {
  const config = requireDatabase(dbType)
  const runId = createRunId()
  const suffix = runId.replace(/[^a-zA-Z0-9]/g, '').slice(-9).toLowerCase()
  const mysqlPrefix = `mdb_e2e_${runId.toLowerCase()}`
  const connectionName = `E2E-Dict-${dbType}-${runId}`
  const up = (name: string) => (dbType === 'Oracle' ? name.toUpperCase() : name)
  const customerTable = up(dbType === 'MySQL' ? `${mysqlPrefix}_dict_customer` : `dict_customer_${suffix}`)
  const orderTable = up(dbType === 'MySQL' ? `${mysqlPrefix}_dict_order` : `dict_order_${suffix}`)
  const customerIndex = up(dbType === 'MySQL' ? `${mysqlPrefix}_idx_customer_name` : `idx_dict_customer_${suffix}`)
  const customerUniqueIndex = up(dbType === 'MySQL' ? `${mysqlPrefix}_ux_customer_code` : `ux_dict_customer_${suffix}`)
  const orderIndex = up(dbType === 'MySQL' ? `${mysqlPrefix}_idx_order_customer` : `idx_dict_order_${suffix}`)
  const foreignKeyName = up(dbType === 'MySQL' ? `${mysqlPrefix}_fk_order_customer` : `fk_dict_order_${suffix}`)
  // PG/SQLServer 是 CATALOG_THEN_SCHEMA，建独立 schema 隔离；
  // Oracle 是 SCHEMA_ONLY，库节点本身就是 schema，不再另建一层。
  const schemaName = dbType === 'PostgreSQL' || dbType === 'SQLServer'
    ? `e2e_dict_${suffix}`
    : undefined
  const dataDir = path.resolve(process.cwd(), '..', '.data', `dict-e2e-${dbType.toLowerCase()}-${suffix}`)
  const downloadDir = path.join(dataDir, 'downloads')
  const sqliteFile = dbType === 'SQLite' ? path.join(dataDir, 'dictionary.db') : undefined

  await fs.mkdir(downloadDir, { recursive: true })
  const dataSourceId = await createDataSource(request, config, connectionName, sqliteFile)
  const databaseName = dbType === 'SQLite' ? 'main' : (DB_NODE[dbType] ?? config.databaseName)
  const db = new RealDbTestContext(request, { dataSourceId, databaseName, dbType })
  const fixture: DictionaryFixture = {
    dbType,
    dataSourceId,
    connectionName,
    databaseName,
    schemaName,
    mysqlPrefix: dbType === 'MySQL' ? mysqlPrefix : undefined,
    customerTable,
    orderTable,
    customerIndex,
    customerUniqueIndex,
    orderIndex,
    foreignKeyName,
    dataDir,
    downloadDir,
    db,
  }

  // Oracle 的 schema 就是库节点自己
  const schemaOf = schemaName ?? databaseName

  try {
    if (dbType === 'PostgreSQL') {
    await db.execute(`CREATE SCHEMA "${schemaName}"`)
    db.switchContext({ schemaName })
    await db.execute(`CREATE TABLE "${schemaName}"."${customerTable}" (
      id BIGINT PRIMARY KEY,
      code VARCHAR(40) NOT NULL,
      display_name VARCHAR(80) NOT NULL,
      optional_note VARCHAR(120) DEFAULT '默认<&>',
      credit_limit NUMERIC(12,3) NOT NULL DEFAULT 0
    )`)
    await db.execute(`CREATE UNIQUE INDEX "${customerUniqueIndex}" ON "${schemaName}"."${customerTable}" (code)`)
    await db.execute(`CREATE INDEX "${customerIndex}" ON "${schemaName}"."${customerTable}" (display_name)`)
    await db.execute(`COMMENT ON TABLE "${schemaName}"."${customerTable}" IS '${SPECIAL_COMMENT}'`)
    await db.execute(`COMMENT ON COLUMN "${schemaName}"."${customerTable}".display_name IS '姓名|<&>'`)
    await db.execute(`CREATE TABLE "${schemaName}"."${orderTable}" (
      id BIGINT PRIMARY KEY,
      customer_id BIGINT NOT NULL,
      external_ref VARCHAR(48),
      amount NUMERIC(12,3) NOT NULL DEFAULT 0,
      status VARCHAR(20) NOT NULL DEFAULT 'NEW',
      CONSTRAINT "${foreignKeyName}" FOREIGN KEY (customer_id)
        REFERENCES "${schemaName}"."${customerTable}" (id)
    )`)
    await db.execute(`CREATE INDEX "${orderIndex}" ON "${schemaName}"."${orderTable}" (customer_id)`)
    await db.execute(`COMMENT ON TABLE "${schemaName}"."${orderTable}" IS '订单表 中文'`)
    await db.execute(`COMMENT ON COLUMN "${schemaName}"."${orderTable}".amount IS '金额(精度 12,3)'`)
  } else if (dbType === 'MySQL') {
    const customer = quoteOwnedMysqlIdentifier(mysqlPrefix, customerTable)
    const order = quoteOwnedMysqlIdentifier(mysqlPrefix, orderTable)
    const customerNameIndex = quoteOwnedMysqlIdentifier(mysqlPrefix, customerIndex)
    const customerCodeIndex = quoteOwnedMysqlIdentifier(mysqlPrefix, customerUniqueIndex)
    const orderCustomerIndex = quoteOwnedMysqlIdentifier(mysqlPrefix, orderIndex)
    const orderCustomerForeignKey = quoteOwnedMysqlIdentifier(mysqlPrefix, foreignKeyName)
    await db.execute(`CREATE TABLE ${customer} (
      id BIGINT NOT NULL COMMENT '主键',
      code VARCHAR(40) NOT NULL COMMENT '编码',
      display_name VARCHAR(80) NOT NULL COMMENT '姓名|<&>',
      optional_note VARCHAR(120) NULL DEFAULT '默认<&>' COMMENT '可空说明',
      credit_limit DECIMAL(12,3) NOT NULL DEFAULT 0 COMMENT '额度',
      PRIMARY KEY (id),
      UNIQUE KEY ${customerCodeIndex} (code),
      KEY ${customerNameIndex} (display_name)
    ) COMMENT='${SPECIAL_COMMENT}'`)
    await db.execute(`CREATE TABLE ${order} (
      id BIGINT NOT NULL,
      customer_id BIGINT NOT NULL,
      external_ref VARCHAR(48) NULL,
      amount DECIMAL(12,3) NOT NULL DEFAULT 0 COMMENT '金额(精度 12,3)',
      status VARCHAR(20) NOT NULL DEFAULT 'NEW',
      PRIMARY KEY (id),
      KEY ${orderCustomerIndex} (customer_id),
      CONSTRAINT ${orderCustomerForeignKey} FOREIGN KEY (customer_id) REFERENCES ${customer} (id)
    ) COMMENT='订单表 中文'`)
  } else if (dbType === 'Oracle') {
    // Oracle 的库节点就是 schema，直接建在 MAGIC_TEST 下；标识符走默认大写。
    await db.execute(`CREATE TABLE "${schemaOf}"."${customerTable}" (
      "id" NUMBER(19) PRIMARY KEY,
      "code" VARCHAR2(40) NOT NULL,
      "display_name" VARCHAR2(80) NOT NULL,
      "optional_note" VARCHAR2(120) DEFAULT '默认<&>',
      "credit_limit" NUMBER(12,3) DEFAULT 0 NOT NULL
    )`)
    await db.execute(`CREATE UNIQUE INDEX "${schemaOf}"."${customerUniqueIndex}" ON "${schemaOf}"."${customerTable}" ("code")`)
    await db.execute(`CREATE INDEX "${schemaOf}"."${customerIndex}" ON "${schemaOf}"."${customerTable}" ("display_name")`)
    await db.execute(`COMMENT ON TABLE "${schemaOf}"."${customerTable}" IS '${SPECIAL_COMMENT}'`)
    await db.execute(`COMMENT ON COLUMN "${schemaOf}"."${customerTable}"."display_name" IS '姓名|<&>'`)
    await db.execute(`CREATE TABLE "${schemaOf}"."${orderTable}" (
      "id" NUMBER(19) PRIMARY KEY,
      "customer_id" NUMBER(19) NOT NULL,
      "external_ref" VARCHAR2(48),
      "amount" NUMBER(12,3) DEFAULT 0 NOT NULL,
      "status" VARCHAR2(20) DEFAULT 'NEW' NOT NULL,
      CONSTRAINT "${foreignKeyName}" FOREIGN KEY ("customer_id")
        REFERENCES "${schemaOf}"."${customerTable}" ("id")
    )`)
    await db.execute(`CREATE INDEX "${schemaOf}"."${orderIndex}" ON "${schemaOf}"."${orderTable}" ("customer_id")`)
    await db.execute(`COMMENT ON TABLE "${schemaOf}"."${orderTable}" IS '订单表 中文'`)
    await db.execute(`COMMENT ON COLUMN "${schemaOf}"."${orderTable}"."amount" IS '金额(精度 12,3)'`)
  } else if (dbType === 'SQLServer') {
    await db.execute(`CREATE SCHEMA [${schemaName}]`)
    // 和 PG 一样把上下文收敛到夹具 schema，否则 db.tables() 会返回整库（所有 schema）
    // 并集，被当成导出期望表数就会和 schema 级导出的 2 张对不上。
    db.switchContext({ schemaName })
    await db.execute(`CREATE TABLE [${schemaName}].[${customerTable}] (
      id BIGINT NOT NULL PRIMARY KEY,
      code NVARCHAR(40) NOT NULL,
      display_name NVARCHAR(80) NOT NULL,
      optional_note NVARCHAR(120) DEFAULT '默认<&>',
      credit_limit DECIMAL(12,3) NOT NULL DEFAULT 0
    )`)
    await db.execute(`CREATE UNIQUE INDEX [${customerUniqueIndex}] ON [${schemaName}].[${customerTable}] (code)`)
    await db.execute(`CREATE INDEX [${customerIndex}] ON [${schemaName}].[${customerTable}] (display_name)`)
    // SQLServer 的注释就是 MS_Description 扩展属性
    await db.execute(addMsDescription(schemaName!, customerTable, SPECIAL_COMMENT))
    await db.execute(addMsDescription(schemaName!, customerTable, '姓名|<&>', 'display_name'))
    await db.execute(`CREATE TABLE [${schemaName}].[${orderTable}] (
      id BIGINT NOT NULL PRIMARY KEY,
      customer_id BIGINT NOT NULL,
      external_ref NVARCHAR(48),
      amount DECIMAL(12,3) NOT NULL DEFAULT 0,
      status NVARCHAR(20) NOT NULL DEFAULT 'NEW',
      CONSTRAINT [${foreignKeyName}] FOREIGN KEY (customer_id)
        REFERENCES [${schemaName}].[${customerTable}] (id)
    )`)
    await db.execute(`CREATE INDEX [${orderIndex}] ON [${schemaName}].[${orderTable}] (customer_id)`)
    await db.execute(addMsDescription(schemaName!, orderTable, '订单表 中文'))
    await db.execute(addMsDescription(schemaName!, orderTable, '金额(精度 12,3)', 'amount'))
  } else {
    await db.execute(`PRAGMA foreign_keys = ON`)
    await db.execute(`CREATE TABLE "${customerTable}" (
      id INTEGER PRIMARY KEY,
      code VARCHAR(40) NOT NULL,
      display_name VARCHAR(80) NOT NULL,
      optional_note VARCHAR(120) DEFAULT '默认<&>',
      credit_limit NUMERIC(12,3) NOT NULL DEFAULT 0
    )`)
    await db.execute(`CREATE UNIQUE INDEX "${customerUniqueIndex}" ON "${customerTable}" (code)`)
    await db.execute(`CREATE INDEX "${customerIndex}" ON "${customerTable}" (display_name)`)
    await db.execute(`CREATE TABLE "${orderTable}" (
      id INTEGER PRIMARY KEY,
      customer_id INTEGER NOT NULL,
      external_ref VARCHAR(48),
      amount NUMERIC(12,3) NOT NULL DEFAULT 0,
      status VARCHAR(20) NOT NULL DEFAULT 'NEW',
      CONSTRAINT "${foreignKeyName}" FOREIGN KEY (customer_id) REFERENCES "${customerTable}" (id)
    )`)
    await db.execute(`CREATE INDEX "${orderIndex}" ON "${orderTable}" (customer_id)`)
  }

    await apiEvictMetadataCache(request, dataSourceId)
    return fixture
  } catch (error) {
    const cleanupFailures = await cleanupFixture(request, fixture)
    if (cleanupFailures.length) {
      const setupMessage = error instanceof Error ? error.message : String(error)
      throw new Error(`创建真实数据字典夹具失败: ${setupMessage}; 清理失败: ${cleanupFailures.join('; ')}`)
    }
    throw error
  }
}

async function assertMysqlDictionaryObjectsAbsent(
  request: APIRequestContext,
  fixture: DictionaryFixture,
): Promise<void> {
  const prefix = fixture.mysqlPrefix
  if (!prefix || fixture.databaseName !== MYSQL_TEST_DATABASE) {
    throw new Error(`拒绝在非 ${MYSQL_TEST_DATABASE} MySQL 上核验数据字典清理`)
  }
  const tables = [fixture.customerTable, fixture.orderTable]
  const indexes = [fixture.customerIndex, fixture.customerUniqueIndex, fixture.orderIndex]
  const constraints = [fixture.foreignKeyName]
  for (const name of [...tables, ...indexes, ...constraints]) quoteOwnedMysqlIdentifier(prefix, name)

  const residualCount = Number(await fixture.db.scalar(
    `SELECT (`
    + `SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = ${sqlLiteral(fixture.databaseName)}`
    + ` AND table_name IN (${tables.map(sqlLiteral).join(', ')})`
    + `) + (`
    + `SELECT COUNT(*) FROM information_schema.statistics WHERE table_schema = ${sqlLiteral(fixture.databaseName)}`
    + ` AND index_name IN (${indexes.map(sqlLiteral).join(', ')})`
    + `) + (`
    + `SELECT COUNT(*) FROM information_schema.table_constraints WHERE constraint_schema = ${sqlLiteral(fixture.databaseName)}`
    + ` AND constraint_name IN (${constraints.map(sqlLiteral).join(', ')})`
    + `) AS residual_count`,
  ))
  if (residualCount !== 0) throw new Error(`information_schema 仍有 ${residualCount} 个本轮数据字典对象`)

  await apiEvictMetadataCache(request, fixture.dataSourceId)
  const remaining = (await fixture.db.tables()).map(String)
  const leaked = tables.filter(name => remaining.includes(name))
  if (leaked.length) throw new Error(`metadata 仍返回本轮数据字典表: ${leaked.join(', ')}`)
}

async function cleanupFixture(request: APIRequestContext, fixture: DictionaryFixture | undefined): Promise<string[]> {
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
        await fixture.db.execute(`DROP TABLE IF EXISTS [${fixture.schemaName}].[${fixture.orderTable}]`)
        await fixture.db.execute(`DROP TABLE IF EXISTS [${fixture.schemaName}].[${fixture.customerTable}]`)
      })
      await attempt('drop SQLServer schema', async () => {
        await fixture.db.execute(`DROP SCHEMA IF EXISTS [${fixture.schemaName}]`)
      })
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
      await attempt('drop Oracle order table', () => dropOracle(fixture.orderTable))
      await attempt('drop Oracle customer table', () => dropOracle(fixture.customerTable))
      await attempt('verify Oracle table cleanup', async () => {
        const count = Number(await fixture.db.scalar(
          `SELECT COUNT(*) AS c FROM ALL_TABLES WHERE OWNER = '${fixture.databaseName}'`
          + ` AND TABLE_NAME IN ('${fixture.customerTable}', '${fixture.orderTable}')`,
        ))
        if (count !== 0) throw new Error(`tables still exist in ${fixture.databaseName}`)
      })
    } else if (fixture.dbType === 'MySQL') {
      const prefix = fixture.mysqlPrefix
      if (!prefix) {
        failures.push('drop MySQL dictionary tables: missing owned object prefix')
      } else {
        for (const table of [fixture.customerTable, fixture.orderTable].reverse()) {
          await attempt(`drop MySQL dictionary table ${table}`, () => fixture.db.execute(
            `DROP TABLE IF EXISTS ${quoteOwnedMysqlIdentifier(prefix, table)}`,
          ))
        }
      }
      await attempt('verify MySQL dictionary cleanup', () => assertMysqlDictionaryObjectsAbsent(request, fixture))
    } else {
      await attempt('drop order table', () => fixture.db.execute(`DROP TABLE IF EXISTS "${fixture.orderTable}"`))
      await attempt('drop customer table', () => fixture.db.execute(`DROP TABLE IF EXISTS "${fixture.customerTable}"`))
      await attempt('verify table cleanup', async () => {
        await apiEvictMetadataCache(request, fixture.dataSourceId)
        const remaining = (await fixture.db.tables()).map(String)
        const leaked = [fixture.customerTable, fixture.orderTable].filter(name => remaining.includes(name))
        if (leaked.length) throw new Error(`tables still exist: ${leaked.join(', ')}`)
      })
    }
  } finally {
    if (originalSafety) {
      await attempt('restore SQL safety after cleanup', () => apiUpdateSqlSafety(request, originalSafety!))
    }
  }

  await attempt('evict metadata', () => apiEvictMetadataCache(request, fixture.dataSourceId))
  await attempt('delete data source', () => apiDeleteDataSource(request, fixture.dataSourceId))
  if (fixture.dbType === 'MySQL') {
    await attempt('verify MySQL data source cleanup', async () => {
      const leaked = (await apiGetDataSourceList(request)).find(dataSource => dataSource.id === fixture.dataSourceId)
      if (leaked) throw new Error(`data source still exists: ${fixture.dataSourceId}/${fixture.connectionName}`)
    })
  }
  await attempt('remove test directory', () => fs.rm(fixture.dataDir, { recursive: true, force: true }))
  return failures
}

function treeTargets(fixture: DictionaryFixture) {
  const connection: ObjectTreeNodeTarget = { type: 'connection', name: fixture.connectionName }
  const database: ObjectTreeNodeTarget = {
    type: 'database',
    name: fixture.databaseName,
    parentNames: [fixture.connectionName],
  }
  const schema: ObjectTreeNodeTarget | undefined = fixture.schemaName
    ? {
        type: 'schema',
        name: fixture.schemaName,
        parentNames: [fixture.connectionName, fixture.databaseName],
      }
    : undefined
  const scopeParents = schema
    ? [fixture.connectionName, fixture.databaseName, fixture.schemaName!]
    : [fixture.connectionName, fixture.databaseName]
  const folder: ObjectTreeNodeTarget = { type: 'folder', name: TABLE_FOLDER, parentNames: scopeParents }
  const customer: ObjectTreeNodeTarget = {
    type: 'table',
    name: fixture.customerTable,
    parentNames: [...scopeParents, TABLE_FOLDER],
  }
  return { connection, database, schema, scope: schema ?? database, folder, customer }
}

async function loadDictionaryTableFromTree(
  page: Page,
  targets: ReturnType<typeof treeTargets>,
): Promise<void> {
  const tableNode = treeNode(page, targets.customer)
  const loadMoreTarget: ObjectTreeNodeTarget = {
    ...targets.customer,
    type: 'loadMore',
    name: /^加载更多/,
  }
  const tablesFolder = treeNode(page, targets.folder)
  const loadedTableRows = tablesFolder.locator(
    ':scope > .el-tree-node__children > .el-tree-node > .el-tree-node__content > .tree-row[data-node-kind="table"]',
  )

  for (let batch = 0; batch < 100; batch += 1) {
    const targetAlreadyLoaded = (await tableNode.count()) > 0
    const loadMoreNode = treeNode(page, loadMoreTarget)
    const hasLoadMore = (await loadMoreNode.count()) > 0
    if (targetAlreadyLoaded && (batch > 0 || !hasLoadMore)) {
      const row = tableNode.locator(':scope > .el-tree-node__content > .tree-row[data-node-kind="table"]').first()
      await row.scrollIntoViewIfNeeded()
      await expect(row, `对象树未显示本轮数据字典表 ${String(targets.customer.name)}`).toBeVisible({ timeout: 10_000 })
      return
    }

    if (!hasLoadMore) {
      await expect(tableNode.or(loadMoreNode), `等待对象树分页节点以定位 ${String(targets.customer.name)}`)
        .toBeVisible({ timeout: 10_000 })
      continue
    }

    const loadMoreRow = loadMoreNode
      .locator(':scope > .el-tree-node__content > .tree-row[data-node-kind="loadMore"]')
      .first()
    const previousTableCount = await loadedTableRows.count()
    await loadMoreRow.scrollIntoViewIfNeeded()
    await expect(loadMoreRow).toBeVisible({ timeout: 10_000 })
    await loadMoreRow.click()
    await expect.poll(async () => {
      if (!targetAlreadyLoaded && (await tableNode.count()) > 0) return true
      return await loadedTableRows.count() > previousTableCount
    }, {
      timeout: 10_000,
      message: `点击加载更多后对象树未推进: ${String(targets.customer.name)}`,
    }).toBe(true)
  }

  throw new Error(`对象树加载 100 批后仍未找到本轮数据字典表 ${String(targets.customer.name)}`)
}

async function openWorkspace(page: Page, fixture: DictionaryFixture): Promise<ReturnType<typeof treeTargets>> {
  await page.addInitScript(() => {
    sessionStorage.setItem('session.localUnlocked', '1')
    localStorage.setItem('workbench.aiPanelCollapsed', 'true')
    localStorage.setItem('workbench.outputPanelCollapsed', 'true')
  })
  await page.goto(`/workspace?connectionId=${fixture.dataSourceId}`)
  await expect(page.locator('.workbench-main, .editor').first()).toBeVisible({ timeout: 20_000 })

  const targets = treeTargets(fixture)
  await expandTreeNode(page, targets.connection)
  await expandTreeNode(page, targets.database)
  if (targets.schema) await expandTreeNode(page, targets.schema)
  await expandTreeNode(page, targets.folder)
  await loadDictionaryTableFromTree(page, targets)
  await expect(treeNode(page, targets.scope)).toBeVisible({ timeout: 20_000 })
  return targets
}

async function ensureTreeTargetsExpanded(page: Page, targets: ReturnType<typeof treeTargets>, includeTable = false): Promise<void> {
  await expandTreeNode(page, targets.connection)
  await expandTreeNode(page, targets.database)
  if (targets.schema) await expandTreeNode(page, targets.schema)
  if (includeTable) {
    await expandTreeNode(page, targets.folder)
    await loadDictionaryTableFromTree(page, targets)
  }
}

async function readUtf8(filePath: string): Promise<string> {
  const content = await fs.readFile(filePath, 'utf8')
  expect(content).not.toContain('\uFFFD')
  return content
}

function assertMetadataShape(fixture: DictionaryFixture, detail: DictionaryTableDetail, isCustomer: boolean): void {
  const expectedTable = isCustomer ? fixture.customerTable : fixture.orderTable
  expect(detail.tableName).toBe(expectedTable)
  expect(detail.columns.map(column => column.columnName)).toEqual(isCustomer
    ? ['id', 'code', 'display_name', 'optional_note', 'credit_limit']
    : ['id', 'customer_id', 'external_ref', 'amount', 'status'])
  expect(detail.columns.find(column => column.columnName === 'id')?.primaryKey).toBe(true)
  const numericColumn = detail.columns.find(column => column.columnName === (isCustomer ? 'credit_limit' : 'amount'))
  expect(numericColumn?.columnSize).toBeGreaterThanOrEqual(12)
  expect(numericColumn?.decimalDigits).toBe(3)

  if (isCustomer) {
    expect(detail.indices?.some(index => index.indexName === fixture.customerIndex && index.unique === false)).toBe(true)
    expect(detail.indices?.some(index => index.indexName === fixture.customerUniqueIndex && index.unique === true)).toBe(true)
    if (!COMMENT_READBACK[fixture.dbType]) {
      expect(detail.tableComment ?? '').toBe('')
      expect(detail.columns.find(column => column.columnName === 'display_name')?.columnComment ?? '').toBe('')
    } else {
      expect(detail.tableComment).toBe(SPECIAL_COMMENT)
      expect(detail.columns.find(column => column.columnName === 'display_name')?.columnComment).toBe('姓名|<&>')
    }
  } else {
    expect(detail.indices?.some(index => index.indexName === fixture.orderIndex)).toBe(true)
    expect(detail.foreignKeys).toEqual(expect.arrayContaining([
      expect.objectContaining({
        columnName: 'customer_id',
        referencedTableName: fixture.customerTable,
        referencedColumnName: 'id',
      }),
    ]))
  }
}

function assertExportTextMatchesMetadata(text: string, details: DictionaryTableDetail[]): void {
  for (const detail of details) {
    expect(text).toContain(detail.tableName)
    for (const column of detail.columns) expect(text).toContain(column.columnName)
    for (const index of detail.indices ?? []) {
      if (index.indexName) expect(text).toContain(index.indexName)
    }
    for (const foreignKey of detail.foreignKeys ?? []) {
      expect(text).toContain(foreignKey.columnName)
      expect(text).toContain(foreignKey.referencedTableName)
      expect(text).toContain(foreignKey.referencedColumnName)
    }
  }
}

async function markdownPlainText(page: Page, markdown: string): Promise<string> {
  const rendered = await marked.parse(markdown)
  return page.evaluate((source) => new DOMParser().parseFromString(source, 'text/html').body.textContent || '', rendered)
}

async function waitForClipboardText(page: Page, expectedSubstring: string): Promise<string> {
  let clipboard = ''
  await page.bringToFront()
  await expect.poll(async () => {
    clipboard = await page.evaluate(() => navigator.clipboard.readText()).catch(() => '')
    return clipboard
  }, {
    message: `等待剪贴板包含 ${expectedSubstring}`,
    timeout: 10_000,
  }).toContain(expectedSubstring)
  return clipboard
}

async function waitForCopyResult(page: Page, successText: string): Promise<'success' | 'failure'> {
  const successMessage = page.locator('.el-message--success').filter({ hasText: successText })
  const failureMessage = page.locator('.el-message--error').filter({ hasText: '剪贴板写入失败' })
  await expect(successMessage.or(failureMessage)).toBeVisible({ timeout: 10_000 })
  if (await successMessage.isVisible()) return 'success'
  await expect(failureMessage).toContainText('可能正被其他程序占用，请稍后重试')
  return 'failure'
}

async function closeDictionaryDialog(page: Page): Promise<void> {
  const dialog = page.locator('.el-dialog').filter({ hasText: '数据字典' }).last()
  if (await dialog.isVisible().catch(() => false)) {
    await dialog.locator('.el-dialog__headerbtn').click()
    await expect(dialog).toBeHidden({ timeout: 10_000 })
  }
}

async function validateHtml(
  page: Page,
  filePath: string,
  fixture: DictionaryFixture,
  expectedTables: DictionaryTableDetail[],
  expectedSectionCounts: number | number[] = expectedTables.length,
) {
  const html = await readUtf8(filePath)
  expect(html).toMatch(/<meta\s+charset=["']?UTF-8/i)
  const parsed = await page.evaluate((source) => {
    const doc = new DOMParser().parseFromString(source, 'text/html')
    return {
      sections: [...doc.querySelectorAll('.table-section')].map(section => section.textContent || ''),
      text: doc.body.textContent || '',
      parserError: doc.querySelector('parsererror')?.textContent || '',
    }
  }, html)
  expect(parsed.parserError).toBe('')
  const acceptedSectionCounts = Array.isArray(expectedSectionCounts) ? expectedSectionCounts : [expectedSectionCounts]
  expect(acceptedSectionCounts).toContain(parsed.sections.length)
  assertExportTextMatchesMetadata(parsed.text, expectedTables)
  if (COMMENT_READBACK[fixture.dbType] && expectedTables.some(detail => detail.tableName === fixture.customerTable)) {
    expect(parsed.text).toContain(SPECIAL_COMMENT)
    expect(html).toContain('&lt;&amp;&gt;')
  }
}

async function validateMarkdown(page: Page, filePath: string, fixture: DictionaryFixture, expectedTables: DictionaryTableDetail[]) {
  const markdown = await readUtf8(filePath)
  const rendered = await marked.parse(markdown)
  const parsed = await page.evaluate((source) => {
    const doc = new DOMParser().parseFromString(source, 'text/html')
    return {
      headings: [...doc.querySelectorAll('h2')].map(node => node.textContent || ''),
      tables: doc.querySelectorAll('table').length,
      text: doc.body.textContent || '',
    }
  }, rendered)
  expect(parsed.headings).toHaveLength(expectedTables.length)
  expect(parsed.tables).toBeGreaterThanOrEqual(expectedTables.length)
  assertExportTextMatchesMetadata(parsed.text, expectedTables)
  if (COMMENT_READBACK[fixture.dbType] && expectedTables.some(detail => detail.tableName === fixture.customerTable)) {
    expect(markdown).toContain('客户\\|备注')
    expect(parsed.text).toContain(SPECIAL_COMMENT)
  }
}

for (const dbType of ['SQLite', 'MySQL', 'PostgreSQL', 'Oracle', 'SQLServer'] as const) {
  test.describe(`T6 数据字典真实导出 - ${dbType}`, () => {
    test.describe.configure({ mode: 'serial', retries: 0 })

    test('对象树多入口导出内容与真实 metadata 一致', async ({ page, request, context }) => {
      test.setTimeout(240_000)
      await page.setViewportSize({ width: 1680, height: 1200 })
      let fixture: DictionaryFixture | undefined
      let cleanupFailures: string[] = []

      try {
        fixture = await createFixture(request, dbType)
        const customerDetail = await apiGetTableDetail(
          request,
          fixture.dataSourceId,
          fixture.customerTable,
          fixture.databaseName,
          fixture.schemaName,
        ) as DictionaryTableDetail
        const orderDetail = await apiGetTableDetail(
          request,
          fixture.dataSourceId,
          fixture.orderTable,
          fixture.databaseName,
          fixture.schemaName,
        ) as DictionaryTableDetail
        assertMetadataShape(fixture, customerDetail, true)
        assertMetadataShape(fixture, orderDetail, false)
        const initialScopeTableNames = await fixture.db.tables()
        expect(initialScopeTableNames).toEqual(expect.arrayContaining([fixture.customerTable, fixture.orderTable]))

        const targets = await openWorkspace(page, fixture)

        const fullHtml = await captureDownload(
          page,
          async () => {
            await openTreeContextMenu(page, targets.scope)
            await clickContextMenuPath(page, ['数据字典', '快速导出 HTML'])
          },
          fixture.downloadDir,
        )
        await validateHtml(
          page,
          fullHtml.filePath,
          fixture,
          [customerDetail, orderDetail],
          (await fixture.db.tables()).length,
        )
        await closeDictionaryDialog(page)

        await ensureTreeTargetsExpanded(page, targets)
        await openTreeContextMenu(page, targets.scope)
        await clickContextMenuPath(page, ['数据字典', '打开数据字典…'])
        const dialog = page.locator('.el-dialog').filter({ hasText: '数据字典' }).last()
        await expect(dialog).toBeVisible({ timeout: 20_000 })
        await expect(dialog.locator('.conn-info')).toContainText(fixture.databaseName)
        if (fixture.schemaName) await expect(dialog.locator('.conn-info')).toContainText(fixture.schemaName)
        await expect(dialog.locator('.dict-table-item').filter({ hasText: fixture.customerTable })).toBeVisible({ timeout: 20_000 })
        await expect(dialog.locator('.dict-table-item').filter({ hasText: fixture.orderTable })).toBeVisible({ timeout: 20_000 })

        await dialog.locator('.dict-table-item').filter({ hasText: fixture.orderTable }).click()
        await expect(dialog.locator('.dict-detail')).toContainText(fixture.foreignKeyName, { timeout: 20_000 })
        await expect(dialog.locator('.dict-detail')).toContainText(fixture.customerTable)
        await dialog.locator('.dict-table-item').filter({ hasText: fixture.customerTable }).click()
        await expect(dialog.locator('.dict-detail')).toContainText(fixture.customerIndex, { timeout: 20_000 })
        await expect(dialog.locator('.dict-detail')).toContainText(fixture.customerUniqueIndex)
        if (COMMENT_READBACK[fixture.dbType]) await expect(dialog.locator('.dict-detail')).toContainText(SPECIAL_COMMENT)

        const search = dialog.locator('.dict-search input')
        await search.fill(fixture.customerTable)
        await expect(dialog.locator('.dict-table-item')).toHaveCount(1)
        const filteredMarkdown = await captureDownload(
          page,
          () => dialog.getByRole('button', { name: '导出 Markdown', exact: true }).click(),
          fixture.downloadDir,
        )
        await validateMarkdown(page, filteredMarkdown.filePath, fixture, [customerDetail])
        const filteredRaw = await readUtf8(filteredMarkdown.filePath)
        expect(filteredRaw).not.toContain(fixture.orderTable)
        await search.clear()
        await fixture.db.refreshMetadata()
        const refreshedScopeTableNames = await fixture.db.tables()
        await dialog.getByRole('button', { name: '刷新', exact: true }).click()
        await expect(dialog.locator('.dict-table-item')).toHaveCount(refreshedScopeTableNames.length, { timeout: 20_000 })
        await expect(dialog.locator('.dict-table-item .table-name')).toContainText([fixture.customerTable, fixture.orderTable])

        if (fixture.dbType === 'SQLite') {
          await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(page.url()).origin })
          await dialog.getByRole('button', { name: '复制数据字典', exact: true }).click()
          if (await waitForCopyResult(page, '数据字典已复制') === 'success') {
            const clipboard = await waitForClipboardText(page, fixture.customerTable)
            assertExportTextMatchesMetadata(await markdownPlainText(page, clipboard), [customerDetail, orderDetail])
          }
        }
        await closeDictionaryDialog(page)

        const tableHtml = await captureDownload(
          page,
          async () => {
            await ensureTreeTargetsExpanded(page, targets, true)
            await openTreeContextMenu(page, targets.customer)
            await clickContextMenuPath(page, ['数据字典', '导出当前表 HTML'])
          },
          fixture.downloadDir,
        )
        await validateHtml(page, tableHtml.filePath, fixture, [customerDetail])
        const tableRaw = await readUtf8(tableHtml.filePath)
        expect(tableRaw).not.toContain(fixture.orderTable)

        if (fixture.dbType === 'PostgreSQL') {
          await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(page.url()).origin })
          await closeDictionaryDialog(page)
          await ensureTreeTargetsExpanded(page, targets, true)
          await openTreeContextMenu(page, targets.customer)
          await clickContextMenuPath(page, ['数据字典', '复制字段说明…'])
          const copyDialog = page.locator('.el-dialog').filter({ hasText: '数据字典' }).last()
          await expect(copyDialog).toBeVisible({ timeout: 20_000 })
          await expect(page.locator('.el-message--info').filter({ hasText: '字段说明已就绪' })).toBeVisible({ timeout: 10_000 })
          await copyDialog.getByRole('button', { name: '复制字段说明', exact: true }).click()
          if (await waitForCopyResult(page, '字段说明已复制') === 'success') {
            const clipboard = await waitForClipboardText(page, fixture.customerTable)
            const clipboardText = await markdownPlainText(page, clipboard)
            assertExportTextMatchesMetadata(clipboardText, [customerDetail])
            expect(clipboardText).not.toContain(fixture.orderTable)
          }
        }
      } finally {
        const dialogCleanupFailures = await collectCleanupFailures([
          { label: 'close data dictionary dialog', run: () => closeDictionaryDialog(page) },
        ])
        cleanupFailures = [
          ...dialogCleanupFailures.map(failure => `${failure.label}: ${failure.error}`),
          ...await cleanupFixture(request, fixture),
        ]
      }

      expect(cleanupFailures, `真实数据字典测试清理失败:\n${cleanupFailures.join('\n')}`).toEqual([])
    })
  })
}
