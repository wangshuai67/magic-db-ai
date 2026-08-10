import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const apiMocks = vi.hoisted(() => ({
  getTransferProgress: vi.fn(),
  executeTransfer: vi.fn(),
  precheckMigration: vi.fn(),
}))

const publishAppNotification = vi.hoisted(() => vi.fn())

vi.mock('../api/data-transfer', () => apiMocks)
vi.mock('../notifications/events', () => ({ publishAppNotification }))

const baseOptions = {
  taskTitle: '数据传输',
  sourceLabel: '源库 / source_db',
  targetLabel: '目标库 / target_db',
  totalTables: 5,
  toolId: 'data-transfer' as const,
}

async function loadTracker() {
  vi.resetModules()
  return import('../components/workbench/DataTransferDialog.vue')
}

function latestNotification() {
  return publishAppNotification.mock.calls.at(-1)?.[0]
}

describe('数据传输任务通知与轮询', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.clearAllTimers()
    vi.useRealTimers()
  })

  it('使用固定 dedupeKey 覆盖进度，并为同一 taskId 保持单一轮询器', async () => {
    apiMocks.getTransferProgress
      .mockResolvedValueOnce({
        taskId: 'transfer-1',
        currentTable: 'orders',
        completedTables: 2,
        totalTables: 5,
        currentTableRowsTransferred: 320,
        status: 'RUNNING',
      })
      .mockResolvedValueOnce({
        taskId: 'transfer-1',
        currentTable: '',
        completedTables: 5,
        totalTables: 5,
        currentTableRowsTransferred: 1280,
        status: 'COMPLETED',
      })

    const { startTransferTaskTracking } = await loadTracker()
    const firstListener = vi.fn()
    const secondListener = vi.fn()

    startTransferTaskTracking({ ...baseOptions, taskId: 'transfer-1', onSnapshot: firstListener })
    expect(publishAppNotification).toHaveBeenCalledWith(expect.objectContaining({
      id: 'task:transfer:transfer-1',
      dedupeKey: 'task:transfer:transfer-1',
      level: 'info',
      status: 'running',
      title: '数据传输已开始',
      progress: 0,
    }))

    await vi.advanceTimersByTimeAsync(1000)
    expect(apiMocks.getTransferProgress).toHaveBeenCalledTimes(1)
    expect(latestNotification()).toEqual(expect.objectContaining({
      dedupeKey: 'task:transfer:transfer-1',
      status: 'running',
      progress: 40,
      message: expect.stringContaining('当前：orders'),
    }))

    startTransferTaskTracking({ ...baseOptions, taskId: 'transfer-1', onSnapshot: secondListener })
    await vi.advanceTimersByTimeAsync(1000)

    expect(apiMocks.getTransferProgress).toHaveBeenCalledTimes(2)
    expect(firstListener).toHaveBeenCalledTimes(2)
    expect(secondListener).toHaveBeenCalledTimes(2)
    expect(latestNotification()).toEqual(expect.objectContaining({
      dedupeKey: 'task:transfer:transfer-1',
      level: 'success',
      status: 'completed',
      title: '数据传输已完成',
      progress: 100,
      message: expect.stringContaining('5/5 表 · 1,280 行'),
    }))
  })

  it('准确区分部分完成并从后端文案提取成功和失败表数', async () => {
    apiMocks.getTransferProgress.mockResolvedValueOnce({
      taskId: 'transfer-partial',
      currentTable: '',
      completedTables: 5,
      totalTables: 5,
      currentTableRowsTransferred: 900,
      status: 'COMPLETED_WITH_ERRORS',
      message: '传输完成: 2 个表失败',
    })

    const { startTransferTaskTracking } = await loadTracker()
    startTransferTaskTracking({ ...baseOptions, taskId: 'transfer-partial' })
    await vi.advanceTimersByTimeAsync(1000)

    expect(latestNotification()).toEqual(expect.objectContaining({
      id: 'task:transfer:transfer-partial',
      dedupeKey: 'task:transfer:transfer-partial',
      level: 'warning',
      status: 'completed',
      title: '数据传输完成（部分失败）',
      progress: 100,
      read: false,
      message: expect.stringContaining('成功 3 表，失败 2 表'),
      metadata: expect.objectContaining({ successTables: 3, failedTables: 2 }),
    }))
  })

  it('短暂网络错误会有限退避重试，关闭订阅后仍在后台完成通知', async () => {
    apiMocks.getTransferProgress
      .mockRejectedValueOnce(new Error('network-1'))
      .mockRejectedValueOnce(new Error('network-2'))
      .mockResolvedValueOnce({
        taskId: 'transfer-recover',
        currentTable: '',
        completedTables: 5,
        totalTables: 5,
        currentTableRowsTransferred: 77,
        status: 'COMPLETED',
      })

    const { startTransferTaskTracking } = await loadTracker()
    const listener = vi.fn()
    const unsubscribe = startTransferTaskTracking({
      ...baseOptions,
      taskId: 'transfer-recover',
      onSnapshot: listener,
    })
    unsubscribe()

    await vi.advanceTimersByTimeAsync(1000)
    await vi.advanceTimersByTimeAsync(1000)
    await vi.advanceTimersByTimeAsync(2000)

    expect(apiMocks.getTransferProgress).toHaveBeenCalledTimes(3)
    expect(listener).not.toHaveBeenCalled()
    expect(publishAppNotification.mock.calls.some(([item]) => item.status === 'failed')).toBe(false)
    expect(latestNotification()).toEqual(expect.objectContaining({
      dedupeKey: 'task:transfer:transfer-recover',
      level: 'success',
      status: 'completed',
    }))
  })

  it('连续轮询失败超限后转为低频退避，网络恢复时仍能收到真实终态', async () => {
    apiMocks.getTransferProgress
      .mockRejectedValueOnce(new Error('offline-1'))
      .mockRejectedValueOnce(new Error('offline-2'))
      .mockRejectedValueOnce(new Error('offline-3'))
      .mockRejectedValueOnce(new Error('offline-4'))
      .mockResolvedValueOnce({
        taskId: 'transfer-offline',
        currentTable: '',
        completedTables: 5,
        totalTables: 5,
        currentTableRowsTransferred: 88,
        status: 'COMPLETED',
      })

    const {
      startTransferTaskTracking,
      TRANSFER_MAX_POLL_RETRIES,
      TRANSFER_DEGRADED_POLL_INTERVAL_MS,
    } = await loadTracker()
    startTransferTaskTracking({ ...baseOptions, taskId: 'transfer-offline' })

    await vi.advanceTimersByTimeAsync(7000)

    expect(TRANSFER_MAX_POLL_RETRIES).toBe(3)
    expect(TRANSFER_DEGRADED_POLL_INTERVAL_MS).toBe(15_000)
    expect(apiMocks.getTransferProgress).toHaveBeenCalledTimes(4)
    expect(latestNotification()).toEqual(expect.objectContaining({
      dedupeKey: 'task:transfer:transfer-offline',
      level: 'warning',
      status: 'running',
      title: '数据传输进度获取已降频',
      read: false,
      message: expect.stringContaining('系统会继续低频重试'),
    }))
    expect(publishAppNotification.mock.calls.filter(([item]) => item.level === 'warning')).toHaveLength(1)
    expect(publishAppNotification.mock.calls.some(([item]) => item.status === 'failed')).toBe(false)

    await vi.advanceTimersByTimeAsync(TRANSFER_DEGRADED_POLL_INTERVAL_MS - 1)
    expect(apiMocks.getTransferProgress).toHaveBeenCalledTimes(4)

    await vi.advanceTimersByTimeAsync(1)

    expect(apiMocks.getTransferProgress).toHaveBeenCalledTimes(5)
    expect(latestNotification()).toEqual(expect.objectContaining({
      dedupeKey: 'task:transfer:transfer-offline',
      level: 'success',
      status: 'completed',
      title: '数据传输已完成',
      progress: 100,
    }))
  })

  it.each([
    ['FAILED', 'error', 'failed', '数据传输失败'],
    ['CANCELED', 'warning', 'canceled', '数据传输已取消'],
  ])('将后端 %s 状态映射为准确终态通知', async (backendStatus, level, status, title) => {
    apiMocks.getTransferProgress.mockResolvedValueOnce({
      taskId: `transfer-${backendStatus.toLowerCase()}`,
      currentTable: 'orders',
      completedTables: 2,
      totalTables: 5,
      currentTableRowsTransferred: 50,
      status: backendStatus,
      message: backendStatus === 'FAILED' ? '目标库连接断开' : undefined,
    })

    const { startTransferTaskTracking } = await loadTracker()
    startTransferTaskTracking({
      ...baseOptions,
      taskId: `transfer-${backendStatus.toLowerCase()}`,
    })
    await vi.advanceTimersByTimeAsync(1000)

    expect(latestNotification()).toEqual(expect.objectContaining({
      level,
      status,
      title,
      progress: 40,
      read: false,
    }))
    if (backendStatus === 'FAILED') {
      expect(latestNotification().message).toBe('目标库连接断开')
    }
  })
})

describe('数据传输终态补充边界', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.resetAllMocks()
  })

  afterEach(() => {
    vi.clearAllTimers()
    vi.useRealTimers()
  })

  it('将双 L 的 CANCELLED 映射为取消终态并停止后续轮询', async () => {
    apiMocks.getTransferProgress.mockResolvedValueOnce({
      taskId: 'transfer-cancelled',
      currentTable: 'orders',
      completedTables: 2,
      totalTables: 5,
      currentTableRowsTransferred: 50,
      status: 'CANCELLED',
    })

    const { startTransferTaskTracking } = await loadTracker()
    startTransferTaskTracking({ ...baseOptions, taskId: 'transfer-cancelled' })
    await vi.advanceTimersByTimeAsync(1000)

    expect(apiMocks.getTransferProgress).toHaveBeenCalledTimes(1)
    expect(latestNotification()).toEqual(expect.objectContaining({
      id: 'task:transfer:transfer-cancelled',
      dedupeKey: 'task:transfer:transfer-cancelled',
      level: 'warning',
      status: 'canceled',
      title: '数据传输已取消',
      progress: 40,
      read: false,
    }))

    await vi.advanceTimersByTimeAsync(60_000)
    expect(apiMocks.getTransferProgress).toHaveBeenCalledTimes(1)
  })

  it('部分失败无可解析失败数时保留当前通用回退', async () => {
    apiMocks.getTransferProgress.mockResolvedValueOnce({
      taskId: 'transfer-partial-unknown-count',
      currentTable: '',
      completedTables: 4,
      totalTables: 5,
      currentTableRowsTransferred: 900,
      status: 'COMPLETED_WITH_ERRORS',
      message: '传输结束但包含失败项',
    })

    const { startTransferTaskTracking } = await loadTracker()
    startTransferTaskTracking({ ...baseOptions, taskId: 'transfer-partial-unknown-count' })
    await vi.advanceTimersByTimeAsync(1000)

    // TODO: 已知缺陷：后端未提供 failedTables 且 message 无法解析时，前端无法准确展示失败数。
    expect(latestNotification()).toEqual(expect.objectContaining({
      level: 'warning',
      status: 'completed',
      title: '数据传输完成（部分失败）',
      progress: 100,
      message: expect.stringContaining('4/5 表已处理，存在失败项'),
      metadata: expect.objectContaining({
        completedTables: 4,
        totalTables: 5,
        successTables: 4,
        failedTables: undefined,
      }),
    }))
    expect(latestNotification().message).not.toContain('失败 1 表')
  })

  it('部分失败优先使用结构化 failedTables 计算成功表数', async () => {
    apiMocks.getTransferProgress.mockResolvedValueOnce({
      taskId: 'transfer-partial-structured',
      currentTable: '',
      completedTables: 4,
      totalTables: 5,
      currentTableRowsTransferred: 900,
      status: 'COMPLETED_WITH_ERRORS',
      message: '传输结束但包含失败项',
      failedTables: 2,
      successTables: 99,
    })

    const { startTransferTaskTracking } = await loadTracker()
    startTransferTaskTracking({ ...baseOptions, taskId: 'transfer-partial-structured' })
    await vi.advanceTimersByTimeAsync(1000)

    expect(latestNotification()).toEqual(expect.objectContaining({
      message: expect.stringContaining('成功 3 表，失败 2 表'),
      metadata: expect.objectContaining({ successTables: 3, failedTables: 2 }),
    }))
  })
})