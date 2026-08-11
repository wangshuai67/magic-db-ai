import { describe, expect, it } from 'vitest'
import { calculatePercentile, calculateStatistics } from '../../../benchmarks/core'

describe('benchmark statistics', () => {
  it('calculates interpolated P50/P95, mean and population deviation without mutating samples', () => {
    const samples = [4, 1, 3, 2]

    const statistics = calculateStatistics(samples)

    expect(samples).toEqual([4, 1, 3, 2])
    expect(statistics).toEqual({
      sampleCount: 4,
      min: 1,
      max: 4,
      mean: 2.5,
      p50: 2.5,
      p95: 3.8499999999999996,
      standardDeviation: Math.sqrt(1.25),
    })
  })

  it('uses the only sample for every percentile boundary', () => {
    expect(calculateStatistics([12.5])).toEqual({
      sampleCount: 1,
      min: 12.5,
      max: 12.5,
      mean: 12.5,
      p50: 12.5,
      p95: 12.5,
      standardDeviation: 0,
    })
    expect(calculatePercentile([10, 20], 0)).toBe(10)
    expect(calculatePercentile([10, 20], 1)).toBe(20)
    expect(calculatePercentile([10, 20], 0.95)).toBe(19.5)
  })

  it('rejects empty, negative and non-finite samples and invalid percentile bounds', () => {
    expect(() => calculateStatistics([])).toThrow('At least one benchmark sample is required')
    expect(() => calculateStatistics([1, -1])).toThrow('index 1')
    expect(() => calculateStatistics([Number.NaN])).toThrow('index 0')
    expect(() => calculatePercentile([1], 1.01)).toThrow('between 0 and 1')
  })
})
