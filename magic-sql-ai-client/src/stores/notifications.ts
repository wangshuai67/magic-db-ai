import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import type { AppNotification, AppNotificationInput } from '../notifications/types'

const STORAGE_KEY = 'magicdb.notifications.v1'
const MAX_NOTIFICATIONS = 80

function clampProgress(progress?: number): number | undefined {
  if (typeof progress !== 'number' || !Number.isFinite(progress)) return undefined
  return Math.max(0, Math.min(100, Math.round(progress)))
}

function notificationId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `notification-${Date.now()}-${Math.random().toString(16).slice(2)}`
}

function isCompletionStatus(status: AppNotification['status']): boolean {
  return status === 'completed' || status === 'failed' || status === 'available'
}

export const useNotificationStore = defineStore('notifications', () => {
  const items = ref<AppNotification[]>([])
  const initialized = ref(false)

  const unreadCount = computed(() => items.value.filter(item => !item.read).length)
  const unreadItems = computed(() => items.value.filter(item => !item.read))

  function persist(): void {
    if (typeof localStorage === 'undefined') return
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(items.value.slice(0, MAX_NOTIFICATIONS)))
    } catch {
      // 通知持久化失败不应影响主流程。
    }
  }

  function init(): void {
    if (initialized.value) return
    initialized.value = true
    if (typeof localStorage === 'undefined') return
    try {
      const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]')
      if (!Array.isArray(parsed)) return
      items.value = parsed
        .filter(item => item && typeof item.id === 'string' && typeof item.title === 'string')
        .slice(0, MAX_NOTIFICATIONS)
    } catch {
      items.value = []
    }
  }

  function upsert(input: AppNotificationInput): AppNotification {
    init()
    const now = Date.now()
    const existingIndex = items.value.findIndex(item =>
      (input.id && item.id === input.id)
      || (input.dedupeKey && item.dedupeKey === input.dedupeKey)
    )

    if (existingIndex >= 0) {
      const existing = items.value[existingIndex]
      const nextStatus = input.status || existing.status
      const becameTerminal = isCompletionStatus(nextStatus) && nextStatus !== existing.status
      const updated: AppNotification = {
        ...existing,
        ...input,
        id: existing.id,
        level: input.level || existing.level,
        status: nextStatus,
        progress: clampProgress(input.progress ?? existing.progress),
        createdAt: existing.createdAt,
        updatedAt: now,
        read: input.read ?? (becameTerminal ? false : existing.read)
      }
      items.value.splice(existingIndex, 1)
      items.value.unshift(updated)
      persist()
      return updated
    }

    const created: AppNotification = {
      ...input,
      id: input.id || notificationId(),
      level: input.level || 'info',
      status: input.status || 'pending',
      progress: clampProgress(input.progress),
      createdAt: input.createdAt || now,
      updatedAt: now,
      read: input.read || false
    }
    items.value.unshift(created)
    if (items.value.length > MAX_NOTIFICATIONS) items.value.length = MAX_NOTIFICATIONS
    persist()
    return created
  }

  function markRead(id: string): void {
    const item = items.value.find(entry => entry.id === id)
    if (!item || item.read) return
    item.read = true
    persist()
  }

  function markAllRead(): void {
    items.value.forEach(item => {
      item.read = true
    })
    persist()
  }

  function remove(id: string): void {
    const next = items.value.filter(item => item.id !== id)
    if (next.length === items.value.length) return
    items.value = next
    persist()
  }

  function clearRead(): void {
    items.value = items.value.filter(item => !item.read)
    persist()
  }

  return {
    items,
    initialized,
    unreadCount,
    unreadItems,
    init,
    upsert,
    markRead,
    markAllRead,
    remove,
    clearRead
  }
})
