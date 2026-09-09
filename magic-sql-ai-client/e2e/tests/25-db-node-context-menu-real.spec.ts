/**
 * 数据库节点（database node）右键菜单真实回归。
 *
 * 为什么单独一个 spec：库节点的 `schemaName` 恒为 undefined —— 库级作用域 = 该库下**全部 schema 的并集**，
 * 和 schema 节点的作用域不是一回事。凡是从这里发起的工具（DDL / 数据字典 / 传输 / 备份 / ER），
 * 都必须按并集口径执行；一旦哪一层偷偷退回「当前 schema」或写死 'public'，
 * 表现就是少表、多表、或者干脆报错。这个 spec 的断言主轴就是「库级 ⊋ schema 级」这个可观测差值。
 *
 * 覆盖 15 项菜单：切换为当前数据库 / 打开SQL窗口 / 刷新 / 复制库名 / ER图 / 快速导出Schema /
 * Schema·DDL / 数据同步 / 数据传输 / 数据对比 / 数据字典 / 批量数据生成 / 查看数据生成任务 /
 * ER建模 / 备份与恢复 / 更多工具与插件。
 *
 * 每个引擎跑真实流程并校验结果数据，不是「点得开就算过」。
 */
import { expect, test, type APIRequestContext, type Locator, type Page } from '../fixtures/authenticated.fixture'
import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import {
  apiCreateDataSource,
  apiDeleteDataSource,
  apiEvictMetadataCache,
  apiGetSqlSafety,
  apiGetTableDetail,
  apiGetToolRecords,
  apiGetTables,
  apiUpdateSqlSafety,
} from '../helpers/api-helpers'
import { getDatabaseByType, type DatabaseConfig } from '../config/databases'
import { createRunId, RealDbTestContext } from '../helpers/real-db-context'
import { collectCleanupFailures, isMissingObjectError } from '../helpers/cleanup-helpers'
import {
  captureDownload,
  clickContextMenuPath,
  expandTreeNode,
  openTreeContextMenu,
  treeNode,
  type ObjectTreeNodeTarget,
} from '../helpers/object-tree-helpers'

type SupportedDbType = 'MySQL' | 'PostgreSQL' | 'Oracle' | 'SQLServer'

const API_BASE_URL = process.env.TEST_BASE_URL || 'http://localhost:18080'
const TABLE_FOLDER = /^表(?:\s*\(\d[\d,]*\))?$/

/**
 * 库节点在对象树上的名字。注意这几个值刻意和 config 里的 databaseName 不同：
 * Oracle 连的是 XE 实例，但库节点是 schema（MAGIC_TEST）；SQL Server 连的是 master，
 * 测试库是 testdb。用错就会去 SYSTEM / master 上建表。
 */
const DB_NODE: Record<SupportedDbType, string> = {
  MySQL: 'testdata',
  PostgreSQL: 'postgres',
  Oracle: 'MAGIC_TEST',
  SQLServer: 'testdb',
}

/** 只有 MySQL 的 table-detail 会把注释回传（PG 的 COMMENT ON 写进去了但读不回来）。 */
const COMMENT_READBACK: Record<SupportedDbType, boolean> = {
  MySQL: true,
  PostgreSQL: false,
  Oracle: false,
  SQLServer: false,
}

/** CATALOG_THEN_SCHEMA 的库节点是「中间层」，可以再挂一个 schema 用来证明并集口径。 */
const HAS_ALT_SCHEMA: Record<SupportedDbType, boolean> = {
  MySQL: false,
  PostgreSQL: true,
  Oracle: false,
  SQLServer: true,
}

type TableDetail = {
  tableName: string
  tableComment?: string | null
  columns: Array<{
    columnName: string
    dataType?: string | null
    nullable?: boolean | null
    primaryKey?: boolean | null
    columnComment?: string | null
  }>
  indices?: Array<{ indexName: string; unique?: boolean | null; columnNames?: string[] | null }>
  foreignKeys?: Array<{
    constraintName: string
    columnName: string
    referencedTableName: string
    referencedColumnName: string
  }>
}

type DbNodeFixture = {
  dbType: SupportedDbType
  dataSourceId: number
  connectionName: string
  /** 对象树上的库节点名，也是所有工具的 databaseName 入参 */
  databaseName: string
  /** 库节点下的默认 schema（public / dbo）；MySQL、Oracle 为 undefined */
  defaultSchema?: string
  /** 只在 CATALOG_THEN_SCHEMA 上建的第二个 schema，用来验证库级并集 */
  altSchema?: string
  customerTable: string
  orderTable: string
  /** 建在 altSchema 里，库级作用域能看到、schema 级看不到 */
  altTable?: string
  customerIndex: string
  orderIndex: string
  foreignKeyName: string
  dataDir: string
  downloadDir: string
  db: RealDbTestContext
  runId: string
  suffix: string
}

function requireDatabase(dbType: SupportedDbType): DatabaseConfig {
  const database = getDatabaseByType(dbType)
  if (!database) throw new Error(`未配置真实 ${dbType} 数据库`)
  return database
}

/** 各方言的标识符引用。Oracle 不加引号（走默认大写），其余按方言。 */
function quote(dbType: SupportedDbType, name: string): string {
  if (dbType === 'MySQL') return `\`${name}\``
  if (dbType === 'SQLServer') return `[${name}]`
  if (dbType === 'Oracle') return name.toUpperCase()
  return `"${name}"`
}

/** schema.table 限定名；MySQL / Oracle 直接用库节点自己的名字做前缀。 */
function qualify(dbType: SupportedDbType, schema: string | undefined, table: string): string {
  if (!schema) return quote(dbType, table)
  return `${quote(dbType, schema)}.${quote(dbType, table)}`
}

/** Oracle 元数据一律大写回传，断言前统一口径。 */
function expectedName(dbType: SupportedDbType, name: string): string {
  return dbType === 'Oracle' ? name.toUpperCase() : name
}

function mysqlOwnedObjectName(runId: string, suffix: string): string {
  const name = `mdb_e2e_${runId}_${suffix}`
  if (!/^mdb_e2e_[0-9]{14}_[a-z0-9]{1,4}_[a-z0-9_]+$/.test(name)) {
    throw new Error(`拒绝使用非本轮 MySQL 对象名: ${name}`)
  }
  return name
}

function assertMysqlOwnedTables(fixture: DbNodeFixture, tableNames: readonly string[]): void {
  if (fixture.dbType !== 'MySQL' || fixture.databaseName !== DB_NODE.MySQL) {
    throw new Error(`拒绝在 MySQL/testdata 以外清理对象: ${fixture.dbType}/${fixture.databaseName}`)
  }
  const ownedPrefix = `mdb_e2e_${fixture.runId}_`
  for (const tableName of tableNames) {
    if (!tableName.startsWith(ownedPrefix) || !/^mdb_e2e_[a-z0-9_]+$/.test(tableName)) {
      throw new Error(`拒绝清理非本轮 MySQL 表: ${tableName}`)
    }
  }
}

async function cleanupMysqlTablesAndVerify(
  request: APIRequestContext,
  fixture: DbNodeFixture,
  tableNames: readonly string[],
): Promise<void> {
  const ownedTables = [...new Set(tableNames)]
  assertMysqlOwnedTables(fixture, ownedTables)
  const failures = await collectCleanupFailures([
    ...[...ownedTables].reverse().map(tableName => ({
      label: `drop MySQL table ${tableName}`,
      run: async () => {
        try {
          await fixture.db.execute(`DROP TABLE ${quote('MySQL', tableName)}`)
        } catch (error) {
          if (!isMissingObjectError(error)) throw error
        }
      },
    })),
    {
      label: 'verify MySQL information_schema tables removed',
      run: async () => {
        const names = ownedTables.map(name => `'${name}'`).join(', ')
        const count = Number(await fixture.db.scalar(
          `SELECT COUNT(*) AS residual_count FROM information_schema.tables`
            + ` WHERE table_schema = '${fixture.databaseName}' AND table_name IN (${names})`,
        ))
        if (count !== 0) throw new Error(`information_schema 仍有 ${count} 张本轮表: ${ownedTables.join(', ')}`)
      },
    },
    {
      label: 'verify MySQL metadata tables removed',
      run: async () => {
        await apiEvictMetadataCache(request, fixture.dataSourceId)
        const metadataTables = await apiGetTables(request, fixture.dataSourceId, fixture.databaseName)
        const leftovers = ownedTables.filter(name => metadataTables.includes(name))
        if (leftovers.length) throw new Error(`metadata 仍有本轮表: ${leftovers.join(', ')}`)
      },
    },
  ])
  if (failures.length) {
    throw new Error(`MySQL 表清理失败: ${failures.map(f => `${f.label}: ${f.error}`).join('; ')}`)
  }
}

async function cleanupMysqlToolRecordsAndVerify(
  request: APIRequestContext,
  fixture: DbNodeFixture,
): Promise<void> {
  if (
    fixture.dbType !== 'MySQL'
    || fixture.databaseName !== DB_NODE.MySQL
    || fixture.connectionName !== mysqlOwnedObjectName(fixture.runId, 'dbnode_connection')
  ) {
    throw new Error(`拒绝清理非本轮 MySQL 工具记录: ${fixture.connectionName}`)
  }
  const records = (await apiGetToolRecords(request, {
    dataSourceId: fixture.dataSourceId,
    page: 1,
    pageSize: 500,
  })).records
  const recordsInCreationOrder = [...records].sort((left, right) => left.id - right.id)
  const failures = await collectCleanupFailures([...recordsInCreationOrder].reverse().map(record => ({
    label: `delete MySQL tool record ${record.id}`,
    run: async () => {
      const response = await request.delete(`${API_BASE_URL}/api/tool-records/${record.id}`)
      const text = await response.text()
      const body = JSON.parse(text) as { code?: number; message?: string }
      if (!response.ok() || body.code !== 200) {
        throw new Error(`HTTP ${response.status()} code=${body.code} message=${body.message || '无'}`)
      }
    },
  })))
  const remaining = (await apiGetToolRecords(request, {
    dataSourceId: fixture.dataSourceId,
    page: 1,
    pageSize: 500,
  })).records
  if (remaining.length) {
    failures.push({
      label: 'verify MySQL tool records removed',
      error: `仍有本轮 datasource 工具记录: ${remaining.map(record => record.id).join(', ')}`,
    })
  }
  if (failures.length) {
    throw new Error(`MySQL 工具记录清理失败: ${failures.map(f => `${f.label}: ${f.error}`).join('; ')}`)
  }
}

async function cleanupMysqlBackupsAndVerify(
  request: APIRequestContext,
  fixture: DbNodeFixture,
  backupName: string,
): Promise<void> {
  const expectedName = mysqlOwnedObjectName(fixture.runId, 'dbnode_backup')
  if (fixture.dbType !== 'MySQL' || fixture.databaseName !== DB_NODE.MySQL || backupName !== expectedName) {
    throw new Error(`拒绝清理非本轮 MySQL 备份: ${backupName}`)
  }
  const readOwnedBackups = async (): Promise<Array<Record<string, unknown>>> => {
    const response = await request.get(
      `${API_BASE_URL}/api/backup/list?dataSourceId=${fixture.dataSourceId}`,
    )
    const text = await response.text()
    const body = JSON.parse(text) as { code?: number; message?: string; data?: Array<Record<string, unknown>> }
    if (!response.ok() || body.code !== 200) {
      throw new Error(`读取备份失败: HTTP ${response.status()} code=${body.code} message=${body.message || '无'}`)
    }
    return (body.data ?? []).filter(item => item.name === backupName)
  }
  const backups = await readOwnedBackups()
  const backupsInCreationOrder = [...backups]
    .sort((left, right) => Number(left.id) - Number(right.id))
  const failures = await collectCleanupFailures([...backupsInCreationOrder].reverse().map(backup => ({
    label: `delete MySQL backup ${backup.id}`,
    run: async () => {
      const response = await request.delete(`${API_BASE_URL}/api/backup/${Number(backup.id)}`)
      const text = await response.text()
      const body = JSON.parse(text) as { code?: number; message?: string }
      if (!response.ok() || body.code !== 200) {
        throw new Error(`HTTP ${response.status()} code=${body.code} message=${body.message || '无'}`)
      }
    },
  })))
  const remaining = await readOwnedBackups()
  if (remaining.length) {
    failures.push({
      label: 'verify MySQL backups removed',
      error: `仍有本轮备份: ${remaining.map(item => item.id).join(', ')}`,
    })
  }
  if (failures.length) {
    throw new Error(`MySQL 备份清理失败: ${failures.map(f => `${f.label}: ${f.error}`).join('; ')}`)
  }
}

async function cleanupBackupTaskAndVerify(
  request: APIRequestContext,
  fixture: DbNodeFixture,
  taskId: string,
): Promise<void> {
  const taskUrl = `${API_BASE_URL}/api/backup/tasks/${encodeURIComponent(taskId)}`
  await fixture.db.waitFor(
    async () => {
      const response = await request.get(taskUrl)
      const text = await response.text()
      const body = JSON.parse(text) as {
        code?: number
        message?: string
        data?: { taskId?: string; status?: string }
      }
      if (!response.ok() || body.code !== 200) {
        throw new Error(`读取备份任务失败: HTTP ${response.status()} code=${body.code} message=${body.message || '无'}`)
      }
      if (body.data?.taskId !== taskId) {
        throw new Error(`备份任务标识不匹配: expected=${taskId} actual=${body.data?.taskId || '无'}`)
      }
      return body.data
    },
    task => ['COMPLETED', 'FAILED', 'CANCELED'].includes(String(task?.status ?? '').toUpperCase()),
    { timeoutMs: 240_000, intervalMs: 2_000, description: `等待备份任务 ${taskId} 进入终态` },
  )

  const deleteResponse = await request.delete(taskUrl)
  const deleteText = await deleteResponse.text()
  const deleteBody = JSON.parse(deleteText) as { code?: number; message?: string }
  if (!deleteResponse.ok() || deleteBody.code !== 200) {
    throw new Error(
      `删除备份任务失败: HTTP ${deleteResponse.status()} code=${deleteBody.code} message=${deleteBody.message || '无'}`,
    )
  }

  const getResponse = await request.get(taskUrl)
  const getText = await getResponse.text()
  const getBody = JSON.parse(getText) as { code?: number; message?: string }
  if (getBody.code !== 404) {
    throw new Error(
      `删除后 GET 仍能读取备份任务: HTTP ${getResponse.status()} code=${getBody.code} message=${getBody.message || '无'}`,
    )
  }

  const listResponse = await request.get(
    `${API_BASE_URL}/api/backup/tasks?dataSourceId=${fixture.dataSourceId}&limit=100`,
  )
  const listText = await listResponse.text()
  const listBody = JSON.parse(listText) as {
    code?: number
    message?: string
    data?: Array<{ taskId?: string }>
  }
  if (!listResponse.ok() || listBody.code !== 200) {
    throw new Error(
      `删除后读取备份任务列表失败: HTTP ${listResponse.status()} code=${listBody.code} message=${listBody.message || '无'}`,
    )
  }
  if ((listBody.data ?? []).some(task => task.taskId === taskId)) {
    throw new Error(`删除后任务列表仍有本轮备份任务: ${taskId}`)
  }
}

/**
 * 从库级导出脚本里切出指定表的 CREATE TABLE 语句。
 *
 * 导出是多语句脚本（建表 → COMMENT ON → CREATE INDEX → ALTER TABLE 加外键），
 * 不能按 `;` 简单切：MySQL 的列注释和各方言的字符串默认值里都可能带分号。
 * 所以逐字符扫描，只在「引号外 + 括号深度为 0」的分号上收尾。
 *
 * 表名那个 token 原样带出来给调用方：各方言引用形态不同（`x` / "X" / [x]），
 * 想换成自己的限定名只能按原 token 精确替换，否则会把引号拼坏。
 */
function extractCreateTableStatement(
  sql: string,
  tableName: string,
): { statement: string; nameToken: string } | null {
  const target = tableName.toLowerCase()
  const head = /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?([^\s(]+)/gi
  for (let m = head.exec(sql); m; m = head.exec(sql)) {
    const nameToken = m[1]
    const bare = (nameToken.replace(/[`"[\]]/g, '').split('.').pop() || '').toLowerCase()
    if (bare !== target) continue
    let depth = 0
    let quoteCh: string | null = null
    for (let i = m.index; i < sql.length; i++) {
      const ch = sql[i]
      if (quoteCh) {
        // 连续两个同种引号是转义，不算收尾
        if (ch === quoteCh) {
          if (sql[i + 1] === quoteCh) i++
          else quoteCh = null
        }
        continue
      }
      if (ch === '\'' || ch === '"' || ch === '`') quoteCh = ch
      else if (ch === '(') depth++
      else if (ch === ')') depth--
      else if (ch === ';' && depth === 0) return { statement: sql.slice(m.index, i + 1), nameToken }
    }
    // 导出被截断、没有结尾分号时，剩余全部当作该语句
    return { statement: sql.slice(m.index), nameToken }
  }
  return null
}

/**
 * 各方言的建表语句。只有 MySQL 的 table-detail 会回传注释，所以注释只在 MySQL 上写，
 * 免得断言在别的方言上必然失败（PG 的 COMMENT ON 写得进去但读不回来）。
 *
 * 等级列刻意写成「NOT NULL 且带 DEFAULT」：后端六处拼 DDL 的地方原先一律按
 * `NOT NULL DEFAULT x` 输出，而 Oracle 只接受 `DEFAULT x NOT NULL`（否则 ORA-00907）。
 * 夹具里没有这种列的话，导出的 DDL 在 Oracle 上永远是能跑的，缺陷测不出来。
 */
function customerDdl(dbType: SupportedDbType, qualified: string): string {
  switch (dbType) {
    case 'MySQL':
      return `CREATE TABLE ${qualified} (
        id BIGINT NOT NULL PRIMARY KEY COMMENT '客户主键',
        name VARCHAR(120) NOT NULL COMMENT '客户名称',
        email VARCHAR(200) NULL COMMENT '联系邮箱',
        level INT NOT NULL DEFAULT 1 COMMENT '客户等级'
      ) COMMENT '库节点回归-客户表'`
    case 'PostgreSQL':
      return `CREATE TABLE ${qualified} (
        id BIGINT NOT NULL PRIMARY KEY,
        name VARCHAR(120) NOT NULL,
        email VARCHAR(200) NULL,
        level INTEGER NOT NULL DEFAULT 1
      )`
    case 'Oracle':
      return `CREATE TABLE ${qualified} (
        ID NUMBER(18) NOT NULL PRIMARY KEY,
        NAME VARCHAR2(120) NOT NULL,
        EMAIL VARCHAR2(200) NULL,
        LEVEL_NO NUMBER(9) DEFAULT 1 NOT NULL
      )`
    case 'SQLServer':
      return `CREATE TABLE ${qualified} (
        id BIGINT NOT NULL PRIMARY KEY,
        name NVARCHAR(120) NOT NULL,
        email NVARCHAR(200) NULL,
        level INT NOT NULL DEFAULT 1
      )`
  }
}

/** 订单表带真实外键，ER 图 / ER 建模 / 数据字典都靠它验证关系是否被反向解析出来。 */
function orderDdl(dbType: SupportedDbType, qualified: string, customerQualified: string, fkName: string): string {
  const fk = quote(dbType, fkName)
  switch (dbType) {
    case 'MySQL':
      return `CREATE TABLE ${qualified} (
        id BIGINT NOT NULL PRIMARY KEY COMMENT '订单主键',
        customer_id BIGINT NOT NULL COMMENT '所属客户',
        amount DECIMAL(12,2) NOT NULL COMMENT '订单金额',
        CONSTRAINT ${fk} FOREIGN KEY (customer_id) REFERENCES ${customerQualified}(id)
      ) COMMENT '库节点回归-订单表'`
    case 'PostgreSQL':
      return `CREATE TABLE ${qualified} (
        id BIGINT NOT NULL PRIMARY KEY,
        customer_id BIGINT NOT NULL,
        amount NUMERIC(12,2) NOT NULL,
        CONSTRAINT ${fk} FOREIGN KEY (customer_id) REFERENCES ${customerQualified}(id)
      )`
    case 'Oracle':
      return `CREATE TABLE ${qualified} (
        ID NUMBER(18) NOT NULL PRIMARY KEY,
        CUSTOMER_ID NUMBER(18) NOT NULL,
        AMOUNT NUMBER(12,2) NOT NULL,
        CONSTRAINT ${fk} FOREIGN KEY (CUSTOMER_ID) REFERENCES ${customerQualified}(ID)
      )`
    case 'SQLServer':
      return `CREATE TABLE ${qualified} (
        id BIGINT NOT NULL PRIMARY KEY,
        customer_id BIGINT NOT NULL,
        amount DECIMAL(12,2) NOT NULL,
        CONSTRAINT ${fk} FOREIGN KEY (customer_id) REFERENCES ${customerQualified}(id)
      )`
  }
}

/** 客户等级列在 Oracle 上必须改名：LEVEL 是保留字。 */
/**
 * monaco 的 .view-lines 用 &nbsp;（U+00A0）等渲染空格，直接 toContain('CREATE TABLE')
 * 会因为空格字符不同而假失败。和 spec 24 的 getEditorValue 保持同一套归一化。
 */
function normalizeMonacoText(text: string): string {
  return text.replace(/[   -   　]/g, ' ')
}

function levelColumn(dbType: SupportedDbType): string {
  return dbType === 'Oracle' ? 'LEVEL_NO' : 'level'
}

async function createFixture(
  request: APIRequestContext,
  dbType: SupportedDbType,
): Promise<DbNodeFixture> {
  const database = requireDatabase(dbType)
  const runId = createRunId()
  const suffix = runId.replace(/[^a-zA-Z0-9_]/g, '_').slice(-8).toLowerCase()
  const connectionName = dbType === 'MySQL'
    ? mysqlOwnedObjectName(runId, 'dbnode_connection')
    : `E2E-DbNode-${dbType}-${runId}`
  const dataDir = path.resolve(process.cwd(), '..', '.data', `dbnode-e2e-${dbType}-${suffix}`)
  const downloadDir = path.join(dataDir, 'downloads')
  await fs.mkdir(downloadDir, { recursive: true })

  const dataSourceId = await apiCreateDataSource(request, {
    ...database,
    name: connectionName,
  })

  const databaseName = DB_NODE[dbType]
  const defaultSchema = dbType === 'PostgreSQL' ? 'public' : dbType === 'SQLServer' ? 'dbo' : dbType === 'Oracle' ? databaseName : undefined
  const altSchema = HAS_ALT_SCHEMA[dbType] ? `e2e_alt_${suffix}` : undefined

  const rawCustomer = dbType === 'MySQL' ? mysqlOwnedObjectName(runId, 'customer') : `dbn_customer_${suffix}`
  const rawOrder = dbType === 'MySQL' ? mysqlOwnedObjectName(runId, 'order') : `dbn_order_${suffix}`
  const rawAlt = `dbn_alt_${suffix}`
  const customerTable = dbType === 'Oracle' ? rawCustomer.toUpperCase() : rawCustomer
  const orderTable = dbType === 'Oracle' ? rawOrder.toUpperCase() : rawOrder
  const altTable = altSchema ? rawAlt : undefined

  // 刻意不传 schemaName：库节点作用域下 schemaName 就是 undefined，
  // 建表全部走显式限定名，避免依赖会话上下文。
  const db = new RealDbTestContext(
    request,
    { dataSourceId, databaseName, dbType: database.dbType },
    runId,
  )

  const fixture: DbNodeFixture = {
    dbType,
    dataSourceId,
    connectionName,
    databaseName,
    defaultSchema,
    altSchema,
    customerTable,
    orderTable,
    altTable,
    customerIndex: dbType === 'MySQL'
      ? mysqlOwnedObjectName(runId, 'customer_level_idx')
      : `idx_${customerTable}_lvl`.slice(0, 28),
    orderIndex: dbType === 'MySQL'
      ? mysqlOwnedObjectName(runId, 'order_customer_idx')
      : `idx_${orderTable}_cust`.slice(0, 28),
    foreignKeyName: dbType === 'MySQL'
      ? mysqlOwnedObjectName(runId, 'order_customer_fk')
      : (dbType === 'Oracle' ? `FK_${suffix}_ORD_CUST`.toUpperCase() : `fk_${suffix}_ord_cust`).slice(0, 30),
    dataDir,
    downloadDir,
    db,
    runId,
    suffix,
  }

  const customerQ = qualify(dbType, defaultSchema, customerTable)
  const orderQ = qualify(dbType, defaultSchema, orderTable)

  let setupError: unknown
  try {
    await db.execute(customerDdl(dbType, customerQ))
    await db.execute(orderDdl(dbType, orderQ, customerQ, fixture.foreignKeyName))
    await db.execute(
      `CREATE INDEX ${quote(dbType, fixture.customerIndex)} ON ${customerQ} (${quote(dbType, levelColumn(dbType))})`,
    )
    const lvl = quote(dbType, levelColumn(dbType))
    await db.execute(
      `INSERT INTO ${customerQ} (${quote(dbType, 'id')}, ${quote(dbType, 'name')}, ${quote(dbType, 'email')}, ${lvl})`
        + ` VALUES (1, 'dbnode-alpha', 'alpha@e2e.local', 3)`)
    await db.execute(
      `INSERT INTO ${customerQ} (${quote(dbType, 'id')}, ${quote(dbType, 'name')}, ${quote(dbType, 'email')}, ${lvl})`
        + ` VALUES (2, 'dbnode-beta', 'beta@e2e.local', 5)`)
    await db.execute(
      `INSERT INTO ${orderQ} (${quote(dbType, 'id')}, ${quote(dbType, 'customer_id')}, ${quote(dbType, 'amount')})`
        + ` VALUES (11, 1, 199.99)`)
    await db.execute(
      `INSERT INTO ${orderQ} (${quote(dbType, 'id')}, ${quote(dbType, 'customer_id')}, ${quote(dbType, 'amount')})`
        + ` VALUES (12, 2, 88.50)`)

    // CATALOG_THEN_SCHEMA：再挂一个 schema + 一张表。库节点作用域必须能看到它，
    // schema 节点作用域必须看不到 —— 这就是「库级 ⊋ schema 级」的可观测证据。
    if (altSchema && altTable) {
      await db.execute(`CREATE SCHEMA ${quote(dbType, altSchema)}`)
      const altQ = qualify(dbType, altSchema, altTable)
      await db.execute(
        `CREATE TABLE ${altQ} (${quote(dbType, 'id')} INT NOT NULL PRIMARY KEY, ${quote(dbType, 'tag')} VARCHAR(60) NOT NULL)`)
      await db.execute(`INSERT INTO ${altQ} (${quote(dbType, 'id')}, ${quote(dbType, 'tag')}) VALUES (1, 'alt-scope-${suffix}')`)
    }

    await apiEvictMetadataCache(request, dataSourceId)
    return fixture
  } catch (error) {
    setupError = error
    throw error
  } finally {
    if (dbType === 'MySQL' && setupError !== undefined) {
      try {
        await cleanupFixture(request, fixture)
      } catch (cleanupError) {
        throw new AggregateError([setupError, cleanupError], 'MySQL 夹具初始化与回滚均失败')
      }
    }
  }
}

/**
 * 清理。Oracle 不认 `DROP TABLE IF EXISTS`，所以不能用 db.registerDropTable，
 * 一律显式 DROP 并允许「对象不存在」失败；最后回查确认真删掉了。
 */
async function cleanupFixture(request: APIRequestContext, fixture: DbNodeFixture): Promise<void> {
  const { dbType, defaultSchema, altSchema } = fixture
  if (dbType === 'MySQL') {
    // 创建顺序是目录 → 数据源 → 表 → 备份 → 工具记录；这里统一反转执行，且必须在
    // 删除数据源前通过 information_schema 与刷新后的 metadata 双重确认表已消失。
    const mysqlTablesInCreationOrder = [
      fixture.customerTable,
      fixture.orderTable,
      mysqlOwnedObjectName(fixture.runId, 'fresh'),
      mysqlOwnedObjectName(fixture.runId, 'ddl_replay'),
      mysqlOwnedObjectName(fixture.runId, 'generator'),
      mysqlOwnedObjectName(fixture.runId, 'transfer_dest'),
    ]
    const mysqlActions = [
      {
        label: 'remove MySQL temp dir',
        run: () => fs.rm(fixture.dataDir, { recursive: true, force: true }),
      },
      {
        label: 'delete MySQL datasource',
        run: () => apiDeleteDataSource(request, fixture.dataSourceId).then(() => undefined),
      },
      {
        label: 'drop and verify MySQL tables',
        run: () => cleanupMysqlTablesAndVerify(request, fixture, mysqlTablesInCreationOrder),
      },
      {
        label: 'delete and verify MySQL backup',
        run: () => cleanupMysqlBackupsAndVerify(
          request,
          fixture,
          mysqlOwnedObjectName(fixture.runId, 'dbnode_backup'),
        ),
      },
      {
        label: 'delete and verify MySQL tool records',
        run: () => cleanupMysqlToolRecordsAndVerify(request, fixture),
      },
    ]
    const failures = await collectCleanupFailures([...mysqlActions].reverse())
    if (failures.length) {
      throw new Error(`MySQL 夹具清理失败: ${failures.map(f => `${f.label}: ${f.error}`).join('; ')}`)
    }
    return
  }

  // 只容忍「对象本来就不在」，其它错误必须冒出来 —— 否则清理失败会退化成
  // 「表还在」这种没有根因的报错。
  const drop = async (schema: string | undefined, table: string) => {
    const q = qualify(dbType, schema, table)
    try {
      await fixture.db.execute(dbType === 'Oracle' ? `DROP TABLE ${q} CASCADE CONSTRAINTS` : `DROP TABLE ${q}`)
    } catch (error) {
      if (!isMissingObjectError(error)) throw error
    }
  }
  const actions = [
    // 先删子表：订单表有指向客户表的外键。
    { label: 'drop order table', run: () => drop(defaultSchema, fixture.orderTable) },
    { label: 'drop customer table', run: () => drop(defaultSchema, fixture.customerTable) },
    ...(altSchema && fixture.altTable
      ? [
          { label: 'drop alt table', run: () => drop(altSchema, fixture.altTable!) },
          {
            label: 'drop alt schema',
            run: async () => {
              try {
                await fixture.db.execute(`DROP SCHEMA ${quote(dbType, altSchema)}`)
              } catch (error) {
                if (!isMissingObjectError(error)) throw error
              }
            },
          },
        ]
      : []),
    {
      label: 'verify tables removed',
      run: async () => {
        await apiEvictMetadataCache(request, fixture.dataSourceId).catch(() => undefined)
        const remaining = await apiGetTables(request, fixture.dataSourceId, fixture.databaseName)
        const leftovers = [fixture.customerTable, fixture.orderTable, fixture.altTable]
          .filter((name): name is string => Boolean(name))
          .filter(name => remaining.includes(name))
        if (leftovers.length) throw new Error(`夹具表未清理干净: ${leftovers.join(', ')}`)
      },
    },
    { label: 'delete datasource', run: () => apiDeleteDataSource(request, fixture.dataSourceId).then(() => undefined) },
    {
      label: 'remove temp dir',
      run: () => fs.rm(fixture.dataDir, { recursive: true, force: true }),
    },
  ]
  const failures = await collectCleanupFailures(actions)
  if (failures.length) {
    throw new Error(`${fixture.dbType} 夹具清理失败: ${failures.map(f => `${f.label}: ${f.error}`).join('; ')}`)
  }
}

type TreeTargets = {
  connection: ObjectTreeNodeTarget
  /** 库节点 —— 本 spec 全部右键都打在它身上 */
  database: ObjectTreeNodeTarget
  /** schema 节点（仅 CATALOG_THEN_SCHEMA / Oracle 有），用来做作用域对照 */
  schema?: ObjectTreeNodeTarget
  folder: ObjectTreeNodeTarget
}

function treeTargets(fixture: DbNodeFixture): TreeTargets {
  const { connectionName, databaseName, dbType, defaultSchema } = fixture
  const connection: ObjectTreeNodeTarget = { type: 'connection', name: connectionName }
  const database: ObjectTreeNodeTarget = { type: 'database', name: databaseName, parentNames: [connectionName] }
  // Oracle 的库节点本身就是 schema，树上没有独立 schema 层。
  const schema = dbType === 'PostgreSQL' || dbType === 'SQLServer'
    ? ({ type: 'schema', name: defaultSchema!, parentNames: [connectionName, databaseName] } as ObjectTreeNodeTarget)
    : undefined
  const folder: ObjectTreeNodeTarget = {
    type: 'folder',
    name: TABLE_FOLDER,
    parentNames: schema ? [connectionName, databaseName, defaultSchema!] : [connectionName, databaseName],
  }
  return { connection, database, schema, folder }
}

async function clearObjectTreeSearch(page: Page): Promise<void> {
  const search = page.locator('.left-panel .tree-search input').first()
  await expect(search, '对象树搜索框必须可见').toBeVisible({ timeout: 15_000 })
  if (await search.inputValue()) await search.fill('')
  await expect(
    page.locator('.left-panel .resource-tree .el-tree-node.is-hidden'),
    '清空搜索后对象树节点不应继续被过滤隐藏',
  ).toHaveCount(0, { timeout: 15_000 })
}

async function scrollTreeNodeIntoView(node: Locator, message: string, timeout = 30_000): Promise<void> {
  await expect(node, message).toHaveCount(1, { timeout })
  await expect(node, `${message}（节点仍被搜索过滤）`).not.toHaveClass(/\bis-hidden\b/, { timeout })
  const row = node.locator(':scope > .el-tree-node__content > .tree-row').first()
  await expect(row, message).toBeVisible({ timeout })
  // 对象树库列表是渐进渲染的：单次 scrollIntoViewIfNeeded 滚到位后，
  // 后续插入的兄弟节点会把目标顶出 viewport（SQLServer 14 个库时实测必现，
  // MySQL 几十个库时更极端）。滚动+断言必须整体重试到树渲染稳定为止；
  // 内层滚动用短超时（默认 actionTimeout 15s 会让单次失败吃满整个重试预算，
  // 30s 只够 2 轮），让 toPass 在总预算内多轮滚动。
  await expect(async () => {
    await row.scrollIntoViewIfNeeded({ timeout: 5_000 })
    await expect(row).toBeInViewport({ timeout: 2_000 })
  }, `${message}（滚动后仍不在 viewport）`).toPass({ timeout })
}

async function loadTableBatchesUntilVisible(
  page: Page,
  targets: TreeTargets,
  tableName: string,
): Promise<void> {
  await clearObjectTreeSearch(page)
  await ensureDatabaseVisible(page, targets)
  await expandTreeNode(page, targets.database, 40_000)
  if (targets.schema) {
    const schemaNode = treeNode(page, targets.schema)
    await scrollTreeNodeIntoView(schemaNode, `schema 节点不可见: ${String(targets.schema.name)}`, 40_000)
    await expandTreeNode(page, targets.schema, 40_000)
  }
  const folderNode = treeNode(page, targets.folder)
  await scrollTreeNodeIntoView(folderNode, '表目录不可见', 60_000)
  await expandTreeNode(page, targets.folder, 60_000)

  const tableTarget: ObjectTreeNodeTarget = {
    type: 'table',
    name: tableName,
    parentNames: targets.folder.parentNames
      ? [...targets.folder.parentNames, TABLE_FOLDER]
      : [TABLE_FOLDER],
  }
  const table = treeNode(page, tableTarget)
  for (let batch = 0; (await table.count()) === 0; batch += 1) {
    if (batch >= 40) throw new Error(`加载 40 批后仍未找到表 ${tableName}`)

    const loadMoreRow = folderNode
      .locator(':scope > .el-tree-node__children > .el-tree-node > .el-tree-node__content > .tree-row.is-load-more')
      .first()
    await expect(loadMoreRow, `未找到表 ${tableName}，且对象树已无“加载更多”节点`).toBeVisible({ timeout: 10_000 })
    const previousText = await loadMoreRow.textContent()
    await loadMoreRow.scrollIntoViewIfNeeded()
    await expect(loadMoreRow, '“加载更多”节点滚动后应在 viewport 内').toBeInViewport({ timeout: 10_000 })
    await loadMoreRow.click()
    await expect.poll(async () => {
      if ((await table.count()) > 0) return true
      const nextText = await folderNode
        .locator(':scope > .el-tree-node__children > .el-tree-node > .el-tree-node__content > .tree-row.is-load-more')
        .first()
        .textContent()
        .catch(() => null)
      return nextText === null || nextText !== previousText
    }, { timeout: 10_000, message: '对象树“加载更多”未推进' }).toBe(true)
  }
  await scrollTreeNodeIntoView(table, `表节点不可见: ${tableName}`, 30_000)
}

async function openWorkspace(page: Page, fixture: DbNodeFixture): Promise<TreeTargets> {
  await page.addInitScript(() => {
    sessionStorage.setItem('session.localUnlocked', '1')
    localStorage.setItem('workbench.aiPanelCollapsed', 'true')
    localStorage.setItem('workbench.outputPanelCollapsed', 'true')
  })
  await page.goto(`/workspace?connectionId=${fixture.dataSourceId}`)
  await expect(page.locator('.workbench-main, .editor').first()).toBeVisible({ timeout: 20_000 })
  const targets = treeTargets(fixture)
  await ensureDatabaseVisible(page, targets)
  return targets
}

/** 库节点右键前清空过滤，展开并滚动到真实可点击位置。 */
async function ensureDatabaseVisible(page: Page, targets: TreeTargets): Promise<void> {
  await clearObjectTreeSearch(page)
  const connectionNode = treeNode(page, targets.connection)
  await scrollTreeNodeIntoView(connectionNode, `数据源节点不可见: ${String(targets.connection.name)}`, 40_000)
  await expandTreeNode(page, targets.connection, 40_000)
  await scrollTreeNodeIntoView(
    treeNode(page, targets.database),
    `库节点不可见: ${String(targets.database.name)}`,
    30_000,
  )
}

async function openDbNodeMenu(page: Page, targets: TreeTargets, labels: string[]): Promise<void> {
  await ensureDatabaseVisible(page, targets)
  await openTreeContextMenu(page, targets.database, 30_000)
  await clickContextMenuPath(page, labels, 20_000)
}

/**
 * 在弹窗某个 el-form-item 的下拉里选一项。这些 el-select 有的 teleported、有的没有，
 * 所以下拉项在 page 级找而不是在容器里找。
 */
async function selectInFormItem(
  scope: Locator,
  label: string,
  option: string | RegExp,
): Promise<void> {
  const page = scope.page()
  const select = scope.locator('.el-form-item').filter({ hasText: label }).first().locator('.el-select').first()
  await expect(select, `应有「${label}」下拉`).toBeVisible({ timeout: 30_000 })
  await select.click()
  const item = page
    .locator('.el-select-dropdown:visible .el-select-dropdown__item')
    .filter({ hasText: option })
    .last()
  await expect(item, `「${label}」下拉里应有 ${option}`).toBeVisible({ timeout: 60_000 })
  await item.click()
  await expect(select, `「${label}」应已选中 ${option}`).toContainText(option, { timeout: 20_000 })
  // multiple 的 el-select 选完不会自己收起下拉，浮层会盖住下方按钮（实测挡住「开始对比」）。
  // 这里点弹窗标题栏这种中性区域触发 clickoutside 收起浮层；不用 Escape，
  // 因为 el-dialog 默认 close-on-press-escape=true，会把整个弹窗一起关掉。
  if (await page.locator('.el-select-dropdown:visible').first().isVisible().catch(() => false)) {
    const neutral = scope.locator('.el-dialog__header, .el-drawer__header').first()
    if (await neutral.isVisible().catch(() => false)) await neutral.click({ position: { x: 4, y: 4 } })
    else await scope.locator('.el-form-item').filter({ hasText: label }).first().locator('.el-form-item__label').first().click()
    await expect(
      page.locator('.el-select-dropdown:visible'),
      `「${label}」下拉应已收起`,
    ).toHaveCount(0, { timeout: 10_000 })
  }
}

async function closeTopDialog(page: Page): Promise<void> {
  const dialog = page.locator('.el-dialog:visible, .el-drawer:visible').last()
  if (!(await dialog.isVisible().catch(() => false))) return
  const closeBtn = dialog.locator('.el-dialog__headerbtn, .el-drawer__close-btn').first()
  if (await closeBtn.isVisible().catch(() => false)) await closeBtn.click()
  else await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden({ timeout: 15_000 }).catch(() => undefined)
}

for (const dbType of ['MySQL', 'PostgreSQL', 'Oracle', 'SQLServer'] as const) {
  test.describe(`数据库节点右键菜单真实回归 - ${dbType}`, () => {
    test.describe.configure({ mode: 'serial', retries: 0 })

    let fixture: DbNodeFixture
    let originalSqlSafety: { guardEnabled: boolean; readOnlyDefault: boolean } | undefined
    /**
     * 夹具里的 RealDbTestContext 会一直持有这个 APIRequestContext，而 Playwright
     * 禁止把 beforeAll 注入的 { request } 带进用例体（"Fixture { request } from
     * beforeAll cannot be reused in a test"）。所以按官方建议自己建一个、在
     * afterAll 里 dispose。
     */
    let apiContext: APIRequestContext

    test.beforeAll(async ({ playwright }) => {
      test.skip(!getDatabaseByType(dbType), `未配置真实 ${dbType} 数据库`)
      apiContext = await playwright.request.newContext()
      // 备份 / 同步 / 生成都要写库，先放开只读守卫，结束后恢复原值。
      originalSqlSafety = await apiGetSqlSafety(apiContext).catch(() => undefined)
      if (originalSqlSafety?.readOnlyDefault || originalSqlSafety?.guardEnabled) {
        await apiUpdateSqlSafety(apiContext, { guardEnabled: false, readOnlyDefault: false })
      }
      fixture = await createFixture(apiContext, dbType)
    })

    test.afterAll(async () => {
      if (dbType === 'MySQL') {
        let failures: Awaited<ReturnType<typeof collectCleanupFailures>> = []
        try {
          failures = await collectCleanupFailures([
            {
              label: 'cleanup MySQL fixture',
              run: async () => {
                if (fixture) await cleanupFixture(apiContext, fixture)
              },
            },
            {
              label: 'restore SQL safety',
              run: async () => {
                if (originalSqlSafety) await apiUpdateSqlSafety(apiContext, originalSqlSafety)
              },
            },
          ])
        } finally {
          await apiContext?.dispose()
        }
        if (failures.length) {
          throw new Error(`MySQL afterAll 清理失败: ${failures.map(f => `${f.label}: ${f.error}`).join('; ')}`)
        }
        return
      }

      try {
        if (fixture) await cleanupFixture(apiContext, fixture)
        if (originalSqlSafety) await apiUpdateSqlSafety(apiContext, originalSqlSafety).catch(() => undefined)
      } finally {
        await apiContext?.dispose()
      }
    })

    test.beforeEach(({ errorMonitor }) => {
      test.setTimeout(300_000)
      // 工作台销毁编辑器时会取消尚未完成的内联补全；只认领该精确端点的取消类错误，
      // 其它 endpoint 或其它失败原因仍由全局 requestfailed 门禁报告。
      errorMonitor.allowRequestFailure(
        /\/api\/ai\/inline-complete(?:\?|$)/,
        /(?:ERR_ABORTED|aborted|cancelled|canceled)/i,
      )
    })

    test('库节点作用域 = 全部 schema 并集（前置口径校验）', async ({ request }) => {
      const dbScope = await apiGetTables(request, fixture.dataSourceId, fixture.databaseName)
      expect(dbScope, '库节点表列表应包含夹具客户表').toContain(fixture.customerTable)
      expect(dbScope, '库节点表列表应包含夹具订单表').toContain(fixture.orderTable)

      if (fixture.altSchema && fixture.altTable && fixture.defaultSchema) {
        // 库级能看到 alt schema 的表，schema 级看不到 —— 这个差值是后面所有工具断言的基准。
        expect(dbScope, '库节点应能看到另一个 schema 的表').toContain(fixture.altTable)
        const schemaScope = await apiGetTables(
          request,
          fixture.dataSourceId,
          fixture.databaseName,
          fixture.defaultSchema,
        )
        expect(schemaScope, 'schema 节点不应看到另一个 schema 的表').not.toContain(fixture.altTable)
        expect(schemaScope).toContain(fixture.customerTable)
        expect(dbScope.length, '库级并集必须严格大于 schema 级').toBeGreaterThan(schemaScope.length)
      }

      // 外键真实落库，供 ER 图 / ER 建模 / 数据字典断言复用。
      const detail = (await apiGetTableDetail(
        request,
        fixture.dataSourceId,
        fixture.orderTable,
        fixture.databaseName,
        fixture.defaultSchema,
      )) as TableDetail
      expect(detail.columns.map(c => c.columnName.toLowerCase())).toContain('customer_id')
      expect(
        (detail.foreignKeys ?? []).some(
          fk => fk.referencedTableName?.toLowerCase() === fixture.customerTable.toLowerCase(),
        ),
        `订单表应有指向客户表的外键: ${JSON.stringify(detail.foreignKeys)}`,
      ).toBeTruthy()
      if (COMMENT_READBACK[dbType]) {
        expect(detail.tableComment || '').toContain('库节点回归')
      }
    })

    test('切换为当前数据库 / 打开 SQL 窗口 / 刷新 / 复制库名：真实生效而不只是能点', async ({ page, request, context }) => {
      const targets = await openWorkspace(page, fixture)
      await context.grantPermissions(['clipboard-read', 'clipboard-write'], {
        origin: new URL(page.url()).origin,
      })

      // 1) 切换为当前数据库：工具栏的库下拉（.sql-db-select）真的切到该库。
      //    这是执行上下文的唯一可见落点 —— setExecutionContext 写进 TabStore 后
      //    由 selectedWorkbenchDb 双向绑定回显。
      await openDbNodeMenu(page, targets, ['切换为当前数据库'])
      // el-select 的选中值渲染在 span 里，filterable 的 input 本身是空的，
      // 所以断言下拉控件的文本而不是 inputValue()。
      await expect(page.locator('.sql-db-select').first()).toContainText(fixture.databaseName, {
        timeout: 20_000,
      })

      // 2) 打开 SQL 窗口：新开 Tab，且在该库上下文里能真实执行查询
      const tabsBefore = await page.locator('.wb-tab-bar .el-tabs__item').count()
      await openDbNodeMenu(page, targets, ['打开 SQL 窗口'])
      await expect
        .poll(async () => page.locator('.wb-tab-bar .el-tabs__item').count(), {
          timeout: 20_000,
          message: '打开 SQL 窗口应新增一个 Tab',
        })
        .toBeGreaterThan(tabsBefore)
      const host = page.locator('.sql-monaco-host, .monaco-editor').first()
      await expect(host).toBeVisible({ timeout: 20_000 })
      await host.click()
      await page.keyboard.press('Control+a')
      const probeSql = `SELECT COUNT(*) AS c FROM ${qualify(dbType, fixture.defaultSchema, fixture.customerTable)}`
      await page.keyboard.insertText(probeSql)

      // Monaco 挂载完成前 insertText 会打进空处，编辑器留空 —— 此时点运行只会弹
      // 「请输入 SQL」而不发请求，下面的 waitForResponse 就会白等 60s 才超时。
      // MySQL 的 testdata 有 397 张表，schema-hint 拖慢挂载，这条路径实测会偶发。
      // 所以先确认编辑器真的收到了这条 SQL，没收到就重新聚焦重输。
      // 注意：应用没有把 monaco 挂到 window 上（Vite 模块构建），只能读渲染出来的
      // .view-lines 文本；Monaco 用 &nbsp; 渲染空格，比较前要归一化。
      const editorText = async () => {
        const raw = await host.locator('.view-lines').first().innerText().catch(() => '')
        return raw.replace(/ /g, ' ')
      }
      await expect
        .poll(
          async () => {
            if ((await editorText()).includes(fixture.customerTable)) return true
            await host.click()
            await page.keyboard.press('Control+a')
            await page.keyboard.insertText(probeSql)
            return (await editorText()).includes(fixture.customerTable)
          },
          { timeout: 30_000, message: 'SQL 窗口的编辑器应真的载入探针 SQL' },
        )
        .toBe(true)

      await host.click()
      await page.keyboard.press('Control+a')
      const [execResponse] = await Promise.all([
        page.waitForResponse(
          res => res.url().includes('/api/sql/execute') && res.request().method() === 'POST',
          { timeout: 60_000 },
        ),
        page.locator('.sql-action-btn.sql-ico-run').first().click(),
      ])
      const execJson = await execResponse.json()
      expect(execJson.code, JSON.stringify(execJson).slice(0, 600)).toBe(200)
      expect(execJson.data?.success, JSON.stringify(execJson).slice(0, 600)).toBe(true)
      const rows = execJson.data?.data ?? execJson.data?.batchItems?.[0]?.data
      const countValue = Number(Object.values((rows?.[0] ?? {}) as Record<string, unknown>)[0])
      expect(countValue, 'SQL 窗口在库上下文下应查到 2 行客户数据').toBe(2)

      // 3) 刷新：新建的表在刷新后出现在树上（真实元数据重载，不是缓存）
      const freshTable = dbType === 'MySQL'
        ? mysqlOwnedObjectName(fixture.runId, 'fresh')
        : dbType === 'Oracle'
          ? `DBN_FRESH_${fixture.suffix}`.toUpperCase()
          : `dbn_fresh_${fixture.suffix}`
      const freshQ = qualify(dbType, fixture.defaultSchema, freshTable)
      await fixture.db.execute(`CREATE TABLE ${freshQ} (${quote(dbType, 'id')} INT NOT NULL PRIMARY KEY)`)
      try {
        const freshNode = treeNode(page, {
          type: 'table',
          name: expectedName(dbType, freshTable),
          parentNames: targets.folder.parentNames
            ? [...targets.folder.parentNames, TABLE_FOLDER]
            : [TABLE_FOLDER],
        })
        // 「刷新」只保证发起一次元数据重载，不保证这一次就把新表带回来：
        // 后端冷缓存时 Oracle 是整实例扫描，前端可能在重载完成前就渲染完树，
        // 于是首次点刷新之后树上还是旧列表（重启后端后的第一次跑必现）。
        // 单纯加长超时没用——要等的不是渲染，是"再刷一次"，所以整段重试。
        await expect(async () => {
          await openDbNodeMenu(page, targets, ['刷新'])
          await loadTableBatchesUntilVisible(page, targets, expectedName(dbType, freshTable))
          const search = page.locator('.left-panel .tree-search input').first()
          await expect(search).toBeVisible({ timeout: 15_000 })
          await search.fill(freshTable)
          await expect(freshNode).toBeVisible({ timeout: 20_000 })
        }).toPass({ timeout: 150_000, intervals: [1_000, 2_000, 5_000] })
        await clearObjectTreeSearch(page)
      } finally {
        if (dbType === 'MySQL') {
          await cleanupMysqlTablesAndVerify(request, fixture, [freshTable])
        } else {
          await fixture.db
            .execute(dbType === 'Oracle' ? `DROP TABLE ${freshQ} CASCADE CONSTRAINTS` : `DROP TABLE ${freshQ}`)
            .catch(() => undefined)
          await apiEvictMetadataCache(request, fixture.dataSourceId).catch(() => undefined)
        }
      }

      // 4) 复制库名：剪贴板内容就是库节点名
      await openDbNodeMenu(page, targets, ['复制库名'])
      await expect
        .poll(async () => page.evaluate(() => navigator.clipboard.readText()).catch(() => ''), {
          timeout: 20_000,
          message: '剪贴板应写入库名',
        })
        .toContain(fixture.databaseName)
    })

    test('ER 图：库级逆向渲染出两张表节点与外键关系', async ({ page }) => {
      const targets = await openWorkspace(page, fixture)
      await openDbNodeMenu(page, targets, ['ER 图'])
      // 库里表多时（MySQL testdata 近 400 张、PG postgres 206 张）会先弹「表数量较多」
      // 确认，这是刻意加的性能闸门：库级 ER 是逐表 getTableDetail，不设闸门会打爆后端。
      //
      // 不能用 `isVisible({ timeout })` 判断闸门在不在：isVisible 是即时断言，timeout 不生效，
      // 弹框还没绘制出来就会拿到 false，于是跳过点击、确认框一直挡着，ER 图永远不出现
      // （表现就是 .er-dialog 找不到，而且没有任何报错 toast）。
      const dialog = page.locator('.el-dialog.er-dialog, .er-dialog').last()
      const erConfirm = page.locator('.el-message-box:visible').filter({ hasText: '表数量较多' }).last()
      await expect(async () => {
        if (await erConfirm.count() > 0) {
          await erConfirm.getByRole('button', { name: '继续' }).click({ timeout: 5_000, noWaitAfter: true })
        }
        await expect(dialog).toBeVisible({ timeout: 3_000 })
      }).toPass({ timeout: 60_000, intervals: [500, 1_000, 2_000] })
      await expect(dialog.locator('.er-loading')).toHaveCount(0, { timeout: 120_000 })
      await expect(dialog.locator('.er-error')).toHaveCount(0)

      // 库级作用域必须把夹具的两张表都逆向出来，并解析出 FK 列
      const search = dialog.locator('input').first()
      if (await search.isVisible().catch(() => false)) await search.fill(fixture.orderTable)
      const orderNode = dialog.locator('.er-node').filter({ hasText: expectedName(dbType, fixture.orderTable) }).first()
      await expect(orderNode).toBeVisible({ timeout: 60_000 })
      await expect(orderNode.locator('.er-col-name').filter({ hasText: /customer_id/i })).toBeVisible({ timeout: 20_000 })
      await expect(orderNode.locator('.er-col-badge').filter({ hasText: 'FK' })).toBeVisible({ timeout: 20_000 })
      if (await search.isVisible().catch(() => false)) await search.fill(fixture.customerTable)
      await expect(
        dialog.locator('.er-node').filter({ hasText: expectedName(dbType, fixture.customerTable) }).first(),
      ).toBeVisible({ timeout: 60_000 })
      await closeTopDialog(page)
    })

    test('快速导出 Schema / Schema·DDL 子菜单：导出文件含库级并集的真实 DDL', async ({ page, context, request }) => {
      const targets = await openWorkspace(page, fixture)

      // 快速导出 Schema：真实落盘文件，内容含两张夹具表的 CREATE TABLE
      const quick = await captureDownload(
        page,
        async () => {
          await openDbNodeMenu(page, targets, ['快速导出 Schema'])
        },
        fixture.downloadDir,
      )
      const quickSql = await fs.readFile(quick.filePath, 'utf8')
      expect(quickSql, '快速导出应包含客户表 DDL').toContain(expectedName(dbType, fixture.customerTable))
      expect(quickSql, '快速导出应包含订单表 DDL').toContain(expectedName(dbType, fixture.orderTable))
      expect(quickSql.toUpperCase(), '导出内容应是真实 DDL').toContain('CREATE TABLE')
      if (fixture.altTable) {
        // 库节点作用域是并集：另一个 schema 的表也必须在导出里
        expect(quickSql, '库级导出应覆盖另一个 schema 的表').toContain(fixture.altTable)
      }

      // 仅导出表：同样真实落盘，且包含夹具表
      const tablesOnly = await captureDownload(
        page,
        async () => {
          await openDbNodeMenu(page, targets, ['Schema / DDL', '仅导出表'])
        },
        fixture.downloadDir,
      )
      const tablesOnlySql = await fs.readFile(tablesOnly.filePath, 'utf8')
      expect(tablesOnlySql).toContain(expectedName(dbType, fixture.customerTable))

      // 导出表和索引：必须比「仅导出表」多出索引定义（夹具建了具名索引）
      const withIndexes = await captureDownload(
        page,
        async () => {
          await openDbNodeMenu(page, targets, ['Schema / DDL', '导出表和索引'])
        },
        fixture.downloadDir,
      )
      const withIndexesSql = await fs.readFile(withIndexes.filePath, 'utf8')
      expect(
        withIndexesSql.toUpperCase().includes('CREATE INDEX')
          || withIndexesSql.toUpperCase().includes('CREATE UNIQUE INDEX')
          || withIndexesSql.includes(fixture.customerIndex.toUpperCase())
          || withIndexesSql.includes(fixture.customerIndex),
        `导出表和索引应含索引定义: ${withIndexesSql.slice(0, 600)}`,
      ).toBeTruthy()

      // 复制全部 DDL：剪贴板拿到与文件同源的真实 DDL
      await context.grantPermissions(['clipboard-read', 'clipboard-write'], {
        origin: new URL(page.url()).origin,
      })
      await openDbNodeMenu(page, targets, ['Schema / DDL', '复制全部 DDL'])
      await expect
        .poll(async () => page.evaluate(() => navigator.clipboard.readText()).catch(() => ''), {
          timeout: 60_000,
          message: '剪贴板应写入库级 DDL',
        })
        .toContain(expectedName(dbType, fixture.customerTable))

      // 发送到 SQL 编辑器：DDL 真的进了编辑器缓冲区
      await openDbNodeMenu(page, targets, ['Schema / DDL', '发送到 SQL 编辑器'])
      const editorText = page.locator('.sql-monaco-host .view-lines, .monaco-editor .view-lines').first()
      await expect(editorText).toBeVisible({ timeout: 20_000 })
      await expect
        .poll(async () => normalizeMonacoText((await editorText.textContent()) || '').toUpperCase(), {
          timeout: 60_000,
          message: '编辑器应收到 DDL 文本',
        })
        .toContain('CREATE TABLE')

      // 高级 DDL 导出…：弹窗真实打开且带库上下文
      await openDbNodeMenu(page, targets, ['Schema / DDL', '高级 DDL 导出…'])
      const advDialog = page.locator('.el-dialog:visible').last()
      await expect(advDialog).toBeVisible({ timeout: 20_000 })
      await expect(advDialog).toContainText(fixture.databaseName, { timeout: 20_000 })
      await closeTopDialog(page)

      // ── 导出的 DDL 必须真的能执行，不只是"包含表名" ──────────────────────
      // 只断言文本包含 CREATE TABLE 的话，语法错误的 DDL 一样能过：
      // 后端六处拼列定义原先都输出 `NOT NULL DEFAULT x`，Oracle 上直接 ORA-00907。
      // 这里把导出的客户表 DDL 改个表名重新执行一遍，用目标库自己的解析器做裁判。
      const replayTable = dbType === 'MySQL'
        ? mysqlOwnedObjectName(fixture.runId, 'ddl_replay')
        : fixture.db.objectName('ddl_replay').slice(0, 26)
      const replayName = dbType === 'Oracle' ? replayTable.toUpperCase() : replayTable
      const extracted = extractCreateTableStatement(tablesOnlySql, fixture.customerTable)
      expect(extracted, `导出内容里应能定位到客户表的 CREATE TABLE:\n${tablesOnlySql.slice(0, 800)}`)
        .toBeTruthy()
      // 导出的表名不带 schema 前缀，直接执行会落到连接的默认 schema（PG 的
      // search_path / Oracle 的登录用户），未必是夹具那个库。所以替换成限定名，
      // 让建表、回查元数据、删表三处指向同一个对象。
      const replaySql = extracted!.statement.replace(
        extracted!.nameToken,
        () => qualify(dbType, fixture.defaultSchema, replayName),
      )
      try {
        await fixture.db.execute(replaySql)
        // 建成了才算 DDL 有效：回查列定义，确认非空+默认值都被正确带过去
        const replayDetail = (await apiGetTableDetail(
          request,
          fixture.dataSourceId,
          replayName,
          fixture.databaseName,
          fixture.defaultSchema,
        )) as TableDetail
        const levelCol = (replayDetail.columns ?? []).find(
          c => (c.columnName || '').toUpperCase().startsWith('LEVEL'),
        )
        expect(levelCol, `重放建出的表应含等级列: ${JSON.stringify(replayDetail.columns)}`).toBeTruthy()
        expect(levelCol!.nullable, '等级列应保持 NOT NULL').toBeFalsy()
        // 默认值的回读形态各方言不一（Oracle 带尾空格、SQLServer 是 ((1))），
        // 所以只断言"非空"，确认 DEFAULT 子句没在导出/重放里被丢掉。
        expect(
          (levelCol!.defaultValue ?? '').trim(),
          `等级列的 DEFAULT 应被导出并重放: ${JSON.stringify(levelCol)}`,
        ).not.toBe('')
      } finally {
        if (dbType === 'MySQL') {
          await cleanupMysqlTablesAndVerify(request, fixture, [replayName])
        } else {
          await fixture.db.execute(`DROP TABLE ${qualify(dbType, fixture.defaultSchema, replayName)}`).catch(() => {})
        }
      }
    })

    test('数据字典：库级快速导出 HTML / Markdown 内容含真实表结构', async ({ page }) => {
      const targets = await openWorkspace(page, fixture)

      const html = await captureDownload(
        page,
        async () => {
          await openDbNodeMenu(page, targets, ['数据字典', '快速导出 HTML'])
        },
        fixture.downloadDir,
      )
      const htmlText = await fs.readFile(html.filePath, 'utf8')
      expect(htmlText.toLowerCase()).toContain('<html')
      expect(htmlText, '数据字典应含客户表').toContain(expectedName(dbType, fixture.customerTable))
      expect(htmlText, '数据字典应含订单表').toContain(expectedName(dbType, fixture.orderTable))
      // 列级信息必须真实落进字典，而不只是表名清单
      expect(htmlText.toLowerCase(), '数据字典应含真实列名').toContain('customer_id')
      if (COMMENT_READBACK[dbType]) {
        expect(htmlText, 'MySQL 上注释应回传到字典').toContain('库节点回归-客户表')
      }
      await closeTopDialog(page)

      const md = await captureDownload(
        page,
        async () => {
          await openDbNodeMenu(page, targets, ['数据字典', '快速导出 Markdown'])
        },
        fixture.downloadDir,
      )
      const mdText = await fs.readFile(md.filePath, 'utf8')
      // 后端 DataDictionaryServiceImpl.escMd 会给 Markdown 标点加反斜杠转义，
      // 表名里的下划线会变成 dbn\_customer\_xxx，断言前先还原。
      const mdPlain = mdText.replace(/\\([\\*_{}[\]<>()#+\-.!|~`])/g, '$1')
      expect(mdPlain, '数据字典 Markdown 应含客户表').toContain(expectedName(dbType, fixture.customerTable))
      expect(mdPlain, '数据字典 Markdown 应含订单表').toContain(expectedName(dbType, fixture.orderTable))
      expect(mdPlain.toLowerCase(), 'Markdown 应含真实列名').toContain('customer_id')
      expect(mdText).toMatch(/\|/)
      await closeTopDialog(page)

      // 打开数据字典…：弹窗里真实列出夹具两张表
      await openDbNodeMenu(page, targets, ['数据字典', '打开数据字典…'])
      const dictDialog = page.locator('.el-dialog:visible').filter({ hasText: '数据字典' }).last()
      await expect(dictDialog).toBeVisible({ timeout: 20_000 })
      await expect(dictDialog.locator('.conn-info')).toContainText(fixture.databaseName, { timeout: 30_000 })
      const dictSearch = dictDialog.locator('input').first()
      if (await dictSearch.isVisible().catch(() => false)) await dictSearch.fill(fixture.customerTable)
      await expect(
        dictDialog.locator('.dict-table-item').filter({ hasText: expectedName(dbType, fixture.customerTable) }).first(),
      ).toBeVisible({ timeout: 60_000 })
      await closeTopDialog(page)
    })

    test('批量数据生成 + 查看数据生成任务：真实写入行数与数据可回查', async ({ page, request }) => {
      const targets = await openWorkspace(page, fixture)
      const genTable = dbType === 'MySQL'
        ? mysqlOwnedObjectName(fixture.runId, 'generator')
        : dbType === 'Oracle'
          ? `DBN_GEN_${fixture.suffix}`.toUpperCase()
          : `dbn_gen_${fixture.suffix}`
      const genQ = qualify(dbType, fixture.defaultSchema, genTable)
      const nameCol = dbType === 'Oracle' ? 'GEN_NAME' : 'gen_name'
      const qtyCol = dbType === 'Oracle' ? 'GEN_QTY' : 'gen_qty'
      const strType = dbType === 'Oracle' ? 'VARCHAR2(120)' : dbType === 'SQLServer' ? 'NVARCHAR(120)' : 'VARCHAR(120)'
      const intType = dbType === 'Oracle' ? 'NUMBER(9)' : 'INT'
      await fixture.db.execute(
        `CREATE TABLE ${genQ} (${quote(dbType, 'id')} ${intType} NOT NULL PRIMARY KEY,`
          + ` ${quote(dbType, nameCol)} ${strType} NOT NULL, ${quote(dbType, qtyCol)} ${intType} NOT NULL)`,
      )
      try {
        await apiEvictMetadataCache(request, fixture.dataSourceId)
        await openDbNodeMenu(page, targets, ['批量数据生成…'])
        // 按标题/文案找弹窗不可靠：「更多工具与插件」目录弹窗里也列着"数据生成器"，
        // 命中哪个取决于挂载顺序。直接按组件根 .mock-generator 定位，唯一且稳定。
        const genDialog = page
          .locator('.el-dialog:visible')
          .filter({ has: page.locator('.mock-generator') })
          .last()
        await expect(genDialog, '数据生成器弹窗应打开').toBeVisible({ timeout: 30_000 })

        // 库上下文应已带入；只需选表
        const tableSelect = genDialog.locator('.el-form-item').filter({ hasText: '目标表' }).first().locator('.el-select').first()
        await expect(tableSelect).toBeVisible({ timeout: 30_000 })
        await tableSelect.click()
        const tableOption = page
          .locator('.el-select-dropdown:visible .el-select-dropdown__item')
          .filter({ hasText: expectedName(dbType, genTable) })
          .last()
        await expect(tableOption).toBeVisible({ timeout: 60_000 })
        await tableOption.click()

        // 规则表要真实加载出三列（后端 infer-generator-rules）
        await expect(genDialog.locator('.gen-rules .el-table__row')).toHaveCount(3, { timeout: 60_000 })

        const rowsInput = genDialog.locator('.el-form-item').filter({ hasText: '生成行数' }).locator('input').first()
        await rowsInput.fill('25')
        await rowsInput.press('Tab')

        // 按钮文案是「生成并插入」，点完还有一层 ElMessageBox 二次确认，
        // 之后走的是异步任务：POST /api/data-generator/tasks + 轮询。
        const genBtn = genDialog.getByRole('button', { name: '生成并插入' }).first()
        await expect(genBtn).toBeEnabled({ timeout: 20_000 })
        const taskCreated = page.waitForResponse(
          res => res.url().includes('/api/data-generator/tasks') && res.request().method() === 'POST',
          { timeout: 120_000 },
        )
        await genBtn.click()
        const confirmBox = page.locator('.el-message-box:visible').last()
        await expect(confirmBox).toContainText('确认生成', { timeout: 20_000 })
        await expect(confirmBox, '确认框应带上真实表名与行数').toContainText(expectedName(dbType, genTable))
        await confirmBox.getByRole('button', { name: /确定|确认/ }).first().click()
        const genResponse = await taskCreated
        expect(genResponse.ok(), await genResponse.text().catch(() => '')).toBeTruthy()

        // UI 侧要真的把任务跑到完成态并回显插入行数，而不是只弹「任务已创建」
        await expect(genDialog.locator('.gen-task')).toContainText('25 / 25 行', { timeout: 120_000 })

        // 真实回查：行数与数据形态都要对
        await expect
          .poll(
            async () => Number(await fixture.db.scalar(`SELECT COUNT(*) AS c FROM ${genQ}`).catch(() => 0)),
            { timeout: 120_000, message: '生成器应真实写入 25 行' },
          )
          .toBe(25)
        const sample = await fixture.db.query(
          dbType === 'Oracle'
            ? `SELECT ${quote(dbType, nameCol)}, ${quote(dbType, qtyCol)} FROM ${genQ} WHERE ROWNUM <= 5`
            : dbType === 'SQLServer'
              ? `SELECT TOP 5 ${quote(dbType, nameCol)}, ${quote(dbType, qtyCol)} FROM ${genQ}`
              : `SELECT ${quote(dbType, nameCol)}, ${quote(dbType, qtyCol)} FROM ${genQ} LIMIT 5`,
        )
        expect(sample.data.length).toBeGreaterThan(0)
        for (const row of sample.data) {
          const values = Object.values(row as Record<string, unknown>)
          expect(values.every(v => v !== null && v !== undefined && String(v).length > 0), JSON.stringify(row)).toBeTruthy()
        }
        await closeTopDialog(page)

        // 查看数据生成任务：任务列表里能看到刚才那次生成的真实记录
        await openDbNodeMenu(page, targets, ['查看数据生成任务'])
        const taskDialog = page
          .locator('.el-dialog:visible')
          .filter({ has: page.locator('.mock-generator') })
          .last()
        await expect(taskDialog, '数据生成任务弹窗应打开').toBeVisible({ timeout: 30_000 })
        await expect(
          taskDialog.locator('.gen-task-list, .el-table').filter({ hasText: expectedName(dbType, genTable) }).first(),
        ).toBeVisible({ timeout: 60_000 })
        await closeTopDialog(page)
      } finally {
        if (dbType === 'MySQL') {
          await cleanupMysqlTablesAndVerify(request, fixture, [genTable])
        } else {
          await fixture.db
            .execute(dbType === 'Oracle' ? `DROP TABLE ${genQ} CASCADE CONSTRAINTS` : `DROP TABLE ${genQ}`)
            .catch(() => undefined)
          await apiEvictMetadataCache(request, fixture.dataSourceId).catch(() => undefined)
        }
      }
    })

    test('ER 建模：库级表清单进入建模器并可真实逆向出夹具表结构', async ({ page }) => {
      const targets = await openWorkspace(page, fixture)
      await openDbNodeMenu(page, targets, ['ER 建模…'])
      const dialog = page.locator('.er-modeling-dialog, .el-dialog:visible').last()
      await expect(dialog).toBeVisible({ timeout: 30_000 })

      const customer = expectedName(dbType, fixture.customerTable)
      const order = expectedName(dbType, fixture.orderTable)

      // 库节点会预取库级（全部 schema 并集）表清单。表数 >50 时 ErModeling 不自动逆向，
      // 只提示「请筛选并选择需要逆向加载的表」——PostgreSQL 的 postgres 库实测 203 张表就走这条路。
      // 所以这里不能断言弹窗文本里直接出现表名（候选项在 teleport 出去的 el-select 下拉里），
      // 必须真的走一遍：下拉选中夹具表 → 只加载选中表 → 断言画布节点和列。
      const selector = dialog.locator('.er-table-selector')
      await expect(selector, 'ER 建模应有表选择器').toBeVisible({ timeout: 30_000 })
      await selector.click()
      const dropdown = page.locator('.el-select-dropdown:visible').last()
      await expect(dropdown).toBeVisible({ timeout: 30_000 })

      for (const name of [customer, order]) {
        const input = selector.locator('input').first()
        await input.fill(name)
        const option = dropdown.locator('.el-select-dropdown__item', { hasText: name }).first()
        // 候选项必须真的来自库级预取清单，而不是我们手输进去的
        await expect(option, `库级预取清单应包含夹具表 ${name}`).toBeVisible({ timeout: 30_000 })
        await option.click()
      }
      await page.keyboard.press('Escape')

      await dialog.getByRole('button', { name: '只加载选中表' }).click()

      // 画布真的渲染出这两张表的节点，且列是从数据库逆向来的真实列
      const customerNode = dialog.locator(`.er-node[data-table-name="${customer}"]`)
      const orderNode = dialog.locator(`.er-node[data-table-name="${order}"]`)
      await expect(customerNode, '画布应渲染夹具客户表节点').toBeVisible({ timeout: 90_000 })
      await expect(orderNode, '画布应渲染夹具订单表节点').toBeVisible({ timeout: 90_000 })
      await expect(customerNode.locator('.er-col[data-column-name]').first()).toBeVisible({ timeout: 30_000 })
      const customerCols = await customerNode.locator('.er-col[data-column-name]').count()
      expect(customerCols, '客户表应逆向出真实列').toBeGreaterThan(1)
      // 表计数与画布一致，确认不是只画了个空壳
      await expect(dialog.locator('.er-info')).toContainText('2 张表', { timeout: 30_000 })

      await closeTopDialog(page)
    })

    test('备份与恢复：库级备份表数=并集口径，且导出文件含真实数据', async ({ page, request }) => {
      const targets = await openWorkspace(page, fixture)
      const dbScope = await apiGetTables(request, fixture.dataSourceId, fixture.databaseName)
      const backupName = dbType === 'MySQL'
        ? mysqlOwnedObjectName(fixture.runId, 'dbnode_backup')
        : `e2e-dbnode-${dbType}-${fixture.suffix}`
      let backupId: number | undefined
      let backupFilePath: string | undefined
      let backupTaskId: string | undefined
      let restoreTaskId: string | undefined

      await openDbNodeMenu(page, targets, ['备份与恢复…'])
      const backupPage = page.locator('.backup-page')
      await expect(backupPage).toBeVisible({ timeout: 30_000 })

      // 选中本 spec 的库并连接
      const dbSelect = backupPage.locator('.backup-empty .el-select').last()
      if (await dbSelect.isVisible().catch(() => false)) {
        await dbSelect.click()
        const option = page
          .locator('.el-select-dropdown:visible .el-select-dropdown__item')
          .filter({ hasText: new RegExp(`^${fixture.databaseName}$`) })
          .last()
        await expect(option).toBeVisible({ timeout: 30_000 })
        await option.click()
        await backupPage.getByRole('button', { name: '连接', exact: true }).click()
      }
      await expect(backupPage.getByRole('button', { name: '新建备份', exact: true })).toBeVisible({ timeout: 30_000 })

      try {
        await backupPage.getByRole('button', { name: '新建备份', exact: true }).click()
        const newDialog = page.locator('.el-dialog:visible').filter({ hasText: '新建备份' }).last()
        await expect(newDialog).toBeVisible({ timeout: 20_000 })
        await newDialog.getByPlaceholder('备份名称（可选）').fill(backupName)

        // 只备份结构：MySQL/SQLServer 的共享库带数据会到几十 MB，跑不动也没必要。
        // 带数据的正确性由后端 BackupServiceImplTest + 真实探针覆盖。
        // el-radio 的可访问名拿不到，直接点 label 文本
        const schemaOnly = newDialog.locator('.el-radio').filter({ hasText: '仅结构' }).first()
        await schemaOnly.click()
        await expect(schemaOnly, '应切到仅结构备份').toHaveClass(/is-checked/, { timeout: 10_000 })

        // 走的是后台任务：POST /api/backup/tasks，然后轮询任务与备份记录
        const [createResponse] = await Promise.all([
          page.waitForResponse(
            res => res.url().includes('/api/backup/tasks') && res.request().method() === 'POST',
            { timeout: 120_000 },
          ),
          newDialog.getByRole('button', { name: '开始后台备份', exact: true }).click(),
        ])
        const createText = await createResponse.text()
        const createBody = JSON.parse(createText) as {
          code?: number
          message?: string
          data?: { taskId?: string }
        }
        if (typeof createBody.data?.taskId === 'string' && createBody.data.taskId.trim()) {
          backupTaskId = createBody.data.taskId
        }
        expect(createResponse.ok(), createText).toBeTruthy()
        expect(createBody.code, createText).toBe(200)
        expect(backupTaskId, `创建备份必须返回本轮 taskId: ${createText}`).toBeTruthy()

        // 真实回查备份记录：状态完成 + 表数与库级并集一致（这正是之前 Oracle/PG 出错的地方）
        // 注意：后台任务的 status 是大写（COMPLETED），备份记录列表的 status 是小写
        // （completed，见 BackupRestore.vue 的 row.status 判断），这里统一按大写比。
        const record = await fixture.db.waitFor(
          async () => {
            const res = await request.get(`/api/backup/list?dataSourceId=${fixture.dataSourceId}`)
            const json = await res.json()
            const list = (json?.data ?? []) as Array<Record<string, unknown>>
            return list.find(item => item.name === backupName)
          },
          value => Boolean(value) && ['COMPLETED', 'FAILED', 'CANCELED'].includes(String(value?.status ?? '').toUpperCase()),
          { timeoutMs: 240_000, intervalMs: 2_000, description: '等待备份完成' },
        )
        backupId = Number(record?.id)
        backupFilePath = typeof record?.filePath === 'string' ? record.filePath : undefined
        expect(String(record?.status).toUpperCase(), `备份应成功: ${JSON.stringify(record)}`).toBe('COMPLETED')
        expect(backupFilePath, `完成的备份必须返回物理文件路径: ${JSON.stringify(record)}`).toBeTruthy()

        // 备份表数不能拿「树的库级并集」当等式：树走 JDBC getTables，会把系统 schema
        // 的内部表也算进来（实测 SQLServer testdb 的 sys.trace_xe_action_map /
        // sys.trace_xe_event_map，is_ms_shipped=true），而备份只收用户对象。
        // 所以口径是「上界 = 树并集，下界 = 夹具表」+ 下面的系统对象钉子。
        expect(
          Number(record?.tableCount),
          `备份表数不应超过库节点并集 ${dbScope.length}（超了说明捞进了系统对象）: ${JSON.stringify(record)}`,
        ).toBeLessThanOrEqual(dbScope.length)
        expect(
          Number(record?.tableCount),
          `备份表数至少应含夹具建的表: ${JSON.stringify(record)}`,
        ).toBeGreaterThanOrEqual(fixture.altTable ? 3 : 2)

        // 下载备份文件，断言内容里有夹具表的真实 DDL，且（PG/SQLServer）另一个 schema 的表也在
        const downloadRes = await request.get(`/api/backup/download/${backupId}`)
        expect(downloadRes.ok(), `下载备份失败: ${downloadRes.status()}`).toBeTruthy()
        const content = await downloadRes.text()
        expect(content).toContain(expectedName(dbType, fixture.customerTable))
        expect(content).toContain(expectedName(dbType, fixture.orderTable))
        expect(content.toUpperCase(), '备份应是真实 DDL').toContain('CREATE TABLE')
        if (fixture.altTable) {
          // 这一条才是「库节点 = 全部 schema 并集」的证据：schema 级备份拿不到它
          expect(content, '库级备份应覆盖另一个 schema 的表').toContain(fixture.altTable)
        }
        if (dbType === 'Oracle') {
          // 回归钉子：修复前这里会是 SYSTEM 的 379 张私有表
          expect(content).not.toMatch(/AQ\$_QUEUES|DEF\$_AQCALL/)
        }
        if (dbType === 'SQLServer') {
          // 回归钉子：系统 schema 的内部表不能被备份进来
          expect(content).not.toMatch(/trace_xe_action_map|trace_xe_event_map/)
        }

        if (dbType === 'MySQL') {
          // MySQL 的库级脚本按 TABLE_NAME 排序，首条可执行语句是 SHOW CREATE TABLE 生成的
          // CREATE TABLE（不带 IF NOT EXISTS）。恢复到同一个 testdata 会在首条语句就因对象已存在失败，
          // 因而既真实覆盖 UI → RESTORE task → 执行器链路，又不会在共享库产生部分恢复写入。
          const firstCreate = content.match(/CREATE\s+TABLE\s+(IF\s+NOT\s+EXISTS\s+)?`([^`]+)`/i)
          expect(firstCreate, 'MySQL 备份应能解析出首条 CREATE TABLE').not.toBeNull()
          expect(firstCreate?.[1], '首条 DDL 不应带 IF NOT EXISTS，否则同库恢复会产生写入').toBeUndefined()
          const firstTableName = firstCreate![2]
          const firstTableCount = Number(await fixture.db.scalar(
            `SELECT COUNT(*) AS object_count FROM information_schema.tables`
              + ` WHERE table_schema = '${fixture.databaseName}' AND table_name = '${firstTableName}'`,
          ))
          expect(firstTableCount, `恢复前首条 DDL 的目标表必须已存在: ${firstTableName}`).toBe(1)

          const ownedPrefix = `mdb_e2e_${fixture.runId}_`
          const ownedTablesSql = `SELECT TABLE_NAME FROM information_schema.tables`
            + ` WHERE table_schema = '${fixture.databaseName}'`
            + ` AND LEFT(TABLE_NAME, ${ownedPrefix.length}) = '${ownedPrefix}' ORDER BY TABLE_NAME`
          const ownedBeforeResult = await fixture.db.query(ownedTablesSql)
          const ownedBefore = (ownedBeforeResult.data ?? []).map(row => String(Object.values(row)[0]))
          expect(ownedBefore, '恢复前本轮对象应只有两张夹具表').toEqual(
            [fixture.customerTable, fixture.orderTable].sort(),
          )
          const rowsBefore = [
            Number(await fixture.db.scalar(`SELECT COUNT(*) AS row_count FROM ${quote('MySQL', fixture.customerTable)}`)),
            Number(await fixture.db.scalar(`SELECT COUNT(*) AS row_count FROM ${quote('MySQL', fixture.orderTable)}`)),
          ]

          await backupPage.locator('.backup-toolbar').getByRole('button', { name: '刷新', exact: true }).click()
          const backupRow = backupPage.locator('.el-table__row').filter({ hasText: backupName }).first()
          await expect(backupRow, '备份完成后列表应出现本轮记录').toBeVisible({ timeout: 30_000 })
          await backupRow.getByRole('button', { name: '恢复', exact: true }).click()
          const confirmDialog = page.locator('.el-message-box:visible').filter({ hasText: '确认后台恢复' }).last()
          await expect(confirmDialog, '点击恢复后应出现风险确认').toContainText(
            `将把“${backupName}”恢复到 ${fixture.databaseName}`,
          )

          const [restoreResponse] = await Promise.all([
            page.waitForResponse(
              response => response.url().includes('/api/backup/tasks')
                && response.request().method() === 'POST'
                && response.request().postData()?.includes('"RESTORE"') === true,
              { timeout: 120_000 },
            ),
            confirmDialog.getByRole('button', { name: '确认恢复', exact: true }).click(),
          ])
          const restoreRequest = restoreResponse.request().postDataJSON() as Record<string, unknown>
          expect(restoreRequest, '恢复请求必须携带当前库与本轮备份').toEqual({
            taskType: 'RESTORE',
            dataSourceId: fixture.dataSourceId,
            databaseName: fixture.databaseName,
            backupId,
          })
          const restoreText = await restoreResponse.text()
          const restoreBody = JSON.parse(restoreText) as {
            code?: number
            message?: string
            data?: { taskId?: string }
          }
          if (typeof restoreBody.data?.taskId === 'string' && restoreBody.data.taskId.trim()) {
            restoreTaskId = restoreBody.data.taskId
          }
          expect(restoreResponse.ok(), restoreText).toBeTruthy()
          expect(restoreBody.code, restoreText).toBe(200)
          expect(restoreTaskId, `创建恢复必须返回本轮 taskId: ${restoreText}`).toBeTruthy()

          const restoreTask = await fixture.db.waitFor(
            async () => {
              const response = await request.get(
                `${API_BASE_URL}/api/backup/tasks/${encodeURIComponent(restoreTaskId!)}`,
              )
              const text = await response.text()
              const body = JSON.parse(text) as {
                code?: number
                message?: string
                data?: Record<string, unknown>
              }
              if (!response.ok() || body.code !== 200) {
                throw new Error(
                  `读取恢复任务失败: HTTP ${response.status()} code=${body.code} message=${body.message || '无'}`,
                )
              }
              return body.data
            },
            task => ['COMPLETED', 'FAILED', 'CANCELED'].includes(String(task?.status ?? '').toUpperCase()),
            { timeoutMs: 240_000, intervalMs: 1_000, description: `等待恢复任务 ${restoreTaskId} 进入终态` },
          )
          expect(restoreTask?.taskType, JSON.stringify(restoreTask)).toBe('RESTORE')
          expect(restoreTask?.backupId, JSON.stringify(restoreTask)).toBe(backupId)
          expect(restoreTask?.status, JSON.stringify(restoreTask)).toBe('FAILED')
          expect(Number(restoreTask?.completedUnits), JSON.stringify(restoreTask)).toBe(0)
          expect(Number(restoreTask?.failedUnits), JSON.stringify(restoreTask)).toBe(1)
          const restoreError = String(restoreTask?.errorMessage ?? '')
          expect(restoreError).toContain('第 1 条 SQL 执行失败（目标库可能已部分恢复）')
          expect(restoreError).toContain(firstTableName)
          expect(restoreError).toContain('SQL: CREATE TABLE')

          const ownedAfterResult = await fixture.db.query(ownedTablesSql)
          const ownedAfter = (ownedAfterResult.data ?? []).map(row => String(Object.values(row)[0]))
          expect(ownedAfter, '首条 SQL 冲突失败后不应新增或删除本轮对象').toEqual(ownedBefore)
          const rowsAfter = [
            Number(await fixture.db.scalar(`SELECT COUNT(*) AS row_count FROM ${quote('MySQL', fixture.customerTable)}`)),
            Number(await fixture.db.scalar(`SELECT COUNT(*) AS row_count FROM ${quote('MySQL', fixture.orderTable)}`)),
          ]
          expect(rowsAfter, '首条 SQL 冲突失败后夹具数据行数不应变化').toEqual(rowsBefore)
        }
      } finally {
        if (dbType === 'MySQL') {
          const failures = await collectCleanupFailures([
            ...(restoreTaskId
              ? [{
                  label: `delete and verify restore task ${restoreTaskId}`,
                  run: () => cleanupBackupTaskAndVerify(request, fixture, restoreTaskId!),
                }]
              : []),
            ...(backupTaskId
              ? [{
                  label: `delete and verify backup task ${backupTaskId}`,
                  run: () => cleanupBackupTaskAndVerify(request, fixture, backupTaskId!),
                }]
              : []),
            {
              label: 'delete and verify MySQL backup',
              run: () => cleanupMysqlBackupsAndVerify(request, fixture, backupName),
            },
            ...(backupId && backupFilePath
              ? [{
                  label: `verify MySQL backup file ${backupFilePath} removed`,
                  run: async () => {
                    // H2 自增序列在环境重建后可能复用旧 backupId，不能把同 ID 的历史孤儿文件
                    // 误认成本轮所有物；本轮只拥有后端响应返回的精确路径及对应临时文件。
                    for (const candidate of [backupFilePath!, `${backupFilePath}.tmp`]) {
                      const exists = await fs.access(candidate).then(
                        () => true,
                        (error: NodeJS.ErrnoException) => {
                          if (error.code === 'ENOENT') return false
                          throw error
                        },
                      )
                      if (exists) throw new Error(`本轮备份文件仍存在: ${candidate}`)
                    }
                  },
                }]
              : []),
            { label: 'close MySQL backup dialog', run: () => closeTopDialog(page) },
          ])
          if (failures.length) {
            throw new Error(`MySQL 备份 finally 清理失败: ${failures.map(f => `${f.label}: ${f.error}`).join('; ')}`)
          }
        } else {
          const failures = await collectCleanupFailures([
            ...(backupTaskId
              ? [{
                  label: `delete and verify backup task ${backupTaskId}`,
                  run: () => cleanupBackupTaskAndVerify(request, fixture, backupTaskId!),
                }]
              : []),
            {
              label: 'delete backup record',
              run: async () => {
                if (backupId) await request.delete(`/api/backup/${backupId}`).catch(() => undefined)
              },
            },
            { label: 'close backup dialog', run: () => closeTopDialog(page) },
          ])
          if (failures.length) {
            throw new Error(`备份 finally 清理失败: ${failures.map(f => `${f.label}: ${f.error}`).join('; ')}`)
          }
        }
      }
    })

    test('数据同步 / 数据传输 / 数据对比：从库节点带入正确作用域并真实比对', async ({ page, request }) => {
      const targets = await openWorkspace(page, fixture)

      // 数据同步：以自身库为源真实比较一次，差异结果必须出来（同库自比 = 无差异）
      await openDbNodeMenu(page, targets, ['数据同步…'])
      const syncDialog = page.locator('.el-dialog:visible').filter({ hasText: '数据同步' }).last()
      await expect(syncDialog).toBeVisible({ timeout: 30_000 })
      await expect(syncDialog, '同步弹窗应带入库节点上下文').toContainText(fixture.databaseName, { timeout: 30_000 })
      await selectInFormItem(syncDialog, '目标数据源', fixture.connectionName)
      await selectInFormItem(syncDialog, '目标数据库', new RegExp(`^${fixture.databaseName}$`))
      // CATALOG_THEN_SCHEMA（PG/SQLServer）时「开始比较」还要求目标 Schema，
      // 不选按钮一直是 disabled（DataSyncDialog 的 canCompare）。
      const schemaItem = syncDialog.locator('.el-form-item').filter({ hasText: '目标 Schema' }).first()
      if (await schemaItem.isVisible().catch(() => false)) {
        await selectInFormItem(syncDialog, '目标 Schema', new RegExp(`^${fixture.defaultSchema}$`, 'i'))
      }

      const compareBtn = syncDialog.getByRole('button', { name: '开始比较' })
      await expect(compareBtn, '目标选全后「开始比较」应可点').toBeEnabled({ timeout: 30_000 })
      const [compareRes] = await Promise.all([
        page.waitForResponse(res => res.url().includes('/api/sync/compare') && res.request().method() === 'POST', { timeout: 180_000 }),
        compareBtn.click(),
      ])
      expect(compareRes.ok(), await compareRes.text().catch(() => '')).toBeTruthy()
      const compareJson = await compareRes.json()
      expect(compareJson.code, JSON.stringify(compareJson).slice(0, 400)).toBe(200)
      // 同库自比：结构必须判定为一致（差异表数为 0），这才是「结果符合预期」
      const syncDiff = (compareJson.data ?? {}) as Record<string, unknown>
      const diffTables = (syncDiff.tables ?? syncDiff.differences ?? []) as unknown[]
      expect(
        Array.isArray(diffTables) ? diffTables.length : 0,
        `同库自比不应有结构差异: ${JSON.stringify(syncDiff).slice(0, 400)}`,
      ).toBe(0)
      await expect(syncDialog.locator('.ds-summary, .el-empty, .ds-result')).toBeVisible({ timeout: 60_000 })
      await closeTopDialog(page)

      // 数据传输：真实把客户表整表传到同库新表，回查行数与内容。
      //
      // 不能只断言弹窗打开就算过：05-tool-real-data-transfer 里只有一个
      // 「MySQL 同库表映射传输后展示行数」用例，PG / Oracle / SQLServer 的
      // 真实传输此前没有任何覆盖，而传输要按方言拼 INSERT 和建表，
      // 恰恰是最容易在非 MySQL 上炸的一环。
      const destTable = dbType === 'MySQL'
        ? mysqlOwnedObjectName(fixture.runId, 'transfer_dest')
        : dbType === 'Oracle'
          ? `DBN_DEST_${fixture.suffix}`.toUpperCase().slice(0, 28)
          : `dbn_dest_${fixture.suffix}`
      const destQ = qualify(dbType, fixture.defaultSchema, destTable)
      // 刻意不预建目标表：让传输自己走「建表 + 灌数据」全程（transferMode 默认
      // both，目标表不存在时 createTargetTable=true）。这样类型映射和各方言的
      // CREATE TABLE 拼装也在覆盖范围内，而不只是 INSERT。
      // MySQL 名字按 runId 唯一，不做任何运行前扫描/删除；其它数据库保持原流程。
      if (dbType !== 'MySQL') await fixture.db.execute(`DROP TABLE ${destQ}`).catch(() => undefined)
      try {
        await openDbNodeMenu(page, targets, ['数据传输…'])
        const transferDialog = page
          .locator('.data-transfer-dialog:visible, .el-dialog:visible')
          .filter({ hasText: '数据传输' })
          .last()
        await expect(transferDialog).toBeVisible({ timeout: 30_000 })
        // 源信息渲染在 disabled 的 el-input 里（sourceInfo = 「连接名 / 库名」），
        // 是 input 的 value 而不是文本节点，toContainText 抓不到，要断言 value。
        await expect(
          transferDialog.locator('.el-form-item').filter({ hasText: '源数据源' }).first().locator('input'),
          '传输弹窗应带入库节点上下文',
        ).toHaveValue(new RegExp(`${fixture.connectionName}\\s*/\\s*${fixture.databaseName}`), { timeout: 30_000 })

        await selectInFormItem(transferDialog, '目标数据源', fixture.connectionName)
        await selectInFormItem(transferDialog, '目标数据库', new RegExp(`^${fixture.databaseName}$`))
        // PostgreSQL 系目标库必须选「目标 Schema」（DataTransferDialog 的 canNext0：
        // targetSchemaRequired 覆盖 POSTGRESQL 全家族；preview 与目标表清单都按 schema 拉）。
        // SQLServer 虽也是 CATALOG_THEN_SCHEMA，但不在该组件的 required 名单里，无此表单约束。
        const transferSchemaItem = transferDialog.locator('.el-form-item').filter({ hasText: '目标 Schema' }).first()
        if (await transferSchemaItem.isVisible().catch(() => false)) {
          await selectInFormItem(transferDialog, '目标 Schema', new RegExp(`^${fixture.defaultSchema}$`, 'i'))
        }

        // 「下一步」触发 /api/data-transfer/preview 拉表清单，冷缓存下不快
        await transferDialog.getByRole('button', { name: '下一步' }).click()
        const srcRow = transferDialog
          .locator('.dt-map-table .el-table__row')
          .filter({ hasText: expectedName(dbType, fixture.customerTable) })
          .first()
        await expect(srcRow, '映射表里应列出客户表').toBeVisible({ timeout: 120_000 })
        // 只勾客户表这一行并改写目标表名，避免把整库搬一遍
        await srcRow.locator('input[type="text"]').first().fill(destTable)
        await srcRow.locator('.el-checkbox__input').first().click()
        await expect(srcRow.locator('.el-checkbox__input.is-checked')).toBeVisible({ timeout: 10_000 })
        await transferDialog.getByRole('button', { name: '下一步' }).click()
        await expect(transferDialog.locator('.dt-confirm'), '确认页应显示待传输表数')
          .toContainText('1 张表', { timeout: 20_000 })

        const [execRes] = await Promise.all([
          page.waitForResponse(
            res => res.url().includes('/api/data-transfer/execute') && res.request().method() === 'POST',
            { timeout: 180_000 },
          ),
          transferDialog.getByRole('button', { name: '开始传输' }).click(),
        ])
        expect(execRes.ok(), await execRes.text().catch(() => '')).toBeTruthy()
        const execJson = await execRes.json()
        expect(execJson.code, JSON.stringify(execJson).slice(0, 400)).toBe(200)

        // execute 只返回 taskId，真正的完成态靠 /progress 轮询推进到第 4 步，
        // 所以断言点是汇总区出现、且失败表数为 0。
        const summary = transferDialog.locator('.dt-summary')
        await expect(summary, '传输应推进到结果汇总页').toBeVisible({ timeout: 180_000 })
        const summaryText = (await summary.innerText()).replace(/\s+/g, ' ')
        expect(summaryText, `汇总应显示 1 张表成功: ${summaryText}`).toMatch(/成功\s*1\b/)
        expect(summaryText, `汇总不应有失败表: ${summaryText}`).toMatch(/失败\s*0\b/)
        // 结果行的表名是「源表 → 目标表」（后端 setTableName 拼的），两边都要在
        const resultRow = transferDialog.locator('.dt-result-table .el-table__row').first()
        await expect(resultRow, '结果表应列出这次传输的映射').toBeVisible({ timeout: 20_000 })
        const resultText = (await resultRow.innerText()).replace(/\s+/g, ' ')
        expect(resultText, `结果行应含源表: ${resultText}`).toContain(expectedName(dbType, fixture.customerTable))
        expect(resultText, `结果行应含目标表: ${resultText}`).toContain(destTable)

        // 「数据是否符合预期」的真实裁判：直连目标库回查行数和内容，
        // 不看弹窗里那个汇总数字（那只是前端回显后端返回值）。
        const srcQ = qualify(dbType, fixture.defaultSchema, fixture.customerTable)
        const srcCount = Number(await fixture.db.scalar(`SELECT COUNT(*) AS c FROM ${srcQ}`))
        expect(srcCount, '夹具客户表应有数据可传').toBeGreaterThan(0)
        await expect
          .poll(async () => Number(await fixture.db.scalar(`SELECT COUNT(*) AS c FROM ${destQ}`)), {
            timeout: 120_000,
            message: `目标表行数应与源表一致(${srcCount})`,
          })
          .toBe(srcCount)
        // 内容比对用聚合值而不是分页取首行：LIMIT / FETCH FIRST / OFFSET…ROWS
        // 四个方言三种写法，且 Oracle 11g 根本没有 FETCH FIRST。
        // MIN/MAX 组合在四库通用，能同时抓住"行数对但内容错位"这类问题。
        const idCol = quote(dbType, dbType === 'Oracle' ? 'ID' : 'id')
        const nameCol = quote(dbType, dbType === 'Oracle' ? 'NAME' : 'name')
        const fingerprint = async (table: string): Promise<string> => {
          const row = await fixture.db.query(
            `SELECT MIN(${idCol}) AS min_id, MAX(${idCol}) AS max_id,` +
              ` MIN(${nameCol}) AS min_name, MAX(${nameCol}) AS max_name FROM ${table}`,
          )
          const first = row.data?.[0] ?? {}
          return (row.columns ?? Object.keys(first)).map(c => String(first[c])).join('|')
        }
        expect(await fingerprint(destQ), '目标表内容指纹应与源表一致').toBe(await fingerprint(srcQ))
        await closeTopDialog(page)
      } finally {
        if (dbType === 'MySQL') {
          await cleanupMysqlTablesAndVerify(request, fixture, [destTable])
        } else {
          await fixture.db
            .execute(dbType === 'Oracle' ? `DROP TABLE ${destQ} CASCADE CONSTRAINTS` : `DROP TABLE ${destQ}`)
            .catch(() => undefined)
        }
      }

      // 数据对比：以客户表自比，真实调用后端对比并断言「完全一致」
      await openDbNodeMenu(page, targets, ['数据对比…'])
      const compareDialog = page.locator('.el-dialog:visible').filter({ hasText: '数据对比' }).last()
      await expect(compareDialog).toBeVisible({ timeout: 30_000 })
      await expect(compareDialog, '对比弹窗应带入库节点上下文').toContainText(fixture.databaseName, { timeout: 30_000 })

      await selectInFormItem(compareDialog, '目标数据源', fixture.connectionName)
      await selectInFormItem(compareDialog, '目标数据库', new RegExp(`^${fixture.databaseName}$`))
      // 与数据同步段同理：CATALOG_THEN_SCHEMA（PG/SQLServer）的 canCompare 还要求
      // 「目标 Schema」，不选「开始对比」一直 disabled（DataCompareDialog 363 行）。
      const compareSchemaItem = compareDialog.locator('.el-form-item').filter({ hasText: '目标 Schema' }).first()
      if (await compareSchemaItem.isVisible().catch(() => false)) {
        await selectInFormItem(compareDialog, '目标 Schema', new RegExp(`^${fixture.defaultSchema}$`, 'i'))
      }
      await selectInFormItem(compareDialog, '对比表', expectedName(dbType, fixture.customerTable))

      const dcBtn = compareDialog.getByRole('button', { name: '开始对比' })
      await expect(dcBtn, '选完目标与对比表后应可对比').toBeEnabled({ timeout: 30_000 })
      const [dcRes] = await Promise.all([
        page.waitForResponse(
          res => /\/api\/data-compare\/compare(-batch)?$/.test(new URL(res.url()).pathname) && res.request().method() === 'POST',
          { timeout: 180_000 },
        ),
        dcBtn.click(),
      ])
      expect(dcRes.ok(), await dcRes.text().catch(() => '')).toBeTruthy()
      const dcJson = await dcRes.json()
      expect(dcJson.code, JSON.stringify(dcJson).slice(0, 400)).toBe(200)

      // 同表自比：新增/删除/修改必须都是 0，一致行数 = 夹具真实行数
      await expect(compareDialog.locator('.dc-summary')).toBeVisible({ timeout: 120_000 })
      const summaryText = (await compareDialog.locator('.dc-summary').first().textContent()) || ''
      expect(summaryText, `同表自比应无差异: ${summaryText}`).toMatch(/新增\s*0\s*行/)
      expect(summaryText, `同表自比应无差异: ${summaryText}`).toMatch(/删除\s*0\s*行/)
      expect(summaryText, `同表自比应无差异: ${summaryText}`).toMatch(/修改\s*0\s*行/)
      const realRows = Number(
        await fixture.db.scalar(`SELECT COUNT(*) AS c FROM ${qualify(dbType, fixture.defaultSchema, fixture.customerTable)}`),
      )
      expect(summaryText, `一致行数应等于真实行数 ${realRows}: ${summaryText}`).toMatch(
        new RegExp(`一致\\s*${realRows}\\s*行`),
      )
      await closeTopDialog(page)
    })

    test('更多工具与插件：子菜单列出真实可用工具并能启动', async ({ page }) => {
      const targets = await openWorkspace(page, fixture)
      await ensureDatabaseVisible(page, targets)
      await openTreeContextMenu(page, targets.database, 30_000)
      const menu = page.locator('.wb-context-menu:visible').last()
      const more = menu.locator('.ctx-item').filter({ hasText: '更多工具与插件' }).first()
      await expect(more, '库节点应有「更多工具与插件」分组').toBeVisible({ timeout: 20_000 })
      await more.hover()
      const submenu = more.locator('.ctx-submenu').first()
      await expect(submenu).toBeVisible({ timeout: 15_000 })
      const count = await submenu.locator('.ctx-item').count()
      expect(count, '子菜单应列出至少一个可用工具').toBeGreaterThan(0)
      const firstLabel = ((await submenu.locator('.ctx-item-label').first().textContent()) || '').trim()
      expect(firstLabel.length).toBeGreaterThan(0)
      // 真实启动第一个工具：应打开对应工具界面（弹窗或工具页），不是空点击
      await submenu.locator('.ctx-item').first().click()
      await expect(
        page.locator('.el-dialog:visible, .el-drawer:visible, .tool-form-dialog:visible, .tools-page').first(),
      ).toBeVisible({ timeout: 30_000 })
      await closeTopDialog(page)
    })
  })
}
