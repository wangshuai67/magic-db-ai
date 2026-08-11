import type {
  BenchmarkStatistics,
  PerformanceDirection,
  StatisticName,
  ThresholdEvaluation,
  ThresholdPolicy,
  ThresholdViolation,
} from './types'

function readStatistic(statistics: BenchmarkStatistics, statistic: StatisticName): number {
  return statistics[statistic]
}

function validateLimit(limit: number, label: string): void {
  if (!Number.isFinite(limit) || limit < 0) {
    throw new RangeError(`${label} must be a finite non-negative number`)
  }
}

export function calculateRegressionPercent(
  current: number,
  baseline: number,
  direction: PerformanceDirection,
): number | null {
  if (!Number.isFinite(current) || current < 0 || !Number.isFinite(baseline) || baseline <= 0) {
    return null
  }

  const signedChange = direction === 'lower-is-better'
    ? (current - baseline) / baseline
    : (baseline - current) / baseline

  return signedChange * 100
}

export function evaluateThresholds(
  statistics: BenchmarkStatistics,
  direction: PerformanceDirection,
  policy?: ThresholdPolicy,
  baseline?: BenchmarkStatistics,
): ThresholdEvaluation {
  const checks = policy?.checks ?? []
  const hasRegressionBudget = policy?.maxRegressionPercent !== undefined

  if (checks.length === 0 && !hasRegressionBudget) {
    return { status: 'unbudgeted', baselineChangePercent: null, violations: [] }
  }

  const violations: ThresholdViolation[] = []
  for (const check of checks) {
    validateLimit(check.limit, `${check.statistic} threshold`)
    const actual = readStatistic(statistics, check.statistic)
    const passed = check.operator === 'lte' ? actual <= check.limit : actual >= check.limit
    if (!passed) {
      violations.push({
        kind: 'absolute',
        statistic: check.statistic,
        actual,
        limit: check.limit,
        message: check.label
          ?? `${check.statistic} must be ${check.operator === 'lte' ? '<=' : '>='} ${check.limit}`,
      })
    }
  }

  const baselineStatistic = policy?.baselineStatistic ?? 'p95'
  let baselineChangePercent: number | null = null
  if (hasRegressionBudget) {
    const maxRegressionPercent = policy.maxRegressionPercent as number
    validateLimit(maxRegressionPercent, 'maxRegressionPercent')

    if (!baseline) {
      violations.push({
        kind: 'configuration',
        message: `Baseline statistics are required for the ${baselineStatistic} regression budget`,
      })
    } else {
      baselineChangePercent = calculateRegressionPercent(
        readStatistic(statistics, baselineStatistic),
        readStatistic(baseline, baselineStatistic),
        direction,
      )
      if (baselineChangePercent === null) {
        violations.push({
          kind: 'configuration',
          statistic: baselineStatistic,
          message: `Baseline ${baselineStatistic} must be greater than zero for regression comparison`,
        })
      } else if (baselineChangePercent > maxRegressionPercent) {
        violations.push({
          kind: 'regression',
          statistic: baselineStatistic,
          actual: baselineChangePercent,
          limit: maxRegressionPercent,
          message: `${baselineStatistic} regression ${baselineChangePercent.toFixed(2)}% exceeds ${maxRegressionPercent}%`,
        })
      }
    }
  }

  return {
    status: violations.length === 0 ? 'pass' : 'fail',
    baselineChangePercent,
    violations,
  }
}

export function thresholdExitCode(evaluations: readonly ThresholdEvaluation[]): 0 | 1 {
  return evaluations.some(evaluation => evaluation.status === 'fail') ? 1 : 0
}
