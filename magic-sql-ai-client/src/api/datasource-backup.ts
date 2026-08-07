import axios from 'axios'
import request from '../utils/request'
import { ensureBackendReady } from '../utils/backendReady'
import type { ConnectionBackupClientMetadata } from '../utils/connectionBackupMetadata'

// 数据源连接加密备份 API（阶段 4 前端契约）。
// 后端契约（由对应阶段代理实现）：
//   POST /datasource/backup/export  JSON { passphrase, clientMetadata } -> 二进制 .magicdb-backup
//   POST /datasource/backup/inspect multipart(file, passphrase) -> BackupInspectResult
//   POST /datasource/backup/restore multipart(file, passphrase, conflictStrategy) -> BackupRestoreResult

export type BackupConflictStrategy = 'SKIP' | 'RENAME' | 'OVERWRITE'

export interface BackupConnectionPreview {
  name: string
  dbType?: string
  host?: string
  port?: number
  databaseName?: string
  environment?: string
  username?: string
}

export interface BackupInspectResult {
  version?: number
  source?: string
  exportedAt?: string
  connectionCount: number
  connections: BackupConnectionPreview[]
  /** 备份文件内随连接一同导出的本地元数据（tags/favorites/groups），用于恢复后重映射 */
  clientMetadata?: ConnectionBackupClientMetadata | null
}

export interface BackupRestoreResult {
  total?: number
  created?: number
  skipped?: number
  renamed?: number
  overwritten?: number
  failed?: number
  errors?: string[]
  names?: string[]
  /** 旧 dataSourceId -> 新 dataSourceId；用于把备份内的本地元数据重映射到恢复后的连接 */
  dataSourceIdMap?: Record<number, number>
}

// 与 utils/fileRequest.ts 保持一致的 baseURL 解析（fileRequest 未导出该函数，此处本地化避免改动范围外文件）。
function resolveApiBaseUrl(): string {
  const envBase = (import.meta as any).env?.VITE_API_BASE_URL
  if (envBase) return String(envBase).replace(/\/$/, '')
  if (typeof window !== 'undefined') {
    const port = new URLSearchParams(window.location.search).get('backendPort')
    if (port) return `http://localhost:${port}/api`
    if (window.location.protocol === 'file:') return 'http://localhost:18080/api'
  }
  return '/api'
}

async function extractBlobErrorMessage(error: any): Promise<Error> {
  const data = error?.response?.data
  if (data instanceof Blob && typeof (data as any).text === 'function') {
    try {
      const parsed = JSON.parse(await data.text())
      const message = parsed?.message || parsed?.error
      if (message) return new Error(String(message))
    } catch {
      // 非 JSON 错误体，落到默认信息
    }
  }
  return new Error(error?.message || '备份导出失败')
}

/**
 * 导出加密备份，返回 .magicdb-backup 二进制 Blob。
 * 注意：必须走裸 axios 而非共享 request 实例——共享实例的响应拦截器假定
 * Result JSON 包装（res.code !== 200 即判失败），blob 响应会被误判为失败；
 * 同时避免含口令的请求体进入共享实例的 console 请求日志。
 */
export async function exportEncryptedBackup(
  passphrase: string,
  clientMetadata?: ConnectionBackupClientMetadata
): Promise<Blob> {
  await ensureBackendReady()
  try {
    const response = await axios.post(
      `${resolveApiBaseUrl()}/datasource/backup/export`,
      { passphrase, clientMetadata: clientMetadata ?? null },
      { responseType: 'blob', timeout: 60000 }
    )
    return response.data as Blob
  } catch (error) {
    throw await extractBlobErrorMessage(error)
  }
}

/** 解析备份文件并返回预览（不写入任何连接）。 */
export function inspectEncryptedBackup(file: File, passphrase: string) {
  const form = new FormData()
  form.append('file', file)
  form.append('passphrase', passphrase)
  return request.post<BackupInspectResult>('/datasource/backup/inspect', form)
}

/** 按冲突策略恢复备份文件中的连接。 */
export function restoreEncryptedBackup(
  file: File,
  passphrase: string,
  conflictStrategy: BackupConflictStrategy
) {
  const form = new FormData()
  form.append('file', file)
  form.append('passphrase', passphrase)
  form.append('conflictStrategy', conflictStrategy)
  return request.post<BackupRestoreResult>('/datasource/backup/restore', form)
}
