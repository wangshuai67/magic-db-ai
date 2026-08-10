import { afterEach, describe, expect, it, vi } from 'vitest'
import { downloadFileBlob, getElectronDownloadResult } from './fileRequest'

describe('fileRequest', () => {
  afterEach(() => {
    delete (window as any).electronAPI
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    window.history.replaceState({}, '', '/')
  })

  it('uses the browser native download path without buffering a Blob', async () => {
    window.history.replaceState({}, '', '/?backendPort=18081')
    const anchor = { href: '', download: '', click: vi.fn() }
    const createElement = vi.spyOn(document, 'createElement').mockReturnValue(anchor as any)
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    const blob = await downloadFileBlob('/data-export/download/task-1', { defaultPath: 'export.csv' })

    expect(fetchMock).not.toHaveBeenCalled()
    expect(createElement).toHaveBeenCalledWith('a')
    expect(anchor.href).toBe('http://localhost:18081/api/data-export/download/task-1')
    expect(anchor.download).toBe('export.csv')
    expect(anchor.click).toHaveBeenCalledOnce()
    expect(getElectronDownloadResult(blob)).toMatchObject({ success: true, downloadId: 'browser-native' })
  })

  it('delegates downloads to Electron streaming IPC when available', async () => {
    window.history.replaceState({}, '', '/?backendPort=18081')
    const fetchMock = vi.fn()
    const downloadFile = vi.fn().mockResolvedValue({
      success: true,
      downloadId: 'download-1',
      filePath: 'C:\\tmp\\backup.sql',
      bytesReceived: 1024
    })
    ;(window as any).electronAPI = { downloadFile }
    vi.stubGlobal('fetch', fetchMock)

    const blob = await downloadFileBlob('/backup/download/1', { defaultPath: 'backup_1.sql' })

    expect(fetchMock).not.toHaveBeenCalled()
    expect(downloadFile).toHaveBeenCalledWith(expect.objectContaining({
      url: 'http://localhost:18081/api/backup/download/1',
      defaultPath: 'backup_1.sql'
    }))
    expect(getElectronDownloadResult(blob)).toMatchObject({
      success: true,
      filePath: 'C:\\tmp\\backup.sql'
    })
  })

  it('cancels an Electron streaming download when the signal aborts', async () => {
    let resolveDownload!: (value: any) => void
    const downloadFile = vi.fn().mockReturnValue(new Promise(resolve => { resolveDownload = resolve }))
    const cancelDownload = vi.fn().mockResolvedValue({ success: true })
    ;(window as any).electronAPI = { downloadFile, cancelDownload }
    const controller = new AbortController()

    const promise = downloadFileBlob('/data-export/download/task-1', { signal: controller.signal })
    controller.abort()
    resolveDownload({ success: false, canceled: true, downloadId: 'download-1' })

    const blob = await promise
    expect(cancelDownload).toHaveBeenCalledOnce()
    expect(getElectronDownloadResult(blob)).toMatchObject({ canceled: true })
  })

  it('does not start a browser download when already canceled', async () => {
    const anchor = { href: '', download: '', click: vi.fn() }
    vi.spyOn(document, 'createElement').mockReturnValue(anchor as any)
    const controller = new AbortController()
    controller.abort()

    const blob = await downloadFileBlob('/data-export/download/task-1', { signal: controller.signal })

    expect(anchor.click).not.toHaveBeenCalled()
    expect(getElectronDownloadResult(blob)).toMatchObject({ canceled: true })
  })
})

vi.mock('../notifications/events', () => ({
  publishAppNotification: vi.fn()
}))

describe('fileRequest Electron edge cases', () => {
  afterEach(() => {
    delete (window as any).electronAPI
    vi.clearAllMocks()
    vi.restoreAllMocks()
  })

  it('rejects a non-canceled Electron failure, publishes failure, and cleans up listeners', async () => {
    const { publishAppNotification } = await import('../notifications/events')
    const publishNotification = vi.mocked(publishAppNotification)
    publishNotification.mockClear()
    const offProgress = vi.fn()
    const onDownloadProgress = vi.fn(() => offProgress)
    const downloadFile = vi.fn().mockResolvedValue({
      success: false,
      canceled: false,
      error: 'disk is full'
    })
    ;(window as any).electronAPI = { downloadFile, onDownloadProgress }
    const controller = new AbortController()
    const addEventListener = vi.spyOn(controller.signal, 'addEventListener')
    const removeEventListener = vi.spyOn(controller.signal, 'removeEventListener')

    await expect(downloadFileBlob('/backup/download/failed', {
      defaultPath: 'backup.sql',
      signal: controller.signal
    })).rejects.toThrow('disk is full')

    expect(publishNotification.mock.calls.map(([notification]) => notification.status)).toEqual([
      'running',
      'failed'
    ])
    expect(publishNotification).toHaveBeenLastCalledWith(expect.objectContaining({
      kind: 'download',
      level: 'error',
      status: 'failed',
      title: '下载失败 backup.sql',
      message: 'disk is full'
    }))
    expect(addEventListener).toHaveBeenCalledWith('abort', expect.any(Function), { once: true })
    const abortListener = addEventListener.mock.calls[0][1]
    expect(removeEventListener).toHaveBeenCalledWith('abort', abortListener)
    expect(offProgress).toHaveBeenCalledOnce()
  })

  it('returns a direct Electron cancellation without invoking active abort', async () => {
    const { publishAppNotification } = await import('../notifications/events')
    const publishNotification = vi.mocked(publishAppNotification)
    publishNotification.mockClear()
    const offProgress = vi.fn()
    const cancelDownload = vi.fn()
    const downloadFile = vi.fn().mockResolvedValue({
      success: false,
      canceled: true,
      downloadId: 'electron-canceled',
      bytesReceived: 2048
    })
    ;(window as any).electronAPI = {
      downloadFile,
      cancelDownload,
      onDownloadProgress: vi.fn(() => offProgress)
    }

    const blob = await downloadFileBlob('/data-export/download/canceled', {
      defaultPath: 'export.csv'
    })

    expect(cancelDownload).not.toHaveBeenCalled()
    expect(getElectronDownloadResult(blob)).toEqual(expect.objectContaining({
      success: false,
      canceled: true,
      downloadId: 'electron-canceled'
    }))
    expect(publishNotification.mock.calls.map(([notification]) => notification.status)).toEqual([
      'running',
      'canceled'
    ])
    expect(publishNotification).toHaveBeenLastCalledWith(expect.objectContaining({
      level: 'warning',
      status: 'canceled',
      title: '已取消下载 export.csv',
      message: '已下载 2.0 KB'
    }))
    expect(offProgress).toHaveBeenCalledOnce()
  })

  it('records the current pre-aborted Electron running-to-canceled lifecycle', async () => {
    const { publishAppNotification } = await import('../notifications/events')
    const publishNotification = vi.mocked(publishAppNotification)
    publishNotification.mockClear()
    const offProgress = vi.fn()
    const onDownloadProgress = vi.fn(() => offProgress)
    const downloadFile = vi.fn()
    const cancelDownload = vi.fn()
    ;(window as any).electronAPI = {
      downloadFile,
      cancelDownload,
      onDownloadProgress
    }
    const controller = new AbortController()
    controller.abort()

    const blob = await downloadFileBlob('/data-export/download/pre-canceled', {
      defaultPath: 'pre-canceled.csv',
      signal: controller.signal
    })

    // TODO(fileRequest): pre-aborted Electron downloads currently publish running and
    // subscribe to progress before reporting cancellation; preserve this until fixed.
    expect(publishNotification.mock.calls.map(([notification]) => notification.status)).toEqual([
      'running',
      'canceled'
    ])
    expect(onDownloadProgress).toHaveBeenCalledOnce()
    expect(onDownloadProgress).toHaveBeenCalledWith(expect.any(Function))
    expect(offProgress).toHaveBeenCalledOnce()
    expect(downloadFile).not.toHaveBeenCalled()
    expect(cancelDownload).not.toHaveBeenCalled()
    expect(getElectronDownloadResult(blob)).toEqual(expect.objectContaining({
      success: false,
      canceled: true
    }))
  })

  it('preserves null progress input while publishing indeterminate progress with zero metadata total', async () => {
    const { publishAppNotification } = await import('../notifications/events')
    const publishNotification = vi.mocked(publishAppNotification)
    publishNotification.mockClear()
    let progressListener!: (progress: {
      downloadId: string
      receivedBytes: number
      totalBytes?: number | null
    }) => void
    let resolveDownload!: (value: any) => void
    const offProgress = vi.fn()
    const onDownloadProgress = vi.fn((listener: typeof progressListener) => {
      progressListener = listener
      return offProgress
    })
    const downloadFile = vi.fn((_request: { downloadId: string }) => new Promise(resolve => {
      resolveDownload = resolve
    }))
    ;(window as any).electronAPI = { downloadFile, onDownloadProgress }
    const onProgress = vi.fn()

    const downloadPromise = downloadFileBlob('/data-export/download/unknown-size', {
      defaultPath: 'unknown-size.csv',
      onProgress
    })
    const request = downloadFile.mock.calls[0][0]
    const progress = {
      downloadId: request.downloadId,
      receivedBytes: 2048,
      totalBytes: null
    }
    progressListener(progress)

    expect(onProgress).toHaveBeenCalledWith(progress)
    const progressNotification = publishNotification.mock.calls[1][0]
    // TODO(fileRequest): unknown totalBytes is currently coerced to 0 in notification
    // metadata even though onProgress preserves null and the progress stays indeterminate.
    expect(progressNotification).toMatchObject({
      status: 'running',
      message: '已下载 2.0 KB',
      metadata: {
        receivedBytes: 2048,
        totalBytes: 0
      }
    })
    expect(progressNotification).toHaveProperty('progress', undefined)

    resolveDownload({
      success: true,
      downloadId: request.downloadId,
      bytesReceived: 2048,
      totalBytes: null
    })
    await expect(downloadPromise).resolves.toBeInstanceOf(Blob)
    expect(offProgress).toHaveBeenCalledOnce()
  })
})
