import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const publishAppNotification = vi.hoisted(() => vi.fn())
vi.mock('../notifications/events', () => ({ publishAppNotification }))

import { resolveBackendApiBase, startBackendMonitor } from '../system/backendMonitor'
import {
  __resetSystemNotificationThrottle,
  publishSystemNotification,
  SYSTEM_NOTIFICATION_PRESERVE_READ
} from '../system/publish'
import {
  startDatasourceStatusWatcher,
  type DatasourceStateLike,
  type DatasourceStoreLike
} from '../system/datasourceWatcher'

type ConnectionStatus = DatasourceStateLike['connectionStates'] extends Map<number, { status: infer T }> ? T : never

function createDatasourceHarness(initialEntries: Array<[number, ConnectionStatus]> = []) {
  let callback: ((mutation: unknown, state: DatasourceStateLike) => void) | null = null
  let subscribed = true
  const connectionStates = new Map(initialEntries.map(([id, status]) => [id, { status }]))
  const unsubscribe = vi.fn(() => {
    subscribed = false
  })
  const store: DatasourceStoreLike = {
    dataSourceList: [
      { id: 1, name: '主库' },
      { id: 2, name: '分析库' }
    ],
    connectionStates,
    $subscribe(next) {
      callback = next
      return unsubscribe
    }
  }
  const emit = (entries: Array<[number, ConnectionStatus]>) => {
    if (!subscribed || !callback) return
    connectionStates.clear()
    for (const [id, status] of entries) connectionStates.set(id, { status })
    callback({}, { connectionStates })
  }
  return { emit, store, unsubscribe }
}

describe('系统通知节流', () => {
  beforeEach(() => {
    publishAppNotification.mockReset()
    __resetSystemNotificationThrottle()
  })

  it('同 key 同状态 30 秒内保留已读状态，恢复状态不受 down 节流影响', () => {
    let now = 1_000
    const down = {
      dedupeKey: 'system:backend',
      kind: 'system' as const,
      level: 'error' as const,
      status: 'failed' as const,
      title: '后端异常'
    }

    publishSystemNotification(down, { now: () => now })
    now += 10_000
    publishSystemNotification(down, { now: () => now })
    now += 1_000
    publishSystemNotification({
      ...down,
      level: 'success',
      status: 'completed',
      title: '后端恢复'
    }, { now: () => now })

    expect(publishAppNotification.mock.calls.map(([item]) => item.read)).toEqual([false, undefined, false])
    expect(publishAppNotification.mock.calls[1][0][SYSTEM_NOTIFICATION_PRESERVE_READ]).toBe(true)
  })
})

describe('后端状态监控', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    publishAppNotification.mockReset()
    __resetSystemNotificationThrottle()
    delete (window as unknown as { electronAPI?: unknown }).electronAPI
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
    delete (window as unknown as { electronAPI?: unknown }).electronAPI
  })

  it('首次采样只建基线，并对 healthy→down 与 down→healthy 用同 key 覆盖通知', async () => {
    const probe = vi.fn<(signal?: AbortSignal) => Promise<boolean>>()
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true)

    const stop = startBackendMonitor({
      probe,
      normalIntervalMs: 100,
      initialBackoffMs: 10,
      maxBackoffMs: 40
    })

    await vi.advanceTimersByTimeAsync(0)
    expect(publishAppNotification).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(100)
    expect(publishAppNotification).toHaveBeenLastCalledWith(expect.objectContaining({
      dedupeKey: 'system:backend',
      kind: 'system',
      level: 'error',
      status: 'failed'
    }))

    await vi.advanceTimersByTimeAsync(9)
    expect(probe).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(1)
    expect(probe).toHaveBeenCalledTimes(3)
    await vi.advanceTimersByTimeAsync(19)
    expect(probe).toHaveBeenCalledTimes(3)
    await vi.advanceTimersByTimeAsync(1)

    expect(probe).toHaveBeenCalledTimes(4)
    expect(publishAppNotification).toHaveBeenLastCalledWith(expect.objectContaining({
      dedupeKey: 'system:backend',
      kind: 'system',
      level: 'success',
      status: 'completed'
    }))
    expect(publishAppNotification).toHaveBeenCalledTimes(2)
    expect(publishAppNotification.mock.calls.every(([item]) => item.action === undefined)).toBe(true)
    stop()
  })

  it('首次 down 也只建基线，不发异常通知', async () => {
    const stop = startBackendMonitor({
      probe: vi.fn().mockResolvedValue(false),
      initialBackoffMs: 10,
      maxBackoffMs: 20
    })

    await vi.advanceTimersByTimeAsync(0)
    expect(publishAppNotification).not.toHaveBeenCalled()
    stop()
  })

  it('Electron 优先使用 getBackendStatus，不发起 Web fetch', async () => {
    const getBackendStatus = vi.fn().mockResolvedValue({ running: true })
    ;(window as unknown as { electronAPI?: unknown }).electronAPI = { getBackendStatus }
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    const stop = startBackendMonitor()
    await vi.advanceTimersByTimeAsync(0)

    expect(getBackendStatus).toHaveBeenCalledTimes(1)
    expect(fetchMock).not.toHaveBeenCalled()
    stop()
  })

  it('Web 使用独立 fetch 探测 /api/system/instance', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true })
    vi.stubGlobal('fetch', fetchMock)

    const stop = startBackendMonitor()
    await vi.advanceTimersByTimeAsync(0)

    expect(fetchMock).toHaveBeenCalledWith('/api/system/instance', {
      signal: expect.any(AbortSignal),
      cache: 'no-store'
    })
    stop()
  })

  it('Web 非根部署沿用 VITE_API_BASE_URL 并规范化尾部斜杠', () => {
    expect(resolveBackendApiBase('/magicdb/api/')).toBe('/magicdb/api')
  })

  it('stop 清除定时器并中止进行中的探测，迟到结果不再通知', async () => {
    let resolveProbe!: (alive: boolean) => void
    let receivedSignal: AbortSignal | undefined
    const probe = vi.fn((signal?: AbortSignal) => {
      receivedSignal = signal
      return new Promise<boolean>(resolve => {
        resolveProbe = resolve
      })
    })

    const stop = startBackendMonitor({ probe })
    await vi.advanceTimersByTimeAsync(0)
    stop()

    expect(receivedSignal?.aborted).toBe(true)
    expect(vi.getTimerCount()).toBe(0)
    resolveProbe(false)
    await Promise.resolve()
    expect(publishAppNotification).not.toHaveBeenCalled()
  })
})

describe('数据源状态监听', () => {
  beforeEach(() => {
    publishAppNotification.mockReset()
    __resetSystemNotificationThrottle()
  })

  it('首个快照不通知，只报告 online→offline 与 offline→online', () => {
    const harness = createDatasourceHarness()
    const stop = startDatasourceStatusWatcher(harness.store)

    harness.emit([[1, 'online']])
    expect(publishAppNotification).not.toHaveBeenCalled()

    harness.emit([[1, 'offline']])
    expect(publishAppNotification).toHaveBeenLastCalledWith(expect.objectContaining({
      dedupeKey: 'system:datasource:1',
      kind: 'system',
      level: 'warning',
      status: 'failed',
      message: expect.stringContaining('主库')
    }))

    harness.emit([[1, 'online']])
    expect(publishAppNotification).toHaveBeenLastCalledWith(expect.objectContaining({
      dedupeKey: 'system:datasource:1',
      kind: 'system',
      level: 'success',
      status: 'completed'
    }))
    expect(publishAppNotification).toHaveBeenCalledTimes(2)
    expect(publishAppNotification.mock.calls.every(([item]) => item.action === undefined)).toBe(true)
    stop()
  })

  it('重挂载时从 store 当前状态建基线，不漏掉下一次断开', () => {
    const harness = createDatasourceHarness([[1, 'online']])
    const stop = startDatasourceStatusWatcher(harness.store)

    harness.emit([[1, 'offline']])

    expect(publishAppNotification).toHaveBeenCalledWith(expect.objectContaining({
      dedupeKey: 'system:datasource:1',
      status: 'failed'
    }))
    stop()
  })

  it('重复 down 在 30 秒内节流，期间的恢复仍保持未读', () => {
    let now = 10_000
    const harness = createDatasourceHarness()
    const stop = startDatasourceStatusWatcher(harness.store, { now: () => now })

    harness.emit([[1, 'online']])
    harness.emit([[1, 'offline']])
    now += 1_000
    harness.emit([[1, 'online']])
    now += 1_000
    harness.emit([[1, 'offline']])

    expect(publishAppNotification.mock.calls.map(([item]) => ({
      status: item.status,
      read: item.read
    }))).toEqual([
      { status: 'failed', read: false },
      { status: 'completed', read: false },
      { status: 'failed', read: undefined }
    ])
    stop()
  })

  it('warning→offline、连接新增、删除和同 id 重建都不误报', () => {
    const harness = createDatasourceHarness()
    const stop = startDatasourceStatusWatcher(harness.store)

    harness.emit([[1, 'warning']])
    harness.emit([[1, 'offline'], [2, 'offline']])
    harness.emit([[2, 'offline']])
    harness.emit([[1, 'offline'], [2, 'offline']])

    expect(publishAppNotification).not.toHaveBeenCalled()
    stop()
  })

  it('stop 彻底取消 store 订阅', () => {
    const harness = createDatasourceHarness()
    const stop = startDatasourceStatusWatcher(harness.store)
    harness.emit([[1, 'online']])

    stop()
    harness.emit([[1, 'offline']])

    expect(harness.unsubscribe).toHaveBeenCalledTimes(1)
    expect(publishAppNotification).not.toHaveBeenCalled()
  })
})
