import { publishAppNotification } from '../notifications/events'

function getApiBaseUrl(): string {
  const envBase = (import.meta as any).env?.VITE_API_BASE_URL
  if (envBase) return String(envBase).replace(/\/$/, '')

  if (typeof window !== 'undefined') {
    const port = new URLSearchParams(window.location.search).get('backendPort')
    if (port) return `http://localhost:${port}/api`
    if (window.location.protocol === 'file:') return 'http://localhost:18080/api'
  }
  return '/api'
}

export interface FileDownloadProgress {
  downloadId: string
  filePath?: string
  receivedBytes: number
  totalBytes?: number | null
}

export interface ElectronDownloadResult {
  success: boolean
  canceled?: boolean
  downloadId?: string
  filePath?: string
  bytesReceived?: number
  totalBytes?: number | null
  error?: string
}

export interface DownloadFileOptions {
  defaultPath?: string
  timeoutMs?: number
  onProgress?: (progress: FileDownloadProgress) => void
  signal?: AbortSignal
}

export interface ElectronDownloadedBlob extends Blob {
  __magicElectronDownloadResult?: ElectronDownloadResult
}

type AppDownloadNotification = {
  level: 'info' | 'success' | 'warning' | 'error'
  status: 'running' | 'completed' | 'failed' | 'canceled'
  title: string
  message: string
  progress?: number
  metadata: Record<string, string | number | null | undefined>
}

function formatDownloadBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`
  return `${(bytes / 1024 / 1024 / 1024).toFixed(1)} GB`
}

function getElectronApi() {
  return typeof window !== 'undefined' ? (window as any).electronAPI : null
}

function createElectronDownloadedBlob(result: ElectronDownloadResult): Blob {
  const blob = new Blob([], { type: 'application/octet-stream' }) as ElectronDownloadedBlob
  Object.defineProperty(blob, '__magicElectronDownloadResult', {
    value: result,
    enumerable: false
  })
  return blob
}

export function getElectronDownloadResult(blob: Blob): ElectronDownloadResult | null {
  return (blob as ElectronDownloadedBlob).__magicElectronDownloadResult || null
}

export async function downloadFileBlob(path: string, options: DownloadFileOptions = {}): Promise<Blob> {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`
  const url = `${getApiBaseUrl()}${normalizedPath}`
  const electron = getElectronApi()
  const displayName = options.defaultPath || normalizedPath.split('/').filter(Boolean).pop() || '文件'

  if (electron?.downloadFile) {
    const downloadId = `download-${Date.now()}-${Math.random().toString(16).slice(2)}`
    const notificationId = `download:${downloadId}`
    const publishDownload = (input: Partial<AppDownloadNotification>) => {
      publishAppNotification({
        id: notificationId,
        dedupeKey: notificationId,
        kind: 'download',
        level: 'info',
        status: 'running',
        title: `正在下载 ${displayName}`,
        message: '正在准备下载…',
        progress: 0,
        metadata: { downloadId, fileName: displayName },
        ...input
      })
    }
    publishDownload({})

    const cancelDownload = () => {
      if (electron.cancelDownload) void electron.cancelDownload(downloadId)
    }
    const offProgress = electron.onDownloadProgress
      ? electron.onDownloadProgress((progress: FileDownloadProgress) => {
        if (progress?.downloadId !== downloadId) return
        options.onProgress?.(progress)
        const totalBytes = Number(progress.totalBytes || 0)
        const receivedBytes = Number(progress.receivedBytes || 0)
        publishDownload({
          message: totalBytes > 0
            ? `已下载 ${formatDownloadBytes(receivedBytes)} / ${formatDownloadBytes(totalBytes)}`
            : `已下载 ${formatDownloadBytes(receivedBytes)}`,
          progress: totalBytes > 0 ? receivedBytes / totalBytes * 100 : undefined,
          metadata: { downloadId, fileName: displayName, receivedBytes, totalBytes }
        })
      })
      : null

    try {
      if (options.signal?.aborted) {
        publishDownload({
          level: 'warning',
          status: 'canceled',
          title: `已取消下载 ${displayName}`,
          message: '下载尚未开始'
        })
        return createElectronDownloadedBlob({ success: false, canceled: true, downloadId })
      }
      options.signal?.addEventListener('abort', cancelDownload, { once: true })
      const result: ElectronDownloadResult = await electron.downloadFile({
        url,
        downloadId,
        defaultPath: options.defaultPath,
        timeoutMs: options.timeoutMs
      })
      if (!result?.success && !result?.canceled) {
        throw new Error(result?.error || 'Download failed')
      }
      if (result?.canceled) {
        publishDownload({
          level: 'warning',
          status: 'canceled',
          title: `已取消下载 ${displayName}`,
          message: result.bytesReceived ? `已下载 ${formatDownloadBytes(result.bytesReceived)}` : '未保存文件'
        })
      } else {
        publishDownload({
          level: 'success',
          status: 'completed',
          title: `下载完成 ${displayName}`,
          message: result.filePath || (result.bytesReceived ? `共 ${formatDownloadBytes(result.bytesReceived)}` : '文件已保存'),
          progress: 100,
          metadata: {
            downloadId,
            fileName: displayName,
            filePath: result.filePath,
            receivedBytes: result.bytesReceived,
            totalBytes: result.totalBytes
          }
        })
      }
      return createElectronDownloadedBlob(result || { success: false, canceled: true, downloadId })
    } catch (error) {
      publishDownload({
        level: 'error',
        status: 'failed',
        title: `下载失败 ${displayName}`,
        message: error instanceof Error ? error.message : String(error)
      })
      throw error
    } finally {
      options.signal?.removeEventListener('abort', cancelDownload)
      if (typeof offProgress === 'function') offProgress()
    }
  }

  if (options.signal?.aborted) {
    return createElectronDownloadedBlob({ success: false, canceled: true, downloadId: 'browser-native' })
  }

  const anchor = document.createElement('a')
  anchor.href = url
  if (options.defaultPath) anchor.download = options.defaultPath
  anchor.click()
  publishAppNotification({
    id: `download:browser:${Date.now()}:${displayName}`,
    kind: 'download',
    level: 'success',
    status: 'completed',
    title: `已交给浏览器下载 ${displayName}`,
    message: '可在浏览器下载列表中查看进度',
    progress: 100,
    metadata: { downloadId: 'browser-native', fileName: displayName }
  })
  return createElectronDownloadedBlob({ success: true, downloadId: 'browser-native' })
}
