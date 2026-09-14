import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const monitorSource = readFileSync(
  resolve(process.cwd(), 'e2e/tests/20-server-monitor-real-execution.spec.ts'),
  'utf8',
)
const helperSource = readFileSync(
  resolve(process.cwd(), 'e2e/helpers/tools-helpers.ts'),
  'utf8',
)

describe('four database monitoring E2E contract', () => {
  it('uses the fixed four-database configuration gate for monitoring targets', () => {
    expect(monitorSource).toContain('requireFourDbConfigs()')
    for (const engine of ['MySQL', 'PostgreSQL', 'SQLServer', 'Oracle']) {
      expect(monitorSource).toContain(`engine: '${engine}'`)
    }
    expect(monitorSource).toContain('prepareConfiguredToolDataSource(')
    expect(monitorSource).not.toContain("prepareToolDataSource(request, 'server-monitor-entry'")
  })

  it('does not turn missing release-database configuration into a skipped pass', () => {
    expect(monitorSource).not.toMatch(/test\.skip\(true, `\$\{dialect\.dbType\} 无可用配置/)
    expect(monitorSource).toContain('四库监控门禁缺少')
  })

  it('verifies a real datasource disconnect and recovery instead of only mocking an endpoint', () => {
    expect(monitorSource).toContain("host: '127.0.0.1'")
    expect(monitorSource).toContain('port: 1')
    expect(monitorSource).toContain("真实断线后的监控状态请求不能报告成功")
    expect(monitorSource).toContain('updateMonitorDataSource(request, dsId, { ...db, name })')
    expect(monitorSource).toContain('recoveredStatusBody.code')
  })

  it('keeps writable fixture authorization separate from read-only monitoring setup', () => {
    const writableStart = helperSource.indexOf('export async function prepareToolDataSource(')
    const monitoringStart = helperSource.indexOf('export async function prepareConfiguredToolDataSource(')
    expect(writableStart).toBeGreaterThanOrEqual(0)
    expect(monitoringStart).toBeGreaterThan(writableStart)

    const writableSource = helperSource.slice(writableStart, monitoringStart)
    const monitoringSource = helperSource.slice(monitoringStart)
    expect(writableSource).toContain('findWritableTestServerEntry')
    expect(writableSource).toContain('loadTestServerInventory')
    expect(monitoringSource).not.toContain('findWritableTestServerEntry')
    expect(monitoringSource).not.toContain('loadTestServerInventory')
  })
})
