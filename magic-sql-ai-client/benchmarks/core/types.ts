export type PerformanceDirection = 'lower-is-better' | 'higher-is-better'

export type StatisticName = 'min' | 'max' | 'mean' | 'p50' | 'p95' | 'standardDeviation'

export interface BenchmarkStatistics {
  readonly sampleCount: number
  readonly min: number
  readonly max: number
  readonly mean: number
  readonly p50: number
  readonly p95: number
  readonly standardDeviation: number
}

export interface BenchmarkEnvironment {
  readonly os: string
  readonly osVersion?: string
  readonly architecture: string
  readonly cpuModel: string
  readonly logicalCpuCount: number
  readonly memoryBytes: number
  readonly nodeVersion: string
  readonly javaVersion?: string
  readonly buildType: 'development' | 'production' | 'ci' | 'packaged' | 'unknown'
  readonly commit?: string
  readonly branch?: string
  readonly tags?: Readonly<Record<string, string>>
}

export interface StatisticThreshold {
  readonly statistic: StatisticName
  readonly operator: 'lte' | 'gte'
  readonly limit: number
  readonly label?: string
}

export interface ThresholdPolicy {
  readonly checks?: readonly StatisticThreshold[]
  readonly maxRegressionPercent?: number
  readonly baselineStatistic?: Extract<StatisticName, 'mean' | 'p50' | 'p95'>
}

export interface ThresholdViolation {
  readonly kind: 'absolute' | 'regression' | 'configuration'
  readonly message: string
  readonly statistic?: StatisticName
  readonly actual?: number
  readonly limit?: number
}

export interface ThresholdEvaluation {
  readonly status: 'pass' | 'fail' | 'unbudgeted'
  readonly baselineChangePercent: number | null
  readonly violations: readonly ThresholdViolation[]
}

export interface BenchmarkMetricInput {
  readonly id: string
  readonly name: string
  readonly unit: string
  readonly direction: PerformanceDirection
  readonly samples: readonly number[]
  readonly thresholdPolicy?: ThresholdPolicy
  readonly baseline?: BenchmarkStatistics
}

export interface BenchmarkMetricReport {
  readonly id: string
  readonly name: string
  readonly unit: string
  readonly direction: PerformanceDirection
  readonly statistics: BenchmarkStatistics
  readonly baseline: BenchmarkStatistics | null
  readonly thresholdPolicy: ThresholdPolicy | null
  readonly thresholdEvaluation: ThresholdEvaluation
}

export type BenchmarkBaselineStatus = 'none' | 'candidate' | 'formal'

export interface BenchmarkReport {
  readonly schemaVersion: '1.0'
  readonly suiteName: string
  readonly runId: string
  readonly generatedAt: string
  readonly baselineStatus: BenchmarkBaselineStatus
  readonly overallStatus: 'pass' | 'fail' | 'unbudgeted'
  readonly environment: BenchmarkEnvironment
  readonly metrics: readonly BenchmarkMetricReport[]
  readonly warnings: readonly string[]
}

export interface BuildBenchmarkReportInput {
  readonly suiteName: string
  readonly runId: string
  readonly generatedAt: string
  readonly baselineStatus: BenchmarkBaselineStatus
  readonly environment: BenchmarkEnvironment
  readonly metrics: readonly BenchmarkMetricInput[]
  readonly warnings?: readonly string[]
}
