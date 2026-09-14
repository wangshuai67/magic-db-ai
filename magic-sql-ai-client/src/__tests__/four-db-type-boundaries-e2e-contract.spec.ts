import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const source = readFileSync(resolve(process.cwd(), 'e2e/tests/40-four-db-type-boundaries.spec.ts'), 'utf8')

describe('four database type boundary E2E contract', () => {
  it('requires the strict four-database gate without runtime skips', () => {
    expect(source).toContain('requireFourDbConfigs()')
    expect(source).not.toMatch(/test\.skip\(true/)
  })

  it('covers exact numerics, Unicode, null, long text, binary, and timestamp values', () => {
    for (const token of ['BIG_INTEGER', 'DECIMAL_VALUE', 'Emoji', 'NULLABLE_VALUE', 'BINARY_BASE64', 'TIMESTAMP_PREFIX']) {
      expect(source).toContain(token)
    }
    expect(source).toContain("expect(String(row.BIG_VALUE)).toBe(BIG_INTEGER)")
    expect(source).toContain("expect(String(row.DECIMAL_VALUE)).toBe(DECIMAL_VALUE)")
  })

  it('checks duplicate/type errors, recovery, and residue cleanup', () => {
    expect(source).toContain('重复主键必须失败')
    expect(source).toContain('非法数值类型必须失败')
    expect(source).toContain('SELECT COUNT(*) AS row_count')
    expect(source).toContain('type table residue=')
    expect(source).toContain('type datasource residue=')
  })
})
