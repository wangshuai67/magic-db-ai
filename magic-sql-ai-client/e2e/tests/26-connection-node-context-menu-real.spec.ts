import { expect, test, type Page } from '../fixtures/authenticated.fixture'
import type { APIRequestContext, APIResponse } from '@playwright/test'

/**
 * MySQL 连接节点右键菜单真实只读流程。
 *
 * 仅验证 datasource 1 的复制主机、刷新、断开后按需重新连接。远端 MySQL 只查询
 * testdata 与 information_schema；禁止创建/删除 datasource、库或对象。
 */

const TIMEOUT_LONG = 180_000
const TARGET_DATASOURCE_ID = 1
const EXPECTED_DATABASE = 'testdata'

type ApiEnvelope<T> = {
  code?: number
  message?: string
  data?: T
}

type DataSourceRecord = {
  id?: number
  name: string
  dbType: string
  host?: string
  port?: number
  databaseName?: string
}

type MetadataDatabase = string | {
  databaseName?: string
  name?: string
}

type SqlResult = {
  success: boolean
  message?: string
  data?: Array<Record<string, unknown>>
}

type CleanupAction = {
  label: string
  run: () => Promise<void>
}

interface PreparedConnection {
  dsId: number
  name: string
  host: string
  port: number
  dbType: 'MySQL'
  databaseName: typeof EXPECTED_DATABASE
}

test.use({ trace: 'off' })

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

async function readEnvelope<T>(response: APIResponse, operation: string): Promise<T> {
  const responseText = await response.text()
  let body: ApiEnvelope<T>
  try {
    body = JSON.parse(responseText) as ApiEnvelope<T>
  } catch {
    throw new Error(`${operation}失败：HTTP ${response.status()}，响应不是 JSON`)
  }
  if (!response.ok() || body.code !== 200) {
    throw new Error(`${operation}失败：HTTP ${response.status()}，code=${body.code ?? 'null'}，message=${body.message || '无'}`)
  }
  return body.data as T
}

async function listDataSources(request: APIRequestContext): Promise<DataSourceRecord[]> {
  return readEnvelope<DataSourceRecord[]>(
    await request.get('/api/datasource/list', { timeout: 30_000 }),
    '读取 datasource 列表',
  )
}

async function runCleanupLifo(actions: CleanupAction[]): Promise<void> {
  const failures: string[] = []
  for (const action of [...actions].reverse()) {
    try {
      await action.run()
    } catch (error) {
      failures.push(`${action.label}: ${messageOf(error)}`)
    }
  }
  expect(failures, 'finally LIFO 清理必须全部成功').toEqual([])
}

async function prepareConnection(request: APIRequestContext): Promise<PreparedConnection> {
  const matches = (await listDataSources(request)).filter(item => item.id === TARGET_DATASOURCE_ID)
  expect(matches, `必须唯一命中 datasource ${TARGET_DATASOURCE_ID}`).toHaveLength(1)

  const datasource = matches[0]
  expect(datasource.dbType.toUpperCase(), 'datasource 1 必须是 MySQL').toBe('MYSQL')
  expect(datasource.databaseName, 'datasource 1 必须指向 testdata').toBe(EXPECTED_DATABASE)
  if (!datasource.name || !datasource.host || !Number.isInteger(datasource.port) || Number(datasource.port) <= 0) {
    throw new Error('datasource 1 缺少有效的 name、host 或 port')
  }

  return {
    dsId: TARGET_DATASOURCE_ID,
    name: datasource.name,
    host: datasource.host,
    port: Number(datasource.port),
    dbType: 'MySQL',
    databaseName: EXPECTED_DATABASE,
  }
}

function metadataDatabaseName(item: MetadataDatabase): string | undefined {
  return typeof item === 'string' ? item : item.databaseName || item.name
}

async function verifyMysqlReadScope(
  request: APIRequestContext,
  conn: PreparedConnection,
): Promise<void> {
  const exactDatasource = (await listDataSources(request)).filter(item => (
    item.id === conn.dsId && item.name === conn.name
  ))
  expect(exactDatasource).toHaveLength(1)
  expect(exactDatasource[0]).toMatchObject({
    dbType: 'MYSQL',
    host: conn.host,
    port: conn.port,
    databaseName: EXPECTED_DATABASE,
  })

  const sqlResult = await readEnvelope<SqlResult>(await request.post('/api/sql/execute/select', {
    data: {
      dataSourceId: conn.dsId,
      databaseName: EXPECTED_DATABASE,
      sql: `SELECT COUNT(*) AS schema_count FROM information_schema.schemata WHERE schema_name = '${EXPECTED_DATABASE}'`,
      maxRows: 1,
    },
    timeout: 60_000,
  }), '通过 information_schema 核验 testdata')
  if (!sqlResult.success) throw new Error(`information_schema 核验失败：${sqlResult.message || '未知错误'}`)
  const schemaCount = Number(sqlResult.data?.[0]?.schema_count ?? sqlResult.data?.[0]?.SCHEMA_COUNT ?? -1)
  expect(schemaCount, 'information_schema 必须精确命中 testdata').toBe(1)

  const metadata = await readEnvelope<MetadataDatabase[]>(
    await request.get(`/api/metadata/databases?dataSourceId=${conn.dsId}`, { timeout: 60_000 }),
    '通过 metadata 核验 testdata',
  )
  expect(metadata.map(metadataDatabaseName)).toContain(EXPECTED_DATABASE)
}

async function findConnectionNode(page: Page, connName: string) {
  const exactName = new RegExp(`^${escapeRegExp(connName)}$`)
  const label = page
    .locator('.left-panel .tree-label, .left-panel .el-tree-node__label')
    .filter({ hasText: exactName })
    .first()
  await expect(label).toBeVisible({ timeout: 30_000 })
  return label.locator('xpath=ancestor::div[contains(concat(" ", normalize-space(@class), " "), " el-tree-node ")][1]')
}

async function openConnectionContextMenu(page: Page, connName: string) {
  const node = await findConnectionNode(page, connName)
  await node.locator('> .el-tree-node__content').click({ button: 'right' })
  const menu = page.locator('.wb-context-menu').first()
  await expect(menu).toBeVisible({ timeout: 5_000 })
  return menu
}

async function clickMenuItem(page: Page, label: string) {
  const exactLabel = new RegExp(`^${escapeRegExp(label)}$`)
  const labelNode = page.locator('.wb-context-menu .ctx-item-label').filter({ hasText: exactLabel }).first()
  const item = labelNode.locator('xpath=ancestor::div[contains(concat(" ", normalize-space(@class), " "), " ctx-item ")][1]')
  await expect(item).toBeVisible({ timeout: 5_000 })
  await item.click()
}

function isDatabaseMetadataResponse(response: APIResponse, dsId: number): boolean {
  const url = new URL(response.url())
  return response.request().method() === 'GET'
    && url.pathname.endsWith('/api/metadata/databases')
    && url.searchParams.get('dataSourceId') === String(dsId)
}

async function triggerAndVerifyMetadataReload(
  page: Page,
  conn: PreparedConnection,
  trigger: () => Promise<void>,
): Promise<void> {
  // 必须先注册精确响应监听，再触发展开/刷新；否则快速返回会导致 waitForResponse 永久错过。
  const metadataResponsePromise = page.waitForResponse(
    response => isDatabaseMetadataResponse(response, conn.dsId),
    { timeout: 30_000 },
  )
  await trigger()
  const metadataResponse = await metadataResponsePromise
  const metadata = await readEnvelope<MetadataDatabase[]>(metadataResponse, '核验 UI 元数据重载')
  expect(metadata.map(metadataDatabaseName)).toContain(EXPECTED_DATABASE)
}

async function expectExpandedTestdataNode(page: Page, conn: PreparedConnection): Promise<void> {
  const node = await findConnectionNode(page, conn.name)
  await expect(node.locator('.el-tree-node__expand-icon').first()).toHaveClass(/expanded/)
  const exactDatabase = new RegExp(`^${EXPECTED_DATABASE}$`)
  await expect(node.locator('.tree-label, .el-tree-node__label').filter({ hasText: exactDatabase }).first()).toBeVisible()
  await expect(node.locator('.conn-dot')).toHaveClass(/is-online/)
}

async function openPreparedWorkbench(
  page: Page,
  conn: PreparedConnection,
  cleanupActions: CleanupAction[],
  expectExistingDatabaseNode = true,
): Promise<void> {
  await page.goto(`/workspace?connectionId=${conn.dsId}`)
  await expect(page.locator('.sql-conn-select')).toContainText(conn.name, { timeout: 30_000 })

  // 先完成同源导航与本地认证，再登记清理导航。禁止进入 about:blank，避免 init script
  // 访问其不透明 origin 的 sessionStorage 时被全局 page-error gate 捕获。
  cleanupActions.push({
    label: `离开本轮 datasource 工作台 ${conn.name}`,
    run: async () => {
      if (!page.isClosed()) await page.goto('/connections', { waitUntil: 'domcontentloaded' })
    },
  })

  const node = await findConnectionNode(page, conn.name)
  if (!expectExistingDatabaseNode) return

  const arrow = node.locator('.el-tree-node__expand-icon').first()
  if (!(await arrow.getAttribute('class'))?.includes('expanded')) await arrow.click()

  const exactDatabase = new RegExp(`^${EXPECTED_DATABASE}$`)
  await expect(node.locator('.tree-label, .el-tree-node__label').filter({ hasText: exactDatabase }).first()).toBeVisible({
    timeout: 30_000,
  })
}

test.describe('MySQL 连接节点右键菜单真实只读流程', () => {
  test.describe.configure({ mode: 'serial', retries: 0 })

  test('复制主机：仅复制 datasource 1 的 MySQL 主机', async ({ page, request, context }) => {
    test.setTimeout(TIMEOUT_LONG)
    const cleanupActions: CleanupAction[] = []

    try {
      const conn = await prepareConnection(request)
      await verifyMysqlReadScope(request, conn)
      await context.grantPermissions(['clipboard-read', 'clipboard-write'])
      await openPreparedWorkbench(page, conn, cleanupActions, false)

      await openConnectionContextMenu(page, conn.name)
      await clickMenuItem(page, '复制主机')
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(conn.host)
    } finally {
      await runCleanupLifo(cleanupActions)
    }
  })

  test('断开连接后重新展开：折叠离线并按需重连 testdata', async ({ page, request }) => {
    test.setTimeout(TIMEOUT_LONG)
    const cleanupActions: CleanupAction[] = []

    try {
      const conn = await prepareConnection(request)
      await verifyMysqlReadScope(request, conn)
      await openPreparedWorkbench(page, conn, cleanupActions)

      await openConnectionContextMenu(page, conn.name)
      await clickMenuItem(page, '断开连接')
      await expect(page.locator('.el-message')).toContainText('已断开连接', { timeout: 5_000 })

      const disconnectedNode = await findConnectionNode(page, conn.name)
      await expect(disconnectedNode.locator('.el-tree-node__expand-icon').first()).not.toHaveClass(/expanded/)
      await expect(disconnectedNode.locator('.conn-dot')).not.toHaveClass(/is-online/)
      await expect(disconnectedNode.locator('.tree-label, .el-tree-node__label').filter({ hasText: /^testdata$/ })).toHaveCount(0)

      const reconnectArrow = disconnectedNode.locator('.el-tree-node__expand-icon').first()
      await triggerAndVerifyMetadataReload(page, conn, () => reconnectArrow.click())
      await expectExpandedTestdataNode(page, conn)
    } finally {
      await runCleanupLifo(cleanupActions)
    }
  })

  test('刷新连接节点：真实重载 datasource 1 的 MySQL 元数据', async ({ page, request }) => {
    test.setTimeout(TIMEOUT_LONG)
    const cleanupActions: CleanupAction[] = []

    try {
      const conn = await prepareConnection(request)
      await verifyMysqlReadScope(request, conn)
      await openPreparedWorkbench(page, conn, cleanupActions)

      await openConnectionContextMenu(page, conn.name)
      await triggerAndVerifyMetadataReload(page, conn, () => clickMenuItem(page, '刷新'))
      await expectExpandedTestdataNode(page, conn)
    } finally {
      await runCleanupLifo(cleanupActions)
    }
  })
})
