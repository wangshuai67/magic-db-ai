import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { BenchmarkEnvironment } from '../../../benchmarks/core'
import {
  parseBenchmarkBaselineConfig,
  parseBenchmarkSuiteConfig,
  parseBenchmarkThresholdConfig,
  type LocalBenchmarkSuiteConfig,
} from '../../../benchmarks/runner/config'
import {
  benchmarkExitCode,
  parseBenchmarkCliArgs,
  runBenchmarkSuite,
  writeBenchmarkArtifacts,
} from '../../../benchmarks/runner/runner'

const temporaryDirectories: string[] = []

const fixedEnvironment: BenchmarkEnvironment = {
  os: 'test-os',
  osVersion: '1.0',
  architecture: 'x64',
  cpuModel: 'fixed-cpu',
  logicalCpuCount: 4,
  memoryBytes: 8_000_000_000,
  nodeVersion: 'v22.0.0',
  buildType: 'development',
  tags: { fixtureSeed: 'suite-seed' },
}

function createSuiteConfig(overrides: Partial<LocalBenchmarkSuiteConfig> = {}): LocalBenchmarkSuiteConfig {
  return {
    schemaVersion: '1.0',
    suiteName: 'runner-test',
    runId: 'fixed-run',
    generatedAt: '2000-01-01T00:00:00.000Z',
    seed: 'suite-seed',
    buildType: 'development',
    warmupIterations: 1,
    sampleIterations: 3,
    workloads: [{
      id: 'fixture.large-sql.generate',
      options: {
        statementCount: 1,
        selectedColumnCount: 1,
        joinCount: 0,
        predicateCount: 0,
        cteCount: 0,
      },
    }],
    ...overrides,
  }
}

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map(path => rm(path, { recursive: true, force: true })))
})

describe('deterministic local benchmark runner', () => {
  it('keeps suite, baseline, and advisory threshold configuration separate', () => {
    const suite = parseBenchmarkSuiteConfig(createSuiteConfig())
    const baseline = parseBenchmarkBaselineConfig({
      schemaVersion: '1.0',
      status: 'none',
      metrics: {},
    })
    const thresholds = parseBenchmarkThresholdConfig({
      schemaVersion: '1.0',
      enforcement: 'advisory',
      metrics: {
        'fixture.large-sql.generate': {
          checks: [{ statistic: 'p95', operator: 'lte', limit: 5 }],
        },
      },
    })

    expect(suite).toMatchObject({ seed: 'suite-seed', warmupIterations: 1, sampleIterations: 3 })
    expect(baseline).toEqual({ schemaVersion: '1.0', status: 'none', metrics: {} })
    expect(thresholds.metrics['fixture.large-sql.generate']).toEqual({
      checks: [{ statistic: 'p95', operator: 'lte', limit: 5, label: undefined }],
    })
  })

  it('excludes warmups, records the configured sample count, and uses injected monotonic timings', () => {
    const times = [0, 4, 10, 16, 20, 29]
    const report = runBenchmarkSuite(createSuiteConfig(), {
      clock: {
        now: () => {
          const next = times.shift()
          if (next === undefined) {
            throw new Error('clock exhausted')
          }
          return next
        },
      },
      environment: fixedEnvironment,
    })

    expect(times).toEqual([])
    expect(report).toMatchObject({
      generatedAt: '2000-01-01T00:00:00.000Z',
      baselineStatus: 'none',
      overallStatus: 'unbudgeted',
      environment: fixedEnvironment,
    })
    expect(report.metrics[0]?.statistics).toMatchObject({
      sampleCount: 3,
      min: 4,
      max: 9,
      p50: 6,
      p95: 8.7,
    })
  })

  it('keeps threshold failures advisory unless --enforce is explicitly selected', () => {
    const report = runBenchmarkSuite(createSuiteConfig({ warmupIterations: 0, sampleIterations: 1 }), {
      clock: { now: (() => {
        const times = [0, 10]
        return () => times.shift() ?? 10
      })() },
      environment: fixedEnvironment,
      thresholds: parseBenchmarkThresholdConfig({
        schemaVersion: '1.0',
        enforcement: 'advisory',
        metrics: {
          'fixture.large-sql.generate': {
            checks: [{ statistic: 'p95', operator: 'lte', limit: 1 }],
          },
        },
      }),
    })

    expect(report.overallStatus).toBe('fail')
    expect(benchmarkExitCode(report, false)).toBe(0)
    expect(benchmarkExitCode(report, true)).toBe(1)
    expect(parseBenchmarkCliArgs([], 'C:/client').enforce).toBe(false)
    expect(parseBenchmarkCliArgs(['--enforce'], 'C:/client').enforce).toBe(true)
    expect(parseBenchmarkCliArgs(['--output-dir=reports/local'], 'C:/client').outputDirectory)
      .toMatch(/[\\/]client[\\/]reports[\\/]local$/)
  })

  it('writes stable JSON and Markdown artifacts without deriving names from wall-clock time', async () => {
    const outputDirectory = await mkdtemp(join(tmpdir(), 'magicdb-runner-test-'))
    temporaryDirectories.push(outputDirectory)
    const report = runBenchmarkSuite(createSuiteConfig({ warmupIterations: 0, sampleIterations: 1 }), {
      clock: { now: (() => {
        const times = [1, 3]
        return () => times.shift() ?? 3
      })() },
      environment: fixedEnvironment,
    })

    const artifacts = await writeBenchmarkArtifacts(report, outputDirectory)
    const [json, markdown] = await Promise.all([
      readFile(artifacts.jsonPath, 'utf8'),
      readFile(artifacts.markdownPath, 'utf8'),
    ])

    expect(artifacts.jsonPath).toBe(join(outputDirectory, 'fixed-run.json'))
    expect(artifacts.markdownPath).toBe(join(outputDirectory, 'fixed-run.md'))
    expect(JSON.parse(json)).toMatchObject({ runId: 'fixed-run', generatedAt: '2000-01-01T00:00:00.000Z' })
    expect(markdown).toContain('# Benchmark Report: runner-test')
    expect(markdown).toContain('fixture.large-sql.generate')
  })

  it('rejects duplicate workloads and non-advisory threshold files', () => {
    expect(() => parseBenchmarkSuiteConfig({
      ...createSuiteConfig(),
      workloads: [
        { id: 'fixture.large-sql.generate' },
        { id: 'fixture.large-sql.generate' },
      ],
    })).toThrow('Duplicate benchmark workload id')
    expect(() => parseBenchmarkThresholdConfig({
      schemaVersion: '1.0',
      enforcement: 'required',
      metrics: {},
    })).toThrow('must remain advisory')
  })
})