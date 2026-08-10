import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useNotificationStore } from '../../stores/notifications'
import { compareAppVersions, fetchLatestRelease, isNewerRelease } from '../../services/releaseUpdate'

describe('notification center store', () => {
  beforeEach(() => {
    localStorage.clear()
    setActivePinia(createPinia())
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-07-30T10:00:00+08:00'))
  })

  it('deduplicates progress events and makes a completed task unread again', () => {
    const store = useNotificationStore()
    store.upsert({
      id: 'export-task:1',
      dedupeKey: 'export-task:1',
      kind: 'task',
      status: 'running',
      title: '异步导出进行中',
      progress: 18
    })
    store.markRead('export-task:1')

    store.upsert({
      id: 'export-task:1',
      dedupeKey: 'export-task:1',
      kind: 'task',
      level: 'success',
      status: 'completed',
      title: '异步导出已完成',
      progress: 120
    })

    expect(store.items).toHaveLength(1)
    expect(store.items[0]).toMatchObject({
      id: 'export-task:1',
      status: 'completed',
      level: 'success',
      progress: 100,
      read: false
    })
    expect(store.unreadCount).toBe(1)
  })

  it('keeps the original activity time when messages are marked as read', () => {
    const store = useNotificationStore()
    store.upsert({ id: 'one', kind: 'system', title: 'system message', status: 'completed' })
    const firstUpdatedAt = store.items[0].updatedAt

    vi.advanceTimersByTime(60_000)
    store.markRead('one')

    expect(store.items[0].updatedAt).toBe(firstUpdatedAt)

    store.upsert({ id: 'two', kind: 'download', title: 'download complete', status: 'completed' })
    const timestamps = new Map(store.items.map(item => [item.id, item.updatedAt]))
    vi.advanceTimersByTime(60_000)
    store.markAllRead()

    expect(store.items.map(item => [item.id, item.updatedAt])).toEqual(
      store.items.map(item => [item.id, timestamps.get(item.id)])
    )
  })

  it('persists read state and only clears read messages', () => {
    const store = useNotificationStore()
    store.upsert({ id: 'read', kind: 'system', title: '系统消息', status: 'completed' })
    store.upsert({ id: 'unread', kind: 'update', title: '发现新版本', status: 'available' })
    store.markRead('read')
    store.clearRead()

    expect(store.items.map(item => item.id)).toEqual(['unread'])
    expect(JSON.parse(localStorage.getItem('magicdb.notifications.v1') || '[]')).toHaveLength(1)
  })
})

describe('release update checking', () => {
  it('compares date-style semver numerically', () => {
    expect(compareAppVersions('2026.7.3002', '2026.7.3001')).toBe(1)
    expect(compareAppVersions('2026.8.101', '2026.7.3101')).toBe(1)
    expect(compareAppVersions('2026.7.2802', '2026.7.2802')).toBe(0)
    expect(isNewerRelease('2026.7.2801', '2026.7.2802')).toBe(false)
  })

  it('loads a no-cache release manifest and validates required fields', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        version: '2026.7.3001',
        versionLabel: '内测版 v2026.07.30-01',
        publishedAt: '2026-07-30',
        downloadUrl: 'https://example.test/download.html'
      })
    })

    const manifest = await fetchLatestRelease(fetchMock as unknown as typeof fetch, 123)

    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining('/release.json?t=123'),
      { cache: 'no-store' }
    )
    expect(manifest.version).toBe('2026.7.3001')
  })
})