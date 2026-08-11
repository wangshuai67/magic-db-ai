import type {
  BenchmarkBaselineStatus,
  BenchmarkEnvironment,
  BenchmarkStatistics,
  ThresholdPolicy,
} from '../core'

export const BENCHMARK_CONFIG_SCHEMA_VERSION = '1.0' as const

export type LocalBenchmarkWorkloadId =
  | 'fixture.large-sql.generate'
  | 'fixture.large-schema.generate'
  | 'fixture.result-rows.generate'
  | 'fixture.redis-keys.generate'
  | 'fixture.mongo-documents.generate'

export interface LocalBenchmarkWorkloadConfig {
  readonly id: LocalBenchmarkWorkloadId
  readonly options?: Readonly<Record<string, string | number | boolean>>
}

export interface LocalBenchmarkSuiteConfig {
  readonly schemaVersion: typeof BENCHMARK_CONFIG_SCHEMA_VERSION
  readonly suiteName: string
  readonly runId: string
  readonly generatedAt: string
  readonly seed: string
  readonly buildType: BenchmarkEnvironment['buildType']
  readonly warmupIterations: number
  readonly sampleIterations: number
  readonly workloads: readonly LocalBenchmarkWorkloadConfig[]
}

export interface BenchmarkBaselineConfig {
  readonly schemaVersion: typeof BENCHMARK_CONFIG_SCHEMA_VERSION
  readonly status: BenchmarkBaselineStatus
  readonly metrics: Readonly<Record<string, BenchmarkStatistics>>
}

export interface BenchmarkThresholdConfig {
  readonly schemaVersion: typeof BENCHMARK_CONFIG_SCHEMA_VERSION
  readonly enforcement: 'advisory'
  readonly metrics: Readonly<Record<string, ThresholdPolicy>>
}

function assertRecord(value: unknown, label: string): asserts value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError(`${label} must be an object`)
  }
}

function readNonEmptyString(record: Record<string, unknown>, key: string): string {
  const value = record[key]
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new TypeError(`${key} must be a non-empty string`)
  }
  return value
}

function readPositiveInteger(record: Record<string, unknown>, key: string, allowZero = false): number {
  const value = record[key]
  const minimum = allowZero ? 0 : 1
  if (!Number.isInteger(value) || (value as number) < minimum) {
    throw new RangeError(`${key} must be an integer greater than or equal to ${minimum}`)
  }
  return value as number
}

function assertSchemaVersion(record: Record<string, unknown>, label: string): void {
  if (record.schemaVersion !== BENCHMARK_CONFIG_SCHEMA_VERSION) {
    throw new RangeError(`${label}.schemaVersion must be ${BENCHMARK_CONFIG_SCHEMA_VERSION}`)
  }
}

const workloadIds = new Set<LocalBenchmarkWorkloadId>([
  'fixture.large-sql.generate',
  'fixture.large-schema.generate',
  'fixture.result-rows.generate',
  'fixture.redis-keys.generate',
  'fixture.mongo-documents.generate',
])

function parseWorkload(value: unknown, index: number): LocalBenchmarkWorkloadConfig {
  assertRecord(value, `workloads[${index}]`)
  const id = readNonEmptyString(value, 'id') as LocalBenchmarkWorkloadId
  if (!workloadIds.has(id)) {
    throw new RangeError(`Unsupported benchmark workload id: ${id}`)
  }
  if (value.options !== undefined) {
    assertRecord(value.options, `workloads[${index}].options`)
    for (const [key, option] of Object.entries(value.options)) {
      if (!['string', 'number', 'boolean'].includes(typeof option) || (typeof option === 'number' && !Number.isFinite(option))) {
        throw new TypeError(`workloads[${index}].options.${key} must be a finite scalar value`)
      }
    }
  }
  return {
    id,
    options: value.options as Readonly<Record<string, string | number | boolean>> | undefined,
  }
}

export function parseBenchmarkSuiteConfig(value: unknown): LocalBenchmarkSuiteConfig {
  assertRecord(value, 'suite config')
  assertSchemaVersion(value, 'suite config')
  const generatedAt = readNonEmptyString(value, 'generatedAt')
  if (Number.isNaN(Date.parse(generatedAt))) {
    throw new RangeError('generatedAt must be an ISO-compatible date string')
  }
  const buildTypes = new Set<BenchmarkEnvironment['buildType']>([
    'development',
    'production',
    'ci',
    'packaged',
    'unknown',
  ])
  const buildType = readNonEmptyString(value, 'buildType') as BenchmarkEnvironment['buildType']
  if (!buildTypes.has(buildType)) {
    throw new RangeError(`Unsupported buildType: ${buildType}`)
  }
  if (!Array.isArray(value.workloads) || value.workloads.length === 0) {
    throw new RangeError('workloads must contain at least one workload')
  }
  const workloads = value.workloads.map(parseWorkload)
  const duplicate = workloads.find((workload, index) => workloads.findIndex(candidate => candidate.id === workload.id) !== index)
  if (duplicate) {
    throw new RangeError(`Duplicate benchmark workload id: ${duplicate.id}`)
  }

  return {
    schemaVersion: BENCHMARK_CONFIG_SCHEMA_VERSION,
    suiteName: readNonEmptyString(value, 'suiteName'),
    runId: readNonEmptyString(value, 'runId'),
    generatedAt: new Date(generatedAt).toISOString(),
    seed: readNonEmptyString(value, 'seed'),
    buildType,
    warmupIterations: readPositiveInteger(value, 'warmupIterations', true),
    sampleIterations: readPositiveInteger(value, 'sampleIterations'),
    workloads,
  }
}

function parseStatistics(value: unknown, metricId: string): BenchmarkStatistics {
  assertRecord(value, `baseline metric ${metricId}`)
  const keys: Array<keyof BenchmarkStatistics> = [
    'sampleCount',
    'min',
    'max',
    'mean',
    'p50',
    'p95',
    'standardDeviation',
  ]
  const parsed = Object.fromEntries(keys.map(key => {
    const entry = value[key]
    if (typeof entry !== 'number' || !Number.isFinite(entry) || entry < 0) {
      throw new RangeError(`baseline metric ${metricId}.${key} must be a finite non-negative number`)
    }
    if (key === 'sampleCount' && (!Number.isInteger(entry) || entry < 1)) {
      throw new RangeError(`baseline metric ${metricId}.sampleCount must be a positive integer`)
    }
    return [key, entry]
  }))
  return parsed as unknown as BenchmarkStatistics
}

export function parseBenchmarkBaselineConfig(value: unknown): BenchmarkBaselineConfig {
  assertRecord(value, 'baseline config')
  assertSchemaVersion(value, 'baseline config')
  if (!['none', 'candidate', 'formal'].includes(String(value.status))) {
    throw new RangeError('baseline config.status must be none, candidate, or formal')
  }
  assertRecord(value.metrics, 'baseline config.metrics')
  const metrics = Object.fromEntries(
    Object.entries(value.metrics)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([metricId, statistics]) => [metricId, parseStatistics(statistics, metricId)]),
  )
  return {
    schemaVersion: BENCHMARK_CONFIG_SCHEMA_VERSION,
    status: value.status as BenchmarkBaselineStatus,
    metrics,
  }
}

function parseThresholdPolicy(value: unknown, metricId: string): ThresholdPolicy {
  assertRecord(value, `threshold metric ${metricId}`)
  const policy: {
    checks?: ThresholdPolicy['checks']
    maxRegressionPercent?: number
    baselineStatistic?: ThresholdPolicy['baselineStatistic']
  } = {}
  if (value.checks !== undefined) {
    if (!Array.isArray(value.checks)) {
      throw new TypeError(`threshold metric ${metricId}.checks must be an array`)
    }
    policy.checks = value.checks.map((entry, index) => {
      assertRecord(entry, `threshold metric ${metricId}.checks[${index}]`)
      if (!['min', 'max', 'mean', 'p50', 'p95', 'standardDeviation'].includes(String(entry.statistic))) {
        throw new RangeError(`threshold metric ${metricId}.checks[${index}].statistic is unsupported`)
      }
      if (!['lte', 'gte'].includes(String(entry.operator))) {
        throw new RangeError(`threshold metric ${metricId}.checks[${index}].operator is unsupported`)
      }
      if (typeof entry.limit !== 'number' || !Number.isFinite(entry.limit) || entry.limit < 0) {
        throw new RangeError(`threshold metric ${metricId}.checks[${index}].limit must be non-negative`)
      }
      if (entry.label !== undefined && (typeof entry.label !== 'string' || entry.label.trim().length === 0)) {
        throw new TypeError(`threshold metric ${metricId}.checks[${index}].label must be non-empty`)
      }
      return {
        statistic: entry.statistic as NonNullable<ThresholdPolicy['checks']>[number]['statistic'],
        operator: entry.operator as NonNullable<ThresholdPolicy['checks']>[number]['operator'],
        limit: entry.limit,
        label: entry.label as string | undefined,
      }
    })
  }
  if (value.maxRegressionPercent !== undefined) {
    if (typeof value.maxRegressionPercent !== 'number' || !Number.isFinite(value.maxRegressionPercent) || value.maxRegressionPercent < 0) {
      throw new RangeError(`threshold metric ${metricId}.maxRegressionPercent must be non-negative`)
    }
    policy.maxRegressionPercent = value.maxRegressionPercent
  }
  if (value.baselineStatistic !== undefined) {
    if (!['mean', 'p50', 'p95'].includes(String(value.baselineStatistic))) {
      throw new RangeError(`threshold metric ${metricId}.baselineStatistic is unsupported`)
    }
    policy.baselineStatistic = value.baselineStatistic as ThresholdPolicy['baselineStatistic']
  }
  return policy
}

export function parseBenchmarkThresholdConfig(value: unknown): BenchmarkThresholdConfig {
  assertRecord(value, 'threshold config')
  assertSchemaVersion(value, 'threshold config')
  if (value.enforcement !== 'advisory') {
    throw new RangeError('threshold config.enforcement must remain advisory')
  }
  assertRecord(value.metrics, 'threshold config.metrics')
  const metrics = Object.fromEntries(
    Object.entries(value.metrics)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([metricId, policy]) => [metricId, parseThresholdPolicy(policy, metricId)]),
  )
  return {
    schemaVersion: BENCHMARK_CONFIG_SCHEMA_VERSION,
    enforcement: 'advisory',
    metrics,
  }
}
