import type { AppNotificationInput } from './types'

export const APP_NOTIFICATION_EVENT = 'magicdb:notification'

export function publishAppNotification(notification: AppNotificationInput): void {
  if (typeof window === 'undefined') return
  window.dispatchEvent(new CustomEvent<AppNotificationInput>(APP_NOTIFICATION_EVENT, {
    detail: notification
  }))
}
