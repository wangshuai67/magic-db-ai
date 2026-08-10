import { createPinia } from 'pinia'
import { shallowMount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  startBackendMonitor: vi.fn(),
  startDatasourceStatusWatcher: vi.fn(),
  stopBackendMonitor: vi.fn(),
  stopDatasourceStatusWatcher: vi.fn(),
  fetchLatestRelease: vi.fn().mockRejectedValue(new Error('offline')),
  getDataExportTask: vi.fn()
}))

vi.mock('../system/backendMonitor', () => ({
  startBackendMonitor: mocks.startBackendMonitor
}))
vi.mock('../system/datasourceWatcher', () => ({
  startDatasourceStatusWatcher: mocks.startDatasourceStatusWatcher
}))
vi.mock('../services/releaseUpdate', () => ({
  fetchLatestRelease: mocks.fetchLatestRelease,
  isNewerRelease: vi.fn(() => false)
}))
vi.mock('../api/data-export', () => ({
  getDataExportTask: mocks.getDataExportTask
}))

import NotificationCenter from '../components/NotificationCenter.vue'
import { APP_NOTIFICATION_EVENT } from '../notifications/events'
import { useNotificationStore } from '../stores/notifications'
import {
  __resetSystemNotificationThrottle,
  publishSystemNotification
} from '../system/publish'

describe('NotificationCenter 系统监控生命周期', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    localStorage.clear()
    __resetSystemNotificationThrottle()
    mocks.startBackendMonitor.mockReset().mockReturnValue(mocks.stopBackendMonitor)
    mocks.startDatasourceStatusWatcher.mockReset().mockReturnValue(mocks.stopDatasourceStatusWatcher)
    mocks.stopBackendMonitor.mockReset()
    mocks.stopDatasourceStatusWatcher.mockReset()
    mocks.fetchLatestRelease.mockReset().mockRejectedValue(new Error('offline'))
  })

  afterEach(() => {
    vi.clearAllTimers()
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('重挂载前完整清理 timer、事件监听和两个监控订阅', async () => {
    const pinia = createPinia()
    const addEventListener = vi.spyOn(window, 'addEventListener')
    const removeEventListener = vi.spyOn(window, 'removeEventListener')
    const setInterval = vi.spyOn(globalThis, 'setInterval')
    const clearInterval = vi.spyOn(globalThis, 'clearInterval')
    const wrapper = shallowMount(NotificationCenter, {
      global: { plugins: [pinia] }
    })
    await Promise.resolve()

    expect(mocks.startBackendMonitor).toHaveBeenCalledTimes(1)
    expect(mocks.startDatasourceStatusWatcher).toHaveBeenCalledTimes(1)
    expect(mocks.startDatasourceStatusWatcher).toHaveBeenCalledWith(expect.objectContaining({
      $subscribe: expect.any(Function)
    }))
    expect(addEventListener).toHaveBeenCalledWith(APP_NOTIFICATION_EVENT, expect.any(Function))
    expect(setInterval).toHaveBeenCalledTimes(2)

    wrapper.unmount()

    expect(mocks.stopBackendMonitor).toHaveBeenCalledTimes(1)
    expect(mocks.stopDatasourceStatusWatcher).toHaveBeenCalledTimes(1)
    expect(removeEventListener).toHaveBeenCalledWith(APP_NOTIFICATION_EVENT, expect.any(Function))
    expect(clearInterval).toHaveBeenCalledTimes(2)

    const remounted = shallowMount(NotificationCenter, {
      global: { plugins: [pinia] }
    })
    await Promise.resolve()
    expect(mocks.startBackendMonitor).toHaveBeenCalledTimes(2)
    expect(mocks.startDatasourceStatusWatcher).toHaveBeenCalledTimes(2)
    expect(setInterval).toHaveBeenCalledTimes(4)

    remounted.unmount()
    expect(mocks.stopBackendMonitor).toHaveBeenCalledTimes(2)
    expect(mocks.stopDatasourceStatusWatcher).toHaveBeenCalledTimes(2)
    expect(clearInterval).toHaveBeenCalledTimes(4)
  })

  it('节流事件在终态来回覆盖时保留真实 store 中的已读状态', () => {
    const pinia = createPinia()
    const wrapper = shallowMount(NotificationCenter, {
      global: { plugins: [pinia] }
    })
    const store = useNotificationStore(pinia)
    let now = 1_000
    const down = {
      dedupeKey: 'system:backend',
      kind: 'system' as const,
      level: 'error' as const,
      status: 'failed' as const,
      title: '后端异常'
    }

    publishSystemNotification(down, { now: () => now })
    store.markRead(store.items[0].id)
    now += 1_000
    publishSystemNotification({
      ...down,
      level: 'success',
      status: 'completed',
      title: '后端恢复'
    }, { now: () => now })
    store.markRead(store.items[0].id)
    now += 1_000
    publishSystemNotification(down, { now: () => now })

    expect(store.items).toHaveLength(1)
    expect(store.items[0]).toMatchObject({
      dedupeKey: 'system:backend',
      status: 'failed',
      read: true
    })
    wrapper.unmount()
  })
})
