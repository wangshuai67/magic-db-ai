import request from '../utils/request'

export interface ToolUsageRecord {
  id: number
  toolType: string
  dataSourceId: number
  databaseName: string
  targetDataSourceId?: number
  targetDatabaseName?: string
  parameters?: string
  resultSummary?: string
  status: string
  duration?: number
  errorMessage?: string
  createTime?: string
}

export interface ToolRecordPage {
  records: ToolUsageRecord[]
  total: number
  page: number
  pageSize: number
}

export const TOOL_TYPE_LABELS: Record<string, string> = {
  DATA_SYNC: '数据同步',
  DATA_COMPARE: '数据对比',
  DATA_TRANSFER: '数据传输',
  DATA_GENERATOR: '数据生成器',
  BATCH_SQL: '批量 SQL',
  DDL_EXPORT: 'DDL 导出',
  DATA_DICTIONARY: '数据字典',
  SCHEMA_COMPARE: '结构对比',
  BACKUP: '数据备份'
}

export function listToolRecords(params: {
  toolType?: string
  dataSourceId?: number
  status?: string
  startTime?: string
  endTime?: string
  page?: number
  pageSize?: number
}) {
  return request.get<ToolRecordPage>('/tool-records', { params })
}

export function getToolRecord(id: number) {
  return request.get<ToolUsageRecord>(`/tool-records/${id}`)
}

export function deleteToolRecord(id: number) {
  return request.delete(`/tool-records/${id}`)
}

export function batchDeleteToolRecords(params: { toolType?: string; before?: string }) {
  return request.delete<number>('/tool-records/batch', { params })
}
