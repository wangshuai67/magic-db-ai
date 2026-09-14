import type { Request } from '@playwright/test'
import { expect, test, type Page } from '../fixtures/authenticated.fixture'
import {
  apiCreateDataSource,
  apiDeleteDataSource,
  apiGetDataSourceList,
} from '../helpers/api-helpers'
import {
  loadTestServerInventory,
  type TestServerInventoryEntry,
} from '../helpers/test-server-inventory'
import {
  dismissConnectionTestFeedback,
  type ConnectionTestFeedbackExpectation,
} from '../helpers/connection-test-feedback'
import {
  recordHarnessFailureAndRecover,
  runRecoverableHarnessChecks,
} from '../helpers/recoverable-harness-checks'
import { isKnownEnvironmentBlocked } from '../helpers/connection-test-classification'

type CreatedConnection = TestServerInventoryEntry & { id: number; auditName: string }

const MONGO_NATIVE_DB_TYPE = 'MONGODB_NATIVE'
const PROBE_SQL: Record<string, string> = {
  DM: 'SELECT 42 AS connection_probe FROM DUAL',
  ScyllaDB: 'SELECT key FROM system.local',
  [MONGO_NATIVE_DB_TYPE]: 'db.runCommand({"ping":1})',
}

function isMongoNative(connection: TestServerInventoryEntry): boolean {
  return connection.dbType === MONGO_NATIVE_DB_TYPE
}

function uiDbTypeLabel(connection: TestServerInventoryEntry): string {
  if (isMongoNative(connection)) return 'MongoDB'
  if (connection.dbType === 'SQLServer') return 'SQL Server'
  return connection.dbType
}

function requestUsesPath(request: Request, path: string): boolean {
  return request.method() === 'POST' && new URL(request.url()).pathname === path
}

// API 创建请求包含运行时凭据；禁用本 spec 的 trace，避免失败附件持久化请求体。
test.use({ trace: 'off' })

async function setEditorSql(page: Page, sql: string): Promise<void> {
  const host = page.locator('.sql-monaco-host, .monaco-editor, .editor-container').first()
  await expect(host).toBeVisible({ timeout: 20_000 })

  const updated = await page
    .waitForFunction(() => Boolean((window as any).monaco?.editor?.getEditors?.()[0]), undefined, {
      timeout: 5_000,
    })
    .then(async () => page.evaluate((value) => {
      const editors = (window as any).monaco.editor.getEditors()
      const editor = editors.find((item: any) => item.getDomNode()?.offsetParent !== null) || editors[0]
      editor.setValue(value)
      editor.focus()
      return editor.getValue() === value
    }, sql))
    .catch(() => false)

  if (updated) return

  const input = host.locator('textarea.inputarea').first()
  await input.waitFor({ state: 'attached', timeout: 10_000 })
  await input.evaluate(element => (element as HTMLElement).focus())
  await expect.poll(
    () => input.evaluate(element => document.activeElement === element),
    { timeout: 5_000 },
  ).toBe(true)
  await page.keyboard.press('ControlOrMeta+A')
  await page.keyboard.insertText(sql)
}

async function chooseDatabase(page: Page, databaseName: string): Promise<void> {
  const selector = page.locator('.sql-db-select').first()
  await expect(selector).toBeVisible({ timeout: 20_000 })
  if ((await selector.textContent())?.includes(databaseName)) return
  await selector.click()
  const option = page.locator('.el-select__popper:visible .el-select-dropdown__item').filter({ hasText: databaseName }).first()
  await expect(option).toBeVisible({ timeout: 20_000 })
  await option.click()
  await expect(selector).toContainText(databaseName)
}

test('清单类型、连接中心和工作台在同一生命周期完成真实复验', async ({ page, request, errorMonitor }, testInfo) => {
  test.setTimeout(1_500_000)
  const created: CreatedConnection[] = []
  const blockedConnectionIds = new Set<number>()
  const failures: string[] = []
  const traces: Array<Record<string, unknown>> = []

  try {
    await test.step('创建清单中的本地数据源', async () => {
      const runId = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`
      for (const entry of await loadTestServerInventory()) {
        const auditName = `UI真实多库-${entry.dbType}-${runId}`
        try {
          const id = await apiCreateDataSource(request, {
            name: auditName,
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
          created.push({ ...entry, id, auditName })
        } catch {
          failures.push(`${entry.dbType}: 创建测试数据源失败（运行时凭据已隐藏）`)
        }
      }
    })

    await test.step('连接对话框呈现类型和端口', async () => {
      await page.goto('/connections')
      await page.getByRole('button', { name: '新建连接', exact: true }).first().click()
      const dialog = page.locator('.conn-dialog')
      await expect(dialog).toBeVisible()
      for (const connection of created) {
        const dbTypeLabel = uiDbTypeLabel(connection)
        const search = dialog.getByTestId('db-type-search')
        await search.fill(dbTypeLabel)
        const selector = dialog.locator('.db-type-list')
          .getByText(dbTypeLabel, { exact: true }).locator('..').first()
        await expect(selector, `${connection.dbType} 类型选择器`).toBeVisible()
        await selector.click()
        await expect(dialog.locator('.dlg-hd-sub')).toContainText(dbTypeLabel)
        const portInput = dialog.locator('.inline-two-port input')
        await portInput.fill(String(connection.port))
        await expect(portInput).toHaveValue(String(connection.port))
      }
      await page.keyboard.press('Escape')
      await expect(dialog).toBeHidden()
    })

    await test.step('连接中心逐一测试并关联请求', async () => {
      await page.goto('/connections')
      const listResponse = page.waitForResponse(
        response => response.request().method() === 'GET'
          && response.url().includes('/api/datasource/list'),
        { timeout: 30_000 },
      )
      await page.getByTestId('refresh-connections').click()
      await listResponse
      for (const connection of created) {
        const row = page.locator('.el-table__row').filter({ hasText: connection.auditName }).first()
        await expect(row, `${connection.dbType} 连接行`).toBeVisible({ timeout: 20_000 })

        const mongoNative = isMongoNative(connection)
        const jdbcEndpoint = `/api/datasource/${connection.id}/test`
        const endpoint = mongoNative ? '/api/mongo/test-connection' : jdbcEndpoint
        const forbiddenEndpoint = mongoNative ? jdbcEndpoint : null
        const routePattern = `**${endpoint}`
        const traceId = `ui-real-${connection.id}-${Date.now()}`
        const startedAt = Date.now()
        let feedbackExpectation: ConnectionTestFeedbackExpectation = {}
        let forbiddenRequestCount = 0
        let reportForbiddenRoute: () => void = () => undefined
        const forbiddenRoutePromise = new Promise<{ kind: 'forbidden-route' }>(resolve => {
          reportForbiddenRoute = () => resolve({ kind: 'forbidden-route' })
        })
        const observeForbiddenRoute = (request: Request) => {
          if (forbiddenEndpoint && requestUsesPath(request, forbiddenEndpoint)) {
            forbiddenRequestCount += 1
            reportForbiddenRoute()
          }
        }
        page.on('request', observeForbiddenRoute)
        await page.route(routePattern, route => route.continue({
          headers: { ...route.request().headers(), 'X-Trace-Id': traceId },
        }))

        try {
          const responsePromise = page.waitForResponse(
            response => requestUsesPath(response.request(), endpoint),
            { timeout: 180_000 },
          ).then(response => ({ kind: 'response' as const, response }), () => ({ kind: 'timeout' as const }))
          const missingDriverDialog = page.locator('.el-message-box:visible')
            .filter({ hasText: uiDbTypeLabel(connection) })
            .filter({ hasText: /驱动未安装|Driver not installed/ })
            .last()
          const missingDriverPromise = missingDriverDialog.waitFor({ state: 'visible', timeout: 10_000 })
            .then(() => ({ kind: 'driver-missing' as const }))
            .catch(() => new Promise<never>(() => {}))

          const [outcome] = await Promise.all([
            Promise.race([responsePromise, missingDriverPromise, forbiddenRoutePromise]),
            row.getByTestId('row-test').click(),
          ])
          const durationMs = Date.now() - startedAt

          if (outcome.kind === 'forbidden-route') {
            traces.push({
              dbType: connection.dbType,
              dataSourceId: connection.id,
              traceId,
              outcome: 'FORBIDDEN_CONNECTION_TEST_ROUTE',
              durationMs,
              requestPath: forbiddenEndpoint,
            })
            failures.push(`${connection.dbType}: 错误调用连接测试路径 ${forbiddenEndpoint}`)
            continue
          }

          if (outcome.kind === 'driver-missing') {
            blockedConnectionIds.add(connection.id)
            traces.push({
              dbType: connection.dbType,
              dataSourceId: connection.id,
              traceId,
              outcome: 'BLOCKED',
              classification: 'ENVIRONMENT',
              blocker: 'DRIVER_MISSING',
              durationMs,
              requestPath: null,
              requestTraceId: null,
              responseTraceId: null,
            })
            testInfo.annotations.push({
              type: 'BLOCKED/ENVIRONMENT',
              description: `${connection.dbType}: DRIVER_MISSING（未发出 ${endpoint}）`,
            })
            await missingDriverDialog.getByRole('button', { name: /取消|Cancel/ }).click()
            await expect(missingDriverDialog).toBeHidden()
            continue
          }

          if (outcome.kind === 'timeout') {
            traces.push({
              dbType: connection.dbType,
              dataSourceId: connection.id,
              traceId,
              outcome: 'NO_RESPONSE',
              durationMs,
              requestPath: endpoint,
              requestTraceId: null,
              responseTraceId: null,
            })
            failures.push(`${connection.dbType}: NO_RESPONSE（${endpoint} 在 180 秒内无响应）`)
            continue
          }

          const response = outcome.response
          const body = await response.json().catch(() => null)
          const requestTraceId = response.request().headers()['x-trace-id'] || null
          const responseTraceId = response.headers()['x-trace-id'] || null
          const connectionSucceeded = response.status() === 200
            && body?.code === 200
            && body?.data === true
          const passed = connectionSucceeded
            && forbiddenRequestCount === 0
            && requestTraceId === traceId
            && responseTraceId === traceId
          feedbackExpectation = connectionSucceeded
            ? { notification: true }
            : (response.status() !== 200 || body?.code !== 200)
                ? { diagnosis: true, notification: true }
                : {}
          // Only classify confirmed driver/authentication evidence as an environment
          // blocker; unknown business-code failures must remain test failures.
          const environmentBlocked = isKnownEnvironmentBlocked(connection.dbType, {
            httpStatus: response.status(),
            businessCode: body?.code,
            message: body?.message,
            text: body?.text,
          })
          if (environmentBlocked) {
            blockedConnectionIds.add(connection.id)
            traces.push({
              dbType: connection.dbType,
              dataSourceId: connection.id,
              traceId,
              outcome: 'BLOCKED',
              classification: 'ENVIRONMENT',
              blocker: 'CONNECTION_TEST_FAILED',
              durationMs,
              requestPath: endpoint,
              requestTraceId,
              responseTraceId,
              httpStatus: response.status(),
              businessCode: body.code,
            })
            testInfo.annotations.push({
              type: 'BLOCKED/ENVIRONMENT',
              description: `${connection.dbType}: CONNECTION_TEST_FAILED（HTTP 200 code 500）`,
            })
            continue
          }
          traces.push({
            dbType: connection.dbType,
            dataSourceId: connection.id,
            traceId,
            outcome: passed ? 'PASS' : 'FAIL',
            durationMs,
            requestPath: endpoint,
            forbiddenRequestPath: forbiddenEndpoint,
            forbiddenRequestCount,
            requestTraceId,
            responseTraceId,
            httpStatus: response.status(),
            businessCode: body?.code ?? null,
            result: body?.data ?? null,
          })

          if (!passed) {
            failures.push(`${connection.dbType}: HTTP=${response.status()} code=${body?.code ?? 'null'} result=${String(body?.data)} forbiddenRoute=${forbiddenRequestCount} requestTrace=${requestTraceId === traceId} responseTrace=${responseTraceId === traceId}`)
            continue
          }
          await expect(row.locator('.status-pill')).toHaveAttribute('data-status', 'online')
        } finally {
          page.off('request', observeForbiddenRoute)
          try {
            await dismissConnectionTestFeedback(page, feedbackExpectation)
          } catch (error) {
            await recordHarnessFailureAndRecover(
              failures,
              connection.dbType,
              '连接反馈层清理',
              error,
              async () => page.goto('/connections'),
            )
          }
          try {
            await page.unroute(routePattern)
          } catch (error) {
            await recordHarnessFailureAndRecover(
              failures,
              connection.dbType,
              '请求路由清理',
              error,
              async () => page.goto('/connections'),
            )
          }
        }
      }
    })

    await test.step('工作台逐一执行只读查询', async () => {
      errorMonitor.allowRequestFailure(/\/api\/ai\/(?:explain-sql|fix-sql|inline-complete)(?:\?|$)/, /ERR_ABORTED|aborted/i)
      // 工作台切换会取消上一个失败查询触发的 best-effort schema lookup；只认领
      // 精确 metadata 路径的导航中止，其他 metadata 错误仍由全局门禁报告。
      errorMonitor.allowRequestFailure(
        /\/api\/metadata\/sql-schema-context(?:\?|$)/,
        /(?:ERR_ABORTED|aborted|cancelled|canceled)/i,
      )
      errorMonitor.allowRequestFailure(
        /\/api\/metadata\/schema-hint(?:\?|$)/,
        /(?:ERR_ABORTED|aborted|cancelled|canceled)/i,
      )
      errorMonitor.allowRequestFailure(
        /\/api\/metadata\/tables(?:\?|$)/,
        /(?:ERR_ABORTED|aborted|cancelled|canceled)/i,
      )
      errorMonitor.allowRequestFailure(
        /\/api\/metadata\/databases(?:\?|$)/,
        /(?:ERR_ABORTED|aborted|cancelled|canceled)/i,
      )
      // MongoDB 会把当前 SQL model 临时切成 JavaScript；连续切换连接时，Monaco
      // TypeScript worker 可能在 model 已销毁后返回诊断。仅认领当前工作台 URL 下
      // 精确的临时 sql-tab 缺失错误，其他 pageerror 仍由全局门禁报告。
      errorMonitor.allow({
        kind: 'pageerror',
        url: /\/workspace\?connectionId=\d+$/,
        text: /^Could not find source file: '(inmemory:\/\/sql-tab-[^']+)'\.\s*(?:Error: Could not find source file: '\1'\.)?$/,
      })
      await page.addInitScript(() => {
        localStorage.setItem('workbench.aiPanelCollapsed', 'true')
        localStorage.setItem('workbench.outputPanelCollapsed', 'false')
      })
      await runRecoverableHarnessChecks(
        created.filter(connection => !blockedConnectionIds.has(connection.id)),
        '打开工作台',
        async (connection, setStage) => {
          await page.goto(`/workspace?connectionId=${connection.id}`)
          setStage('校验工作台连接')
          await expect(page.locator('.sql-conn-select')).toContainText(connection.auditName, { timeout: 30_000 })
          setStage('选择数据库')
          await chooseDatabase(page, connection.databaseName)
          setStage('写入只读查询')
          const mongoNative = isMongoNative(connection)
          const script = PROBE_SQL[connection.dbType] || 'SELECT 42 AS connection_probe'
          const endpoint = mongoNative ? '/api/mongo/execute' : '/api/sql/execute/select'
          const forbiddenEndpoint = mongoNative ? '/api/sql/execute' : null
          let forbiddenRequestCount = 0
          let reportForbiddenRoute: () => void = () => undefined
          const forbiddenRoutePromise = new Promise<{ kind: 'forbidden-route' }>(resolve => {
            reportForbiddenRoute = () => resolve({ kind: 'forbidden-route' })
          })
          const observeForbiddenRoute = (request: Request) => {
            const requestPath = new URL(request.url()).pathname
            const usesForbiddenRoute = forbiddenEndpoint
              && (mongoNative
                ? request.method() === 'POST'
                  && (requestPath === forbiddenEndpoint || requestPath.startsWith(`${forbiddenEndpoint}/`))
                : requestUsesPath(request, forbiddenEndpoint))
            if (usesForbiddenRoute) {
              forbiddenRequestCount += 1
              reportForbiddenRoute()
            }
          }
          page.on('request', observeForbiddenRoute)
          await setEditorSql(page, script)
          try {
            setStage('执行只读查询')
            const responsePromise = page.waitForResponse(
              response => requestUsesPath(response.request(), endpoint),
              { timeout: 180_000 },
            ).then(response => ({ kind: 'response' as const, response }))
            const [outcome] = await Promise.all([
              Promise.race([responsePromise, forbiddenRoutePromise]),
              page.locator('.sql-action-btn.sql-ico-run').first().click(),
            ])
            if (outcome.kind === 'forbidden-route') {
              failures.push(`${connection.dbType}: 工作台错误调用 SQL 执行路径 ${forbiddenEndpoint}`)
              traces.push({
                phase: 'workbench',
                dbType: connection.dbType,
                dataSourceId: connection.id,
                outcome: 'FORBIDDEN_SQL_ROUTE',
                requestPath: forbiddenEndpoint,
              })
              return
            }

            setStage('解析查询响应')
            const response = outcome.response
            const body = await response.json()
            const row = body?.data?.data?.[0]
            const rowValues = row ? Object.values(row).map(String) : []
            const expectedProbeValue = mongoNative
              ? '1'
              : connection.dbType === 'ScyllaDB'
                ? 'local'
                : '42'
            const requestBody = response.request().postDataJSON() as Record<string, unknown> | null
            const mongoRequestValid = !mongoNative
              || (requestBody?.dataSourceId === connection.id
                && requestBody?.database === connection.databaseName
                && requestBody?.script === script)
            const passed = response.status() === 200
              && body?.code === 200
              && body?.data?.success === true
              && forbiddenRequestCount === 0
              && mongoRequestValid
              && rowValues.includes(expectedProbeValue)
            traces.push({
              phase: 'workbench',
              dbType: connection.dbType,
              dataSourceId: connection.id,
              outcome: passed ? 'PASS' : 'FAIL',
              requestPath: endpoint,
              forbiddenRequestPath: forbiddenEndpoint,
              forbiddenRequestCount,
              httpStatus: response.status(),
              businessCode: body?.code ?? null,
              success: body?.data?.success ?? null,
              requestContractValid: mongoRequestValid,
            })
            if (!passed) {
              failures.push(`${connection.dbType}: 工作台只读查询失败（path=${endpoint}, forbiddenRoute=${forbiddenRequestCount}, requestContract=${mongoRequestValid}）`)
              return
            }
            setStage('校验查询结果')
            await expect(page.locator('.workbench-table').first()).toContainText(expectedProbeValue, { timeout: 20_000 })
          } finally {
            page.off('request', observeForbiddenRoute)
          }
        },
        async (connection, stage, error) => {
          await recordHarnessFailureAndRecover(
            failures,
            connection.dbType,
            stage,
            error,
            async () => page.goto('/connections'),
          )
        },
      )
    })
  } finally {
    const cleanupFailures: string[] = []
    for (const connection of [...created].reverse()) {
      try {
        await apiDeleteDataSource(request, connection.id)
      } catch (error) {
        cleanupFailures.push(`${connection.dbType}: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
    failures.push(...cleanupFailures.map(failure => `cleanup ${failure}`))
    try {
      const remaining = await apiGetDataSourceList(request)
      const createdIds = new Set(created.map(connection => connection.id))
      const residual = remaining.filter(connection => createdIds.has(connection.id))
      if (residual.length > 0) {
        failures.push(`cleanup: ${residual.length} 个本次运行数据源仍残留`)
      }
    } catch (error) {
      failures.push(`cleanup: 无法验证数据源残留（${error instanceof Error ? error.message : String(error)}）`)
    }
    await testInfo.attach('connection-center-trace', {
      body: JSON.stringify(traces, null, 2),
      contentType: 'application/json',
    })
  }

  expect(failures, '真实多库 UI 复验和清理应全部通过').toEqual([])
})
