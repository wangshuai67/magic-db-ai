import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppNotification } from '../../notifications/types'
import { useNotificationStore } from '../../stores/notifications'

const STORAGE_KEY = 'magicdb.notifications.v1'

function storedNotification(index: number): AppNotification {
  return {
    id: `stored-${index}`,
    kind: 'system',
    level: 'info',
    status: 'completed',
    title: `Stored notification ${index}`,
    createdAt: index,
    updatedAt: index,
    read: false
  }
}

describe('notification store edge cases', () => {
  beforeEach(() => {
    localStorage.clear()
    setActivePinia(createPinia())
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-07-30T10:00:00+08:00'))
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('truncates restored notifications to the first 80 entries', () => {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify(Array.from({ length: 85 }, (_, index) => storedNotification(index)))
    )

    const store = useNotificationStore()
    store.init()

    expect(store.items).toHaveLength(80)
    expect(store.items[0].id).toBe('stored-0')
    expect(store.items.at(-1)?.id).toBe('stored-79')
  })

  it('keeps only the newest 80 notifications added at runtime', () => {
    const store = useNotificationStore()

    for (let index = 0; index < 85; index++) {
      store.upsert({
        id: `runtime-${index}`,
        kind: 'system',
        title: `Runtime notification ${index}`
      })
    }

    expect(store.items).toHaveLength(80)
    expect(store.items[0].id).toBe('runtime-84')
    expect(store.items.at(-1)?.id).toBe('runtime-5')
    expect(JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]')).toHaveLength(80)
  })

  it('falls back to an empty list when persisted JSON is corrupted', () => {
    localStorage.setItem(STORAGE_KEY, '{not valid json')

    const store = useNotificationStore()
    store.init()

    expect(store.items).toEqual([])
    expect(store.initialized).toBe(true)
  })

  it('filters entries by id and title only during restoration', () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify([
      null,
      { id: 42, title: 'numeric id' },
      { id: 'missing-title' },
      { id: 'accepted-minimal', title: 'Only id and title are validated' }
    ]))

    const store = useNotificationStore()
    store.init()

    // TODO: Known defect — restoration currently accepts entries missing every field except id/title.
    expect(store.items).toEqual([
      { id: 'accepted-minimal', title: 'Only id and title are validated' }
    ])
  })

  it('marks every item read and removes only the requested notification', () => {
    const store = useNotificationStore()
    store.upsert({ id: 'keep', kind: 'system', title: 'Keep me' })
    store.upsert({ id: 'remove', kind: 'download', title: 'Remove me' })

    store.markAllRead()

    expect(store.items).toHaveLength(2)
    expect(store.items.every(item => item.read)).toBe(true)
    expect(store.unreadCount).toBe(0)

    store.remove('remove')
    expect(store.items.map(item => item.id)).toEqual(['keep'])

    store.remove('unknown')
    expect(store.items.map(item => item.id)).toEqual(['keep'])
    expect(JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]')).toEqual([
      expect.objectContaining({ id: 'keep', read: true })
    ])
  })

  it('currently allows a terminal notification to fall back to running', () => {
    const store = useNotificationStore()
    store.upsert({
      id: 'terminal-task',
      kind: 'task',
      title: 'Completed task',
      status: 'completed',
      progress: 100
    })

    store.upsert({
      id: 'terminal-task',
      kind: 'task',
      title: 'Late running update',
      status: 'running',
      progress: 90
    })

    // TODO: Known defect — stale events should not move a terminal notification back to running.
    expect(store.items[0]).toMatchObject({
      status: 'running',
      progress: 90,
      title: 'Late running update'
    })
  })

  it('currently allows progress to move backwards', () => {
    const store = useNotificationStore()
    store.upsert({
      id: 'progress-task',
      kind: 'task',
      title: 'Running task',
      status: 'running',
      progress: 80
    })

    store.upsert({
      id: 'progress-task',
      kind: 'task',
      title: 'Delayed progress event',
      status: 'running',
      progress: 25
    })

    // TODO: Known defect — out-of-order updates should not reduce known task progress.
    expect(store.items[0].progress).toBe(25)
  })
})
