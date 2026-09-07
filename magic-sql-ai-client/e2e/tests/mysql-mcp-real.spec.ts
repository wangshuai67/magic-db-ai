import { randomUUID } from 'node:crypto'
import {
  test,
  expect,
  type APIRequestContext,
  type APIResponse,
} from '../fixtures/authenticated.fixture'
import {
  apiGetDataSourceList,
  type DataSource,
} from '../helpers/api-helpers'
import {
  findWritablePersistedDataSource,
  loadTestServerInventory,
} from '../helpers/test-server-inventory'

const WRITABLE_INVENTORY_NAME = 'test-server-percona'
let DATA_SOURCE_ID = 0
let DATABASE_NAME = ''
const MCP_PROTOCOL_VERSION = '2025-11-25'

test.skip(!/^(1|true|yes|on)$/i.test(process.env.ENABLE_REAL_DB_TESTS?.trim() || ''), '真实 DB 测试需显式开启')
test.use({ trace: 'off', screenshot: 'off', video: 'off' })

const ALLOWED_DATASOURCE_KEYS = new Set([
  'id',
  'name',
  'dbType',
  'databaseName',
  'environment',
  'folderPath',
])
const SENSITIVE_KEY_PATTERN = /(?:url|properties|username|password|token|credential|secret|ssh|httpproxy|host|port|driverclass|driverkey)/i
const SENSITIVE_VALUE_PATTERN = /(?:jdbc:|bearer\s|sk-[a-z0-9]|(?:password|token|credential|secret|httpproxy|driverclass|driverkey)\s*[:=]|[?;&](?:user|username|password|token)=)/i

type JsonRecord = Record<string, unknown>
type Cleanup = () => Promise<void>

interface ApiEnvelope<T> {
  code: number
  message?: string
  data: T
}

interface SqlResult {
  success: boolean
  message?: string
  columns?: string[]
  data?: JsonRecord[]
  rowCount?: number
  updateCount?: number
}

interface McpRpcResult {
  isError?: boolean
  structuredContent?: unknown
  content?: Array<{ type?: string; text?: string }>
  tools?: Array<{ name?: string; inputSchema?: unknown }>
  protocolVersion?: string
  capabilities?: unknown
  serverInfo?: unknown
}

interface McpRpcResponse {
  jsonrpc: string
  id: number
  result?: McpRpcResult
  error?: { code?: number; message?: string }
}

function uniqueTableName() {
  const runId = `${Date.now().toString(36)}${randomUUID().replaceAll('-', '').slice(0, 8)}`.toLowerCase()
  return `mdb_e2e_${runId}_mcp`
}

async function envelope<T>(response: APIResponse, operation: string): Promise<T> {
  const text = await response.text()
  let payload: ApiEnvelope<T>
  try {
    payload = JSON.parse(text) as ApiEnvelope<T>
  } catch {
    throw new Error(`${operation} returned non-JSON HTTP ${response.status()}`)
  }
  if (!response.ok() || payload.code !== 200) {
    throw new Error(`${operation} failed: HTTP ${response.status()} code=${payload.code} message=${payload.message || 'unknown'}`)
  }
  return payload.data
}

async function targetDataSource(
  request: APIRequestContext,
): Promise<DataSource & { id: number }> {
  const [inventory, dataSources] = await Promise.all([
    loadTestServerInventory(),
    apiGetDataSourceList(request),
  ])
  const dataSource = findWritablePersistedDataSource(inventory, dataSources, {
    name: WRITABLE_INVENTORY_NAME,
  })
  if (!dataSource?.id) {
    test.skip(true, `RUNTIME BLOCKED：没有与严格清单 ${WRITABLE_INVENTORY_NAME} 完整匹配的持久化可写数据源`)
    throw new Error('unreachable after test.skip')
  }
  DATA_SOURCE_ID = dataSource.id
  DATABASE_NAME = dataSource.databaseName
  return dataSource as DataSource & { id: number }
}

async function executeRestSql(request: APIRequestContext, sql: string) {
  const result = await envelope<SqlResult>(
    await request.post('/api/sql/execute', {
      data: { dataSourceId: DATA_SOURCE_ID, databaseName: DATABASE_NAME, sql },
    }),
    'execute MySQL cleanup write',
  )
  expect(result.success, result.message || 'MySQL cleanup write failed').toBe(true)
  return result
}

async function executeRestSelect(request: APIRequestContext, sql: string) {
  const result = await envelope<SqlResult>(
    await request.post('/api/sql/execute/select', {
      data: {
        dataSourceId: DATA_SOURCE_ID,
        databaseName: DATABASE_NAME,
        sql,
        limit: 50,
        maxRows: 50,
      },
    }),
    'execute MySQL cleanup verification',
  )
  expect(result.success, result.message || 'MySQL cleanup verification failed').toBe(true)
  return result
}

async function evictMetadataCache(request: APIRequestContext) {
  await envelope<unknown>(
    await request.post('/api/metadata/cache/evict', {
      params: { dataSourceId: DATA_SOURCE_ID },
    }),
    'evict datasource metadata cache',
  )
}

function mcpErrorText(result: McpRpcResult) {
  return (result.content || [])
    .filter(item => item.type === 'text')
    .map(item => item.text || '')
    .join('\n')
}

function asRecord(value: unknown, operation: string): JsonRecord {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${operation} returned unexpected structured content`)
  }
  return value as JsonRecord
}

function nestedResultArray(value: unknown, operation: string): unknown[] {
  const structured = asRecord(value, operation)
  if (!Array.isArray(structured.result)) {
    throw new Error(`${operation} returned no result array`)
  }
  return structured.result
}

class McpClient {
  private nextId = 1

  constructor(private readonly request: APIRequestContext) {}

  async rpc(method: string, params: JsonRecord): Promise<McpRpcResult> {
    const id = this.nextId++
    const response = await this.request.post('/api/mcp', {
      data: { jsonrpc: '2.0', id, method, params },
    })
    const text = await response.text()
    let payload: McpRpcResponse
    try {
      payload = JSON.parse(text) as McpRpcResponse
    } catch {
      throw new Error(`MCP ${method} returned non-JSON HTTP ${response.status()}`)
    }
    if (!response.ok() || payload.error || !payload.result) {
      throw new Error(`MCP ${method} failed: HTTP ${response.status()} code=${payload.error?.code ?? 'none'} message=${payload.error?.message || 'unknown'}`)
    }
    expect(payload.jsonrpc).toBe('2.0')
    expect(payload.id).toBe(id)
    return payload.result
  }

  initialize() {
    return this.rpc('initialize', {
      protocolVersion: MCP_PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: 'mysql-mcp-real-e2e', version: '1.0.0' },
    })
  }

  listTools() {
    return this.rpc('tools/list', {})
  }

  callTool(name: string, args: JsonRecord) {
    return this.rpc('tools/call', { name, arguments: args })
  }
}

async function assertMcpReady(client: McpClient) {
  const initialized = await client.initialize()
  expect(initialized.protocolVersion).toBe(MCP_PROTOCOL_VERSION)
  expect(initialized.capabilities).toBeDefined()
  expect(initialized.serverInfo).toBeDefined()

  const listed = await client.listTools()
  const toolNames = (listed.tools || []).map(tool => tool.name)
  expect(toolNames).toEqual(expect.arrayContaining([
    'datasource.list',
    'metadata.tables',
    'sql.execute_select',
    'sql.execute_update',
  ]))
}

function inspectForSensitiveData(value: unknown, path = '$'): string[] {
  const violations: string[] = []
  if (Array.isArray(value)) {
    value.forEach((item, index) => violations.push(...inspectForSensitiveData(item, `${path}[${index}]`)))
    return violations
  }
  if (value && typeof value === 'object') {
    for (const [key, child] of Object.entries(value as JsonRecord)) {
      const childPath = `${path}.${key}`
      if (SENSITIVE_KEY_PATTERN.test(key)) violations.push(`${childPath} (sensitive key)`)
      violations.push(...inspectForSensitiveData(child, childPath))
    }
    return violations
  }
  if (typeof value === 'string' && SENSITIVE_VALUE_PATTERN.test(value)) {
    violations.push(`${path} (sensitive value marker)`)
  }
  return violations
}

function tableNames(result: McpRpcResult) {
  return nestedResultArray(result.structuredContent, 'metadata.tables').map(String)
}

function selectRows(result: McpRpcResult) {
  const structured = asRecord(result.structuredContent, 'sql.execute_select')
  expect(structured.success, String(structured.message || mcpErrorText(result))).toBe(true)
  expect(Array.isArray(structured.data)).toBe(true)
  return structured.data as JsonRecord[]
}

async function countRemoteTable(request: APIRequestContext, tableName: string) {
  const result = await executeRestSelect(request, `SELECT COUNT(*) AS table_count
    FROM information_schema.tables
    WHERE table_schema = '${DATABASE_NAME}' AND table_name = '${tableName}'`)
  return Number(result.data?.[0]?.table_count ?? -1)
}

async function runCleanups(cleanups: Cleanup[], primaryError: unknown) {
  const cleanupErrors: unknown[] = []
  for (const cleanup of [...cleanups].reverse()) {
    try {
      await cleanup()
    } catch (error) {
      cleanupErrors.push(error)
    }
  }
  if (cleanupErrors.length) {
    const causes = primaryError === undefined ? cleanupErrors : [primaryError, ...cleanupErrors]
    throw new AggregateError(causes, 'MySQL MCP E2E cleanup failed')
  }
}

test.describe('MySQL MCP boundary - real datasource and writes', () => {
  test('datasource.list exposes only the public MCP allowlist', async ({ request }) => {
    const client = new McpClient(request)
    await assertMcpReady(client)

    const response = await client.callTool('datasource.list', {})
    expect(response.isError, mcpErrorText(response)).toBe(false)
    const dataSources = nestedResultArray(response.structuredContent, 'datasource.list')
    expect(dataSources.length).toBeGreaterThan(0)

    const unexpectedKeys = new Set<string>()
    dataSources.forEach((value, index) => {
      const item = asRecord(value, `datasource.list result ${index}`)
      for (const key of Object.keys(item)) {
        if (!ALLOWED_DATASOURCE_KEYS.has(key)) unexpectedKeys.add(key)
      }
    })
    const unexpectedFields = [...unexpectedKeys].sort()
    const sensitivePaths = inspectForSensitiveData(dataSources)

    expect(
      unexpectedFields,
      `datasource.list returned non-allowlisted fields: ${unexpectedFields.join(', ')}`,
    ).toEqual([])
    expect(
      sensitivePaths,
      `datasource.list returned sensitive paths: ${sensitivePaths.join(', ')}`,
    ).toEqual([])
  })

  test('write mode is opt-in and a dynamic table is fully removed', async ({ request }) => {
    test.slow()
    await targetDataSource(request)
    const client = new McpClient(request)
    await assertMcpReady(client)

    const tableName = uniqueTableName()
    expect(tableName).toMatch(/^mdb_e2e_[a-z0-9]+_mcp$/)

    const cleanups: Cleanup[] = [
      async () => {
        expect(await countRemoteTable(request, tableName), `${tableName} survived all cleanup layers`).toBe(0)
      },
      async () => {
        await evictMetadataCache(request)
      },
      async () => {
        await executeRestSql(request, `DROP TABLE IF EXISTS \`${tableName}\``)
      },
      async () => {
        const cleanup = await client.callTool('sql.execute_update', {
          dataSourceId: DATA_SOURCE_ID,
          databaseName: DATABASE_NAME,
          sql: `DROP TABLE IF EXISTS \`${tableName}\``,
          readOnly: false,
        })
        expect(cleanup.isError, mcpErrorText(cleanup)).toBe(false)
      },
    ]

    let primaryError: unknown
    try {
      const defaultWrite = await client.callTool('sql.execute_update', {
        dataSourceId: DATA_SOURCE_ID,
        databaseName: DATABASE_NAME,
        sql: `CREATE TABLE \`${tableName}\` (id INT PRIMARY KEY, label VARCHAR(32) NOT NULL)`,
      })
      expect(defaultWrite.isError, 'sql.execute_update must reject writes unless readOnly=false').toBe(true)
      expect(mcpErrorText(defaultWrite)).toMatch(/read.?only|query|select|write|ddl|create|查询|只允许/i)

      const catalogBefore = await client.callTool('metadata.tables', {
        dataSourceId: DATA_SOURCE_ID,
        databaseName: DATABASE_NAME,
      })
      expect(catalogBefore.isError, mcpErrorText(catalogBefore)).toBe(false)
      expect(tableNames(catalogBefore)).not.toContain(tableName)
      expect(await countRemoteTable(request, tableName)).toBe(0)

      const create = await client.callTool('sql.execute_update', {
        dataSourceId: DATA_SOURCE_ID,
        databaseName: DATABASE_NAME,
        sql: `CREATE TABLE \`${tableName}\` (id INT PRIMARY KEY, label VARCHAR(32) NOT NULL)`,
        readOnly: false,
      })
      expect(create.isError, mcpErrorText(create)).toBe(false)
      expect(asRecord(create.structuredContent, 'CREATE TABLE').success).toBe(true)

      const insert = await client.callTool('sql.execute_update', {
        dataSourceId: DATA_SOURCE_ID,
        databaseName: DATABASE_NAME,
        sql: `INSERT INTO \`${tableName}\` (id, label) VALUES (1, 'alpha'), (2, 'beta')`,
        readOnly: false,
      })
      expect(insert.isError, mcpErrorText(insert)).toBe(false)
      const insertResult = asRecord(insert.structuredContent, 'INSERT')
      expect(insertResult.success).toBe(true)
      expect(Number(insertResult.updateCount)).toBe(2)

      const selected = await client.callTool('sql.execute_select', {
        dataSourceId: DATA_SOURCE_ID,
        databaseName: DATABASE_NAME,
        sql: `SELECT id, label FROM \`${tableName}\` ORDER BY id`,
        limit: 10,
        maxRows: 10,
      })
      expect(selected.isError, mcpErrorText(selected)).toBe(false)
      expect(selectRows(selected)).toEqual([
        expect.objectContaining({ id: 1, label: 'alpha' }),
        expect.objectContaining({ id: 2, label: 'beta' }),
      ])

      await evictMetadataCache(request)
      const catalogAfterInsert = await client.callTool('metadata.tables', {
        dataSourceId: DATA_SOURCE_ID,
        databaseName: DATABASE_NAME,
      })
      expect(catalogAfterInsert.isError, mcpErrorText(catalogAfterInsert)).toBe(false)
      expect(tableNames(catalogAfterInsert)).toContain(tableName)

      const drop = await client.callTool('sql.execute_update', {
        dataSourceId: DATA_SOURCE_ID,
        databaseName: DATABASE_NAME,
        sql: `DROP TABLE \`${tableName}\``,
        readOnly: false,
      })
      expect(drop.isError, mcpErrorText(drop)).toBe(false)
      expect(asRecord(drop.structuredContent, 'DROP TABLE').success).toBe(true)

      await evictMetadataCache(request)
      const catalogAfterDrop = await client.callTool('metadata.tables', {
        dataSourceId: DATA_SOURCE_ID,
        databaseName: DATABASE_NAME,
      })
      expect(catalogAfterDrop.isError, mcpErrorText(catalogAfterDrop)).toBe(false)
      expect(tableNames(catalogAfterDrop)).not.toContain(tableName)
      expect(await countRemoteTable(request, tableName)).toBe(0)
    } catch (error) {
      primaryError = error
      throw error
    } finally {
      await runCleanups(cleanups, primaryError)
    }
  })
})
