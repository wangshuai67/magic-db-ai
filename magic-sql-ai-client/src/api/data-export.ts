import request from '../utils/request'
import { downloadFileBlob } from '../utils/fileRequest'

export type DataExportSourceType = 'TABLE' | 'SQL'
export type DataExportFormat = 'CSV' | 'XLSX' | 'JSONL' | 'INSERT_SQL'
export type DataExportChannel = 'STANDARD' | 'BIG_DATA'

export interface DataExportRequest {
  dataSourceId: number
  databaseName?: string
  schemaName?: string
  sourceType: DataExportSourceType
  tableName?: string
  sql?: string
  format?: DataExportFormat
  channel?: DataExportChannel
  fileName?: string
  splitRows?: number
  compressed?: boolean
  includeHeader?: boolean
  maxRows?: number
  fetchSize?: number
}

export interface DataExportEstimate {
  estimatedRows: number
  ordinaryThresholdRows: number
  ordinaryExportSupported: boolean
  channelRecommendation: DataExportChannel
  message: string
}

export interface DataExportTask {
  taskId: string
  dataSourceId?: number
  databaseName?: string
  schemaName?: string
  sourceType?: DataExportSourceType
  tableName?: string
  sqlPreview?: string
  format?: DataExportFormat
  channel?: DataExportChannel
  status: 'PENDING' | 'RUNNING' | 'SUCCESS' | 'FAILED'
  fileName?: string
  downloadUrl?: string
  totalRows: number
  exportedRows: number
  fileSize: number
  progress: number
  message?: string
  createTime?: string
  finishTime?: string
  retainedUntil?: string
}

export interface DataExportTaskPage {
  records: DataExportTask[]
  total: number
  page: number
  pageSize: number
}

export interface DataExportTaskQuery {
  status?: DataExportTask['status'] | ''
  dataSourceId?: number
  keyword?: string
  page?: number
  pageSize?: number
}

export function estimateDataExport(payload: DataExportRequest) {
  return request.post<DataExportEstimate>('/data-export/estimate', payload)
}

export function createDataExportTask(payload: DataExportRequest) {
  return request.post<DataExportTask>('/data-export/tasks', payload)
}

// silent=true 用于进度轮询：单次失败不弹全局通知，由轮询逻辑本地处理
export function getDataExportTask(taskId: string, opts?: { silent?: boolean }) {
  return request.get<DataExportTask>(`/data-export/tasks/${taskId}`, {
    ...(opts?.silent ? { errorMode: 'silent' } : {}),
  } as any)
}

// silent=true 用于任务列表自动轮询：失败不弹右下角全局通知，由组件本地状态承接
export function listDataExportTasks(params: DataExportTaskQuery = {}, opts?: { silent?: boolean }) {
  return request.get<DataExportTaskPage>('/data-export/tasks', {
    params,
    ...(opts?.silent ? { errorMode: 'silent' } : {}),
  } as any)
}

export function deleteDataExportTask(taskId: string) {
  return request.delete<void>(`/data-export/tasks/${taskId}`)
}

export function downloadDataExportFile(taskId: string) {
  return downloadFileBlob(`/data-export/download/${taskId}`, { defaultPath: `export-${taskId}` })
}
