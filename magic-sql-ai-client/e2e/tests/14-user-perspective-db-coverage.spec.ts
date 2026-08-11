import { test, expect, type APIRequestContext } from '../fixtures/authenticated.fixture'
import {
  apiCreateDataSource,
  apiDeleteDataSource,
  apiEvictMetadataCache,
  apiGetDataSourceList,
  apiGetDatabases,
  apiGetTables,
  apiGetTableDetail,
  apiGetSqlSafety,
  apiRedisExecute,
  apiRedisGetDatabases,
  apiRedisScanKeys,
  apiUpdateSqlSafety,
  type DataSource,
} from '../helpers/api-helpers'
import { getDatabaseByType } from '../config/databases'

const API_BASE_URL = process.env.TEST_BASE_URL || 'http://localhost:18080'
const TEST_TAG = `E2E_USER_${Date.now()}`
const createdDataSourceIds = new Set<number>()

type RequiredDbType = 'Oracle' | 'SQLServer'
type TestDataSource = DataSource & { properties?: string }

const REQUIRED_RELATIONAL_TYPES: RequiredDbType[] = ['Oracle', 'SQLServer']

function normalizeDbType(type?: string) {
  return String(type || '').replace(/[\s_-]/g, '').toUpperCase()
}

function matchesDbType(actual: string | undefined, expected: string) {
  const normalizedActual = normalizeDbType(actual)
  const normalizedExpected = normalizeDbType(expected)
  if (normalizedExpected === 'SQLSERVER') {
    return normalizedActual === 'SQLSERVER' || normalizedActual === 'MSSQL'
  }
  return normalizedActual === normalizedExpected
}

function isReusableDataSourceForScenario(ds: DataSource, dbType: string) {
  const normalized = normalizeDbType(dbType)
  if (normalized === 'ORACLE') {
    const url = String(ds.url || '')
    return !url || url.includes('@//')
  }
  if (normalized === 'REDIS') {
    const properties = String((ds as TestDataSource).properties || '')
    return /"allowWrite"\s*:\s*true/i.test(properties) || /allowWrite\s*=\s*true/i.test(properties)
  }
  return true
}

async function getRequiredDataSource(request: APIRequestContext, dbType: string) {
  const list = await apiGetDataSourceList(request)
  const ds = list.find((item) => matchesDbType(item.dbType, dbType) && isReusableDataSourceForScenario(item, dbType))
  if (ds) {
    expect(ds.id, `${dbType} 数据源必须有 id`).toBeTruthy()
    return ds
  }

  const config = getDatabaseByType(dbType)
  test.skip(!config, `${dbType} 未在私有 E2E 环境中完整配置`)
  if (!config) throw new Error(`${dbType} E2E configuration is unavailable`)

  const name = `${TEST_TAG}_${dbType}_CONN`
  const payload = {
    name,
    dbType: config.dbType,
    host: config.host,
    port: config.port,
    databaseName: config.databaseName,
    username: config.username,
    password: config.password,
    url: config.url,
    driverClass: config.driverClass,
    properties: (config as TestDataSource).properties,
  } as TestDataSource
  const id = await apiCreateDataSource(request, payload)
  createdDataSourceIds.add(id)
  return { ...config!, id, name }
}

async function postJson<T = any>(request: APIRequestContext, path: string, data: unknown): Promise<T> {
  const res = await request.post(`${API_BASE_URL}${path}`, {
    data,
    headers: { 'Content-Type': 'application/json' },
  })
  expect(res.status(), `${path} HTTP 状态`).toBe(200)
  return res.json() as Promise<T>
}

async function getJson<T = any>(request: APIRequestContext, path: string): Promise<T> {
  const res = await request.get(`${API_BASE_URL}${path}`)
  expect(res.status(), `${path} HTTP 状态`).toBe(200)
  return res.json() as Promise<T>
}

async function assertJdbcConnectionWorks(request: APIRequestContext, ds: DataSource) {
  const json = await postJson<any>(request, `/api/datasource/${ds.id}/test`, {})
  expect(json.success, `${ds.name} 连接测试包装状态`).toBe(true)
  expect(json.code, `${ds.name} 连接测试 code`).toBe(200)
  expect(json.data, `${ds.name} 连接测试结果`).toBe(true)
}

async function pickDatabase(request: APIRequestContext, ds: DataSource, dbType: RequiredDbType) {
  const databases = await apiGetDatabases(request, ds.id!)
  expect(databases, `${dbType} 数据库/Schema 节点应返回数组`).toBeInstanceOf(Array)
  expect(databases.length, `${dbType} 至少应加载一个数据库/Schema 节点`).toBeGreaterThan(0)

  if (dbType === 'Oracle') {
    const username = String(ds.username || '').toUpperCase()
    return databases.find((name) => name.toUpperCase() === username) || databases[0]
  }

  const configured = ds.databaseName
  if (configured && databases.some((name) => name.toLowerCase() === configured.toLowerCase())) {
    return databases.find((name) => name.toLowerCase() === configured.toLowerCase())!
  }
  return databases.find((name) => !['master', 'tempdb', 'model', 'msdb'].includes(name.toLowerCase())) || databases[0]
}

function q(dbType: RequiredDbType, name: string) {
  if (dbType === 'SQLServer') return `[${name.replace(/]/g, ']]')}]`
  return name
}

function selectOneSql(dbType: RequiredDbType) {
  return dbType === 'Oracle' ? 'SELECT 1 AS ONE_VALUE FROM DUAL' : 'SELECT 1 AS one_value'
}

function multiSql(dbType: RequiredDbType) {
  return dbType === 'Oracle'
    ? 'SELECT 1 AS ONE_VALUE FROM DUAL; SELECT 2 AS TWO_VALUE FROM DUAL'
    : 'SELECT 1 AS one_value; SELECT 2 AS two_value'
}

function createTableSql(dbType: RequiredDbType, tableName: string) {
  if (dbType === 'Oracle') {
    return `CREATE TABLE ${q(dbType, tableName)} (ID NUMBER PRIMARY KEY, NAME VARCHAR2(60), FLAG NUMBER DEFAULT 0)`
  }
  return `CREATE TABLE ${q(dbType, tableName)} (id INT NOT NULL PRIMARY KEY, name NVARCHAR(60), flag INT DEFAULT 0)`
}

function insertSql(dbType: RequiredDbType, tableName: string) {
  const table = q(dbType, tableName)
  if (dbType === 'Oracle') {
    return `INSERT INTO ${table} (ID, NAME, FLAG) VALUES (1, 'alpha', 1)`
  }
  return `INSERT INTO ${table} (id, name, flag) VALUES (1, N'alpha', 1)`
}

function updateSql(dbType: RequiredDbType, tableName: string) {
  const table = q(dbType, tableName)
  return dbType === 'Oracle'
    ? `UPDATE ${table} SET NAME = 'beta', FLAG = 2 WHERE ID = 1`
    : `UPDATE ${table} SET name = N'beta', flag = 2 WHERE id = 1`
}

function selectRowsSql(dbType: RequiredDbType, tableName: string) {
  return `SELECT * FROM ${q(dbType, tableName)}`
}

function deleteSql(dbType: RequiredDbType, tableName: string) {
  return dbType === 'Oracle'
    ? `DELETE FROM ${q(dbType, tableName)} WHERE ID = 1`
    : `DELETE FROM ${q(dbType, tableName)} WHERE id = 1`
}

function dropSql(dbType: RequiredDbType, tableName: string) {
  if (dbType === 'SQLServer') {
    return `IF OBJECT_ID(N'${tableName}', N'U') IS NOT NULL DROP TABLE ${q(dbType, tableName)}`
  }
  return `DROP TABLE ${q(dbType, tableName)} PURGE`
}

function invalidSql(dbType: RequiredDbType) {
  return dbType === 'Oracle' ? 'SELECT * FROM TABLE_DOES_NOT_EXIST_FOR_E2E' : 'SELECT * FROM table_does_not_exist_for_e2e'
}

async function executeSqlRaw(request: APIRequestContext, ds: DataSource, databaseName: string, sql: string) {
  return postJson<any>(request, '/api/sql/execute', {
    dataSourceId: ds.id,
    databaseName,
    sql,
  })
}

async function executeSqlOk(request: APIRequestContext, ds: DataSource, databaseName: string, sql: string) {
  const json = await executeSqlRaw(request, ds, databaseName, sql)
  expect(json.code, sql).toBe(200)
  expect(json.data?.success, json.data?.message || sql).toBe(true)
  return json.data
}

async function collectSqlCleanupError(
  request: APIRequestContext,
  ds: DataSource,
  databaseName: string,
  sql: string,
): Promise<string | null> {
  try {
    const json = await executeSqlRaw(request, ds, databaseName, sql)
    if (json.code === 200 && json.data?.success === true) return null
    const message = String(json.data?.message || json.message || 'unknown cleanup error')
    if (/ORA-00942|does not exist|not exist|cannot find/i.test(message)) return null
    return `${sql}: ${message}`
  } catch (error) {
    return `${sql}: ${error instanceof Error ? error.message : String(error)}`
  }
}

function readResultCell(result: any, columnName: string): unknown {
  const row = Array.isArray(result?.data) ? result.data[0] : undefined
  if (!row || typeof row !== 'object') return undefined
  const key = Object.keys(row).find((item) => item.toUpperCase() === columnName.toUpperCase())
  return key ? row[key] : undefined
}

async function renameTableViaApi(request: APIRequestContext, ds: DataSource, databaseName: string, oldName: string, newName: string) {
  const json = await postJson<any>(request, '/api/metadata/rename', {
    dataSourceId: ds.id,
    databaseName,
    objectType: 'table',
    oldName,
    newName,
  })
  expect(json.code, `${ds.name} 表重命名 API code`).toBe(200)
  expect(json.success, `${ds.name} 表重命名 API 包装状态`).toBe(true)
  await apiEvictMetadataCache(request, ds.id!)
}

test.describe('用户视角 - Oracle / SQL Server 基础可用性', () => {
  for (const dbType of REQUIRED_RELATIONAL_TYPES) {
    test(`${dbType} 连接、元数据、Schema Hint 和多 SQL 返回结构合理`, async ({ request }) => {
      const ds = await getRequiredDataSource(request, dbType)
      await assertJdbcConnectionWorks(request, ds)
      const databaseName = await pickDatabase(request, ds, dbType)

      const tables = await apiGetTables(request, ds.id!, databaseName)
      expect(tables, `${dbType} 表节点应返回数组`).toBeInstanceOf(Array)

      const single = await executeSqlOk(request, ds, databaseName, selectOneSql(dbType))
      expect(single.columns?.length, `${dbType} SELECT 应返回列信息`).toBeGreaterThan(0)
      expect(single.data?.length, `${dbType} SELECT 应返回数据行`).toBeGreaterThan(0)
      expect(Number(readResultCell(single, 'ONE_VALUE')), `${dbType} SELECT should return numeric value 1`).toBe(1)

      const batch = await executeSqlOk(request, ds, databaseName, multiSql(dbType))
      expect(batch.batchItems, `${dbType} 多 SQL 应返回 batchItems`).toBeInstanceOf(Array)
      expect(batch.batchItems.length, `${dbType} 多 SQL 应至少包含两个结果`).toBeGreaterThanOrEqual(2)
      expect(batch.hasErrors, `${dbType} 多 SQL 不应有错误`).toBe(false)
      expect(batch.batchItems.every((item: any) => item.success !== false), `${dbType} every batch item should succeed`).toBe(true)
      expect(Number(readResultCell(batch.batchItems[0], 'ONE_VALUE')), `${dbType} first batch result should be 1`).toBe(1)
      expect(Number(readResultCell(batch.batchItems[1], 'TWO_VALUE')), `${dbType} second batch result should be 2`).toBe(2)

      const hint = await getJson<any>(
        request,
        `/api/metadata/schema-hint?dataSourceId=${ds.id}&databaseName=${encodeURIComponent(databaseName)}`,
      )
      expect(hint.code, `${dbType} Schema Hint code`).toBe(200)
      expect(hint.data?.tables, `${dbType} Schema Hint tables`).toBeInstanceOf(Array)
      expect(hint.data?.columns, `${dbType} Schema Hint columns`).toBeTruthy()
    })
  }
})

test.describe('用户视角 - Oracle / SQL Server 表操作与错误提示', () => {
  for (const dbType of REQUIRED_RELATIONAL_TYPES) {
    test(`${dbType} 建表、写入、更新、删除、重命名、表详情和错误 SQL`, async ({ request }) => {
      const ds = await getRequiredDataSource(request, dbType)
      const databaseName = await pickDatabase(request, ds, dbType)
      const baseName = `${TEST_TAG}_${normalizeDbType(dbType)}_T`.slice(0, dbType === 'Oracle' ? 28 : 80)
      const renamedName = `${baseName}_R`.slice(0, dbType === 'Oracle' ? 30 : 100)
      const originalSafety = await apiGetSqlSafety(request)

      try {
        await apiUpdateSqlSafety(request, { guardEnabled: false, readOnlyDefault: false })
        const preCleanupErrors = (await Promise.all([
          collectSqlCleanupError(request, ds, databaseName, dropSql(dbType, renamedName)),
          collectSqlCleanupError(request, ds, databaseName, dropSql(dbType, baseName)),
        ])).filter((error): error is string => Boolean(error))
        expect(preCleanupErrors, `${dbType} pre-cleanup should not hide SQL errors`).toEqual([])

        await executeSqlOk(request, ds, databaseName, createTableSql(dbType, baseName))
        await executeSqlOk(request, ds, databaseName, insertSql(dbType, baseName))
        await executeSqlOk(request, ds, databaseName, updateSql(dbType, baseName))

        const selected = await executeSqlOk(request, ds, databaseName, selectRowsSql(dbType, baseName))
        expect(selected.rowCount, `${dbType} 查询临时表应返回 1 行`).toBe(1)
        expect(Number(readResultCell(selected, 'ID')), `${dbType} updated ID should be 1`).toBe(1)
        expect(readResultCell(selected, 'NAME'), `${dbType} updated NAME should be beta`).toBe('beta')
        expect(Number(readResultCell(selected, 'FLAG')), `${dbType} updated FLAG should be 2`).toBe(2)

        const detail = await apiGetTableDetail(request, ds.id!, baseName, databaseName)
        expect(detail, `${dbType} 表详情应返回对象`).toBeTruthy()
        expect(detail?.columns, `${dbType} table detail columns should be an array`).toBeInstanceOf(Array)
        const detailColumnNames = (detail?.columns || []).map((column: any) => String(column.columnName).toUpperCase())
        expect(detailColumnNames, `${dbType} table detail should contain ID/NAME/FLAG`).toEqual(
          expect.arrayContaining(['ID', 'NAME', 'FLAG']),
        )

        await executeSqlOk(request, ds, databaseName, deleteSql(dbType, baseName))
        const afterDelete = await executeSqlOk(request, ds, databaseName, selectRowsSql(dbType, baseName))
        expect(afterDelete.rowCount, `${dbType} DELETE 后应无数据`).toBe(0)

        await renameTableViaApi(request, ds, databaseName, baseName, renamedName)
        const tablesAfterRename = await apiGetTables(request, ds.id!, databaseName)
        expect(
          tablesAfterRename.some((name) => name.toUpperCase() === renamedName.toUpperCase()),
          `${dbType} 重命名后对象树表列表应包含新表名`,
        ).toBe(true)

        const badSql = await executeSqlRaw(request, ds, databaseName, invalidSql(dbType))
        expect(badSql.data?.success, `${dbType} 错误 SQL 不应成功`).toBe(false)
        expect(String(badSql.data?.message || badSql.message), `${dbType} 错误 SQL 应有可见错误信息`).not.toHaveLength(0)
      } finally {
        const cleanupErrors = (await Promise.all([
          collectSqlCleanupError(request, ds, databaseName, dropSql(dbType, renamedName)),
          collectSqlCleanupError(request, ds, databaseName, dropSql(dbType, baseName)),
        ])).filter((error): error is string => Boolean(error))
        try {
          await apiUpdateSqlSafety(request, originalSafety)
        } catch (error) {
          cleanupErrors.push(`restore SQL safety: ${error instanceof Error ? error.message : String(error)}`)
        }
        expect(cleanupErrors, `${dbType} cleanup should not hide SQL or settings errors`).toEqual([])
      }
    })
  }
})

test.describe('用户视角 - Redis 节点和值操作', () => {
  async function getRedisDataSource(request: APIRequestContext) {
    const ds = await getRequiredDataSource(request, 'Redis')
    const dbs = await apiRedisGetDatabases(request, ds.id!)
    expect(dbs, 'Redis 数据库列表可作为连接可用性验证').toBeInstanceOf(Array)
    expect(dbs.length, 'Redis 至少应返回 DB 0').toBeGreaterThan(0)
    return ds
  }

  test('Redis 数据库、String/Hash/List/Set/ZSet、Key 详情和删除行为可用', async ({ request }) => {
    const ds = await getRedisDataSource(request)
    const dbs = await apiRedisGetDatabases(request, ds.id!)
    expect(dbs, 'Redis 数据库节点应返回数组').toBeInstanceOf(Array)
    expect(dbs.length, 'Redis 应至少加载 DB 0').toBeGreaterThan(0)

    const db = 0
    const keyPrefix = `${TEST_TAG}:redis`
    const stringKey = `${keyPrefix}:string`
    const hashKey = `${keyPrefix}:hash`
    const listKey = `${keyPrefix}:list`
    const setKey = `${keyPrefix}:set`
    const zsetKey = `${keyPrefix}:zset`

    try {
      for (const key of [stringKey, hashKey, listKey, setKey, zsetKey]) {
        await apiRedisExecute(request, ds.id!, db, `DEL ${key}`)
      }

      expect((await apiRedisExecute(request, ds.id!, db, `SET ${stringKey} user-value`)).success).toBe(true)
      expect((await apiRedisExecute(request, ds.id!, db, `HSET ${hashKey} name Alice role admin`)).success).toBe(true)
      expect((await apiRedisExecute(request, ds.id!, db, `RPUSH ${listKey} first second third`)).success).toBe(true)
      expect((await apiRedisExecute(request, ds.id!, db, `SADD ${setKey} red green blue`)).success).toBe(true)
      expect((await apiRedisExecute(request, ds.id!, db, `ZADD ${zsetKey} 1 low 2 mid 3 high`)).success).toBe(true)

      const scan = await apiRedisScanKeys(request, ds.id!, db, `${keyPrefix}:*`, 0, 100)
      const scannedKeys = scan.keys.map((item) => item.key)
      expect(scannedKeys).toEqual(expect.arrayContaining([stringKey, hashKey, listKey, setKey, zsetKey]))

      const detail = await postJson<any>(request, '/api/redis/key-detail', {
        dataSourceId: ds.id,
        db,
        key: stringKey,
      })
      expect(detail.code, 'Redis key-detail code').toBe(200)
      expect(JSON.stringify(detail.data), 'Redis String 详情应包含写入值').toContain('user-value')

      const hashDetail = await postJson<any>(request, '/api/redis/key-detail', {
        dataSourceId: ds.id,
        db,
        key: hashKey,
      })
      expect(hashDetail.code, 'Redis Hash key-detail code').toBe(200)
      expect(JSON.stringify(hashDetail.data), 'Redis Hash detail should include all written fields').toContain('admin')

      const stringRead = await apiRedisExecute(request, ds.id!, db, `GET ${stringKey}`)
      expect(stringRead.success).toBe(true)
      expect(JSON.stringify(stringRead.data), 'Redis String read should contain the written value').toContain('user-value')

      const hashRead = await apiRedisExecute(request, ds.id!, db, `HGETALL ${hashKey}`)
      expect(hashRead.success).toBe(true)
      expect(JSON.stringify(hashRead.data), 'Redis Hash read should contain Alice').toContain('Alice')
      expect(JSON.stringify(hashRead.data), 'Redis Hash read should contain admin').toContain('admin')

      const listRead = await apiRedisExecute(request, ds.id!, db, `LRANGE ${listKey} 0 -1`)
      expect(listRead.success).toBe(true)
      expect(JSON.stringify(listRead.data), 'Redis List read should contain first').toContain('first')
      expect(JSON.stringify(listRead.data), 'Redis List read should contain third').toContain('third')

      const setRead = await apiRedisExecute(request, ds.id!, db, `SMEMBERS ${setKey}`)
      expect(setRead.success).toBe(true)
      expect(JSON.stringify(setRead.data), 'Redis Set read should contain red').toContain('red')
      expect(JSON.stringify(setRead.data), 'Redis Set read should contain blue').toContain('blue')

      const zrange = await apiRedisExecute(request, ds.id!, db, `ZRANGE ${zsetKey} 0 -1`)
      expect(zrange.success).toBe(true)
      expect(JSON.stringify(zrange.data), 'Redis ZSet 读取应包含 mid').toContain('mid')
      expect(JSON.stringify(zrange.data), 'Redis ZSet read should contain low').toContain('low')
      expect(JSON.stringify(zrange.data), 'Redis ZSet read should contain high').toContain('high')

      expect((await apiRedisExecute(request, ds.id!, db, `DEL ${stringKey}`)).success).toBe(true)
      const scanAfterDelete = await apiRedisScanKeys(request, ds.id!, db, stringKey, 0, 100)
      expect(scanAfterDelete.keys.some((item) => item.key === stringKey), 'Redis 删除后扫描不应出现该 key').toBe(false)
    } finally {
      const cleanupErrors: string[] = []
      for (const key of [stringKey, hashKey, listKey, setKey, zsetKey]) {
        try {
          const result = await apiRedisExecute(request, ds.id!, db, `DEL ${key}`)
          if (!result.success) cleanupErrors.push(`${key}: ${result.message || 'Redis cleanup failed'}`)
        } catch (error) {
          cleanupErrors.push(`${key}: ${error instanceof Error ? error.message : String(error)}`)
        }
      }
      expect(cleanupErrors, 'Redis cleanup should not hide command errors').toEqual([])
    }
  })
})

test.afterAll(async ({ request }) => {
  const cleanupErrors: string[] = []
  for (const id of createdDataSourceIds) {
    try {
      await apiDeleteDataSource(request, id)
    } catch (error) {
      cleanupErrors.push(`${id}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  expect(cleanupErrors, 'created data source cleanup should not hide API errors').toEqual([])
})
