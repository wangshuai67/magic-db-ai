import request from '../utils/request'
import { publishAppNotification } from '../notifications/events'
import { translateOr, translateOrWith } from '../utils/i18nText'

export const IMPORT_BACKGROUND_THRESHOLDS = Object.freeze({
  fileSizeBytes: 10 * 1024 * 1024,
  estimatedRows: 50_000,
  batchCount: 100,
  sqlStatementCount: 200,
})

export interface ImportBackgroundMetrics {
  fileSizeBytes: number
  estimatedRows: number
  batchCount: number
  sqlStatementCount: number
}

export type ImportBackgroundReason = 'file-size' | 'estimated-rows' | 'batch-count' | 'sql-statements'

export function getImportBackgroundReasons(metrics: ImportBackgroundMetrics): ImportBackgroundReason[] {
  const reasons: ImportBackgroundReason[] = []
  if (metrics.fileSizeBytes >= IMPORT_BACKGROUND_THRESHOLDS.fileSizeBytes) reasons.push('file-size')
  if (metrics.estimatedRows >= IMPORT_BACKGROUND_THRESHOLDS.estimatedRows) reasons.push('estimated-rows')
  if (metrics.batchCount >= IMPORT_BACKGROUND_THRESHOLDS.batchCount) reasons.push('batch-count')
  if (metrics.sqlStatementCount >= IMPORT_BACKGROUND_THRESHOLDS.sqlStatementCount) reasons.push('sql-statements')
  return reasons
}

export function shouldRunImportInBackground(metrics: ImportBackgroundMetrics): boolean {
  return getImportBackgroundReasons(metrics).length > 0
}

export interface ImportTaskBatchInput {
  index: number
  sourceStartRow: number
  sourceEndRow: number
  rowCount: number
  sql: string
}

export interface ImportTaskCreateRequest {
  dataSourceId: number
  databaseName?: string
  schemaName?: string
  tableName?: string
  fileName: string
  importType: 'CSV' | 'JSON' | 'SQL'
  transactionMode: 'PER_BATCH_BEST_EFFORT'
  preludeSql?: string
  batches: ImportTaskBatchInput[]
}

export type ImportTaskStatus =
  | 'PENDING'
  | 'RUNNING'
  | 'COMPLETED'
  | 'COMPLETED_WITH_ERRORS'
  | 'FAILED'
  | 'CANCELING'
  | 'CANCELED'

export interface ImportTaskBatch {
  index: number
  sourceStartRow: number
  sourceEndRow: number
  rowCount: number
  status: ImportTaskStatus
  affectedRows: number
  errorMessage?: string
}

export interface ImportTask {
  taskId: string
  taskType: 'IMPORT'
  title: string
  dataSourceId: number
  databaseName?: string
  schemaName?: string
  tableName?: string
  fileName: string
  importType: 'CSV' | 'JSON' | 'SQL'
  transactionMode: 'PER_BATCH_BEST_EFFORT'
  retryOfTaskId?: string
  status: ImportTaskStatus
  progress: number
  currentStep?: string
  completedUnits: number
  totalUnits: number
  successUnits: number
  failedUnits: number
  successRows: number
  failedRows: number
  errorMessage?: string
  cancelable: boolean
  createdAt?: string
  startedAt?: string
  finishedAt?: string
  updatedAt?: string
  failedBatches: ImportTaskBatch[]
}

export function createImportTask(payload: ImportTaskCreateRequest) {
  return request.post<ImportTask>('/import/tasks', payload)
}

export function getImportTask(taskId: string, opts?: { silent?: boolean }) {
  return request.get<ImportTask>(`/import/tasks/${taskId}`, {
    ...(opts?.silent ? { errorMode: 'silent' } : {}),
  } as any)
}

export function cancelImportTask(taskId: string) {
  return request.post<ImportTask>(`/import/tasks/${taskId}/cancel`)
}

export function retryImportTaskFailedBatches(taskId: string) {
  return request.post<ImportTask>(`/import/tasks/${taskId}/retry-failed`)
}

const terminalStatuses = new Set<ImportTaskStatus>(['COMPLETED', 'COMPLETED_WITH_ERRORS', 'FAILED', 'CANCELED'])
const trackers = new Map<string, { subscribers: Set<(task: ImportTask) => void> }>()

function notificationMessage(task: ImportTask): string {
  const counts = translateOrWith(
    'dataImport.notification.batchCount',
    `${task.completedUnits}/${task.totalUnits} 批次`,
    { completed: task.completedUnits, total: task.totalUnits },
  )
  if (task.status === 'COMPLETED') return translateOrWith(
    'dataImport.notification.completedMessage',
    `${counts}，成功写入 ${task.successRows} 行`,
    { counts, rows: task.successRows },
  )
  if (task.status === 'COMPLETED_WITH_ERRORS') return translateOrWith(
    'dataImport.notification.partialMessage',
    `${counts}，${task.failedUnits} 个批次失败，可重试失败批次`,
    { counts, failed: task.failedUnits },
  )
  if (task.status === 'FAILED') return task.errorMessage || translateOr(
    'dataImport.notification.failedMessage',
    '后台导入失败，请查看任务详情',
  )
  if (task.status === 'CANCELED') return translateOrWith(
    'dataImport.notification.canceledMessage',
    `${counts}，已在安全边界停止`,
    { counts },
  )
  if (task.status === 'CANCELING') return translateOrWith(
    'dataImport.notification.cancelingMessage',
    `${counts}，正在安全停止当前批次`,
    { counts },
  )
  return task.currentStep
    ? translateOrWith('dataImport.notification.runningStep', `${counts} · ${task.currentStep}`, { counts, step: task.currentStep })
    : counts
}

/** 直传导入请求：字段与后端 ImportTaskUploadDTO 一致，批次由后端按 batchSize 流式生成。 */
export interface ImportTaskUploadRequest {
  dataSourceId: number
  databaseName?: string
  schemaName?: string
  tableName?: string
  fileName: string
  importType: 'CSV' | 'JSON'
  transactionMode: 'PER_BATCH_BEST_EFFORT'
  preludeSql?: string
  batchSize: number
}

/**
 * 大文件直传导入：前端不再整文件解析生成全量 SQL，直接把原始文件按 multipart 上传，
 * part `file` 为原始文件，part `request` 为 JSON 字符串。
 */
export function uploadImportTask(file: File, payload: ImportTaskUploadRequest) {
  const form = new FormData()
  form.append('file', file)
  form.append('request', JSON.stringify(payload))
  return request.post<ImportTask>('/import/tasks/upload', form)
}

export function listImportTasks(params?: { dataSourceId?: number; limit?: number }) {
  return request.get<ImportTask[]>('/import/tasks', {
    params: {
      ...(params?.dataSourceId != null ? { dataSourceId: params.dataSourceId } : {}),
      ...(params?.limit != null ? { limit: params.limit } : {}),
    },
    errorMode: 'silent',
  } as any)
}

const IMPORT_RECOVERY_WATERMARK_KEY = 'magic-sql-ai.import-task.recovery.watermark'
const IMPORT_TERMINAL_NOTIFIED_IDS_KEY = 'magic-sql-ai.import-task.recovery.notified-ids'
const IMPORT_MAX_NOTIFIED_IDS = 100
const importActiveStatuses = new Set<ImportTaskStatus>(['PENDING', 'RUNNING', 'CANCELING'])

function readImportRecoveryWatermark(): number {
  try {
    const raw = globalThis.localStorage?.getItem(IMPORT_RECOVERY_WATERMARK_KEY)
    const parsed = raw ? Number(raw) : Number.NaN
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0
  } catch {
    return 0
  }
}

function writeImportRecoveryWatermark(timestamp: number): void {
  try {
    globalThis.localStorage?.setItem(IMPORT_RECOVERY_WATERMARK_KEY, String(timestamp))
  } catch {
    // localStorage 不可用时静默降级
  }
}

function readImportNotifiedTaskIds(): Set<string> {
  try {
    const raw = globalThis.localStorage?.getItem(IMPORT_TERMINAL_NOTIFIED_IDS_KEY)
    const parsed: unknown = raw ? JSON.parse(raw) : []
    return new Set(Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : [])
  } catch {
    return new Set()
  }
}

function markImportTerminalNotified(taskId: string): void {
  try {
    const ids = readImportNotifiedTaskIds()
    ids.delete(taskId)
    ids.add(taskId)
    const recentIds = Array.from(ids).slice(-IMPORT_MAX_NOTIFIED_IDS)
    globalThis.localStorage?.setItem(IMPORT_TERMINAL_NOTIFIED_IDS_KEY, JSON.stringify(recentIds))
  } catch {
    // localStorage 不可用时不影响任务通知
  }
}

function isImportTerminalAfterWatermark(task: ImportTask, watermark: number): boolean {
  if (watermark <= 0) return false
  const finishedTime = Date.parse(task.finishedAt || task.updatedAt || '')
  return Number.isFinite(finishedTime) && finishedTime > watermark
}

const importRecoveriesInFlight = new Map<string, Promise<void>>()

/**
 * renderer 重启后的导入任务全局恢复：活动任务重新挂回单实例轮询；离线期间终态按导入模块
 * 独立 watermark 与已通知 taskId 集合补发一次。列表或存储失败均静默处理，不阻塞启动。
 */
export function recoverActiveImportTasks(options?: { dataSourceId?: number; limit?: number }): Promise<void> {
  const normalizedOptions = { dataSourceId: options?.dataSourceId, limit: options?.limit ?? 20 }
  const recoveryKey = JSON.stringify([normalizedOptions.dataSourceId ?? null, normalizedOptions.limit])
  const existing = importRecoveriesInFlight.get(recoveryKey)
  if (existing) return existing
  const recovery = runImportTaskRecovery(normalizedOptions)
    .finally(() => importRecoveriesInFlight.delete(recoveryKey))
  importRecoveriesInFlight.set(recoveryKey, recovery)
  return recovery
}

async function runImportTaskRecovery(options: { dataSourceId?: number; limit: number }): Promise<void> {
  const watermark = readImportRecoveryWatermark()
  const notifiedTaskIds = readImportNotifiedTaskIds()
  let tasks: ImportTask[]
  try {
    tasks = await listImportTasks(options)
  } catch {
    return
  }

  for (const task of tasks) {
    if (importActiveStatuses.has(task.status)) {
      trackImportTask(task)
      continue
    }
    if (terminalStatuses.has(task.status)
      && !notifiedTaskIds.has(task.taskId)
      && isImportTerminalAfterWatermark(task, watermark)) {
      notifiedTaskIds.add(task.taskId)
      publishImportTaskNotification(task)
    }
  }
  writeImportRecoveryWatermark(Date.now())
}

export function publishImportTaskNotification(task: ImportTask): void {
  const partial = task.status === 'COMPLETED_WITH_ERRORS'
  const terminal = terminalStatuses.has(task.status)
  if (terminal) markImportTerminalNotified(task.taskId)
  publishAppNotification({
    id: `import-task:${task.taskId}`,
    dedupeKey: `task:import:${task.taskId}`,
    kind: 'task',
    level: task.status === 'FAILED' ? 'error' : partial ? 'warning' : task.status === 'COMPLETED' ? 'success' : 'info',
    status: task.status === 'PENDING' ? 'pending'
      : task.status === 'COMPLETED' || partial ? 'completed'
        : task.status === 'FAILED' ? 'failed'
          : task.status === 'CANCELED' ? 'canceled'
            : 'running',
    title: task.status === 'COMPLETED' ? translateOr('dataImport.notification.titleCompleted', '数据导入完成')
      : partial ? translateOr('dataImport.notification.titlePartial', '数据导入部分完成')
        : task.status === 'FAILED' ? translateOr('dataImport.notification.titleFailed', '数据导入失败')
          : task.status === 'CANCELED' ? translateOr('dataImport.notification.titleCanceled', '数据导入已取消')
            : task.status === 'CANCELING' ? translateOr('dataImport.notification.titleCanceling', '正在安全停止数据导入')
              : translateOr('dataImport.notification.titleRunning', '数据导入正在后台执行'),
    message: translateOrWith(
      'dataImport.notification.fileMessage',
      `${task.fileName} · ${notificationMessage(task)}`,
      { file: task.fileName, message: notificationMessage(task) },
    ),
    progress: task.progress,
    metadata: {
      taskId: task.taskId,
      fileName: task.fileName,
      failedUnits: task.failedUnits,
      successRows: task.successRows,
    },
    read: !terminal,
  })
}

export function trackImportTask(
  initialTask: ImportTask,
  onUpdate?: (task: ImportTask) => void,
): () => void {
  let tracker = trackers.get(initialTask.taskId)
  if (!tracker) {
    tracker = { subscribers: new Set() }
    trackers.set(initialTask.taskId, tracker)
    void pollImportTask(initialTask, tracker)
  }
  if (onUpdate) tracker.subscribers.add(onUpdate)
  onUpdate?.(initialTask)
  return () => { onUpdate && tracker?.subscribers.delete(onUpdate) }
}

async function pollImportTask(
  initialTask: ImportTask,
  tracker: { subscribers: Set<(task: ImportTask) => void> },
): Promise<void> {
  let task = initialTask
  let failures = 0
  publishImportTaskNotification(task)
  while (!terminalStatuses.has(task.status)) {
    await new Promise(resolve => globalThis.setTimeout(resolve, Math.min(5_000, 1_000 * (failures + 1))))
    try {
      task = await getImportTask(task.taskId, { silent: true })
      failures = 0
      publishImportTaskNotification(task)
      tracker.subscribers.forEach(subscriber => subscriber(task))
    } catch {
      failures += 1
      if (failures >= 5) {
        publishAppNotification({
          id: `import-task:${task.taskId}`,
          dedupeKey: `task:import:${task.taskId}`,
          kind: 'task',
          level: 'warning',
          status: 'running',
          title: translateOr('dataImport.notification.titleProgressUnavailable', '数据导入仍在后台执行'),
          message: translateOrWith(
            'dataImport.notification.progressUnavailable',
            `${task.fileName} · 暂时无法获取最新进度，稍后会继续重试`,
            { file: task.fileName },
          ),
          progress: task.progress,
          metadata: { taskId: task.taskId, fileName: task.fileName },
          read: true,
        })
      }
    }
  }
  trackers.delete(task.taskId)
}
