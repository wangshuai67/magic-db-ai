import * as fs from 'node:fs/promises'
import * as path from 'node:path'

export interface RealE2eReportData {
  entry: string
  dataSource: string
  dbType: string
  databaseContext: string
  testObject: string
  realOperation: string
  apiResult: string
  verification: string
  failureScenario: string
  cleanupResult: string
  artifacts: string[]
}

export function formatRealE2eReport(report: RealE2eReportData): string {
  return [
    `入口：${report.entry}`,
    `数据源：${report.dataSource}`,
    `数据库类型：${report.dbType}`,
    `database/schema：${report.databaseContext}`,
    `测试对象：${report.testObject}`,
    `真实操作：${report.realOperation}`,
    `接口结果：${report.apiResult}`,
    `数据库或文件回查：${report.verification}`,
    `失败场景：${report.failureScenario}`,
    `清理结果：${report.cleanupResult}`,
    `测试产物：${report.artifacts.length ? report.artifacts.join(', ') : '无'}`,
  ].join('\n')
}

export async function writeRealE2eReport(outputDir: string, runId: string, report: RealE2eReportData): Promise<string> {
  await fs.mkdir(outputDir, { recursive: true })
  const filePath = path.join(outputDir, `${runId}.txt`)
  await fs.writeFile(filePath, formatRealE2eReport(report), 'utf8')
  return filePath
}
