import { describe, expect, it } from 'vitest'
import {
  buildBenchmarkReport,
  calculateStatistics,
  serializeBenchmarkReportJson,
  serializeBenchmarkReportMarkdown,
} from '../../../benchmarks/core'
import type { BenchmarkEnvironment, BuildBenchmarkReportInput } from '../../../benchmarks/core'

const environment: BenchmarkEnvironment = {
  os: 'Windows',
  osVersion: '11',
  architecture: 'x64',
  cpuModel: 'Fixture CPU | deterministic',
  logicalCpuCount: 8,
  memoryBytes: 16_000_000_000,
  nodeVersion: 'v22.0.0',
  javaVersion: '21.0.4',
  buildType: 'ci',
  commit: 'abc123',
  branch: 'codex/test',
  tags: { runner: 'offline', lane: 'unit' },
}

function reportInput(): BuildBenchmarkReportInput {
  return {
    suiteName: 'Benchmark Core',
    runId: 'run-001',
    generatedAt: '2026-07-30T01:02:03.000Z',
    baselineStatus: 'none',
    environment,
    warnings: ['Formal baseline intentionally not collected'],
    metrics: [
      {
        id: 'z-throughput',
        name: 'Rows per second',
        unit: 'rows/s',
        direction: 'higher-is-better',
        samples: [100, 110, 120],
      },
      {
        id: 'a-latency',
        name: 'Parser | P95',
        unit: 'ms',
        direction: 'lower-is-better',
        samples: [10, 12, 11],
        baseline: calculateStatistics([10, 10, 10]),
        thresholdPolicy: {
          checks: [{ statistic: 'p95', operator: 'lte', limit: 15 }],
          maxRegressionPercent: 20,
        },
      },
    ],
  }
}

describe('benchmark report generation', () => {
  it('builds metrics in deterministic id order and calculates overall budget status', () => {
    const report = buildBenchmarkReport(reportInput())

    expect(report.generatedAt).toBe('2026-07-30T01:02:03.000Z')
    expect(report.metrics.map(metric => metric.id)).toEqual(['a-latency', 'z-throughput'])
    expect(report.metrics[0]?.statistics).toMatchObject({ sampleCount: 3, p50: 11, p95: 11.9 })
    expect(report.metrics[0]?.thresholdEvaluation.status).toBe('pass')
    expect(report.metrics[1]?.thresholdEvaluation.status).toBe('unbudgeted')
    expect(report.overallStatus).toBe('pass')
    expect(report.baselineStatus).toBe('none')
  })

  it('serializes stable machine-readable JSON with explicit environment and no implicit timestamps', () => {
    const report = buildBenchmarkReport(reportInput())
    const first = serializeBenchmarkReportJson(report)
    const second = serializeBenchmarkReportJson(buildBenchmarkReport(reportInput()))
    const parsed = JSON.parse(first) as { environment: BenchmarkEnvironment; metrics: Array<{ id: string }> }

    expect(first).toBe(second)
    expect(first.endsWith('\n')).toBe(true)
    expect(parsed.environment.tags).toEqual({ lane: 'unit', runner: 'offline' })
    expect(parsed.metrics.map(metric => metric.id)).toEqual(['a-latency', 'z-throughput'])
  })

  it('renders Markdown with P50/P95, escaped values, warnings and threshold summary', () => {
    const markdown = serializeBenchmarkReportMarkdown(buildBenchmarkReport(reportInput()))

    expect(markdown).toContain('# Benchmark Report: Benchmark Core')
    expect(markdown).toContain('| ID | Metric | Samples | P50 | P95 | Mean | Unit | Budget | Baseline change |')
    expect(markdown).toContain('| a-latency | Parser \\| P95 | 3 | 11 | 11.9 | 11 | ms | pass | +19% |')
    expect(markdown).toContain('| CPU | Fixture CPU \\| deterministic |')
    expect(markdown).toContain('- Formal baseline intentionally not collected')
    expect(markdown).toContain('## Threshold failures\n\n- None')
  })

  it('rejects duplicate metric ids and invalid generated timestamps', () => {
    const duplicate = reportInput()
    expect(() => buildBenchmarkReport({
      ...duplicate,
      metrics: [duplicate.metrics[0] as NonNullable<typeof duplicate.metrics[0]>, duplicate.metrics[0] as NonNullable<typeof duplicate.metrics[0]>],
    })).toThrow('Duplicate benchmark metric id')
    expect(() => buildBenchmarkReport({ ...reportInput(), generatedAt: 'not-a-date' })).toThrow('generatedAt')
  })
})
