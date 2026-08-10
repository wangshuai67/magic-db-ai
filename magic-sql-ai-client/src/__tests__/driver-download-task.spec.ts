import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
  delete: vi.fn(),
  publishAppNotification: vi.fn(),
}))

vi.mock('../utils/request', () => ({
  default: {
    get: mocks.get,
    post: mocks.post,
    put: mocks.put,
    delete: mocks.delete,
  },
}))
vi.mock('../notifications/events', () => ({ publishAppNotification: mocks.publishAppNotification }))

const runningTask = {
  taskId: 'driver-task-42',
  taskType: 'DRIVER_DOWNLOAD',
  title: '下载 PostgreSQL JDBC',
  driverKey: 'postgresql',
  driverName: 'PostgreSQL',
  libraryIndex: 0,
  libraryName: 'postgresql.jar',
  status: 'RUNNING' as const,
  currentStep: 'DOWNLOADING',
  progress: null,
  completedUnits: 2 * 1024 * 1024,
  totalUnits: null,
  cancelable: true,
}

async function loadDriverApi() {
  vi.resetModules()
  return import('../api/driver')
}

function latestNotification() {
  return mocks.publishAppNotification.mock.calls.at(-1)?.[0]
}

describe('驱动下载异步任务前端闭环', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.clearAllTimers()
    vi.useRealTimers()
  })

  it('创建、查询和取消使用后端真实任务接口', async () => {
    mocks.post.mockResolvedValueOnce(runningTask).mockResolvedValueOnce({
      ...runningTask,
      status: 'CANCELING',
      cancelable: false,
    })
    mocks.get.mockResolvedValueOnce(runningTask)
    const api = await loadDriverApi()

    await expect(api.createDriverDownloadTask('postgresql/42', 3)).resolves.toEqual(runningTask)
    await expect(api.getDriverDownloadTask('driver/task')).resolves.toEqual(runningTask)
    await expect(api.cancelDriverDownloadTask('driver/task')).resolves.toMatchObject({ status: 'CANCELING' })

    expect(mocks.post).toHaveBeenNthCalledWith(
      1,
      '/drivers/postgresql%2F42/libraries/3/download-tasks'
    )
    expect(mocks.get).toHaveBeenCalledWith(
      '/drivers/download-tasks/driver%2Ftask',
      { errorMode: 'silent' }
    )
    expect(mocks.post).toHaveBeenNthCalledWith(
      2,
      '/drivers/download-tasks/driver%2Ftask/cancel',
      null,
      { errorMode: 'silent' }
    )
  })

  it('页面取消订阅后模块级轮询仍完成通知，未知总大小不伪造百分比', async () => {
    mocks.get.mockResolvedValueOnce({
      ...runningTask,
      status: 'COMPLETED',
      currentStep: 'REGISTERING',
      progress: 100,
      completedUnits: 4 * 1024 * 1024,
      totalUnits: 4 * 1024 * 1024,
      cancelable: false,
    })
    const { trackDriverDownloadTask } = await loadDriverApi()
    const listener = vi.fn()

    const unsubscribe = trackDriverDownloadTask(runningTask, listener)
    expect(latestNotification()).toMatchObject({
      id: 'task:driver-download:driver-task-42',
      dedupeKey: 'task:driver-download:driver-task-42',
      kind: 'download',
      status: 'running',
      progress: undefined,
      read: true,
    })
    expect(latestNotification().message).toContain('已下载 2.00 MB')

    unsubscribe()
    await vi.advanceTimersByTimeAsync(800)

    expect(listener).toHaveBeenCalledTimes(1)
    expect(mocks.get).toHaveBeenCalledTimes(1)
    expect(latestNotification()).toMatchObject({
      id: 'task:driver-download:driver-task-42',
      dedupeKey: 'task:driver-download:driver-task-42',
      level: 'success',
      status: 'completed',
      progress: 100,
      read: false,
    })
  })

  it('同一 taskId 重复追踪只保留一个轮询器', async () => {
    mocks.get.mockResolvedValue({ ...runningTask, currentStep: 'VERIFYING' })
    const { trackDriverDownloadTask } = await loadDriverApi()

    trackDriverDownloadTask(runningTask)
    trackDriverDownloadTask({ ...runningTask, currentStep: 'RESOLVING' })
    await vi.advanceTimersByTimeAsync(800)

    expect(mocks.get).toHaveBeenCalledTimes(1)
  })

  it('轮询请求未返回时重复追踪不会发起并发查询', async () => {
    let resolveFirstPoll!: (task: typeof runningTask) => void
    const firstPoll = new Promise<typeof runningTask>(resolve => {
      resolveFirstPoll = resolve
    })
    mocks.get
      .mockReturnValueOnce(firstPoll)
      .mockResolvedValueOnce({ ...runningTask, status: 'COMPLETED', cancelable: false })
    const { trackDriverDownloadTask } = await loadDriverApi()

    trackDriverDownloadTask(runningTask)
    await vi.advanceTimersByTimeAsync(800)
    expect(mocks.get).toHaveBeenCalledTimes(1)

    trackDriverDownloadTask({ ...runningTask, currentStep: 'VERIFYING' })
    await vi.advanceTimersByTimeAsync(5_000)
    expect(mocks.get).toHaveBeenCalledTimes(1)

    resolveFirstPoll({ ...runningTask, currentStep: 'INSTALLING' })
    await Promise.resolve()
    await vi.advanceTimersByTimeAsync(800)
    expect(mocks.get).toHaveBeenCalledTimes(2)
  })

  it.each([
    ['COMPLETED_WITH_ERRORS', 'warning', 'completed', false],
    ['FAILED', 'error', 'failed', false],
    ['CANCELED', 'warning', 'canceled', false],
  ] as const)('准确映射终态 %s', async (status, level, notificationStatus, read) => {
    const { trackDriverDownloadTask } = await loadDriverApi()
    trackDriverDownloadTask({
      ...runningTask,
      status,
      progress: status === 'FAILED' ? null : 100,
      errorMessage: status === 'FAILED' ? 'HTTP 503，下载源暂时不可用' : undefined,
      cancelable: false,
    })

    expect(latestNotification()).toMatchObject({
      dedupeKey: 'task:driver-download:driver-task-42',
      level,
      status: notificationStatus,
      read,
    })
    if (status === 'FAILED') expect(latestNotification().message).toContain('HTTP 503')
  })

  it('字节格式与阶段文案只基于后端真实数据', async () => {
    const { driverDownloadStepLabel, formatDriverDownloadBytes } = await loadDriverApi()

    expect(driverDownloadStepLabel('VERIFYING')).toBe('校验文件')
    expect(driverDownloadStepLabel('REGISTERING')).toBe('注册驱动')
    expect(formatDriverDownloadBytes(null)).toBe('未知')
    expect(formatDriverDownloadBytes(1536)).toBe('1.50 KB')
  })

  it('驱动中心安装入口已切换任务接口并展示不确定进度与取消入口', () => {
    const source = readFileSync('src/views/DriverCenter.vue', 'utf8')

    expect(source).toContain('createDriverDownloadTask(driver.id, libIndex)')
    expect(source).toContain(':indeterminate="getLibraryDownloadTask(selectedDriver.id, $index)?.progress == null"')
    expect(source).toContain('@click="onCancelDownload(getLibraryDownloadTask(selectedDriver.id, $index))"')
    expect(source).not.toContain('downloadDriverLib(')
  })
})

describe('驱动下载任务补充边界', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.resetAllMocks()
  })

  afterEach(() => {
    vi.clearAllTimers()
    vi.useRealTimers()
  })

  it('连续轮询失败按 800→2000→4000 毫秒退避并在第三次发布 warning', async () => {
    mocks.get.mockRejectedValue(new Error('driver registry offline'))
    const { trackDriverDownloadTask } = await loadDriverApi()

    trackDriverDownloadTask(runningTask)

    await vi.advanceTimersByTimeAsync(799)
    expect(mocks.get).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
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

    expect(latestNotification()).toEqual(expect.objectContaining({
      id: 'task:driver-download:driver-task-42',
      dedupeKey: 'task:driver-download:driver-task-42',
      kind: 'download',
      level: 'warning',
      status: 'running',
      title: '下载 PostgreSQL JDBC',
      read: true,
    }))
    expect(latestNotification().message).toBe('暂时无法获取下载进度，后台任务可能仍在运行，正在自动重试…')
    expect(mocks.publishAppNotification.mock.calls.filter(([item]) => item.level === 'warning')).toHaveLength(1)
  })

  it('终态追踪超过 50 条时淘汰更新时间最老的任务', async () => {
    const { listTrackedDriverDownloadTasks, trackDriverDownloadTask } = await loadDriverApi()

    for (let index = 0; index < 51; index++) {
      trackDriverDownloadTask({
        ...runningTask,
        taskId: `terminal-driver-task-${index}`,
        status: 'COMPLETED',
        cancelable: false,
        updateTime: new Date(Date.UTC(2026, 0, 1, 0, 0, index)).toISOString(),
      })
    }

    const trackedTaskIds = listTrackedDriverDownloadTasks().map(task => task.taskId)
    expect(trackedTaskIds).toHaveLength(50)
    expect(trackedTaskIds).not.toContain('terminal-driver-task-0')
    expect(trackedTaskIds).toContain('terminal-driver-task-1')
    expect(trackedTaskIds).toContain('terminal-driver-task-50')
  })

  it('CANCELING 保持运行态并展示安全停止清理文案', async () => {
    const { trackDriverDownloadTask } = await loadDriverApi()

    trackDriverDownloadTask({
      ...runningTask,
      status: 'CANCELING',
      cancelable: false,
    })

    expect(latestNotification()).toEqual(expect.objectContaining({
      dedupeKey: 'task:driver-download:driver-task-42',
      level: 'info',
      status: 'running',
      message: '正在安全停止下载并清理临时文件…',
      read: true,
      metadata: expect.objectContaining({ cancelable: false }),
    }))
  })
})
