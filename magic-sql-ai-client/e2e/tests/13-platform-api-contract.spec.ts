/**
 * E2E/API 测试：平台只读 API 契约
 * 目标：用比 UI E2E 更快的方式覆盖平台关键只读端点，尽早发现后端契约断裂。
 */

import { test, expect, type APIRequestContext } from '../fixtures/authenticated.fixture'

const BASE_URL = process.env.TEST_BASE_URL || 'http://localhost:18080'

async function getResult<T>(request: APIRequestContext, path: string): Promise<T> {
  const res = await request.get(`${BASE_URL}${path}`)
  expect(res.ok(), `${path} HTTP status`).toBe(true)
  const json = await res.json()
  expect(json, `${path} should return Result wrapper`).toHaveProperty('data')
  return json.data as T
}

test.describe('平台 API 契约 - 只读冒烟', () => {
  test('[API smoke] 数据源列表返回数组', async ({ request }) => {
    const list = await getResult<unknown[]>(request, '/api/datasource/list')
    expect(Array.isArray(list)).toBe(true)
  })

  test('[API smoke] 数据库类型包含关系型和 NoSQL', async ({ request }) => {
    const types = await getResult<Array<{ name: string; displayName: string }>>(request, '/api/db-types')
    const names = types.map((t) => t.name.toUpperCase())
    expect(names).toContain('MYSQL')
    expect(names).toContain('REDIS')
    expect(names).toContain('MONGODB_NATIVE')
    expect(names).not.toContain('MONGODB')
  })

  test('[API smoke] 驱动中心列表包含基础字段', async ({ request }) => {
    const drivers = await getResult<Array<{ key?: string; name?: string; driverClass?: string }>>(request, '/api/drivers?includeDisabled=true')
    expect(Array.isArray(drivers)).toBe(true)
    expect(drivers.length).toBeGreaterThan(0)
    expect(drivers.some((d) => d.key || d.name || d.driverClass)).toBe(true)
  })

  test('[API smoke] SQL 安全设置契约稳定', async ({ request }) => {
    const safety = await getResult<{ guardEnabled: boolean; readOnlyDefault: boolean }>(request, '/api/settings/sql-safety')
    expect(typeof safety.guardEnabled).toBe('boolean')
    expect(typeof safety.readOnlyDefault).toBe('boolean')
  })

  test('[API smoke] 全局设置可读取并保持 JSON 字符串契约', async ({ request }) => {
    const value = await getResult<string | null>(request, '/api/settings?key=global')
    if (value) {
      expect(() => JSON.parse(value)).not.toThrow()
    }
  })

  test('[API smoke] AI 供应商列表和模板可读取', async ({ request }) => {
    const providers = await getResult<unknown[]>(request, '/api/ai/provider-configs/all')
    const templates = await getResult<unknown[]>(request, '/api/ai/provider-configs/templates')
    expect(Array.isArray(providers)).toBe(true)
    expect(Array.isArray(templates)).toBe(true)
  })

  test('[API smoke] 工具使用记录分页契约稳定', async ({ request }) => {
    const page = await getResult<{ records?: unknown[]; total?: number; current?: number; size?: number }>(
      request,
      '/api/tool-records?page=1&pageSize=5'
    )
    expect(Array.isArray(page.records)).toBe(true)
    expect(typeof page.total).toBe('number')
  })
})
