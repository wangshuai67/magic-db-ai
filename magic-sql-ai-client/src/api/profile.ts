import request from '../utils/request'

// ─── Sync Profile ──────────────────────────────────────────

export interface DataSyncProfileVO {
  id: number
  name: string
  sourceDatasourceId: number
  sourceDatabase: string
  sourceSchemaName?: string
  targetDatasourceId: number
  targetDatabase: string
  targetSchemaName?: string
  tableNames: string[]
  options: string
  createTime: string
}

export interface DataSyncProfileDTO {
  id?: number
  name: string
  sourceDatasourceId: number
  sourceDatabase?: string
  sourceSchemaName?: string
  targetDatasourceId: number
  targetDatabase?: string
  targetSchemaName?: string
  tableNames?: string[]
  options?: string
}

export function listSyncProfiles() {
  return request.get<{ data: DataSyncProfileVO[] }>('/profile/sync')
}

export function saveSyncProfile(data: DataSyncProfileDTO) {
  return request.post<{ data: DataSyncProfileVO }>('/profile/sync', data)
}

export function deleteSyncProfile(id: number) {
  return request.delete(`/profile/sync/${id}`)
}

// ─── Transfer Profile ──────────────────────────────────────

export interface DataTransferProfileVO {
  id: number
  name: string
  sourceDatasourceId: number
  sourceDatabase: string
  sourceSchemaName?: string
  targetDatasourceId: number
  targetDatabase: string
  targetSchemaName?: string
  tables: string
  transferStructure: boolean
  transferData: boolean
  batchSize: number
  createTime: string
}

export interface DataTransferProfileDTO {
  id?: number
  name: string
  sourceDatasourceId: number
  sourceDatabase?: string
  sourceSchemaName?: string
  targetDatasourceId: number
  targetDatabase?: string
  targetSchemaName?: string
  tables?: string
  transferStructure?: boolean
  transferData?: boolean
  batchSize?: number
}

export function listTransferProfiles() {
  return request.get<{ data: DataTransferProfileVO[] }>('/profile/transfer')
}

export function saveTransferProfile(data: DataTransferProfileDTO) {
  return request.post<{ data: DataTransferProfileVO }>('/profile/transfer', data)
}

export function deleteTransferProfile(id: number) {
  return request.delete(`/profile/transfer/${id}`)
}
