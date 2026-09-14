import { expect, test, type Page } from '../fixtures/authenticated.fixture'
import {
  apiCreateDataSource,
  apiDeleteDataSource,
  apiGetDataSourceList,
} from '../helpers/api-helpers'
import {
  clickTreeNodeAndAssert,
  expandTreeNode,
  expectTreeContextMenuInvariant,
  openTreeContextMenu,
  type ObjectTreeNodeTarget,
} from '../helpers/object-tree-helpers'
import {
  buildIsolatedObjectFixturePlan,
  buildTestServerObjectTreeTargets,
  discoverTestServerObjectTreePath,
  type IsolatedFixturePlan,
  type TestServerConnection,
  type TestServerObjectTreePath,
} from '../helpers/test-server-object-tree'
import {
  loadTestServerInventory,
  matchesTestServerDataSourceIdentity,
  type TestServerInventoryEntry,
} from '../helpers/test-server-inventory'
import { selectDataSource } from '../helpers/ui-helpers'

type ResolvedConnection = TestServerConnection & {
  inventoryName: string
  temporary: boolean
}

type AuditRecord = {
  dbType: string
  inventoryName: string
  dataSourceId?: number
  temporary?: boolean
  status: 'PASS' | 'FAIL' | 'BLOCKED'
  stage: string
  path?: TestServerObjectTreePath
  nodes?: string[]
  attempts?: string[]
  message?: string
}

type RegisteredFixture = {
  connection: ResolvedConnection
  plan: IsolatedFixturePlan
  createStarted: boolean
}

// 真实连接可能包含运行时凭据；禁用所有失败媒体附件。
test.skip(!/^(1|true|yes|on)$/i.test(process.env.ENABLE_REAL_DB_TESTS?.trim() || ''), '真实 DB 测试需显式开启')
test.use({ trace: 'off', screenshot: 'off', video: 'off' })
test.describe.configure({ mode: 'serial' })

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

async function loadObjectTreeInventory(): Promise<TestServerInventoryEntry[]> {
  return loadTestServerInventory({ allowUnresolvedRuntimeReferences: true })
}

function hasUnresolvedRuntimeReference(entry: TestServerInventoryEntry): boolean {
  return [entry.password, entry.url, entry.properties]
    .some(value => typeof value === 'string' && /\$\{[A-Z_][A-Z0-9_]*\}/.test(value))
}

function statusBar(page: Page) {
  return page.locator('.statusbar .sb-left')
}

async function closeContextMenu(page: Page): Promise<void> {
  await page.keyboard.press('Escape')
  await expect(page.locator('.wb-context-menu:visible')).toHaveCount(0, { timeout: 10_000 })
}

async function exerciseNode(
  page: Page,
  target: ObjectTreeNodeTarget,
  assertLeftTerminal: () => Promise<void>,
): Promise<void> {
  await clickTreeNodeAndAssert(page, target, async () => {
    await assertLeftTerminal()
  }, 40_000)
  const menu = await openTreeContextMenu(page, target, 40_000)
  await expectTreeContextMenuInvariant(page, menu, [], 20_000)
  await closeContextMenu(page)
}

async function resolveConnections(
  request: Parameters<typeof apiGetDataSourceList>[0],
  entries: TestServerInventoryEntry[],
  runId: string,
): Promise<{ connections: ResolvedConnection[]; failures: AuditRecord[] }> {
  const existing = await apiGetDataSourceList(request)
  const connections: ResolvedConnection[] = []
  const failures: AuditRecord[] = []

  for (const entry of entries) {
    const exact = existing.filter(item => item.name === entry.name)
    if (exact.length > 1) {
      failures.push({
        dbType: entry.dbType,
        inventoryName: entry.name,
        status: 'BLOCKED',
        stage: 'resolve datasource',
        message: `平台存在 ${exact.length} 条同名正式连接，无法唯一定位`,
      })
      continue
    }
    if (exact.length === 1 && exact[0].id) {
      if (!matchesTestServerDataSourceIdentity(entry, exact[0], { includeName: true })) {
        failures.push({
          dbType: entry.dbType,
          inventoryName: entry.name,
          status: 'BLOCKED',
          stage: 'resolve datasource',
          message: '同名正式连接与严格清单的类型/主机/端口/数据库/连接配置不一致',
        })
        continue
      }
      connections.push({
        ...entry,
        id: exact[0].id,
        inventoryName: entry.name,
        temporary: false,
      })
      continue
    }

    if (hasUnresolvedRuntimeReference(entry)) {
      failures.push({
        dbType: entry.dbType,
        inventoryName: entry.name,
        status: 'BLOCKED',
        stage: 'create missing datasource',
        message: '平台连接缺失，且当前进程未注入该连接运行时凭据',
      })
      continue
    }

    const temporaryName = `${entry.name}-object-tree-${runId}`
    try {
      const id = await apiCreateDataSource(request, {
        name: temporaryName,
        dbType: entry.dbType,
        host: entry.host,
        port: entry.port,
        databaseName: entry.databaseName,
        username: entry.username,
        password: entry.password,
        url: entry.url,
        driverClass: entry.driverClass,
        properties: entry.properties,
      })
      connections.push({
        ...entry,
        id,
        name: temporaryName,
        inventoryName: entry.name,
        temporary: true,
      })
    } catch (error) {
      failures.push({
        dbType: entry.dbType,
        inventoryName: entry.name,
        status: 'BLOCKED',
        stage: 'create missing datasource',
        message: messageOf(error),
      })
    }
  }
  return { connections, failures }
}

async function waitForWorkbenchNetworkIdle(page: Page, timeout = 60_000): Promise<void> {
  await page.waitForLoadState('domcontentloaded', { timeout })
  await page.waitForLoadState('networkidle', { timeout })
}

async function verifyConnectionTree(
  page: Page,
  connection: ResolvedConnection,
  path: TestServerObjectTreePath,
): Promise<string[]> {
  const targets = buildTestServerObjectTreeTargets(connection.name, path)
  const exercised: string[] = []

  if (new URL(page.url()).pathname !== '/workspace') {
    await page.goto(`/workspace?connectionId=${connection.id}`)
    await waitForWorkbenchNetworkIdle(page)
  }
  const connectionSelect = page.locator('.sql-conn-select')
  if (!(await connectionSelect.isVisible())) {
    const queryTab = page.locator('.editor-tab-label.tab-mode-query, .editor-tab-label.tab-mode-script').first()
    if (!(await queryTab.isVisible())) {
      const newQueryButton = page.getByTestId('saved-query-new')
      if (!(await newQueryButton.isVisible())) {
        const sqlFilesDockButton = page.getByTestId('sql-files-dock-button')
        await expect(sqlFilesDockButton, '无查询标签页时必须能打开 SQL 文件面板').toBeVisible({ timeout: 40_000 })
        await sqlFilesDockButton.click()
      }
      await expect(newQueryButton, 'SQL 文件面板必须提供新建查询入口').toBeVisible({ timeout: 40_000 })
      await newQueryButton.click()
    }
    await expect(queryTab, '切换连接前必须存在查询标签页').toBeVisible({ timeout: 40_000 })
    // 标签横向滚动后可能位于左侧栏下方；这里只做用例准备，不用坐标点击。
    await queryTab.dispatchEvent('click', { bubbles: true, cancelable: true })
  }
  await expect(connectionSelect).toBeVisible({ timeout: 40_000 })
  if (!(await connectionSelect.textContent())?.includes(connection.name)) {
    await selectDataSource(page, connection.name, 40_000)
  }
  await expect(connectionSelect).toContainText(connection.name, { timeout: 40_000 })
  await waitForWorkbenchNetworkIdle(page)

  await exerciseNode(page, targets.connection, async () => {
    await expect(statusBar(page)).toContainText(connection.name)
  })
  exercised.push('connection:left+right')
  await expandTreeNode(page, targets.connection, 40_000)

  await exerciseNode(page, targets.database, async () => {
    await expect(statusBar(page)).toContainText(connection.name)
    await expect(statusBar(page)).toContainText(path.databaseName)
  })
  exercised.push('database:left+right')
  await expandTreeNode(page, targets.database, 40_000)

  if (targets.schema && path.schemaName) {
    await exerciseNode(page, targets.schema, async () => {
      await expect(statusBar(page)).toContainText(path.databaseName)
      await expect(statusBar(page)).toContainText(path.schemaName!)
    })
    exercised.push('schema:left+right')
    await expandTreeNode(page, targets.schema, 40_000)
  }

  await exerciseNode(page, targets.folder, async () => {
    await expect(statusBar(page)).toContainText(path.databaseName)
    if (path.schemaName) await expect(statusBar(page)).toContainText(path.schemaName)
  })
  exercised.push(`${path.folderKind}-folder:left+right`)
  await expandTreeNode(page, targets.folder, 40_000)

  await exerciseNode(page, targets.leaf, async () => {
    if (path.leafKind === 'collection') {
      await expect(page.locator('.monaco-editor .view-lines').first(), `${connection.dbType} collection 左键应写入绑定对象脚本`)
        .toContainText(path.leafName, { timeout: 40_000 })
    } else {
      const tab = page.locator('.sql-tab, .el-tabs__item').filter({ hasText: path.leafName }).last()
      await expect(tab, `${connection.dbType} 叶子左键应打开绑定对象的标签页`).toBeVisible({ timeout: 40_000 })
    }
    await waitForWorkbenchNetworkIdle(page)
  })
  exercised.push(`${path.leafKind}:left+right`)

  if (targets.meta && path.metaName) {
    await expandTreeNode(page, targets.leaf, 40_000)
    await exerciseNode(page, targets.meta, async () => {
      const key = path.leafKind === 'collection' ? 'indexes' : 'columns'
      const tab = page.locator('.sql-tab, .el-tabs__item')
        .filter({ hasText: `${path.leafName} · ${key}` })
        .last()
      await expect(tab, `${connection.dbType} meta 左键应打开元数据标签页`).toBeVisible({ timeout: 40_000 })
      await waitForWorkbenchNetworkIdle(page)
    })
    exercised.push('meta:left+right')
  }

  await waitForWorkbenchNetworkIdle(page)
  return exercised
}

test('22 条 test-server 正式连接逐一完成真实对象树左键与右键复验', async ({
  page,
  request,
  errorMonitor,
}, testInfo) => {
  test.setTimeout(2_100_000)
  const runId = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`
  const inventory = await loadObjectTreeInventory()
  // 清单在 4b57820 后增长到 23 条（新增 test-server-sqlserver）。用例不再硬编码条数：
  // 只要求覆盖清单一致性（数量与清单相同），标题里的 22 为历史描述，以清单为准。
  expect(inventory.length, '严格清单至少应包含历史 22 条数据库连接').toBeGreaterThanOrEqual(22)

  errorMonitor.allowRequestFailure(
    /\/api\/metadata\/sql-schema-context(?:\?|$)/,
    /(?:ERR_ABORTED|aborted|cancelled|canceled)/i,
  )
  errorMonitor.allow({
    kind: 'pageerror',
    url: /\/workspace\?connectionId=\d+$/,
    text: /^Could not find source file: '(inmemory:\/\/sql-tab-[^']+)'\.\s*(?:Error: Could not find source file: '\1'\.)?$/,
  })
  await page.addInitScript(() => {
    localStorage.setItem('workbench.aiPanelCollapsed', 'true')
    localStorage.setItem('workbench.outputPanelCollapsed', 'false')
  })

  const audit: AuditRecord[] = []
  const registeredFixtures: RegisteredFixture[] = []
  let resolvedConnections: ResolvedConnection[] = []

  try {
    const resolved = await resolveConnections(request, inventory, runId)
    resolvedConnections = resolved.connections
    audit.push(...resolved.failures)

    for (const connection of resolvedConnections) {
      const browserFailureOffset = errorMonitor.failures().length
      let stage = 'discover object path'
      let attempts: string[] = []
      try {
        let discovery = await discoverTestServerObjectTreePath(request, connection)
        attempts = discovery.attempts
        if (!discovery.path) {
          stage = 'authorize isolated fixture'
          const plan = buildIsolatedObjectFixturePlan(request, connection, `${runId}-${connection.id}`)
          const registered: RegisteredFixture = { connection, plan, createStarted: false }
          // 先登记 cleanup，再执行任何 CREATE，确保半成品也进入 finally。
          registeredFixtures.push(registered)
          registered.createStarted = true
          stage = 'create isolated fixture with two rows'
          await plan.create()
          stage = 'rediscover fixture through metadata API'
          discovery = await discoverTestServerObjectTreePath(request, connection, {
            preferredDatabase: plan.databaseName,
            preferredSchema: plan.schemaName,
          })
          attempts = [...attempts, ...discovery.attempts]
          if (!discovery.path) {
            throw new Error('临时对象已创建，但产品 metadata API 无法构造真实对象树路径')
          }
        }

        stage = 'exercise real browser tree events'
        const nodes = await verifyConnectionTree(page, connection, discovery.path)
        const browserFailures = errorMonitor.failures().slice(browserFailureOffset)
        if (browserFailures.length > 0) {
          throw new Error(browserFailures
            .map(event => `${event.kind}${event.status ? ` ${event.status}` : ''}: ${event.text} @ ${event.url || '当前页'}`)
            .join(' | '))
        }
        audit.push({
          dbType: connection.dbType,
          inventoryName: connection.inventoryName,
          dataSourceId: connection.id,
          temporary: connection.temporary,
          status: 'PASS',
          stage: 'complete',
          path: discovery.path,
          nodes,
          attempts,
        })
      } catch (error) {
        audit.push({
          dbType: connection.dbType,
          inventoryName: connection.inventoryName,
          dataSourceId: connection.id,
          temporary: connection.temporary,
          status: stage.includes('authorize') ? 'BLOCKED' : 'FAIL',
          stage,
          attempts,
          message: messageOf(error),
        })
      }
    }
  } finally {
    for (const registered of [...registeredFixtures].reverse()) {
      if (!registered.createStarted) continue
      try {
        await registered.plan.cleanup()
      } catch (error) {
        audit.push({
          dbType: registered.connection.dbType,
          inventoryName: registered.connection.inventoryName,
          dataSourceId: registered.connection.id,
          status: 'FAIL',
          stage: 'fixture cleanup execution',
          message: messageOf(error),
        })
      }
      try {
        await registered.plan.verifyRemoved()
      } catch (error) {
        audit.push({
          dbType: registered.connection.dbType,
          inventoryName: registered.connection.inventoryName,
          dataSourceId: registered.connection.id,
          status: 'FAIL',
          stage: 'fixture cleanup residue verification',
          message: messageOf(error),
        })
      }
    }

    for (const connection of [...resolvedConnections].reverse()) {
      if (!connection.temporary) continue
      try {
        await apiDeleteDataSource(request, connection.id)
      } catch (error) {
        audit.push({
          dbType: connection.dbType,
          inventoryName: connection.inventoryName,
          dataSourceId: connection.id,
          status: 'FAIL',
          stage: 'temporary datasource cleanup',
          message: messageOf(error),
        })
      }
    }

    try {
      const remaining = await apiGetDataSourceList(request)
      const temporaryIds = new Set(resolvedConnections.filter(item => item.temporary).map(item => item.id))
      const residualTemporary = remaining.filter(item => item.id && temporaryIds.has(item.id))
      if (residualTemporary.length > 0) {
        audit.push({
          dbType: 'ALL',
          inventoryName: 'strict inventory',
          status: 'FAIL',
          stage: 'final datasource cleanup verification',
          message: `${residualTemporary.length} 条本轮临时 datasource 仍残留`,
        })
      }
      const remainingNames = new Set(remaining.map(item => item.name))
      const missingFormal = inventory.map(item => item.name).filter(name => !remainingNames.has(name))
      if (missingFormal.length > 0) {
        audit.push({
          dbType: 'ALL',
          inventoryName: 'strict inventory',
          status: 'FAIL',
          stage: 'formal datasource preservation verification',
          message: `正式连接缺失: ${missingFormal.join(', ')}`,
        })
      }
    } catch (error) {
      audit.push({
        dbType: 'ALL',
        inventoryName: 'strict inventory',
        status: 'FAIL',
        stage: 'final datasource verification',
        message: messageOf(error),
      })
    }

    await testInfo.attach('test-server-object-tree-audit', {
      body: JSON.stringify(audit, null, 2),
      contentType: 'application/json',
    })
  }

  const primary = audit.filter(record => record.dbType !== 'ALL' && !record.stage.startsWith('fixture cleanup '))
  // 清单已增长到 23 条（4b57820 新增 SQLServer）；聚合结果数量与当前清单一致即可。
  expect(primary.length, '每条严格清单连接都必须有明确聚合结果').toBe(inventory.length)
  expect(primary.map(record => record.inventoryName).sort())
    .toEqual(inventory.map(entry => entry.name).sort())
  expect(audit.filter(record => record.status !== 'PASS'), '真实对象树复验、临时对象清理与正式连接保留必须全部通过')
    .toEqual([])
})
