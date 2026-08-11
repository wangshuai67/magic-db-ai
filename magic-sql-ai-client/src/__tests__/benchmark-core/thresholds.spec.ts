import { describe, expect, it } from 'vitest'
import {
  calculateRegressionPercent,
  calculateStatistics,
  evaluateThresholds,
  thresholdExitCode,
} from '../../../benchmarks/core'

describe('benchmark threshold evaluation', () => {
  it('treats exact inclusive absolute limits as passing', () => {
    const statistics = calculateStatistics([10, 10, 10])
    const evaluation = evaluateThresholds(statistics, 'lower-is-better', {
      checks: [
        { statistic: 'p95', operator: 'lte', limit: 10 },
        { statistic: 'mean', operator: 'gte', limit: 10 },
      ],
    })

    expect(evaluation).toEqual({
      status: 'pass',
      baselineChangePercent: null,
      violations: [],
    })
    expect(thresholdExitCode([evaluation])).toBe(0)
  })

  it('reports each failed absolute budget and produces failure exit code', () => {
    const evaluation = evaluateThresholds(calculateStatistics([10, 20, 30]), 'lower-is-better', {
      checks: [
        { statistic: 'p50', operator: 'lte', limit: 19 },
        { statistic: 'p95', operator: 'lte', limit: 25, label: 'P95 latency budget exceeded' },
      ],
    })

    expect(evaluation.status).toBe('fail')
    expect(evaluation.violations).toEqual([
      expect.objectContaining({ kind: 'absolute', statistic: 'p50', actual: 20, limit: 19 }),
      expect.objectContaining({ kind: 'absolute', statistic: 'p95', message: 'P95 latency budget exceeded' }),
    ])
    expect(thresholdExitCode([evaluation])).toBe(1)
  })

  it('uses direction-aware regression percentages for latency and throughput', () => {
    expect(calculateRegressionPercent(110, 100, 'lower-is-better')).toBeCloseTo(10)
    expect(calculateRegressionPercent(90, 100, 'lower-is-better')).toBeCloseTo(-10)
    expect(calculateRegressionPercent(90, 100, 'higher-is-better')).toBeCloseTo(10)
    expect(calculateRegressionPercent(110, 100, 'higher-is-better')).toBeCloseTo(-10)

    const latency = evaluateThresholds(
      calculateStatistics([115]),
      'lower-is-better',
      { maxRegressionPercent: 10, baselineStatistic: 'p95' },
      calculateStatistics([100]),
    )
    expect(latency.status).toBe('fail')
    expect(latency.baselineChangePercent).toBeCloseTo(15)
    expect(latency.violations[0]).toMatchObject({ kind: 'regression', limit: 10 })
  })

  it('fails configuration when a regression budget has no usable baseline', () => {
    const missing = evaluateThresholds(
      calculateStatistics([10]),
      'lower-is-better',
      { maxRegressionPercent: 5 },
    )
    const zero = evaluateThresholds(
      calculateStatistics([10]),
      'lower-is-better',
      { maxRegressionPercent: 5 },
      calculateStatistics([0]),
    )

    expect(missing).toMatchObject({ status: 'fail', baselineChangePercent: null })
    expect(missing.violations[0]).toMatchObject({ kind: 'configuration' })
    expect(zero.violations[0]?.message).toContain('greater than zero')
    expect(calculateRegressionPercent(10, 0, 'lower-is-better')).toBeNull()
  })

  it('marks metrics without any budget as unbudgeted but not failed', () => {
    const evaluation = evaluateThresholds(calculateStatistics([1, 2, 3]), 'lower-is-better')
    expect(evaluation.status).toBe('unbudgeted')
    expect(thresholdExitCode([evaluation])).toBe(0)
  })
})
