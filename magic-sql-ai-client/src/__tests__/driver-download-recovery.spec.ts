import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  publishAppNotification: vi.fn(),
  get: vi.fn(),
  post: vi.fn(),
}))
vi.mock('../notifications/events', () => ({ publishAppNotification: mocks.publishAppNotification }))
vi.mock('../utils/request', () => ({ default: { get: mocks.get, post: mocks.post } }))

import {
  recoverActiveDriverDownloadTasks,
  type DriverDownloadTask,
} from '../api/driver'

const DRIVER_WATERMARK_KEY = 'magic-sql-ai.driver-download.recovery.watermark'
const DRIVER_NOTIFIED_IDS_KEY = 'magic-sql-ai.driver-download.recovery.notified-ids'
const IMPORT_WATERMARK_KEY = 'magic-sql-ai.import-task.recovery.watermark'
const IMPORT_NOTIFIED_IDS_KEY = 'magic-sql-ai.import-task.recovery.notified-ids'

function makeTask(patch: Partial<DriverDownloadTask>): DriverDownloadTask {
  return {
    taskId: 'dl-x', taskType: 'DRIVER_DOWNLOAD', title: '下载驱动 mysql-connector-j',
    driverKey: 'mysql', driverName: 'MySQL', libraryIndex: 0, libraryName: 'mysql-connector-j',
    status: 'RUNNING', currentStep: 'DOWNLOADING', progress: 40,
    completedUnits: 400, totalUnits: 1000, cancelable: true,
    ...patch,
  }
}

function notificationsFor(dedupeKey: string) {
  return mocks.publishAppNotification.mock.calls
    .map(call => call[0])
    .filter(payload => payload?.dedupeKey === dedupeKey)
}

describe('recoverActiveDriverDownloadTasks', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    mocks.get.mockReset()
    mocks.post.mockReset()
    mocks.publishAppNotification.mockReset()
    localStorage.clear()
  })

  afterEach(() => {
    vi.clearAllTimers()
    vi.useRealTimers()
  })

  it('按 driverKey/limit 查询并把活动任务重新挂回单实例追踪', async () => {
    const running = makeTask({ taskId: 'dl-run', status: 'RUNNING' })
    const pending = makeTask({ taskId: 'dl-pending', status: 'PENDING', currentStep: 'PENDING' })
    mocks.get.mockImplementation((url: string) => {
      if (url === '/drivers/download-tasks') return Promise.resolve([running, pending])
      return Promise.reject(new Error(`unexpected ${url}`))
    })

    await recoverActiveDriverDownloadTasks({ driverKey: 'mysql', limit: 10 })

    expect(mocks.get).toHaveBeenCalledWith('/drivers/download-tasks', expect.objectContaining({
      params: { driverKey: 'mysql', limit: 10 },
      errorMode: 'silent',
    }))
    expect(notificationsFor('task:driver-download:dl-run').length).toBeGreaterThan(0)
    expect(notificationsFor('task:driver-download:dl-pending').length).toBeGreaterThan(0)
    expect(notificationsFor('task:driver-download:dl-run').every(payload => payload.read === true)).toBe(true)
  })

  it('按独立水位补发离线终态一次，并持久化已通知 taskId', async () => {
    localStorage.setItem(DRIVER_WATERMARK_KEY, '1000')
    localStorage.setItem(IMPORT_WATERMARK_KEY, 'import-watermark')
    localStorage.setItem(IMPORT_NOTIFIED_IDS_KEY, '["import-done"]')
    const offlineDone = makeTask({
      taskId: 'dl-done', status: 'COMPLETED', progress: 100,
      finishTime: new Date(2000).toISOString(),
    })
    const oldFailed = makeTask({
      taskId: 'dl-old', status: 'FAILED', errorMessage: '网络错误',
      finishTime: new Date(500).toISOString(),
    })
    mocks.get.mockResolvedValue([offlineDone, oldFailed])

    await recoverActiveDriverDownloadTasks()
    await recoverActiveDriverDownloadTasks()

    const republished = notificationsFor('task:driver-download:dl-done')
    expect(republished).toHaveLength(1)
    expect(republished[0]).toMatchObject({ read: false, status: 'completed', level: 'success' })
    expect(notificationsFor('task:driver-download:dl-old')).toHaveLength(0)
    expect(JSON.parse(localStorage.getItem(DRIVER_NOTIFIED_IDS_KEY)!)).toContain('dl-done')
    expect(localStorage.getItem(IMPORT_WATERMARK_KEY)).toBe('import-watermark')
    expect(localStorage.getItem(IMPORT_NOTIFIED_IDS_KEY)).toBe('["import-done"]')
  })

  it('并发重复启动复用同一次恢复，不重复补发终态', async () => {
    localStorage.setItem(DRIVER_WATERMARK_KEY, '1000')
    const done = makeTask({
      taskId: 'dl-concurrent-done', status: 'COMPLETED', progress: 100,
      finishTime: new Date(2000).toISOString(),
    })
    let resolveTasks!: (tasks: DriverDownloadTask[]) => void
    mocks.get.mockReturnValue(new Promise<DriverDownloadTask[]>(resolve => { resolveTasks = resolve }))

    const first = recoverActiveDriverDownloadTasks()
    const second = recoverActiveDriverDownloadTasks()
    expect(mocks.get).toHaveBeenCalledTimes(1)
    resolveTasks([done])
    await Promise.all([first, second])

    expect(notificationsFor('task:driver-download:dl-concurrent-done')).toHaveLength(1)
  })

  it('首次启用只建立模块水位，不补发历史终态', async () => {
    mocks.get.mockResolvedValue([makeTask({
      taskId: 'dl-history', status: 'COMPLETED', progress: 100,
      finishTime: new Date(2000).toISOString(),
    })])

    await recoverActiveDriverDownloadTasks()

    expect(notificationsFor('task:driver-download:dl-history')).toHaveLength(0)
    expect(Number(localStorage.getItem(DRIVER_WATERMARK_KEY))).toBeGreaterThan(0)
  })

  it('localStorage 读写异常时仍恢复活动任务且不阻塞启动', async () => {
    const running = makeTask({ taskId: 'dl-storage-error', status: 'RUNNING' })
    mocks.get.mockResolvedValue([running])
    const getItem = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('denied') })
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('denied') })
    try {
      await expect(recoverActiveDriverDownloadTasks()).resolves.toBeUndefined()
      expect(notificationsFor('task:driver-download:dl-storage-error').length).toBeGreaterThan(0)
    } finally {
      getItem.mockRestore()
      setItem.mockRestore()
    }
  })

  it('列表请求失败时静默返回且不推进水位', async () => {
    mocks.get.mockRejectedValue(new Error('offline'))

    await expect(recoverActiveDriverDownloadTasks()).resolves.toBeUndefined()

    expect(localStorage.getItem(DRIVER_WATERMARK_KEY)).toBeNull()
  })
})
