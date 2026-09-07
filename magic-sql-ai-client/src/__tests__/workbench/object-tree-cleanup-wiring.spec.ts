import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const source = readFileSync(
  resolve(__dirname, '../../../e2e/tests/51-test-server-object-tree-real.spec.ts'),
  'utf8',
)

describe('真实对象树 fixture 清理接线', () => {
  it('cleanup 失败后仍独立执行残留核验', () => {
    const cleanup = source.indexOf('await registered.plan.cleanup()')
    const verify = source.indexOf('await registered.plan.verifyRemoved()', cleanup)
    const nextCleanupStage = source.indexOf("stage: 'temporary datasource cleanup'", verify)

    expect(cleanup).toBeGreaterThanOrEqual(0)
    expect(verify).toBeGreaterThan(cleanup)
    expect(source.slice(cleanup, verify)).toContain("stage: 'fixture cleanup execution'")
    expect(source.slice(verify, nextCleanupStage)).toContain(
      "stage: 'fixture cleanup residue verification'",
    )
  })

  it('清理审计失败不占用 22 条数据库主结果名额', () => {
    expect(source).toContain(
      "record.dbType !== 'ALL' && !record.stage.startsWith('fixture cleanup ')",
    )
    expect(source).toContain(
      "expect(audit.filter(record => record.status !== 'PASS')",
    )
  })
})
