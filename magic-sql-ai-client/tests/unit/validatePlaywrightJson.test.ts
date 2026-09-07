import { describe, expect, it } from 'vitest'
import {
  summarizePlaywrightReport,
  validatePlaywrightReport,
} from '../../scripts/validate-playwright-json.mjs'

function reportWithStats(stats: Record<string, number>, errors: unknown[] = []) {
  return {
    suites: [],
    stats,
    errors,
  }
}

describe('validatePlaywrightReport', () => {
  it('accepts a successful report with executed tests', () => {
    const report = reportWithStats({ expected: 3, skipped: 1, unexpected: 0, flaky: 0 })

    expect(validatePlaywrightReport(report)).toEqual({
      discovered: 4,
      executed: 3,
      skipped: 1,
      failed: 0,
      flaky: 0,
      reportErrors: 0,
    })
  })

  it('rejects a report containing failed tests', () => {
    const report = reportWithStats({ expected: 1, skipped: 0, unexpected: 2, flaky: 0 })

    expect(() => validatePlaywrightReport(report)).toThrow('failed=2')
  })

  it('rejects a report with no discovered tests', () => {
    const report = reportWithStats({ expected: 0, skipped: 0, unexpected: 0, flaky: 0 })

    expect(() => validatePlaywrightReport(report)).toThrow('0 executed (no tests discovered)')
  })

  it('rejects a report where every discovered test is skipped', () => {
    const report = reportWithStats({ expected: 0, skipped: 2, unexpected: 0, flaky: 0 })

    expect(() => validatePlaywrightReport(report)).toThrow('all 2 tests skipped')
  })

  it('counts top-level report.errors as failures', () => {
    const report = reportWithStats(
      { expected: 2, skipped: 0, unexpected: 0, flaky: 0 },
      [{ message: 'global setup failed' }],
    )

    expect(summarizePlaywrightReport(report)).toMatchObject({
      discovered: 2,
      executed: 2,
      failed: 1,
      reportErrors: 1,
    })
    expect(() => validatePlaywrightReport(report)).toThrow('failed=1')
  })
})
