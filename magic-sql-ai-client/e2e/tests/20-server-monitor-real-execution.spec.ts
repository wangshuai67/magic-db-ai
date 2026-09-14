import { expect, test, type APIRequestContext, type APIResponse, type Locator, type Page } from '../fixtures/authenticated.fixture'
import { apiExecuteSelect, apiGetDatabases, apiTestConnection } from '../helpers/api-helpers'
import { cleanupDataSource, prepareConfiguredToolDataSource, runToolCleanupLifo } from '../helpers/tools-helpers'
import { requireFourDbConfigs, type FourDbEngine } from '../config/four-db-matrix'

test.skip(!/^(1|true|yes|on)$/i.test(process.env.ENABLE_REAL_DB_TESTS?.trim() || ''), '真实 DB 测试需显式开启')
test.use({ trace: 'off', screenshot: 'off', video: 'off' })

const API_BASE_URL = `${process.env.TEST_BASE_URL || 'http://localhost:18080'}/api`

type ApiEnvelope<T> = {
  code: number
  message: string
  data: T
  success?: boolean
}

type ProcessItem = {
  id: string
  user?: string
  host?: string
  db?: string
  command?: string
  time?: string
  state?: string
  info?: string | null
}

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

async function readEnvelope<T>(response: APIResponse): Promise<ApiEnvelope<T>> {
  const body = await response.json() as ApiEnvelope<T>
  if (!body || typeof body.code !== 'number') {
    throw new Error(`接口未返回标准结果包装: ${response.url()}`)
  }
  return body
}

async function getProcessList(request: APIRequestContext, dataSourceId: number): Promise<ProcessItem[]> {
  const response = await request.get(`${API_BASE_URL}/monitoring/process-list`, {
    params: { dataSourceId },
    timeout: 30_000,
  })
  const body = await readEnvelope<ProcessItem[]>(response)
  if (body.code !== 200) throw new Error(`读取真实进程列表失败: ${body.message}`)
  return Array.isArray(body.data) ? body.data : []
}

async function waitForProcess(
  request: APIRequestContext,
  dataSourceId: number,
  marker: string,
  timeout = 20_000,
): Promise<ProcessItem> {
  let lastRows: ProcessItem[] = []
  let found: ProcessItem | undefined
  await expect.poll(async () => {
    lastRows = await getProcessList(request, dataSourceId)
    found = lastRows.find(item => String(item.info || '').includes(marker))
    return Boolean(found)
  }, {
    timeout,
    message: `未在真实进程列表中找到 ${marker}；最后读取到 ${lastRows.length} 个进程`,
  }).toBe(true)
  return found!
}

async function waitForProcessGone(
  request: APIRequestContext,
  dataSourceId: number,
  processId: string,
  timeout = 20_000,
): Promise<void> {
  await expect.poll(async () => {
    const rows = await getProcessList(request, dataSourceId)
    return rows.some(item => String(item.id) === String(processId))
  }, {
    timeout,
    message: `进程 ${processId} 在 Kill 后仍存在于真实进程列表`,
  }).toBe(false)
}

/**
 * 按 SQL marker 判断被 Kill 的查询是否真的不在跑了。
 * Oracle 用这个而不是 waitForProcessGone：杀掉会话后 SID 会被新会话复用
 * （serial# 递增），进程列表里同一个 SID 还在但已经是另一条会话，
 * 按 ID 判会永远等不到。
 */
async function waitForProcessMarkerGone(
  request: APIRequestContext,
  dataSourceId: number,
  marker: string,
  timeout = 20_000,
): Promise<void> {
  await expect.poll(async () => {
    const rows = await getProcessList(request, dataSourceId)
    return rows.some(item => (item.info ?? '').includes(marker))
  }, {
    timeout,
    message: `被 Kill 的查询 ${marker} 在真实进程列表里仍在运行`,
  }).toBe(false)
}

async function killOwnedMysqlProcess(
  request: APIRequestContext,
  dataSourceId: number,
  processId: string | undefined,
  marker: string,
): Promise<void> {
  const markerMatches = (await getProcessList(request, dataSourceId)).filter(item => (
    String(item.info || '').includes(marker)
  ))
  if (markerMatches.length > 1) {
    throw new Error(`唯一 marker ${marker} 匹配到 ${markerMatches.length} 个 MySQL 进程，拒绝清理`)
  }
  const ownedProcess = processId === undefined
    ? markerMatches[0]
    : markerMatches.find(item => String(item.id) === processId)
  if (!ownedProcess) return

  const ownedProcessId = String(ownedProcess.id)
  const response = await request.post(`${API_BASE_URL}/monitoring/kill-process`, {
    params: { dataSourceId, processId: ownedProcessId },
    timeout: 30_000,
  })
  const body = await readEnvelope<boolean>(response)
  if (body.code !== 200 || body.data !== true) {
    throw new Error(`清理本轮 MySQL 进程 ${ownedProcessId} 失败: ${body.message}`)
  }
  await waitForProcessMarkerGone(request, dataSourceId, marker)
}

async function assertMysqlProcessMarkerAbsent(
  request: APIRequestContext,
  dataSourceId: number,
  databaseName: string,
  marker: string,
): Promise<void> {
  const splitAt = Math.floor(marker.length / 2)
  const markerLeft = marker.slice(0, splitAt).replace(/'/g, "''")
  const markerRight = marker.slice(splitAt).replace(/'/g, "''")
  const result = await apiExecuteSelect(request, {
    dataSourceId,
    databaseName,
    sql: `SELECT COUNT(*) AS marker_count FROM information_schema.PROCESSLIST WHERE ID <> CONNECTION_ID() AND INFO IS NOT NULL AND LOCATE(CONCAT('${markerLeft}', '${markerRight}'), INFO) > 0`,
    maxRows: 10,
  })
  expect(result.success, result.message).toBe(true)
  const count = result.data[0]?.marker_count ?? result.data[0]?.MARKER_COUNT
  expect(Number(count), `information_schema.PROCESSLIST 仍残留本轮 marker ${marker}`).toBe(0)
  const monitoringRows = (await getProcessList(request, dataSourceId)).filter(item => (
    String(item.info || '').includes(marker)
  ))
  expect(monitoringRows, `监控 API 仍残留本轮 marker ${marker}`).toEqual([])
}

async function assertMysqlConnectionRecovered(
  request: APIRequestContext,
  dataSourceId: number,
  databaseName: string,
): Promise<void> {
  expect(await apiTestConnection(request, dataSourceId), 'Kill 后数据源连接测试必须恢复').toBe(true)
  const recovered = await apiExecuteSelect(request, {
    dataSourceId,
    databaseName,
    sql: 'SELECT 1 AS connection_ok',
    maxRows: 1,
  })
  expect(recovered.success, recovered.message).toBe(true)
  expect(Number(recovered.data[0]?.connection_ok ?? recovered.data[0]?.CONNECTION_OK)).toBe(1)
  expect(await apiGetDatabases(request, dataSourceId), 'Kill 后 metadata 必须恢复').toContain(databaseName)
}

async function findConnectionNode(page: Page, connectionName: string): Promise<Locator> {
  const label = page
    .locator('.left-panel .tree-label, .left-panel .el-tree-node__label')
    .filter({ hasText: new RegExp(`^${escapeRegExp(connectionName)}$`) })
    .first()
  await expect(label).toBeVisible({ timeout: 30_000 })
  return label.locator(
    'xpath=ancestor::div[contains(concat(" ", normalize-space(@class), " "), " el-tree-node ")][1]',
  )
}

async function openContextMenu(page: Page, node: Locator): Promise<Locator> {
  const row = node.locator('.tree-row').first()
  await row.scrollIntoViewIfNeeded()
  const box = await row.boundingBox()
  if (!box) throw new Error('连接节点没有可点击区域')
  await page.mouse.click(box.x + Math.min(140, box.width / 2), box.y + box.height / 2, { button: 'right' })
  const menu = page.locator('.wb-context-menu').first()
  await expect(menu).toBeVisible({ timeout: 10_000 })
  return menu
}

async function clickConnectionMenu(page: Page, node: Locator, label: string): Promise<void> {
  const menu = await openContextMenu(page, node)
  const item = menu.locator('.ctx-item').filter({ hasText: new RegExp(`^${escapeRegExp(label)}$`) }).first()
  await expect(item).toBeVisible()
  await item.click()
}

function monitorDialog(page: Page): Locator {
  return page.locator('.tool-form-dialog').filter({ hasText: '服务器监控' }).last()
}

async function closeMonitorDialog(page: Page): Promise<void> {
  const dialog = monitorDialog(page)
  if (!(await dialog.isVisible().catch(() => false))) return
  await dialog.locator('.el-dialog__headerbtn').click()
  await expect(dialog).toBeHidden({ timeout: 10_000 })
}

async function selectMonitorConnection(page: Page, dialog: Locator, connectionName: string): Promise<void> {
  await dialog.locator('.connection-select .el-select__wrapper').click()
  const option = page.locator('.el-select-dropdown__item:visible').filter({ hasText: connectionName }).first()
  await expect(option).toBeVisible({ timeout: 10_000 })
  await option.click()
}

async function openMonitorEntry(
  page: Page,
  node: Locator,
  label: string,
  expectedPaths: string[],
  dataSourceId: number,
  connectionName: string,
  dbTypeLabel: string,
): Promise<Locator> {
  const seen: string[] = []
  const listener = (request: { url(): string }) => {
    const url = request.url()
    if (url.includes('/api/monitoring/')) seen.push(url)
  }
  page.on('request', listener)
  try {
    await clickConnectionMenu(page, node, label)
    const dialog = monitorDialog(page)
    await expect(dialog).toBeVisible({ timeout: 20_000 })
    await expect(dialog.locator('.conn-info')).toContainText(connectionName)
    await expect(dialog.locator('.conn-info')).toContainText(dbTypeLabel)
    for (const path of expectedPaths) {
      await expect.poll(
        () => seen.some(url => url.includes(`/api/monitoring/${path}`) && url.includes(`dataSourceId=${dataSourceId}`)),
        { timeout: 20_000, message: `${label} 未向 ${path} 传入 dataSourceId=${dataSourceId}` },
      ).toBe(true)
    }
    return dialog
  } finally {
    page.off('request', listener)
  }
}

async function updateMonitorDataSource(
  request: APIRequestContext,
  id: number,
  base: Record<string, unknown>,
  patch: Record<string, unknown> = {},
): Promise<void> {
  const response = await request.put(`${API_BASE_URL.replace(/\/api$/, '')}/api/datasource/${id}`, {
    data: { ...base, ...patch },
    timeout: 30_000,
  })
  const body = await response.json() as { code?: number; message?: string }
  expect(response.ok(), body.message).toBe(true)
  expect(body.code, body.message).toBe(200)
}

async function refreshProcessUntilVisible(dialog: Locator, marker: string): Promise<Locator> {
  const page = dialog.page()
  const row = dialog.locator('.el-table__row').filter({ hasText: marker }).first()
  const refreshButton = dialog.getByRole('button', { name: '刷新进程' })
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const refreshed = page.waitForResponse(response =>
      response.url().includes('/api/monitoring/process-list') && response.request().method() === 'GET',
    )
    await refreshButton.click()
    await refreshed
    if (await row.isVisible().catch(() => false)) return row
  }
  await expect(row, `UI 进程列表未显示 ${marker}`).toBeVisible()
  return row
}


async function readProcessIdFromRow(row: Locator): Promise<string> {
  const id = (await row.locator('.el-table__cell').first().innerText()).trim()
  expect(id, '进程表格第一列必须是稳定的数字进程 ID').toMatch(/^\d+$/)
  return id
}

/**
 * 各方言在监控面板上的差异点。后端 MonitoringServiceImpl 对 MySQL/PG/SQL Server/Oracle
 * 各发不同的系统视图查询，返回的变量名、能拿到的长查询写法都不一样，所以入口用例
 * 按方言参数化，方言相关的期望值集中放在这里。
 */
type MonitorDialect = {
  /** 四库发布门禁里的引擎标识 */
  engine: FourDbEngine
  /** 产品数据源使用的 dbType */
  dbType: string
  /** 面板 .conn-info 里显示的类型文本 */
  connInfoLabel: string
  /** 变量页一定存在的一个变量名，用于验证变量列表真的回来了 */
  knownVariable: string
  /**
   * 一条能跑够久、且注释 marker 会出现在进程列表 Info 列里的查询。
   * null 表示该方言在本机没有可靠的长查询写法，跳过 Kill 用例。
   */
  longQuery: ((marker: string) => string) | null
  /**
   * 执行 SQL 时要传的 databaseName，用于覆盖连接配置里的那个。
   * Oracle 是 SCHEMA_ONLY 策略：databaseName 会被 DbContextSwitcher 拼进
   * `ALTER SESSION SET CURRENT_SCHEMA`，必须是真实 schema。而连接配置里存的
   * 是服务名（XE），直接传会 ORA-01435 用户不存在、查询秒失败。
   * 不填则用连接自带的 databaseName。
   */
  execDatabase?: string
}

const MONITOR_DIALECTS: MonitorDialect[] = [
  {
    engine: 'MySQL',
    dbType: 'MySQL',
    connInfoLabel: 'MySQL',
    knownVariable: 'max_connections',
    longQuery: marker => `SELECT SLEEP(60) /* ${marker} */`,
  },
  {
    engine: 'PostgreSQL',
    dbType: 'PostgreSQL',
    connInfoLabel: 'PostgreSQL',
    knownVariable: 'max_connections',
    longQuery: marker => `SELECT pg_sleep(60) /* ${marker} */`,
  },
  {
    engine: 'SQLServer',
    dbType: 'SQLServer',
    connInfoLabel: 'SQLServer',
    // sys.configurations 里没有 max_connections，对应项叫 user connections
    knownVariable: 'user connections',
    // SQL Server 的 WAITFOR DELAY 不是 SELECT，过不了只读守卫，只能用慢 SELECT。
    // 注意不能写 SELECT TOP 1 COUNT_BIG(*) FROM a,b,c：优化器直接按基数算掉，
    // 实测 0.3s 就返回，查询从没在进程列表里出现过（marker 自然也找不到）。
    // ORDER BY NEWID() 会逼它真的物化 + 排序，折不掉。
    // 实测标定（sys.all_objects 3368 行）：两表自交叉 4.6s，
    // 再乘 TOP 4 = 16.1s、TOP 8 = 32.6s，TOP 16 约 65s，与其他方言的 SLEEP(60) 对齐。
    longQuery: marker =>
      `SELECT TOP 1 a.name /* ${marker} */ FROM sys.all_objects a, sys.all_objects b, ` +
      `(SELECT TOP 16 name FROM sys.all_objects) c ORDER BY NEWID()`,
  },
  {
    engine: 'Oracle',
    dbType: 'Oracle',
    connInfoLabel: 'Oracle',
    // v$parameter 用 sessions 而不是 max_connections
    knownVariable: 'sessions',
    // DBMS_LOCK.SLEEP 需额外授权且不能在 SELECT 里直接调，改用 all_objects
    // 三重自交叉 + ROWNUM 上限造一条够慢的纯 SELECT（过得了只读守卫），
    // marker 注释会进 v$sql.sql_text，进程列表 Info 列能看到。
    longQuery: marker =>
      `SELECT /* ${marker} */ COUNT(*) FROM all_objects a, all_objects b, all_objects c WHERE ROWNUM < 100000000`,
    execDatabase: 'SYSTEM',
  },
]

function requireMonitorConfig(dialect: MonitorDialect) {
  const target = requireFourDbConfigs().find(candidate => candidate.engine === dialect.engine)
  if (!target) throw new Error(`四库监控门禁缺少 ${dialect.engine} 配置`)
  return target.config
}

test.describe('真实 DB - 服务器监控与 Kill 加固', () => {
  for (const dialect of MONITOR_DIALECTS) {
    test(`[${dialect.dbType}] 连接节点七个入口、真实刷新、区域恢复、连接切换和定时器清理`, async ({ page, request }) => {
      test.setTimeout(180_000)
      const prepared = await prepareConfiguredToolDataSource(
        request,
        'server-monitor-entry',
        requireMonitorConfig(dialect),
      )
      const { dsId, name, db } = prepared

      try {
        await page.setViewportSize({ width: 1600, height: 1100 })
        await page.addInitScript(() => {
          sessionStorage.setItem('session.localUnlocked', '1')
          localStorage.setItem('workbench.aiPanelCollapsed', 'true')
        })
        await page.goto(`/workspace?connectionId=${dsId}`)
        let connectionNode = await findConnectionNode(page, name)

        let dialog = await openMonitorEntry(
          page,
          connectionNode,
          '打开服务器监控…',
          ['status', 'process-list', 'slow-queries', 'variables'],
          dsId,
          name,
          dialect.connInfoLabel,
        )
        await expect(dialog.locator('.conn-info')).toContainText(db.host)
        await expect(dialog.locator('.conn-info')).toContainText(String(db.port))
        await expect(dialog.locator('.conn-info')).toContainText(db.databaseName)
        await expect(dialog.locator('.metrics-grid')).toBeVisible({ timeout: 30_000 })
        await closeMonitorDialog(page)

        dialog = await openMonitorEntry(page, connectionNode, '快速刷新服务器状态', ['status'], dsId, name, dialect.connInfoLabel)
        await expect(dialog.getByText('服务器状态', { exact: true })).toBeVisible()
        await closeMonitorDialog(page)

        dialog = await openMonitorEntry(page, connectionNode, '查看活动进程', ['status', 'process-list'], dsId, name, dialect.connInfoLabel)
        await expect(dialog.locator('.el-tabs__item.is-active')).toContainText('进程列表')
        // 进程列表要真回来至少一行（当前连接自己就在里面），而不是停在骨架/报错
        await expect(dialog.locator('.el-table__row').first()).toBeVisible({ timeout: 30_000 })
        await closeMonitorDialog(page)

        dialog = await openMonitorEntry(page, connectionNode, '查看慢查询', ['status', 'slow-queries'], dsId, name, dialect.connInfoLabel)
        await expect(dialog.locator('.el-tabs__item.is-active')).toContainText('慢查询')
        // 慢查询在空库上可能为 0 行（PG 未装 pg_stat_statements 时后端返回空列表），
        // 所以只断言没有报错，不断言有数据
        await expect(dialog.locator('.el-alert--error')).toHaveCount(0)
        await closeMonitorDialog(page)

        dialog = await openMonitorEntry(page, connectionNode, '查看服务器变量', ['status', 'variables'], dsId, name, dialect.connInfoLabel)
        await expect(dialog.locator('.el-tabs__item.is-active')).toContainText('变量')
        await closeMonitorDialog(page)

        // 「打开连接管理…」落到连接中心列表页，且不能带 connectionId：
        // 带了会被 ConnectionsView.openConnectionFromQuery 直接弹出编辑弹窗，
        // 用户根本看不到连接列表，也就和「编辑连接…」没区别了。
        // 这两项原来共用 action 都带参数，是修过的回归，
        // 单测在 connection-disconnect-edit.spec.ts 里钉了同一条约定。
        await clickConnectionMenu(page, connectionNode, '打开连接管理…')
        await expect(page).toHaveURL(/\/connections(?:\?|$)/)
        expect(new URL(page.url()).searchParams.get('connectionId'),
          '「打开连接管理…」不应携带 connectionId，否则会直接弹编辑弹窗').toBeNull()

        await page.goto(`/workspace?connectionId=${dsId}`)
        connectionNode = await findConnectionNode(page, name)
        const cacheEvict = page.waitForRequest(req =>
          req.url().includes('/api/metadata/cache/evict') && req.url().includes(`dataSourceId=${dsId}`),
        )
        await clickConnectionMenu(page, connectionNode, '刷新连接状态')
        await cacheEvict
        await expect(page.locator('.el-message')).toContainText('对象树已刷新')

        let failVariablesOnce = true
        await page.route(/\/api\/monitoring\/variables(?:\?|$)/, async route => {
          if (failVariablesOnce) {
            failVariablesOnce = false
            await route.fulfill({
              status: 200,
              contentType: 'application/json',
              body: JSON.stringify({
                code: 500,
                message: 'monitor unavailable once',
                data: null,
                success: false,
                timestamp: Date.now(),
              }),
            })
            return
          }
          await route.continue()
        })

        connectionNode = await findConnectionNode(page, name)
        await clickConnectionMenu(page, connectionNode, '打开服务器监控…')
        dialog = monitorDialog(page)
        await expect(dialog).toBeVisible({ timeout: 20_000 })
        await expect(dialog.locator('.metrics-grid')).toBeVisible({ timeout: 30_000 })
        await dialog.getByRole('tab', { name: '变量' }).click()
        await expect(dialog).toContainText('monitor unavailable once')
        const variableAlert = dialog.locator('.el-alert').filter({ hasText: 'monitor unavailable once' })
        await variableAlert.getByRole('button', { name: '重试' }).click()
        await expect(variableAlert).toBeHidden({ timeout: 30_000 })
        await expect(
          dialog.locator('.el-table__row').filter({ hasText: dialect.knownVariable }).first(),
        ).toBeVisible({ timeout: 30_000 })

        await updateMonitorDataSource(request, dsId, { ...db, name }, {
          host: '127.0.0.1',
          port: 1,
          url: dialect.engine === 'SQLServer'
            ? 'jdbc:sqlserver://127.0.0.1:1;databaseName=master;encrypt=false;loginTimeout=2'
            : undefined,
        })
        const failedStatus = page.waitForResponse(response =>
          response.url().includes('/api/monitoring/status') && response.url().includes(`dataSourceId=${dsId}`),
        { timeout: 30_000 })
        await dialog.getByRole('button', { name: '刷新状态' }).click()
        const failedStatusResponse = await failedStatus
        const failedStatusBody = await failedStatusResponse.json() as { code?: number; message?: string }
        expect(failedStatusBody.code, '真实断线后的监控状态请求不能报告成功').not.toBe(200)
        const statusAlert = dialog.locator('.status-region .el-alert--error')
        await expect(statusAlert).toBeVisible({ timeout: 30_000 })

        await updateMonitorDataSource(request, dsId, { ...db, name })
        const recoveredStatus = page.waitForResponse(response =>
          response.url().includes('/api/monitoring/status') && response.url().includes(`dataSourceId=${dsId}`),
        )
        await statusAlert.getByRole('button', { name: '重试' }).click()
        const recoveredStatusBody = await (await recoveredStatus).json() as { code?: number; message?: string }
        expect(recoveredStatusBody.code, recoveredStatusBody.message).toBe(200)
        await expect(statusAlert).toBeHidden({ timeout: 30_000 })
        await expect(dialog.locator('.metrics-grid')).toBeVisible({ timeout: 30_000 })

        const sqliteOptionName = '演示：SQLite 示例库（内置）'
        await selectMonitorConnection(page, dialog, sqliteOptionName)
        await expect(dialog).toContainText('SQLite 是嵌入式数据库，不支持服务器进程、慢查询、变量监控和 Kill。')
        await expect(dialog.locator('.metrics-grid')).toHaveCount(0)
        await expect(dialog.getByRole('button', { name: 'Kill' })).toHaveCount(0)
        const switchedBackStatus = page.waitForRequest(req =>
          req.url().includes('/api/monitoring/status') && req.url().includes(`dataSourceId=${dsId}`),
        )
        await selectMonitorConnection(page, dialog, name)
        await switchedBackStatus
        await expect(dialog.locator('.metrics-grid')).toBeVisible({ timeout: 30_000 })
        let statusRequests = 0
        const statusListener = (req: { url(): string }) => {
          if (req.url().includes('/api/monitoring/status') && req.url().includes(`dataSourceId=${dsId}`)) statusRequests += 1
        }
        page.on('request', statusListener)
        try {
          await page.clock.install()
          await dialog.locator('.monitor-toolbar .el-select').last().click()
          await page.locator('.el-select-dropdown__item:visible').filter({ hasText: '每 5 秒' }).click()
          const beforeTimer = statusRequests
          await page.clock.runFor(5_100)
          await expect.poll(() => statusRequests, { timeout: 8_000 }).toBeGreaterThan(beforeTimer)
          await closeMonitorDialog(page)
          const afterClose = statusRequests
          await page.clock.runFor(6_000)
          expect(statusRequests).toBe(afterClose)
        } finally {
          page.off('request', statusListener)
        }
      } finally {
        await runToolCleanupLifo([
          { label: `delete server monitor data source ${dsId}`, run: () => cleanupDataSource(request, dsId, name) },
          { label: 'close server monitor dialog', run: () => closeMonitorDialog(page) },
        ])
      }
    })
  }

  // 这条用例深度依赖 MySQL 语义（SLEEP 的返回行、被中断时的
  // "Query execution was interrupted" 文案），所以显式钉在 MySQL/testdata 上。
  // 进程 ID 结束后可能被复用，禁止再向已经结束的旧 ID 发送 Kill。
  test('[MySQL] 长查询被 UI Kill，仅终止本轮进程且连接恢复', async ({ page, request }) => {
    test.setTimeout(150_000)
    const { dsId, name, db, runId } = await prepareConfiguredToolDataSource(
      request,
      'server-monitor-kill',
      requireMonitorConfig(MONITOR_DIALECTS.find(dialect => dialect.engine === 'MySQL')!),
    )
    const killMarker = `mdb_e2e_${runId}_server_monitor_kill`
    expect(killMarker).toMatch(/^mdb_e2e_[a-z0-9_]+_server_monitor_kill$/)
    let liveProcessId: string | undefined
    let longQuery: ReturnType<typeof apiExecuteSelect> | undefined
    let primaryError: unknown

    try {
      await page.setViewportSize({ width: 1600, height: 1100 })
      await page.addInitScript(() => {
        sessionStorage.setItem('session.localUnlocked', '1')
        localStorage.setItem('workbench.aiPanelCollapsed', 'true')
      })
      await page.goto(`/workspace?connectionId=${dsId}`)
      const connectionNode = await findConnectionNode(page, name)
      await clickConnectionMenu(page, connectionNode, '查看活动进程')
      const dialog = monitorDialog(page)
      await expect(dialog).toBeVisible({ timeout: 20_000 })

      longQuery = apiExecuteSelect(request, {
        dataSourceId: dsId,
        databaseName: db.databaseName,
        sql: `SELECT SLEEP(60) /* ${killMarker} */`,
        maxRows: 10,
      })
      const liveProcess = await waitForProcess(request, dsId, killMarker)
      liveProcessId = String(liveProcess.id)
      const liveRow = await refreshProcessUntilVisible(dialog, killMarker)
      const liveUiProcessId = await readProcessIdFromRow(liveRow)
      expect(liveUiProcessId).toBe(liveProcessId)

      await liveRow.getByRole('button', { name: 'Kill' }).click()
      const confirm = page.locator('.el-popper:visible').filter({ hasText: '确认终止此数据库进程？' })
      await expect(confirm).toBeVisible()
      const killRequestPromise = page.waitForRequest(request => (
        request.url().includes('/api/monitoring/kill-process') && request.method() === 'POST'
      ))
      await confirm.getByRole('button', { name: '确定' }).click()
      const killRequest = await killRequestPromise
      expect(new URL(killRequest.url()).searchParams.get('processId')).toBe(liveProcessId)
      await expect(page.locator('.el-message')).toContainText(`进程 ${liveProcessId} 已终止`)

      const interrupted = await longQuery
      expect(interrupted.success).toBe(false)
      expect(interrupted.message).toMatch(/Query execution was interrupted|Communications link failure|\b08S01\b/i)
      await waitForProcessGone(request, dsId, liveProcessId)
      await waitForProcessMarkerGone(request, dsId, killMarker)
      await expect(dialog.locator('.el-table__row').filter({ hasText: killMarker })).toHaveCount(0, { timeout: 30_000 })
      await assertMysqlProcessMarkerAbsent(request, dsId, db.databaseName, killMarker)
      await assertMysqlConnectionRecovered(request, dsId, db.databaseName)
      await expect(dialog.getByRole('button', { name: '刷新进程' })).toBeEnabled()
    } catch (error) {
      primaryError = error
    } finally {
      await runToolCleanupLifo([
        { label: `delete server monitor data source ${dsId}`, run: () => cleanupDataSource(request, dsId, name) },
        { label: 'close server monitor dialog', run: () => closeMonitorDialog(page) },
        {
          label: `kill owned MySQL process ${killMarker}`,
          run: async () => {
            await killOwnedMysqlProcess(request, dsId, liveProcessId, killMarker)
            if (longQuery) await longQuery.catch(() => undefined)
            await assertMysqlProcessMarkerAbsent(request, dsId, db.databaseName, killMarker)
          },
        },
      ], primaryError)
    }
  })

  // 上面那条 Kill 用例带了大量 MySQL 专属断言（SLEEP 返回值、
  // "Query execution was interrupted" 文案），不适合直接套到其他方言。
  // 这里为非 MySQL 方言补一条只覆盖 Kill 主路径的用例：
  // 起长查询 → 在 UI 进程列表里找到 → Kill → 确认真的消失。
  for (const dialect of MONITOR_DIALECTS.filter(d => d.engine !== 'MySQL' && d.longQuery)) {
    test(`[${dialect.dbType}] 真实长查询能在 UI 进程列表里被 Kill 掉`, async ({ page, request }) => {
      test.setTimeout(180_000)
      const prepared = await prepareConfiguredToolDataSource(
        request,
        'server-monitor-kill',
        requireMonitorConfig(dialect),
      )
      const { dsId, name, db, runId } = prepared

      try {
        await page.setViewportSize({ width: 1600, height: 1100 })
        await page.addInitScript(() => {
          sessionStorage.setItem('session.localUnlocked', '1')
          localStorage.setItem('workbench.aiPanelCollapsed', 'true')
        })
        await page.goto(`/workspace?connectionId=${dsId}`)
        const connectionNode = await findConnectionNode(page, name)
        await clickConnectionMenu(page, connectionNode, '查看活动进程')
        const dialog = monitorDialog(page)
        await expect(dialog).toBeVisible({ timeout: 20_000 })

        const killMarker = `mdb_e2e_${runId}_server_monitor_kill_${dialect.dbType.toLowerCase()}`
        // 故意不 await：这条查询要一直挂着，等 UI 把它 Kill 掉
        const longQuery = apiExecuteSelect(request, {
          dataSourceId: dsId,
          databaseName: dialect.execDatabase ?? db.databaseName,
          sql: dialect.longQuery!(killMarker),
          maxRows: 10,
        }).catch(error => ({ success: false, message: String(error) }))

        const liveProcess = await waitForProcess(request, dsId, killMarker, 40_000)
        const liveRow = await refreshProcessUntilVisible(dialog, killMarker)
        const liveUiProcessId = await readProcessIdFromRow(liveRow)
        expect(liveUiProcessId, 'UI 显示的进程 ID 必须与后端一致，否则 Kill 会打错目标')
          .toBe(String(liveProcess.id))

        await liveRow.getByRole('button', { name: 'Kill' }).click()
        const confirm = page.locator('.el-popper:visible').filter({ hasText: '确认终止此数据库进程？' })
        await expect(confirm).toBeVisible()
        const killRequestPromise = page.waitForRequest(req => (
          req.url().includes('/api/monitoring/kill-process') && req.method() === 'POST'
        ))
        await confirm.getByRole('button', { name: '确定' }).click()
        const killRequest = await killRequestPromise
        expect(new URL(killRequest.url()).searchParams.get('processId')).toBe(liveUiProcessId)

        // 必须断言"成功"提示，不能只断言 .el-message 可见：错误提示也是 .el-message，
        // 于是 Kill 明明返回 500 也算通过。PG 的 pg_terminate_backend(bigint) 找不到函数
        // 这个缺陷就是被这条弱断言藏住的——接口 500、查询照跑，测试却只在后面的
        // waitForProcessGone 才超时，失败原因指向"进程还在"，完全看不出是接口报错。
        const killMessage = page.locator('.el-message').first()
        await expect(killMessage).toBeVisible({ timeout: 30_000 })
        await expect(killMessage, 'Kill 必须给出成功提示；出现错误提示说明后端没杀掉')
          .not.toHaveClass(/el-message--error/)

        // Oracle SID 与 SQL Server session_id 都可能被连接池的新会话快速复用；
        // Kill 的正确终态是本轮唯一 SQL marker 消失，而不是数字 ID 永远不存在。
        if (dialect.dbType === 'Oracle' || dialect.dbType === 'SQLServer') {
          await waitForProcessMarkerGone(request, dsId, killMarker, 40_000)
        } else {
          await waitForProcessGone(request, dsId, liveUiProcessId, 40_000)
        }
        await expect(dialog.locator('.el-table__row').filter({ hasText: killMarker }))
          .toHaveCount(0, { timeout: 40_000 })
        await expect(dialog.getByRole('button', { name: '刷新进程' })).toBeEnabled()
        await longQuery
      } finally {
        await runToolCleanupLifo([
          { label: `delete server monitor data source ${dsId}`, run: () => cleanupDataSource(request, dsId, name) },
          { label: 'close server monitor dialog', run: () => closeMonitorDialog(page) },
        ])
      }
    })
  }
})
