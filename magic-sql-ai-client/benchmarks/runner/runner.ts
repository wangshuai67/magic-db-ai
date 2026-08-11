import { cpus, freemem, platform, release, totalmem } from 'node:os'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import {
  buildBenchmarkReport,
  serializeBenchmarkReportJson,
  serializeBenchmarkReportMarkdown,
  thresholdExitCode,
  type BenchmarkEnvironment,
  type BenchmarkMetricInput,
  type BenchmarkReport,
} from '../core'
import {
  parseBenchmarkBaselineConfig,
  parseBenchmarkSuiteConfig,
  parseBenchmarkThresholdConfig,
  type BenchmarkBaselineConfig,
  type BenchmarkThresholdConfig,
  type LocalBenchmarkSuiteConfig,
} from './config'
import { prepareBenchmarkWorkload, type PreparedBenchmarkWorkload } from './workloads'

export interface BenchmarkClock {
  now(): number
}

export interface RunBenchmarkSuiteOptions {
  readonly clock?: BenchmarkClock
  readonly environment?: BenchmarkEnvironment
  readonly baseline?: BenchmarkBaselineConfig
  readonly thresholds?: BenchmarkThresholdConfig
}

export interface BenchmarkArtifactPaths {
  readonly jsonPath: string
  readonly markdownPath: string
}

export interface BenchmarkCliOptions {
  readonly configPath: string
  readonly baselinePath: string
  readonly thresholdsPath: string
  readonly outputDirectory?: string
  readonly enforce: boolean
  readonly help: boolean
}

let benchmarkSink = 0

function consumeWorkloadResult(value: number): void {
  benchmarkSink = (benchmarkSink + value) % 2_147_483_647
}

function measureWorkload(
  workload: PreparedBenchmarkWorkload,
  warmupIterations: number,
  sampleIterations: number,
  clock: BenchmarkClock,
): readonly number[] {
  for (let index = 0; index < warmupIterations; index += 1) {
    consumeWorkloadResult(workload.run())
  }
  return Array.from({ length: sampleIterations }, () => {
    const startedAt = clock.now()
    consumeWorkloadResult(workload.run())
    const duration = clock.now() - startedAt
    if (!Number.isFinite(duration) || duration < 0) {
      throw new RangeError(`Clock returned an invalid duration for ${workload.id}`)
    }
    return duration
  })
}

export function collectLocalBenchmarkEnvironment(config: LocalBenchmarkSuiteConfig): BenchmarkEnvironment {
  const cpuList = cpus()
  return {
    os: platform(),
    osVersion: release(),
    architecture: process.arch,
    cpuModel: cpuList[0]?.model ?? 'unknown',
    logicalCpuCount: cpuList.length,
    memoryBytes: totalmem(),
    nodeVersion: process.version,
    buildType: config.buildType,
    tags: {
      availableMemoryBytes: String(freemem()),
      fixtureSeed: config.seed,
      runner: 'deterministic-local-v1',
    },
  }
}

export function runBenchmarkSuite(
  config: LocalBenchmarkSuiteConfig,
  options: RunBenchmarkSuiteOptions = {},
): BenchmarkReport {
  const clock = options.clock ?? { now: () => performance.now() }
  const baseline = options.baseline ?? {
    schemaVersion: '1.0',
    status: 'none',
    metrics: {},
  }
  const thresholds = options.thresholds ?? {
    schemaVersion: '1.0',
    enforcement: 'advisory',
    metrics: {},
  }
  const metrics: BenchmarkMetricInput[] = config.workloads.map(workloadConfig => {
    const workload = prepareBenchmarkWorkload(workloadConfig, config.seed)
    return {
      id: workload.id,
      name: workload.name,
      unit: workload.unit,
      direction: 'lower-is-better',
      samples: measureWorkload(
        workload,
        config.warmupIterations,
        config.sampleIterations,
        clock,
      ),
      baseline: baseline.metrics[workload.id],
      thresholdPolicy: thresholds.metrics[workload.id],
    }
  })

  const warnings = [
    'Local deterministic smoke suite only; do not treat this run as a formal performance baseline.',
    'Thresholds are advisory unless the runner is explicitly invoked with --enforce.',
  ]
  if (baseline.status === 'none') {
    warnings.push('No candidate or formal baseline was loaded.')
  }

  return buildBenchmarkReport({
    suiteName: config.suiteName,
    runId: config.runId,
    generatedAt: config.generatedAt,
    baselineStatus: baseline.status,
    environment: options.environment ?? collectLocalBenchmarkEnvironment(config),
    metrics,
    warnings,
  })
}

export async function writeBenchmarkArtifacts(
  report: BenchmarkReport,
  outputDirectory: string,
): Promise<BenchmarkArtifactPaths> {
  const resolvedDirectory = resolve(outputDirectory)
  await mkdir(resolvedDirectory, { recursive: true })
  const jsonPath = join(resolvedDirectory, `${report.runId}.json`)
  const markdownPath = join(resolvedDirectory, `${report.runId}.md`)
  await Promise.all([
    writeFile(jsonPath, serializeBenchmarkReportJson(report), 'utf8'),
    writeFile(markdownPath, serializeBenchmarkReportMarkdown(report), 'utf8'),
  ])
  return { jsonPath, markdownPath }
}

function readArgumentValue(args: readonly string[], index: number, name: string): string {
  const value = args[index + 1]
  if (!value || value.startsWith('--')) {
    throw new RangeError(`${name} requires a path value`)
  }
  return value
}

export function parseBenchmarkCliArgs(args: readonly string[], cwd = process.cwd()): BenchmarkCliOptions {
  const defaults: BenchmarkCliOptions = {
    configPath: resolve(cwd, 'benchmarks/config/local-suite.json'),
    baselinePath: resolve(cwd, 'benchmarks/config/baseline.none.json'),
    thresholdsPath: resolve(cwd, 'benchmarks/config/thresholds.advisory.json'),
    enforce: false,
    help: false,
  }
  const parsed = { ...defaults }
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index]
    const equalsIndex = argument.indexOf('=')
    if (equalsIndex > 0) {
      const name = argument.slice(0, equalsIndex)
      const value = argument.slice(equalsIndex + 1)
      if (!value) {
        throw new RangeError(`${name} requires a path value`)
      }
      switch (name) {
        case '--config':
          parsed.configPath = resolve(cwd, value)
          continue
        case '--baseline':
          parsed.baselinePath = resolve(cwd, value)
          continue
        case '--thresholds':
          parsed.thresholdsPath = resolve(cwd, value)
          continue
        case '--output-dir':
          parsed.outputDirectory = resolve(cwd, value)
          continue
        default:
          throw new RangeError(`Unknown benchmark runner argument: ${argument}`)
      }
    }
    switch (argument) {
      case '--config':
        parsed.configPath = resolve(cwd, readArgumentValue(args, index, argument))
        index += 1
        break
      case '--baseline':
        parsed.baselinePath = resolve(cwd, readArgumentValue(args, index, argument))
        index += 1
        break
      case '--thresholds':
        parsed.thresholdsPath = resolve(cwd, readArgumentValue(args, index, argument))
        index += 1
        break
      case '--output-dir':
        parsed.outputDirectory = resolve(cwd, readArgumentValue(args, index, argument))
        index += 1
        break
      case '--enforce':
        parsed.enforce = true
        break
      case '--help':
      case '-h':
        parsed.help = true
        break
      default:
        throw new RangeError(`Unknown benchmark runner argument: ${argument}`)
    }
  }
  return parsed
}

async function readJson(path: string): Promise<unknown> {
  return JSON.parse(await readFile(path, 'utf8')) as unknown
}

export function benchmarkExitCode(report: BenchmarkReport, enforce: boolean): number {
  return enforce
    ? thresholdExitCode(report.metrics.map(metric => metric.thresholdEvaluation))
    : 0
}
export async function executeBenchmarkCli(options: BenchmarkCliOptions): Promise<{
  readonly report: BenchmarkReport
  readonly artifacts: BenchmarkArtifactPaths
  readonly exitCode: number
}> {
  const [config, baseline, thresholds] = await Promise.all([
    readJson(options.configPath).then(parseBenchmarkSuiteConfig),
    readJson(options.baselinePath).then(parseBenchmarkBaselineConfig),
    readJson(options.thresholdsPath).then(parseBenchmarkThresholdConfig),
  ])
  const report = runBenchmarkSuite(config, { baseline, thresholds })
  const outputDirectory = options.outputDirectory
    ?? join(tmpdir(), 'magicdb-benchmarks', config.runId)
  const artifacts = await writeBenchmarkArtifacts(report, outputDirectory)
  return {
    report,
    artifacts,
    exitCode: benchmarkExitCode(report, options.enforce),
  }
}

export function benchmarkCliHelp(): string {
  return [
    'MagicDB deterministic local benchmark runner',
    '',
    'Usage: npm run benchmark:local -- [options]',
    '',
    'Options:',
    '  --config <path>       Suite and workload configuration',
    '  --baseline <path>     Baseline statistics configuration',
    '  --thresholds <path>   Advisory threshold configuration',
    '  --output-dir <path>   Report directory (defaults to the OS temp directory)',
    '  --enforce             Return exit code 1 when configured thresholds fail',
    '  --help, -h            Show this help',
  ].join('\n')
}
