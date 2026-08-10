import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h } from 'vue'
import NotificationCenter from '../../components/NotificationCenter.vue'
import type { AppNotification } from '../../notifications/types'
import { useNotificationStore } from '../../stores/notifications'

const mocks = vi.hoisted(() => ({
  fetchLatestRelease: vi.fn(),
  getDataExportTask: vi.fn(),
  isNewerRelease: vi.fn()
}))

vi.mock('../../services/releaseUpdate', () => ({
  fetchLatestRelease: mocks.fetchLatestRelease,
  isNewerRelease: mocks.isNewerRelease
}))

vi.mock('../../api/data-export', () => ({
  getDataExportTask: mocks.getDataExportTask
}))

const NOW = new Date('2026-07-30T10:00:00+08:00').getTime()
const SIX_HOURS_MS = 6 * 60 * 60 * 1000
const RELEASE_CHECK_STORAGE_KEY = 'magicdb.release.lastCheckAt'
const release = {
  version: '2099.1.101',
  versionLabel: '内测版 v2099.01.01-01',
  publishedAt: '2099-01-01',
  downloadUrl: 'https://example.test/download.html',
  notes: 'Runtime test release'
}

const PopoverStub = defineComponent({
  name: 'ElPopover',
  setup(_, { slots }) {
    return () => h('div', { 'data-test': 'popover' }, [
      h('div', { 'data-test': 'popover-reference' }, slots.reference?.()),
      h('div', { 'data-test': 'popover-content' }, slots.default?.())
    ])
  }
})

const BadgeStub = defineComponent({
  name: 'ElBadge',
  props: {
    value: { type: [String, Number], default: '' },
    hidden: { type: Boolean, default: false }
  },
  setup(props, { slots }) {
    return () => h('div', {
      'data-test': 'notification-badge',
      'data-value': String(props.value),
      'data-hidden': String(props.hidden)
    }, slots.default?.())
  }
})

const SlotStub = defineComponent({
  setup(_, { slots }) {
    return () => h('div', slots.default?.())
  }
})

function notification(index: number): AppNotification {
  return {
    id: `notification-${index}`,
    kind: 'system',
    level: 'info',
    status: 'completed',
    title: `Notification ${index}`,
    createdAt: NOW,
    updatedAt: NOW,
    read: false
  }
}

describe('NotificationCenter runtime behavior', () => {
  const wrappers: VueWrapper[] = []
  let pinia: ReturnType<typeof createPinia>

  function mountCenter(): VueWrapper {
    const wrapper = mount(NotificationCenter, {
      global: {
        plugins: [pinia],
        stubs: {
          ElPopover: PopoverStub,
          ElBadge: BadgeStub,
          ElIcon: SlotStub,
          ElTooltip: SlotStub,
          ElProgress: true,
          ArrowRight: true,
          Bell: true,
          CircleCheck: true,
          Close: true,
          Delete: true,
          Download: true,
          InfoFilled: true,
          Refresh: true,
          Tickets: true,
          WarningFilled: true
        }
      }
    })
    wrappers.push(wrapper)
    return wrapper
  }

  function unmountCenter(wrapper: VueWrapper): void {
    wrapper.unmount()
    const index = wrappers.indexOf(wrapper)
    if (index >= 0) wrappers.splice(index, 1)
  }

  beforeEach(() => {
    localStorage.clear()
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
    pinia = createPinia()
    setActivePinia(pinia)
    mocks.fetchLatestRelease.mockReset().mockResolvedValue(release)
    mocks.getDataExportTask.mockReset()
    mocks.isNewerRelease.mockReset().mockReturnValue(false)
  })

  afterEach(() => {
    while (wrappers.length) wrappers.pop()!.unmount()
    vi.clearAllTimers()
    vi.useRealTimers()
  })

  it('uses the six-hour cache without advancing interval timers', async () => {
    localStorage.setItem(RELEASE_CHECK_STORAGE_KEY, String(NOW - SIX_HOURS_MS + 1))

    mountCenter()
    await flushPromises()

    expect(mocks.fetchLatestRelease).not.toHaveBeenCalled()
    expect(mocks.getDataExportTask).not.toHaveBeenCalled()
  })

  it('checks again at the exact six-hour cache boundary', async () => {
    localStorage.setItem(RELEASE_CHECK_STORAGE_KEY, String(NOW - SIX_HOURS_MS))

    mountCenter()
    await flushPromises()

    expect(mocks.fetchLatestRelease).toHaveBeenCalledOnce()
    expect(localStorage.getItem(RELEASE_CHECK_STORAGE_KEY)).toBe(String(NOW))
  })

  it('keeps release-check network failures silent', async () => {
    mocks.fetchLatestRelease.mockRejectedValue(new Error('offline'))
    const store = useNotificationStore()

    mountCenter()
    await flushPromises()

    expect(mocks.fetchLatestRelease).toHaveBeenCalledOnce()
    expect(store.items).toEqual([])
    expect(localStorage.getItem(RELEASE_CHECK_STORAGE_KEY)).toBeNull()
  })

  it('deduplicates repeated notifications for the same release version', async () => {
    mocks.isNewerRelease.mockReturnValue(true)
    mocks.fetchLatestRelease
      .mockResolvedValueOnce(release)
      .mockResolvedValueOnce({ ...release, notes: 'Updated release notes' })
    const store = useNotificationStore()

    const firstMount = mountCenter()
    await flushPromises()
    unmountCenter(firstMount)

    localStorage.setItem(RELEASE_CHECK_STORAGE_KEY, String(NOW - SIX_HOURS_MS))
    mountCenter()
    await flushPromises()

    expect(mocks.fetchLatestRelease).toHaveBeenCalledTimes(2)
    expect(mocks.isNewerRelease).toHaveBeenCalledTimes(2)
    expect(store.items).toHaveLength(1)
    expect(store.items[0]).toMatchObject({
      id: `release:${release.version}`,
      dedupeKey: `release:${release.version}`,
      status: 'available',
      title: `发现新版本 ${release.versionLabel}`,
      message: 'Updated release notes'
    })
  })

  it('renders 99+ when the runtime unread count exceeds 99', async () => {
    const store = useNotificationStore()
    store.init()
    store.items = Array.from({ length: 100 }, (_, index) => notification(index))

    const wrapper = mountCenter()
    await flushPromises()

    expect(store.unreadCount).toBe(100)
    expect(wrapper.get('[data-test="notification-badge"]').attributes('data-value')).toBe('99+')
    expect(wrapper.get('[data-test="notification-badge"]').attributes('data-hidden')).toBe('false')
  })
})
