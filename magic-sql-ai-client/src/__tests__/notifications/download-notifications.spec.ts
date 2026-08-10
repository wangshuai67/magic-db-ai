import { afterEach, describe, expect, it, vi } from 'vitest'
import { APP_NOTIFICATION_EVENT } from '../../notifications/events'
import type { AppNotificationInput } from '../../notifications/types'
import { downloadFileBlob } from '../../utils/fileRequest'

describe('download notifications', () => {
  afterEach(() => {
    delete (window as any).electronAPI
    vi.restoreAllMocks()
  })

  it('publishes running progress and completion for Electron streaming downloads', async () => {
    const events: AppNotificationInput[] = []
    const listener = (event: Event) => events.push((event as CustomEvent<AppNotificationInput>).detail)
    window.addEventListener(APP_NOTIFICATION_EVENT, listener)

    let progressListener: ((progress: any) => void) | undefined
    const offProgress = vi.fn()
    const downloadFile = vi.fn().mockImplementation(async ({ downloadId }) => {
      progressListener?.({ downloadId, receivedBytes: 512, totalBytes: 1024 })
      return {
        success: true,
        downloadId,
        filePath: 'C:\\tmp\\export.zip',
        bytesReceived: 1024,
        totalBytes: 1024
      }
    })
    ;(window as any).electronAPI = {
      downloadFile,
      onDownloadProgress: (handler: (progress: any) => void) => {
        progressListener = handler
        return offProgress
      }
    }

    try {
      await downloadFileBlob('/data-export/download/task-1', { defaultPath: 'export.zip' })
    } finally {
      window.removeEventListener(APP_NOTIFICATION_EVENT, listener)
    }

    expect(events.map(event => event.status)).toEqual(['running', 'running', 'completed'])
    expect(events[1]).toMatchObject({
      kind: 'download',
      progress: 50,
      message: '已下载 512 B / 1.0 KB'
    })
    expect(events[2]).toMatchObject({
      level: 'success',
      status: 'completed',
      progress: 100,
      message: 'C:\\tmp\\export.zip'
    })
    expect(new Set(events.map(event => event.id)).size).toBe(1)
    expect(offProgress).toHaveBeenCalledOnce()
  })
})