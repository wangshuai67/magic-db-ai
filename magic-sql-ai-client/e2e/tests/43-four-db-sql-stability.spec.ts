import { expect, test, type APIRequestContext } from '../fixtures/authenticated.fixture'
import { apiCreateDataSource, apiDeleteDataSource, apiGetDataSourceList } from '../helpers/api-helpers'
import { runCleanupActions } from '../helpers/cleanup-helpers'
import { FOUR_DB_DIALECTS, requireFourDbConfigs, selectedFourDbEngines } from '../config/four-db-matrix'
import { getDatabaseByType } from '../config/databases'

const ENABLED = /^(1|true|yes|on)$/i.test(process.env.ENABLE_FOUR_DB_MATRIX?.trim() || '')
const API_BASE_URL = `${process.env.TEST_BASE_URL || 'http://localhost:18080'}/api`
const RUN_ID = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
const TARGETS = selectedFourDbEngines()

type SqlResult = {
  success: boolean
  message?: string
  status?: string
  executionId?: string
  data?: Record<string, unknown>[]
  batchItems?: Array<{ success: boolean; sqlType: string; data?: Record<string, unknown>[] }>
}

test.skip(!ENABLED, '四库真实矩阵需显式设置 ENABLE_FOUR_DB_MATRIX=1')
test.describe.configure({ mode: 'serial' })
test('四库 SQL 稳定性配置门禁', () => expect(requireFourDbConfigs().map(x => x.engine)).toEqual(TARGETS))

for (const engine of TARGETS) {
  test(`[${engine}] 多结果集 + timeout + executionId cancel + 两次恢复`, async ({ request }) => {
    test.setTimeout(150_000)
    const config = getDatabaseByType(engine)
    if (!config) throw new Error(`${engine} SQL stability configuration unavailable`)
    const d = FOUR_DB_DIALECTS[engine]
    const databaseName = d.executionDatabaseName(config)
    const name = `E2E-FourDB-SqlStability-${engine}-${RUN_ID}`
    let id: number | undefined
    const outstanding = new Set<string>()
    let primaryError: unknown
    try {
      id = await apiCreateDataSource(request, { ...config, name })
      const dual = engine === 'Oracle' ? ' FROM dual' : ''
      const batch = await execute(request, {
        dataSourceId: id, databaseName, schemaName: d.schemaName,
        sql: `SELECT 11 AS value_one${dual}; SELECT 22 AS value_two${dual}`,
        executionId: `multi-${engine}-${RUN_ID}`,
      })
      expect(batch.success, batch.message).toBe(true)
      expect(batch.status).toBe('success')
      expect(batch.batchItems).toHaveLength(2)
      expect(batch.batchItems?.every(item => item.success && item.sqlType === 'QUERY')).toBe(true)
      expect(Number(firstValue(batch.batchItems?.[0]?.data))).toBe(11)
      expect(Number(firstValue(batch.batchItems?.[1]?.data))).toBe(22)

      const timeoutId = `timeout-${engine}-${RUN_ID}`
      outstanding.add(timeoutId)
      const timedOut = await execute(request, {
        dataSourceId: id, databaseName, schemaName: d.schemaName,
        sql: longQuery(engine, `timeout_${RUN_ID}`), executionId: timeoutId, timeoutSecs: 1,
      })
      outstanding.delete(timeoutId)
      expect(timedOut.success, '服务端超时不能报告成功').toBe(false)
      expect(timedOut.status, timedOut.message).toBe('timed_out')
      await assertRecovered(request, id, databaseName, d.schemaName, engine, 'after_timeout')

      const cancelId = `cancel-${engine}-${RUN_ID}`
      outstanding.add(cancelId)
      const pending = execute(request, {
        dataSourceId: id, databaseName, schemaName: d.schemaName,
        sql: longQuery(engine, `cancel_${RUN_ID}`), executionId: cancelId, timeoutSecs: 30,
      })
      await new Promise(resolve => setTimeout(resolve, 500))
      const cancelled = await cancel(request, cancelId)
      expect(cancelled.executionId).toBe(cancelId)
      expect(cancelled.cancelRequested).toBe(true)
      expect(['cancelled', 'pending']).toContain(cancelled.status)
      const interrupted = await pending
      outstanding.delete(cancelId)
      expect(interrupted.success, interrupted.message).toBe(false)
      expect(interrupted.status, interrupted.message).toBe('cancelled')
      await assertRecovered(request, id, databaseName, d.schemaName, engine, 'after_cancel')
    } catch (error) { primaryError = error; throw error } finally {
      const cleanup = []
      for (const executionId of outstanding) cleanup.push({ label: `${engine} cancel ${executionId}`, run: () => cancel(request, executionId).then(() => undefined) })
      if (id) cleanup.push({ label: `${engine} delete SQL stability datasource`, run: () => apiDeleteDataSource(request, id!) })
      cleanup.push({ label: `${engine} SQL stability datasource residue`, run: async () => { if ((await apiGetDataSourceList(request)).some(x => x.name === name)) throw new Error(`${engine} SQL stability datasource residue`) } })
      try { await runCleanupActions(cleanup, `${engine} SQL stability`) } catch (e) { if (primaryError) throw new AggregateError([primaryError, e]); throw e }
    }
  })
}

async function execute(request: APIRequestContext, data: Record<string, unknown>): Promise<SqlResult> {
  const response = await request.post(`${API_BASE_URL}/sql/execute`, { data, timeout: 45_000 })
  const body = await response.json() as { code?: number; message?: string; data?: SqlResult }
  expect(response.ok(), body.message).toBe(true)
  expect(body.code, body.message).toBe(200)
  return body.data!
}
async function cancel(request: APIRequestContext, executionId: string): Promise<any> {
  const response = await request.post(`${API_BASE_URL}/sql/executions/${encodeURIComponent(executionId)}/cancel`, { timeout: 15_000 })
  const body = await response.json() as any
  expect(body.code, body.message).toBe(200)
  return body.data
}
async function assertRecovered(request: APIRequestContext, id: number, databaseName: string, schemaName: string|undefined, engine: string, marker: string) {
  const dual = engine === 'Oracle' ? ' FROM dual' : ''
  const result = await execute(request, { dataSourceId: id, databaseName, schemaName, sql: `SELECT '${marker}' AS recovery_marker${dual}` })
  expect(result.success, result.message).toBe(true)
  expect(String(firstValue(result.data))).toBe(marker)
}
function firstValue(rows?: Record<string, unknown>[]): unknown { return Object.values(rows?.[0] || {})[0] }
function longQuery(engine: string, marker: string): string {
  if (engine === 'MySQL') return `SELECT SLEEP(20) /* ${marker} */`
  if (engine === 'PostgreSQL') return `SELECT pg_sleep(20) /* ${marker} */`
  if (engine === 'SQLServer') return `SELECT TOP 1 a.name /* ${marker} */ FROM sys.all_objects a, sys.all_objects b, (SELECT TOP 16 name FROM sys.all_objects) c ORDER BY NEWID()`
  return `SELECT /* ${marker} */ COUNT(*) FROM all_objects a, all_objects b, all_objects c WHERE ROWNUM < 100000000`
}
