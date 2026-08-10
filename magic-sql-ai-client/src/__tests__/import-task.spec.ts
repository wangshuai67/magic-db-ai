import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ publishAppNotification: vi.fn() }))
vi.mock('../notifications/events', () => ({ publishAppNotification: mocks.publishAppNotification }))
vi.mock('../utils/request', () => ({ default: { get: vi.fn(), post: vi.fn() } }))

import {
  IMPORT_BACKGROUND_THRESHOLDS,
  getImportBackgroundReasons,
  publishImportTaskNotification,
  shouldRunImportInBackground,
  type ImportTask,
} from '../api/import-task'

const belowThresholds = {
  fileSizeBytes: IMPORT_BACKGROUND_THRESHOLDS.fileSizeBytes - 1,
  estimatedRows: IMPORT_BACKGROUND_THRESHOLDS.estimatedRows - 1,
  batchCount: IMPORT_BACKGROUND_THRESHOLDS.batchCount - 1,
  sqlStatementCount: IMPORT_BACKGROUND_THRESHOLDS.sqlStatementCount - 1,
}

describe('import background task thresholds', () => {
  beforeEach(() => mocks.publishAppNotification.mockReset())

  it('keeps small imports on the foreground path', () => {
    expect(shouldRunImportInBackground(belowThresholds)).toBe(false)
    expect(getImportBackgroundReasons(belowThresholds)).toEqual([])
  })

  it.each([
    ['file-size', { fileSizeBytes: IMPORT_BACKGROUND_THRESHOLDS.fileSizeBytes }],
    ['estimated-rows', { estimatedRows: IMPORT_BACKGROUND_THRESHOLDS.estimatedRows }],
    ['batch-count', { batchCount: IMPORT_BACKGROUND_THRESHOLDS.batchCount }],
    ['sql-statements', { sqlStatementCount: IMPORT_BACKGROUND_THRESHOLDS.sqlStatementCount }],
  ] as const)('switches to background exactly at the %s boundary', (reason, patch) => {
    const metrics = { ...belowThresholds, ...patch }
    expect(shouldRunImportInBackground(metrics)).toBe(true)
    expect(getImportBackgroundReasons(metrics)).toContain(reason)
  })

  it('publishes terminal task updates with a stable task dedupe key', () => {
    const task: ImportTask = {
      taskId: 'task-42', taskType: 'IMPORT', title: '导入 orders.csv', dataSourceId: 1,
      fileName: 'orders.csv', importType: 'CSV', transactionMode: 'PER_BATCH_BEST_EFFORT',
      status: 'COMPLETED_WITH_ERRORS', progress: 100, completedUnits: 10, totalUnits: 10,
      successUnits: 8, failedUnits: 2, successRows: 800, failedRows: 200,
      cancelable: false, failedBatches: [],
    }
    publishImportTaskNotification(task)
    expect(mocks.publishAppNotification).toHaveBeenCalledWith(expect.objectContaining({
      id: 'import-task:task-42', dedupeKey: 'task:import:task-42', kind: 'task',
      level: 'warning', status: 'completed', read: false,
    }))
  })
})

describe('import task polling', () => {
  const makeTask = (patch: Partial<ImportTask> = {}): ImportTask => ({
    taskId: 'import-poll-1',
    taskType: 'IMPORT',
    title: '导入 orders.csv',
    dataSourceId: 1,
    fileName: 'orders.csv',
    importType: 'CSV',
    transactionMode: 'PER_BATCH_BEST_EFFORT',
    status: 'RUNNING',
    progress: 20,
    currentStep: '正在导入',
    completedUnits: 1,
    totalUnits: 5,
    successUnits: 1,
    failedUnits: 0,
    successRows: 100,
    failedRows: 0,
    cancelable: true,
    failedBatches: [],
    ...patch,
  })

  beforeEach(() => {
    vi.useFakeTimers()
    vi.clearAllMocks()
    vi.resetModules()
  })

  afterEach(() => {
    vi.clearAllTimers()
    vi.useRealTimers()
  })

  it('终态停止轮询并清理 tracker，使同一任务 ID 可重新追踪', async () => {
    const request = (await import('../utils/request')).default
    const get = vi.mocked(request.get)
    get.mockResolvedValue(makeTask({ status: 'COMPLETED', progress: 100, completedUnits: 5, successUnits: 5 }))
    const { trackImportTask } = await import('../api/import-task')
    const initialTask = makeTask()

    trackImportTask(initialTask)
    await vi.advanceTimersByTimeAsync(1000)
    expect(get).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(10_000)
    expect(get).toHaveBeenCalledTimes(1)

    trackImportTask(initialTask)
    await vi.advanceTimersByTimeAsync(1000)
    expect(get).toHaveBeenCalledTimes(2)

    vi.clearAllTimers()
    vi.useRealTimers()
  })

  it('按 1 至 5 秒线性退避，并在第 5 次失败时发布 warning', async () => {
    const request = (await import('../utils/request')).default
    const get = vi.mocked(request.get)
    get.mockRejectedValue(new Error('network unavailable'))
    const { trackImportTask } = await import('../api/import-task')

    trackImportTask(makeTask())
    for (const [delay, expectedCalls] of [[1000, 1], [2000, 2], [3000, 3], [4000, 4], [5000, 5]] as const) {
      await vi.advanceTimersByTimeAsync(delay - 1)
      expect(get).toHaveBeenCalledTimes(expectedCalls - 1)
      await vi.advanceTimersByTimeAsync(1)
      expect(get).toHaveBeenCalledTimes(expectedCalls)
      expect(mocks.publishAppNotification.mock.calls.filter(([item]) => item.level === 'warning'))
        .toHaveLength(expectedCalls < 5 ? 0 : 1)
    }

    expect(mocks.publishAppNotification).toHaveBeenCalledTimes(2)
    expect(mocks.publishAppNotification).toHaveBeenLastCalledWith(expect.objectContaining({
      id: 'import-task:import-poll-1',
      level: 'warning',
      status: 'running',
      title: '数据导入仍在后台执行',
      read: true,
    }))

    vi.clearAllTimers()
    vi.useRealTimers()
  })

  it('第 6 次失败仍重复发布 warning，记录当前已知缺陷', async () => {
    // TODO: 业务实现应只在达到阈值时告警一次；当前 failures >= 5 会让后续每次失败都重复告警。
    const request = (await import('../utils/request')).default
    const get = vi.mocked(request.get)
    get.mockRejectedValue(new Error('network unavailable'))
    const { trackImportTask } = await import('../api/import-task')

    trackImportTask(makeTask())
    for (const delay of [1000, 2000, 3000, 4000, 5000, 5000]) {
      await vi.advanceTimersByTimeAsync(delay)
    }

    const warnings = mocks.publishAppNotification.mock.calls
      .map(([notification]) => notification)
      .filter(notification => notification.level === 'warning')
    expect(get).toHaveBeenCalledTimes(6)
    expect(warnings).toHaveLength(2)

    vi.clearAllTimers()
    vi.useRealTimers()
  })

  it('取消组件订阅后后台轮询仍继续到终态', async () => {
    const request = (await import('../utils/request')).default
    const get = vi.mocked(request.get)
    get.mockResolvedValue(makeTask({ status: 'COMPLETED', progress: 100, completedUnits: 5, successUnits: 5 }))
    const { trackImportTask } = await import('../api/import-task')
    const listener = vi.fn()

    const unsubscribe = trackImportTask(makeTask(), listener)
    unsubscribe()
    await vi.advanceTimersByTimeAsync(1000)

    expect(get).toHaveBeenCalledTimes(1)
    expect(listener).toHaveBeenCalledTimes(1)
    expect(mocks.publishAppNotification).toHaveBeenLastCalledWith(expect.objectContaining({
      status: 'completed',
      title: '数据导入完成',
      read: false,
    }))

    vi.clearAllTimers()
    vi.useRealTimers()
  })

  it('发布 CANCELING 与 CANCELED 的停止文案和通知状态', async () => {
    const { publishImportTaskNotification: publish } = await import('../api/import-task')

    publish(makeTask({ status: 'CANCELING', completedUnits: 2, totalUnits: 5 }))
    expect(mocks.publishAppNotification).toHaveBeenLastCalledWith(expect.objectContaining({
      status: 'running',
      title: '正在安全停止数据导入',
      message: 'orders.csv · 2/5 批次，正在安全停止当前批次',
      read: true,
    }))

    publish(makeTask({ status: 'CANCELED', completedUnits: 3, totalUnits: 5, cancelable: false }))
    expect(mocks.publishAppNotification).toHaveBeenLastCalledWith(expect.objectContaining({
      status: 'canceled',
      title: '数据导入已取消',
      message: 'orders.csv · 3/5 批次，已在安全边界停止',
      read: false,
    }))

    vi.clearAllTimers()
    vi.useRealTimers()
  })
})
