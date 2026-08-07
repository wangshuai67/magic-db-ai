import request from '../utils/request'

export interface MetricItem {
  key: string
  label: string
  value: string
  unit: string
}

export interface ServerStatus {
  dbType: string
  host: string
  port: number
  uptime: string
  metrics: MetricItem[]
}

export interface ProcessListItem {
  id: string
  user: string
  host: string
  db: string
  command: string
  time: string
  state: string
  info: string
}

export interface SlowQueryItem {
  sqlText: string
  executionTimeMs: string
  rowsExamined: string
  rowsSent: string
  schema: string
  startTime: string
}

// 监控查询多用于自动轮询。auto-poll 传 { silent: true }，失败不弹右下角全局通知，
// 由组件本地 errors[area] 承接；手动刷新不传 silent，仍保留一个可见反馈。
interface MonitoringReadOpts {
  silent?: boolean
}

function readConfig(params: Record<string, unknown>, opts?: MonitoringReadOpts) {
  return { params, ...(opts?.silent ? { errorMode: 'silent' } : {}) } as any
}

export function getServerStatus(dataSourceId: number, databaseName?: string, opts?: MonitoringReadOpts) {
  return request.get<ServerStatus>('/monitoring/status', readConfig({ dataSourceId, databaseName }, opts))
}

export function getProcessList(dataSourceId: number, opts?: MonitoringReadOpts) {
  return request.get<ProcessListItem[]>('/monitoring/process-list', readConfig({ dataSourceId }, opts))
}

export function killProcess(dataSourceId: number, processId: string) {
  return request.post<boolean>('/monitoring/kill-process', null, { params: { dataSourceId, processId } })
}

export function getVariables(dataSourceId: number, like?: string, opts?: MonitoringReadOpts) {
  return request.get<Record<string, string>>('/monitoring/variables', readConfig({ dataSourceId, like }, opts))
}

export function getSlowQueries(dataSourceId: number, databaseName?: string, limit = 20, opts?: MonitoringReadOpts) {
  return request.get<SlowQueryItem[]>('/monitoring/slow-queries', readConfig({ dataSourceId, databaseName, limit }, opts))
}
