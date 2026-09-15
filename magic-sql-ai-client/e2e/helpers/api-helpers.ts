/**
 * API 辅助函数：直接调用后端 API 进行测试准备和数据验证
 */

import { APIRequestContext } from '@playwright/test'

const BASE_URL = process.env.TEST_BASE_URL || 'http://localhost:18080'

export interface Result<T> {
  code: number
  message: string
  data: T
  timestamp: number
}

export interface DataSource {
  id?: number
  name: string
  dbType: string
  host?: string
  port?: number
  databaseName: string
  username?: string
  password?: string
  url?: string
  driverClass?: string
  properties?: string
}

export interface SqlResult {
  success: boolean
  message: string
  columns: string[]
  data: Record<string, unknown>[]
  updateCount?: number
  rowCount: number
  executionTime: number
}

export interface SqlHistoryItem {
  id: number
  dataSourceId: number
  dataSourceName?: string
  databaseName?: string
  sqlContent: string
  executionTime: number
  rowCount: number
  status: number
  createTime?: string
}

export interface ToolRecord {
  id: number
  toolType: string
  dataSourceId?: number
  dataSourceName?: string
  databaseName?: string
  status: number
  parameters?: string
  resultSummary?: string
  createTime?: string
}

async function readApiResultText<T>(res: Awaited<ReturnType<APIRequestContext['get']>>, operation: string): Promise<{ text: string; json: Result<T> }> {
  const responseText = await res.text()
  let result: Result<T>
  try {
    result = JSON.parse(responseText) as Result<T>
  } catch {
    throw new Error(`${operation}失败：HTTP ${res.status()}，响应不是 JSON：${responseText.slice(0, 500)}`)
  }
  if (!res.ok() || result.code !== 200) {
    throw new Error(`${operation}失败：HTTP ${res.status()}，code=${result.code}，message=${result.message || '无'}，response=${responseText.slice(0, 1000)}`)
  }
  return { text: responseText, json: result }
}

async function readApiResult<T>(res: Awaited<ReturnType<APIRequestContext['get']>>, operation: string): Promise<Result<T>> {
  return (await readApiResultText<T>(res, operation)).json
}

// --- 数据源 API ---

/**
 * 数据源列表的原始响应体（未经二次序列化）。凭据泄露核验用：
 * 断言体里不出现 config/e2e.env 下发的明文密码时必须拿 wire 原文，而不是重新 JSON.stringify。
 */
export async function apiGetDataSourceListRawBody(request: APIRequestContext): Promise<string> {
  const res = await request.get(`${BASE_URL}/api/datasource/list`)
  return (await readApiResultText<DataSource[]>(res, '获取数据源列表响应体')).text
}

/** 数据源详情的原始响应体，用途同上。 */
export async function apiGetDataSourceDetailRawBody(request: APIRequestContext, id: number): Promise<string> {
  const res = await request.get(`${BASE_URL}/api/datasource/${id}`)
  return (await readApiResultText<DataSource>(res, `获取数据源 ${id} 详情响应体`)).text
}

// --- Global settings API ---

export async function apiGetGlobalSettings(request: APIRequestContext): Promise<Record<string, unknown>> {
  const res = await request.get(`${BASE_URL}/api/settings?key=global`)
  const json = await readApiResult<string>(res, 'Get global settings')
  try {
    const parsed = JSON.parse(json.data || '{}')
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error(`settings payload is not an object: ${json.data}`)
    }
    return parsed as Record<string, unknown>
  } catch (error) {
    throw new Error(`Parse global settings failed: ${error instanceof Error ? error.message : String(error)}`)
  }
}

export async function apiSetGlobalSettings(
  request: APIRequestContext,
  settings: Record<string, unknown>,
): Promise<void> {
  const res = await request.put(`${BASE_URL}/api/settings?key=global`, {
    data: JSON.stringify(settings),
    headers: { 'Content-Type': 'application/json' },
  })
  await readApiResult<unknown>(res, 'Set global settings')
}

export async function apiPatchGlobalSettings(
  request: APIRequestContext,
  patch: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const current = await apiGetGlobalSettings(request)
  const next = { ...current, ...patch }
  await apiSetGlobalSettings(request, next)
  return next
}

export async function apiGetDataSourceList(request: APIRequestContext): Promise<DataSource[]> {
  const res = await request.get(`${BASE_URL}/api/datasource/list`)
  const json = await readApiResult<DataSource[]>(res, '???????')
  return json.data
}

export async function apiCreateDataSource(request: APIRequestContext, ds: DataSource): Promise<number> {
  const res = await request.post(`${BASE_URL}/api/datasource`, {
    data: ds,
    headers: { 'Content-Type': 'application/json' },
  })
  const responseText = await res.text()
  let json: Result<DataSource>
  try {
    json = JSON.parse(responseText) as Result<DataSource>
  } catch {
    throw new Error(`创建数据源失败：HTTP ${res.status()}，响应不是 JSON：${responseText.slice(0, 500)}`)
  }
  if (!res.ok() || json.code !== 200 || !json.data?.id) {
    throw new Error(
      `创建数据源失败：name=${ds.name}，HTTP ${res.status()}，code=${json.code}，message=${json.message || '无'}，response=${responseText.slice(0, 1000)}`,
    )
  }
  return json.data.id
}

export async function apiDeleteDataSource(request: APIRequestContext, id: number): Promise<void> {
  const res = await request.delete(`${BASE_URL}/api/datasource/${id}`)
  await readApiResult<unknown>(res, `删除数据源 ${id}`)
}

export async function apiTestConnection(request: APIRequestContext, id: number): Promise<boolean> {
  const res = await request.post(`${BASE_URL}/api/datasource/${id}/test`)
  const json = (await res.json()) as Result<boolean>
  return json.data
}

// --- SQL 执行 API ---

export interface SqlExecuteParams {
  dataSourceId: number
  databaseName?: string
  schemaName?: string
  sql: string
  maxRows?: number
  offset?: number
  limit?: number
  countOnly?: boolean
}

export async function apiExecuteSql(request: APIRequestContext, params: SqlExecuteParams): Promise<SqlResult> {
  const res = await request.post(`${BASE_URL}/api/sql/execute`, {
    data: params,
    headers: { 'Content-Type': 'application/json' },
  })
  const json = await readApiResult<SqlResult>(res, '执行 SQL')
  return json.data
}

export async function apiExecuteSelect(request: APIRequestContext, params: SqlExecuteParams): Promise<SqlResult> {
  const res = await request.post(`${BASE_URL}/api/sql/execute/select`, {
    data: params,
    headers: { 'Content-Type': 'application/json' },
  })
  const json = await readApiResult<SqlResult>(res, '执行查询 SQL')
  return json.data
}

export interface ResultQueryFilter {
  column: string
  operator: 'EQ' | 'NE' | 'GT' | 'GTE' | 'LT' | 'LTE'
    | 'CONTAINS' | 'STARTS_WITH' | 'ENDS_WITH' | 'BETWEEN' | 'IN' | 'IS_NULL' | 'IS_NOT_NULL'
  conjunction?: 'AND' | 'OR'
  value?: unknown
  endValue?: unknown
  values?: unknown[]
}

export interface ResultQueryParams {
  dataSourceId: number
  databaseName?: string
  schemaName?: string
  baseSql: string
  columns: string[]
  filters: ResultQueryFilter[]
  sorts: Array<{ column: string; direction: 'ASC' | 'DESC' }>
  offset?: number
  limit?: number
}

export interface ResultQueryPageResponse {
  supported: boolean
  reason?: string
  previewSql?: string
  result?: SqlResult
}

export interface ResultQueryCountResponse {
  supported: boolean
  reason?: string
  previewSql?: string
  result?: {
    success: boolean
    message?: string
    totalRows?: number
    totalState?: string
    status?: string
  }
}

export async function apiQueryResultPage(
  request: APIRequestContext,
  params: ResultQueryParams,
): Promise<ResultQueryPageResponse> {
  const res = await request.post(`${BASE_URL}/api/sql/result-query/page`, {
    data: params,
    headers: { 'Content-Type': 'application/json' },
  })
  const json = await readApiResult<ResultQueryPageResponse>(res, '结果筛选分页')
  return json.data
}

export async function apiCountResultRows(
  request: APIRequestContext,
  params: ResultQueryParams,
): Promise<ResultQueryCountResponse> {
  const res = await request.post(`${BASE_URL}/api/sql/result-query/count`, {
    data: params,
    headers: { 'Content-Type': 'application/json' },
  })
  const json = await readApiResult<ResultQueryCountResponse>(res, '结果筛选统计')
  return json.data
}

// --- 元数据 API ---

export async function apiGetDatabases(request: APIRequestContext, dataSourceId: number, timeout = 60000): Promise<string[]> {
  const res = await request.get(`${BASE_URL}/api/metadata/databases?dataSourceId=${dataSourceId}`, { timeout })
  const json = await readApiResult<string[]>(res, `获取数据源 ${dataSourceId} 的数据库列表`)
  return json.data
}

export async function apiGetTables(request: APIRequestContext, dataSourceId: number, databaseName?: string, schemaName?: string): Promise<string[]> {
  let url = `${BASE_URL}/api/metadata/tables?dataSourceId=${dataSourceId}`
  if (databaseName) url += `&databaseName=${encodeURIComponent(databaseName)}`
  if (schemaName) url += `&schemaName=${encodeURIComponent(schemaName)}`
  const res = await request.get(url)
  const json = await readApiResult<string[]>(res, `????? ${dataSourceId} ????`)
  return json.data
}

export async function apiGetViews(request: APIRequestContext, dataSourceId: number, databaseName?: string, schemaName?: string): Promise<string[]> {
  let url = `${BASE_URL}/api/metadata/views?dataSourceId=${dataSourceId}`
  if (databaseName) url += `&databaseName=${encodeURIComponent(databaseName)}`
  if (schemaName) url += `&schemaName=${encodeURIComponent(schemaName)}`
  const res = await request.get(url)
  const json = await readApiResult<string[]>(res, `????? ${dataSourceId} ?????`)
  return json.data
}

export async function apiGetTableDetail(request: APIRequestContext, dataSourceId: number, tableName: string, databaseName?: string, schemaName?: string): Promise<unknown> {
  let url = `${BASE_URL}/api/metadata/table-detail?dataSourceId=${dataSourceId}&tableName=${encodeURIComponent(tableName)}`
  if (databaseName) url += `&databaseName=${encodeURIComponent(databaseName)}`
  if (schemaName) url += `&schemaName=${encodeURIComponent(schemaName)}`
  const res = await request.get(url)
  const json = await readApiResult<unknown>(res, `????? ${dataSourceId} ?? ${tableName} ??`)
  return json.data
}

export async function apiEvictMetadataCache(request: APIRequestContext, dataSourceId: number): Promise<void> {
  const res = await request.post(`${BASE_URL}/api/metadata/cache/evict?dataSourceId=${dataSourceId}`, {
    data: {},
    headers: { 'Content-Type': 'application/json' },
  })
  await readApiResult<unknown>(res, `????? ${dataSourceId} ??????`)
}

// --- SQL 历史 API ---

export async function apiGetSqlHistory(request: APIRequestContext, dataSourceId?: number, limit = 50): Promise<SqlHistoryItem[]> {
  let url = `${BASE_URL}/api/sql/history?limit=${limit}`
  if (dataSourceId) url += `&dataSourceId=${dataSourceId}`
  const res = await request.get(url)
  const json = (await res.json()) as Result<SqlHistoryItem[]>
  return json.data
}

// --- AI API ---

export async function apiGetAiProviders(request: APIRequestContext): Promise<{ defaultProvider: string; providers: string[] }> {
  const res = await request.get(`${BASE_URL}/api/ai/providers`)
  const json = (await res.json()) as Result<{ defaultProvider: string; providers: string[] }>
  return json.data
}

export async function apiGenerateSql(request: APIRequestContext, params: {
  dataSourceId: number
  description: string
  dbType?: string
}): Promise<unknown> {
  const res = await request.post(`${BASE_URL}/api/ai/generate-sql`, {
    data: params,
    headers: { 'Content-Type': 'application/json' },
  })
  const json = (await res.json()) as Result<unknown>
  return json.data
}

// --- 设置 API ---

export async function apiGetSqlSafety(request: APIRequestContext): Promise<{ guardEnabled: boolean; readOnlyDefault: boolean }> {
  const res = await request.get(`${BASE_URL}/api/settings/sql-safety`)
  const json = await readApiResult<{ guardEnabled: boolean; readOnlyDefault: boolean }>(res, '获取 SQL 安全设置')
  return json.data
}

export async function apiUpdateSqlSafety(
  request: APIRequestContext,
  settings: { guardEnabled: boolean; readOnlyDefault: boolean },
): Promise<void> {
  const res = await request.put(`${BASE_URL}/api/settings/sql-safety`, {
    data: settings,
    headers: { 'Content-Type': 'application/json' },
  })
  await readApiResult<unknown>(res, '更新 SQL 安全设置')
}

// --- SQL 片段（保存查询）API ---

export interface SqlSnippet {
  id?: number
  title: string
  content: string
  category: string
  tags?: string
  dataSourceId?: number
}

export async function apiCreateSnippet(request: APIRequestContext, snippet: SqlSnippet): Promise<number> {
  const res = await request.post(`${BASE_URL}/api/snippets`, {
    data: snippet,
    headers: { 'Content-Type': 'application/json' },
  })
  const json = (await res.json()) as Result<SqlSnippet>
  return json.data.id!
}

export async function apiGetSnippets(request: APIRequestContext, category?: string, keyword?: string): Promise<SqlSnippet[]> {
  let url = `${BASE_URL}/api/snippets`
  const params = new URLSearchParams()
  if (category) params.set('category', category)
  if (keyword) params.set('keyword', keyword)
  if (params.toString()) url += `?${params.toString()}`
  const res = await request.get(url)
  const json = (await res.json()) as Result<SqlSnippet[]>
  return json.data
}

export async function apiDeleteSnippet(request: APIRequestContext, id: number) {
  await request.delete(`${BASE_URL}/api/snippets/${id}`)
}

// --- 函数 / 存储过程 / 触发器 API ---

export async function apiGetFunctions(request: APIRequestContext, dataSourceId: number, databaseName?: string, schemaName?: string): Promise<string[]> {
  let url = `${BASE_URL}/api/metadata/functions?dataSourceId=${dataSourceId}`
  if (databaseName) url += `&databaseName=${encodeURIComponent(databaseName)}`
  if (schemaName) url += `&schemaName=${encodeURIComponent(schemaName)}`
  const res = await request.get(url)
  const json = (await res.json()) as Result<string[]>
  return json.data
}

export async function apiGetProcedures(request: APIRequestContext, dataSourceId: number, databaseName?: string, schemaName?: string): Promise<string[]> {
  let url = `${BASE_URL}/api/metadata/procedures?dataSourceId=${dataSourceId}`
  if (databaseName) url += `&databaseName=${encodeURIComponent(databaseName)}`
  if (schemaName) url += `&schemaName=${encodeURIComponent(schemaName)}`
  const res = await request.get(url)
  const json = (await res.json()) as Result<string[]>
  return json.data
}

export async function apiGetTriggers(request: APIRequestContext, dataSourceId: number, databaseName?: string, schemaName?: string): Promise<string[]> {
  let url = `${BASE_URL}/api/metadata/triggers?dataSourceId=${dataSourceId}`
  if (databaseName) url += `&databaseName=${encodeURIComponent(databaseName)}`
  if (schemaName) url += `&schemaName=${encodeURIComponent(schemaName)}`
  const res = await request.get(url)
  const json = (await res.json()) as Result<string[]>
  return json.data
}

// --- NoSQL API ---

export interface NoSqlResult {
  success: boolean
  message: string
  columns: string[]
  data: Record<string, any>[]
  executionTime: number
  rowCount?: number
}

// MongoDB
export async function apiMongoTestConnection(request: APIRequestContext, data: Partial<DataSource>): Promise<boolean> {
  const res = await request.post(`${BASE_URL}/api/mongo/test-connection`, {
    data: {
      name: 'E2E-MongoDB-Probe',
      dbType: 'MongoDB Native',
      ...data,
    },
    headers: { 'Content-Type': 'application/json' },
  })
  const json = (await res.json()) as Result<boolean>
  return json.data
}

export async function apiMongoGetDatabases(request: APIRequestContext, dataSourceId: number): Promise<string[]> {
  const res = await request.post(`${BASE_URL}/api/mongo/databases`, {
    data: { dataSourceId },
    headers: { 'Content-Type': 'application/json' },
  })
  const json = (await res.json()) as Result<string[]>
  return json.data
}

export async function apiMongoGetCollections(request: APIRequestContext, dataSourceId: number, database: string): Promise<string[]> {
  const res = await request.post(`${BASE_URL}/api/mongo/collections`, {
    data: { dataSourceId, database },
    headers: { 'Content-Type': 'application/json' },
  })
  const json = (await res.json()) as Result<string[]>
  return json.data
}

export async function apiMongoExecute(request: APIRequestContext, dataSourceId: number, database: string, script: string): Promise<NoSqlResult> {
  const res = await request.post(`${BASE_URL}/api/mongo/execute`, {
    data: { dataSourceId, database, script },
    headers: { 'Content-Type': 'application/json' },
  })
  const json = (await res.json()) as Result<NoSqlResult>
  return json.data
}

// Redis
export interface RedisDbInfo {
  index: number
  name: string
  keyCount?: number
}

export interface RedisKeyInfo {
  key: string
  type: string
  ttl: number
}

export interface RedisKeyScanResult {
  keys: RedisKeyInfo[]
  cursor: number
  finished: boolean
}

export async function apiRedisTestConnection(request: APIRequestContext, data: Partial<DataSource>): Promise<boolean> {
  const res = await request.post(`${BASE_URL}/api/redis/test-connection`, {
    data,
    headers: { 'Content-Type': 'application/json' },
  })
  const json = (await res.json()) as Result<boolean>
  return json.data
}

export async function apiRedisGetDatabases(request: APIRequestContext, dataSourceId: number): Promise<RedisDbInfo[]> {
  const res = await request.post(`${BASE_URL}/api/redis/databases`, {
    data: { dataSourceId },
    headers: { 'Content-Type': 'application/json' },
  })
  const json = (await res.json()) as Result<RedisDbInfo[]>
  return json.data
}

export async function apiRedisScanKeys(request: APIRequestContext, dataSourceId: number, db: number, pattern = '*', cursor = 0, count = 100): Promise<RedisKeyScanResult> {
  const res = await request.post(`${BASE_URL}/api/redis/keys`, {
    data: { dataSourceId, db, pattern, cursor, count },
    headers: { 'Content-Type': 'application/json' },
  })
  const json = (await res.json()) as Result<RedisKeyScanResult>
  return json.data
}

export async function apiRedisExecute(request: APIRequestContext, dataSourceId: number, db: number, command: string): Promise<NoSqlResult> {
  const res = await request.post(`${BASE_URL}/api/redis/execute`, {
    data: { dataSourceId, db, command },
    headers: { 'Content-Type': 'application/json' },
  })
  const json = (await res.json()) as Result<NoSqlResult>
  return json.data
}

// --- 工具记录 API ---

export async function apiGetToolRecords(request: APIRequestContext, params?: {
  toolType?: string
  dataSourceId?: number
  status?: number
  page?: number
  pageSize?: number
}): Promise<{ records: ToolRecord[]; total: number }> {
  const searchParams = new URLSearchParams()
  if (params?.toolType) searchParams.set('toolType', params.toolType)
  if (params?.dataSourceId) searchParams.set('dataSourceId', String(params.dataSourceId))
  if (params?.status !== undefined) searchParams.set('status', String(params.status))
  if (params?.page) searchParams.set('page', String(params.page))
  if (params?.pageSize) searchParams.set('pageSize', String(params.pageSize))
  const res = await request.get(`${BASE_URL}/api/tool-records?${searchParams.toString()}`)
  const json = (await res.json()) as Result<{ records: ToolRecord[]; total: number }>
  return json.data
}
