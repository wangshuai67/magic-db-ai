import { publishAppNotification } from '../notifications/events'
import type { AppNotificationInput } from '../notifications/types'

export const SYSTEM_EVENT_UNREAD_THROTTLE_MS = 30_000
export const SYSTEM_NOTIFICATION_PRESERVE_READ = '__magicdbPreserveSystemRead' as const

export type SystemNotificationEventInput = AppNotificationInput & {
  [SYSTEM_NOTIFICATION_PRESERVE_READ]?: true
}

// 同一 dedupeKey + 状态最近一次“升级未读”的时间。状态必须参与 fingerprint，
// 避免 down 后很快恢复时，success 被前一条 down 的节流窗口挡住。
const lastUnreadAt = new Map<string, number>()

export interface PublishSystemNotificationOptions {
  now?: () => number
  throttleMs?: number
}

/**
 * 系统事件统一发布出口：在 publishAppNotification 之上按 dedupeKey + 状态做 30 秒节流。
 * 窗口内再次发布同一状态时仍 upsert 最新内容，并要求通知中心显式保留现有已读状态；
 * 不同状态拥有独立窗口，因此恢复 success 不会被之前的 down 告警挡住。
 */
export function publishSystemNotification(
  input: AppNotificationInput,
  options: PublishSystemNotificationOptions = {}
): void {
  const now = options.now ?? Date.now
  const throttleMs = options.throttleMs ?? SYSTEM_EVENT_UNREAD_THROTTLE_MS
  const key = input.dedupeKey
  if (!key) {
    publishAppNotification(input)
    return
  }
  const fingerprint = `${key}:${input.status ?? input.level ?? 'unknown'}`
  const timestamp = now()
  const last = lastUnreadAt.get(fingerprint)
  if (typeof last === 'number' && timestamp - last < throttleMs) {
    publishAppNotification({
      ...input,
      [SYSTEM_NOTIFICATION_PRESERVE_READ]: true
    } as SystemNotificationEventInput)
    return
  }
  lastUnreadAt.set(fingerprint, timestamp)
  publishAppNotification({ ...input, read: false })
}

/** 仅测试使用：清空节流窗口记录。 */
export function __resetSystemNotificationThrottle(): void {
  lastUnreadAt.clear()
}
