import request from '../utils/request'

export type Environment = 'TEST' | 'SIT' | 'DEV' | 'UAT' | 'STAGING' | 'PROD'

export interface DataSource {
  id?: number
  name: string
  dbType: string
  host?: string
  port?: number
  databaseName: string
  environment?: Environment
  username?: string
  password?: string
  url?: string
  driverClass?: string
  driverKey?: string
  properties?: string
  sshEnabled?: number
  sshHost?: string
  sshPort?: number
  sshUsername?: string
  sshPassword?: string
  sshPrivateKey?: string
  sshPassphrase?: string
  sshProfileId?: number
  folderPath?: string
  createTime?: string
  updateTime?: string
}

/** Metadata returned by the shared /db-types catalog endpoint. */
export interface DbTypeMeta {
  name: string
  displayName: string
  driverClass: string
}

export interface ImportResult {
  success: number
  failed: number
  errors: string[]
  names: string[]
}

export interface BatchImportRequest {
  version: number
  source: string
  connections: DataSource[]
}

export interface BatchDataSourceRequest {
  ids: number[]
}

export interface BatchMoveDataSourceRequest extends BatchDataSourceRequest {
  folderPath: string | null
}

export interface BatchDataSourceItemResult {
  id: number
  name: string | null
  success: boolean
  message: string
}

export interface BatchDataSourceResult {
  total: number
  success: number
  failed: number
  items: BatchDataSourceItemResult[]
}

export function getDataSourceList() {
  return request.get<DataSource[]>('/datasource/list')
}

export function getDataSourceDetail(id: number) {
  return request.get<DataSource>(`/datasource/${id}`)
}

export function createDataSource(data: DataSource) {
  return request.post<DataSource>('/datasource', data)
}

export function updateDataSource(id: number, data: DataSource) {
  return request.put<DataSource>(`/datasource/${id}`, data)
}

export function duplicateDataSource(id: number) {
  return request.post<DataSource>(`/datasource/${id}/duplicate`)
}

export function deleteDataSource(id: number) {
  return request.delete(`/datasource/${id}`)
}

export function testConnection(id: number) {
  return request.post<boolean>(`/datasource/${id}/test`)
}

export function batchTestDataSources(ids: number[]) {
  return request.post<BatchDataSourceResult>('/datasource/batch/test', { ids } satisfies BatchDataSourceRequest)
}

export function batchMoveDataSources(ids: number[], folderPath: string | null) {
  return request.put<BatchDataSourceResult>('/datasource/batch/folder', {
    ids,
    folderPath
  } satisfies BatchMoveDataSourceRequest)
}

export function batchDeleteDataSources(ids: number[]) {
  return request.delete<BatchDataSourceResult>('/datasource/batch', {
    data: { ids } satisfies BatchDataSourceRequest
  })
}

export function testConnectionWithoutSave(data: DataSource) {
  return request.post<boolean>('/datasource/test', data)
}

export function getDbTypes() {
  return request.get<DbTypeMeta[]>('/db-types')
}

export function importNavicatConnections(file: File) {
  const form = new FormData()
  form.append('file', file)
  return request.post<ImportResult>('/datasource/import/navicat', form)
}

export function importDBeaverConnections(file: File) {
  const form = new FormData()
  form.append('file', file)
  return request.post<ImportResult>('/datasource/import/dbeaver', form)
}

export function importDataGripConnections(text: string) {
  return request.post<ImportResult>('/datasource/import/datagrip', { text })
}

export function importBatchConnections(data: BatchImportRequest) {
  return request.post<ImportResult>('/datasource/import/batch', data)
}
