<template>
  <el-popover
    v-model:visible="panelVisible"
    placement="bottom-end"
    trigger="click"
    :width="390"
    :show-arrow="false"
    popper-class="notification-center-popper"
  >
    <template #reference>
      <el-badge :value="badgeValue" :hidden="notifications.unreadCount === 0" class="notification-badge">
        <button
          type="button"
          class="notification-trigger"
          :class="{ active: panelVisible }"
          aria-label="消息通知"
          title="消息通知"
        >
          <el-icon><Bell /></el-icon>
        </button>
      </el-badge>
    </template>

    <section class="notification-panel" aria-label="消息通知列表">
      <header class="notification-header">
        <div>
          <div class="notification-title">消息通知</div>
          <div class="notification-summary">
            {{ notifications.unreadCount ? `${notifications.unreadCount} 条未读` : '没有未读消息' }}
          </div>
        </div>
        <div class="notification-header-actions">
          <el-tooltip content="全部标为已读" placement="bottom">
            <button type="button" class="notification-icon-button" :disabled="!notifications.unreadCount" @click="notifications.markAllRead()">
              <el-icon><CircleCheck /></el-icon>
            </button>
          </el-tooltip>
          <el-tooltip content="清除已读" placement="bottom">
            <button type="button" class="notification-icon-button" :disabled="!hasReadItems" @click="notifications.clearRead()">
              <el-icon><Delete /></el-icon>
            </button>
          </el-tooltip>
        </div>
      </header>

      <div class="notification-filters">
        <button type="button" :class="{ active: filter === 'all' }" @click="filter = 'all'">
          全部 <span>{{ notifications.items.length }}</span>
        </button>
        <button type="button" :class="{ active: filter === 'unread' }" @click="filter = 'unread'">
          未读 <span>{{ notifications.unreadCount }}</span>
        </button>
      </div>

      <div v-if="filteredItems.length" class="notification-list">
        <article
          v-for="item in filteredItems"
          :key="item.id"
          class="notification-item"
          :class="[`is-${item.level}`, { unread: !item.read }]"
          @click="notifications.markRead(item.id)"
        >
          <div class="notification-kind-icon">
            <el-icon><component :is="notificationIcon(item)" /></el-icon>
          </div>
          <div class="notification-main">
            <div class="notification-item-head">
              <div class="notification-item-title">{{ item.title }}</div>
              <time>{{ relativeTime(item.updatedAt) }}</time>
            </div>
            <p v-if="item.message" class="notification-message">{{ item.message }}</p>
            <el-progress
              v-if="item.status === 'running' && typeof item.progress === 'number'"
              class="notification-progress"
              :percentage="item.progress"
              :stroke-width="4"
              :show-text="false"
            />
            <div class="notification-meta">
              <span class="notification-kind-label">{{ kindLabel(item.kind) }}</span>
              <span>{{ statusLabel(item.status) }}</span>
              <button
                v-if="item.action"
                type="button"
                class="notification-action"
                @click.stop="runAction(item)"
              >
                {{ item.action.label }}
                <el-icon><ArrowRight /></el-icon>
              </button>
            </div>
          </div>
          <span v-if="!item.read" class="notification-unread-dot" />
          <button type="button" class="notification-remove" aria-label="删除通知" @click.stop="notifications.remove(item.id)">
            <el-icon><Close /></el-icon>
          </button>
        </article>
      </div>

      <div v-else class="notification-empty">
        <el-icon><Bell /></el-icon>
        <div>{{ filter === 'unread' ? '所有消息都已读' : '暂无消息' }}</div>
        <span>异步任务、下载和版本更新会出现在这里</span>
      </div>
    </section>
  </el-popover>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import {
  ArrowRight,
  Bell,
  CircleCheck,
  Close,
  Download,
  InfoFilled,
  Refresh,
  Tickets,
  WarningFilled,
  Delete
} from '@element-plus/icons-vue'
import { getDataExportTask, type DataExportTask } from '../api/data-export'
import { APP_NOTIFICATION_EVENT } from '../notifications/events'
import type { AppNotification } from '../notifications/types'
import { fetchLatestRelease, isNewerRelease } from '../services/releaseUpdate'
import { useDataSourceStore } from '../stores/datasource'
import { useNotificationStore } from '../stores/notifications'
import { startBackendMonitor } from '../system/backendMonitor'
import { startDatasourceStatusWatcher } from '../system/datasourceWatcher'
import {
  SYSTEM_NOTIFICATION_PRESERVE_READ,
  type SystemNotificationEventInput
} from '../system/publish'
import { requestToolLaunch } from '../tool-center/events'
import { openExternal } from '../utils/openExternal'

const TASK_POLL_INTERVAL_MS = 2500
const RELEASE_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000
const RELEASE_CHECK_STORAGE_KEY = 'magicdb.release.lastCheckAt'

const datasourceStore = useDataSourceStore()
const notifications = useNotificationStore()
const panelVisible = ref(false)
const filter = ref<'all' | 'unread'>('all')
let taskPollTimer: ReturnType<typeof setInterval> | null = null
let releaseCheckTimer: ReturnType<typeof setInterval> | null = null
let stopBackendMonitor: (() => void) | null = null
let stopDatasourceWatcher: (() => void) | null = null
let taskPollRunning = false

const badgeValue = computed(() => notifications.unreadCount > 99 ? '99+' : notifications.unreadCount)
const hasReadItems = computed(() => notifications.items.some(item => item.read))
const filteredItems = computed(() => filter.value === 'unread' ? notifications.unreadItems : notifications.items)

onMounted(() => {
  notifications.init()
  window.addEventListener(APP_NOTIFICATION_EVENT, onNotificationEvent)
  stopBackendMonitor = startBackendMonitor()
  stopDatasourceWatcher = startDatasourceStatusWatcher(datasourceStore)
  taskPollTimer = setInterval(() => void syncTrackedExportTasks(), TASK_POLL_INTERVAL_MS)
  releaseCheckTimer = setInterval(() => void checkLatestRelease(), RELEASE_CHECK_INTERVAL_MS)
  void syncTrackedExportTasks()
  void checkLatestRelease()
})

onBeforeUnmount(() => {
  window.removeEventListener(APP_NOTIFICATION_EVENT, onNotificationEvent)
  stopBackendMonitor?.()
  stopDatasourceWatcher?.()
  stopBackendMonitor = null
  stopDatasourceWatcher = null
  if (taskPollTimer) clearInterval(taskPollTimer)
  if (releaseCheckTimer) clearInterval(releaseCheckTimer)
  taskPollTimer = null
  releaseCheckTimer = null
})

function onNotificationEvent(event: Event): void {
  const detail = (event as CustomEvent<SystemNotificationEventInput>).detail
  if (!detail?.kind || !detail.title) return
  const { [SYSTEM_NOTIFICATION_PRESERVE_READ]: preserveRead, ...input } = detail
  if (!preserveRead) {
    notifications.upsert(input)
    return
  }
  const existing = notifications.items.find(item =>
    (input.id && item.id === input.id)
    || (input.dedupeKey && item.dedupeKey === input.dedupeKey)
  )
  notifications.upsert({ ...input, read: existing?.read })
}

async function syncTrackedExportTasks(): Promise<void> {
  if (taskPollRunning) return
  const trackedItems = notifications.items.filter(item =>
    item.kind === 'task'
    && (item.status === 'pending' || item.status === 'running')
    && typeof item.metadata?.taskId === 'string'
  )
  if (!trackedItems.length) return

  taskPollRunning = true
  try {
    await Promise.all(trackedItems.map(async item => {
      const taskId = String(item.metadata?.taskId || '')
      if (!taskId) return
      try {
        const task = await getDataExportTask(taskId, { silent: true })
        updateExportTaskNotification(item, task)
      } catch {
        // 后端短暂不可用时保留任务，下轮继续查询，避免把网络波动误报成任务失败。
      }
    }))
  } finally {
    taskPollRunning = false
  }
}

function updateExportTaskNotification(item: AppNotification, task: DataExportTask): void {
  const fileName = task.fileName || String(item.metadata?.fileName || `导出任务 ${task.taskId}`)
  const base = {
    id: item.id,
    dedupeKey: item.dedupeKey,
    kind: 'task' as const,
    metadata: { ...item.metadata, taskId: task.taskId, fileName },
    action: { type: 'open-tool' as const, toolId: 'export-tasks', label: '查看任务' }
  }

  if (task.status === 'SUCCESS') {
    notifications.upsert({
      ...base,
      level: 'success',
      status: 'completed',
      title: '异步导出已完成',
      message: `${fileName} · ${Number(task.totalRows || task.exportedRows || 0).toLocaleString('zh-CN')} 行`,
      progress: 100
    })
    return
  }

  if (task.status === 'FAILED') {
    notifications.upsert({
      ...base,
      level: 'error',
      status: 'failed',
      title: '异步导出失败',
      message: task.message || `${fileName} 执行失败`,
      progress: task.progress
    })
    return
  }

  notifications.upsert({
    ...base,
    level: 'info',
    status: task.status === 'PENDING' ? 'pending' : 'running',
    title: task.status === 'PENDING' ? '异步导出等待执行' : '异步导出进行中',
    message: task.message || fileName,
    progress: task.progress
  })
}

async function checkLatestRelease(): Promise<void> {
  try {
    const lastCheckAt = Number(localStorage.getItem(RELEASE_CHECK_STORAGE_KEY) || 0)
    if (Date.now() - lastCheckAt < RELEASE_CHECK_INTERVAL_MS) return
    const release = await fetchLatestRelease()
    localStorage.setItem(RELEASE_CHECK_STORAGE_KEY, String(Date.now()))
    if (!isNewerRelease(release.version)) return
    notifications.upsert({
      id: `release:${release.version}`,
      dedupeKey: `release:${release.version}`,
      kind: 'update',
      level: 'info',
      status: 'available',
      title: `发现新版本 ${release.versionLabel}`,
      message: release.notes || `发布于 ${release.publishedAt}`,
      action: { type: 'open-url', url: release.downloadUrl, label: '查看更新' },
      metadata: { version: release.version, publishedAt: release.publishedAt }
    })
  } catch {
    // 版本检查失败保持静默，不影响启动和通知中心其他功能。
  }
}

async function runAction(item: AppNotification): Promise<void> {
  notifications.markRead(item.id)
  if (item.action?.type === 'open-tool') {
    requestToolLaunch(item.action.toolId)
    panelVisible.value = false
    return
  }
  if (item.action?.type === 'open-url') {
    await openExternal(item.action.url)
  }
}

function notificationIcon(item: AppNotification) {
  if (item.level === 'error' || item.level === 'warning') return WarningFilled
  if (item.kind === 'task') return Tickets
  if (item.kind === 'download') return Download
  if (item.kind === 'update') return Refresh
  return InfoFilled
}

function kindLabel(kind: AppNotification['kind']): string {
  return {
    task: '异步任务',
    download: '下载',
    update: '版本更新',
    system: '系统'
  }[kind]
}

function statusLabel(status: AppNotification['status']): string {
  return {
    pending: '等待中',
    running: '进行中',
    completed: '已完成',
    failed: '失败',
    available: '可更新',
    canceled: '已取消'
  }[status]
}

function relativeTime(timestamp: number): string {
  const diff = Math.max(0, Date.now() - timestamp)
  if (diff < 60_000) return '刚刚'
  if (diff < 60 * 60_000) return `${Math.floor(diff / 60_000)} 分钟前`
  if (diff < 24 * 60 * 60_000) return `${Math.floor(diff / 3_600_000)} 小时前`
  return new Date(timestamp).toLocaleDateString('zh-CN')
}
</script>

<style scoped>
.notification-trigger {
  width: 26px;
  height: 26px;
  padding: 0;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: var(--text-secondary);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: all 0.15s ease;
}
.notification-trigger:hover,
.notification-trigger.active {
  color: var(--text-primary);
  border-color: color-mix(in srgb, var(--accent) 40%, var(--border-color));
  background: color-mix(in srgb, var(--accent) 12%, var(--bg-hover));
}
.notification-badge :deep(.el-badge__content) {
  top: 4px;
  right: 5px;
  height: 15px;
  min-width: 15px;
  padding: 0 4px;
  border: 2px solid var(--bg-panel);
  font-size: 9px;
  line-height: 11px;
}
.notification-panel {
  color: var(--text-primary);
}
.notification-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 4px 4px 12px;
}
.notification-title {
  font-size: 15px;
  font-weight: 700;
}
.notification-summary {
  margin-top: 2px;
  color: var(--text-muted);
  font-size: 11px;
}
.notification-header-actions {
  display: inline-flex;
  gap: 4px;
}
.notification-icon-button,
.notification-remove {
  border: none;
  background: transparent;
  color: var(--text-muted);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
}
.notification-icon-button {
  width: 27px;
  height: 27px;
  border-radius: 5px;
}
.notification-icon-button:hover:not(:disabled) {
  color: var(--text-primary);
  background: var(--bg-hover);
}
.notification-icon-button:disabled {
  cursor: default;
  opacity: 0.35;
}
.notification-filters {
  display: flex;
  gap: 4px;
  padding: 0 4px 8px;
  border-bottom: 1px solid var(--border-color);
}
.notification-filters button {
  height: 25px;
  padding: 0 9px;
  border: 1px solid transparent;
  border-radius: 5px;
  background: transparent;
  color: var(--text-secondary);
  font-size: 11px;
  cursor: pointer;
}
.notification-filters button span {
  margin-left: 3px;
  color: var(--text-muted);
}
.notification-filters button.active {
  border-color: color-mix(in srgb, var(--accent) 35%, var(--border-color));
  background: color-mix(in srgb, var(--accent) 12%, var(--bg-elevated));
  color: var(--text-primary);
}
.notification-list {
  max-height: min(540px, calc(100vh - 110px));
  overflow-y: auto;
  padding: 5px 0 1px;
}
.notification-item {
  position: relative;
  display: grid;
  grid-template-columns: 30px minmax(0, 1fr);
  gap: 9px;
  padding: 10px 24px 10px 7px;
  border-bottom: 1px solid color-mix(in srgb, var(--border-color) 66%, transparent);
  cursor: default;
  transition: background 0.15s ease;
}
.notification-item:last-child {
  border-bottom: none;
}
.notification-item:hover {
  background: var(--bg-hover);
}
.notification-item.unread {
  background: color-mix(in srgb, var(--accent) 6%, transparent);
}
.notification-kind-icon {
  width: 30px;
  height: 30px;
  border-radius: 8px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--accent);
  background: color-mix(in srgb, var(--accent) 13%, var(--bg-elevated));
}
.notification-item.is-success .notification-kind-icon {
  color: var(--success);
  background: color-mix(in srgb, var(--success) 13%, var(--bg-elevated));
}
.notification-item.is-warning .notification-kind-icon,
.notification-item.is-error .notification-kind-icon {
  color: var(--warning);
  background: color-mix(in srgb, var(--warning) 13%, var(--bg-elevated));
}
.notification-item.is-error .notification-kind-icon {
  color: var(--danger);
  background: color-mix(in srgb, var(--danger) 13%, var(--bg-elevated));
}
.notification-main {
  min-width: 0;
}
.notification-item-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
}
.notification-item-title {
  min-width: 0;
  overflow: hidden;
  color: var(--text-primary);
  font-size: 12px;
  font-weight: 650;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.notification-item-head time {
  flex-shrink: 0;
  color: var(--text-muted);
  font-size: 10px;
}
.notification-message {
  display: -webkit-box;
  margin: 4px 0 0;
  overflow: hidden;
  color: var(--text-secondary);
  font-size: 11px;
  line-height: 1.5;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}
.notification-progress {
  margin-top: 7px;
}
.notification-meta {
  display: flex;
  align-items: center;
  gap: 7px;
  margin-top: 7px;
  color: var(--text-muted);
  font-size: 10px;
}
.notification-kind-label {
  padding: 1px 5px;
  border-radius: 4px;
  background: var(--bg-elevated);
  color: var(--text-secondary);
}
.notification-action {
  margin-left: auto;
  padding: 0;
  border: none;
  background: transparent;
  color: var(--accent);
  display: inline-flex;
  align-items: center;
  gap: 1px;
  font-size: 10px;
  cursor: pointer;
}
.notification-unread-dot {
  position: absolute;
  top: 15px;
  right: 9px;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--accent);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--accent) 18%, transparent);
}
.notification-remove {
  position: absolute;
  right: 5px;
  bottom: 8px;
  width: 18px;
  height: 18px;
  border-radius: 4px;
  opacity: 0;
}
.notification-item:hover .notification-remove {
  opacity: 1;
}
.notification-remove:hover {
  color: var(--danger);
  background: color-mix(in srgb, var(--danger) 10%, transparent);
}
.notification-empty {
  min-height: 170px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 7px;
  color: var(--text-secondary);
  font-size: 12px;
}
.notification-empty > .el-icon {
  font-size: 26px;
  color: var(--text-muted);
}
.notification-empty span {
  color: var(--text-muted);
  font-size: 10px;
}
:global(.notification-center-popper.el-popover) {
  padding: 8px;
  border-color: var(--border-color);
  border-radius: 9px;
  background: var(--bg-panel);
  box-shadow: var(--shadow-lg);
}
</style>
