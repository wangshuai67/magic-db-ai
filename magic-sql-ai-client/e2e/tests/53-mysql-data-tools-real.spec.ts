import {
  expect,
  test,
  type APIRequestContext,
  type Locator,
  type Page,
} from '../fixtures/authenticated.fixture'
import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import {
  apiEvictMetadataCache,
  apiExecuteSelect,
  apiExecuteSql,
  apiGetDataSourceList,
  apiGetToolRecords,
  type DataSource,
  type ToolRecord,
} from '../helpers/api-helpers'
import {
  captureDownload,
  clickContextMenuPath,
  expandTreeNode,
  openTreeContextMenu,
  treeNode,
  type ObjectTreeNodeTarget,
} from '../helpers/object-tree-helpers'
import {
  closeImportWizard,
  executeImport,
  openImportWizard,
  tableTreeTarget,
  uploadAndReachOptions,
} from '../helpers/import-wizard-helpers'
import {
  parseCsvFile,
  parseJsonFile,
  parseXlsxFile,
  parseZipFile,
  validateSqlFile,
} from '../helpers/file-validators'
import {
  closeToolDialogs,
  openToolCard,
  openToolsPage,
} from '../helpers/tools-helpers'
import { ensureAuthenticated } from '../helpers/ui-helpers'
import {
  findWritablePersistedDataSource,
  loadTestServerInventory,
} from '../helpers/test-server-inventory'

const API_BASE_URL = process.env.TEST_BASE_URL || 'http://localhost:18080'
const WRITABLE_INVENTORY_NAME = 'test-server-percona'
let DATA_SOURCE_ID = 0
let DATABASE_NAME = ''
const OWNED_NAME = /^mdb_e2e_[a-z0-9_]+$/
const TABLE_FOLDER_NAME = /^表(?:\s*\(\d[\d,]*\))?$/

interface ApiEnvelope<T> {
  code: number
  message?: string
  data: T
}

interface CleanupAction {
  label: string
  run: () => Promise<void>
}

interface MysqlRun {
  request: APIRequestContext
  page: Page
  dataSource: DataSource
  runId: string
  prefix: string
  runDir: string
  tables: string[]
  cleanup: CleanupAction[]
}

interface ExportTask {
  taskId: string
  dataSourceId?: number
  tableName?: string
  sqlPreview?: string
  fileName?: string
  status?: string
  exportedRows?: number
  totalRows?: number
  message?: string
}

interface ExportTaskPage {
  records: ExportTask[]
  total: number
}

interface PersistedToolRecord extends ToolRecord {
  status: number | string
}

const observedTables = new Set<string>()
const observedRunDirs = new Set<string>()
const observedExportPrefixes = new Set<string>()
const observedToolRecordIds = new Set<number>()
let expectedDataSourceIdentity: Record<string, unknown> | undefined

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function createRunId(): string {
  return `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`.toLowerCase()
}

function assertOwnedName(name: string): void {
  if (!OWNED_NAME.test(name)) throw new Error(`拒绝操作非本轮对象：${name}`)
}

function quoteIdentifier(name: string): string {
  assertOwnedName(name)
  return `\`${name.replace(/`/g, '``')}\``
}

function sqlLiteral(value: string): string {
  return `'${value.replace(/'/g, "''")}'`
}

function dataSourceIdentity(dataSource: DataSource): Record<string, unknown> {
  return {
    id: dataSource.id,
    name: dataSource.name,
    dbType: dataSource.dbType,
    databaseName: dataSource.databaseName,
    host: dataSource.host,
    port: dataSource.port,
  }
}

async function readEnvelope<T>(response: Awaited<ReturnType<APIRequestContext['get']>>, operation: string): Promise<T> {
  const text = await response.text()
  let envelope: ApiEnvelope<T>
  try {
    envelope = JSON.parse(text) as ApiEnvelope<T>
  } catch {
    throw new Error(`${operation}失败：HTTP ${response.status()}，响应不是 JSON`)
  }
  if (!response.ok() || envelope.code !== 200) {
    throw new Error(`${operation}失败：HTTP ${response.status()}，code=${envelope.code}，message=${envelope.message || '无'}`)
  }
  return envelope.data
}

async function requireFixedMysql(request: APIRequestContext): Promise<DataSource> {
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
  const identity = dataSourceIdentity(dataSource)
  if (!expectedDataSourceIdentity) expectedDataSourceIdentity = identity
  expect(identity).toEqual(expectedDataSourceIdentity)
  return dataSource
}

async function assertTablesAbsent(request: APIRequestContext, tableNames: readonly string[]): Promise<void> {
  if (!tableNames.length) return
  for (const tableName of tableNames) assertOwnedName(tableName)
  const result = await apiExecuteSelect(request, {
    dataSourceId: DATA_SOURCE_ID,
    databaseName: DATABASE_NAME,
    sql: `SELECT table_name FROM information_schema.tables WHERE table_schema = ${sqlLiteral(DATABASE_NAME)} AND table_name IN (${tableNames.map(sqlLiteral).join(', ')})`,
  })
  expect(result.success, result.message).toBe(true)
  expect(result.data, `MySQL 仍残留本轮表：${tableNames.join(', ')}`).toEqual([])
}

async function assertDirectoryAbsent(directory: string): Promise<void> {
  try {
    await fs.access(directory)
    throw new Error(`本轮文件目录仍残留：${directory}`)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
}

async function runCleanup(
  run: MysqlRun,
  primaryError?: unknown,
): Promise<void> {
  const failures: string[] = []
  await closeToolDialogs(run.page).catch(error => failures.push(`关闭工具弹窗：${errorText(error)}`))
  for (const action of [...run.cleanup].reverse()) {
    try {
      await action.run()
    } catch (error) {
      failures.push(`${action.label}：${errorText(error)}`)
    }
  }
  try {
    await assertTablesAbsent(run.request, run.tables)
  } catch (error) {
    failures.push(`MySQL 表零残留核验：${errorText(error)}`)
  }
  try {
    await assertDirectoryAbsent(run.runDir)
  } catch (error) {
    failures.push(`本地文件零残留核验：${errorText(error)}`)
  }
  try {
    const fixed = await requireFixedMysql(run.request)
    expect(dataSourceIdentity(fixed)).toEqual(expectedDataSourceIdentity)
  } catch (error) {
    failures.push(`严格清单数据源未变核验：${errorText(error)}`)
  }
  if (primaryError !== undefined || failures.length) {
    const primary = primaryError === undefined ? '' : `测试失败：${errorText(primaryError)}`
    const cleanup = failures.length ? `清理/核验失败：${failures.join('；')}` : ''
    throw new Error([primary, cleanup].filter(Boolean).join('；'))
  }
}

async function withMysqlRun(
  fixtures: { page: Page; request: APIRequestContext },
  body: (run: MysqlRun) => Promise<void>,
): Promise<void> {
  const dataSource = await requireFixedMysql(fixtures.request)
  const runId = createRunId()
  const prefix = `mdb_e2e_${runId}`
  const runDir = path.resolve('.tmp', 'mysql-full-platform', runId)
  const run: MysqlRun = {
    ...fixtures,
    dataSource,
    runId,
    prefix,
    runDir,
    tables: [],
    cleanup: [],
  }
  observedRunDirs.add(runDir)
  await fs.mkdir(runDir, { recursive: true })
  run.cleanup.push({
    label: `删除本轮目录 ${runDir}`,
    run: async () => {
      await fs.rm(runDir, { recursive: true, force: true })
      await assertDirectoryAbsent(runDir)
    },
  })

  let primaryError: unknown
  try {
    await body(run)
  } catch (error) {
    primaryError = error
  } finally {
    await runCleanup(run, primaryError)
  }
}

async function createTable(run: MysqlRun, suffix: string, ddlColumns: string): Promise<string> {
  const tableName = `${run.prefix}_${suffix}`
  assertOwnedName(tableName)
  if (tableName.length > 64) throw new Error(`MySQL 表名超过 64 字符：${tableName}`)
  run.tables.push(tableName)
  observedTables.add(tableName)
  run.cleanup.push({
    label: `删除 MySQL 表 ${tableName}`,
    run: async () => {
      assertOwnedName(tableName)
      const dropped = await apiExecuteSql(run.request, {
        dataSourceId: DATA_SOURCE_ID,
        databaseName: DATABASE_NAME,
        sql: `DROP TABLE IF EXISTS ${quoteIdentifier(tableName)}`,
      })
      expect(dropped.success, dropped.message).toBe(true)
    },
  })
  const created = await apiExecuteSql(run.request, {
    dataSourceId: DATA_SOURCE_ID,
    databaseName: DATABASE_NAME,
    sql: `CREATE TABLE ${quoteIdentifier(tableName)} (${ddlColumns})`,
  })
  expect(created.success, created.message).toBe(true)
  await apiEvictMetadataCache(run.request, DATA_SOURCE_ID)
  return tableName
}

async function insertFixtureRows(run: MysqlRun, tableName: string): Promise<void> {
  const inserted = await apiExecuteSql(run.request, {
    dataSourceId: DATA_SOURCE_ID,
    databaseName: DATABASE_NAME,
    sql: `INSERT INTO ${quoteIdentifier(tableName)} (id, name, note, amount, active) VALUES
      (1, '张三', '包含,逗号和"引号"', 12.30, TRUE),
      (2, 'O''Reilly', NULL, 0.00, FALSE),
      (3, '空字符串', '', 99.90, TRUE)`,
  })
  expect(inserted.success, inserted.message).toBe(true)
}

async function queryFixtureRows(run: MysqlRun, tableName: string): Promise<Record<string, unknown>[]> {
  const result = await apiExecuteSelect(run.request, {
    dataSourceId: DATA_SOURCE_ID,
    databaseName: DATABASE_NAME,
    sql: `SELECT id, name, note, amount, active FROM ${quoteIdentifier(tableName)} ORDER BY id`,
  })
  expect(result.success, result.message).toBe(true)
  return result.data
}

function expectFixtureRows(rows: Record<string, unknown>[]): void {
  expect(rows).toHaveLength(3)
  expect(Number(rows[0].id)).toBe(1)
  expect(rows[0].name).toBe('张三')
  expect(rows[0].note).toBe('包含,逗号和"引号"')
  expect(Number(rows[0].amount)).toBeCloseTo(12.3)
  expect([1, true, '1', 'true']).toContain(rows[0].active)
  expect(Number(rows[1].id)).toBe(2)
  expect(rows[1].name).toBe("O'Reilly")
  expect(rows[1].note).toBeNull()
  expect(Number(rows[1].amount)).toBe(0)
  expect([0, false, '0', 'false']).toContain(rows[1].active)
  expect(Number(rows[2].id)).toBe(3)
  expect(rows[2].name).toBe('空字符串')
  expect(rows[2].note).toBe('')
  expect(Number(rows[2].amount)).toBeCloseTo(99.9)
  expect([1, true, '1', 'true']).toContain(rows[2].active)
}

async function openWorkbench(page: Page): Promise<void> {
  await page.addInitScript(() => {
    sessionStorage.setItem('session.localUnlocked', '1')
    localStorage.setItem('workbench.aiPanelCollapsed', 'true')
    localStorage.setItem('workbench.outputPanelCollapsed', 'false')
  })
  await page.goto(`/workspace?connectionId=${DATA_SOURCE_ID}`)
  await ensureAuthenticated(page)
  await expect(page.locator('.workbench-main, .editor').first()).toBeVisible({ timeout: 20_000 })
}

async function prepareTableTarget(run: MysqlRun, tableName: string): Promise<ObjectTreeNodeTarget> {
  const connectionTarget: ObjectTreeNodeTarget = { type: 'connection', name: run.dataSource.name }
  const databaseTarget: ObjectTreeNodeTarget = {
    type: 'database',
    name: DATABASE_NAME,
    parentNames: [run.dataSource.name],
  }
  const folderTarget: ObjectTreeNodeTarget = {
    type: 'folder',
    name: TABLE_FOLDER_NAME,
    parentNames: [run.dataSource.name, DATABASE_NAME],
  }
  const tableTarget = tableTreeTarget(run.dataSource.name, DATABASE_NAME, tableName)
  const loadMoreTarget: ObjectTreeNodeTarget = {
    type: 'loadMore',
    name: /^加载更多/,
    parentNames: [run.dataSource.name, DATABASE_NAME, TABLE_FOLDER_NAME],
    parentTypes: ['connection', 'database', 'folder'],
  }

  // 对象树存在偶发懒加载竞态：el-tree 的 data prop（navTreeData）与 lazy load 混用，
  // 初始装载期连接列表/状态刷新会重建根节点，导致「目录 is-expanded 但子节点丢失」
  // 或「节点在 DOM 但祖先被折叠」。整页重载可确定性重置树状态，故首轮失败后带重载重试一轮。
  let tableNode: ReturnType<typeof treeNode> | undefined
  for (let round = 0; round < 2 && !(await tableNode?.isVisible().catch(() => false)); round += 1) {
    await openWorkbench(run.page)
    await expandTreeNode(run.page, connectionTarget)
    await expandTreeNode(run.page, databaseTarget)
    const folderNode = await expandTreeNode(run.page, folderTarget)
    tableNode = treeNode(run.page, tableTarget)
    for (let batch = 0; batch < 30 && !(await tableNode.isVisible().catch(() => false)); batch += 1) {
      const loadMoreNode = treeNode(run.page, loadMoreTarget)
      if (!(await loadMoreNode.isVisible().catch(() => false))) break
      const beforeCount = await folderNode.locator(':scope > .el-tree-node__children > .el-tree-node').count()
      await loadMoreNode.locator(':scope > .el-tree-node__content > .tree-row').click()
      await expect.poll(async () => {
        if (await tableNode!.isVisible().catch(() => false)) return true
        return await folderNode.locator(':scope > .el-tree-node__children > .el-tree-node').count() > beforeCount
      }, { timeout: 15_000, message: `加载更多后对象树未增加节点：${tableName}` }).toBe(true)
    }
    if (!(await tableNode.isVisible().catch(() => false)) && round === 0) {
      // 同页幂等重放祖先链，处理「已展开标记未丢但内容折叠」的轻量形态。
      for (let attempt = 0; attempt < 2; attempt += 1) {
        await expandTreeNode(run.page, connectionTarget)
        await expandTreeNode(run.page, databaseTarget)
        await expandTreeNode(run.page, folderTarget)
        if (await tableNode.isVisible().catch(() => false)) break
      }
    }
  }
  // 树内搜索 UX 已改为独立结果面板（treeSearch 非空时整棵树隐藏），
  // 不能再用「填搜索框 → 断言树节点可见」的旧链路；树内定位由上方 loadMore 分页循环保证。
  await expect(tableNode, `对象树表节点不可见：${tableName}`).toBeVisible({ timeout: 20_000 })
  return tableTarget
}

async function triggerTableExport(page: Page, target: ObjectTreeNodeTarget, label: string): Promise<void> {
  await openTreeContextMenu(page, target)
  await clickContextMenuPath(page, ['导出数据', label])
}

async function listExportTasks(request: APIRequestContext, prefix: string): Promise<ExportTask[]> {
  const query = new URLSearchParams({
    dataSourceId: String(DATA_SOURCE_ID),
    keyword: prefix,
    page: '1',
    pageSize: '100',
  })
  const page = await readEnvelope<ExportTaskPage>(
    await request.get(`${API_BASE_URL}/api/data-export/tasks?${query.toString()}`),
    '查询大数据导出任务',
  )
  return (page.records || []).filter(task =>
    [task.tableName, task.sqlPreview, task.fileName].some(value => value?.includes(prefix)),
  )
}

async function deleteExportTaskAndAssert(run: MysqlRun, taskId: string): Promise<void> {
  await readEnvelope<unknown>(
    await run.request.delete(`${API_BASE_URL}/api/data-export/tasks/${encodeURIComponent(taskId)}`),
    `删除大数据导出任务 ${taskId}`,
  )
  const remaining = await listExportTasks(run.request, run.prefix)
  expect(remaining, `大数据导出任务仍残留：${taskId}`).toEqual([])
}

async function listToolRecords(request: APIRequestContext): Promise<PersistedToolRecord[]> {
  const page = await apiGetToolRecords(request, {
    dataSourceId: DATA_SOURCE_ID,
    page: 1,
    pageSize: 500,
  })
  return page.records as PersistedToolRecord[]
}

async function deleteToolRecordsAndAssert(
  request: APIRequestContext,
  ids: readonly number[],
): Promise<void> {
  for (const id of [...ids].reverse()) {
    await readEnvelope<unknown>(
      await request.delete(`${API_BASE_URL}/api/tool-records/${id}`),
      `删除工具记录 ${id}`,
    )
  }
  const remainingIds = new Set((await listToolRecords(request)).map(record => record.id))
  expect(ids.filter(id => remainingIds.has(id)), '本轮工具记录仍残留').toEqual([])
}

async function registerNewToolRecordCleanup(
  run: MysqlRun,
  beforeIds: Set<number>,
  matcher: (record: PersistedToolRecord) => boolean,
  label: string,
): Promise<number[]> {
  const owned = (await listToolRecords(run.request)).filter(record => !beforeIds.has(record.id) && matcher(record))
  expect(owned.length, `${label} 应产生可归属的工具记录`).toBeGreaterThan(0)
  const ids = owned.map(record => record.id)
  ids.forEach(id => observedToolRecordIds.add(id))
  run.cleanup.push({
    label: `删除${label}工具记录 ${ids.join(',')}`,
    run: () => deleteToolRecordsAndAssert(run.request, ids),
  })
  return ids
}

async function openGeneratorDialog(run: MysqlRun, tableName: string): Promise<Locator> {
  const target = await prepareTableTarget(run, tableName)
  await openTreeContextMenu(run.page, target)
  await clickContextMenuPath(run.page, ['生成测试数据', '打开高级数据生成器…'])
  const dialog = run.page.locator('.tool-form-dialog').filter({ hasText: '数据生成器' }).last()
  await expect(dialog).toBeVisible({ timeout: 20_000 })
  return dialog
}

test.skip(!/^(1|true|yes|on)$/i.test(process.env.ENABLE_REAL_DB_TESTS?.trim() || ''), '真实 DB 测试需显式开启')
test.use({ trace: 'off', video: 'off', screenshot: 'off' })

test.describe('MySQL 严格清单数据源全平台数据工具真实闭环', () => {
  test.describe.configure({ retries: 0 })

  test('CSV 与 JSON 导入经对象树向导真实写入并逐字段回查', async ({ page, request }) => {
    test.setTimeout(180_000)
    await withMysqlRun({ page, request }, async run => {
      const columns = 'id INT PRIMARY KEY, name VARCHAR(100) NOT NULL, note VARCHAR(255) NULL, amount DECIMAL(12,2), active BOOLEAN'
      const csvTable = await createTable(run, 'csv_import', columns)
      const jsonTable = await createTable(run, 'json_import', columns)
      const csvPath = path.join(run.runDir, `${csvTable}.csv`)
      const jsonPath = path.join(run.runDir, `${jsonTable}.json`)
      await fs.writeFile(csvPath, [
        'id,name,note,amount,active',
        '1,张三,"包含,逗号和""引号""",12.30,true',
        '2,O\'Reilly,\\N,0.00,false',
        '3,空字符串,"",99.90,true',
      ].join('\r\n'), 'utf8')
      await fs.writeFile(jsonPath, JSON.stringify([
        { id: 1, name: '张三', note: '包含,逗号和"引号"', amount: 12.30, active: true },
        { id: 2, name: "O'Reilly", note: null, amount: 0, active: false },
        { id: 3, name: '空字符串', note: '', amount: 99.90, active: true },
      ], null, 2), 'utf8')

      await prepareTableTarget(run, csvTable)
      let dialog = await openImportWizard(page, run.dataSource.name, DATABASE_NAME, csvTable)
      await uploadAndReachOptions(dialog, csvPath, 3, 5)
      await executeImport(dialog)
      await expect(dialog.locator('.el-alert--success')).toBeVisible()
      expectFixtureRows(await queryFixtureRows(run, csvTable))
      await closeImportWizard(dialog)

      await prepareTableTarget(run, jsonTable)
      dialog = await openImportWizard(page, run.dataSource.name, DATABASE_NAME, jsonTable)
      await uploadAndReachOptions(dialog, jsonPath, 3, 5)
      await executeImport(dialog)
      await expect(dialog.locator('.el-alert--success')).toBeVisible()
      expectFixtureRows(await queryFixtureRows(run, jsonTable))
      await closeImportWizard(dialog)
    })
  })

  test('XLSX 导入能力边界', async () => {
    test.skip(true, 'PRODUCT NA：当前 ImportWizard 仅支持 CSV/JSON/SQL，不接受 XLSX')
  })

  test('对象树导出 CSV/JSON/XLSX/INSERT SQL 并解析核对真实数据', async ({ page, request }) => {
    test.setTimeout(180_000)
    await withMysqlRun({ page, request }, async run => {
      const tableName = await createTable(
        run,
        'export',
        'id INT PRIMARY KEY, name VARCHAR(100) NOT NULL, note VARCHAR(255) NULL, amount DECIMAL(12,2), active BOOLEAN',
      )
      await insertFixtureRows(run, tableName)
      const target = await prepareTableTarget(run, tableName)
      const downloads = path.join(run.runDir, 'object-tree-exports')

      const csv = await captureDownload(page, () => triggerTableExport(page, target, '快速导出 CSV'), downloads)
      const csvRows = await parseCsvFile(csv.filePath)
      expect(csvRows).toHaveLength(3)
      expect(csvRows[0].name).toBe('张三')
      expect(csvRows[0].note).toBe('包含,逗号和"引号"')
      expect(Number(csvRows[0].amount)).toBeCloseTo(12.3)
      expect(csvRows[1].note).toBe('\\N')
      expect(csvRows[2].note).toBe('')

      const json = await captureDownload(page, () => triggerTableExport(page, target, '快速导出 JSON'), downloads)
      const jsonRows = await parseJsonFile<Record<string, unknown>[]>(json.filePath)
      expectFixtureRows(jsonRows)

      const xlsx = await captureDownload(page, () => triggerTableExport(page, target, '导出 XLSX'), downloads)
      const xlsxRows = await parseXlsxFile(xlsx.filePath)
      expect(xlsxRows).toHaveLength(3)
      expect(xlsxRows[0].name).toBe('张三')
      expect(xlsxRows[0].note).toBe('包含,逗号和"引号"')
      expect(Number(xlsxRows[0].amount)).toBeCloseTo(12.3)
      expect(xlsxRows[1].note).toBeNull()
      expect(xlsxRows[2].note).toBe('')

      const sql = await captureDownload(page, () => triggerTableExport(page, target, '导出 INSERT SQL'), downloads)
      const sqlText = await validateSqlFile(sql.filePath, [tableName, '张三', "O''Reilly"])
      expect(sqlText).toContain('NULL')
      expect(sqlText).toContain("''")
      expect(sqlText).toMatch(/\b99\.9(?:0)?\b/)
    })
  })

  test('大数据导出创建 CSV zip 任务、下载解析并删除任务及服务端文件', async ({ page, request }) => {
    test.setTimeout(180_000)
    await withMysqlRun({ page, request }, async run => {
      const tableName = await createTable(
        run,
        'big_export',
        'id INT PRIMARY KEY, name VARCHAR(100) NOT NULL, note VARCHAR(255) NULL, amount DECIMAL(12,2), active BOOLEAN',
      )
      observedExportPrefixes.add(run.prefix)
      await insertFixtureRows(run, tableName)
      await openToolsPage(page)
      await openToolCard(page, '大数据导出')
      const dialog = page.locator('.tool-host-dialog:visible').filter({ hasText: '大数据导出' }).last()
      await expect(dialog).toBeVisible({ timeout: 20_000 })

      await dialog.locator('.el-form-item').filter({ hasText: '数据源' }).first().locator('.el-select').click()
      await page.locator('.el-select-dropdown__item:visible').filter({ hasText: run.dataSource.name }).last().click()
      await dialog.locator('.el-form-item').filter({ hasText: '数据库' }).first().locator('.el-select').click()
      await page.locator('.el-select-dropdown__item:visible').filter({ hasText: new RegExp(`^${DATABASE_NAME}$`) }).last().click()
      await dialog.locator('.el-radio-button').filter({ hasText: /^表$/ }).click()
      const tableSelect = dialog.locator('.el-form-item').filter({ hasText: /^表/ }).last().locator('.el-select')
      await expect(tableSelect).toBeEnabled({ timeout: 20_000 })
      await tableSelect.click()
      await page.locator('.el-select-dropdown__item:visible').filter({ hasText: tableName }).last().click()
      await dialog.locator('.el-form-item').filter({ hasText: '格式' }).first().locator('.el-select').click()
      await page.locator('.el-select-dropdown__item:visible').filter({ hasText: /^CSV$/ }).last().click()

      const createResponsePromise = page.waitForResponse(
        response => response.url().includes('/api/data-export/tasks') && response.request().method() === 'POST',
      )
      await dialog.getByRole('button', { name: '异步导出' }).click()
      const created = await readEnvelope<ExportTask>(await createResponsePromise, '创建大数据导出任务')
      expect(created.taskId).toBeTruthy()
      expect(created.tableName).toBe(tableName)
      expect(created.fileName).toContain(tableName)
      run.cleanup.push({
        label: `删除大数据导出任务 ${created.taskId}`,
        run: () => deleteExportTaskAndAssert(run, created.taskId),
      })

      await expect.poll(async () => {
        const task = await readEnvelope<ExportTask>(
          await request.get(`${API_BASE_URL}/api/data-export/tasks/${encodeURIComponent(created.taskId)}`),
          `查询大数据导出任务 ${created.taskId}`,
        )
        if (task.status === 'FAILED') throw new Error(task.message || '大数据导出任务失败')
        return task.status
      }, { timeout: 90_000, intervals: [500, 1_000, 2_000] }).toBe('SUCCESS')

      const taskRow = dialog.locator('.export-task-list .task-table .el-table__row').filter({ hasText: tableName }).first()
      await expect(taskRow).toContainText('已完成', { timeout: 30_000 })
      const zipDownload = await captureDownload(
        page,
        () => taskRow.getByRole('button', { name: '下载' }).click(),
        path.join(run.runDir, 'big-export-download'),
      )
      const entries = await parseZipFile(zipDownload.filePath)
      const csvEntry = [...entries.entries()].find(([name]) => name.toLowerCase().endsWith('.csv'))
      expect(csvEntry, '大数据导出 zip 内应包含 CSV').toBeTruthy()
      const extractedPath = path.join(run.runDir, 'big-export-inner.csv')
      await fs.writeFile(extractedPath, csvEntry![1])
      const rows = await parseCsvFile(extractedPath)
      expect(rows).toHaveLength(3)
      expect(rows.map(row => Number(row.id))).toEqual([1, 2, 3])
      expect(rows[0].name).toBe('张三')
      expect(rows[1].note).toBe('')
    })
  })

  test('数据生成器 UI 真实预览，随后同步执行真实插入且不遗留异步任务或工具记录', async ({ page, request }) => {
    test.setTimeout(180_000)
    await withMysqlRun({ page, request }, async run => {
      const tableName = await createTable(
        run,
        'generator',
        'id BIGINT PRIMARY KEY AUTO_INCREMENT, seq_no BIGINT NOT NULL UNIQUE, name VARCHAR(100) NOT NULL, amount DECIMAL(12,2) NOT NULL, active BOOLEAN NOT NULL',
      )
      const tasksBefore = await readEnvelope<Array<{ taskId: string }>>(
        await request.get(`${API_BASE_URL}/api/data-generator/tasks`),
        '生成前查询数据生成任务',
      )
      const recordsBefore = new Set((await listToolRecords(request)).map(record => record.id))
      const dialog = await openGeneratorDialog(run, tableName)
      const rowCountInput = dialog.locator('.el-form-item').filter({ hasText: '生成行数' }).locator('input').first()
      await rowCountInput.fill('3')
      await rowCountInput.press('Tab')
      await dialog.getByRole('button', { name: '预览数据' }).click()
      await expect(dialog.locator('.gen-preview .el-table__row')).toHaveCount(3, { timeout: 30_000 })
      expect((await queryFixtureRowsForGenerator(run, tableName))).toEqual([])

      const payload = {
        dataSourceId: DATA_SOURCE_ID,
        databaseName: DATABASE_NAME,
        tableName,
        rowCount: 4,
        nullPct: 0,
        batchSize: 100,
        errorStrategy: 'STOP_ON_ERROR',
        rules: [
          { columnName: 'id', ruleType: 'SKIP', params: {} },
          { columnName: 'seq_no', ruleType: 'SEQUENCE', params: { start: '700' } },
          { columnName: 'name', ruleType: 'FIXED', params: { value: run.prefix } },
          { columnName: 'amount', ruleType: 'FIXED', params: { value: '12.34' } },
          { columnName: 'active', ruleType: 'BOOLEAN', params: {} },
        ],
      }
      const inserted = await readEnvelope<number>(
        await request.post(`${API_BASE_URL}/api/data-generator/execute`, { data: payload }),
        '同步执行数据生成器',
      )
      expect(inserted).toBe(4)
      await registerNewToolRecordCleanup(
        run,
        recordsBefore,
        record => record.toolType === 'DATA_GENERATOR' && (record.parameters || '').includes(tableName),
        '数据生成器',
      )

      const generated = await queryFixtureRowsForGenerator(run, tableName)
      expect(generated).toHaveLength(4)
      expect(generated.map(row => Number(row.seq_no))).toEqual([700, 701, 702, 703])
      for (const row of generated) {
        expect(row.name).toBe(run.prefix)
        expect(Number(row.amount)).toBeCloseTo(12.34)
        expect([0, 1, false, true, '0', '1']).toContain(row.active)
      }
      const tasksAfter = await readEnvelope<Array<{ taskId: string }>>(
        await request.get(`${API_BASE_URL}/api/data-generator/tasks`),
        '生成后查询数据生成任务',
      )
      expect(tasksAfter.map(task => task.taskId)).toEqual(tasksBefore.map(task => task.taskId))
    })
  })

  test('数据传输同库映射真实复制并核对目标表内容', async ({ page, request }) => {
    test.setTimeout(180_000)
    await withMysqlRun({ page, request }, async run => {
      const columns = 'id INT PRIMARY KEY, name VARCHAR(100) NOT NULL, note VARCHAR(255) NULL, amount DECIMAL(12,2), active BOOLEAN'
      const sourceTable = await createTable(run, 'transfer_src', columns)
      const targetTable = await createTable(run, 'transfer_dst', columns)
      await insertFixtureRows(run, sourceTable)

      const transfer = await readEnvelope<{ taskId: string }>(
        await request.post(`${API_BASE_URL}/api/data-transfer/execute`, {
          data: {
            sourceDataSourceId: DATA_SOURCE_ID,
            sourceDatabaseName: DATABASE_NAME,
            targetDataSourceId: DATA_SOURCE_ID,
            targetDatabaseName: DATABASE_NAME,
            tables: [{
              sourceTableName: sourceTable,
              targetTableName: targetTable,
              createTargetTable: false,
            }],
            transferStructure: false,
            transferData: true,
            batchSize: 100,
            stopOnError: true,
          },
        }),
        '执行数据传输',
      )
      expect(transfer.taskId).toBeTruthy()
      test.info().annotations.push({ type: 'data-transfer-task-id', description: transfer.taskId })

      await expect.poll(async () => {
        const progress = await readEnvelope<{ status?: string; message?: string }>(
          await request.get(`${API_BASE_URL}/api/data-transfer/progress/${encodeURIComponent(transfer.taskId)}`),
          `查询数据传输任务 ${transfer.taskId}`,
        )
        if (progress.status === 'FAILED' || progress.status === 'COMPLETED_WITH_ERRORS') {
          throw new Error(`数据传输任务 ${transfer.taskId} 失败：${progress.message || progress.status}`)
        }
        return progress.status
      }, {
        timeout: 90_000,
        intervals: [500, 1_000, 2_000],
        message: `数据传输任务 ${transfer.taskId} 未在 90 秒内完成`,
      }).toBe('COMPLETED')
      expectFixtureRows(await queryFixtureRows(run, targetTable))
    })
  })

  test('数据对比在严格清单同库条件下执行同名表自对比并得到零差异', async ({ page, request }) => {
    test.setTimeout(120_000)
    await withMysqlRun({ page, request }, async run => {
      const tableName = await createTable(
        run,
        'compare',
        'id INT PRIMARY KEY, name VARCHAR(100) NOT NULL, note VARCHAR(255) NULL, amount DECIMAL(12,2), active BOOLEAN',
      )
      await insertFixtureRows(run, tableName)
      const beforeIds = new Set((await listToolRecords(request)).map(record => record.id))
      const result = await readEnvelope<{
        tableName: string
        sourceRowCount: number
        targetRowCount: number
        summary: { addedRows: number; deletedRows: number; modifiedRows: number; unchangedRows: number }
        diffs: unknown[]
      }>(await request.post(`${API_BASE_URL}/api/data-compare/compare`, {
        data: {
          sourceDataSourceId: DATA_SOURCE_ID,
          sourceDatabaseName: DATABASE_NAME,
          targetDataSourceId: DATA_SOURCE_ID,
          targetDatabaseName: DATABASE_NAME,
          tableName,
          maxRows: 100,
        },
      }), '执行数据自对比')
      await registerNewToolRecordCleanup(
        run,
        beforeIds,
        record => record.toolType === 'DATA_COMPARE' && (record.parameters || '').includes(tableName),
        '数据对比',
      )
      expect(result.tableName).toBe(tableName)
      expect(result.sourceRowCount).toBe(3)
      expect(result.targetRowCount).toBe(3)
      expect(result.summary).toEqual({ addedRows: 0, deletedRows: 0, modifiedRows: 0, unchangedRows: 3 })
      expect(result.diffs).toEqual([])
    })
  })

  test('跨表数据对比能力边界', async () => {
    test.skip(true, 'PRODUCT NA：单 datasource/单 database 下接口不支持 sourceTable→targetTable 映射')
  })

  test('数据同步在严格清单同库条件下执行同库结构自比较并得到零差异', async ({ page, request }) => {
    test.setTimeout(120_000)
    await withMysqlRun({ page, request }, async run => {
      const tableName = await createTable(
        run,
        'sync',
        'id INT PRIMARY KEY, name VARCHAR(100) NOT NULL, note VARCHAR(255) NULL, amount DECIMAL(12,2), active BOOLEAN',
      )
      const beforeIds = new Set((await listToolRecords(request)).map(record => record.id))
      const result = await readEnvelope<{
        tableDiffs: unknown[]
        summary: {
          tablesToAdd: number
          tablesToDrop: number
          tablesToModify: number
          totalColumnChanges: number
          totalIndexChanges: number
        }
      }>(await request.post(`${API_BASE_URL}/api/sync/compare`, {
        data: {
          sourceDataSourceId: DATA_SOURCE_ID,
          sourceDatabaseName: DATABASE_NAME,
          targetDataSourceId: DATA_SOURCE_ID,
          targetDatabaseName: DATABASE_NAME,
          tableNames: [tableName],
        },
      }), '执行数据同步结构自比较')
      await registerNewToolRecordCleanup(
        run,
        beforeIds,
        record => record.toolType === 'DATA_SYNC' && record.dataSourceId === DATA_SOURCE_ID && record.databaseName === DATABASE_NAME,
        '数据同步',
      )
      expect(result.tableDiffs).toEqual([])
      expect(result.summary).toEqual({
        tablesToAdd: 0,
        tablesToDrop: 0,
        tablesToModify: 0,
        totalColumnChanges: 0,
        totalIndexChanges: 0,
      })
    })
  })

  test('差异数据同步执行能力边界', async () => {
    test.skip(true, 'RUNTIME BLOCKED：差异生成/执行需要第二个独立 database，约束禁止创建或删除 database')
  })

  test.afterAll(async ({ request }) => {
    const failures: string[] = []
    try {
      await assertTablesAbsent(request, [...observedTables])
    } catch (error) {
      failures.push(`MySQL 表残留：${errorText(error)}`)
    }
    for (const directory of observedRunDirs) {
      try {
        await assertDirectoryAbsent(directory)
      } catch (error) {
        failures.push(`文件残留：${errorText(error)}`)
      }
    }
    for (const prefix of observedExportPrefixes) {
      try {
        const tasks = await listExportTasks(request, prefix)
        if (tasks.length) failures.push(`导出任务残留 ${prefix}：${tasks.map(task => task.taskId).join(',')}`)
      } catch (error) {
        failures.push(`导出任务核验 ${prefix}：${errorText(error)}`)
      }
    }
    if (DATA_SOURCE_ID) {
      try {
        const recordIds = new Set((await listToolRecords(request)).map(record => record.id))
        const residues = [...observedToolRecordIds].filter(id => recordIds.has(id))
        if (residues.length) failures.push(`工具记录残留：${residues.join(',')}`)
      } catch (error) {
        failures.push(`工具记录核验：${errorText(error)}`)
      }
    }
    if (expectedDataSourceIdentity) {
      try {
        const fixed = (await apiGetDataSourceList(request)).find(candidate => candidate.id === DATA_SOURCE_ID)
        expect(fixed, `严格清单数据源 id=${DATA_SOURCE_ID} 不应被删除`).toBeTruthy()
        expect(dataSourceIdentity(fixed!)).toEqual(expectedDataSourceIdentity)
      } catch (error) {
        failures.push(`严格清单数据源身份核验：${errorText(error)}`)
      }
    }
    expect(failures, failures.join('；')).toEqual([])
  })
})

async function queryFixtureRowsForGenerator(run: MysqlRun, tableName: string): Promise<Record<string, unknown>[]> {
  const result = await apiExecuteSelect(run.request, {
    dataSourceId: DATA_SOURCE_ID,
    databaseName: DATABASE_NAME,
    sql: `SELECT id, seq_no, name, amount, active FROM ${quoteIdentifier(tableName)} ORDER BY seq_no`,
  })
  expect(result.success, result.message).toBe(true)
  return result.data
}
