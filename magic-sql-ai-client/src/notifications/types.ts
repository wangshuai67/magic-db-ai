export type AppNotificationKind = 'task' | 'download' | 'update' | 'system'

export type AppNotificationLevel = 'info' | 'success' | 'warning' | 'error'

export type AppNotificationStatus =
  | 'pending'
  | 'running'
  | 'completed'
  | 'failed'
  | 'available'
  | 'canceled'

export type AppNotificationAction =
  | { type: 'open-tool'; toolId: string; label: string }
  | { type: 'open-url'; url: string; label: string }

export interface AppNotificationInput {
  id?: string
  dedupeKey?: string
  kind: AppNotificationKind
  level?: AppNotificationLevel
  status?: AppNotificationStatus
  title: string
  message?: string
  progress?: number
  action?: AppNotificationAction
  metadata?: Record<string, string | number | boolean | null | undefined>
  createdAt?: number
  read?: boolean
}

export interface AppNotification extends AppNotificationInput {
  id: string
  level: AppNotificationLevel
  status: AppNotificationStatus
  createdAt: number
  updatedAt: number
  read: boolean
}
