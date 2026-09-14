import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const source = readFileSync(resolve(process.cwd(), 'e2e/tests/36-four-db-bi-dashboard.spec.ts'), 'utf8')

describe('four database BI dashboard E2E contract', () => {
  it('requires the strict four-database gate without runtime skips', () => {
    expect(source).toContain('ENABLE_FOUR_DB_MATRIX')
    expect(source).toContain('requireFourDbConfigs()')
    expect(source).not.toMatch(/test\.skip\(true/)
    expect(source).not.toMatch(/slice\(0,\s*2\)/)
  })

  it('persists a real widget contract and validates list, detail, update, and delete', () => {
    for (const method of ["'POST'", "'GET'", "'PUT'", "'DELETE'"]) {
      expect(source).toContain(method)
    }
    expect(source).toContain('/bi/dashboard/list')
    expect(source).toContain("chartMode: 'table'")
    expect(source).toContain("['bar', 'column', 'line', 'pie']")
    expect(source).toContain("getByRole('button', { name: '导出 HTML'")
    expect(source).toContain('download.suggestedFilename()')
    expect(source).toContain('persistedWidgets[0].sql')
  })

  it('refreshes from changed database data and enforces dashboard/table cleanup', () => {
    expect(source).toContain('refresh-value')
    expect(source).toContain('expect(refreshed.data).toHaveLength(5)')
    expect(source).toContain('BI dashboard cleanup residue')
    expect(source).toContain('BI table cleanup residue=')
    expect(source).toContain('apiDeleteDataSource')
  })
})
