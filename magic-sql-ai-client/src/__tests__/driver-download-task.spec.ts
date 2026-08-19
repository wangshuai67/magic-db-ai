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

  it('下载源、重试和离线 ZIP 使用明确后端契约', async () => {
    const api = await loadDriverApi()
    const config = {
      mode: 'CHINA' as const,
      customUrl: null,
      resolvedRepositories: ['https://cnb.example.invalid/maven'],
      storageDirectory: 'D:/test-fixture/drivers',
    }
    mocks.get.mockResolvedValueOnce(config)
    mocks.put.mockResolvedValueOnce({ ...config, mode: 'INTERNATIONAL' })
    mocks.post
      .mockResolvedValueOnce({ ...runningTask, taskId: 'retry-task', retryOfTaskId: 'driver-task-42' })
      .mockResolvedValueOnce({ name: 'driver.jar', type: 'maven', version: '1', size: '1 MB', status: 'installed' })

    await expect(api.getDriverDownloadConfig()).resolves.toEqual(config)
    await expect(api.saveDriverDownloadConfig({ mode: 'INTERNATIONAL', customUrl: null }))
      .resolves.toMatchObject({ mode: 'INTERNATIONAL' })
    await expect(api.retryDriverDownloadTask('driver/task')).resolves.toMatchObject({ taskId: 'retry-task' })
    await expect(api.importDriverOfflinePackage('iotdb/curated', 2, new File(['zip'], 'driver.zip')))
      .resolves.toMatchObject({ status: 'installed' })

    expect(mocks.get).toHaveBeenCalledWith('/drivers/download-config')
    expect(mocks.put).toHaveBeenCalledWith('/drivers/download-config', { mode: 'INTERNATIONAL', customUrl: null })
    expect(mocks.post).toHaveBeenNthCalledWith(
      1, '/drivers/download-tasks/driver%2Ftask/retry', null, { errorMode: 'silent' }
    )
    expect(mocks.post.mock.calls[1][0]).toBe('/drivers/iotdb%2Fcurated/libraries/2/offline-package')
    expect(mocks.post.mock.calls[1][1]).toBeInstanceOf(FormData)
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

  it('通知保留速度、实际源、回退、校验、SHA 和失败分类', async () => {
    const { trackDriverDownloadTask } = await loadDriverApi()
    trackDriverDownloadTask({
      ...runningTask,
      status: 'FAILED',
      cancelable: false,
      speedBytesPerSecond: 4096,
      actualSource: 'https://repo.maven.apache.org',
      sourceAttemptHistory: [
        { repositoryId: 'cnb-curated', category: 'circuit-open', success: false },
        { repositoryId: 'maven-central', category: 'success', success: true },
      ],
      verificationStatus: 'FAILED',
      expectedSha256: { artifact: 'a'.repeat(64) },
      actualSha256: { artifact: 'b'.repeat(64) },
      failureCode: 'SHA256_MISMATCH',
      recoverable: true,
    })

    expect(latestNotification().message).toContain('SHA256_MISMATCH')
    expect(latestNotification().metadata).toMatchObject({
      speedBytesPerSecond: 4096,
      actualSource: 'https://repo.maven.apache.org',
      verificationStatus: 'FAILED',
      failureCode: 'SHA256_MISMATCH',
      recoverable: true,
    })
    expect(latestNotification().metadata.sourceAttemptHistory).toContain('circuit-open')
    expect(latestNotification().metadata.expectedSha256).toContain('artifact')
    expect(latestNotification().metadata.actualSha256).toContain('artifact')
  })

  it('驱动中心持续显示下载中遥测、内置只读、源设置与离线 ZIP 入口', () => {
    const source = readFileSync('src/views/DriverCenter.vue', 'utf8')

    expect(source).toContain('createDriverDownloadTask(driver.id, libIndex)')
    expect(source).toContain(':indeterminate="getLibraryDownloadTask(selectedDriver.id, $index)?.progress == null"')
    expect(source).toContain('<el-icon class="btn-icon"><Loading /></el-icon>下载中')
    expect(source).toContain('getLibraryDownloadTask(selectedDriver.id, $index)?.actualSource')
    expect(source).toContain('hasDriverCircuitOpen')
    expect(source).toContain('driverTaskShaSummary')
    expect(source).toContain("d.distribution === 'BUNDLED'")
    expect(source).toContain("selectedDriver.runtimeKind === 'NATIVE'")
    expect(source).toContain('getDriverDownloadConfig')
    expect(source).toContain('importDriverOfflinePackage')
    expect(source).toContain('accept=".zip,application/zip"')
    expect(source).not.toContain('d.libraries.length === 0')
    expect(source).not.toContain('downloadDriverLib(')
  })

  it('客户端 API 只暴露异步下载任务，不保留同步安装旁路', () => {
    const source = readFileSync('src/api/driver.ts', 'utf8')

    expect(source).toContain('export function createDriverDownloadTask')
    expect(source).toContain('/download-tasks`')
    expect(source).not.toContain('export async function downloadDriverLib')
    expect(source).not.toContain('/libraries/${libIndex}/install')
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
