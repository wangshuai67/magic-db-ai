import request from '../utils/request'
import { publishAppNotification } from '../notifications/events'
import { FRONTEND_NATIVE_VECTOR_DB_TYPES } from '../catalog/frontendBuiltinDbTypes'

export type DriverPrimaryCategory =
  | 'relational'
  | 'analytics'
  | 'embedded'
  | 'document-search'
  | 'timeseries'
  | 'mq'
  | 'graph'
  | 'vector'
  | 'other'

export interface DriverLibrary {
  id?: number
  name: string
  type: 'jar' | 'maven'
  version: string
  size: string
  status: 'installed' | 'available' | 'missing' | 'downloading' | 'unknown'
  path?: string
  mavenCoords?: string
  files?: DriverFileInfo[]
}

export interface DriverFileInfo {
  name: string
  path: string
  size: string
  sha256?: string
  type: 'jar' | 'license' | 'other'
}

export type DriverDistribution = 'BUNDLED' | 'CNB_CURATED' | 'MANUAL_ONLY' | 'LEGACY'
export type DriverRuntimeKind = 'JDBC' | 'NATIVE'
export type DriverAvailability = 'BUILT_IN' | 'INSTALLED' | 'MISSING' | 'UNKNOWN'

export interface DriverInfo {
  id: string
  name: string
  description: string
  category: string
  primaryCategory?: DriverPrimaryCategory
  driverClass: string
  sampleUrl: string
  defaultPort: number | ''
  defaultDatabase: string
  defaultUser: string
  webUrl: string
  icon: string
  embedded: boolean
  promoted: boolean
  custom: boolean
  distribution?: DriverDistribution
  runtimeKind?: DriverRuntimeKind
  registryManaged?: boolean
  availability?: DriverAvailability
  registryRevision?: number
  libraries: DriverLibrary[]
  connectionProperties: Record<string, string>
  providerId?: string
  anonymousAccess?: boolean
  allowsEmptyPassword?: boolean
  propagateDriverProperties?: boolean
  threadSafe?: boolean
  instantiable?: boolean
  disabled?: boolean
  driverParameters?: Record<string, string>
  createTime?: string
  updateTime?: string
  /** Frontend-only compatibility row shown when a successful response comes from a stale backend catalog. */
  degradedCatalog?: boolean
}

export type DriverDownloadTaskStatus =
  | 'PENDING'
  | 'RUNNING'
  | 'COMPLETED'
  | 'COMPLETED_WITH_ERRORS'
  | 'FAILED'
  | 'CANCELING'
  | 'CANCELED'

export type DriverDownloadTaskStep =
  | 'PENDING'
  | 'RESOLVING'
  | 'DOWNLOADING'
  | 'VERIFYING'
  | 'INSTALLING'
  | 'REGISTERING'
  | string

export interface DriverRepositoryAttempt {
  repositoryId?: string
  origin?: string
  category?: string
  transferredBytes?: number | null
  success?: boolean
  message?: string
}

export interface DriverDownloadTask {
  taskId: string
  taskType: string
  title: string
  driverKey: string
  driverName?: string
  libraryId?: number
  libraryIndex: number
  libraryName?: string
  status: DriverDownloadTaskStatus
  currentStep?: DriverDownloadTaskStep
  progress?: number | null
  completedUnits?: number | null
  totalUnits?: number | null
  message?: string
  errorMessage?: string
  resultReference?: string
  registryRevision?: number | null
  artifactSetId?: string
  installKey?: string
  artifactFingerprint?: string
  sourceAttemptHistory?: DriverRepositoryAttempt[]
  actualSource?: string
  verificationStatus?: 'IN_PROGRESS' | 'PASSED' | 'FAILED'
  expectedSha256?: Record<string, string>
  actualSha256?: Record<string, string>
  failureCode?: string
  speedBytesPerSecond?: number | null
  recoverable?: boolean
  retryOfTaskId?: string
  cancelable: boolean
  createTime?: string
  startTime?: string
  finishTime?: string
  updateTime?: string
}

export interface DriverDownloadConfig {
  mode: 'CHINA' | 'INTERNATIONAL' | 'CUSTOM'
  customUrl: string | null
  resolvedRepositories: string[]
  storageDirectory: string
}

type DriverDownloadTaskListener = (task: DriverDownloadTask) => void

type DriverDownloadTaskTracker = {
  task: DriverDownloadTask
  listeners: Set<DriverDownloadTaskListener>
  timer?: ReturnType<typeof setTimeout>
  polling: boolean
  consecutiveErrors: number
}

const DRIVER_DOWNLOAD_TERMINAL_STATUSES = new Set<DriverDownloadTaskStatus>([
  'COMPLETED',
  'COMPLETED_WITH_ERRORS',
  'FAILED',
  'CANCELED'
])
const DRIVER_DOWNLOAD_MAX_TRACKED_TASKS = 50
const driverDownloadTaskTrackers = new Map<string, DriverDownloadTaskTracker>()

type DriverPayload = Omit<DriverInfo, 'defaultPort'> & {
  defaultPort?: number | null
}

interface ApiResult<T> {
  code: number
  message?: string
  data: T
}

function toLegacyCategory(category: string): string {
  return {
    relational: 'sql',
    analytics: 'analytic',
    embedded: 'embedded',
    'document-search': 'nosql',
    timeseries: 'timeseries',
    mq: 'mq',
    graph: 'graph',
    vector: 'vector',
    other: 'nosql',
  }[category] || category
}

function toPayload(driver: DriverInfo): DriverPayload {
  return {
    ...driver,
    category: toLegacyCategory(driver.primaryCategory ?? driver.category),
    defaultPort: driver.defaultPort === '' ? null : driver.defaultPort,
    libraries: driver.libraries || [],
    connectionProperties: driver.connectionProperties || {},
    driverParameters: driver.driverParameters || {},
  }
}

function normalize(driver: DriverInfo): DriverInfo {
  return {
    ...driver,
    defaultPort: driver.defaultPort ?? '',
    description: driver.description || '',
    defaultDatabase: driver.defaultDatabase || '',
    defaultUser: driver.defaultUser || '',
    webUrl: driver.webUrl || '',
    icon: driver.icon || 'icon-DB',
    embedded: Boolean(driver.embedded),
    promoted: Boolean(driver.promoted),
    custom: Boolean(driver.custom),
    disabled: Boolean(driver.disabled),
    libraries: driver.libraries || [],
    connectionProperties: driver.connectionProperties || {},
    driverParameters: driver.driverParameters || {},
  }
}

function getApiBaseUrl() {
  if (typeof window !== 'undefined' && window.location.protocol === 'file:') {
    const params = new URLSearchParams(window.location.search)
    const port = params.get('backendPort') || '18080'
    return `http://localhost:${port}/api`
  }
  return '/api'
}

async function getDriverListSilently(): Promise<DriverInfo[]> {
  const response = await fetch(`${getApiBaseUrl()}/drivers`)
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`)
  }
  const result = await response.json() as ApiResult<DriverInfo[]>
  if (result.code !== 200) {
    throw new Error(result.message || '驱动中心接口不可用')
  }
  return result.data
}

function vectorFallbackPort(name: string): number {
  const ports: Record<string, number> = {
    QDRANT: 6333,
    MILVUS: 19530,
    WEAVIATE: 8080,
    CHROMA: 8000,
  }
  return ports[name]
}

function mergeStaleBackendVectorCatalog(list: DriverInfo[]): DriverInfo[] {
  const merged = list.map(normalize)
  const ids = new Set(merged.map(driver => driver.id.trim().toLowerCase()))
  for (const meta of FRONTEND_NATIVE_VECTOR_DB_TYPES) {
    const id = meta.name.toLowerCase()
    if (ids.has(id)) continue
    merged.push(normalize({
      id,
      name: meta.displayName,
      description: `${meta.displayName} Native 客户端（后端目录待重启同步）`,
      category: 'vector',
      primaryCategory: 'vector',
      driverClass: '',
      sampleUrl: '',
      defaultPort: vectorFallbackPort(meta.name),
      defaultDatabase: '',
      defaultUser: '',
      webUrl: '',
      icon: 'icon-DB',
      embedded: false,
      promoted: false,
      custom: false,
      distribution: 'BUNDLED',
      runtimeKind: 'NATIVE',
      registryManaged: false,
      availability: 'UNKNOWN',
      libraries: [],
      connectionProperties: {},
      driverParameters: {},
      disabled: false,
      degradedCatalog: true,
    }))
  }
  return merged
}

export async function getDriverList(): Promise<DriverInfo[]> {
  const list = await getDriverListSilently()
  return mergeStaleBackendVectorCatalog(list)
}

export async function getDriverDetail(id: string): Promise<DriverInfo | undefined> {
  const driver = await request.get<DriverInfo>(`/drivers/${encodeURIComponent(id)}`)
  return normalize(driver)
}

export async function createDriver(driver: DriverInfo): Promise<DriverInfo> {
  const created = await request.post<DriverInfo>('/drivers', toPayload(driver))
  return normalize(created)
}

export async function copyDriver(id: string): Promise<DriverInfo> {
  const copied = await request.post<DriverInfo>(`/drivers/${encodeURIComponent(id)}/copy`)
  return normalize(copied)
}

export async function updateDriver(driver: DriverInfo): Promise<DriverInfo> {
  const updated = await request.put<DriverInfo>(`/drivers/${encodeURIComponent(driver.id)}`, toPayload(driver))
  return normalize(updated)
}

export function deleteDriver(id: string): Promise<void> {
  return request.delete(`/drivers/${encodeURIComponent(id)}`)
}

export async function getDisabledDrivers(): Promise<DriverInfo[]> {
  const list = await request.get<DriverInfo[]>('/drivers', { params: { includeDisabled: true } })
  return list.map(normalize).filter(d => d.disabled)
}

export function restoreDriver(id: string): Promise<void> {
  return request.post(`/drivers/${encodeURIComponent(id)}/restore`)
}

export async function resetDriverToDefault(id: string): Promise<DriverInfo | null> {
  const restored = await request.post<DriverInfo>(`/drivers/${encodeURIComponent(id)}/reset`)
  return normalize(restored)
}

export function findDriverClasses(driverId: string): Promise<string[]> {
  return request.get<string[]>(`/drivers/${encodeURIComponent(driverId)}/classes`)
}

export function permanentDeleteDriver(id: string): Promise<void> {
  return deleteDriver(id)
}

export function getDriverDownloadConfig(): Promise<DriverDownloadConfig> {
  return request.get<DriverDownloadConfig>('/drivers/download-config')
}

export function saveDriverDownloadConfig(config: Pick<DriverDownloadConfig, 'mode' | 'customUrl'>): Promise<DriverDownloadConfig> {
  return request.put<DriverDownloadConfig>('/drivers/download-config', config)
}

export function importDriverOfflinePackage(driverId: string, libIndex: number, file: File): Promise<DriverLibrary> {
  const form = new FormData()
  form.append('file', file)
  return request.post<DriverLibrary>(
    `/drivers/${encodeURIComponent(driverId)}/libraries/${libIndex}/offline-package`,
    form
  )
}

export function createDriverDownloadTask(driverId: string, libIndex: number): Promise<DriverDownloadTask> {
  return request.post<DriverDownloadTask>(
    `/drivers/${encodeURIComponent(driverId)}/libraries/${libIndex}/download-tasks`
  )
}

export function getDriverDownloadTask(taskId: string): Promise<DriverDownloadTask> {
  return request.get<DriverDownloadTask>(`/drivers/download-tasks/${encodeURIComponent(taskId)}`, { errorMode: 'silent' })
}

export function cancelDriverDownloadTask(taskId: string): Promise<DriverDownloadTask> {
  return request.post<DriverDownloadTask>(`/drivers/download-tasks/${encodeURIComponent(taskId)}/cancel`, null, { errorMode: 'silent' })
}

export function retryDriverDownloadTask(taskId: string): Promise<DriverDownloadTask> {
  return request.post<DriverDownloadTask>(
    `/drivers/download-tasks/${encodeURIComponent(taskId)}/retry`,
    null,
    { errorMode: 'silent' }
  )
}

export function isDriverDownloadTaskTerminal(status: DriverDownloadTaskStatus): boolean {
  return DRIVER_DOWNLOAD_TERMINAL_STATUSES.has(status)
}

export function listTrackedDriverDownloadTasks(): DriverDownloadTask[] {
  return Array.from(driverDownloadTaskTrackers.values(), tracker => tracker.task)
}

/**
 * 模块级追踪器不会随驱动中心页面卸载而停止，确保后台下载的最终结果仍能进入通知中心。
 * 同一个 taskId 始终复用单一轮询器；页面监听器只负责当前页面展示。
 */
export function trackDriverDownloadTask(
  initialTask: DriverDownloadTask,
  listener?: DriverDownloadTaskListener
): () => void {
  let tracker = driverDownloadTaskTrackers.get(initialTask.taskId)
  const isNewTracker = !tracker
  if (!tracker) {
    tracker = {
      task: initialTask,
      listeners: new Set<DriverDownloadTaskListener>(),
      polling: false,
      consecutiveErrors: 0
    }
    driverDownloadTaskTrackers.set(initialTask.taskId, tracker)
  } else {
    tracker.task = initialTask
  }

  if (listener) tracker.listeners.add(listener)
  listener?.(tracker.task)
  publishDriverDownloadTaskNotification(tracker.task)

  if (isDriverDownloadTaskTerminal(tracker.task.status)) {
    if (tracker.timer) clearTimeout(tracker.timer)
    tracker.timer = undefined
    trimTrackedDriverDownloadTasks()
  } else if ((isNewTracker || !tracker.timer) && !tracker.polling) {
    scheduleDriverDownloadTaskPoll(tracker, tracker.task.status === 'PENDING' ? 1200 : 800)
  }

  return () => {
    if (listener) tracker?.listeners.delete(listener)
  }
}

export function driverDownloadStepLabel(step?: string): string {
  const labels: Record<string, string> = {
    PENDING: '等待下载',
    RESOLVING: '解析依赖',
    DOWNLOADING: '正在下载',
    VERIFYING: '校验文件',
    INSTALLING: '正在安装',
    REGISTERING: '注册驱动'
  }
  return step ? (labels[step] || step) : '准备下载'
}

export function formatDriverDownloadBytes(value?: number | null): string {
  if (value == null || !Number.isFinite(value) || value < 0) return '未知'
  if (value < 1024) return `${Math.round(value)} B`
  const units = ['KB', 'MB', 'GB', 'TB']
  let size = value / 1024
  let unitIndex = 0
  while (size >= 1024 && unitIndex < units.length - 1) {
    size /= 1024
    unitIndex++
  }
  return `${size >= 100 ? size.toFixed(0) : size >= 10 ? size.toFixed(1) : size.toFixed(2)} ${units[unitIndex]}`
}

function scheduleDriverDownloadTaskPoll(tracker: DriverDownloadTaskTracker, delay: number) {
  if (tracker.timer) clearTimeout(tracker.timer)
  tracker.timer = setTimeout(() => void pollDriverDownloadTask(tracker), delay)
}

async function pollDriverDownloadTask(tracker: DriverDownloadTaskTracker) {
  if (tracker.polling) return
  tracker.timer = undefined
  tracker.polling = true
  try {
    const task = await getDriverDownloadTask(tracker.task.taskId)
    tracker.task = task
    tracker.polling = false
    tracker.consecutiveErrors = 0
    tracker.listeners.forEach(listener => listener(task))
    publishDriverDownloadTaskNotification(task)

    if (isDriverDownloadTaskTerminal(task.status)) {
      trimTrackedDriverDownloadTasks()
      return
    }
    scheduleDriverDownloadTaskPoll(tracker, task.status === 'PENDING' ? 1200 : 800)
  } catch {
    tracker.polling = false
    tracker.consecutiveErrors++
    if (tracker.consecutiveErrors === 3) {
      publishAppNotification({
        id: driverDownloadNotificationKey(tracker.task.taskId),
        dedupeKey: driverDownloadNotificationKey(tracker.task.taskId),
        kind: 'download',
        level: 'warning',
        status: 'running',
        title: tracker.task.title || '驱动下载任务',
        message: '暂时无法获取下载进度，后台任务可能仍在运行，正在自动重试…',
        progress: normalizeDriverDownloadProgress(tracker.task.progress),
        metadata: driverDownloadNotificationMetadata(tracker.task),
        read: true
      })
    }
    const retryDelay = Math.min(5000, 1000 * 2 ** Math.min(tracker.consecutiveErrors, 3))
    scheduleDriverDownloadTaskPoll(tracker, retryDelay)
  }
}

function publishDriverDownloadTaskNotification(task: DriverDownloadTask) {
  const terminal = isDriverDownloadTaskTerminal(task.status)
  if (terminal) markDriverDownloadTerminalNotified(task.taskId)
  const notificationStatus = task.status === 'COMPLETED' || task.status === 'COMPLETED_WITH_ERRORS'
    ? 'completed'
    : task.status === 'FAILED'
      ? 'failed'
      : task.status === 'CANCELED'
        ? 'canceled'
        : task.status === 'PENDING'
          ? 'pending'
          : 'running'
  const level = task.status === 'COMPLETED'
    ? 'success'
    : task.status === 'COMPLETED_WITH_ERRORS' || task.status === 'CANCELED'
      ? 'warning'
      : task.status === 'FAILED'
        ? 'error'
        : 'info'

  publishAppNotification({
    id: driverDownloadNotificationKey(task.taskId),
    dedupeKey: driverDownloadNotificationKey(task.taskId),
    kind: 'download',
    level,
    status: notificationStatus,
    title: task.title || `下载驱动 ${task.libraryName || task.driverName || task.driverKey}`,
    message: driverDownloadTaskMessage(task),
    progress: normalizeDriverDownloadProgress(task.progress),
    metadata: driverDownloadNotificationMetadata(task),
    read: !terminal
  })
}

function driverDownloadTaskMessage(task: DriverDownloadTask): string {
  const downloaded = formatDriverDownloadBytes(task.completedUnits)
  const total = task.totalUnits == null ? '' : formatDriverDownloadBytes(task.totalUnits)
  const byteSummary = task.completedUnits == null
    ? ''
    : total
      ? `${downloaded} / ${total}`
      : `已下载 ${downloaded}`

  const speedSummary = task.speedBytesPerSecond == null
    ? ''
    : `${formatDriverDownloadBytes(task.speedBytesPerSecond)}/s`

  if (task.status === 'COMPLETED') return task.message || '驱动下载、校验和注册已完成'
  if (task.status === 'COMPLETED_WITH_ERRORS') {
    return task.message || '驱动主体已安装，但部分可选依赖处理失败，请查看驱动状态'
  }
  if (task.status === 'FAILED') {
    return [task.failureCode, task.errorMessage || task.message || '驱动下载失败，请稍后重试']
      .filter(Boolean).join(' · ')
  }
  if (task.status === 'CANCELED') return task.message || '驱动下载已取消，临时文件已清理'
  if (task.status === 'CANCELING') return '正在安全停止下载并清理临时文件…'
  return [driverDownloadStepLabel(task.currentStep), byteSummary, speedSummary, task.actualSource, task.message]
    .filter(Boolean).join(' · ')
}

function normalizeDriverDownloadProgress(progress?: number | null): number | undefined {
  if (progress == null || !Number.isFinite(progress)) return undefined
  return Math.max(0, Math.min(100, Math.round(progress)))
}

function driverDownloadNotificationKey(taskId: string) {
  return `task:driver-download:${taskId}`
}

function driverDownloadNotificationMetadata(task: DriverDownloadTask) {
  return {
    taskId: task.taskId,
    taskType: task.taskType,
    driverKey: task.driverKey,
    driverName: task.driverName,
    libraryIndex: task.libraryIndex,
    libraryName: task.libraryName,
    currentStep: task.currentStep,
    completedUnits: task.completedUnits,
    totalUnits: task.totalUnits,
    speedBytesPerSecond: task.speedBytesPerSecond,
    actualSource: task.actualSource,
    sourceAttemptHistory: task.sourceAttemptHistory ? JSON.stringify(task.sourceAttemptHistory) : undefined,
    verificationStatus: task.verificationStatus,
    expectedSha256: task.expectedSha256 ? JSON.stringify(task.expectedSha256) : undefined,
    actualSha256: task.actualSha256 ? JSON.stringify(task.actualSha256) : undefined,
    failureCode: task.failureCode,
    recoverable: task.recoverable,
    retryOfTaskId: task.retryOfTaskId,
    cancelable: task.cancelable
  }
}

function trimTrackedDriverDownloadTasks() {
  if (driverDownloadTaskTrackers.size <= DRIVER_DOWNLOAD_MAX_TRACKED_TASKS) return
  const terminalTaskIds = Array.from(driverDownloadTaskTrackers.entries())
    .filter(([, tracker]) => isDriverDownloadTaskTerminal(tracker.task.status))
    .sort(([, left], [, right]) => {
      const leftTime = Date.parse(left.task.updateTime || left.task.finishTime || left.task.createTime || '') || 0
      const rightTime = Date.parse(right.task.updateTime || right.task.finishTime || right.task.createTime || '') || 0
      return leftTime - rightTime
    })
    .map(([taskId]) => taskId)
  while (driverDownloadTaskTrackers.size > DRIVER_DOWNLOAD_MAX_TRACKED_TASKS && terminalTaskIds.length) {
    driverDownloadTaskTrackers.delete(terminalTaskIds.shift()!)
  }
}

export function uploadDriverJar(driverId: string, file: File): Promise<DriverLibrary> {
  const form = new FormData()
  form.append('file', file)
  return request.post<DriverLibrary>(`/drivers/${encodeURIComponent(driverId)}/libraries/upload`, form)
}

export function removeDriverLib(driverId: string, libIndex: number): Promise<void> {
  return request.delete(`/drivers/${encodeURIComponent(driverId)}/libraries/${libIndex}`)
}

const DRIVER_DOWNLOAD_ACTIVE_STATUSES = new Set<DriverDownloadTaskStatus>(['PENDING', 'RUNNING', 'CANCELING'])
const DRIVER_DOWNLOAD_RECOVERY_WATERMARK_KEY = 'magic-sql-ai.driver-download.recovery.watermark'
const DRIVER_DOWNLOAD_TERMINAL_NOTIFIED_IDS_KEY = 'magic-sql-ai.driver-download.recovery.notified-ids'
const DRIVER_DOWNLOAD_MAX_NOTIFIED_IDS = 100

function readDriverDownloadRecoveryWatermark(): number {
  try {
    const raw = globalThis.localStorage?.getItem(DRIVER_DOWNLOAD_RECOVERY_WATERMARK_KEY)
    const parsed = raw ? Number(raw) : Number.NaN
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0
  } catch {
    return 0
  }
}

function writeDriverDownloadRecoveryWatermark(timestamp: number): void {
  try {
    globalThis.localStorage?.setItem(DRIVER_DOWNLOAD_RECOVERY_WATERMARK_KEY, String(timestamp))
  } catch {
    // localStorage 不可用时静默降级
  }
}

function readDriverDownloadNotifiedTaskIds(): Set<string> {
  try {
    const raw = globalThis.localStorage?.getItem(DRIVER_DOWNLOAD_TERMINAL_NOTIFIED_IDS_KEY)
    const parsed: unknown = raw ? JSON.parse(raw) : []
    return new Set(Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : [])
  } catch {
    return new Set()
  }
}

function markDriverDownloadTerminalNotified(taskId: string): void {
  try {
    const ids = readDriverDownloadNotifiedTaskIds()
    ids.delete(taskId)
    ids.add(taskId)
    const recentIds = Array.from(ids).slice(-DRIVER_DOWNLOAD_MAX_NOTIFIED_IDS)
    globalThis.localStorage?.setItem(DRIVER_DOWNLOAD_TERMINAL_NOTIFIED_IDS_KEY, JSON.stringify(recentIds))
  } catch {
    // localStorage 不可用时不影响任务通知
  }
}

function isDriverDownloadTerminalAfterWatermark(task: DriverDownloadTask, watermark: number): boolean {
  if (watermark <= 0) return false
  const finishedTime = Date.parse(task.finishTime || task.updateTime || '')
  return Number.isFinite(finishedTime) && finishedTime > watermark
}

export function listDriverDownloadTasks(options?: { driverKey?: string; limit?: number }): Promise<DriverDownloadTask[]> {
  return request.get<DriverDownloadTask[]>('/drivers/download-tasks', {
    params: {
      ...(options?.driverKey ? { driverKey: options.driverKey } : {}),
      limit: options?.limit ?? 20,
    },
    errorMode: 'silent',
  } as any)
}

const driverRecoveriesInFlight = new Map<string, Promise<void>>()

/**
 * renderer 重启后的驱动下载任务全局恢复：活动任务重新挂回单实例轮询；离线期间终态按驱动模块
 * 独立 watermark 与已通知 taskId 集合补发一次。列表或存储失败均静默处理，不阻塞启动。
 */
export function recoverActiveDriverDownloadTasks(options?: { driverKey?: string; limit?: number }): Promise<void> {
  const normalizedOptions = { driverKey: options?.driverKey, limit: options?.limit ?? 20 }
  const recoveryKey = JSON.stringify([normalizedOptions.driverKey ?? null, normalizedOptions.limit])
  const existing = driverRecoveriesInFlight.get(recoveryKey)
  if (existing) return existing
  const recovery = runDriverDownloadTaskRecovery(normalizedOptions)
    .finally(() => driverRecoveriesInFlight.delete(recoveryKey))
  driverRecoveriesInFlight.set(recoveryKey, recovery)
  return recovery
}

async function runDriverDownloadTaskRecovery(options: { driverKey?: string; limit: number }): Promise<void> {
  const watermark = readDriverDownloadRecoveryWatermark()
  const notifiedTaskIds = readDriverDownloadNotifiedTaskIds()
  let tasks: DriverDownloadTask[]
  try {
    tasks = await listDriverDownloadTasks(options)
  } catch {
    return
  }

  for (const task of tasks) {
    if (DRIVER_DOWNLOAD_ACTIVE_STATUSES.has(task.status)) {
      trackDriverDownloadTask(task)
      continue
    }
    if (isDriverDownloadTaskTerminal(task.status)
      && !notifiedTaskIds.has(task.taskId)
      && isDriverDownloadTerminalAfterWatermark(task, watermark)) {
      notifiedTaskIds.add(task.taskId)
      publishDriverDownloadTaskNotification(task)
    }
  }
  writeDriverDownloadRecoveryWatermark(Date.now())
}
