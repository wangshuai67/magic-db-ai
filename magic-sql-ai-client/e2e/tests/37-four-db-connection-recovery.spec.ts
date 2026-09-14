import { expect, test, type APIRequestContext } from '../fixtures/authenticated.fixture'
import {
  apiCreateDataSource,
  apiDeleteDataSource,
  apiGetDatabases,
  apiGetDataSourceList,
} from '../helpers/api-helpers'
import { runCleanupActions } from '../helpers/cleanup-helpers'
import { requireFourDbConfigs, selectedFourDbEngines } from '../config/four-db-matrix'
import { getDatabaseByType, type DatabaseConfig } from '../config/databases'

const ENABLED = /^(1|true|yes|on)$/i.test(process.env.ENABLE_FOUR_DB_MATRIX?.trim() || '')
const API_BASE_URL = `${process.env.TEST_BASE_URL || 'http://localhost:18080'}/api`
const RUN_ID = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
const TARGETS = selectedFourDbEngines()

test.skip(!ENABLED, '四库真实矩阵需显式设置 ENABLE_FOUR_DB_MATRIX=1')
test.describe.configure({ mode: 'serial' })

test('四库连接恢复配置门禁', () => {
  const configured = requireFourDbConfigs()
  expect(configured.map(target => target.engine)).toEqual(TARGETS)
  if (!process.env.E2E_FOUR_DB_ONLY) expect(configured).toHaveLength(4)
})

for (const engine of TARGETS) {
  test(`[${engine}] 有效连接 + 错误凭据/端口 + 保存配置恢复 + 元数据恢复`, async ({ request }) => {
    test.setTimeout(120_000)
    const config = getDatabaseByType(engine)
    if (!config) throw new Error(`Four-database connection recovery gate BLOCKED: ${engine} configuration is unavailable`)

    const name = `E2E-FourDB-Connection-${engine}-${RUN_ID}`
    let dataSourceId: number | undefined
    let primaryError: unknown
    try {
      dataSourceId = await apiCreateDataSource(request, { ...config, name })
      expect((await testSavedConnection(request, dataSourceId)).connected).toBe(true)

      const invalidCredential = connectionPayload(config, `${name}-invalid-user`, {
        username: `missing_${RUN_ID}`,
      })
      expect((await testUnsavedConnection(request, invalidCredential)).connected).toBe(false)

      const invalidPort = connectionPayload(config, `${name}-invalid-port`, {
        host: '127.0.0.1',
        port: 1,
        url: undefined,
      })
      expect((await testUnsavedConnection(request, invalidPort)).connected).toBe(false)

      await updateConnection(request, dataSourceId, invalidPort)
      expect((await testSavedConnection(request, dataSourceId)).connected).toBe(false)

      await updateConnection(request, dataSourceId, connectionPayload(config, name))
      expect((await testSavedConnection(request, dataSourceId)).connected).toBe(true)
      expect(await apiGetDatabases(request, dataSourceId)).not.toHaveLength(0)
    } catch (error) {
      primaryError = error
      throw error
    } finally {
      const cleanup = []
      if (dataSourceId) {
        cleanup.push({
          label: `${engine} delete connection recovery datasource ${dataSourceId}`,
          run: () => apiDeleteDataSource(request, dataSourceId!),
        })
      }
      cleanup.push({
        label: `${engine} connection recovery datasource residue`,
        run: async () => {
          const residue = (await apiGetDataSourceList(request)).filter(item => item.name === name)
          if (residue.length) throw new Error(`${engine} connection datasource residue=${residue.length}`)
        },
      })
      try {
        await runCleanupActions(cleanup, `${engine} four-db connection recovery`)
      } catch (cleanupError) {
        if (primaryError) throw new AggregateError([primaryError, cleanupError], `${engine} test and cleanup both failed`)
        throw cleanupError
      }
    }
  })
}

function connectionPayload(
  config: DatabaseConfig,
  name: string,
  patch: Partial<DatabaseConfig> = {},
): DatabaseConfig {
  return { ...config, name, ...patch }
}

async function testUnsavedConnection(request: APIRequestContext, data: DatabaseConfig): Promise<ConnectionTestResult> {
  const response = await request.post(`${API_BASE_URL}/datasource/test`, { data, timeout: 30_000 })
  return readBooleanResult(response, '未保存连接测试')
}

async function testSavedConnection(request: APIRequestContext, id: number): Promise<ConnectionTestResult> {
  const response = await request.post(`${API_BASE_URL}/datasource/${id}/test`, { timeout: 30_000 })
  return readBooleanResult(response, `已保存连接 ${id} 测试`)
}

async function updateConnection(request: APIRequestContext, id: number, data: DatabaseConfig): Promise<void> {
  const response = await request.put(`${API_BASE_URL}/datasource/${id}`, { data, timeout: 30_000 })
  const body = await response.json() as { code?: number; message?: string }
  expect(response.ok(), body.message).toBe(true)
  expect(body.code, body.message).toBe(200)
}

type ConnectionTestResult = { connected: boolean; message: string }

async function readBooleanResult(
  response: Awaited<ReturnType<APIRequestContext['post']>>,
  operation: string,
): Promise<ConnectionTestResult> {
  const body = await response.json() as { code?: number; message?: string; data?: boolean }
  if (body.code === 200) {
    expect(response.ok(), `${operation}: ${body.message}`).toBe(true)
    expect(typeof body.data, `${operation} 必须返回 boolean`).toBe('boolean')
    return { connected: body.data!, message: body.message || '' }
  }
  expect(body.code, `${operation} 失败必须返回明确业务码`).toBeGreaterThanOrEqual(400)
  expect(body.message, `${operation} 失败必须返回错误原因`).toBeTruthy()
  return { connected: false, message: body.message || '' }
}
