import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const source = readFileSync(resolve(process.cwd(), 'e2e/tests/37-four-db-connection-recovery.spec.ts'), 'utf8')

describe('four database connection recovery E2E contract', () => {
  it('requires all four configured databases without runtime skips', () => {
    expect(source).toContain('ENABLE_FOUR_DB_MATRIX')
    expect(source).toContain('requireFourDbConfigs()')
    expect(source).not.toMatch(/test\.skip\(true/)
    expect(source).not.toMatch(/slice\(0,\s*2\)/)
  })

  it('tests valid, invalid credential, invalid port, saved update, and metadata recovery', () => {
    expect(source).toContain('invalidCredential')
    expect(source).toContain('missing_${RUN_ID}')
    expect(source).toContain("host: '127.0.0.1'")
    expect(source).toContain('port: 1')
    expect(source).toContain('updateConnection(request, dataSourceId, invalidPort)')
    expect(source).toContain('apiGetDatabases')
  })

  it('deletes the temporary datasource and verifies residue', () => {
    expect(source).toContain('apiDeleteDataSource')
    expect(source).toContain('apiGetDataSourceList')
    expect(source).toContain('connection datasource residue=')
    expect(source).toContain('runCleanupActions')
  })
})
