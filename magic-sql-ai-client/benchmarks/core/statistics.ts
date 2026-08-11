import type { BenchmarkStatistics } from './types'

function assertValidSample(value: number, index: number): void {
  if (!Number.isFinite(value) || value < 0) {
    throw new RangeError(`Benchmark sample at index ${index} must be a finite non-negative number`)
  }
}

export function calculatePercentile(sortedSamples: readonly number[], percentile: number): number {
  if (sortedSamples.length === 0) {
    throw new RangeError('At least one benchmark sample is required')
  }
  if (!Number.isFinite(percentile) || percentile < 0 || percentile > 1) {
    throw new RangeError('Percentile must be between 0 and 1')
  }

  const position = (sortedSamples.length - 1) * percentile
  const lowerIndex = Math.floor(position)
  const upperIndex = Math.ceil(position)
  const lowerValue = sortedSamples[lowerIndex]
  const upperValue = sortedSamples[upperIndex]

  if (lowerValue === undefined || upperValue === undefined) {
    throw new RangeError('Percentile position is outside the sample range')
  }
  if (lowerIndex === upperIndex) {
    return lowerValue
  }

  return lowerValue + (upperValue - lowerValue) * (position - lowerIndex)
}

export function calculateStatistics(samples: readonly number[]): BenchmarkStatistics {
  if (samples.length === 0) {
    throw new RangeError('At least one benchmark sample is required')
  }

  samples.forEach(assertValidSample)
  const sortedSamples = [...samples].sort((left, right) => left - right)
  const sum = sortedSamples.reduce((total, sample) => total + sample, 0)
  const mean = sum / sortedSamples.length
  const variance = sortedSamples.reduce((total, sample) => total + (sample - mean) ** 2, 0)
    / sortedSamples.length

  return {
    sampleCount: sortedSamples.length,
    min: sortedSamples[0] as number,
    max: sortedSamples[sortedSamples.length - 1] as number,
    mean,
    p50: calculatePercentile(sortedSamples, 0.5),
    p95: calculatePercentile(sortedSamples, 0.95),
    standardDeviation: Math.sqrt(variance),
  }
}
