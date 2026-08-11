import { benchmarkCliHelp, executeBenchmarkCli, parseBenchmarkCliArgs } from './runner'

async function main(): Promise<void> {
  try {
    const options = parseBenchmarkCliArgs(process.argv.slice(2))
    if (options.help) {
      process.stdout.write(`${benchmarkCliHelp()}\n`)
      return
    }
    const result = await executeBenchmarkCli(options)
    process.stdout.write(`JSON report: ${result.artifacts.jsonPath}\n`)
    process.stdout.write(`Markdown report: ${result.artifacts.markdownPath}\n`)
    process.stdout.write(`Threshold status: ${result.report.overallStatus} (${options.enforce ? 'enforced' : 'advisory'})\n`)
    process.exitCode = result.exitCode
  } catch (error) {
    const message = error instanceof Error ? error.stack ?? error.message : String(error)
    process.stderr.write(`${message}\n`)
    process.exitCode = 2
  }
}

void main()
