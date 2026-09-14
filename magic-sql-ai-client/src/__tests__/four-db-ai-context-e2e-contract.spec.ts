import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const source = readFileSync(resolve(process.cwd(), 'e2e/tests/35-four-db-ai-context.spec.ts'), 'utf8')

describe('four database AI context E2E contract', () => {
  it('requires the strict four-database gate and never silently skips a missing target', () => {
    expect(source).toContain('ENABLE_FOUR_DB_MATRIX')
    expect(source).toContain('requireFourDbConfigs()')
    expect(source).not.toMatch(/test\.skip\(true/)
    expect(source).not.toMatch(/slice\(0,\s*2\)/)
  })

  it('uses real natural-language and SQL schema context endpoints', () => {
    expect(source).toContain('/metadata/smart-schema-context')
    expect(source).toContain('/metadata/sql-schema-context')
    expect(source).toContain('assertSchemaHint(smart, expectedTable)')
    expect(source).toContain('assertSchemaHint(exact, expectedTable)')
    expect(source).toContain("for (const column of ['id', 'name', 'note'])")
  })

  it('executes a real read-only query and enforces cleanup residue verification', () => {
    expect(source).toContain('apiExecuteSelect')
    expect(source).toContain('expect(selected.data).toHaveLength(4)')
    expect(source).toContain('runCleanupActions')
    expect(source).toContain('AI context cleanup residue=')
    expect(source).toContain('apiDeleteDataSource')
  })
})
