import request from '../utils/request'
import { downloadFileBlob } from '../utils/fileRequest'
import { publishAppNotification } from '../notifications/events'

export interface BackupRecord {
  id?: number
  name: string
  dataSourceId: number
  databaseName: string
  backupType: string
  includeData: number
  includeStructure: number
  compressed: number
  filePath?: string
  fileSize?: number
  tableCount?: number
  rowCount?: number
  status: string
  errorMsg?: string
  createTime?: string
  updateTime?: string
}

export type BackupTaskType = 'BACKUP' | 'RESTORE'
export type BackupTaskStatus = 'PENDING' | 'RUNNING' | 'COMPLETED' | 'FAILED' | 'CANCELING' | 'CANCELED'

export interface BackupTask {
  taskId: string
  taskType: BackupTaskType
  title: string
  dataSourceId: number
  databaseName: string
  backupId?: number
  status: BackupTaskStatus
  progress?: number | null
  currentStep?: string
  completedUnits?: number
  totalUnits?: number | null
  successUnits?: number
  failedUnits?: number
  resultReference?: string
  errorMessage?: string
  cancelable: boolean
  createdAt?: string
  startedAt?: string
  finishedAt?: string
  updatedAt?: string
}

export interface CreateBackupTaskParams {
  taskType?: BackupTaskType
  dataSourceId: number
  databaseName: string
  backupId?: number
  name?: string
  backupType?: string
  includeData?: boolean
  includeStructure?: boolean
  compressed?: boolean
}

type TaskListener = (task: BackupTask) => void

type BackupTaskTracker = {
  task: BackupTask
  listeners: Set<TaskListener>
  timer?: ReturnType<typeof setTimeout>
  consecutiveErrors: number
}

const TERMINAL_STATUSES = new Set<BackupTaskStatus>(['COMPLETED', 'FAILED', 'CANCELED'])
const taskTrackers = new Map<string, BackupTaskTracker>()

export function listBackups(dataSourceId?: number) {
  return request.get<BackupRecord[]>('/backup/list', { params: { dataSourceId } })
}

/** 保留同步接口，供旧调用方和小任务兼容使用。 */
export function createBackup(params: {
  dataSourceId: number
  databaseName: string
  name?: string
  backupType?: string
  includeData?: boolean
  includeStructure?: boolean
  compressed?: boolean
}) {
  return request.post<BackupRecord>('/backup/create', null, { params })
}

export function createBackupTask(params: CreateBackupTaskParams) {
  return request.post<BackupTask>('/backup/tasks', params)
}

export function getBackupTask(taskId: string) {
  return request.get<BackupTask>(`/backup/tasks/${encodeURIComponent(taskId)}`, { errorMode: 'silent' } as any)
}

export function listBackupTasks(dataSourceId?: number, limit = 20) {
  return request.get<BackupTask[]>('/backup/tasks', { params: { dataSourceId, limit }, errorMode: 'silent' } as any)
}

export function cancelBackupTask(taskId: string) {
  return request.post<BackupTask>(`/backup/tasks/${encodeURIComponent(taskId)}/cancel`, null)
}

export function deleteBackup(id: number) {
  return request.delete(`/backup/${id}`)
}

export function downloadBackupFile(id: number) {
  return downloadFileBlob(`/backup/download/${id}`, { defaultPath: `backup_${id}.sql` })
}

/**
 * 模块级追踪器不会随 BackupRestore 组件卸载而停止，因此关闭工具弹窗后通知仍会更新。
 * 页面重新打开时通过 listBackupTasks 恢复非终态任务即可继续展示任务卡片。
 */
export function trackBackupTask(initialTask: BackupTask, listener?: TaskListener): () => void {
  let tracker = taskTrackers.get(initialTask.taskId)
  const isNewTracker = !tracker
  if (!tracker) {
    tracker = {
      task: initialTask,
      listeners: new Set<TaskListener>(),
      consecutiveErrors: 0
    }
    taskTrackers.set(initialTask.taskId, tracker)
  } else {
    tracker.task = initialTask
  }
  if (listener) tracker.listeners.add(listener)
  listener?.(tracker.task)

  if (isNewTracker) {
    publishBackupTaskNotification(tracker.task)
    if (!TERMINAL_STATUSES.has(tracker.task.status)) scheduleTaskPoll(tracker, 1000)
  }

  return () => {
    if (listener) tracker?.listeners.delete(listener)
  }
}

function scheduleTaskPoll(tracker: BackupTaskTracker, delay: number) {
  if (tracker.timer) clearTimeout(tracker.timer)
  tracker.timer = setTimeout(() => void pollBackupTask(tracker), delay)
}

async function pollBackupTask(tracker: BackupTaskTracker) {
  try {
    const task = await getBackupTask(tracker.task.taskId)
    tracker.task = task
    tracker.consecutiveErrors = 0
    tracker.listeners.forEach(listener => listener(task))
    publishBackupTaskNotification(task)
    if (TERMINAL_STATUSES.has(task.status)) {
      taskTrackers.delete(task.taskId)
      return
    }
    scheduleTaskPoll(tracker, task.status === 'PENDING' ? 1200 : 1000)
  } catch (error) {
    tracker.consecutiveErrors++
    if (tracker.consecutiveErrors === 3) {
      publishAppNotification({
        id: notificationKey(tracker.task.taskId),
        dedupeKey: notificationKey(tracker.task.taskId),
        kind: 'task',
        level: 'warning',
        status: 'running',
        title: tracker.task.title,
        message: '暂时无法获取任务进度，正在自动重试…',
        progress: tracker.task.progress ?? undefined,
        action: { type: 'open-tool', toolId: 'backup-restore', label: '查看任务' },
        metadata: { taskId: tracker.task.taskId, taskType: tracker.task.taskType },
        read: true
      })
    }
    const retryDelay = Math.min(5000, 1000 * 2 ** Math.min(tracker.consecutiveErrors, 3))
    scheduleTaskPoll(tracker, retryDelay)
  }
}

function notificationKey(taskId: string) {
  return `task:backup:${taskId}`
}

function publishBackupTaskNotification(task: BackupTask) {
  const terminal = TERMINAL_STATUSES.has(task.status)
  const level = task.status === 'COMPLETED'
    ? 'success'
    : task.status === 'FAILED'
      ? 'error'
      : task.status === 'CANCELED'
        ? 'warning'
        : 'info'
  const notificationStatus = task.status === 'COMPLETED'
    ? 'completed'
    : task.status === 'FAILED'
      ? 'failed'
      : task.status === 'CANCELED'
        ? 'canceled'
        : task.status === 'PENDING'
          ? 'pending'
          : 'running'
  const unitSummary = task.totalUnits != null
    ? `${task.completedUnits || 0} / ${task.totalUnits}`
    : task.completedUnits
      ? `已完成 ${task.completedUnits}`
      : ''
  const message = task.status === 'COMPLETED'
    ? (task.taskType === 'RESTORE' ? '数据恢复完成' : '备份文件已生成')
    : task.status === 'FAILED'
      ? (task.errorMessage || '任务执行失败，请查看详情')
      : task.status === 'CANCELED'
        ? `任务已取消${unitSummary ? `，${unitSummary}` : ''}`
        : [task.currentStep || '任务处理中', unitSummary].filter(Boolean).join(' · ')

  publishAppNotification({
    id: notificationKey(task.taskId),
    dedupeKey: notificationKey(task.taskId),
    kind: 'task',
    level,
    status: notificationStatus,
    title: task.title,
    message,
    progress: task.progress ?? undefined,
    action: { type: 'open-tool', toolId: 'backup-restore', label: task.status === 'COMPLETED' ? '查看备份' : '查看详情' },
    metadata: {
      taskId: task.taskId,
      taskType: task.taskType,
      dataSourceId: task.dataSourceId,
      databaseName: task.databaseName,
      backupId: task.backupId
    },
    read: !terminal
  })
}