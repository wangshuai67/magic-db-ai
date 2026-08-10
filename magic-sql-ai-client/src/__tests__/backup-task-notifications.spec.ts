import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  delete: vi.fn(),
  downloadFileBlob: vi.fn(),
  publishAppNotification: vi.fn(),
}))

vi.mock('../utils/request', () => ({
  default: {
    get: mocks.get,
    post: mocks.post,
    delete: mocks.delete,
  },
}))
vi.mock('../utils/fileRequest', () => ({ downloadFileBlob: mocks.downloadFileBlob }))
vi.mock('../notifications/events', () => ({ publishAppNotification: mocks.publishAppNotification }))

const initialTask = {
  taskId: 'backup-42',
  taskType: 'BACKUP' as const,
  title: '备份 app',
  dataSourceId: 7,
  databaseName: 'app',
  status: 'RUNNING' as const,
  progress: 35,
  currentStep: '正在备份 orders',
  completedUnits: 1,
  totalUnits: 3,
  successUnits: 0,
  failedUnits: 0,
  cancelable: true,
}

describe('备份任务后台通知追踪', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.clearAllMocks()
    vi.resetModules()
  })

  afterEach(() => {
    vi.clearAllTimers()
    vi.useRealTimers()
  })

  it('关闭组件订阅后仍轮询到完成，并使用固定 dedupeKey 更新同一通知', async () => {
    mocks.get.mockResolvedValueOnce({
      ...initialTask,
      status: 'COMPLETED',
      progress: 100,
      currentStep: '备份完成',
      completedUnits: 3,
      successUnits: 3,
      backupId: 99,
      cancelable: false,
    })
    const { trackBackupTask } = await import('../api/backup')
    const listener = vi.fn()

    const unsubscribe = trackBackupTask(initialTask, listener)
    expect(listener).toHaveBeenCalledTimes(1)
    expect(mocks.publishAppNotification).toHaveBeenLastCalledWith(expect.objectContaining({
      id: 'task:backup:backup-42',
      dedupeKey: 'task:backup:backup-42',
      status: 'running',
      progress: 35,
      read: true,
    }))

    unsubscribe()
    await vi.advanceTimersByTimeAsync(1000)

    expect(mocks.get).toHaveBeenCalledWith('/backup/tasks/backup-42', expect.objectContaining({ errorMode: 'silent' }))
    expect(listener).toHaveBeenCalledTimes(1)
    expect(mocks.publishAppNotification).toHaveBeenLastCalledWith(expect.objectContaining({
      id: 'task:backup:backup-42',
      dedupeKey: 'task:backup:backup-42',
      level: 'success',
      status: 'completed',
      progress: 100,
      read: false,
      metadata: expect.objectContaining({ taskId: 'backup-42', backupId: 99 }),
    }))
  })
})

describe('备份任务轮询间隔与终态文案', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.clearAllMocks()
    vi.resetModules()
  })

  afterEach(() => {
    vi.clearAllTimers()
    vi.useRealTimers()
  })

  it('失败后按 2 秒、4 秒和上限 5 秒退避，并在第 3 次失败时 warning', async () => {
    mocks.get.mockRejectedValue(new Error('network unavailable'))
    const { trackBackupTask } = await import('../api/backup')

    trackBackupTask({ ...initialTask, taskId: 'backup-retry' })
    await vi.advanceTimersByTimeAsync(1000)
    expect(mocks.get).toHaveBeenCalledTimes(1)
    expect(mocks.publishAppNotification.mock.calls.filter(([item]) => item.level === 'warning')).toHaveLength(0)

    await vi.advanceTimersByTimeAsync(1999)
    expect(mocks.get).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(mocks.get).toHaveBeenCalledTimes(2)
    expect(mocks.publishAppNotification.mock.calls.filter(([item]) => item.level === 'warning')).toHaveLength(0)

    await vi.advanceTimersByTimeAsync(3999)
    expect(mocks.get).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(1)
    expect(mocks.get).toHaveBeenCalledTimes(3)
    expect(mocks.publishAppNotification.mock.calls.filter(([item]) => item.level === 'warning')).toHaveLength(1)
    expect(mocks.publishAppNotification).toHaveBeenLastCalledWith(expect.objectContaining({
      id: 'task:backup:backup-retry',
      level: 'warning',
      status: 'running',
      message: '暂时无法获取任务进度，正在自动重试…',
      read: true,
    }))

    await vi.advanceTimersByTimeAsync(4999)
    expect(mocks.get).toHaveBeenCalledTimes(3)
    await vi.advanceTimersByTimeAsync(1)
    expect(mocks.get).toHaveBeenCalledTimes(4)
    expect(mocks.publishAppNotification).toHaveBeenCalledTimes(2)
  })

  it('收到 PENDING 后使用 1200ms，收到 RUNNING 后恢复 1000ms', async () => {
    mocks.get
      .mockResolvedValueOnce({ ...initialTask, taskId: 'backup-interval', status: 'PENDING' })
      .mockResolvedValueOnce({ ...initialTask, taskId: 'backup-interval', status: 'RUNNING', progress: 60 })
      .mockResolvedValueOnce({ ...initialTask, taskId: 'backup-interval', status: 'COMPLETED', progress: 100 })
    const { trackBackupTask } = await import('../api/backup')

    trackBackupTask({ ...initialTask, taskId: 'backup-interval' })
    await vi.advanceTimersByTimeAsync(1000)
    expect(mocks.get).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(1199)
    expect(mocks.get).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(mocks.get).toHaveBeenCalledTimes(2)

    await vi.advanceTimersByTimeAsync(999)
    expect(mocks.get).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(1)
    expect(mocks.get).toHaveBeenCalledTimes(3)
  })

  it('发布 RESTORE 完成、CANCELED 和 FAILED 的终态文案', async () => {
    const { trackBackupTask } = await import('../api/backup')

    trackBackupTask({
      ...initialTask,
      taskId: 'restore-completed',
      taskType: 'RESTORE',
      title: '恢复 app',
      status: 'COMPLETED',
      progress: 100,
      cancelable: false,
    })
    expect(mocks.publishAppNotification).toHaveBeenLastCalledWith(expect.objectContaining({
      status: 'completed',
      level: 'success',
      message: '数据恢复完成',
      read: false,
    }))

    trackBackupTask({
      ...initialTask,
      taskId: 'backup-canceled',
      status: 'CANCELED',
      completedUnits: 1,
      totalUnits: 3,
      cancelable: false,
    })
    expect(mocks.publishAppNotification).toHaveBeenLastCalledWith(expect.objectContaining({
      status: 'canceled',
      level: 'warning',
      message: '任务已取消，1 / 3',
      read: false,
    }))

    trackBackupTask({
      ...initialTask,
      taskId: 'backup-failed',
      status: 'FAILED',
      errorMessage: '磁盘空间不足',
      cancelable: false,
    })
    expect(mocks.publishAppNotification).toHaveBeenLastCalledWith(expect.objectContaining({
      status: 'failed',
      level: 'error',
      message: '磁盘空间不足',
      read: false,
    }))
  })

  it('轮询到终态后清理 tracker，使同一任务 ID 可重新追踪', async () => {
    mocks.get.mockResolvedValue({
      ...initialTask,
      taskId: 'backup-retrack',
      status: 'COMPLETED',
      progress: 100,
      cancelable: false,
    })
    const { trackBackupTask } = await import('../api/backup')
    const task = { ...initialTask, taskId: 'backup-retrack' }

    trackBackupTask(task)
    await vi.advanceTimersByTimeAsync(1000)
    expect(mocks.get).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(10_000)
    expect(mocks.get).toHaveBeenCalledTimes(1)

    trackBackupTask(task)
    await vi.advanceTimersByTimeAsync(1000)
    expect(mocks.get).toHaveBeenCalledTimes(2)
  })
})