import { describe, it, expect } from 'vitest'
import { lagBarInfo } from '../modules/kafka/brokerGraph'

/**
 * Consumer group lag visualization helper tests.
 * Tests cover the lagBarInfo function as it's used in the consumer group
 * tab's lag bar (both the offsets table and the details drawer).
 */
describe('lagBarInfo — consumer group lag visualization', () => {
  it('no lag → 0%, not danger', () => {
    const r = lagBarInfo(0, 500)
    expect(r.percent).toBe(0)
    expect(r.danger).toBe(false)
  })

  it('lag equals logEndOffset → 100%, danger', () => {
    const r = lagBarInfo(100, 100)
    expect(r.percent).toBe(100)
    expect(r.danger).toBe(true)
  })

  it('danger threshold is 50% (≥50 = danger)', () => {
    expect(lagBarInfo(49, 100).danger).toBe(false)
    expect(lagBarInfo(50, 100).danger).toBe(true)
    expect(lagBarInfo(51, 100).danger).toBe(true)
  })

  it('zero logEndOffset returns 0% not danger', () => {
    const r = lagBarInfo(100, 0)
    expect(r.percent).toBe(0)
    expect(r.danger).toBe(false)
  })

  it('result percent is always in [0, 100]', () => {
    expect(lagBarInfo(99999, 100).percent).toBe(100)
    expect(lagBarInfo(-1, 100).percent).toBe(0)
  })

  it('small lag on large end offset → small percent, not danger', () => {
    const r = lagBarInfo(10, 10000)
    expect(r.percent).toBeLessThan(1)
    expect(r.danger).toBe(false)
  })

  it('exactly half lag → 50%, danger', () => {
    const r = lagBarInfo(500, 1000)
    expect(r.percent).toBe(50)
    expect(r.danger).toBe(true)
  })
})
