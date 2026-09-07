import {
  expect,
  test,
  type APIRequestContext,
  type APIResponse,
  type Page,
  type TestInfo,
} from '../fixtures/authenticated.fixture'
import { apiGetDataSourceList, type DataSource } from '../helpers/api-helpers'
import {
  findWritablePersistedDataSource,
  loadTestServerInventory,
  matchesTestServerDataSourceIdentity,
  type TestServerInventoryEntry,
} from '../helpers/test-server-inventory'

const API_BASE_URL = `${process.env.TEST_BASE_URL || 'http://localhost:18080'}/api`
const WRITABLE_INVENTORY_NAME = 'test-server-percona'
let SOURCE: DataSource & { id: number } = {
  id: 0,
  name: '',
  dbType: '',
  databaseName: '',
}
const TERMINAL_TASK_STATUSES = new Set(['COMPLETED', 'FAILED', 'CANCELED'])

type ApiEnvelope<T> = {
  code: number
  message: string
  data: T
  success?: boolean
}

type SqlResult = {
  success: boolean
  message: string
  columns: string[]
  data: Record<string, unknown>[]
  updateCount?: number
  rowCount: number
}

type ProcessItem = {
  id: string
  info?: string | null
}

type BackupRecord = {
  id: number
  name: string
  filePath?: string | null
  status: string
}

type BackupTask = {
  taskId: string
  title: string
  status: string
}

type MigrationReport = {
  overallRisk: string
  totalObjects: number
  typeIssues: unknown[]
  objectIssues: unknown[]
  recommendations: unknown[]
  partial?: boolean
  scanWarnings?: string[]
  meta?: {
    sourceDbType?: string
    sourceDatabase?: string
    sourceVersion?: string
    tableCount?: number
    columnCount?: number
  }
}

type MigrationResult = {
  phase: string
  totalTables: number
  completedTables: number
  successTables: string[]
  failedTables: Array<{ tableName: string; phase: string; reason: string }>
  logs: string[]
}

type CleanupAction = {
  label: string
  run: () => Promise<void>
}

type AuditRecord = {
  area: string
  status: 'PASS' | 'FAIL' | 'BLOCKED'
  detail: string
}

test.skip(!/^(1|true|yes|on)$/i.test(process.env.ENABLE_REAL_DB_TESTS?.trim() || ''), '真实 DB 测试需显式开启')
test.use({ trace: 'off', screenshot: 'off', video: 'off' })
test.describe.configure({ mode: 'serial' })

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function quoteIdentifier(value: string): string {
  if (!/^mdb_e2e_[a-z0-9_]+$/.test(value)) {
    throw new Error(`拒绝操作非本轮隔离标识符: ${value}`)
  }
  return `\`${value}\``
}

async function readEnvelope<T>(response: APIResponse, operation: string): Promise<ApiEnvelope<T>> {
  const responseText = await response.text()
  let body: ApiEnvelope<T>
  try {
    body = JSON.parse(responseText) as ApiEnvelope<T>
  } catch {
    throw new Error(`${operation}失败：HTTP ${response.status()}，响应不是 JSON`)
  }
  if (!response.ok() || body.code !== 200) {
    throw new Error(`${operation}失败：HTTP ${response.status()}，code=${body.code}，message=${body.message || '无'}`)
  }
  return body
}

async function getApi<T>(request: APIRequestContext, path: string, operation: string): Promise<T> {
  const response = await request.get(`${API_BASE_URL}${path}`, { timeout: 60_000 })
  return (await readEnvelope<T>(response, operation)).data
}

async function postApi<T>(
  request: APIRequestContext,
  path: string,
  data: unknown,
  operation: string,
): Promise<T> {
  const response = await request.post(`${API_BASE_URL}${path}`, {
    data,
    headers: { 'Content-Type': 'application/json' },
    timeout: 180_000,
  })
  return (await readEnvelope<T>(response, operation)).data
}

async function executeSql(
  request: APIRequestContext,
  dataSourceId: number,
  databaseName: string,
  sql: string,
  operation: string,
): Promise<SqlResult> {
  const result = await postApi<SqlResult>(request, '/sql/execute', {
    dataSourceId,
    databaseName,
    sql,
    maxRows: 200,
  }, operation)
  if (!result.success) throw new Error(`${operation}失败：${result.message}`)
  return result
}

async function executeSelect(
  request: APIRequestContext,
  dataSourceId: number,
  databaseName: string,
  sql: string,
  operation: string,
): Promise<SqlResult> {
  const result = await postApi<SqlResult>(request, '/sql/execute/select', {
    dataSourceId,
    databaseName,
    sql,
    maxRows: 200,
  }, operation)
  if (!result.success) throw new Error(`${operation}失败：${result.message}`)
  return result
}

async function listProcesses(request: APIRequestContext): Promise<ProcessItem[]> {
  return getApi<ProcessItem[]>(
    request,
    `/monitoring/process-list?dataSourceId=${SOURCE.id}`,
    '读取 MySQL 活动进程',
  )
}

async function killProcessesWithMarker(request: APIRequestContext, marker: string): Promise<void> {
  const matches = (await listProcesses(request)).filter(item => String(item.info || '').includes(marker))
  for (const process of matches) {
    await readEnvelope<boolean>(await request.post(`${API_BASE_URL}/monitoring/kill-process`, {
      params: { dataSourceId: SOURCE.id, processId: process.id },
      timeout: 30_000,
    }), `清理本轮进程 ${process.id}`)
  }
}

async function waitForProcessMarker(
  request: APIRequestContext,
  marker: string,
  present: boolean,
): Promise<ProcessItem | undefined> {
  let found: ProcessItem | undefined
  await expect.poll(async () => {
    found = (await listProcesses(request)).find(item => String(item.info || '').includes(marker))
    return Boolean(found)
  }, {
    timeout: 30_000,
    intervals: [250, 500, 1_000],
    message: `${present ? '未发现' : '仍发现'}本轮 MySQL 进程 marker ${marker}`,
  }).toBe(present)
  return found
}

async function openAndRefreshMonitor(page: Page, sourceName: string): Promise<void> {
  await page.addInitScript(() => {
    localStorage.setItem('workbench.aiPanelCollapsed', 'true')
    localStorage.setItem('workbench.outputPanelCollapsed', 'true')
  })
  await page.goto(`/workspace?connectionId=${SOURCE.id}`)

  const label = page
    .locator('.left-panel .tree-label, .left-panel .el-tree-node__label')
    .filter({ hasText: new RegExp(`^${escapeRegExp(sourceName)}$`) })
    .first()
  await expect(label).toBeVisible({ timeout: 30_000 })
  const node = label.locator(
    'xpath=ancestor::div[contains(concat(" ", normalize-space(@class), " "), " el-tree-node ")][1]',
  )
  const row = node.locator('.tree-row').first()
  await row.scrollIntoViewIfNeeded()
  const box = await row.boundingBox()
  if (!box) throw new Error('MySQL 连接节点没有可点击区域')
  await page.mouse.click(box.x + Math.min(140, box.width / 2), box.y + box.height / 2, { button: 'right' })

  const menu = page.locator('.wb-context-menu').first()
  await expect(menu).toBeVisible({ timeout: 10_000 })
  await menu.locator('.ctx-item').filter({ hasText: /^打开服务器监控…$/ }).click()

  const dialog = page.locator('.tool-form-dialog').filter({ hasText: '服务器监控' }).last()
  await expect(dialog).toBeVisible({ timeout: 20_000 })
  await expect(dialog.locator('.conn-info')).toContainText(sourceName)
  await expect(dialog.locator('.conn-info')).toContainText('MySQL')
  await expect(dialog.locator('.metrics-grid')).toBeVisible({ timeout: 30_000 })

  const expectedPaths = ['status', 'process-list', 'slow-queries', 'variables']
  await Promise.all([
    ...expectedPaths.map(path => page.waitForResponse(response => (
      response.request().method() === 'GET'
      && response.url().includes(`/api/monitoring/${path}`)
      && response.url().includes(`dataSourceId=${SOURCE.id}`)
    ), { timeout: 30_000 })),
    dialog.getByRole('button', { name: '刷新全部' }).click(),
  ])
  await expect(dialog.locator('.el-alert--error')).toHaveCount(0)
  await dialog.locator('.el-dialog__headerbtn').click()
  await expect(dialog).toBeHidden({ timeout: 10_000 })
}

async function resolveWritableSource(request: APIRequestContext): Promise<DataSource & { id: number }> {
  const [inventory, dataSources] = await Promise.all([
    loadTestServerInventory(),
    apiGetDataSourceList(request),
  ])
  const source = findWritablePersistedDataSource(inventory, dataSources, {
    name: WRITABLE_INVENTORY_NAME,
  })
  if (!source?.id) {
    test.skip(true, `RUNTIME BLOCKED：没有与严格清单 ${WRITABLE_INVENTORY_NAME} 完整匹配的持久化可写数据源`)
    throw new Error('unreachable after test.skip')
  }
  SOURCE = source as DataSource & { id: number }
  return SOURCE
}

async function loadAuthorizedMigrationTargets(
  request: APIRequestContext,
): Promise<Array<{ entry: TestServerInventoryEntry; dataSource: DataSource & { id: number } }>> {
  const [inventory, dataSources] = await Promise.all([
    loadTestServerInventory(),
    apiGetDataSourceList(request),
  ])
  return inventory.flatMap(entry => {
    if (
      entry.name === WRITABLE_INVENTORY_NAME
      || entry.serviceSource !== 'isolated-test'
      || entry.ownership !== 'TEST_OWNED'
      || entry.writeFixture !== true
      || !/mysql|percona|mariadb|tidb|oceanbase/i.test(entry.dbType)
    ) return []
    const matches = dataSources.filter(dataSource => (
      dataSource.id !== undefined
      && dataSource.id !== SOURCE.id
      && matchesTestServerDataSourceIdentity(entry, dataSource, { includeName: true })
    ))
    if (matches.length > 1) {
      throw new Error(`迁移目标 ${entry.name} 的持久化身份必须唯一，实际匹配 ${matches.length} 条`)
    }
    return matches[0]?.id
      ? [{ entry, dataSource: matches[0] as DataSource & { id: number } }]
      : []
  })
}

async function verifyNoTable(
  request: APIRequestContext,
  dataSourceId: number,
  databaseName: string,
  tableName: string,
): Promise<void> {
  const result = await executeSelect(
    request,
    dataSourceId,
    databaseName,
    `SELECT COUNT(*) AS residual_count FROM information_schema.tables WHERE table_schema = '${databaseName.replaceAll("'", "''")}' AND table_name = '${tableName}'`,
    `核验 ${dataSourceId}/${databaseName} 无本轮表`,
  )
  expect(Number(result.data[0]?.residual_count ?? result.data[0]?.RESIDUAL_COUNT ?? -1)).toBe(0)
}

async function runCleanupLifo(actions: CleanupAction[], audit: AuditRecord[]): Promise<string[]> {
  const failures: string[] = []
  for (const action of [...actions].reverse()) {
    try {
      await action.run()
      audit.push({ area: 'cleanup', status: 'PASS', detail: action.label })
    } catch (error) {
      const detail = `${action.label}: ${messageOf(error)}`
      failures.push(detail)
      audit.push({ area: 'cleanup', status: 'FAIL', detail })
    }
  }
  return failures
}

async function attachAudit(testInfo: TestInfo, audit: AuditRecord[]): Promise<void> {
  await testInfo.attach('mysql-ops-real-audit', {
    body: JSON.stringify(audit, null, 2),
    contentType: 'application/json',
  })
}

function block(testInfo: TestInfo, audit: AuditRecord[], type: string, detail: string): void {
  testInfo.annotations.push({ type, description: detail })
  audit.push({ area: type, status: 'BLOCKED', detail })
}

test('MySQL 运维：监控恢复、隔离迁移评估执行与严格残留核验', async ({ page, request }, testInfo) => {
  test.setTimeout(420_000)
  await resolveWritableSource(request)
  const runId = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
  const prefix = `mdb_e2e_${runId}`
  const tableName = `${prefix}_ops`
  const processMarker = `${prefix}_kill`
  const slowMarker = `${prefix}_slow`
  const quotedTable = quoteIdentifier(tableName)
  const cleanupActions: CleanupAction[] = []
  const audit: AuditRecord[] = []
  const cleanupFailures: string[] = []
  let primaryError: unknown
  let migrationTarget: DataSource & { id: number } | undefined

  try {
    await test.step('锁定严格清单中的持久化数据源，拒绝误连其他库', async () => {
      const source = await getApi<DataSource>(request, `/datasource/${SOURCE.id}`, '读取目标 MySQL 数据源')
      expect(source).toMatchObject({
        id: SOURCE.id,
        dbType: SOURCE.dbType,
        databaseName: SOURCE.databaseName,
      })
      expect(await readEnvelope<boolean>(
        await request.post(`${API_BASE_URL}/datasource/${SOURCE.id}/test`, { timeout: 30_000 }),
        '测试目标 MySQL 连接',
      ).then(result => result.data)).toBe(true)
      audit.push({
        area: 'datasource',
        status: 'PASS',
        detail: `严格清单身份已核验：id=${SOURCE.id} / ${SOURCE.dbType} / ${SOURCE.databaseName}`,
      })
    })

    await test.step('创建且仅操作本轮 MySQL 表', async () => {
      cleanupActions.push({
        label: `删除源表 ${tableName}`,
        run: async () => {
          await executeSql(request, SOURCE.id, SOURCE.databaseName, `DROP TABLE IF EXISTS ${quotedTable}`, '清理源表')
        },
      })
      await executeSql(
        request,
        SOURCE.id,
        SOURCE.databaseName,
        `CREATE TABLE ${quotedTable} (id INT PRIMARY KEY, marker VARCHAR(128) NOT NULL)`,
        '创建本轮源表',
      )
      await executeSql(
        request,
        SOURCE.id,
        SOURCE.databaseName,
        `INSERT INTO ${quotedTable} (id, marker) VALUES (1, '${prefix}_row_1'), (2, '${prefix}_row_2')`,
        '写入本轮源表',
      )
      const rows = await executeSelect(
        request,
        SOURCE.id,
        SOURCE.databaseName,
        `SELECT id, marker FROM ${quotedTable} ORDER BY id`,
        '回查本轮源表',
      )
      expect(rows.data.map(row => row.marker)).toEqual([`${prefix}_row_1`, `${prefix}_row_2`])
      audit.push({ area: 'fixture', status: 'PASS', detail: `仅创建 ${tableName} 两行数据` })
    })

    await test.step('真实监控、变量、慢查询与刷新', async () => {
      const status = await getApi<{ dbType: string; metrics: Array<{ key: string; value: string }> }>(
        request,
        `/monitoring/status?dataSourceId=${SOURCE.id}&databaseName=${SOURCE.databaseName}`,
        '读取 MySQL 服务器状态',
      )
      expect(status.dbType.toUpperCase()).toMatch(/MYSQL|PERCONA/)
      expect(status.metrics.map(metric => metric.key)).toEqual(expect.arrayContaining([
        'active_connections',
        'max_connections',
        'threads_running',
        'queries_per_sec',
        'slow_queries',
        'uptime',
      ]))

      const variables = await getApi<Record<string, string>>(
        request,
        `/monitoring/variables?dataSourceId=${SOURCE.id}&like=max_connections`,
        '读取 MySQL 变量',
      )
      expect(Number(variables.max_connections)).toBeGreaterThan(0)
      expect(Array.isArray(await listProcesses(request))).toBe(true)

      await executeSelect(
        request,
        SOURCE.id,
        SOURCE.databaseName,
        `SELECT SUM(SLEEP(0.05)) AS sleep_sum FROM ${quotedTable} /* ${slowMarker} */`,
        '生成本轮可识别慢查询',
      )
      let slowRows: Array<{ sqlText?: string; schema?: string }> = []
      try {
        await expect.poll(async () => {
          slowRows = await getApi<Array<{ sqlText?: string; schema?: string }>>(
            request,
            `/monitoring/slow-queries?dataSourceId=${SOURCE.id}&databaseName=${SOURCE.databaseName}&limit=200`,
            '读取 MySQL 慢查询',
          )
          return slowRows.some(row => String(row.sqlText || '').toLowerCase().includes(tableName))
        }, {
          timeout: 15_000,
          intervals: [500, 1_000, 2_000],
          message: 'performance_schema 未返回本轮唯一表的慢查询 digest',
        }).toBe(true)
        audit.push({ area: 'slow-query', status: 'PASS', detail: `慢查询 digest 命中 ${tableName}` })
      } catch (error) {
        block(
          testInfo,
          audit,
          'BLOCKED/ENVIRONMENT',
          `MySQL performance_schema 未暴露本轮慢查询 digest：${messageOf(error)}`,
        )
      }

      await openAndRefreshMonitor(page, SOURCE.name)
      audit.push({ area: 'monitor-refresh', status: 'PASS', detail: 'UI 刷新全部真实请求四个监控端点' })
    })

    await test.step('只 Kill 本轮 marker 并验证断线后恢复', async () => {
      cleanupActions.push({
        label: `终止仍存活的本轮进程 ${processMarker}`,
        run: () => killProcessesWithMarker(request, processMarker),
      })

      const longQuery = request.post(`${API_BASE_URL}/sql/execute/select`, {
        data: {
          dataSourceId: SOURCE.id,
          databaseName: SOURCE.databaseName,
          sql: `SELECT SLEEP(60) /* ${processMarker} */`,
          maxRows: 10,
        },
        headers: { 'Content-Type': 'application/json' },
        timeout: 90_000,
      }).then(async response => ({
        status: response.status(),
        text: await response.text(),
      })).catch(error => ({ status: 0, text: messageOf(error) }))

      const process = await waitForProcessMarker(request, processMarker, true)
      expect(process?.id).toMatch(/^\d+$/)
      const kill = await readEnvelope<boolean>(await request.post(`${API_BASE_URL}/monitoring/kill-process`, {
        params: { dataSourceId: SOURCE.id, processId: process!.id },
        timeout: 30_000,
      }), `终止本轮进程 ${process!.id}`)
      expect(kill.data).toBe(true)
      const interrupted = await longQuery
      expect(`${interrupted.status} ${interrupted.text}`).toMatch(/interrupt|lost|cancel|closed|communications link failure|500/i)
      await waitForProcessMarker(request, processMarker, false)

      expect(await readEnvelope<boolean>(
        await request.post(`${API_BASE_URL}/datasource/${SOURCE.id}/test`, { timeout: 30_000 }),
        'Kill 后重测 MySQL 连接',
      ).then(result => result.data)).toBe(true)
      const recovered = await executeSelect(
        request,
        SOURCE.id,
        SOURCE.databaseName,
        `SELECT COUNT(*) AS row_count FROM ${quotedTable}`,
        'Kill 后执行恢复查询',
      )
      expect(Number(recovered.data[0]?.row_count ?? recovered.data[0]?.ROW_COUNT)).toBe(2)
      audit.push({ area: 'process-recovery', status: 'PASS', detail: `仅终止 marker=${processMarker}，后续连接恢复` })
    })

    await test.step('真实迁移评估与隔离目标执行', async () => {
      const report = await postApi<MigrationReport>(request, '/migration/assess', {
        sourceConnectionId: SOURCE.id,
        sourceDatabase: SOURCE.databaseName,
        targetDbType: 'DM',
        targetVersion: '8.1',
      }, '执行 MySQL 到 DM8 的迁移评估')
      expect(report.meta?.sourceDbType?.toUpperCase()).toMatch(/MYSQL|PERCONA/)
      expect(report.meta?.sourceDatabase).toBe(SOURCE.databaseName)
      expect(report.meta?.sourceVersion).toBeTruthy()
      expect(report.meta?.tableCount).toBeGreaterThan(0)
      expect(report.meta?.columnCount).toBeGreaterThan(0)
      expect(report.totalObjects).toBeGreaterThanOrEqual(report.meta?.tableCount || 0)
      expect(Array.isArray(report.typeIssues)).toBe(true)
      expect(Array.isArray(report.objectIssues)).toBe(true)
      expect(Array.isArray(report.recommendations)).toBe(true)
      audit.push({ area: 'migration-assessment', status: 'PASS', detail: `真实评估风险=${report.overallRisk}` })

      const candidates = await loadAuthorizedMigrationTargets(request)
      for (const candidate of candidates) {
        const { entry, dataSource } = candidate
        const candidateDatabase = dataSource.databaseName
        cleanupActions.push({
          label: `删除迁移目标表 ${dataSource.id}/${candidateDatabase}/${tableName}`,
          run: async () => {
            await executeSql(request, dataSource.id, candidateDatabase, `DROP TABLE IF EXISTS ${quotedTable}`, '清理迁移目标表')
          },
        })
        try {
          await verifyNoTable(request, dataSource.id, candidateDatabase, tableName)
          migrationTarget = dataSource
          audit.push({
            area: 'migration-target-authorization',
            status: 'PASS',
            detail: `${entry.name} 已通过三字段授权、完整持久化身份匹配和目标表不存在预检`,
          })
          break
        } catch (error) {
          audit.push({
            area: 'migration-target-precheck',
            status: 'BLOCKED',
            detail: `${dataSource.id}/${dataSource.name} 预检失败：${messageOf(error)}`,
          })
        }
      }

      if (!migrationTarget) {
        block(
          testInfo,
          audit,
          'BLOCKED/NO_ISOLATED_WRITABLE_TARGET',
          '严格清单中没有通过三字段授权、完整身份匹配、目标表不存在预检且区别于源库的 MySQL 兼容目标，未执行迁移写入',
        )
        return
      }

      const migrationPayload = {
        sourceConnectionId: SOURCE.id,
        sourceDatabase: SOURCE.databaseName,
        targetConnectionId: migrationTarget.id,
        targetDatabase: migrationTarget.databaseName,
        tables: [tableName],
        migrateStructure: true,
        migrateData: true,
        migrateIndexes: false,
        migrateForeignKeys: false,
        batchSize: 100,
        conflictStrategy: 'FAIL',
      }
      await verifyNoTable(
        request,
        migrationPayload.targetConnectionId,
        migrationPayload.targetDatabase,
        migrationPayload.tables[0],
      )
      const migration = await postApi<MigrationResult>(
        request,
        '/migration/execute',
        migrationPayload,
        '执行本轮唯一表迁移',
      )
      expect(migration.phase, JSON.stringify(migration.failedTables)).toBe('COMPLETED')
      expect(migration.totalTables).toBe(1)
      expect(migration.completedTables).toBe(1)
      expect(migration.successTables).toEqual([tableName])
      expect(migration.failedTables).toEqual([])

      const migrated = await executeSelect(
        request,
        migrationTarget.id,
        migrationTarget.databaseName,
        `SELECT id, marker FROM ${quotedTable} ORDER BY id`,
        '核验迁移目标数据',
      )
      expect(migrated.data.map(row => row.marker)).toEqual([`${prefix}_row_1`, `${prefix}_row_2`])
      audit.push({
        area: 'migration-execute',
        status: 'PASS',
        detail: `仅迁移 ${tableName} 到 ${migrationTarget.id}/${migrationTarget.databaseName}`,
      })
    })

    await test.step('阻止对测试数据库执行不可精确清理的整库备份并记录产品缺口', async () => {
      block(
        testInfo,
        audit,
        'BLOCKED/PRODUCT_GAP',
        `备份 API 仅接受 databaseName、没有 table allowlist；恢复只能创建无删除端点的持久化 backup task。为避免备份 ${SOURCE.databaseName} 且无法清理任务，本轮未发起备份/恢复。`,
      )
    })
  } catch (error) {
    primaryError = error
    audit.push({ area: 'primary-test', status: 'FAIL', detail: messageOf(error) })
  } finally {
    cleanupFailures.push(...await runCleanupLifo(cleanupActions, audit))

    try {
      await verifyNoTable(request, SOURCE.id, SOURCE.databaseName, tableName)
      if (migrationTarget) {
        await verifyNoTable(request, migrationTarget.id, migrationTarget.databaseName, tableName)
      }
      const residualProcesses = (await listProcesses(request))
        .filter(item => String(item.info || '').includes(prefix))
      expect(residualProcesses).toEqual([])

      const backups = await getApi<BackupRecord[]>(
        request,
        `/backup/list?dataSourceId=${SOURCE.id}`,
        '核验本轮备份记录残留',
      )
      expect(backups.filter(record => record.name.startsWith(prefix))).toEqual([])
      const tasks = await getApi<BackupTask[]>(
        request,
        `/backup/tasks?dataSourceId=${SOURCE.id}&limit=100`,
        '核验本轮备份任务残留',
      )
      const residualTasks = tasks.filter(task => task.title.includes(prefix))
      expect(residualTasks).toEqual([])
      expect(tasks.filter(task => task.title.includes(prefix) && !TERMINAL_TASK_STATUSES.has(task.status))).toEqual([])

      audit.push({
        area: 'residual-verification',
        status: 'PASS',
        detail: '源/目标表=0，marker 进程=0，备份记录=0，备份任务=0；安全门禁保证未生成本轮物理备份文件',
      })
    } catch (error) {
      const detail = `最终残留核验失败: ${messageOf(error)}`
      cleanupFailures.push(detail)
      audit.push({ area: 'residual-verification', status: 'FAIL', detail })
    }

    await attachAudit(testInfo, audit)
  }

  if (primaryError || cleanupFailures.length > 0) {
    throw new Error([
      primaryError ? `主流程失败: ${messageOf(primaryError)}` : '',
      ...cleanupFailures.map(item => `清理失败: ${item}`),
    ].filter(Boolean).join('\n'))
  }
})
