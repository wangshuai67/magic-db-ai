import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

function numberOrZero(value) {
  return Number.isFinite(value) ? Number(value) : 0
}

function collectTests(suites, tests = []) {
  for (const suite of Array.isArray(suites) ? suites : []) {
    for (const spec of Array.isArray(suite.specs) ? suite.specs : []) {
      tests.push(...(Array.isArray(spec.tests) ? spec.tests : []))
    }
    collectTests(suite.suites, tests)
  }
  return tests
}

export function summarizePlaywrightReport(report) {
  if (!report || typeof report !== 'object' || Array.isArray(report)) {
    throw new Error('Playwright JSON report must be an object')
  }

  const tests = collectTests(report.suites)
  const stats = report.stats && typeof report.stats === 'object' ? report.stats : {}
  const expected = numberOrZero(stats.expected)
  const skipped = numberOrZero(stats.skipped)
  const unexpected = numberOrZero(stats.unexpected)
  const flaky = numberOrZero(stats.flaky)
  const statsTotal = expected + skipped + unexpected + flaky

  const discovered = statsTotal > 0 ? statsTotal : tests.length
  const executed = statsTotal > 0
    ? expected + unexpected + flaky
    : tests.filter(test => test.status !== 'skipped').length
  const failed = statsTotal > 0
    ? unexpected
    : tests.filter(test => test.status === 'unexpected').length
  const reportErrors = Array.isArray(report.errors) ? report.errors.length : 0

  return {
    discovered,
    executed,
    skipped: statsTotal > 0 ? skipped : discovered - executed,
    failed: failed + reportErrors,
    flaky,
    reportErrors,
  }
}

export function validatePlaywrightReport(report) {
  const summary = summarizePlaywrightReport(report)

  if (summary.failed > 0) {
    throw new Error(`Playwright JSON gate failed: failed=${summary.failed}`)
  }
  if (summary.discovered === 0) {
    throw new Error('Playwright JSON gate failed: 0 executed (no tests discovered)')
  }
  if (summary.executed === 0 && summary.skipped === summary.discovered) {
    throw new Error(`Playwright JSON gate failed: all ${summary.discovered} tests skipped`)
  }
  if (summary.executed === 0) {
    throw new Error('Playwright JSON gate failed: 0 executed')
  }

  return summary
}

export async function validatePlaywrightReportFile(filePath) {
  const resolvedPath = resolve(filePath)
  let report
  try {
    report = JSON.parse(await readFile(resolvedPath, 'utf8'))
  } catch (error) {
    throw new Error(`Cannot read Playwright JSON report ${resolvedPath}: ${error.message}`)
  }
  return validatePlaywrightReport(report)
}

async function main() {
  const reportPath = process.argv[2]
  if (!reportPath) {
    throw new Error('Usage: node scripts/validate-playwright-json.mjs <results.json>')
  }

  const summary = await validatePlaywrightReportFile(reportPath)
  console.log(
    `Playwright JSON gate passed: executed=${summary.executed}, skipped=${summary.skipped}, failed=${summary.failed}`,
  )
}

const entryPoint = process.argv[1] ? pathToFileURL(resolve(process.argv[1])).href : ''
if (import.meta.url === entryPoint) {
  main().catch((error) => {
    console.error(error.message)
    process.exitCode = 1
  })
}
