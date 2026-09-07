import type { APIRequestContext } from '@playwright/test'
import { expect, test, type Page } from '../fixtures/authenticated.fixture'
import {
  apiEvictMetadataCache,
  apiExecuteSelect,
  apiExecuteSql,
  apiGetDataSourceList,
  apiGetFunctions,
  apiGetProcedures,
  apiGetTableDetail,
  apiGetTables,
  apiGetTriggers,
  apiGetViews,
  type SqlResult,
} from '../helpers/api-helpers'
import {
  clickContextMenuPath,
  clickTreeNodeAndAssert,
  expandTreeNode,
  expectTreeContextMenuInvariant,
  openTreeContextMenu,
  treeNode,
  type ObjectTreeNodeTarget,
} from '../helpers/object-tree-helpers'
import {
  findWritablePersistedDataSource,
  loadTestServerInventory,
} from '../helpers/test-server-inventory'

const API_BASE_URL = process.env.TEST_BASE_URL || 'http://localhost:18080'
const WRITABLE_INVENTORY_NAME = 'test-server-percona'
let DATA_SOURCE_ID = 0
let DATABASE_NAME = ''

type CleanupAction = { label: string; run: () => Promise<void> }
type TableDetail = {
  tableName: string
  indices?: Array<{ indexName: string; unique: boolean; columnNames: string[] }>
  foreignKeys?: Array<{ constraintName: string; columnName: string; referencedTableName: string }>
  triggers?: Array<{ triggerName: string; timing: string; event: string }>
}
type PartitionInfo = { partitionName: string; method: string | null; subpartitions: unknown[] }
type WorkbenchSqlRequest = {
  dataSourceId?: number
  databaseName?: string
  sql?: string
  executionId?: string
}
type ApiEnvelope<T> = { code?: number; message?: string; data?: T }
type SqlCancelResult = {
  executionId: string
  status: string
  found: boolean
  cancelRequested: boolean
}
type SqlHistoryRecord = {
  dataSourceId: number
  databaseName?: string
  sqlContent: string
  status: number
}
type SqlHistoryPage = {
  records: SqlHistoryRecord[]
  total: number
  page: number
  pageSize: number
}

// 此 spec 只复用已持久化的 datasource；禁止失败附件持久化连接响应。
test.skip(!/^(1|true|yes|on)$/i.test(process.env.ENABLE_REAL_DB_TESTS?.trim() || ''), '真实 DB 测试需显式开启')
test.use({ trace: 'off', screenshot: 'off', video: 'off' })
test.describe.configure({ mode: 'serial' })

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function createRunId(): string {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`.toLowerCase()
}

function quoteIdentifier(value: string): string {
  if (!/^mdb_e2e_[a-z0-9_]+$/.test(value)) {
    throw new Error(`拒绝使用非本轮隔离对象名: ${value}`)
  }
  return `\`${value}\``
}

function assertWriteSqlScoped(sql: string, prefix: string): void {
  const normalized = sql.trim().toUpperCase()
  if (normalized.includes('DROP DATABASE')) throw new Error('测试禁止执行 DROP DATABASE')
  if (!sql.includes(prefix)) throw new Error(`写 SQL 未携带本轮唯一前缀 ${prefix}`)
}

function assertSuccessful(result: SqlResult, operation: string): SqlResult {
  if (!result?.success) throw new Error(`${operation}失败: ${result?.message || '未知错误'}`)
  return result
}

function firstNumber(result: SqlResult): number {
  const row = result.data?.[0]
  const value = row ? Object.values(row)[0] : undefined
  const parsed = Number(value)
  if (!Number.isFinite(parsed)) throw new Error(`查询未返回数字: ${String(value)}`)
  return parsed
}

async function apiData<T>(request: APIRequestContext, path: string, operation: string): Promise<T> {
  const response = await request.get(`${API_BASE_URL}${path}`, { timeout: 60_000 })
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

async function executeWrite(
  request: APIRequestContext,
  sql: string,
  prefix: string,
): Promise<SqlResult> {
  assertWriteSqlScoped(sql, prefix)
  return assertSuccessful(await apiExecuteSql(request, {
    dataSourceId: DATA_SOURCE_ID,
    databaseName: DATABASE_NAME,
    sql,
  }), sql)
}

async function query(request: APIRequestContext, sql: string): Promise<SqlResult> {
  return assertSuccessful(await apiExecuteSelect(request, {
    dataSourceId: DATA_SOURCE_ID,
    databaseName: DATABASE_NAME,
    sql,
  }), sql)
}

async function waitForCondition(
  probe: () => Promise<boolean>,
  description: string,
  timeout = 30_000,
): Promise<void> {
  const deadline = Date.now() + timeout
  let lastError: unknown
  while (Date.now() <= deadline) {
    try {
      if (await probe()) return
      lastError = undefined
    } catch (error) {
      lastError = error
    }
    await new Promise(resolve => setTimeout(resolve, 500))
  }
  throw new Error(`等待超时: ${description}${lastError ? ` (${messageOf(lastError)})` : ''}`)
}

function isWorkbenchExecuteRequest(candidate: { url: () => string; method: () => string }): boolean {
  const pathname = new URL(candidate.url()).pathname
  return candidate.method() === 'POST'
    && (pathname === '/api/sql/execute' || pathname === '/api/sql/execute/select')
}

async function setEditorSql(page: Page, sql: string): Promise<void> {
  const updated = await page.evaluate((value) => {
    const editors = (window as any).monaco?.editor?.getEditors?.() || []
    const editor = editors.find((candidate: any) => candidate.getDomNode?.()?.offsetParent !== null) || editors[0]
    if (!editor) return false
    editor.setValue(value)
    editor.focus()
    return true
  }, sql)
  if (!updated) {
    const editorHost = page.locator('.sql-monaco-host:visible').first()
    await editorHost.click()
    await page.keyboard.press('Control+A')
    await page.keyboard.type(sql)
  }
  await page.waitForTimeout(200)
}

function assertWorkbenchSqlRequest(payload: WorkbenchSqlRequest, sql: string): void {
  expect(payload.dataSourceId).toBe(DATA_SOURCE_ID)
  expect(payload.databaseName).toBe(DATABASE_NAME)
  expect(payload.sql).toBe(sql)
}

async function runWorkbenchSql(page: Page, sql: string): Promise<SqlResult> {
  await setEditorSql(page, sql)
  const responsePromise = page.waitForResponse(
    response => isWorkbenchExecuteRequest(response.request()),
    { timeout: 60_000 },
  )
  await page.locator('.sql-action-btn.sql-ico-run').first().click()
  const response = await responsePromise
  const requestPayload = response.request().postDataJSON() as WorkbenchSqlRequest
  assertWorkbenchSqlRequest(requestPayload, sql)
  expect(response.status()).toBe(200)
  const body = await response.json() as ApiEnvelope<SqlResult>
  expect(body.code, body.message).toBe(200)
  return assertSuccessful(body.data as SqlResult, `工作台执行 ${sql}`)
}

function dataTabActionGroups(page: Page) {
  return page.locator('.data-tab:visible .result-data-toolbar .result-actionbar .result-action-group')
}

async function enterDataTabEditMode(page: Page): Promise<void> {
  const editButton = dataTabActionGroups(page).nth(3).locator('button').nth(0)
  await expect(editButton).toBeEnabled({ timeout: 20_000 })
  if (!(await editButton.getAttribute('class'))?.includes('is-active')) await editButton.click()
  await expect(editButton).toHaveClass(/is-active/)
}

async function editDataTabCell(page: Page, rowIndex: number, column: string, value: string): Promise<void> {
  const cell = page.locator(`.data-tab:visible .ag-row[row-index="${rowIndex}"] .ag-cell[col-id="${column}"]`).first()
  await expect(cell).toBeVisible({ timeout: 20_000 })
  await cell.dblclick()
  const editor = cell.locator('input').first()
  await expect(editor).toBeVisible({ timeout: 10_000 })
  await editor.fill(value)
  await editor.press('Enter')
  await expect(cell).toHaveText(value)
}

async function dataTabRowIndexByMarker(page: Page, marker: string): Promise<number> {
  const cell = page.locator('.data-tab:visible .ag-cell[col-id="marker"]').filter({ hasText: marker }).first()
  await expect(cell).toHaveText(marker, { timeout: 30_000 })
  const rowIndex = await cell.locator('xpath=ancestor::*[@role="row"][1]').getAttribute('row-index')
  const parsed = Number(rowIndex)
  if (!Number.isInteger(parsed) || parsed < 0) throw new Error(`无法定位 DataTab marker 行: ${marker}`)
  return parsed
}

async function commitDataTabChanges(
  page: Page,
  verb: 'INSERT' | 'UPDATE' | 'DELETE',
  expectedSqlFragments: string[],
): Promise<string> {
  const commitButton = dataTabActionGroups(page).nth(4).locator('button').nth(2)
  await expect(commitButton).toBeEnabled({ timeout: 20_000 })
  await commitButton.click()

  const confirmBox = page.locator('.commit-confirm-box')
  await expect(confirmBox).toBeVisible({ timeout: 20_000 })
  const previewSql = (await confirmBox.locator('.commit-sql-code').textContent()) || ''
  expect(previewSql.trim().toUpperCase().startsWith(verb)).toBe(true)
  for (const fragment of expectedSqlFragments) expect(previewSql).toContain(fragment)

  const responsePromise = page.waitForResponse(response => {
    const request = response.request()
    return request.method() === 'POST' && new URL(response.url()).pathname === '/api/sql/execute'
  }, { timeout: 60_000 })
  await confirmBox.locator('.el-message-box__btns button.el-button--primary').click()
  const response = await responsePromise
  const requestPayload = response.request().postDataJSON() as WorkbenchSqlRequest
  expect(requestPayload.dataSourceId).toBe(DATA_SOURCE_ID)
  expect(requestPayload.databaseName).toBe(DATABASE_NAME)
  expect(requestPayload.sql).toBe(previewSql)
  expect(requestPayload.sql?.trim().toUpperCase().startsWith(verb)).toBe(true)
  for (const fragment of expectedSqlFragments) expect(requestPayload.sql).toContain(fragment)
  expect(response.status()).toBe(200)
  const body = await response.json() as ApiEnvelope<SqlResult>
  expect(body.code, body.message).toBe(200)
  assertSuccessful(body.data as SqlResult, `DataTab ${verb}`)
  await expect(page.locator('.el-message--success').filter({ hasText: '提交成功' }).last())
    .toBeVisible({ timeout: 20_000 })
  return requestPayload.sql as string
}

async function refreshMetadata(request: APIRequestContext): Promise<void> {
  await apiEvictMetadataCache(request, DATA_SOURCE_ID)
}

async function expectListed(
  request: APIRequestContext,
  loader: () => Promise<string[]>,
  objectName: string,
  present: boolean,
): Promise<void> {
  await refreshMetadata(request)
  await waitForCondition(async () => (await loader()).includes(objectName) === present,
    `${objectName} 应${present ? '出现于' : '消失于'} metadata`)
}

function scopedTarget(
  connectionName: string,
  type: ObjectTreeNodeTarget['type'],
  name: string | RegExp,
  parents: Array<{ type: ObjectTreeNodeTarget['type']; name: string | RegExp }>,
  extra: Pick<ObjectTreeNodeTarget, 'objectKind' | 'folderKind'> = {},
): ObjectTreeNodeTarget {
  return {
    type,
    name,
    parentNames: parents.map(parent => parent.name),
    parentTypes: parents.map(parent => parent.type),
    ...extra,
  }
}

async function closeContextMenu(page: Page): Promise<void> {
  await page.keyboard.press('Escape')
  await expect(page.locator('.wb-context-menu:visible')).toHaveCount(0)
}

async function verifyMenu(page: Page, target: ObjectTreeNodeTarget, labels: string[]): Promise<void> {
  const menu = await openTreeContextMenu(page, target, 40_000)
  await expectTreeContextMenuInvariant(page, menu, labels, 20_000)
  await closeContextMenu(page)
}

async function loadMoreTablesUntilVisible(
  page: Page,
  tableParents: Array<{ type: ObjectTreeNodeTarget['type']; name: string | RegExp }>,
  targets: ObjectTreeNodeTarget[],
): Promise<void> {
  for (let batch = 0; batch < 10; batch += 1) {
    if ((await Promise.all(targets.map(target => treeNode(page, target).count()))).every(count => count > 0)) return
    const loadMore = scopedTarget('', 'loadMore', /^加载更多…/, tableParents)
    if (await treeNode(page, loadMore).count() === 0) break
    await clickTreeNodeAndAssert(page, loadMore, undefined, 20_000)
  }
  for (const target of targets) {
    await expect(treeNode(page, target), `加载全部表批次后仍缺少 ${String(target.name)}`)
      .toBeVisible({ timeout: 20_000 })
  }
}

async function refreshWorkbenchTree(page: Page): Promise<void> {
  await page.locator('.nav-refresh-connection').click()
  await expect(page.locator('.el-message--success').filter({ hasText: '对象树已刷新' }).last())
    .toBeVisible({ timeout: 30_000 })
}

test('MySQL 对象从 catalog 到 metadata、对象树、DDL、执行及删除均真实闭环', async ({
  page,
  request,
  errorMonitor,
}, testInfo) => {
  test.setTimeout(420_000)
  const runId = createRunId()
  const prefix = `mdb_e2e_${runId}`
  const names = {
    parent: `${prefix}_parent`,
    child: `${prefix}_child`,
    partitioned: `${prefix}_part`,
    view: `${prefix}_view`,
    function: `${prefix}_fn`,
    procedure: `${prefix}_proc`,
    trigger: `${prefix}_trg`,
    index: `${prefix}_idx`,
    foreignKey: `${prefix}_fk`,
    partition0: `${prefix}_p0`,
    partitionMax: `${prefix}_pmax`,
    rowMarker: `${prefix}_row`,
    cancelMarker: `${prefix}_cancel`,
    historyMarker: `${prefix}_history`,
    crudInsertMarker: `${prefix}_crud_insert`,
    crudUpdateMarker: `${prefix}_crud_update`,
  }
  const q = Object.fromEntries(
    Object.entries(names).map(([key, value]) => [key, quoteIdentifier(value)]),
  ) as Record<keyof typeof names, string>
  const cleanup: CleanupAction[] = []
  const cleanupFailures: string[] = []
  const audit: Array<Record<string, unknown>> = []
  let dataSourceResolved = false
  let functionAvailable = true
  let triggerAvailable = true

  const registerCleanup = (label: string, sql: string) => {
    assertWriteSqlScoped(sql, prefix)
    cleanup.push({
      label,
      run: async () => { await executeWrite(request, sql, prefix) },
    })
  }
  const createWithCleanup = async (label: string, createSql: string, cleanupSql: string) => {
    // cleanup 必须先登记；CREATE 半途失败也会进入 finally 的 LIFO 清理。
    registerCleanup(label, cleanupSql)
    await executeWrite(request, createSql, prefix)
  }

  errorMonitor.allowRequestFailure(
    /\/api\/metadata\/sql-schema-context(?:\?|$)/,
    /(?:ERR_ABORTED|aborted|cancelled|canceled)/i,
  )
  errorMonitor.allowRequestFailure(
    /\/api\/sql\/execute(?:\/select)?(?:\?|$)/,
    /(?:ERR_ABORTED|aborted|cancelled|canceled)/i,
  )
  errorMonitor.allowRequestFailure(
    /\/api\/ai\/inline-complete(?:\?|$)/,
    /(?:ERR_ABORTED|aborted|cancelled|canceled)/i,
  )
  await page.addInitScript(() => {
    localStorage.setItem('workbench.aiPanelCollapsed', 'true')
    localStorage.setItem('workbench.outputPanelCollapsed', 'false')
  })

  try {
    const [inventory, dataSources] = await Promise.all([
      loadTestServerInventory(),
      apiGetDataSourceList(request),
    ])
    const dataSource = findWritablePersistedDataSource(inventory, dataSources, {
      name: WRITABLE_INVENTORY_NAME,
    })
    if (!dataSource?.id) {
      test.skip(true, `RUNTIME BLOCKED：没有与严格清单 ${WRITABLE_INVENTORY_NAME} 完整匹配的持久化可写数据源`)
      return
    }
    DATA_SOURCE_ID = dataSource.id
    DATABASE_NAME = dataSource.databaseName
    dataSourceResolved = true
    const connectionName = dataSource.name

    await test.step('创建全部隔离对象并验证 catalog', async () => {
      await createWithCleanup(
        'parent table',
        `CREATE TABLE ${q.parent} (id INT PRIMARY KEY, marker VARCHAR(96) NOT NULL, touched INT NOT NULL DEFAULT 0) ENGINE=InnoDB`,
        `DROP TABLE IF EXISTS ${q.parent}`,
      )
      await createWithCleanup(
        'child table',
        `CREATE TABLE ${q.child} (id INT PRIMARY KEY, parent_id INT NOT NULL, marker VARCHAR(96) NOT NULL, CONSTRAINT ${q.foreignKey} FOREIGN KEY (parent_id) REFERENCES ${q.parent}(id), UNIQUE INDEX ${q.index} (marker)) ENGINE=InnoDB`,
        `DROP TABLE IF EXISTS ${q.child}`,
      )
      await createWithCleanup(
        'partitioned table',
        `CREATE TABLE ${q.partitioned} (id INT NOT NULL, marker VARCHAR(96) NOT NULL, PRIMARY KEY (id)) ENGINE=InnoDB PARTITION BY RANGE (id) (PARTITION ${q.partition0} VALUES LESS THAN (10), PARTITION ${q.partitionMax} VALUES LESS THAN MAXVALUE)`,
        `DROP TABLE IF EXISTS ${q.partitioned}`,
      )
      await createWithCleanup(
        'view',
        `CREATE VIEW ${q.view} AS SELECT id, marker, touched FROM ${q.parent}`,
        `DROP VIEW IF EXISTS ${q.view}`,
      )
      try {
        await createWithCleanup(
          'function',
          `CREATE FUNCTION ${q.function}(value_in INT) RETURNS INT DETERMINISTIC RETURN value_in + 1`,
          `DROP FUNCTION IF EXISTS ${q.function}`,
        )
      } catch (error) {
        const message = messageOf(error)
        if (!/SUPER privilege|log_bin_trust_function_creators/i.test(message)) throw error
        functionAvailable = false
        const blocker = 'FUNCTION_CREATE_REQUIRES_SERVER_PRIVILEGE_WITH_BINARY_LOGGING'
        testInfo.annotations.push({ type: 'BLOCKED/ENVIRONMENT', description: blocker })
        audit.push({ objectKind: 'function', status: 'BLOCKED', stage: 'create', blocker })
      }
      await createWithCleanup(
        'procedure',
        `CREATE PROCEDURE ${q.procedure}(IN value_in INT) SELECT value_in AS procedure_value`,
        `DROP PROCEDURE IF EXISTS ${q.procedure}`,
      )
      try {
        await createWithCleanup(
          'trigger',
          `CREATE TRIGGER ${q.trigger} BEFORE INSERT ON ${q.parent} FOR EACH ROW SET NEW.touched = COALESCE(NEW.touched, 0) + 1`,
          `DROP TRIGGER IF EXISTS ${q.trigger}`,
        )
      } catch (error) {
        const message = messageOf(error)
        if (!/SUPER privilege|log_bin_trust_function_creators/i.test(message)) throw error
        triggerAvailable = false
        const blocker = 'TRIGGER_CREATE_REQUIRES_SERVER_PRIVILEGE_WITH_BINARY_LOGGING'
        testInfo.annotations.push({ type: 'BLOCKED/ENVIRONMENT', description: blocker })
        audit.push({ objectKind: 'trigger', status: 'BLOCKED', stage: 'create', blocker })
      }

      expect(firstNumber(await query(request,
        `SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='${DATABASE_NAME}' AND table_name IN ('${names.parent}','${names.child}','${names.partitioned}','${names.view}')`)))
        .toBe(4)
      expect(firstNumber(await query(request,
        `SELECT COUNT(*) FROM information_schema.routines WHERE routine_schema='${DATABASE_NAME}' AND routine_name IN ('${names.function}','${names.procedure}')`)))
        .toBe(functionAvailable ? 2 : 1)
      expect(firstNumber(await query(request,
        `SELECT COUNT(*) FROM information_schema.triggers WHERE trigger_schema='${DATABASE_NAME}' AND trigger_name='${names.trigger}'`)))
        .toBe(triggerAvailable ? 1 : 0)
      expect(firstNumber(await query(request,
        `SELECT COUNT(DISTINCT partition_name) FROM information_schema.partitions WHERE table_schema='${DATABASE_NAME}' AND table_name='${names.partitioned}' AND partition_name IN ('${names.partition0}','${names.partitionMax}')`)))
        .toBe(2)
    })

    await test.step('metadata 精确返回可创建对象及其索引、外键和分区', async () => {
      await refreshMetadata(request)
      const [tables, views, functions, procedures, triggers, parentDetail, childDetail, partitions] = await Promise.all([
        apiGetTables(request, DATA_SOURCE_ID, DATABASE_NAME),
        apiGetViews(request, DATA_SOURCE_ID, DATABASE_NAME),
        apiGetFunctions(request, DATA_SOURCE_ID, DATABASE_NAME),
        apiGetProcedures(request, DATA_SOURCE_ID, DATABASE_NAME),
        apiGetTriggers(request, DATA_SOURCE_ID, DATABASE_NAME),
        apiGetTableDetail(request, DATA_SOURCE_ID, names.parent, DATABASE_NAME) as Promise<TableDetail>,
        apiGetTableDetail(request, DATA_SOURCE_ID, names.child, DATABASE_NAME) as Promise<TableDetail>,
        apiData<PartitionInfo[]>(request,
          `/api/mysql/partitions?dataSourceId=${DATA_SOURCE_ID}&databaseName=${DATABASE_NAME}&tableName=${names.partitioned}`,
          '读取 MySQL 分区 metadata'),
      ])
      expect(tables).toEqual(expect.arrayContaining([names.parent, names.child, names.partitioned]))
      expect(views).toContain(names.view)
      expect(functions.includes(names.function)).toBe(functionAvailable)
      expect(procedures).toContain(names.procedure)
      expect(triggers.includes(names.trigger)).toBe(triggerAvailable)
      expect(parentDetail.triggers?.map(item => item.triggerName).includes(names.trigger) ?? false).toBe(triggerAvailable)
      expect(childDetail.indices?.map(item => item.indexName)).toContain(names.index)
      expect(childDetail.foreignKeys?.map(item => item.constraintName)).toContain(names.foreignKey)
      expect(partitions.map(item => item.partitionName)).toEqual([names.partition0, names.partitionMax])
      expect(partitions.every(item => item.method === 'RANGE')).toBe(true)
    })

    await test.step('DDL API 返回全部已创建对象的真实定义', async () => {
      const tableDdl = await apiData<string>(request,
        `/api/metadata/ddl/table?dataSourceId=${DATA_SOURCE_ID}&databaseName=${DATABASE_NAME}&tableName=${names.child}&includeIndexes=true&includeForeignKeys=true`,
        '导出表 DDL')
      expect(tableDdl).toContain(names.child)
      expect(tableDdl).toContain(names.index)
      expect(tableDdl).toContain(names.foreignKey)

      const ddlObjects: Array<readonly [string, string]> = [
        ['view', names.view],
        ...(functionAvailable ? [['function', names.function] as const] : []),
        ['procedure', names.procedure],
        ...(triggerAvailable ? [['trigger', names.trigger] as const] : []),
      ]
      for (const [kind, objectName] of ddlObjects) {
        const ddl = await apiData<string>(request,
          `/api/metadata/ddl/object?dataSourceId=${DATA_SOURCE_ID}&databaseName=${DATABASE_NAME}&objectKind=${kind}&objectName=${objectName}`,
          `导出 ${kind} DDL`)
        expect(ddl.toLowerCase()).toContain(objectName)
        expect(ddl.toUpperCase()).toContain(kind.toUpperCase())
      }
    })

    await test.step('可创建的过程、触发器、视图、分区及函数均真实执行', async () => {
      await executeWrite(request,
        `INSERT INTO ${q.parent} (id, marker, touched) VALUES (1, '${names.rowMarker}', 0)`, prefix)
      if (functionAvailable) {
        const result = await query(request, `SELECT ${q.function}(41) AS function_value`)
        expect(Number(result.data[0]?.function_value)).toBe(42)
      }
      const procedureResult = await apiExecuteSql(request, {
        dataSourceId: DATA_SOURCE_ID,
        databaseName: DATABASE_NAME,
        sql: `CALL ${q.procedure}(42)`,
      })
      assertSuccessful(procedureResult, '调用存储过程')
      expect(firstNumber(await query(request,
        `SELECT COUNT(*) FROM ${q.view} WHERE marker='${names.rowMarker}' AND touched=${triggerAvailable ? 1 : 0}`))).toBe(1)
      await executeWrite(request,
        `INSERT INTO ${q.partitioned} (id, marker) VALUES (11, '${names.rowMarker}')`, prefix)
      expect(firstNumber(await query(request,
        `SELECT COUNT(*) FROM ${q.partitioned} PARTITION (${q.partitionMax}) WHERE marker='${names.rowMarker}'`))).toBe(1)
    })

    await test.step('工作台长查询取消精确关联唯一 marker 和 executionId', async () => {
      await page.goto(`/workspace?connectionId=${DATA_SOURCE_ID}`)
      await expect(page.locator('.sql-conn-select')).toContainText(connectionName, { timeout: 40_000 })
      const databaseSelect = page.locator('.sql-db-select').first()
      await databaseSelect.click()
      const databaseOption = page.locator('.el-select-dropdown__item:visible')
        .filter({ hasText: new RegExp(`^\\s*${DATABASE_NAME}\\s*$`) }).last()
      await expect(databaseOption).toBeVisible({ timeout: 20_000 })
      await databaseOption.click()
      await expect(databaseSelect).toContainText(DATABASE_NAME, { timeout: 20_000 })

      const longSql = `SELECT SLEEP(60) AS sleep_result /* ${names.cancelMarker} */`
      await setEditorSql(page, longSql)
      const executeRequestPromise = page.waitForRequest(isWorkbenchExecuteRequest, { timeout: 30_000 })
      await page.locator('.sql-action-btn.sql-ico-run').first().click()
      const executeRequest = await executeRequestPromise
      const executePayload = executeRequest.postDataJSON() as WorkbenchSqlRequest
      expect(executePayload.executionId).toEqual(expect.any(String))
      expect(executePayload.executionId?.length).toBeGreaterThan(0)
      const executionId = executePayload.executionId as string

      cleanup.push({
        label: `best-effort cancel SQL execution ${executionId}`,
        run: async () => {
          try {
            await request.post(
              `${API_BASE_URL}/api/sql/executions/${encodeURIComponent(executionId)}/cancel`,
              { timeout: 10_000 },
            )
          } catch { /* 已结束或后端不可达时不阻塞对象清理 */ }
        },
      })
      assertWorkbenchSqlRequest(executePayload, longSql)

      const stopButton = page.locator('.sql-ico-stop').first()
      await expect(stopButton, '长查询发出后停止按钮必须可用').toBeEnabled({ timeout: 20_000 })
      const expectedCancelPath = `/api/sql/executions/${encodeURIComponent(executionId)}/cancel`
      const cancelResponsePromise = page.waitForResponse(response =>
        response.request().method() === 'POST' && new URL(response.url()).pathname === expectedCancelPath,
      { timeout: 30_000 })
      await stopButton.click()
      const cancelResponse = await cancelResponsePromise
      expect(new URL(cancelResponse.url()).pathname).toBe(expectedCancelPath)
      expect(cancelResponse.status()).toBe(200)
      const cancelBody = await cancelResponse.json() as ApiEnvelope<SqlCancelResult>
      expect(cancelBody.code, cancelBody.message).toBe(200)
      expect(cancelBody.data).toMatchObject({
        executionId,
        status: 'cancelled',
        found: true,
        cancelRequested: true,
      })
      await expect(page.locator('.sql-action-btn.sql-ico-run-all').first())
        .toBeEnabled({ timeout: 20_000 })
    })

    await test.step('SQL 历史按唯一 marker 精确回查完整执行记录', async () => {
      const historySql = `SELECT '${names.historyMarker}' AS history_marker`
      const executionResult = await runWorkbenchSql(page, historySql)
      expect(executionResult.data).toHaveLength(1)
      expect(executionResult.data[0]?.history_marker).toBe(names.historyMarker)

      const historyPath = `/api/sql/history/search?dataSourceId=${DATA_SOURCE_ID}`
        + `&databaseName=${encodeURIComponent(DATABASE_NAME)}`
        + `&keyword=${encodeURIComponent(names.historyMarker)}&page=1&pageSize=20`
      let historyPage: SqlHistoryPage | undefined
      await waitForCondition(async () => {
        historyPage = await apiData<SqlHistoryPage>(request, historyPath, '按 marker 搜索 SQL 历史')
        return historyPage.total === 1 && historyPage.records.length === 1
      }, `SQL 历史唯一记录 ${names.historyMarker}`)
      expect(historyPage?.total).toBe(1)
      expect(historyPage?.records).toHaveLength(1)
      expect(historyPage?.records[0]).toMatchObject({
        dataSourceId: DATA_SOURCE_ID,
        databaseName: DATABASE_NAME,
        sqlContent: historySql,
        status: 1,
      })
    })

    await test.step('对象树展示真实节点、元数据节点和菜单，并可打开 DDL 与数据页', async () => {
      await page.goto(`/workspace?connectionId=${DATA_SOURCE_ID}`)
      await expect(page.locator('.sql-conn-select')).toContainText(connectionName, { timeout: 40_000 })

      const connection = scopedTarget(connectionName, 'connection', connectionName, [])
      const database = scopedTarget(connectionName, 'database', DATABASE_NAME, [
        { type: 'connection', name: connectionName },
      ])
      const baseParents = [
        { type: 'connection' as const, name: connectionName },
        { type: 'database' as const, name: DATABASE_NAME },
      ]
      const tablesFolder = scopedTarget(connectionName, 'folder', /^表(?:\s*\([\d,]+\))?$/, baseParents, { folderKind: 'tables' })
      const tableParents = [...baseParents, { type: 'folder' as const, name: /^表(?:\s*\([\d,]+\))?$/ }]
      const parentTable = scopedTarget(connectionName, 'table', names.parent, tableParents)
      const childTable = scopedTarget(connectionName, 'table', names.child, tableParents)
      const partitionedTable = scopedTarget(connectionName, 'table', names.partitioned, tableParents)

      await expandTreeNode(page, connection, 40_000)
      await expandTreeNode(page, database, 40_000)
      await expandTreeNode(page, tablesFolder, 40_000)
      await loadMoreTablesUntilVisible(page, tableParents, [parentTable, childTable, partitionedTable])
      await verifyMenu(page, childTable, ['打开数据', '查看 DDL', '删除表'])
      await expandTreeNode(page, childTable, 40_000)
      for (const metaName of ['索引', '外键']) {
        const meta = scopedTarget(connectionName, 'meta', metaName, [
          ...tableParents,
          { type: 'table', name: names.child },
        ])
        await expect(treeNode(page, meta)).toBeVisible({ timeout: 30_000 })
        await verifyMenu(page, meta, ['复制名', '刷新'])
      }

      await expandTreeNode(page, partitionedTable, 40_000)
      const partitionsMeta = scopedTarget(connectionName, 'meta', '分区', [
        ...tableParents,
        { type: 'table', name: names.partitioned },
      ])
      await expandTreeNode(page, partitionsMeta, 40_000)
      for (const partitionName of [names.partition0, names.partitionMax]) {
        const partitionNode = scopedTarget(connectionName, 'key', partitionName, [
          ...tableParents,
          { type: 'table', name: names.partitioned },
          { type: 'meta', name: '分区' },
        ])
        await expect(treeNode(page, partitionNode)).toBeVisible({ timeout: 30_000 })
      }

      const objectSpecs: Array<{
        folder: string
        folderKind: 'views' | 'functions' | 'procedures' | 'triggers'
        name: string
        objectKind: 'view' | 'function' | 'procedure' | 'trigger'
        labels: string[]
      }> = [
        { folder: '视图', folderKind: 'views', name: names.view, objectKind: 'view', labels: ['打开数据', '查看 DDL', '删除视图'] },
        ...(functionAvailable
          ? [{ folder: '函数', folderKind: 'functions' as const, name: names.function, objectKind: 'function' as const, labels: ['查看 DDL', '调用', '删除函数'] }]
          : []),
        { folder: '存储过程', folderKind: 'procedures', name: names.procedure, objectKind: 'procedure', labels: ['查看 DDL', '执行', '删除存储过程'] },
        ...(triggerAvailable
          ? [{ folder: '触发器', folderKind: 'triggers' as const, name: names.trigger, objectKind: 'trigger' as const, labels: ['查看 DDL', '删除触发器'] }]
          : []),
      ]
      for (const spec of objectSpecs) {
        const folder = scopedTarget(connectionName, 'folder', spec.folder, baseParents, { folderKind: spec.folderKind })
        await expandTreeNode(page, folder, 40_000)
        const leaf = scopedTarget(connectionName, 'dbObject', spec.name, [
          ...baseParents,
          { type: 'folder', name: spec.folder },
        ], { objectKind: spec.objectKind })
        await verifyMenu(page, leaf, [...spec.labels])
      }

      await openTreeContextMenu(page, parentTable, 40_000)
      await clickContextMenuPath(page, ['查看 DDL'], 20_000)
      await expect(page.locator('.sql-tab, .el-tabs__item').filter({ hasText: `表 ${names.parent}` }).last())
        .toBeVisible({ timeout: 30_000 })
      await expect(page.locator('.result-ddl-editor, .result-code-card, .monaco-editor').filter({ hasText: names.parent }).last())
        .toBeVisible({ timeout: 30_000 })

      const dataResponsePromise = page.waitForResponse(response => {
        const request = response.request()
        if (request.method() !== 'POST' || new URL(response.url()).pathname !== '/api/sql/execute/select') return false
        return String((request.postDataJSON() as WorkbenchSqlRequest).sql || '').includes(names.parent)
      }, { timeout: 60_000 })
      await openTreeContextMenu(page, parentTable, 40_000)
      await clickContextMenuPath(page, ['打开数据'], 20_000)
      const dataResponse = await dataResponsePromise
      const dataRequest = dataResponse.request().postDataJSON() as WorkbenchSqlRequest
      expect(dataRequest.dataSourceId).toBe(DATA_SOURCE_ID)
      expect(dataRequest.databaseName).toBe(DATABASE_NAME)
      expect(dataRequest.sql).toContain(names.parent)
      expect(dataResponse.status()).toBe(200)
      const dataBody = await dataResponse.json() as ApiEnvelope<SqlResult>
      expect(dataBody.code, dataBody.message).toBe(200)
      assertSuccessful(dataBody.data as SqlResult, `对象树打开 ${names.parent} 数据`)
      await expect(page.getByRole('tab', { name: `表数据 ${names.parent}`, exact: true }).last())
        .toBeVisible({ timeout: 30_000 })
      await expect(page.locator('.data-tab:visible')).toBeVisible({ timeout: 30_000 })
      await expect(page.locator('.data-tab:visible .ag-cell[col-id="marker"]').filter({ hasText: names.rowMarker }))
        .toHaveText(names.rowMarker, { timeout: 30_000 })
    })

    await test.step('对象树打开的真实 DataTab 完成 INSERT、UPDATE、DELETE 并独立回查', async () => {
      await enterDataTabEditMode(page)
      const addButton = dataTabActionGroups(page).nth(3).locator('button').nth(1)
      await expect(addButton).toBeEnabled()
      await addButton.click()
      await editDataTabCell(page, 0, 'id', '2')
      await editDataTabCell(page, 0, 'marker', names.crudInsertMarker)
      await editDataTabCell(page, 0, 'touched', '0')
      await commitDataTabChanges(page, 'INSERT', [names.parent, names.crudInsertMarker])

      const inserted = await query(request,
        `SELECT id, marker, touched FROM ${q.parent} WHERE id=2 AND marker='${names.crudInsertMarker}'`)
      expect(inserted.data).toHaveLength(1)
      expect(Number(inserted.data[0]?.id)).toBe(2)
      expect(inserted.data[0]?.marker).toBe(names.crudInsertMarker)
      expect(Number(inserted.data[0]?.touched)).toBe(triggerAvailable ? 1 : 0)

      const insertedRowIndex = await dataTabRowIndexByMarker(page, names.crudInsertMarker)
      await enterDataTabEditMode(page)
      await editDataTabCell(page, insertedRowIndex, 'marker', names.crudUpdateMarker)
      await commitDataTabChanges(page, 'UPDATE', [names.parent, names.crudUpdateMarker, 'WHERE'])
      expect(firstNumber(await query(request,
        `SELECT COUNT(*) FROM ${q.parent} WHERE id=2 AND marker='${names.crudInsertMarker}'`))).toBe(0)
      expect(firstNumber(await query(request,
        `SELECT COUNT(*) FROM ${q.parent} WHERE id=2 AND marker='${names.crudUpdateMarker}'`))).toBe(1)

      await enterDataTabEditMode(page)
      const updatedRow = page.locator('.data-tab:visible [role="row"]')
        .filter({ hasText: names.crudUpdateMarker }).first()
      await expect(updatedRow).toContainText(names.crudUpdateMarker, { timeout: 30_000 })
      await updatedRow.getByRole('checkbox', { name: '选择行 (未选中)', exact: true }).click()
      const deleteButton = dataTabActionGroups(page).nth(3).locator('button').nth(2)
      await expect(deleteButton).toBeEnabled()
      await deleteButton.click()
      await commitDataTabChanges(page, 'DELETE', [names.parent, 'WHERE'])
      expect(firstNumber(await query(request,
        `SELECT COUNT(*) FROM ${q.parent} WHERE id=2 OR marker IN ('${names.crudInsertMarker}','${names.crudUpdateMarker}')`))).toBe(0)
    })

    await test.step('逐项删除后 catalog、metadata 和对象树均不再返回', async () => {
      await executeWrite(request, `DROP TRIGGER IF EXISTS ${q.trigger}`, prefix)
      await expectListed(request, () => apiGetTriggers(request, DATA_SOURCE_ID, DATABASE_NAME), names.trigger, false)
      await executeWrite(request, `DROP PROCEDURE IF EXISTS ${q.procedure}`, prefix)
      await expectListed(request, () => apiGetProcedures(request, DATA_SOURCE_ID, DATABASE_NAME), names.procedure, false)
      await executeWrite(request, `DROP FUNCTION IF EXISTS ${q.function}`, prefix)
      await expectListed(request, () => apiGetFunctions(request, DATA_SOURCE_ID, DATABASE_NAME), names.function, false)
      await executeWrite(request, `DROP VIEW IF EXISTS ${q.view}`, prefix)
      await expectListed(request, () => apiGetViews(request, DATA_SOURCE_ID, DATABASE_NAME), names.view, false)
      await executeWrite(request, `DROP TABLE IF EXISTS ${q.partitioned}`, prefix)
      await expectListed(request, () => apiGetTables(request, DATA_SOURCE_ID, DATABASE_NAME), names.partitioned, false)
      await executeWrite(request, `DROP TABLE IF EXISTS ${q.child}`, prefix)
      await expectListed(request, () => apiGetTables(request, DATA_SOURCE_ID, DATABASE_NAME), names.child, false)
      await executeWrite(request, `DROP TABLE IF EXISTS ${q.parent}`, prefix)
      await expectListed(request, () => apiGetTables(request, DATA_SOURCE_ID, DATABASE_NAME), names.parent, false)

      expect(firstNumber(await query(request,
        `SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='${DATABASE_NAME}' AND table_name LIKE '${prefix}%'`))).toBe(0)
      expect(firstNumber(await query(request,
        `SELECT COUNT(*) FROM information_schema.routines WHERE routine_schema='${DATABASE_NAME}' AND routine_name LIKE '${prefix}%'`))).toBe(0)
      expect(firstNumber(await query(request,
        `SELECT COUNT(*) FROM information_schema.triggers WHERE trigger_schema='${DATABASE_NAME}' AND trigger_name LIKE '${prefix}%'`))).toBe(0)

      await refreshWorkbenchTree(page)
      for (const objectName of [names.parent, names.child, names.partitioned, names.view, names.function, names.procedure, names.trigger]) {
        await expect(page.locator('.left-panel .tree-label', { hasText: objectName })).toHaveCount(0)
      }
    })

    const blocked = [
      ...(!functionAvailable ? ['function:create/metadata/tree/ddl/execution'] : []),
      ...(!triggerAvailable ? ['trigger:create/metadata/tree/ddl/execution'] : []),
    ]
    audit.push({
      prefix,
      status: blocked.length === 0 ? 'PASS' : 'PASS_WITH_BLOCKED',
      covered: [
        'catalog', 'metadata', 'tree', 'menus', 'ddl', 'execution', 'sql-cancel',
        'sql-history-marker', 'data-tab-crud', 'deletion',
      ],
      blocked,
    })
  } finally {
    for (const action of [...cleanup].reverse()) {
      try {
        await action.run()
      } catch (error) {
        cleanupFailures.push(`${action.label}: ${messageOf(error)}`)
      }
    }
    if (dataSourceResolved) {
      try {
        await refreshMetadata(request)
        const residual = await query(request,
          `SELECT (SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='${DATABASE_NAME}' AND table_name LIKE '${prefix}%') + (SELECT COUNT(*) FROM information_schema.routines WHERE routine_schema='${DATABASE_NAME}' AND routine_name LIKE '${prefix}%') + (SELECT COUNT(*) FROM information_schema.triggers WHERE trigger_schema='${DATABASE_NAME}' AND trigger_name LIKE '${prefix}%') AS residual`)
        if (firstNumber(residual) !== 0) cleanupFailures.push(`${prefix}: MySQL catalog 仍有对象残留`)
        const [inventory, dataSources] = await Promise.all([
          loadTestServerInventory(),
          apiGetDataSourceList(request),
        ])
        const dataSource = findWritablePersistedDataSource(inventory, dataSources, {
          name: WRITABLE_INVENTORY_NAME,
        })
        if (dataSource?.id !== DATA_SOURCE_ID || dataSource.databaseName !== DATABASE_NAME) {
          cleanupFailures.push(`严格清单数据源 id=${DATA_SOURCE_ID} 在测试后缺失或上下文被改变`)
        }
      } catch (error) {
        cleanupFailures.push(`最终残留核验失败: ${messageOf(error)}`)
      }
    }
    audit.push({ prefix, cleanupFailures })
    await testInfo.attach('mysql-object-lifecycle-audit', {
      body: JSON.stringify(audit, null, 2),
      contentType: 'application/json',
    })
  }

  expect(cleanupFailures, 'finally LIFO 清理和残留核验必须全部成功').toEqual([])
})
