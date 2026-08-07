import request from '../utils/request'

export type RuntimeHeapMode = 'auto' | 'preset' | 'custom'

export interface RuntimeSettings {
  backendMaxHeapMode: RuntimeHeapMode
  backendMaxHeapMb: number | null
}

export interface RuntimeSystemMemory {
  totalMemoryMb: number
  defaultJvmMaxHeapMb: number
  maxRecommendedHeapMb: number
  presetsMb: number[]
}

export interface RuntimeJvmMemory {
  heapUsedMb: number
  heapCommittedMb: number
  heapMaxMb: number
}

export interface RuntimeSettingsResponse {
  settings: RuntimeSettings
  activeSettings: RuntimeSettings | null
  system: RuntimeSystemMemory
  jvm?: RuntimeJvmMemory
}

export function getSettings(key = 'global') {
  return request.get<string>(`/settings?key=${encodeURIComponent(key)}`)
}

export function updateSettings(json: string, key = 'global') {
  return request.put<void>(`/settings?key=${encodeURIComponent(key)}`, json, {
    headers: { 'Content-Type': 'application/json' }
  })
}

export function getSqlSafetySettings() {
  return request.get<{ guardEnabled: boolean; readOnlyDefault: boolean }>('/settings/sql-safety')
}

export function updateSqlSafetySettings(body: { guardEnabled?: boolean; readOnlyDefault?: boolean }) {
  return request.put<void>('/settings/sql-safety', body)
}

export function getRuntimeSettings() {
  return request.get<RuntimeSettingsResponse>('/settings/runtime')
}

export function updateRuntimeSettings(body: RuntimeSettings) {
  return request.put<RuntimeSettingsResponse>('/settings/runtime', body)
}
