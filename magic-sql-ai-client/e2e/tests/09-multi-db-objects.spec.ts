/**
 * E2E 测试：多数据库对象创建与验证
 * 覆盖：MySQL、Oracle、SQL Server、PostgreSQL
 * 操作：创建连接 → 创建测试数据库/Schema → 创建表 → 创建视图 → 创建存储过程 → 创建触发器
 * 注意：测试结束后会删除本测试创建的数据源及所有对象，避免污染连接中心
 */

import { test, expect, type Page, type Locator } from '../fixtures/authenticated.fixture'
import { getActiveDatabases, getRelationalDatabases, type DatabaseConfig } from '../config/databases'
import {
  apiGetDataSourceList,
  apiCreateDataSource,
  apiDeleteDataSource,
  apiExecuteSql,
  apiGetDatabases,
  apiGetTables,
  apiGetViews,
  apiGetFunctions,
  apiGetProcedures,
  apiGetTriggers,
  apiGetTableDetail,
  apiEvictMetadataCache,
  apiGetSqlSafety,
  apiUpdateSqlSafety,
} from '../helpers/api-helpers'

const TEST_TAG = `E2E_OBJ_${new Date().toISOString().slice(0, 10).replace(/-/g, '')}`
const activeDbs = getRelationalDatabases()
const createdDsIds = new Set<number>()

function isClickHouse(dbType: string) {
  return dbType === 'ClickHouse'
}

function debugLog(...args: unknown[]) {
  if (process.env.E2E_DEBUG_LOGS === '1') console.log(...args)
}

// 记录所有被使用过的数据源（包括复用的已有连接），用于最终对象清理
const usedDsIds = new Set<number>()

type ObjectKind = 'table' | 'view' | 'procedure' | 'function' | 'trigger'
interface CreatedObject {
  kind: ObjectKind
  name: string
  dbType: string
  databaseName: string
  schemaName?: string
  tableName?: string
}

const createdObjects = new Map<number, CreatedObject[]>()

function registerDataSource(dsId: number) {
  usedDsIds.add(dsId)
  if (!createdObjects.has(dsId)) {
    createdObjects.set(dsId, [])
  }
}

function trackObject(dsId: number, obj: CreatedObject) {
  registerDataSource(dsId)
  createdObjects.get(dsId)!.push(obj)
}

function getConfiguredDatabaseName(dbType: string): string {
  return activeDbs.find((db) => db.dbType === dbType)?.databaseName || ''
}

function sqlStringLiteral(value: string): string {
  return `'${value.replace(/'/g, "''")}'`
}

function firstNumericValue(result: any): number {
  const row = Array.isArray(result?.data) ? result.data[0] : undefined
  if (!row || typeof row !== 'object') return 0
  const value = Object.values(row)[0]
  return Number(value || 0)
}

async function clickHouseObjectExists(
  request: any,
  dataSourceId: number,
  databaseName: string,
  objectName: string,
  kind: 'table' | 'view',
): Promise<boolean> {
  const enginePredicate = kind === 'view' ? `engine = 'View'` : `engine != 'View'`
  const sql = `
    SELECT count() AS CNT
    FROM system.tables
    WHERE database = ${sqlStringLiteral(databaseName || 'default')}
      AND name = ${sqlStringLiteral(objectName)}
      AND ${enginePredicate}
  `
  const result = await apiExecuteSql(request, { dataSourceId, databaseName, sql })
  if (!result.success) {
    throw new Error(`[ClickHouse] 查询 ${kind} ${objectName} 是否存在失败：${result.message || '未知业务错误'}`)
  }
  return firstNumericValue(result) > 0
}

/** 生成唯一的测试对象名 */
function objName(base: string) {
  return `${TEST_TAG}_${base}_${Date.now()}`.toUpperCase()
}

function objNameForDb(dbType: string, base: string) {
  const stamp = Date.now().toString(36).toUpperCase().slice(-8)
  const normalizedBase = base.replace(/[^A-Za-z0-9_]/g, '_').toUpperCase()
  const name = `E2E_${normalizedBase}_${stamp}`
  return dbType === 'Oracle' ? name.slice(0, 30) : name
}

/** 获取或创建指定类型的数据源（复用已有连接） */
async function getOrCreateDataSource(request: any, db: DatabaseConfig) {
  const list = await apiGetDataSourceList(request)
  const existing = list.find((ds: any) =>
    ds.name.includes(db.dbType) && ds.host === db.host && ds.port === db.port && isReusableDataSource(ds, db)
  )
  if (existing) {
    debugLog(`[${db.dbType}] 复用已有数据源: ${existing.name} (id=${existing.id})`)
    registerDataSource(existing.id)
    return existing.id
  }

  const name = `${TEST_TAG}_${db.dbType}_CONN`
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
  createdDsIds.add(dsId)
  registerDataSource(dsId)
  debugLog(`[${db.dbType}] 新建数据源: ${name} (id=${dsId})`)
  return dsId
}

function isReusableDataSource(ds: any, db: DatabaseConfig) {
  const sameDatabase = String(ds.databaseName || '').toLowerCase() === String(db.databaseName || '').toLowerCase()
  const sameUsername = String(ds.username || '').toLowerCase() === String(db.username || '').toLowerCase()
  if (!sameDatabase || !sameUsername) return false

  if (db.dbType === 'Oracle') {
    const url = String(ds.url || '')
    const properties = String(ds.properties || '')
    return url.includes('@//') || /serviceName/i.test(properties)
  }
  return true
}

/** 根据数据库类型获取实际可用的数据库名 */
async function getTargetDatabase(request: any, dsId: number, dbType: string): Promise<string> {
  if (isClickHouse(dbType)) {
    return getConfiguredDatabaseName(dbType) || 'default'
  }

  const databases = await apiGetDatabases(request, dsId).catch((e) => {
    debugLog(`[${dbType}] Failed to list databases for dataSourceId=${dsId}: ${e}`)
    return []
  })
  if (!Array.isArray(databases) || databases.length === 0) {
    debugLog(`[${dbType}] No available database metadata for dataSourceId=${dsId}`)
    return ''
  }

  // Oracle: 使用 schema，通常用户名就是大写 schema
  if (dbType === 'Oracle') {
    const systemSchema = databases.find((d) => d.toUpperCase() === 'SYSTEM') || databases[0]
    return systemSchema
  }
  // SQL Server: 避免 master/system 库，优先用已有用户库
  if (dbType === 'SQLServer') {
    return databases.find((d) => d.toLowerCase() === 'master') || databases[0]
  }
  // PostgreSQL/openGauss: 优先 postgres
  if (dbType === 'PostgreSQL' || dbType === 'openGauss') {
    return databases.find((d) => d.toLowerCase() === 'postgres') || databases[0]
  }
  // MySQL/MariaDB/TiDB: 避免 information_schema/mysql/sys/performance_schema
  const sysDbs = ['information_schema', 'mysql', 'sys', 'performance_schema']
  const userDb = databases.find((d) => !sysDbs.includes(d.toLowerCase()))
  return userDb || databases[0]
}

function getTargetSchema(dbType: string): string | undefined {
  return dbType === 'PostgreSQL' || dbType === 'openGauss' ? 'public' : undefined
}

/**
 * 判断建触发器失败是否属于「环境权限/binlog 配置」而非产品缺陷。
 *
 * 只匹配英文文案是不够的：服务端会本地化或改写 message，而且驱动异常链一旦被
 * 压成类名（历史上 getRootCauseMessage 就这么丢过信息），文案匹配会全部失效，
 * 结果是权限问题被当成断言失败。所以优先认厂商错误码 —— 后端现在会在消息里
 * 带上 [errorCode=1419]：
 *   1419 = binlog 开启且 log_bin_trust_function_creators=0 时缺少 SUPER
 *   1418 = 函数未声明 DETERMINISTIC/NO SQL/READS SQL DATA，同一类 binlog 限制
 *   1142 = 该库上没有 TRIGGER 权限
 */
function isTriggerPrivilegeError(dbType: string, message?: string): boolean {
  if (!['MySQL', 'MariaDB', 'TiDB'].includes(dbType)) return false
  const msg = message || ''
  if (/\berrorCode=(1419|1418|1142)\b/.test(msg)) return true
  return /SUPER privilege|log_bin_trust_function_creators|TRIGGER command denied/i.test(msg)
}

/** 构建各数据库的建表语句 */
function buildCreateTableSql(dbType: string, tableName: string): string {
  switch (dbType) {
    case 'SQLite':
      return `CREATE TABLE ${tableName} (
        ID INTEGER PRIMARY KEY AUTOINCREMENT,
        NAME TEXT,
        AGE INTEGER,
        CREATE_TIME TEXT DEFAULT CURRENT_TIMESTAMP
      )`
    case 'ClickHouse':
      return `CREATE TABLE ${tableName} (
        ID UInt32,
        NAME String,
        AGE Int32,
        CREATE_TIME DateTime DEFAULT now()
      ) ENGINE = MergeTree
      ORDER BY ID`
    case 'Oracle':
      return `CREATE TABLE ${tableName} (
        ID NUMBER PRIMARY KEY,
        NAME VARCHAR2(100),
        AGE NUMBER,
        CREATE_TIME TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )`
    case 'SQLServer':
      return `CREATE TABLE ${tableName} (
        ID INT PRIMARY KEY,
        NAME NVARCHAR(100),
        AGE INT,
        CREATE_TIME DATETIME DEFAULT GETDATE()
      )`
    case 'PostgreSQL':
    case 'openGauss':
      return `CREATE TABLE ${tableName} (
        ID SERIAL PRIMARY KEY,
        NAME VARCHAR(100),
        AGE INTEGER,
        CREATE_TIME TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )`
    case 'MySQL':
    case 'MariaDB':
    case 'TiDB':
    default:
      return `CREATE TABLE ${tableName} (
        ID INT PRIMARY KEY AUTO_INCREMENT,
        NAME VARCHAR(100),
        AGE INT,
        CREATE_TIME TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )`
  }
}

function buildDropTableSql(dbType: string, tableName: string): string {
  if (dbType === 'Oracle') {
    return `DROP TABLE ${tableName}`
  }
  return `DROP TABLE IF EXISTS ${tableName}`
}

/** 构建各数据库的建视图语句 */
function buildCreateViewSql(dbType: string, viewName: string, tableName: string): string {
  switch (dbType) {
    case 'ClickHouse':
      return `CREATE VIEW ${viewName} AS SELECT ID, NAME, AGE FROM ${tableName}`
    case 'Oracle':
      return `CREATE OR REPLACE VIEW ${viewName} AS SELECT ID, NAME, AGE FROM ${tableName}`
    case 'SQLServer':
      return `CREATE VIEW ${viewName} AS SELECT ID, NAME, AGE FROM ${tableName}`
    case 'PostgreSQL':
    case 'openGauss':
      return `CREATE OR REPLACE VIEW ${viewName} AS SELECT ID, NAME, AGE FROM ${tableName}`
    case 'SQLite':
      return `CREATE VIEW ${viewName} AS SELECT ID, NAME, AGE FROM ${tableName}`
    case 'MySQL':
    case 'MariaDB':
    case 'TiDB':
    default:
      return `CREATE OR REPLACE VIEW ${viewName} AS SELECT ID, NAME, AGE FROM ${tableName}`
  }
}

function buildDropViewSql(dbType: string, viewName: string): string {
  if (dbType === 'Oracle') {
    return `DROP VIEW ${viewName}`
  }
  return `DROP VIEW IF EXISTS ${viewName}`
}

/** 构建各数据库的存储过程/函数语句 */
function buildCreateProcedureSql(dbType: string, procName: string, tableName: string): { sql: string; checkType: 'procedure' | 'function' } {
  switch (dbType) {
    case 'Oracle':
      return {
        sql: `CREATE OR REPLACE PROCEDURE ${procName} IS
BEGIN
  INSERT INTO ${tableName} (ID, NAME, AGE) VALUES (999, 'PROC_TEST', 99);
  COMMIT;
END;`,
        checkType: 'procedure',
      }
    case 'SQLServer':
      return {
        sql: `CREATE PROCEDURE ${procName}
AS
BEGIN
  SELECT COUNT(*) AS TOTAL FROM ${tableName}
END`,
        checkType: 'procedure',
      }
    case 'PostgreSQL':
    case 'openGauss':
      return {
        sql: `CREATE OR REPLACE FUNCTION ${procName}()
RETURNS INTEGER AS $$
DECLARE cnt INTEGER;
BEGIN
  SELECT COUNT(*) INTO cnt FROM ${tableName};
  RETURN cnt;
END;
$$ LANGUAGE plpgsql`,
        checkType: 'function',
      }
    case 'MySQL':
    case 'MariaDB':
    case 'TiDB':
    default:
      return {
        sql: `CREATE PROCEDURE ${procName}()
BEGIN
  SELECT COUNT(*) AS TOTAL FROM ${tableName};
END`,
        checkType: 'procedure',
      }
  }
}

function buildDropProcedureSql(dbType: string, procName: string): string {
  if (dbType === 'Oracle') {
    return `DROP PROCEDURE ${procName}`
  }
  return `DROP PROCEDURE IF EXISTS ${procName}`
}

function buildDropFunctionSql(dbType: string, funcName: string): string {
  if (dbType === 'Oracle') {
    return `DROP FUNCTION ${funcName}`
  }
  if (dbType === 'PostgreSQL' || dbType === 'openGauss') {
    return `DROP FUNCTION IF EXISTS ${funcName}()`
  }
  return `DROP FUNCTION IF EXISTS ${funcName}`
}

/** 构建各数据库的触发器语句 */
function buildCreateTriggerSql(dbType: string, triggerName: string, tableName: string): string[] | null {
  switch (dbType) {
    case 'ClickHouse':
      return null
    case 'SQLite':
      return [`CREATE TRIGGER ${triggerName}
AFTER INSERT ON ${tableName}
FOR EACH ROW
BEGIN
  UPDATE ${tableName} SET NAME = NEW.NAME WHERE ID = NEW.ID;
END`]
    case 'Oracle':
      return [`CREATE OR REPLACE TRIGGER ${triggerName}
BEFORE INSERT ON ${tableName}
FOR EACH ROW
BEGIN
  IF :NEW.ID IS NULL THEN
    :NEW.ID := 1;
  END IF;
END;`]
    case 'SQLServer':
      return [`CREATE TRIGGER ${triggerName}
ON ${tableName}
AFTER INSERT
AS
BEGIN
  PRINT 'Trigger fired'
END`]
    case 'PostgreSQL':
    case 'openGauss':
      return [
        `CREATE OR REPLACE FUNCTION ${triggerName}_func()
RETURNS TRIGGER AS $$
BEGIN
  RETURN NEW;
END;
$$ LANGUAGE plpgsql`,
        `CREATE TRIGGER ${triggerName}
BEFORE INSERT ON ${tableName}
FOR EACH ROW
EXECUTE FUNCTION ${triggerName}_func()`,
      ]
    case 'MySQL':
    case 'MariaDB':
    case 'TiDB':
    default:
      return [`CREATE TRIGGER ${triggerName}
BEFORE INSERT ON ${tableName}
FOR EACH ROW
BEGIN
  IF NEW.ID IS NULL THEN
    SET NEW.ID = 1;
  END IF;
END`]
  }
}

function buildDropTriggerSql(dbType: string, triggerName: string, tableName: string): string {
  if (dbType === 'Oracle') {
    return `DROP TRIGGER ${triggerName}`
  }
  if (dbType === 'PostgreSQL' || dbType === 'openGauss') {
    return `DROP TRIGGER IF EXISTS ${triggerName} ON ${tableName}`
  }
  return `DROP TRIGGER IF EXISTS ${triggerName}`
}

/** 构建插入语句 */
function buildInsertSql(dbType: string, tableName: string): string {
  switch (dbType) {
    case 'SQLite':
      return `INSERT INTO ${tableName} (NAME, AGE) VALUES ('Alice', 30)`
    case 'ClickHouse':
      return `INSERT INTO ${tableName} (ID, NAME, AGE) VALUES (1, 'Alice', 30)`
    case 'Oracle':
      return `INSERT INTO ${tableName} (ID, NAME, AGE) VALUES (1, 'Alice', 30)`
    case 'SQLServer':
      return `INSERT INTO ${tableName} (ID, NAME, AGE) VALUES (1, 'Alice', 30)`
    case 'PostgreSQL':
    case 'openGauss':
      return `INSERT INTO ${tableName} (NAME, AGE) VALUES ('Alice', 30)`
    case 'MySQL':
    case 'MariaDB':
    case 'TiDB':
    default:
      return `INSERT INTO ${tableName} (ID, NAME, AGE) VALUES (1, 'Alice', 30)`
  }
}

async function dropSingleObject(request: any, dsId: number, obj: CreatedObject) {
  let sql: string | null = null
  switch (obj.kind) {
    case 'table':
      sql = buildDropTableSql(obj.dbType, obj.name)
      break
    case 'view':
      sql = buildDropViewSql(obj.dbType, obj.name)
      break
    case 'procedure':
      sql = buildDropProcedureSql(obj.dbType, obj.name)
      break
    case 'function':
      sql = buildDropFunctionSql(obj.dbType, obj.name)
      break
    case 'trigger':
      sql = buildDropTriggerSql(obj.dbType, obj.name, obj.tableName || '')
      break
  }
  if (!sql) return
  const result = await apiExecuteSql(request, {
    dataSourceId: dsId,
    databaseName: obj.databaseName,
    schemaName: obj.schemaName,
    sql,
  })
  if (!result.success) {
    throw new Error(`[cleanup][${obj.dbType}] 删除 ${obj.kind} ${obj.name} 失败：${result.message || '未知业务错误'}`)
  }
  debugLog(`[cleanup][${obj.dbType}] 已删除 ${obj.kind}: ${obj.name}`)
}

async function cleanupDataSourceObjects(request: any, dsId: number) {
  const objects = createdObjects.get(dsId) || []
  if (objects.length === 0) return

  const orderedObjects = [
    ...objects.filter((o) => o.kind === 'view'),
    ...objects.filter((o) => o.kind === 'procedure'),
    ...objects.filter((o) => o.kind === 'trigger'),
    ...objects.filter((o) => o.kind === 'function'),
    ...objects.filter((o) => o.kind === 'table'),
  ]
  const safety = await apiGetSqlSafety(request)
  const cleanupFailures: Array<{ object: CreatedObject; error: unknown }> = []

  try {
    if (safety.guardEnabled) {
      await apiUpdateSqlSafety(request, { ...safety, guardEnabled: false })
    }
    for (const object of orderedObjects) {
      try {
        await dropSingleObject(request, dsId, object)
      } catch (error) {
        cleanupFailures.push({ object, error })
      }
    }
  } finally {
    if (safety.guardEnabled) {
      await apiUpdateSqlSafety(request, safety)
    }
  }

  createdObjects.set(dsId, cleanupFailures.map(({ object }) => object))
  if (cleanupFailures.length > 0) {
    throw new Error(cleanupFailures.map(({ object, error }) =>
      `[cleanup][${object.dbType}] ${object.kind} ${object.name}: ${error instanceof Error ? error.message : String(error)}`,
    ).join('\n'))
  }
}

// ============================================================
// 测试套件
// ============================================================

const DEFAULT_TARGET_DBTYPES = ['Oracle', 'SQLServer', 'MySQL', 'PostgreSQL', 'MariaDB', 'ClickHouse', 'SQLite']

function resolveTargetDbTypes(envName: string, defaults: string[]) {
  const raw = process.env[envName]
  if (!raw || !raw.trim()) return defaults
  const items = raw.split(',').map((item) => item.trim()).filter(Boolean)
  if (items.some((item) => item.toLowerCase() === 'all')) {
    return activeDbs.map((db) => db.dbType)
  }
  return items
}

const TARGET_DBTYPES = resolveTargetDbTypes('E2E_MULTI_DB_TYPES', DEFAULT_TARGET_DBTYPES)
const testDbs = activeDbs.filter((db) => TARGET_DBTYPES.includes(db.dbType))
const optionalSkippedDbs = activeDbs.filter((db) => !TARGET_DBTYPES.includes(db.dbType))

test.describe('多数据库对象创建 - 可选环境未启用', () => {
  for (const db of optionalSkippedDbs) {
    test.skip(`[${db.dbType}] optional environment is not enabled`, async () => {
      // Enable with E2E_MULTI_DB_TYPES=all or E2E_MULTI_DB_TYPES=${db.dbType}.
    })
  }
})

test.describe('多数据库对象创建 - 连接与建表', () => {
  testDbs.forEach((db, idx) => {
    test(`[${db.dbType}-${idx}] 创建数据源并测试连接`, async ({ request }) => {
      const dsId = await getOrCreateDataSource(request, db)
      expect(dsId).toBeGreaterThan(0)

      if (isClickHouse(db.dbType)) {
        const probe = await apiExecuteSql(request, {
          dataSourceId: dsId,
          databaseName: getConfiguredDatabaseName(db.dbType) || 'default',
          sql: 'SELECT currentDatabase() AS database_name',
        })
        expect(probe.success, `[ClickHouse] 连接探针失败：${probe.message || '未知业务错误'}`).toBe(true)
        expect(probe.data, '[ClickHouse] 连接探针应返回当前数据库').toHaveLength(1)
        return
      }

      const databases = await apiGetDatabases(request, dsId)
      expect(databases).toBeInstanceOf(Array)
      expect(databases.length).toBeGreaterThan(0)
      debugLog(`[${db.dbType}] 可访问数据库: ${databases.slice(0, 5).join(', ')}`)
    })
  })
})

test.describe('多数据库对象创建 - 创建表与数据', () => {
  testDbs.forEach((db, idx) => {
    test(`[${db.dbType}-${idx}] 创建测试表并插入数据`, async ({ request }) => {
      const dsId = await getOrCreateDataSource(request, db)
      const targetDb = await getTargetDatabase(request, dsId, db.dbType)
      const targetSchema = getTargetSchema(db.dbType)
      const tableName = objNameForDb(db.dbType, `${db.dbType}_TBL`)
      trackObject(dsId, { kind: 'table', name: tableName, dbType: db.dbType, databaseName: targetDb, schemaName: targetSchema })

      try {
        // 1. 建表
        const createTableSql = buildCreateTableSql(db.dbType, tableName)
        const createRes = await apiExecuteSql(request, {
          dataSourceId: dsId,
          databaseName: targetDb,
          schemaName: targetSchema,
          sql: createTableSql,
        })
        debugLog(`[${db.dbType}] 建表结果: ${createRes.success}, ${createRes.message}`)
        expect(createRes.success, `[${db.dbType}] 建表失败：${createRes.message || '未知业务错误'}`).toBe(true)

        await apiEvictMetadataCache(request, dsId)

        // 2. 插入数据
        const insertSql = buildInsertSql(db.dbType, tableName)
        const insertRes = await apiExecuteSql(request, {
          dataSourceId: dsId,
          databaseName: targetDb,
          schemaName: targetSchema,
          sql: insertSql,
        })
        debugLog(`[${db.dbType}] 插入结果: ${insertRes.success}, rowCount=${insertRes.rowCount}`)
        expect(insertRes.success, `[${db.dbType}] 插入失败：${insertRes.message || '未知业务错误'}`).toBe(true)

        // 3. 验证表存在
        const found = isClickHouse(db.dbType)
          ? await clickHouseObjectExists(request, dsId, targetDb, tableName, 'table')
          : (await apiGetTables(request, dsId, targetDb, targetSchema)).some((t) => t.toUpperCase() === tableName || t.toLowerCase() === tableName.toLowerCase())
        expect(found, `[${db.dbType}] 元数据中应存在测试表 ${tableName}`).toBe(true)

        // 4. 查询数据
        const selectRes = await apiExecuteSql(request, {
          dataSourceId: dsId,
          databaseName: targetDb,
          schemaName: targetSchema,
          sql: `SELECT * FROM ${tableName}`,
        })
        expect(selectRes.success, `[${db.dbType}] 查询测试数据失败：${selectRes.message || '未知业务错误'}`).toBe(true)
        expect(selectRes.data.length, `[${db.dbType}] 查询应返回已插入的数据`).toBeGreaterThan(0)
        const firstRow = Object.fromEntries(Object.entries(selectRes.data[0]).map(([key, value]) => [key.toUpperCase(), value]))
        expect(firstRow.NAME, `[${db.dbType}] 数据回查 NAME 应为 Alice`).toBe('Alice')
        expect(Number(firstRow.AGE), `[${db.dbType}] 数据回查 AGE 应为 30`).toBe(30)
      } finally {
        await cleanupDataSourceObjects(request, dsId)
      }
    })
  })
})

test.describe('多数据库对象创建 - 创建视图', () => {
  testDbs.forEach((db, idx) => {
    test(`[${db.dbType}-${idx}] 创建测试视图`, async ({ request }) => {
      const dsId = await getOrCreateDataSource(request, db)
      const targetDb = await getTargetDatabase(request, dsId, db.dbType)
      const targetSchema = getTargetSchema(db.dbType)
      const tableName = objNameForDb(db.dbType, `${db.dbType}_TBL`)
      const viewName = objNameForDb(db.dbType, `${db.dbType}_VW`)
      trackObject(dsId, { kind: 'table', name: tableName, dbType: db.dbType, databaseName: targetDb, schemaName: targetSchema })
      trackObject(dsId, { kind: 'view', name: viewName, dbType: db.dbType, databaseName: targetDb, schemaName: targetSchema })

      try {
        // 先确保表存在
        const createTableSql = buildCreateTableSql(db.dbType, tableName)
        const prepareTableRes = await apiExecuteSql(request, { dataSourceId: dsId, databaseName: targetDb, schemaName: targetSchema, sql: createTableSql })
        expect(prepareTableRes.success, `[${db.dbType}] 创建视图前建表失败：${prepareTableRes.message || '未知业务错误'}`).toBe(true)
        const prepareInsertRes = await apiExecuteSql(request, { dataSourceId: dsId, databaseName: targetDb, schemaName: targetSchema, sql: buildInsertSql(db.dbType, tableName) })
        expect(prepareInsertRes.success, `[${db.dbType}] 创建视图前插入失败：${prepareInsertRes.message || '未知业务错误'}`).toBe(true)

        // 创建视图
        const createViewSql = buildCreateViewSql(db.dbType, viewName, tableName)
        const viewRes = await apiExecuteSql(request, {
          dataSourceId: dsId,
          databaseName: targetDb,
          schemaName: targetSchema,
          sql: createViewSql,
        })
        debugLog(`[${db.dbType}] 建视图结果: ${viewRes.success}, ${viewRes.message}`)
        expect(viewRes.success, `[${db.dbType}] 建视图失败：${viewRes.message || '未知业务错误'}`).toBe(true)

        await apiEvictMetadataCache(request, dsId)

        // 验证视图存在
        const found = isClickHouse(db.dbType)
          ? await clickHouseObjectExists(request, dsId, targetDb, viewName, 'view')
          : (await apiGetViews(request, dsId, targetDb, targetSchema)).some((v) => v.toUpperCase() === viewName || v.toLowerCase() === viewName.toLowerCase())
        expect(found, `[${db.dbType}] 元数据中应存在测试视图 ${viewName}`).toBe(true)
        const viewData = await apiExecuteSql(request, {
          dataSourceId: dsId,
          databaseName: targetDb,
          schemaName: targetSchema,
          sql: `SELECT * FROM ${viewName}`,
        })
        expect(viewData.success, `[${db.dbType}] 查询视图失败：${viewData.message || '未知业务错误'}`).toBe(true)
        expect(JSON.stringify(viewData.data), `[${db.dbType}] 视图数据应包含源表中的 Alice`).toContain('Alice')
      } finally {
        await cleanupDataSourceObjects(request, dsId)
      }
    })
  })
})

test.describe('多数据库对象创建 - 创建存储过程/函数', () => {
  testDbs.forEach((db, idx) => {
    test(`[${db.dbType}-${idx}] 创建测试存储过程`, async ({ request }) => {
      if (isClickHouse(db.dbType)) {
        test.skip(true, '[ClickHouse] stored procedures/functions are not supported by ClickHouse')
      }
      if (db.dbType === 'SQLite') {
        test.skip(true, '[SQLite] stored procedures/functions are not supported by SQLite')
      }

      const dsId = await getOrCreateDataSource(request, db)
      const targetDb = await getTargetDatabase(request, dsId, db.dbType)
      const targetSchema = getTargetSchema(db.dbType)
      const tableName = objNameForDb(db.dbType, `${db.dbType}_TBL`)
      const procName = objNameForDb(db.dbType, `${db.dbType}_PROC`)
      trackObject(dsId, { kind: 'table', name: tableName, dbType: db.dbType, databaseName: targetDb, schemaName: targetSchema })

      try {
        // 先确保表存在
        const createTableSql = buildCreateTableSql(db.dbType, tableName)
        const prepareTableRes = await apiExecuteSql(request, { dataSourceId: dsId, databaseName: targetDb, schemaName: targetSchema, sql: createTableSql })
        expect(prepareTableRes.success, `[${db.dbType}] 创建存储过程前建表失败：${prepareTableRes.message || '未知业务错误'}`).toBe(true)

        // 创建存储过程
        const { sql: createProcSql, checkType } = buildCreateProcedureSql(db.dbType, procName, tableName)
        trackObject(dsId, { kind: checkType === 'function' ? 'function' : 'procedure', name: procName, dbType: db.dbType, databaseName: targetDb, schemaName: targetSchema })

        const procRes = await apiExecuteSql(request, {
          dataSourceId: dsId,
          databaseName: targetDb,
          schemaName: targetSchema,
          sql: createProcSql,
        })
        debugLog(`[${db.dbType}] 建存储过程结果: ${procRes.success}, ${procRes.message}`)
        expect(procRes.success, `[${db.dbType}] 建存储过程/函数失败：${procRes.message || '未知业务错误'}`).toBe(true)

        await apiEvictMetadataCache(request, dsId)

        // 验证存在
        if (checkType === 'function') {
          const funcs = await apiGetFunctions(request, dsId, targetDb, targetSchema)
          const found = funcs.some((f) => f.toUpperCase() === procName || f.toLowerCase() === procName.toLowerCase())
          expect(found, `[${db.dbType}] 元数据中应存在函数 ${procName}`).toBe(true)
        } else {
          const procs = await apiGetProcedures(request, dsId, targetDb, targetSchema)
          const found = procs.some((p) => p.toUpperCase() === procName || p.toLowerCase() === procName.toLowerCase())
          expect(found, `[${db.dbType}] 元数据中应存在存储过程 ${procName}`).toBe(true)
        }
      } finally {
        await cleanupDataSourceObjects(request, dsId)
      }
    })
  })
})

test.describe('多数据库对象创建 - 创建触发器', () => {
  testDbs.forEach((db, idx) => {
    test(`[${db.dbType}-${idx}] 创建测试触发器`, async ({ request }) => {
      if (isClickHouse(db.dbType)) {
        test.skip(true, '[ClickHouse] triggers are not supported by ClickHouse')
      }

      const dsId = await getOrCreateDataSource(request, db)
      const targetDb = await getTargetDatabase(request, dsId, db.dbType)
      const targetSchema = getTargetSchema(db.dbType)
      if (!targetDb) {
        test.skip(true, `[${db.dbType}] database metadata is unavailable in this environment`)
      }
      const tableName = objNameForDb(db.dbType, `${db.dbType}_TBL`)
      const triggerName = objNameForDb(db.dbType, `${db.dbType}_TRIG`)
      trackObject(dsId, { kind: 'table', name: tableName, dbType: db.dbType, databaseName: targetDb, schemaName: targetSchema })

      try {
        // 先确保表存在
        const createTableSql = buildCreateTableSql(db.dbType, tableName)
        const prepareTableRes = await apiExecuteSql(request, { dataSourceId: dsId, databaseName: targetDb, schemaName: targetSchema, sql: createTableSql })
        expect(prepareTableRes.success, `[${db.dbType}] 创建触发器前建表失败：${prepareTableRes.message || '未知业务错误'}`).toBe(true)

        // 创建触发器
        const triggerSqls = buildCreateTriggerSql(db.dbType, triggerName, tableName)
        if (!triggerSqls) {
          debugLog(`[${db.dbType}] 跳过触发器创建（不支持或语法未适配）`)
          return
        }

        trackObject(dsId, { kind: 'trigger', name: triggerName, dbType: db.dbType, databaseName: targetDb, schemaName: targetSchema, tableName })
        if (db.dbType === 'PostgreSQL' || db.dbType === 'openGauss') {
          trackObject(dsId, { kind: 'function', name: `${triggerName}_func`, dbType: db.dbType, databaseName: targetDb, schemaName: targetSchema })
        }

        const triggerResults = []
        for (const sql of triggerSqls) {
          const res = await apiExecuteSql(request, {
            dataSourceId: dsId,
            databaseName: targetDb,
            schemaName: targetSchema,
            sql,
          })
          triggerResults.push(res)
          debugLog(`[${db.dbType}] 建触发器步骤结果: ${res.success}, ${res.message}`)
          if (!res.success && isTriggerPrivilegeError(db.dbType, res.message)) {
            test.skip(true, `[${db.dbType}] trigger creation is blocked by current database privileges/binlog settings`)
          }
          expect(res.success, `[${db.dbType}] 建触发器步骤失败：${res.message || '未知业务错误'}`).toBe(true)
        }
        await apiEvictMetadataCache(request, dsId)
        expect(triggerResults.every((res) => res.success), `[${db.dbType}] 所有触发器创建步骤都应成功`).toBe(true)

        // 验证触发器存在；允许元数据短暂延迟，但不允许只凭 SQL 执行成功放行。
        await expect.poll(async () => {
          const triggers = await apiGetTriggers(request, dsId, targetDb, targetSchema)
          return triggers.some((t) => t.toUpperCase() === triggerName || t.toLowerCase() === triggerName.toLowerCase())
        }, {
          message: `[${db.dbType}] 元数据中应存在触发器 ${triggerName}`,
          timeout: 10000,
          intervals: [250, 500, 1000],
        }).toBe(true)
      } finally {
        await cleanupDataSourceObjects(request, dsId)
      }
    })
  })
})

test.describe('多数据库对象创建 - 表详情与元数据', () => {
  testDbs.forEach((db, idx) => {
    test(`[${db.dbType}-${idx}] 获取表详情（含列信息）`, async ({ request }) => {
      const dsId = await getOrCreateDataSource(request, db)
      const targetDb = await getTargetDatabase(request, dsId, db.dbType)
      const targetSchema = getTargetSchema(db.dbType)
      const tableName = objNameForDb(db.dbType, `${db.dbType}_TBL`)
      trackObject(dsId, { kind: 'table', name: tableName, dbType: db.dbType, databaseName: targetDb, schemaName: targetSchema })

      try {
        // 先建表
        const createTableSql = buildCreateTableSql(db.dbType, tableName)
        const prepareTableRes = await apiExecuteSql(request, { dataSourceId: dsId, databaseName: targetDb, schemaName: targetSchema, sql: createTableSql })
        expect(prepareTableRes.success, `[${db.dbType}] 获取详情前建表失败：${prepareTableRes.message || '未知业务错误'}`).toBe(true)
        const prepareInsertRes = await apiExecuteSql(request, { dataSourceId: dsId, databaseName: targetDb, schemaName: targetSchema, sql: buildInsertSql(db.dbType, tableName) })
        expect(prepareInsertRes.success, `[${db.dbType}] 获取详情前插入失败：${prepareInsertRes.message || '未知业务错误'}`).toBe(true)

        // 获取表详情
        const detail = await apiGetTableDetail(request, dsId, tableName, targetDb, targetSchema)
        expect(detail, `[${db.dbType}] 表详情不应为空`).toBeTruthy()
        const detailText = JSON.stringify(detail).toUpperCase()
        expect(detailText, `[${db.dbType}] 表详情应包含 ID 列`).toContain('ID')
        expect(detailText, `[${db.dbType}] 表详情应包含 NAME 列`).toContain('NAME')
        debugLog(`[${db.dbType}] 表详情获取成功`)
      } finally {
        await cleanupDataSourceObjects(request, dsId)
      }
    })
  })
})

// ============================================================
// 多数据库对象树 UI 适配（NDB-010）
// 挑选未 skip 的关系型数据库，验证对象树展开、右键菜单、
// 数据预览/DDL Tab 打开等基础 UI 行为。
// ============================================================

// 当前优先验证 MySQL 的对象树 UI；PostgreSQL 对象树层级（Schemas/public/Tables）与 MySQL 差异较大，
// 如需覆盖可用 E2E_MULTI_DB_OBJ_UI_TYPES=MySQL,PostgreSQL 打开并补充对应的层级展开逻辑。
//
// 变量名从 E2E_MULTI_DB_UI_TYPES 改成 E2E_MULTI_DB_OBJ_UI_TYPES：原名与
// 26-workbench-tree-table-menu-multi-db 共用，且两边默认值相反，设一个会误伤另一个。
// 默认值同时从 [] 改为 ['MySQL'] —— 空默认意味着这段 UI 用例在任何常规回归里都不会跑，
// 等于写了不执行；MySQL 的层级展开逻辑本来就是按它适配的。
const UI_TEST_DBTYPES = resolveTargetDbTypes('E2E_MULTI_DB_OBJ_UI_TYPES', ['MySQL'])
const uiTestDbs = getRelationalDatabases().filter((db) => UI_TEST_DBTYPES.includes(db.dbType))

/** 为 UI 测试创建独立数据源（不复用已有连接，避免工作台连接下拉框找不到名称） */
async function createUiDataSource(request: any, db: DatabaseConfig): Promise<{ dsId: number; name: string }> {
  const name = `${TEST_TAG}_${db.dbType}_CONN_UI_${Date.now()}`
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
  createdDsIds.add(dsId)
  registerDataSource(dsId)
  debugLog(`[${db.dbType}] UI 测试新建数据源: ${name} (id=${dsId})`)
  return { dsId, name }
}

async function openWorkbenchWithDs(page: Page, dsId: number, name: string, databaseName?: string) {
  await page.addInitScript(() => {
    localStorage.setItem('workbench.aiPanelCollapsed', 'true')
    localStorage.setItem('workbench.outputPanelCollapsed', 'false')
  })
  await page.goto(`/workspace?connectionId=${dsId}`)
  await expect(page.locator('.workbench-main, .editor').first()).toBeVisible({ timeout: 15000 })

  const connSelect = page.locator('.sql-conn-select')
  await expect(connSelect).toBeVisible({ timeout: 15000 })
  const connText = await connSelect.textContent().catch((e) => { debugLog(`[${name}] 读取连接选择器文本失败: ${e}`); return '' })
  if (!connText.includes(name)) {
    await connSelect.click()
    const option = page.locator('.el-select-dropdown__item').filter({ hasText: name }).last()
    await expect(option).toBeVisible({ timeout: 15000 })
    await option.click()
    // 等待下拉框关闭且选择器文本更新，替代固定 500ms 等待
    await page.locator('.el-select-dropdown').last().waitFor({ state: 'hidden', timeout: 10000 }).catch((e) => debugLog(`[${name}] 等待连接下拉框关闭失败: ${e}`))
    await expect(connSelect).toContainText(name, { timeout: 10000 }).catch((e) => debugLog(`[${name}] 等待连接选择器文本更新失败: ${e}`))
  }

  if (databaseName) {
    const dbSelect = page.locator('.sql-db-select')
    if (await dbSelect.isVisible().catch((e) => { debugLog(`[${name}] 检测数据库选择器失败: ${e}`); return false })) {
      const dbText = await dbSelect.textContent().catch((e) => { debugLog(`[${name}] 读取数据库选择器文本失败: ${e}`); return '' })
      if (!dbText.includes(databaseName)) {
        await dbSelect.click()
        const option = page.locator('.el-select-dropdown__item').filter({ hasText: databaseName }).last()
        await expect(option).toBeVisible({ timeout: 15000 })
        await option.click()
        await page.locator('.el-select-dropdown').last().waitFor({ state: 'hidden', timeout: 10000 }).catch((e) => debugLog(`[${name}] 等待数据库下拉框关闭失败: ${e}`))
        await expect(dbSelect).toContainText(databaseName, { timeout: 10000 })
      }
    }
  }

  // 等待左侧对象树加载就绪：连接节点出现且 loading 消失
  await waitForTreeReady(page, name)
}

async function waitForTreeReady(page: Page, connName: string) {
  await findTreeNode(page, connName, 15000)
  await page.locator('.left-panel .el-loading-mask, .left-panel .tree-loading, .left-panel .el-loading-spinner').first().waitFor({ state: 'hidden', timeout: 15000 }).catch((e) => debugLog(`[${connName}] 等待对象树加载指示器消失失败或不存在: ${e}`))
}

async function findTreeNode(page: Page, label: string | RegExp, timeout = 15000) {
  const labelEl = findTreeLabel(page, label).first()
  await expect(labelEl).toBeVisible({ timeout })
  const node = labelEl.locator('xpath=ancestor::div[contains(concat(" ", normalize-space(@class), " "), " el-tree-node ")][1]')
  await expect(node).toBeVisible({ timeout })
  return node
}

async function findTreeNodeIfExists(page: Page, label: string | RegExp): Promise<Locator | null> {
  const labelEls = findTreeLabel(page, label)
  const count = await labelEls.count()
  if (count === 0) return null
  for (let i = 0; i < count; i++) {
    const labelEl = labelEls.nth(i)
    const visible = await labelEl.isVisible().catch(() => false)
    if (!visible) continue
    const node = labelEl.locator('xpath=ancestor::div[contains(concat(" ", normalize-space(@class), " "), " el-tree-node ")][1]')
    const nodeVisible = await node.isVisible().catch(() => false)
    if (nodeVisible) return node
  }
  return null
}

function findTreeLabel(page: Page, label: string | RegExp): Locator {
  const labels = page.locator('.left-panel .tree-label, .left-panel .el-tree-node__label')
  if (typeof label !== 'string') {
    return labels.filter({ hasText: label })
  }
  return labels.filter({ hasText: new RegExp(`^\\s*${escapeRegExp(label)}\\s*$`, 'i') })
}

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

async function expandNodeByLabel(page: Page, label: string | RegExp, maxRetries = 3) {
  const node = await findTreeNode(page, label)
  await node.scrollIntoViewIfNeeded().catch((e) => debugLog(`[${label.toString()}] scrollIntoViewIfNeeded 失败: ${e}`))

  for (let attempt = 0; attempt < maxRetries; attempt++) {
    const expandIcon = node.locator('.el-tree-node__expand-icon').first()
    const iconVisible = await expandIcon.isVisible().catch((e) => { debugLog(`[${label.toString()}] 检测展开图标失败: ${e}`); return false })
    if (!iconVisible) {
      if (attempt < maxRetries - 1) {
        debugLog(`[${label.toString()}] 展开图标不可见，可能仍在加载，300ms 后重试（${attempt + 1}/${maxRetries}）`)
        await page.waitForTimeout(300)
        continue
      }
      debugLog(`[${label.toString()}] 无展开图标，视为无需展开`)
      break
    }

    const isExpanded = await node.evaluate((el) => el.classList.contains('is-expanded')).catch((e) => { debugLog(`[${label.toString()}] 读取展开状态失败: ${e}`); return false })
    if (!isExpanded) {
      const row = node.locator('.tree-row').first()
      if (await row.isVisible().catch(() => false)) {
        await row.click()
      } else {
        await expandIcon.click()
      }
    }

    try {
      await expect(node).toHaveClass(/is-expanded/, { timeout: 5000 })
      // 等待至少一个子节点 .el-tree-node 可见
      await node.locator('.el-tree-node').first().waitFor({ state: 'visible', timeout: 5000 })
      return node
    } catch (e) {
      debugLog(`[${label.toString()}] 展开等待失败（尝试 ${attempt + 1}/${maxRetries}）: ${e}`)
      if (attempt === maxRetries - 1) {
        return node
      }
      await page.waitForTimeout(300)
    }
  }
  return node
}

async function openTableContextMenu(page: Page, connName: string, dbName: string, tableName: string) {
  await expandNodeByLabel(page, connName)

  // 部分数据库（如 MySQL）对象树包含数据库节点；部分（如 PostgreSQL）连接下直接是 schema 层级
  const dbNode = await findTreeNodeIfExists(page, dbName)
  if (dbNode) {
    await expandNodeByLabel(page, dbName)
  }

  // PostgreSQL/openGauss 等数据库在数据库节点下还有 Schemas -> public -> Tables 层级
  const schemasNode = await findTreeNodeIfExists(page, /Schemas|模式/)
  if (schemasNode) {
    await expandNodeByLabel(page, /Schemas|模式/)
  }
  const commonSchemaNode = await findTreeNodeIfExists(page, /^(public|dbo)$/i)
  if (commonSchemaNode) await expandNodeByLabel(page, /^(public|dbo)$/i)

  // 轮询查找 "表 / Tables" 文件夹，单次不使用完整 15s 超时
  let folderNode: Locator | null = null
  for (let attempt = 0; attempt < 3; attempt++) {
    folderNode = await findTreeNodeIfExists(page, /表|Tables/)
    if (folderNode) break
    debugLog(`[表文件夹] 第 ${attempt + 1} 次未找到 表/Tables 文件夹，等待重试...`)
    if (dbNode) {
      // 重新展开数据库节点一次，触发对象树刷新
      await expandNodeByLabel(page, dbName).catch((e) => debugLog(`[${dbName}] 重试展开数据库节点失败: ${e}`))
    }
    await page.waitForTimeout(500)
  }
  if (!folderNode) {
    // 最终仍找不到则抛出清晰错误
    folderNode = await findTreeNode(page, /表|Tables/)
  }

  // 展开 "表 / Tables" 文件夹节点
  const folderExpand = folderNode.locator('.el-tree-node__expand-icon').first()
  if (await folderExpand.isVisible().catch((e) => { debugLog(`[表文件夹] 检测展开图标失败: ${e}`); return false })) {
    const isExpanded = await folderNode.evaluate((el) => el.classList.contains('is-expanded')).catch((e) => { debugLog(`[表文件夹] 读取展开状态失败: ${e}`); return false })
    if (!isExpanded) {
      const folderRow = folderNode.locator('.tree-row').first()
      if (await folderRow.isVisible().catch(() => false)) {
        await folderRow.click()
      } else {
        await folderExpand.click()
      }
      await expect(folderNode).toHaveClass(/is-expanded/, { timeout: 5000 }).catch((e) => debugLog(`[表文件夹] 等待 is-expanded 类失败: ${e}`))
      await folderNode.locator('.el-tree-node').first().waitFor({ state: 'visible', timeout: 5000 }).catch((e) => debugLog(`[表文件夹] 等待子节点出现: ${e}`))
    }
  }

  let tableNode = await findTreeNodeIfExists(page, tableName)
  for (let attempt = 0; !tableNode && attempt < 8; attempt++) {
    const clickedLoadMore = await page.locator('.left-panel').evaluate((root) => {
      const labels = Array.from(root.querySelectorAll('.tree-label, .el-tree-node__label'))
      const label = labels.find((el) => {
        const text = el.textContent || ''
        return text.includes('加载更多') || text.includes('已显示') || /load more/i.test(text)
      })
      const row = label?.closest('.tree-row') as HTMLElement | null
      row?.click()
      return Boolean(row)
    }).catch(() => false)
    if (!clickedLoadMore) break
    await page.waitForTimeout(300)
    tableNode = await findTreeNodeIfExists(page, tableName)
  }
  if (!tableNode) {
    tableNode = await findTreeNode(page, tableName)
  }
  await tableNode.scrollIntoViewIfNeeded().catch((e) => debugLog(`[${tableName}] 滚动表节点到可视区域失败: ${e}`))
  await expect(tableNode).toBeVisible({ timeout: 15000 })
  const tableRow = tableNode.locator('.tree-row').first()
  if (await tableRow.isVisible().catch(() => false)) {
    await tableRow.click({ button: 'right' })
  } else {
    await tableNode.locator('.el-tree-node__content').first().click({ button: 'right' })
  }
  const menu = page.locator('.wb-context-menu').first()
  await expect(menu).toBeVisible({ timeout: 10000 })
  return { menu, tableNode }
}

async function expectMenuItem(page: Page, label: string) {
  const item = page.locator('.wb-context-menu .ctx-item').filter({ hasText: label }).first()
  await expect(item).toBeVisible()
  return item
}

async function createTempTableForUi(request: any, dsId: number, databaseName: string, dbType: string, suffix: string) {
  const tableName = objNameForDb(dbType, `${dbType}_UI_${suffix}`)
  const createSql = buildCreateTableSql(dbType, tableName)
  const insertSql = buildInsertSql(dbType, tableName)
  trackObject(dsId, { kind: 'table', name: tableName, dbType, databaseName })
  const createResult = await apiExecuteSql(request, { dataSourceId: dsId, databaseName, sql: createSql })
  expect(createResult.success, `[${dbType}] UI test table should be created: ${createResult.message || ''}`).toBe(true)
  const insertResult = await apiExecuteSql(request, { dataSourceId: dsId, databaseName, sql: insertSql })
  expect(insertResult.success, `[${dbType}] UI test row should be inserted: ${insertResult.message || ''}`).toBe(true)
  await apiEvictMetadataCache(request, dsId)
  return tableName
}

async function dropTempTableForUi(request: any, dsId: number, databaseName: string, tableName: string, dbType: string) {
  const dropSql = dbType === 'Oracle'
    ? `BEGIN EXECUTE IMMEDIATE 'DROP TABLE ${tableName}'; EXCEPTION WHEN OTHERS THEN NULL; END;`
    : `DROP TABLE IF EXISTS ${tableName}`
  await apiExecuteSql(request, { dataSourceId: dsId, databaseName, sql: dropSql }).catch((e) => debugLog(`[${dbType}] UI 测试清理表失败: ${e}`))
}

test.describe('多数据库对象树 UI 适配 (NDB-010)', () => {
  for (const db of uiTestDbs) {
    test(`[${db.dbType} 连接可用] 对象树展开、右键菜单与数据预览/DDL 适配`, async ({ page, request }) => {
      const { dsId, name: connName } = await createUiDataSource(request, db)
      const targetDb = await getTargetDatabase(request, dsId, db.dbType)
      const tableName = await createTempTableForUi(request, dsId, targetDb, db.dbType, Date.now().toString())

      try {
        await openWorkbenchWithDs(page, dsId, connName, targetDb)

        // 展开连接节点与数据库节点，定位到测试表并打开右键菜单
        const { menu, tableNode } = await openTableContextMenu(page, connName, targetDb, tableName)

        // 验证表节点包含图标（svg 或 el-icon / 数据库类型相关 class）
        const row = tableNode.locator('.tree-row, .el-tree-node__content').first()
        const iconCount = await row.locator('svg, i[class*="icon"], .el-icon, [class*="table"]').count().catch((e) => { debugLog(`[${db.dbType}] 统计表图标失败: ${e}`); return 0 })
        expect(iconCount).toBeGreaterThan(0)
        debugLog(`[${db.dbType}] 表节点图标元素数量: ${iconCount}`)

        // 验证三个关键右键菜单项均存在：打开数据、打开 SQL 查询、查看 DDL
        const requiredItems = ['打开数据', '打开 SQL 查询', '查看 DDL']
        for (const label of requiredItems) {
          const item = menu.locator('.ctx-item').filter({ hasText: label }).first()
          await expect(item, `[${db.dbType}] 右键菜单应包含 "${label}"`).toBeVisible()
          debugLog(`[${db.dbType}] 右键菜单包含: ${label}`)
        }

        // 点击查看 DDL，断言 DDL Tab/面板打开
        const ddlItem = menu.locator('.ctx-item').filter({ hasText: '查看 DDL' }).first()
        await ddlItem.click()
        await page.locator('.el-tabs__item, .ddl-panel, .monaco-host, [class*="ddl"]').filter({ hasText: /DDL|ddl/ }).first().waitFor({ state: 'visible', timeout: 10000 }).catch((e) => debugLog(`[${db.dbType}] 等待 DDL 面板出现: ${e}`))
        const ddlVisible = await page.locator('.el-tabs__item, .ddl-panel, .monaco-host, [class*="ddl"]').filter({ hasText: /DDL|ddl/ }).first().isVisible().catch((e) => { debugLog(`[${db.dbType}] 检测 DDL 面板可见性失败: ${e}`); return false })
        expect(ddlVisible, `[${db.dbType}] 应打开 DDL Tab 或面板`).toBe(true)
        debugLog(`[${db.dbType}] 查看 DDL Tab/面板打开成功`)

        // 关闭 DDL Tab 后继续打开数据预览 Tab
        await page.keyboard.press('Escape')

        // 重新打开右键菜单并点击打开数据
        const { menu: menu2 } = await openTableContextMenu(page, connName, targetDb, tableName)
        const openDataItem = menu2.locator('.ctx-item').filter({ hasText: '打开数据' }).first()
        await expect(openDataItem).toBeVisible()
        await openDataItem.click()
        await page.locator('.el-tabs__item').filter({ hasText: tableName }).first().waitFor({ state: 'visible', timeout: 10000 })
        await expect(page.locator('.el-tabs__item').filter({ hasText: tableName }).first()).toBeVisible({ timeout: 10000 })
        debugLog(`[${db.dbType}] 打开数据预览 Tab 成功`)

        await page.keyboard.press('Escape')
      } finally {
        await dropTempTableForUi(request, dsId, targetDb, tableName, db.dbType)
      }
    })
  }
})

test.afterAll(async ({ request }) => {
  // 1. 清理所有测试创建的数据库对象
  for (const dsId of usedDsIds) {
    try {
      await cleanupDataSourceObjects(request, dsId)
    } catch (e) {
      debugLog(`[cleanup] 清理数据源 id=${dsId} 的对象失败: ${e}`)
    }
  }

  // 2. 删除本测试创建的数据源
  for (const id of createdDsIds) {
    try {
      await apiDeleteDataSource(request, id)
      debugLog(`[cleanup] 删除数据源 id=${id}`)
    } catch (e) {
      debugLog(`[cleanup] 删除数据源 id=${id} 失败: ${e}`)
    }
  }
})
