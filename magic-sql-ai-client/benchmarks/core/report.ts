import { calculateStatistics } from './statistics'
import { evaluateThresholds } from './thresholds'
import type {
  BenchmarkMetricReport,
  BenchmarkReport,
  BuildBenchmarkReportInput,
  ThresholdEvaluation,
} from './types'

function assertNonEmpty(value: string, label: string): void {
  if (value.trim().length === 0) {
    throw new RangeError(`${label} must not be empty`)
  }
}

function determineOverallStatus(evaluations: readonly ThresholdEvaluation[]): BenchmarkReport['overallStatus'] {
  if (evaluations.some(evaluation => evaluation.status === 'fail')) {
    return 'fail'
  }
  if (evaluations.some(evaluation => evaluation.status === 'pass')) {
    return 'pass'
  }
  return 'unbudgeted'
}

export function buildBenchmarkReport(input: BuildBenchmarkReportInput): BenchmarkReport {
  assertNonEmpty(input.suiteName, 'suiteName')
  assertNonEmpty(input.runId, 'runId')
  if (Number.isNaN(Date.parse(input.generatedAt))) {
    throw new RangeError('generatedAt must be an ISO-compatible date string')
  }

  const metricIds = new Set<string>()
  const metrics: BenchmarkMetricReport[] = input.metrics.map(metric => {
    assertNonEmpty(metric.id, 'metric id')
    assertNonEmpty(metric.name, 'metric name')
    assertNonEmpty(metric.unit, 'metric unit')
    if (metricIds.has(metric.id)) {
      throw new RangeError(`Duplicate benchmark metric id: ${metric.id}`)
    }
    metricIds.add(metric.id)

    const statistics = calculateStatistics(metric.samples)
    return {
      id: metric.id,
      name: metric.name,
      unit: metric.unit,
      direction: metric.direction,
      statistics,
      baseline: metric.baseline ?? null,
      thresholdPolicy: metric.thresholdPolicy ?? null,
      thresholdEvaluation: evaluateThresholds(
        statistics,
        metric.direction,
        metric.thresholdPolicy,
        metric.baseline,
      ),
    }
  }).sort((left, right) => left.id.localeCompare(right.id))

  return {
    schemaVersion: '1.0',
    suiteName: input.suiteName,
    runId: input.runId,
    generatedAt: new Date(input.generatedAt).toISOString(),
    baselineStatus: input.baselineStatus,
    overallStatus: determineOverallStatus(metrics.map(metric => metric.thresholdEvaluation)),
    environment: input.environment,
    metrics,
    warnings: [...(input.warnings ?? [])],
  }
}

function stableValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(stableValue)
  }
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, entry]) => [key, stableValue(entry)]),
    )
  }
  return value
}

export function serializeBenchmarkReportJson(report: BenchmarkReport): string {
  return `${JSON.stringify(stableValue(report), null, 2)}\n`
}

function escapeMarkdown(value: string): string {
  return value.split('\\').join('\\\\').split('|').join('\\|').split('\n').join('<br>')
}

function formatNumber(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(3).replace(/0+$/, '').replace(/\.$/, '')
}

function formatChange(value: number | null): string {
  if (value === null) {
    return 'n/a'
  }
  return `${value >= 0 ? '+' : ''}${formatNumber(value)}%`
}

export function serializeBenchmarkReportMarkdown(report: BenchmarkReport): string {
  const environmentRows: Array<[string, string | number | undefined]> = [
    ['OS', report.environment.os],
    ['OS version', report.environment.osVersion],
    ['Architecture', report.environment.architecture],
    ['CPU', report.environment.cpuModel],
    ['Logical CPUs', report.environment.logicalCpuCount],
    ['Memory bytes', report.environment.memoryBytes],
    ['Node', report.environment.nodeVersion],
    ['Java', report.environment.javaVersion],
    ['Build type', report.environment.buildType],
    ['Commit', report.environment.commit],
    ['Branch', report.environment.branch],
  ]
  const tagRows = Object.entries(report.environment.tags ?? {})
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, value]): [string, string] => [`Tag: ${key}`, value])
  const environmentTable = [...environmentRows, ...tagRows]
    .filter((row): row is [string, string | number] => row[1] !== undefined)
    .map(([key, value]) => `| ${escapeMarkdown(key)} | ${escapeMarkdown(String(value))} |`)
    .join('\n')

  const metricRows = report.metrics.map(metric => {
    const evaluation = metric.thresholdEvaluation
    return `| ${escapeMarkdown(metric.id)} | ${escapeMarkdown(metric.name)} | ${metric.statistics.sampleCount} | ${formatNumber(metric.statistics.p50)} | ${formatNumber(metric.statistics.p95)} | ${formatNumber(metric.statistics.mean)} | ${escapeMarkdown(metric.unit)} | ${evaluation.status} | ${formatChange(evaluation.baselineChangePercent)} |`
  }).join('\n')

  const failures = report.metrics.flatMap(metric => metric.thresholdEvaluation.violations.map(violation => (
    `- **${escapeMarkdown(metric.id)}**: ${escapeMarkdown(violation.message)}`
  )))
  const warnings = report.warnings.map(warning => `- ${escapeMarkdown(warning)}`)

  return [
    `# Benchmark Report: ${escapeMarkdown(report.suiteName)}`,
    '',
    `- Run ID: \`${escapeMarkdown(report.runId)}\``,
    `- Generated at: \`${escapeMarkdown(report.generatedAt)}\``,
    `- Baseline status: **${report.baselineStatus}**`,
    `- Overall status: **${report.overallStatus}**`,
    '',
    '## Environment',
    '',
    '| Field | Value |',
    '| --- | --- |',
    environmentTable,
    '',
    '## Metrics',
    '',
    '| ID | Metric | Samples | P50 | P95 | Mean | Unit | Budget | Baseline change |',
    '| --- | --- | ---: | ---: | ---: | ---: | --- | --- | ---: |',
    metricRows || '| _none_ | _none_ | 0 | n/a | n/a | n/a | n/a | unbudgeted | n/a |',
    '',
    '## Threshold failures',
    '',
    failures.length > 0 ? failures.join('\n') : '- None',
    '',
    '## Warnings',
    '',
    warnings.length > 0 ? warnings.join('\n') : '- None',
    '',
  ].join('\n')
}
