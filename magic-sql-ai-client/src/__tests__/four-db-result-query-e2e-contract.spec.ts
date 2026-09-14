import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const source = readFileSync(resolve(process.cwd(), 'e2e/tests/33-four-db-result-query.spec.ts'), 'utf8')

describe('four database result-query E2E contract', () => {
  it('requires explicit real-matrix enablement and a strict four-database configuration gate', () => {
    expect(source).toContain('ENABLE_FOUR_DB_MATRIX')
    expect(source).toContain('requireFourDbConfigs()')
    expect(source).not.toMatch(/test\.skip\(!(?:dbCfg|config)/)
    expect(source).not.toMatch(/TARGET_DATASOURCE_ID\s*=\s*1/)
  })

  it('executes page and count for LIKE, NULL, IN, pagination, and literal special characters', () => {
    expect(source).toContain('apiQueryResultPage')
    expect(source).toContain('apiCountResultRows')
    for (const operator of ['EQ', 'NE', 'GT', 'GTE', 'LT', 'LTE', 'CONTAINS', 'STARTS_WITH', 'ENDS_WITH', 'BETWEEN', 'IN', 'IS_NULL', 'IS_NOT_NULL']) {
      expect(source).toContain(`operator: '${operator}'`)
    }
    expect(source).toContain("value: '!50%_'")
    expect(source).toContain("value: '\\\\'")
    expect(source).toContain('offset: 1')
    expect(source).toContain('limit: 1')
  })

  it('performs UI database filtering and enforces cleanup residue verification', () => {
    expect(source).toContain("getByTestId('result-query-mode-database')")
    expect(source).toContain('/api/sql/result-query/page')
    expect(source).toContain('/api/sql/result-query/count')
    expect(source).toContain('forced result-query failure')
    expect(source).toContain("filter({ hasText: '清空' })")
    expect(source).toContain('runCleanupActions')
    expect(source).toContain('cleanup residue=')
    expect(source).toContain('apiDeleteDataSource')
  })
})
