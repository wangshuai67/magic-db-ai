import type { APIRequestContext } from '@playwright/test'
import {
  apiEvictMetadataCache,
  apiExecuteSelect,
  apiExecuteSql,
  apiGetDatabases,
  apiGetTables,
  apiGetViews,
  apiMongoGetCollections,
  apiMongoGetDatabases,
} from './api-helpers'
import type { ObjectTreeNodeTarget } from './object-tree-helpers'
import {
  canWriteTestServerFixture,
  type TestServerInventoryEntry,
} from './test-server-inventory'

export type MetadataStrategy = 'CATALOG_ONLY' | 'CATALOG_THEN_SCHEMA' | 'SCHEMA_ONLY' | 'FLAT'
export type ObjectTreeLeafKind = 'table' | 'view' | 'collection'

export interface TestServerConnection extends TestServerInventoryEntry {
  id: number
}

export interface TestServerObjectTreePath {
  strategy: MetadataStrategy | 'MONGO_NATIVE'
  databaseName: string
  schemaName?: string
  folderKind: 'tables' | 'views'
  folderName: string | RegExp
  leafKind: ObjectTreeLeafKind
  leafName: string
  metaName?: string
}

export interface ObjectTreeDiscovery {
  path: TestServerObjectTreePath | null
  attempts: string[]
}

export interface DiscoverObjectTreeOptions {
  preferredDatabase?: string
  preferredSchema?: string
}

export interface IsolatedFixturePlan {
  databaseName: string
  schemaName?: string
  tableName: string
  create(): Promise<void>
  cleanup(): Promise<void>
  verifyRemoved(): Promise<void>
}

export interface TestServerObjectTreeTargets {
  connection: ObjectTreeNodeTarget
  database: ObjectTreeNodeTarget
  schema?: ObjectTreeNodeTarget
  folder: ObjectTreeNodeTarget
  leaf: ObjectTreeNodeTarget
  meta?: ObjectTreeNodeTarget
}

const API_BASE_URL = process.env.TEST_BASE_URL || 'http://localhost:18080'
const SYSTEM_SCOPE = /^(?:admin|config|local|information_schema|pg_catalog|sys|system(?:_schema)?|crdb_internal|mz_(?:catalog|internal)|rw_catalog|_timescaledb(?:_cache|_catalog|_config|_internal)|performance_schema)$/i

function unique(values: Array<string | undefined | null>): string[] {
  return [...new Set(values.filter((value): value is string => typeof value === 'string' && value.length > 0))]
}

export function prioritizeObjectScopes(values: string[], preferred?: string): string[] {
  return unique([preferred, ...values]).sort((left, right) => {
    const score = (value: string) => {
      if (preferred && value === preferred) return -100
      if (/^(?:public|dbo)$/i.test(value)) return 0
      if (SYSTEM_SCOPE.test(value)) return 100
      return 10
    }
    return score(left) - score(right)
  })
}

async function readApiData<T>(response: Awaited<ReturnType<APIRequestContext['get']>>, operation: string): Promise<T> {
  const text = await response.text()
  let body: { code?: number; message?: string; data?: T }
  try {
    body = JSON.parse(text) as typeof body
  } catch {
    throw new Error(`${operation}: HTTP ${response.status()} 返回非 JSON`)
  }
  if (!response.ok() || body.code !== 200) {
    throw new Error(`${operation}: HTTP ${response.status()} code=${body.code ?? 'null'} message=${body.message || '无'}`)
  }
  return body.data as T
}

async function getMetadataStrategy(request: APIRequestContext, dataSourceId: number): Promise<MetadataStrategy> {
  const response = await request.get(`${API_BASE_URL}/api/metadata/strategy?dataSourceId=${dataSourceId}`, {
    timeout: 60_000,
  })
  return readApiData<MetadataStrategy>(response, `读取数据源 ${dataSourceId} metadata strategy`)
}

async function getSchemas(
  request: APIRequestContext,
  dataSourceId: number,
  databaseName: string,
): Promise<string[]> {
  const response = await request.get(
    `${API_BASE_URL}/api/metadata/schemas?dataSourceId=${dataSourceId}&databaseName=${encodeURIComponent(databaseName)}`,
    { timeout: 60_000 },
  )
  return readApiData<string[]>(response, `读取数据源 ${dataSourceId} schemas`)
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

async function discoverRelationalScope(
  request: APIRequestContext,
  connection: TestServerConnection,
  strategy: MetadataStrategy,
  databaseName: string,
  schemaName: string | undefined,
  attempts: string[],
): Promise<TestServerObjectTreePath | null> {
  try {
    const tables = await apiGetTables(request, connection.id, databaseName, schemaName)
    attempts.push(`${databaseName}${schemaName ? `/${schemaName}` : ''}: tables=${tables.length}`)
    if (tables.length > 0) {
      return {
        strategy,
        databaseName,
        schemaName,
        folderKind: 'tables',
        folderName: /^表(?:\s*\(\d[\d,]*\))?$/,
        leafKind: 'table',
        leafName: tables[0],
        metaName: '列',
      }
    }
  } catch (error) {
    attempts.push(`${databaseName}${schemaName ? `/${schemaName}` : ''}: tables ERROR ${errorMessage(error)}`)
  }

  try {
    const views = await apiGetViews(request, connection.id, databaseName, schemaName)
    attempts.push(`${databaseName}${schemaName ? `/${schemaName}` : ''}: views=${views.length}`)
    if (views.length > 0) {
      return {
        strategy,
        databaseName,
        schemaName,
        folderKind: 'views',
        folderName: '视图',
        leafKind: 'view',
        leafName: views[0],
      }
    }
  } catch (error) {
    attempts.push(`${databaseName}${schemaName ? `/${schemaName}` : ''}: views ERROR ${errorMessage(error)}`)
  }
  return null
}

export async function discoverTestServerObjectTreePath(
  request: APIRequestContext,
  connection: TestServerConnection,
  options: DiscoverObjectTreeOptions = {},
): Promise<ObjectTreeDiscovery> {
  const attempts: string[] = []
  if (connection.dbType === 'MONGODB_NATIVE') {
    const databases = prioritizeObjectScopes(
      await apiMongoGetDatabases(request, connection.id),
      options.preferredDatabase || connection.databaseName,
    )
    for (const databaseName of databases) {
      try {
        const collections = await apiMongoGetCollections(request, connection.id, databaseName)
        attempts.push(`${databaseName}: collections=${collections.length}`)
        if (collections.length > 0) {
          return {
            attempts,
            path: {
              strategy: 'MONGO_NATIVE',
              databaseName,
              folderKind: 'tables',
              folderName: /^集合(?:\s*\(\d[\d,]*\))?$/,
              leafKind: 'collection',
              leafName: collections[0],
              metaName: '索引',
            },
          }
        }
      } catch (error) {
        attempts.push(`${databaseName}: collections ERROR ${errorMessage(error)}`)
      }
    }
    return { path: null, attempts }
  }

  const strategy = await getMetadataStrategy(request, connection.id)
  const databases = prioritizeObjectScopes(
    await apiGetDatabases(request, connection.id),
    options.preferredDatabase || connection.databaseName,
  )
  if (databases.length === 0 && strategy === 'FLAT') databases.push('')

  for (const databaseName of databases) {
    if (strategy === 'CATALOG_THEN_SCHEMA') {
      let schemas: string[] = []
      try {
        schemas = prioritizeObjectScopes(
          await getSchemas(request, connection.id, databaseName),
          options.preferredSchema,
        )
      } catch (error) {
        attempts.push(`${databaseName}: schemas ERROR ${errorMessage(error)}`)
      }
      for (const schemaName of schemas) {
        const path = await discoverRelationalScope(
          request,
          connection,
          strategy,
          databaseName,
          schemaName,
          attempts,
        )
        if (path) return { path, attempts }
      }
      continue
    }

    const path = await discoverRelationalScope(
      request,
      connection,
      strategy,
      databaseName,
      undefined,
      attempts,
    )
    if (path) return { path, attempts }
  }
  return { path: null, attempts }
}

export function buildTestServerObjectTreeTargets(
  connectionName: string,
  path: TestServerObjectTreePath,
): TestServerObjectTreeTargets {
  const parentNames: Array<string | RegExp> = [connectionName, path.databaseName]
  const parentTypes: ObjectTreeNodeTarget['parentTypes'] = ['connection', 'database']
  const targets: TestServerObjectTreeTargets = {
    connection: { type: 'connection', name: connectionName },
    database: {
      type: 'database',
      name: path.databaseName,
      parentNames: [connectionName],
      parentTypes: ['connection'],
    },
    folder: undefined as never,
    leaf: undefined as never,
  }
  if (path.schemaName) {
    targets.schema = {
      type: 'schema',
      name: path.schemaName,
      parentNames: [...parentNames],
      parentTypes: [...parentTypes],
    }
    parentNames.push(path.schemaName)
    parentTypes.push('schema')
  }
  targets.folder = {
    type: 'folder',
    name: path.folderName,
    parentNames: [...parentNames],
    parentTypes: [...parentTypes],
    folderKind: path.folderKind,
  }
  parentNames.push(path.folderName)
  parentTypes.push('folder')
  targets.leaf = {
    type: path.leafKind === 'view' ? 'view' : 'table',
    name: path.leafName,
    parentNames: [...parentNames],
    parentTypes: [...parentTypes],
  }
  if (path.leafKind === 'view') targets.leaf.objectKind = 'view'
  if (path.metaName) {
    targets.meta = {
      type: 'meta',
      name: path.metaName,
      parentNames: [...parentNames, path.leafName],
      parentTypes: [...parentTypes, targets.leaf.type],
    }
  }
  return targets
}

function fixtureSuffix(runId: string): string {
  const normalized = runId.toLowerCase().replace(/[^a-z0-9]+/g, '').slice(-18)
  if (!normalized) throw new Error('fixture runId 归一化后为空')
  return normalized
}

function numericCell(result: Awaited<ReturnType<typeof apiExecuteSelect>>): number {
  const row = result.data[0]
  if (!row) return 0
  const value = Object.values(row)[0]
  const number = Number(value)
  if (!Number.isFinite(number)) throw new Error(`清理核验返回非数字值: ${String(value)}`)
  return number
}

async function cleanupSteps(steps: Array<() => Promise<void>>): Promise<void> {
  const failures: string[] = []
  for (const step of steps) {
    try {
      await step()
    } catch (error) {
      failures.push(errorMessage(error))
    }
  }
  if (failures.length > 0) throw new Error(failures.join(' | '))
}

export function buildIsolatedObjectFixturePlan(
  request: APIRequestContext,
  connection: TestServerConnection,
  runId: string,
): IsolatedFixturePlan {
  if (connection.serviceSource !== 'isolated-test' || !canWriteTestServerFixture(connection)) {
    throw new Error(
      `${connection.dbType}: 空对象树不可造数；serviceSource=${connection.serviceSource || '未声明'} ownership=${connection.ownership || '未声明'} writeFixture=${String(connection.writeFixture)}`,
    )
  }

  const suffix = fixtureSuffix(runId)
  const scopeName = `magic_ot_${suffix}`
  const tableName = `rows_${suffix}`

  if (connection.dbType === 'Percona Server for MySQL') {
    const databaseName = connection.databaseName || 'magic_test'
    const qualifiedTable = `\`${databaseName}\`.\`${tableName}\``
    const execute = (sql: string) => apiExecuteSql(request, {
      dataSourceId: connection.id,
      databaseName,
      sql,
    })
    return {
      databaseName,
      tableName,
      async create() {
        await execute(`CREATE TABLE ${qualifiedTable} (id int PRIMARY KEY, label varchar(20) NOT NULL)`)
        await execute(`INSERT INTO ${qualifiedTable} (id, label) VALUES (1, 'alpha'), (2, 'beta')`)
        const rows = await apiExecuteSelect(request, {
          dataSourceId: connection.id,
          databaseName,
          sql: `SELECT count(*) AS fixture_rows FROM ${qualifiedTable}`,
        })
        if (numericCell(rows) !== 2) throw new Error('Percona fixture 必须精确包含 2 行')
        await apiEvictMetadataCache(request, connection.id)
      },
      async cleanup() {
        await execute(`DROP TABLE IF EXISTS ${qualifiedTable}`)
        await apiEvictMetadataCache(request, connection.id)
      },
      async verifyRemoved() {
        const catalog = await apiExecuteSelect(request, {
          dataSourceId: connection.id,
          databaseName,
          sql: `SELECT count(*) AS residual FROM information_schema.tables WHERE table_schema = '${databaseName}' AND table_name = '${tableName}'`,
        })
        if (numericCell(catalog) !== 0) throw new Error(`Percona table ${databaseName}.${tableName} 仍残留`)
        const tables = await apiGetTables(request, connection.id, databaseName)
        if (tables.includes(tableName)) throw new Error(`Percona metadata 仍返回 ${tableName}`)
      },
    }
  }

  if (connection.dbType === 'ScyllaDB') {
    const execute = (sql: string) => apiExecuteSql(request, {
      dataSourceId: connection.id,
      databaseName: connection.databaseName || 'system',
      sql,
    })
    return {
      databaseName: scopeName,
      tableName,
      async create() {
        await execute(`CREATE KEYSPACE ${scopeName} WITH replication = {'class': 'SimpleStrategy', 'replication_factor': 1}`)
        await execute(`CREATE TABLE ${scopeName}.${tableName} (id int PRIMARY KEY, label text)`)
        await execute(`INSERT INTO ${scopeName}.${tableName} (id, label) VALUES (1, 'alpha')`)
        await execute(`INSERT INTO ${scopeName}.${tableName} (id, label) VALUES (2, 'beta')`)
        const rows = await apiExecuteSelect(request, {
          dataSourceId: connection.id,
          databaseName: connection.databaseName || 'system',
          sql: `SELECT count(*) AS fixture_rows FROM ${scopeName}.${tableName}`,
        })
        if (numericCell(rows) !== 2) throw new Error('ScyllaDB fixture 必须精确包含 2 行')
        await apiEvictMetadataCache(request, connection.id)
      },
      async cleanup() {
        await execute(`DROP KEYSPACE IF EXISTS ${scopeName}`)
        await apiEvictMetadataCache(request, connection.id)
      },
      async verifyRemoved() {
        const catalog = await apiExecuteSelect(request, {
          dataSourceId: connection.id,
          databaseName: connection.databaseName || 'system',
          sql: `SELECT count(*) AS residual FROM system_schema.keyspaces WHERE keyspace_name = '${scopeName}'`,
        })
        if (numericCell(catalog) !== 0) throw new Error(`ScyllaDB keyspace ${scopeName} 仍残留`)
        const databases = await apiGetDatabases(request, connection.id)
        if (databases.includes(scopeName)) throw new Error(`ScyllaDB metadata 仍返回 ${scopeName}`)
      },
    }
  }

  if (connection.dbType === 'YugabyteDB') {
    const databaseName = connection.databaseName || 'yugabyte'
    const execute = (sql: string) => apiExecuteSql(request, {
      dataSourceId: connection.id,
      databaseName,
      sql,
    })
    return {
      databaseName,
      schemaName: scopeName,
      tableName,
      async create() {
        await execute(`CREATE SCHEMA ${scopeName}`)
        await execute(`CREATE TABLE ${scopeName}.${tableName} (id integer PRIMARY KEY, label varchar(20) NOT NULL)`)
        await execute(`INSERT INTO ${scopeName}.${tableName} (id, label) VALUES (1, 'alpha'), (2, 'beta')`)
        const rows = await apiExecuteSelect(request, {
          dataSourceId: connection.id,
          databaseName,
          schemaName: scopeName,
          sql: `SELECT count(*) AS fixture_rows FROM ${scopeName}.${tableName}`,
        })
        if (numericCell(rows) !== 2) throw new Error('YugabyteDB fixture 必须精确包含 2 行')
        await apiEvictMetadataCache(request, connection.id)
      },
      async cleanup() {
        await execute(`DROP SCHEMA IF EXISTS ${scopeName} CASCADE`)
        await apiEvictMetadataCache(request, connection.id)
      },
      async verifyRemoved() {
        const catalog = await apiExecuteSelect(request, {
          dataSourceId: connection.id,
          databaseName,
          sql: `SELECT count(*) AS residual FROM information_schema.schemata WHERE schema_name = '${scopeName}'`,
        })
        if (numericCell(catalog) !== 0) throw new Error(`YugabyteDB schema ${scopeName} 仍残留`)
        const schemas = await getSchemas(request, connection.id, databaseName)
        if (schemas.includes(scopeName)) throw new Error(`YugabyteDB metadata 仍返回 ${scopeName}`)
      },
    }
  }

  if (connection.dbType === 'Apache Spark') {
    const databaseName = connection.databaseName || 'default'
    const execute = (sql: string) => apiExecuteSql(request, {
      dataSourceId: connection.id,
      databaseName,
      sql,
    })
    return {
      databaseName: scopeName,
      tableName,
      async create() {
        await execute(`CREATE DATABASE ${scopeName}`)
        await execute(
          `CREATE TABLE ${scopeName}.${tableName} USING PARQUET AS SELECT * FROM VALUES (1, 'alpha'), (2, 'beta') AS fixture(id, label)`,
        )
        const rows = await apiExecuteSelect(request, {
          dataSourceId: connection.id,
          databaseName,
          sql: `SELECT count(*) AS fixture_rows FROM ${scopeName}.${tableName}`,
        })
        if (numericCell(rows) !== 2) throw new Error('Apache Spark fixture 必须精确包含 2 行')
        await apiEvictMetadataCache(request, connection.id)
      },
      async cleanup() {
        await cleanupSteps([
          async () => { await execute(`DROP TABLE IF EXISTS ${scopeName}.${tableName}`) },
          async () => { await execute(`DROP DATABASE IF EXISTS ${scopeName} CASCADE`) },
          () => apiEvictMetadataCache(request, connection.id),
        ])
      },
      async verifyRemoved() {
        const catalog = await apiExecuteSelect(request, {
          dataSourceId: connection.id,
          databaseName,
          sql: `SHOW DATABASES LIKE '${scopeName}'`,
        })
        if (catalog.data.length !== 0) throw new Error(`Apache Spark database ${scopeName} 仍残留`)
        const databases = await apiGetDatabases(request, connection.id)
        if (databases.includes(scopeName)) throw new Error(`Apache Spark metadata 仍返回 ${scopeName}`)
      },
    }
  }

  throw new Error(`${connection.dbType}: 空对象树虽允许造数，但没有完整的方言创建/清理 adapter`)
}
