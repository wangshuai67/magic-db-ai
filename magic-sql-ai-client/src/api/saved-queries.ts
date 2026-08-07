import request from '../utils/request'

export interface SavedQueryItem {
  id: number
  name: string
  sqlContent: string
  dataSourceId: number | null
  databaseName: string
  schemaName?: string
  createTime?: string
  updateTime?: string
}

export interface SavedQueryCreateDTO {
  name: string
  sqlContent: string
  dataSourceId?: number | null
  databaseName?: string
  schemaName?: string
}

export function listSavedQueries(params?: {
  dataSourceId?: number
  databaseName?: string
  schemaName?: string
}) {
  return request.get<SavedQueryItem[]>('/saved-queries', { params })
}

export function createSavedQuery(data: SavedQueryCreateDTO) {
  return request.post<SavedQueryItem>('/saved-queries', data)
}

export function updateSavedQuery(id: number, data: Partial<SavedQueryCreateDTO>) {
  return request.put<SavedQueryItem>(`/saved-queries/${id}`, data)
}

export function deleteSavedQuery(id: number) {
  return request.delete(`/saved-queries/${id}`)
}
