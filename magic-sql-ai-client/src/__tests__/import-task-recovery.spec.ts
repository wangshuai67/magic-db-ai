import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  publishAppNotification: vi.fn(),
  get: vi.fn(),
  post: vi.fn(),
}))
vi.mock('../notifications/events', () => ({ publishAppNotification: mocks.publishAppNotification }))
vi.mock('../utils/request', () => ({ default: { get: mocks.get, post: mocks.post } }))

import {
  publishImportTaskNotification,
  recoverActiveImportTasks,
  uploadImportTask,
  type ImportTask,
  type ImportTaskUploadRequest,
} from '../api/import-task'

const IMPORT_WATERMARK_KEY = 'magic-sql-ai.import-task.recovery.watermark'
const IMPORT_NOTIFIED_IDS_KEY = 'magic-sql-ai.import-task.recovery.notified-ids'
const DRIVER_WATERMARK_KEY = 'magic-sql-ai.driver-download.recovery.watermark'
const DRIVER_NOTIFIED_IDS_KEY = 'magic-sql-ai.driver-download.recovery.notified-ids'

function makeTask(patch: Partial<ImportTask>): ImportTask {
  return {
    taskId: 'task-x', taskType: 'IMPORT', title: '导入 data.csv', dataSourceId: 1,
    fileName: 'data.csv', importType: 'CSV', transactionMode: 'PER_BATCH_BEST_EFFORT',
    status: 'RUNNING', progress: 40, completedUnits: 4, totalUnits: 10,
    successUnits: 4, failedUnits: 0, successRows: 400, failedRows: 0,
    cancelable: true, failedBatches: [],
    ...patch,
  }
}

function notificationsFor(dedupeKey: string) {
  return mocks.publishAppNotification.mock.calls
    .map(call => call[0])
    .filter(payload => payload?.dedupeKey === dedupeKey)
}

describe('uploadImportTask', () => {
  beforeEach(() => {
    mocks.post.mockReset()
  })

  it('构造 file + request JSON 的精确 multipart，request 不携带前端批次', async () => {
    const task = makeTask({ taskId: 'task-upload-1', status: 'PENDING' })
    mocks.post.mockResolvedValue(task)
    const file = new File(['id,name\n1,a\n'], 'orders.csv', { type: 'text/csv' })
    const payload: ImportTaskUploadRequest = {
      dataSourceId: 7,
      databaseName: 'shop',
      schemaName: 'public',
      tableName: 'orders',
      fileName: 'orders.csv',
      importType: 'CSV',
      transactionMode: 'PER_BATCH_BEST_EFFORT',
      preludeSql: 'DELETE FROM "public"."orders"',
      batchSize: 100,
    }

    const result = await uploadImportTask(file, payload)

    expect(result).toBe(task)
    const [url, body] = mocks.post.mock.calls[0]
    expect(url).toBe('/import/tasks/upload')
    expect(body).toBeInstanceOf(FormData)
    const form = body as FormData
    expect((form.get('file') as File).name).toBe('orders.csv')
    expect((form.get('file') as File).size).toBe(file.size)
    const requestPart = form.get('request')
    expect(typeof requestPart).toBe('string')
    expect(JSON.parse(String(requestPart))).toEqual(payload)
    expect(JSON.parse(String(requestPart))).not.toHaveProperty('batches')
    expect(mocks.post.mock.calls[0]).toHaveLength(2)
  })
})

describe('recoverActiveImportTasks', () => {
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

  it('按 dataSourceId/limit 查询并把活动任务重新挂回单实例追踪', async () => {
    const running = makeTask({ taskId: 'task-run', status: 'RUNNING' })
    const pending = makeTask({ taskId: 'task-pending', status: 'PENDING', progress: 0 })
    const canceling = makeTask({ taskId: 'task-canceling', status: 'CANCELING' })
    mocks.get.mockImplementation((url: string) => {
      if (url === '/import/tasks') return Promise.resolve([running, pending, canceling])
      return Promise.reject(new Error(`unexpected ${url}`))
    })

    await recoverActiveImportTasks({ dataSourceId: 7, limit: 9 })

    expect(mocks.get).toHaveBeenCalledWith('/import/tasks', expect.objectContaining({
      params: { dataSourceId: 7, limit: 9 },
      errorMode: 'silent',
    }))
    expect(notificationsFor('task:import:task-run').length).toBeGreaterThan(0)
    expect(notificationsFor('task:import:task-pending').length).toBeGreaterThan(0)
    expect(notificationsFor('task:import:task-canceling').length).toBeGreaterThan(0)
    expect(notificationsFor('task:import:task-run').every(payload => payload.read === true)).toBe(true)
  })

  it('按独立水位补发离线终态一次，并持久化已通知 taskId', async () => {
    localStorage.setItem(IMPORT_WATERMARK_KEY, '1000')
    localStorage.setItem(DRIVER_WATERMARK_KEY, 'driver-watermark')
    localStorage.setItem(DRIVER_NOTIFIED_IDS_KEY, '["driver-done"]')
    const offlineDone = makeTask({
      taskId: 'task-done', status: 'COMPLETED', progress: 100,
      finishedAt: new Date(2000).toISOString(),
    })
    const oldDone = makeTask({
      taskId: 'task-old', status: 'FAILED', progress: 60,
      finishedAt: new Date(500).toISOString(),
    })
    mocks.get.mockResolvedValue([offlineDone, oldDone])

    await recoverActiveImportTasks()
    await recoverActiveImportTasks()

    const republished = notificationsFor('task:import:task-done')
    expect(republished).toHaveLength(1)
    expect(republished[0]).toMatchObject({ read: false, status: 'completed', level: 'success' })
    expect(notificationsFor('task:import:task-old')).toHaveLength(0)
    expect(JSON.parse(localStorage.getItem(IMPORT_NOTIFIED_IDS_KEY)!)).toContain('task-done')
    expect(localStorage.getItem(DRIVER_WATERMARK_KEY)).toBe('driver-watermark')
    expect(localStorage.getItem(DRIVER_NOTIFIED_IDS_KEY)).toBe('["driver-done"]')
  })

  it('并发重复启动复用同一次恢复，不重复补发终态', async () => {
    localStorage.setItem(IMPORT_WATERMARK_KEY, '1000')
    const done = makeTask({
      taskId: 'task-concurrent-done', status: 'COMPLETED', progress: 100,
      finishedAt: new Date(2000).toISOString(),
    })
    let resolveTasks!: (tasks: ImportTask[]) => void
    mocks.get.mockReturnValue(new Promise<ImportTask[]>(resolve => { resolveTasks = resolve }))

    const first = recoverActiveImportTasks()
    const second = recoverActiveImportTasks()
    expect(mocks.get).toHaveBeenCalledTimes(1)
    resolveTasks([done])
    await Promise.all([first, second])

    expect(notificationsFor('task:import:task-concurrent-done')).toHaveLength(1)
  })

  it('在线已发布的终态会登记 taskId，重启恢复不会重复补发', async () => {
    const done = makeTask({
      taskId: 'task-online-done', status: 'COMPLETED', progress: 100,
      finishedAt: new Date(2000).toISOString(),
    })
    publishImportTaskNotification(done)
    localStorage.setItem(IMPORT_WATERMARK_KEY, '1000')
    mocks.get.mockResolvedValue([done])

    await recoverActiveImportTasks()

    expect(notificationsFor('task:import:task-online-done')).toHaveLength(1)
  })

  it('首次启用只建立模块水位，不补发历史终态', async () => {
    mocks.get.mockResolvedValue([makeTask({
      taskId: 'task-history', status: 'COMPLETED', progress: 100,
      finishedAt: new Date(2000).toISOString(),
    })])

    await recoverActiveImportTasks()

    expect(notificationsFor('task:import:task-history')).toHaveLength(0)
    expect(Number(localStorage.getItem(IMPORT_WATERMARK_KEY))).toBeGreaterThan(0)
  })

  it('localStorage 读写异常时仍恢复活动任务且不阻塞启动', async () => {
    const running = makeTask({ taskId: 'task-storage-error', status: 'RUNNING' })
    mocks.get.mockResolvedValue([running])
    const getItem = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('denied') })
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('denied') })
    try {
      await expect(recoverActiveImportTasks()).resolves.toBeUndefined()
      expect(notificationsFor('task:import:task-storage-error').length).toBeGreaterThan(0)
    } finally {
      getItem.mockRestore()
      setItem.mockRestore()
    }
  })

  it('列表请求失败时静默返回且不推进水位', async () => {
    mocks.get.mockRejectedValue(new Error('offline'))

    await expect(recoverActiveImportTasks()).resolves.toBeUndefined()

    expect(localStorage.getItem(IMPORT_WATERMARK_KEY)).toBeNull()
  })
})
