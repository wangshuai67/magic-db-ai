/**
 * 工具中心测试辅助函数
 */

import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import { Page, APIRequestContext, expect, type Route } from '@playwright/test'
import {
  apiCreateDataSource,
  apiDeleteDataSource,
  apiEvictMetadataCache,
  apiExecuteSelect,
  apiExecuteSql,
  apiGetDataSourceList,
  apiGetTables,
  apiGetToolRecords,
} from './api-helpers'
import { ensureAuthenticated } from './ui-helpers'
import {
  findWritableTestServerEntry,
  loadTestServerInventory,
} from './test-server-inventory'

const API_BASE_URL = process.env.TEST_BASE_URL || 'http://localhost:18080'

export function createToolRunId(): string {
  return `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
}

function normalizeToolNamePart(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '')
}

function toolTestName(suffix: string, runId: string) {
  return `mdb_e2e_${normalizeToolNamePart(runId)}_${normalizeToolNamePart(suffix)}`
}

export async function openToolsPage(page: Page) {
  await page.goto('/')
  await page.waitForLoadState('networkidle')
  await ensureAuthenticated(page)

  // 兜底：若仍在解锁/登录页，直接输入密码解锁
  const passwordInput = page.locator('input[type="password"]').first()
  if (await passwordInput.isVisible().catch(() => false)) {
    const password = process.env.MAGIC_LOCAL_PASSWORD || ''
    if (!password) {
      throw new Error('页面需要本地账号密码，但环境变量 MAGIC_LOCAL_PASSWORD 未设置')
    }
    await passwordInput.fill(password)
    await page.locator('button:has-text("解锁")').first().click()
    await page.waitForURL(/\/workspace/, { timeout: 20000 })
  }

  const menuBtn = page.getByRole('button', { name: '插件市场', exact: true })
  await expect(menuBtn).toBeVisible({ timeout: 20000 })
  await menuBtn.click()
  await page.locator('.tool-launcher-dialog').waitFor({ state: 'visible', timeout: 15000 })
}

export async function openToolCard(page: Page, name: string) {
  const card = page
    .locator('.tool-launcher-dialog button.tool-card')
    .filter({ hasText: name })
    .first()
  await expect(card).toBeVisible({ timeout: 15000 })
  await card.click()
  await page.waitForTimeout(600)
}

/**
 * 仅从严格清单里复制明确授权的连接参数，为工具测试创建临时数据源。
 * 若指定 targetDataSourceId，还必须与同一条清单身份完全一致。
 */
export async function prepareToolDataSource(
  request: APIRequestContext,
  suffix: string,
  dbType?: string,
  expectedDatabaseName?: string,
  targetDataSourceId?: number,
) {
  if (!/^(1|true|yes|on)$/i.test(process.env.ENABLE_REAL_DB_TESTS?.trim() || '')) {
    throw new Error('真实 DB 写入需显式设置 ENABLE_REAL_DB_TESTS=1/true/yes/on')
  }
  const inventory = await loadTestServerInventory()
  let target: Awaited<ReturnType<typeof apiGetDataSourceList>>[number] | undefined
  if (targetDataSourceId !== undefined) {
    target = (await apiGetDataSourceList(request)).find(candidate => candidate.id === targetDataSourceId)
    if (!target) throw new Error(`目标数据源不存在：id=${targetDataSourceId}`)
  }
  const db = findWritableTestServerEntry(inventory, {
    dbType,
    databaseName: expectedDatabaseName,
    dataSource: target,
    includeName: target !== undefined,
  })
  if (!db) {
    throw new Error(target
      ? `目标数据源未匹配严格清单中的完整可写身份：id=${targetDataSourceId}`
      : '严格清单中没有唯一的可写目标')
  }
  const runId = createToolRunId()
  const name = toolTestName(suffix, runId)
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
  return { dsId, name, db, runId }
}

export async function selectToolConnection(page: Page, connName: string, dbName: string) {
  const dialog = page.locator('.el-dialog').filter({ hasText: '选择数据源' }).last()
  await expect(dialog).toBeVisible({ timeout: 15000 })

  // 数据源
  await dialog.locator('.el-form-item').filter({ hasText: '数据源' }).first().locator('.el-select').click()
  const dsOption = page.locator('.el-select-dropdown__item').filter({ hasText: connName }).last()
  await expect(dsOption).toBeVisible({ timeout: 15000 })
  await dsOption.click()
  await expect(dialog.locator('.el-form-item').filter({ hasText: '数据源' }).first()).toContainText(connName, { timeout: 10000 })

  // 数据库
  await dialog.locator('.el-form-item').filter({ hasText: '数据库' }).first().locator('.el-select').click()
  const dbOption = page.locator('.el-select-dropdown__item').filter({ hasText: dbName }).last()
  await expect(dbOption).toBeVisible({ timeout: 15000 })
  await dbOption.click()
  await expect(dialog.locator('.el-form-item').filter({ hasText: '数据库' }).first()).toContainText(dbName, { timeout: 10000 })

  await dialog.locator('button:has-text("确定")').click()
  await dialog.waitFor({ state: 'hidden', timeout: 15000 })
}

export async function closeAllDialogs(page: Page) {
  await page.keyboard.press('Escape')
  await page.waitForTimeout(300)
}

export interface ToolCleanupAction {
  label: string
  run: () => Promise<void>
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export async function runToolCleanupLifo(
  actions: readonly ToolCleanupAction[],
  primaryError?: unknown,
): Promise<void> {
  const failures: string[] = []
  for (const action of [...actions].reverse()) {
    try {
      await action.run()
    } catch (error) {
      failures.push(`${action.label}: ${errorMessage(error)}`)
    }
  }
  if (primaryError !== undefined && failures.length) {
    throw new Error(`测试失败：${errorMessage(primaryError)}；清理也失败：${failures.join('；')}`)
  }
  if (primaryError !== undefined) throw primaryError
  if (failures.length) throw new Error(`工具真实测试清理失败：${failures.join('；')}`)
}

export async function cleanupDataSource(request: APIRequestContext, dsId: number, name?: string) {
  await apiDeleteDataSource(request, dsId)
  const remaining = (await apiGetDataSourceList(request)).filter(
    (candidate) => candidate.id === dsId || (name !== undefined && candidate.name === name),
  )
  if (remaining.length) {
    throw new Error(`临时数据源仍残留：id=${dsId}${name ? `，name=${name}` : ''}`)
  }
}

// 统一 mock 响应包装
export function ok(data: unknown) {
  return {
    code: 200,
    message: 'success',
    data,
    timestamp: Date.now(),
    success: true,
  }
}

export async function fulfill(route: Route, data: unknown) {
  await route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify(ok(data)),
  })
}

// 安装通用工具 mock：数据源列表、数据库、表、表详情、工具记录
export async function installCommonToolMocks(page: Page, overrides?: {
  dataSource?: Record<string, unknown>
  databases?: string[]
  tables?: string[]
  tableDetail?: Record<string, unknown>
}) {
  const mockDataSource = overrides?.dataSource ?? {
    id: 9001,
    name: 'E2E Mock MySQL',
    dbType: 'MySQL',
    host: '127.0.0.1',
    port: 3306,
    databaseName: 'test_db',
  }
  await page.route(/\/api\/datasource\/list(?:\?|$)/, (route) => fulfill(route, [mockDataSource]))
  await page.route(/\/api\/metadata\/databases(?:\?|$)/, (route) => fulfill(route, overrides?.databases ?? ['test_db']))
  await page.route(/\/api\/metadata\/tables(?:\?|$)/, (route) => fulfill(route, overrides?.tables ?? ['users']))
  await page.route(/\/api\/metadata\/table-detail(?:\?|$)/, (route) =>
    fulfill(route, overrides?.tableDetail ?? {
      tableName: 'users',
      tableComment: '用户表',
      columns: [
        { columnName: 'id', dataType: 'INT', nullable: false, primaryKey: true, columnComment: '主键' },
        { columnName: 'name', dataType: 'VARCHAR', nullable: false, columnComment: '姓名' },
      ],
      indices: [{ indexName: 'PRIMARY', unique: true, columnNames: ['id'] }],
      foreignKeys: [],
      checkConstraints: [],
    })
  )
  await page.route(/\/api\/tool-records(?:\?|$)/, (route) =>
    fulfill(route, { records: [], total: 0, page: 1, pageSize: 20 })
  )
}

// 在工具弹窗内按 label 选择 el-select 选项
export async function chooseToolSelectOption(
  page: Page,
  dialog: ReturnType<Page['locator']>,
  label: string,
  optionText: string
) {
  const formSelect = dialog.locator('.el-form-item').filter({ hasText: label }).first().locator('.el-select')
  const placeholderSelect = dialog.locator(`.el-select:has(input[placeholder="${label}"])`).first()
  const textSelect = dialog.locator('.el-select').filter({ hasText: label }).first()
  const candidates = [formSelect, placeholderSelect, textSelect]
  let select = candidates[candidates.length - 1]
  for (const candidate of candidates) {
    if ((await candidate.count()) && (await candidate.isVisible().catch(() => false))) {
      select = candidate
      break
    }
  }
  await expect(select, `select ${label}`).toBeVisible({ timeout: 10000 })
  await select.click()
  await page.locator('.el-select-dropdown__item').filter({ hasText: optionText }).last().click()
}

// 等待并断言 API 请求被发起
export async function expectApiCall(
  page: Page,
  matcher: (req: any) => boolean,
  action: () => Promise<void>
): Promise<any> {
  const [response] = await Promise.all([
    page.waitForResponse((res) => matcher(res.request())),
    action(),
  ])
  expect(response.ok()).toBe(true)
  return response
}

// 关闭所有可见弹窗
export async function closeToolDialogs(page: Page) {
  await page.keyboard.press('Escape')
  await page.waitForTimeout(300)
}

// 创建临时测试表（真实 DB 测试用）
export async function createTempTable(
  request: APIRequestContext,
  dsId: number,
  dbName: string,
  sql: string,
  runId = createToolRunId(),
  suffix = 'table',
): Promise<string> {
  const tableName = toolTestName(suffix, runId).slice(0, 64)
  const fullSql = sql.replace(/__TABLE_NAME__/g, tableName)
  const result = await apiExecuteSql(request, { dataSourceId: dsId, databaseName: dbName, sql: fullSql })
  if (!result?.success) {
    throw new Error(`创建临时测试表失败（${dbName}.${tableName}）：${result?.message || '未知数据库错误'}`)
  }
  return tableName
}

function sqlLiteral(value: string): string {
  return `'${value.replace(/'/g, "''")}'`
}

function resultCount(row: Record<string, unknown> | undefined): number {
  if (!row) return Number.NaN
  const value = Object.entries(row).find(([key]) => key.toLowerCase() === 'total')?.[1]
  return Number(value)
}

export async function cleanupMySqlTempTableAndAssertNoResidue(
  request: APIRequestContext,
  dsId: number,
  dbName: string,
  tableName: string,
): Promise<void> {
  const failures: string[] = []
  try {
    const dropResult = await apiExecuteSql(request, {
      dataSourceId: dsId,
      databaseName: dbName,
      sql: `DROP TABLE IF EXISTS \`${tableName.replace(/`/g, '``')}\``,
    })
    if (!dropResult.success) throw new Error(dropResult.message || 'DROP TABLE 返回 success=false')
  } catch (error) {
    failures.push(`删除 ${dbName}.${tableName}: ${errorMessage(error)}`)
  }

  try {
    const catalog = await apiExecuteSelect(request, {
      dataSourceId: dsId,
      databaseName: dbName,
      sql: `SELECT COUNT(*) AS total FROM information_schema.tables WHERE table_schema = ${sqlLiteral(dbName)} AND table_name = ${sqlLiteral(tableName)}`,
    })
    if (!catalog.success) throw new Error(catalog.message || 'catalog 查询返回 success=false')
    const total = resultCount(catalog.data[0])
    if (total !== 0) throw new Error(`catalog 仍有 ${total} 条记录`)
  } catch (error) {
    failures.push(`核验 catalog ${dbName}.${tableName}: ${errorMessage(error)}`)
  }

  try {
    await apiEvictMetadataCache(request, dsId)
    const tables = await apiGetTables(request, dsId, dbName)
    if (tables.includes(tableName)) throw new Error('metadata API 仍返回该表')
  } catch (error) {
    failures.push(`核验 metadata ${dbName}.${tableName}: ${errorMessage(error)}`)
  }

  if (failures.length) throw new Error(failures.join('；'))
}

async function readStrictApiData<T>(
  response: Awaited<ReturnType<APIRequestContext['get']>>,
  operation: string,
): Promise<T> {
  const text = await response.text()
  let envelope: { code?: number; message?: string; data?: T }
  try {
    envelope = JSON.parse(text) as { code?: number; message?: string; data?: T }
  } catch {
    throw new Error(`${operation}失败：HTTP ${response.status()}，响应不是 JSON`)
  }
  if (!response.ok() || envelope.code !== 200) {
    throw new Error(`${operation}失败：HTTP ${response.status()}，code=${envelope.code}，message=${envelope.message || '无'}`)
  }
  return envelope.data as T
}

export async function cleanupToolRecordsAndAssertNoResidue(
  request: APIRequestContext,
  dsId: number,
  toolTypes: readonly string[],
): Promise<void> {
  const failures: string[] = []
  let records = (await apiGetToolRecords(request, { dataSourceId: dsId, page: 1, pageSize: 100 })).records
    .filter((record) => toolTypes.includes(record.toolType))
  for (const record of [...records].reverse()) {
    try {
      const response = await request.delete(`${API_BASE_URL}/api/tool-records/${record.id}`)
      await readStrictApiData<unknown>(response, `删除工具记录 ${record.id}`)
    } catch (error) {
      failures.push(errorMessage(error))
    }
  }
  try {
    records = (await apiGetToolRecords(request, { dataSourceId: dsId, page: 1, pageSize: 100 })).records
      .filter((record) => toolTypes.includes(record.toolType))
    if (records.length) throw new Error(`仍残留记录 id=${records.map((record) => record.id).join(',')}`)
  } catch (error) {
    failures.push(`工具记录零残留核验失败：${errorMessage(error)}`)
  }
  if (failures.length) throw new Error(failures.join('；'))
}

interface DataExportTaskRecord {
  taskId: string
  dataSourceId?: number
  tableName?: string
  sqlPreview?: string
  fileName?: string
}

interface DataExportTaskPage {
  records: DataExportTaskRecord[]
  total: number
}

async function listMatchingExportTasks(
  request: APIRequestContext,
  dsId: number,
  runPrefix: string,
): Promise<DataExportTaskRecord[]> {
  const query = new URLSearchParams({
    dataSourceId: String(dsId),
    keyword: runPrefix,
    page: '1',
    pageSize: '100',
  })
  const response = await request.get(`${API_BASE_URL}/api/data-export/tasks?${query.toString()}`)
  const page = await readStrictApiData<DataExportTaskPage>(response, '查询导出任务')
  return (page.records || []).filter((task) =>
    [task.tableName, task.sqlPreview, task.fileName].some((value) => value?.includes(runPrefix)),
  )
}

export async function cleanupDataExportTasksAndAssertNoResidue(
  request: APIRequestContext,
  dsId: number,
  runPrefix: string,
): Promise<void> {
  const failures: string[] = []
  const tasks = await listMatchingExportTasks(request, dsId, runPrefix)
  for (const task of [...tasks].reverse()) {
    try {
      const response = await request.delete(`${API_BASE_URL}/api/data-export/tasks/${encodeURIComponent(task.taskId)}`)
      await readStrictApiData<unknown>(response, `删除导出任务 ${task.taskId}`)
    } catch (error) {
      failures.push(errorMessage(error))
    }
  }
  try {
    const remaining = await listMatchingExportTasks(request, dsId, runPrefix)
    if (remaining.length) throw new Error(`仍残留任务 id=${remaining.map((task) => task.taskId).join(',')}`)
  } catch (error) {
    failures.push(`导出任务零残留核验失败：${errorMessage(error)}`)
  }
  if (failures.length) throw new Error(failures.join('；'))
}

export async function removeDownloadedFileAndAssertNoResidue(filePath: string): Promise<void> {
  try {
    await fs.unlink(filePath)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
  try {
    await fs.access(filePath)
    throw new Error(`下载文件仍残留：${filePath}`)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
}

export async function assertWorkspaceExportFilesAbsent(fileNamePrefix: string): Promise<void> {
  const exportDirs = [
    path.resolve(process.cwd(), 'data', 'exports'),
    path.resolve(process.cwd(), '..', 'data', 'exports'),
    path.resolve(process.cwd(), '..', 'magic-sql-ai-server', 'data', 'exports'),
  ]
  const residues: string[] = []
  for (const directory of [...new Set(exportDirs)]) {
    let names: string[]
    try {
      names = await fs.readdir(directory)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue
      throw error
    }
    residues.push(...names.filter((name) => name.startsWith(fileNamePrefix)).map((name) => path.join(directory, name)))
  }
  if (residues.length) throw new Error(`服务端导出文件仍残留：${residues.join(', ')}`)
}
