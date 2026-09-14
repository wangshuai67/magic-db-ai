import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
const source = readFileSync(resolve(process.cwd(), 'e2e/tests/43-four-db-sql-stability.spec.ts'), 'utf8')
describe('four database SQL stability E2E contract', () => {
  it('uses a strict four-database gate without runtime skip', () => {
    expect(source).toContain('requireFourDbConfigs()')
    expect(source).not.toMatch(/test\.skip\(true/)
  })
  it('verifies two query results and explicit timeout/cancel terminal states', () => {
    expect(source).toContain('batch.batchItems')
    expect(source).toContain('toHaveLength(2)')
    expect(source).toContain("toBe('timed_out')")
    expect(source).toContain("toBe('cancelled')")
    expect(source).toContain('cancelRequested')
    expect(source).toContain('executionId')
  })
  it('runs recovery queries after timeout and cancel and cleans residue', () => {
    expect(source).toContain("'after_timeout'")
    expect(source).toContain("'after_cancel'")
    expect(source).toContain('SQL stability datasource residue')
  })
})
