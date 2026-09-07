<template>
  <el-dialog
    :model-value="visible"
    :title="labels.dialogTitle"
    @update:model-value="$emit('update:visible', $event)"
    width="960px"
    top="6vh"
    :close-on-click-modal="false"
    destroy-on-close
    class="data-transfer-dialog tool-form-dialog"
  >

    <el-steps :active="step" finish-status="success" simple class="dt-steps tool-wizard-steps">
      <el-step :title="text.stepSelectTarget" />
      <el-step :title="text.stepTableMapping" />
      <el-step :title="text.stepExecute" />
      <el-step :title="text.stepResult" />
    </el-steps>

    <!-- Step 0: Select target -->
    <div v-if="step === 0" class="dt-step">
      <el-form label-width="var(--tool-label-width)" size="default" @submit.prevent>
        <el-form-item :label="labels.loadConfigLabel">
          <el-select
            v-model="loadedTransferProfileId"
            :placeholder="profileSelectPlaceholder"
            class="full"
            clearable
            :disabled="currentSourceProfiles.length === 0"
            @change="onLoadTransferProfile"
          >
            <el-option v-for="p in currentSourceProfiles" :key="p.id" :label="p.name" :value="p.id" />
            <template #empty>
              <div class="profile-empty">
                <span>{{ profileEmptyText }}</span>
              </div>
            </template>
          </el-select>
        </el-form-item>
        <el-form-item :label="text.sourceDataSource">
          <el-input :model-value="sourceInfo" disabled />
        </el-form-item>
        <el-form-item :label="text.targetDataSource">
          <el-select v-model="targetDsId" filterable :placeholder="text.selectTargetDataSource" @change="onTargetDsChange">
            <el-option v-for="ds in dataSources" :key="ds.id" :label="`${ds.name} (${ds.dbType})`" :value="ds.id" />
          </el-select>
        </el-form-item>
        <el-form-item :label="text.targetDatabase">
          <el-select v-model="targetDb" filterable :placeholder="targetDbPlaceholder" :disabled="!targetDsId || targetRelationalUnsupported" :loading="loadingDbs" @change="onTargetDbChange">
            <el-option v-for="db in targetDbs" :key="db" :label="db" :value="db" />
          </el-select>
        </el-form-item>
        <el-form-item v-if="targetSchemaVisible" :label="text.targetSchema">
          <el-select
            v-model="targetSchema"
            filterable
            :placeholder="text.selectTargetSchema"
            :disabled="!targetDb"
            :loading="loadingSchemas"
            data-testid="data-transfer-target-schema"
          >
            <el-option v-for="schema in targetSchemas" :key="schema" :label="schema" :value="schema" />
          </el-select>
        </el-form-item>
        <el-alert v-if="compatibilityNotice" :type="compatibilityAlertType" :closable="false" show-icon class="dt-alert">
          {{ compatibilityNotice }}
        </el-alert>
        <el-form-item :label="labels.optionLabel">
          <el-radio-group v-model="transferMode">
            <el-radio value="both">{{ text.modeBoth }}</el-radio>
            <el-radio value="structure">{{ text.modeStructure }}</el-radio>
            <el-radio value="data">{{ text.modeData }}</el-radio>
          </el-radio-group>
        </el-form-item>
        <el-form-item :label="text.batchSize">
          <el-input-number v-model="batchSize" :min="100" :max="10000" :step="500" />
        </el-form-item>
      </el-form>
    </div>

    <!-- Step 1: Table mapping -->
    <div v-if="step === 1" class="dt-step">
      <div v-if="isMigrationMode && migrationPrecheck" class="migration-precheck" :class="`status-${migrationPrecheck.status.toLowerCase()}`">
        <div class="migration-precheck-header">
          <div>
            <div class="migration-precheck-title">{{ migrationPrecheckTitle(migrationPrecheck.status) }}</div>
            <div class="migration-precheck-summary">{{ migrationPrecheck.summary }}</div>
          </div>
          <div class="migration-precheck-tags">
            <el-tag type="success" size="small">{{ text.precheckOk }} {{ formatNumber(migrationPrecheck.okCount) }}</el-tag>
            <el-tag type="warning" size="small">{{ text.precheckWarn }} {{ formatNumber(migrationPrecheck.warnCount) }}</el-tag>
            <el-tag size="small">{{ text.precheckManual }} {{ formatNumber(migrationPrecheck.manualCount) }}</el-tag>
            <el-tag type="danger" size="small">{{ text.precheckBlocked }} {{ formatNumber(migrationPrecheck.blockedCount) }}</el-tag>
          </div>
        </div>
        <div class="migration-precheck-meta">
          {{ migrationPrecheck.sourceDbType }} → {{ migrationPrecheck.targetDbType }} ·
          {{ precheckMeta(migrationPrecheck.totalTables, migrationPrecheck.totalColumns) }}
        </div>
        <div v-if="visibleMigrationIssues.length" class="migration-issues">
          <div v-for="issue in visibleMigrationIssues" :key="`${issue.level}-${issue.code}-${issue.message}`" class="migration-issue">
            <el-tag :type="issueTagType(issue.level)" size="small">{{ precheckLevelLabel(issue.level) }}</el-tag>
            <span>{{ issue.message }}</span>
          </div>
        </div>
      </div>
      <div class="dt-toolbar">
        <el-button size="small" type="primary" @click="autoMapTables">{{ text.autoMapSameName }}</el-button>
      </div>
      <el-table :data="tableMappings" border size="small" class="dt-map-table" @selection-change="onTableSelect">
        <el-table-column type="selection" width="40" />
        <el-table-column :label="text.sourceTable" min-width="160">
          <template #default="{ row }">{{ row.sourceTableName }}</template>
        </el-table-column>
        <el-table-column label="→" width="40" align="center">
          <template #default><span>→</span></template>
        </el-table-column>
        <el-table-column :label="text.targetTableName" min-width="160">
          <template #default="{ row }">
            <el-input
              v-model="row.targetTableName"
              size="small"
              :placeholder="text.targetTableName"
              @update:model-value="onTargetTableNameChange(row)"
            />
          </template>
        </el-table-column>
        <el-table-column :label="text.status" width="100" align="center">
          <template #default="{ row }">
            <el-tag v-if="isMigrationMode && row.precheckStatus" :type="statusTagType(row.precheckStatus)" size="small">
              {{ precheckLevelLabel(row.precheckStatus) }}
            </el-tag>
            <template v-else>
              <el-tag v-if="row.exists" type="warning" size="small">{{ text.exists }}</el-tag>
              <el-tag v-else type="success" size="small">{{ text.create }}</el-tag>
            </template>
          </template>
        </el-table-column>
      </el-table>
    </div>

    <!-- Step 2: Execute -->
    <div v-if="step === 2" class="dt-step">
      <div v-if="executing" class="dt-progress">
        <el-progress :percentage="execProgress" :format="formatProgressTables" />
        <div class="dt-progress-info">{{ transferringCurrentLabel }}</div>
        <div class="dt-progress-info">{{ execRowsLabel }}: {{ formatNumber(execRows) }}</div>
        <el-alert
          v-if="pollWarning"
          class="dt-progress-alert"
          type="warning"
          :closable="false"
          show-icon
          :title="pollWarning"
        />
        <div v-else class="dt-progress-hint">{{ text.backgroundHint }}</div>
      </div>
      <div v-else class="dt-confirm">
        <p>{{ confirmTablesLabel }}</p>
        <p>{{ selectedModeLabel }}</p>
        <p v-if="compatibilityNotice" style="color: var(--el-color-warning)">{{ compatibilityNotice }}</p>
      </div>
    </div>

    <!-- Step 3: Results -->
    <div v-if="step === 3" class="dt-step">
      <el-descriptions :column="4" border size="small" class="dt-summary">
        <el-descriptions-item :label="text.resultTotalTables">{{ formatNumber(result?.totalTables) }}</el-descriptions-item>
        <el-descriptions-item :label="text.resultSuccess">{{ formatNumber(result?.successTables) }}</el-descriptions-item>
        <el-descriptions-item :label="text.resultFailed">
          <span :style="{ color: (result?.failedTables ?? 0) > 0 ? 'var(--el-color-danger)' : '' }">{{ formatNumber(result?.failedTables) }}</span>
        </el-descriptions-item>
        <el-descriptions-item :label="text.resultTotalRows">{{ formatNumber(result?.totalRowsTransferred) }}</el-descriptions-item>
      </el-descriptions>
      <el-table :data="result?.tableResults || []" border size="small" class="dt-result-table">
        <el-table-column prop="tableName" :label="text.resultTable" min-width="200" />
        <el-table-column :label="text.resultStructure" width="80" align="center">
          <template #default="{ row }">
            <el-icon v-if="row.structureCreated" color="var(--el-color-success)"><Select /></el-icon>
          </template>
        </el-table-column>
        <el-table-column :label="text.resultRows" width="100">
          <template #default="{ row }">{{ formatNumber(row.rowsTransferred) }}</template>
        </el-table-column>
        <el-table-column :label="text.resultDuration" width="100">
          <template #default="{ row }">{{ durationLabel(row.durationMs) }}</template>
        </el-table-column>
        <el-table-column :label="text.resultStatus" width="80" align="center">
          <template #default="{ row }">
            <el-icon v-if="row.success" color="var(--el-color-success)"><Select /></el-icon>
            <el-icon v-else color="var(--el-color-danger)"><CloseBold /></el-icon>
          </template>
        </el-table-column>
        <el-table-column :label="text.resultError" min-width="200">
          <template #default="{ row }">
            <span v-if="row.error" class="dt-error">{{ row.error }}</span>
          </template>
        </el-table-column>
      </el-table>
    </div>

    <el-collapse class="records-collapse">
      <el-collapse-item :title="text.usageRecords">
        <ToolUsageRecordList fixed-tool-type="DATA_TRANSFER" />
      </el-collapse-item>
    </el-collapse>
    <template #footer>
      <div class="dlg-footer">
        <div>
          <el-button v-if="step > 0 && step < 3" class="dlg-btn" @click="step--">{{ text.previous }}</el-button>
        </div>
        <div class="dlg-footer-right">
          <el-button v-if="step === 0" class="dlg-btn" :disabled="!canSaveProfile" @click="saveTransferProfileVisible = true">{{ labels.saveConfig }}</el-button>
          <el-button v-if="step < 2" class="dlg-btn" @click="$emit('update:visible', false)">{{ text.cancel }}</el-button>
          <el-button v-if="step === 0" type="primary" class="dlg-btn" :loading="precheckLoading" :disabled="!canNext0" @click="doPreview">{{ text.next }}</el-button>
          <el-button v-if="step === 1" type="primary" class="dlg-btn" :disabled="selectedTables.length === 0 || migrationBlocked" @click="step = 2">{{ text.next }}</el-button>
          <el-button v-if="step === 2 && executing" class="dlg-btn" @click="$emit('update:visible', false)">{{ text.runInBackground }}</el-button>
          <el-button v-if="step === 2 && !executing" type="primary" class="dlg-btn" @click="doExecute">{{ startActionLabel }}</el-button>
          <el-button v-if="step === 3" type="primary" class="dlg-btn" @click="$emit('update:visible', false)">{{ text.finish }}</el-button>
        </div>
      </div>
    </template>

    <!-- Save profile dialog -->
    <el-dialog v-model="saveTransferProfileVisible" :title="labels.profileDialogTitle" width="400px" append-to-body class="tool-form-dialog">
      <el-form label-width="80px">
        <el-form-item :label="text.profileName">
          <el-input v-model="profileName" :placeholder="labels.profileNamePlaceholder" />
        </el-form-item>
      </el-form>
      <template #footer>
        <div class="dlg-footer">
          <div></div>
          <div class="dlg-footer-right">
            <el-button class="dlg-btn" @click="saveTransferProfileVisible = false">{{ text.cancel }}</el-button>
            <el-button type="primary" class="dlg-btn" @click="doSaveTransferProfile">{{ text.save }}</el-button>
          </div>
        </div>
      </template>
    </el-dialog>
  </el-dialog>
</template>

<script lang="ts">
import { getTransferProgress, type DataTransferProgress } from '../../api/data-transfer'
import { i18n } from '../../i18n'
import { publishAppNotification } from '../../notifications/events'
import { translateOr, translateOrWith } from '../../utils/i18nText'

export const TRANSFER_POLL_INTERVAL_MS = 1000
export const TRANSFER_MAX_POLL_RETRIES = 3
export const TRANSFER_DEGRADED_POLL_INTERVAL_MS = 15_000
export const TRANSFER_MAX_DEGRADED_POLL_INTERVAL_MS = 60_000

type TransferProgressDetails = DataTransferProgress & {
  failedTables?: number
  successTables?: number
  totalRowsTransferred?: number
  totalDurationMs?: number
  tableResults?: Array<{
    tableName: string
    structureCreated: boolean
    rowsTransferred: number
    success: boolean
    error?: string
    durationMs: number
  }>
}

export interface TransferTrackingSnapshot {
  progress?: TransferProgressDetails
  consecutiveFailures: number
  pollingDegraded?: boolean
}

export interface TransferTrackingOptions {
  taskId: string
  taskTitle: string
  sourceLabel: string
  targetLabel: string
  totalTables: number
  toolId: 'data-transfer' | 'data-migration'
  onSnapshot?: (snapshot: TransferTrackingSnapshot) => void
}

interface TransferTaskTracker {
  options: TransferTrackingOptions
  listeners: Set<NonNullable<TransferTrackingOptions['onSnapshot']>>
  timer: ReturnType<typeof setTimeout> | null
  consecutiveFailures: number
  lastProgress?: TransferProgressDetails
}

const transferTaskTrackers = new Map<string, TransferTaskTracker>()

function dtText(key: string, fallback: string): string {
  return translateOr(`dataTransfer.${key}`, fallback)
}

function dtTextWith(key: string, fallback: string, named: Record<string, unknown>): string {
  return translateOrWith(`dataTransfer.${key}`, fallback, named)
}

function currentLocale(): string {
  return String(i18n.global.locale.value || 'zh-CN')
}

function formatNumber(value: unknown): string {
  const number = Number(value)
  if (!Number.isFinite(number)) return '—'
  return number.toLocaleString(currentLocale())
}

function unwrapProgress(response: unknown): TransferProgressDetails | null {
  const progress = ((response as any)?.data ?? response) as TransferProgressDetails | null
  if (!progress || typeof progress.status !== 'string' || !progress.status) return null
  return progress
}

function normalizedCount(value: unknown, fallback = 0): number {
  const number = Number(value)
  return Number.isFinite(number) && number >= 0 ? Math.floor(number) : fallback
}

function progressPercentage(completed: number, total: number): number | undefined {
  if (total <= 0) return undefined
  return Math.max(0, Math.min(100, Math.round((completed / total) * 100)))
}

function failedTableCount(progress: TransferProgressDetails): number | undefined {
  if (Number.isFinite(Number(progress.failedTables))) return normalizedCount(progress.failedTables)
  // 兼容后端现有中文消息；结构化 failedTables 缺失时仍可提取失败表数。
  const match = progress.message?.match(/(\d+)\s*个表失败/)
  return match ? normalizedCount(match[1]) : undefined
}

function isTerminalTransferStatus(status: string): boolean {
  return ['COMPLETED', 'COMPLETED_WITH_ERRORS', 'FAILED', 'CANCELED', 'CANCELLED'].includes(status)
}

function notificationBase(options: TransferTrackingOptions) {
  return {
    id: `task:transfer:${options.taskId}`,
    dedupeKey: `task:transfer:${options.taskId}`,
    kind: 'task' as const,
    action: {
      type: 'open-tool' as const,
      toolId: options.toolId,
      label: options.toolId === 'data-migration'
        ? dtText('openMigrationTool', '打开迁移工具')
        : dtText('openTransferTool', '打开传输工具'),
    },
    metadata: {
      taskId: options.taskId,
      taskType: 'TRANSFER',
      source: options.sourceLabel,
      target: options.targetLabel,
    },
  }
}

function publishTransferStarted(options: TransferTrackingOptions): void {
  publishAppNotification({
    ...notificationBase(options),
    level: 'info',
    status: 'running',
    title: dtTextWith('notificationStartedTitle', `${options.taskTitle}已开始`, { title: options.taskTitle }),
    message: dtTextWith(
      'notificationStartedMessage',
      `${options.sourceLabel} → ${options.targetLabel} · 0/${options.totalTables} 表 · 完成后会在通知中心提醒`,
      { source: options.sourceLabel, target: options.targetLabel, total: options.totalTables },
    ),
    progress: options.totalTables > 0 ? 0 : undefined,
  })
}

function publishTransferProgress(options: TransferTrackingOptions, progress: TransferProgressDetails): void {
  const completed = normalizedCount(progress.completedTables)
  const total = normalizedCount(progress.totalTables, options.totalTables)
  const percentage = progressPercentage(completed, total)
  const currentTable = progress.currentTable
    ? dtTextWith('notificationCurrentTable', ` · 当前：${progress.currentTable}`, { table: progress.currentTable })
    : ''
  const base = notificationBase(options)

  if (progress.status === 'COMPLETED') {
    const rows = normalizedCount(progress.totalRowsTransferred ?? progress.currentTableRowsTransferred)
    const formattedRows = formatNumber(rows)
    publishAppNotification({
      ...base,
      level: 'success',
      status: 'completed',
      title: dtTextWith('notificationCompletedTitle', `${options.taskTitle}已完成`, { title: options.taskTitle }),
      message: dtTextWith(
        'notificationCompletedMessage',
        `${options.sourceLabel} → ${options.targetLabel} · ${completed}/${total} 表 · ${formattedRows} 行`,
        { source: options.sourceLabel, target: options.targetLabel, completed, total, rows: formattedRows },
      ),
      progress: 100,
      metadata: { ...base.metadata, completedTables: completed, totalTables: total, totalRows: rows },
    })
    return
  }

  if (progress.status === 'COMPLETED_WITH_ERRORS') {
    const failed = failedTableCount(progress)
    const success = failed === undefined
      ? normalizedCount(progress.successTables, completed)
      : Math.max(0, total - failed)
    const counts = failed === undefined
      ? dtTextWith(
          'notificationProcessedWithFailures',
          `${completed}/${total} 表已处理，存在失败项`,
          { completed, total },
        )
      : dtTextWith(
          'notificationSuccessFailureCounts',
          `成功 ${success} 表，失败 ${failed} 表`,
          { success, failed },
        )
    publishAppNotification({
      ...base,
      level: 'warning',
      status: 'completed',
      title: dtTextWith('notificationPartialTitle', `${options.taskTitle}完成（部分失败）`, { title: options.taskTitle }),
      message: `${options.sourceLabel} → ${options.targetLabel} · ${counts}${progress.message ? ` · ${progress.message}` : ''}`,
      progress: 100,
      read: false,
      metadata: { ...base.metadata, completedTables: completed, totalTables: total, successTables: success, failedTables: failed },
    })
    return
  }

  if (progress.status === 'FAILED') {
    publishAppNotification({
      ...base,
      level: 'error',
      status: 'failed',
      title: dtTextWith('notificationFailedTitle', `${options.taskTitle}失败`, { title: options.taskTitle }),
      message: progress.message || dtTextWith(
        'notificationFailedMessage',
        `${options.sourceLabel} → ${options.targetLabel} · 执行失败`,
        { source: options.sourceLabel, target: options.targetLabel },
      ),
      progress: percentage,
      read: false,
      metadata: { ...base.metadata, completedTables: completed, totalTables: total },
    })
    return
  }

  if (progress.status === 'CANCELED' || progress.status === 'CANCELLED') {
    publishAppNotification({
      ...base,
      level: 'warning',
      status: 'canceled',
      title: dtTextWith('notificationCanceledTitle', `${options.taskTitle}已取消`, { title: options.taskTitle }),
      message: dtTextWith(
        'notificationCanceledMessage',
        `${options.sourceLabel} → ${options.targetLabel} · 已处理 ${completed}/${total} 表`,
        { source: options.sourceLabel, target: options.targetLabel, completed, total },
      ),
      progress: percentage,
      read: false,
      metadata: { ...base.metadata, completedTables: completed, totalTables: total },
    })
    return
  }

  const rows = normalizedCount(progress.currentTableRowsTransferred)
  const currentRows = rows > 0
    ? dtTextWith('notificationCurrentRows', ` · 当前表 ${formatNumber(rows)} 行`, { rows: formatNumber(rows) })
    : ''
  publishAppNotification({
    ...base,
    level: 'info',
    status: 'running',
    title: dtTextWith('notificationRunningTitle', `${options.taskTitle}进行中`, { title: options.taskTitle }),
    message: dtTextWith(
      'notificationRunningMessage',
      `${options.sourceLabel} → ${options.targetLabel} · ${completed}/${total} 表${currentTable}${currentRows}`,
      { source: options.sourceLabel, target: options.targetLabel, completed, total, currentTable, currentRows },
    ),
    progress: percentage,
    metadata: { ...base.metadata, completedTables: completed, totalTables: total, currentTable: progress.currentTable || null },
  })
}

function notifyTrackerListeners(tracker: TransferTaskTracker, snapshot: TransferTrackingSnapshot): void {
  tracker.listeners.forEach(listener => listener(snapshot))
}

function finishTracker(tracker: TransferTaskTracker): void {
  if (tracker.timer) clearTimeout(tracker.timer)
  tracker.timer = null
  transferTaskTrackers.delete(tracker.options.taskId)
}

function scheduleTrackerPoll(tracker: TransferTaskTracker, delay = TRANSFER_POLL_INTERVAL_MS): void {
  if (transferTaskTrackers.get(tracker.options.taskId) !== tracker) return
  if (tracker.timer) clearTimeout(tracker.timer)
  tracker.timer = setTimeout(() => {
    tracker.timer = null
    void pollTransferTask(tracker)
  }, delay)
}

async function pollTransferTask(tracker: TransferTaskTracker): Promise<void> {
  if (transferTaskTrackers.get(tracker.options.taskId) !== tracker) return
  try {
    const progress = unwrapProgress(await getTransferProgress(tracker.options.taskId, { silent: true }))
    if (!progress) throw new Error(dtText('emptyProgress', '任务进度为空'))
    tracker.consecutiveFailures = 0
    tracker.lastProgress = progress
    publishTransferProgress(tracker.options, progress)
    notifyTrackerListeners(tracker, { progress, consecutiveFailures: 0 })
    if (isTerminalTransferStatus(progress.status)) {
      finishTracker(tracker)
      return
    }
    scheduleTrackerPoll(tracker)
  } catch {
    tracker.consecutiveFailures += 1
    const pollingDegraded = tracker.consecutiveFailures > TRANSFER_MAX_POLL_RETRIES
    notifyTrackerListeners(tracker, {
      progress: tracker.lastProgress,
      consecutiveFailures: tracker.consecutiveFailures,
      pollingDegraded,
    })
    if (tracker.consecutiveFailures === TRANSFER_MAX_POLL_RETRIES + 1) {
      const base = notificationBase(tracker.options)
      publishAppNotification({
        ...base,
        level: 'warning',
        status: 'running',
        title: dtTextWith(
          'notificationPollDegradedTitle',
          `${tracker.options.taskTitle}进度获取已降频`,
          { title: tracker.options.taskTitle },
        ),
        message: dtTextWith(
          'notificationPollDegradedMessage',
          `连续 ${tracker.consecutiveFailures} 次无法获取进度，任务仍可能在后台执行；系统会继续低频重试，网络恢复后自动更新结果。`,
          { failures: tracker.consecutiveFailures },
        ),
        read: false,
      })
    }
    if (pollingDegraded) {
      const degradedRetryLevel = Math.min(2, tracker.consecutiveFailures - TRANSFER_MAX_POLL_RETRIES - 1)
      const degradedDelay = Math.min(
        TRANSFER_MAX_DEGRADED_POLL_INTERVAL_MS,
        TRANSFER_DEGRADED_POLL_INTERVAL_MS * (2 ** degradedRetryLevel),
      )
      scheduleTrackerPoll(tracker, degradedDelay)
      return
    }
    scheduleTrackerPoll(tracker, TRANSFER_POLL_INTERVAL_MS * tracker.consecutiveFailures)
  }
}

export function startTransferTaskTracking(options: TransferTrackingOptions): () => void {
  const existing = transferTaskTrackers.get(options.taskId)
  if (existing) {
    if (options.onSnapshot) existing.listeners.add(options.onSnapshot)
    if (existing.lastProgress && options.onSnapshot) {
      options.onSnapshot({ progress: existing.lastProgress, consecutiveFailures: existing.consecutiveFailures })
    }
    return () => {
      if (options.onSnapshot) existing.listeners.delete(options.onSnapshot)
    }
  }

  const tracker: TransferTaskTracker = {
    options,
    listeners: new Set(options.onSnapshot ? [options.onSnapshot] : []),
    timer: null,
    consecutiveFailures: 0,
  }
  transferTaskTrackers.set(options.taskId, tracker)
  publishTransferStarted(options)
  scheduleTrackerPoll(tracker)

  return () => {
    if (options.onSnapshot) tracker.listeners.delete(options.onSnapshot)
  }
}
</script>
<script setup lang="ts">
import { ref, computed, watch, onUnmounted } from 'vue'
import { ElMessage } from 'element-plus'
import { Select, CloseBold } from '@element-plus/icons-vue'
import type { DataSource } from '../../api/datasource'
import { getDataSourceList } from '../../api/datasource'
import { getDatabases, getSchemas, getTables } from '../../api/metadata'
import { executeTransfer, precheckMigration, type DataMigrationPrecheck, type TableTransferConfigDTO, type DataTransferResult } from '../../api/data-transfer'
import { listTransferProfiles, saveTransferProfile, type DataTransferProfileVO } from '../../api/profile'
import { isRelationalToolUnsupportedDbType } from '../../utils/dbTypeGuards'
import ToolUsageRecordList from '../tools/ToolUsageRecordList.vue'

const props = defineProps<{
  visible: boolean
  connectionId: number
  database: string
  schemaName?: string
  dbType: string
  mode?: 'transfer' | 'migration'
}>()

defineEmits<{ 'update:visible': [val: boolean] }>()

const step = ref(0)
const targetDsId = ref<number | null>(null)
const targetDb = ref('')
const transferMode = ref<'both' | 'structure' | 'data'>('both')
const batchSize = ref(1000)
const executing = ref(false)
const loadingDbs = ref(false)
const loadingSchemas = ref(false)
const precheckLoading = ref(false)

const dataSources = ref<DataSource[]>([])
const targetDbs = ref<string[]>([])
const targetSchema = ref('')
const targetSchemas = ref<string[]>([])
let schemaLoadGeneration = 0
/**
 * 预览时拉到的目标库已有表名（小写）。留着是为了在用户改写目标表名后
 * 重新判断该表存不存在 —— exists 决定 createTargetTable，判错就会
 * 「该建表时不建」或「该插入时重复建表」，两个方向都会让传输直接失败。
 */
const targetExistingTables = ref<Set<string>>(new Set())
const tableMappings = ref<Array<{ sourceTableName: string; targetTableName: string; exists: boolean; selected: boolean; precheckStatus?: string }>>([])
const selectedTables = ref<typeof tableMappings.value>([])
const result = ref<DataTransferResult | null>(null)
const migrationPrecheck = ref<DataMigrationPrecheck | null>(null)
const transferProfiles = ref<DataTransferProfileVO[]>([])
const loadedTransferProfileId = ref<number | null>(null)
const saveTransferProfileVisible = ref(false)
const profileName = ref('')

// Execute progress
const execProgress = ref(0)
const execCompleted = ref(0)
const execTotal = ref(0)
const execCurrentTable = ref('')
const execRows = ref(0)
const execRowsAreTotal = ref(false)
const pollWarning = ref('')
let unsubscribePoll: (() => void) | null = null
const UNSUPPORTED_MIGRATION_DB_TYPES = new Set(['MONGODB', 'MONGODBNATIVE', 'MONGODB_NATIVE', 'REDIS', 'KAFKA', 'ELASTICSEARCH'])

function cleanupPoll() {
  if (unsubscribePoll) {
    unsubscribePoll()
    unsubscribePoll = null
  }
}

onUnmounted(() => {
  cleanupPoll()
})

const text = computed(() => ({
  stepSelectTarget: dtText('stepSelectTarget', '选择目标'),
  stepTableMapping: dtText('stepTableMapping', '表映射'),
  stepExecute: dtText('stepExecute', '执行'),
  stepResult: dtText('stepResult', '结果'),
  sourceDataSource: dtText('sourceDataSource', '源数据源'),
  targetDataSource: dtText('targetDataSource', '目标数据源'),
  selectTargetDataSource: dtText('selectTargetDataSource', '选择目标数据源'),
  targetDatabase: dtText('targetDatabase', '目标数据库'),
  targetSchema: dtText('targetSchema', '目标 Schema'),
  selectTargetSchema: dtText('selectTargetSchema', '选择目标 Schema'),
  modeBoth: dtText('modeBoth', '结构 + 数据'),
  modeStructure: dtText('modeStructure', '仅结构'),
  modeData: dtText('modeData', '仅数据'),
  batchSize: dtText('batchSize', '批量大小'),
  precheckOk: dtText('precheckOk', 'OK'),
  precheckWarn: dtText('precheckWarn', 'WARN'),
  precheckManual: dtText('precheckManual', 'MANUAL'),
  precheckBlocked: dtText('precheckBlocked', 'BLOCKED'),
  autoMapSameName: dtText('autoMapSameName', '自动映射同名表'),
  sourceTable: dtText('sourceTable', '源表'),
  targetTableName: dtText('targetTableName', '目标表名'),
  status: dtText('status', '状态'),
  exists: dtText('exists', '已存在'),
  create: dtText('create', '新建'),
  backgroundHint: dtText('backgroundHint', '任务已在后台执行，关闭窗口不会取消，完成后会在通知中心提醒。'),
  resultTotalTables: dtText('resultTotalTables', '总表数'),
  resultSuccess: dtText('resultSuccess', '成功'),
  resultFailed: dtText('resultFailed', '失败'),
  resultTotalRows: dtText('resultTotalRows', '总行数'),
  resultTable: dtText('resultTable', '表'),
  resultStructure: dtText('resultStructure', '结构'),
  resultRows: dtText('resultRows', '行数'),
  resultDuration: dtText('resultDuration', '耗时'),
  resultStatus: dtText('resultStatus', '状态'),
  resultError: dtText('resultError', '错误'),
  usageRecords: dtText('usageRecords', '使用记录'),
  previous: dtText('previous', '上一步'),
  cancel: dtText('cancel', '取消'),
  next: dtText('next', '下一步'),
  runInBackground: dtText('runInBackground', '后台运行'),
  finish: dtText('finish', '完成'),
  profileName: dtText('profileName', '配置名称'),
  save: dtText('save', '保存'),
}))
const sourceDbType = computed(() => props.dbType)
const targetDbType = computed(() => dataSources.value.find(d => d.id === targetDsId.value)?.dbType || '')
const targetSchemaRequired = computed(() => [
  'POSTGRESQL', 'GREENPLUM', 'OPENGAUSS', 'GAUSSDB', 'KINGBASE', 'KINGBASE_ES', 'SUNDB',
  'COCKROACHDB', 'REDSHIFT', 'CLOUDBERRY', 'KWDB', 'YUGABYTEDB', 'ALLOYDB', 'HIGHGO',
  'VASTBASE', 'TIMESCALEDB', 'EDB', 'NEON', 'SUPABASE', 'RISINGWAVE', 'MATERIALIZE',
  'CRATEDB', 'AURORA_POSTGRESQL',
].includes(normalizeDbType(targetDbType.value)))
const targetSchemaVisible = computed(() => targetDb.value !== '' && (targetSchemaRequired.value || targetSchemas.value.length > 0))
const crossDbType = computed(() => sourceDbType.value !== targetDbType.value && targetDbType.value !== '')
const isMigrationMode = computed(() => props.mode === 'migration')
const sourceRelationalUnsupported = computed(() => isRelationalToolUnsupportedDbType(sourceDbType.value))
const targetRelationalUnsupported = computed(() => isRelationalToolUnsupportedDbType(targetDbType.value))
const migrationSourceUnsupported = computed(() => isMigrationMode.value && isUnsupportedMigrationDbType(sourceDbType.value))
const migrationTargetUnsupported = computed(() => isMigrationMode.value && isUnsupportedMigrationDbType(targetDbType.value))
const labels = computed(() => {
  if (isMigrationMode.value) {
    return {
      dialogTitle: dtText('migrationTitle', '数据迁移'),
      optionLabel: dtText('migrationOptions', '迁移选项'),
      loadConfigLabel: dtText('savedProfiles', '已保存配置'),
      saveConfig: dtText('saveMigrationProfile', '保存迁移配置'),
      profileDialogTitle: dtText('saveMigrationProfile', '保存迁移配置'),
      profileNamePlaceholder: dtText('migrationProfileNamePlaceholder', '输入迁移配置名称'),
      actionVerb: dtText('migrationVerb', '迁移'),
    }
  }
  return {
    dialogTitle: dtText('transferTitle', '数据传输'),
    optionLabel: dtText('transferOptions', '传输选项'),
    loadConfigLabel: dtText('savedProfiles', '已保存配置'),
    saveConfig: dtText('saveTransferProfile', '保存传输配置'),
    profileDialogTitle: dtText('saveTransferProfile', '保存传输配置'),
    profileNamePlaceholder: dtText('transferProfileNamePlaceholder', '输入传输配置名称'),
    actionVerb: dtText('transferVerb', '传输'),
  }
})
function relationalToolUnsupportedMessage(dbType?: string): string {
  const type = String(dbType || '')
  return dtTextWith(
    'relationalToolUnsupported',
    `${type} 不支持关系型数据库工具，请使用对应的 NoSQL/Kafka 专用能力。`,
    { dbType: type },
  )
}
const compatibilityNotice = computed(() => {
  if (migrationSourceUnsupported.value) {
    return dtTextWith(
      'sourceMigrationUnsupported',
      `源数据源为 ${sourceDbType.value}，当前数据迁移仅支持关系型数据库之间迁移。`,
      { dbType: sourceDbType.value },
    )
  }
  if (migrationTargetUnsupported.value) {
    return dtTextWith(
      'targetMigrationUnsupported',
      `目标数据源为 ${targetDbType.value}，当前数据迁移仅支持关系型数据库之间迁移，Kafka/Redis/MongoDB 等请使用专门迁移方案。`,
      { dbType: targetDbType.value },
    )
  }
  if (sourceRelationalUnsupported.value) return relationalToolUnsupportedMessage(sourceDbType.value)
  if (targetRelationalUnsupported.value) return relationalToolUnsupportedMessage(targetDbType.value)
  if (!crossDbType.value) return ''
  if (isMigrationMode.value) {
    return dtTextWith(
      'heterogeneousMigrationNotice',
      `源(${sourceDbType.value})与目标(${targetDbType.value})数据库类型不同，将按异构迁移进行类型映射；请在执行前确认字段类型与建表结果。`,
      { source: sourceDbType.value, target: targetDbType.value },
    )
  }
  return dtTextWith(
    'crossTypeTransferNotice',
    `源(${sourceDbType.value})与目标(${targetDbType.value})数据库类型不同；如需完整异构迁移评估，建议使用数据迁移入口。`,
    { source: sourceDbType.value, target: targetDbType.value },
  )
})
const compatibilityAlertType = computed(() => (sourceRelationalUnsupported.value || targetRelationalUnsupported.value) ? 'error' : 'warning')
const migrationBlocked = computed(() => isMigrationMode.value && Boolean(migrationPrecheck.value?.blocked))
const visibleMigrationIssues = computed(() => {
  if (!migrationPrecheck.value?.issues?.length) return []
  return migrationPrecheck.value.issues.slice(0, 8)
})
const sourceInfo = computed(() => {
  const ds = dataSources.value.find(d => d.id === props.connectionId)
  return ds ? `${ds.name} / ${props.database}` : `${props.connectionId} / ${props.database}`
})
const targetDbPlaceholder = computed(() => targetRelationalUnsupported.value
  ? dtText('relationalToolUnsupportedTarget', '当前目标类型不支持关系型工具')
  : dtText('selectTargetDatabase', '选择目标数据库'))
const canNext0 = computed(() => targetDsId.value != null && targetDb.value !== '' && (!targetSchemaRequired.value || targetSchema.value !== '') && !sourceRelationalUnsupported.value && !targetRelationalUnsupported.value)
const canSaveProfile = computed(() => canNext0.value)
const currentSourceProfiles = computed(() => transferProfiles.value.filter(p => {
  if (Number(p.sourceDatasourceId) !== Number(props.connectionId)) return false
  if (!p.sourceDatabase || !props.database) return true
  return p.sourceDatabase === props.database
}))
const profileSelectPlaceholder = computed(() => currentSourceProfiles.value.length === 0
  ? dtTextWith('noSavedProfile', `暂无已保存${labels.value.actionVerb}配置`, { verb: labels.value.actionVerb })
  : dtTextWith('selectSavedProfile', `选择已保存${labels.value.actionVerb}配置`, { verb: labels.value.actionVerb }))
const profileEmptyText = computed(() => dtTextWith(
  'sourceHasNoSavedProfile',
  `当前源暂无已保存${labels.value.actionVerb}配置`,
  { verb: labels.value.actionVerb },
))
const execRowsLabel = computed(() => execRowsAreTotal.value
  ? dtText('totalRowsTransferred', '总传输行数')
  : dtText('currentRowsTransferred', '当前表已传输行数'))
const transferringCurrentLabel = computed(() => dtTextWith(
  'transferringCurrent',
  `正在传输: ${execCurrentTable.value}`,
  { table: execCurrentTable.value },
))
const confirmTablesLabel = computed(() => dtTextWith(
  'confirmTables',
  `即将${labels.value.actionVerb} ${selectedTables.value.length} 张表`,
  { verb: labels.value.actionVerb, count: selectedTables.value.length },
))
const selectedModeLabel = computed(() => {
  const mode = transferMode.value === 'both'
    ? text.value.modeBoth
    : transferMode.value === 'structure' ? text.value.modeStructure : text.value.modeData
  return dtTextWith('modeLabel', `模式: ${mode}`, { mode })
})
const startActionLabel = computed(() => dtTextWith(
  'startAction',
  `开始${labels.value.actionVerb}`,
  { verb: labels.value.actionVerb },
))

function migrationPrecheckTitle(status: string): string {
  return dtTextWith('migrationPrecheck', `迁移预检：${precheckLevelLabel(status)}`, { status: precheckLevelLabel(status) })
}

function precheckMeta(tables: number, columns: number): string {
  return dtTextWith(
    'precheckMeta',
    `${formatNumber(tables)} 张表 · ${formatNumber(columns)} 个字段`,
    { tables: formatNumber(tables), columns: formatNumber(columns) },
  )
}

function precheckLevelLabel(status: string): string {
  if (status === 'BLOCKED') return dtText('statusBlocked', '存在阻断项')
  if (status === 'MANUAL') return dtText('statusManual', '需要人工确认')
  if (status === 'WARN') return dtText('statusWarn', '存在兼容性提示')
  return dtText('statusOk', '通过')
}

function formatProgressTables(): string {
  return dtTextWith(
    'progressTables',
    `${formatNumber(execCompleted.value)}/${formatNumber(execTotal.value)} 表`,
    { completed: formatNumber(execCompleted.value), total: formatNumber(execTotal.value) },
  )
}

function durationLabel(duration: unknown): string {
  const formatted = formatNumber(duration)
  return dtTextWith('durationMs', `${formatted}ms`, { duration: formatted })
}

watch(() => props.visible, async (v) => {
  if (!v) {
    cleanupPoll()
    return
  }
  step.value = 0
  targetDsId.value = null
  targetDb.value = ''
  targetSchema.value = ''
  targetSchemas.value = []
  tableMappings.value = []
  targetExistingTables.value = new Set()
  result.value = null
  migrationPrecheck.value = null
  loadedTransferProfileId.value = null
  profileName.value = ''
  try {
    const res = await getDataSourceList()
    dataSources.value = (res as any)?.data ?? res ?? []
  } catch { dataSources.value = [] }
  try {
    const res = await listTransferProfiles()
    transferProfiles.value = (res as any)?.data ?? res ?? []
  } catch { transferProfiles.value = [] }
})

async function onTargetDsChange(dsId: number) {
  targetDb.value = ''
  targetDbs.value = []
  targetSchema.value = ''
  targetSchemas.value = []
  migrationPrecheck.value = null
  const ds = dataSources.value.find(item => item.id === dsId)
  if (isRelationalToolUnsupportedDbType(ds?.dbType)) {
    ElMessage.warning(relationalToolUnsupportedMessage(ds?.dbType))
    loadingDbs.value = false
    return
  }
  loadingDbs.value = true
  try {
    const res = await getDatabases(dsId)
    targetDbs.value = (res as any)?.data ?? res ?? []
  } catch { targetDbs.value = [] }
  loadingDbs.value = false
}

async function onTargetDbChange() {
  const generation = ++schemaLoadGeneration
  targetSchema.value = ''
  targetSchemas.value = []
  migrationPrecheck.value = null
  if (!targetDsId.value || !targetDb.value || !targetSchemaRequired.value) return
  loadingSchemas.value = true
  try {
    const res = await getSchemas(targetDsId.value, targetDb.value)
    if (generation !== schemaLoadGeneration) return
    const schemas = (res as any)?.data ?? res ?? []
    targetSchemas.value = Array.isArray(schemas) ? schemas.filter(Boolean) : []
    if (props.schemaName && targetSchemas.value.includes(props.schemaName)) {
      targetSchema.value = props.schemaName
    } else if (targetSchemas.value.length === 1) {
      targetSchema.value = targetSchemas.value[0]
    }
  } catch { targetSchemas.value = [] }
  finally {
    if (generation === schemaLoadGeneration) loadingSchemas.value = false
  }
}

async function onLoadTransferProfile(id: number | null) {
  if (!id) return
  const p = currentSourceProfiles.value.find(t => t.id === id)
  if (!p) return
  targetDsId.value = p.targetDatasourceId
  await onTargetDsChange(p.targetDatasourceId)
  targetDb.value = p.targetDatabase || ''
  await onTargetDbChange()
  targetSchema.value = p.targetSchemaName || targetSchema.value
  if (p.transferStructure !== undefined && p.transferData !== undefined) {
    if (p.transferStructure && p.transferData) transferMode.value = 'both'
    else if (p.transferStructure) transferMode.value = 'structure'
    else transferMode.value = 'data'
  }
  if (p.batchSize) batchSize.value = p.batchSize
}

async function doSaveTransferProfile() {
  if (!canSaveProfile.value) {
    ElMessage.warning(dtText('selectUsableTargetFirst', '请先选择可用的目标数据源和目标数据库'))
    return
  }
  if (!profileName.value.trim()) {
    ElMessage.warning(dtText('enterProfileName', '请输入配置名称'))
    return
  }
  try {
    await saveTransferProfile({
      name: profileName.value.trim(),
      sourceDatasourceId: props.connectionId,
      sourceDatabase: props.database,
      sourceSchemaName: props.schemaName,
      targetDatasourceId: targetDsId.value!,
      targetDatabase: targetDb.value,
      targetSchemaName: targetSchema.value || undefined,
      transferStructure: transferMode.value !== 'data',
      transferData: transferMode.value !== 'structure',
      batchSize: batchSize.value,
    })
    ElMessage.success(dtText('profileSaved', '配置已保存'))
    saveTransferProfileVisible.value = false
    profileName.value = ''
    const res = await listTransferProfiles()
    transferProfiles.value = (res as any)?.data ?? res ?? []
  } catch (e: any) {
    const message = String(e?.message || e)
    ElMessage.error(dtTextWith('saveFailed', `保存失败: ${message}`, { message }))
  }
}

async function doPreview() {
  if (precheckLoading.value) return
  if (sourceRelationalUnsupported.value) {
    ElMessage.warning(relationalToolUnsupportedMessage(sourceDbType.value))
    return
  }
  if (targetRelationalUnsupported.value) {
    ElMessage.warning(relationalToolUnsupportedMessage(targetDbType.value))
    return
  }
  precheckLoading.value = true
  try {
    // Get source tables
    const res = await getTables(props.connectionId, props.database, props.schemaName)
    const sourceTables: string[] = (res as any)?.data ?? res ?? []
    // Get target tables in the explicitly selected target schema.
    const tgtRes = await getTables(targetDsId.value!, targetDb.value, targetSchema.value || undefined)
    const tgtTables: string[] = Array.from(new Set<string>((tgtRes as any)?.data ?? tgtRes ?? []))
    // 大小写不敏感地记下目标库现有表：Oracle 元数据回传大写，
    // 用户手输的目标表名往往是小写，逐字比会把"已存在"判成"新建"。
    targetExistingTables.value = new Set(tgtTables.map(t => t.toLowerCase()))
    tableMappings.value = sourceTables.map(t => ({
      sourceTableName: t,
      targetTableName: t,
      exists: targetExistingTables.value.has(t.toLowerCase()),
      selected: false,
    }))
    if (isMigrationMode.value) {
      await runMigrationPrecheck()
    }
    step.value = 1
  } catch (e: any) {
    if (isMigrationMode.value) {
      try {
        const precheck = await runMigrationPrecheck([])
        if (precheck.blocked) {
          tableMappings.value = []
          step.value = 1
          return
        }
      } catch {
        // Fall through to the original load error below.
      }
    }
    ElMessage.error(e?.message || dtText('loadTablesFailed', '加载表列表失败'))
  } finally {
    precheckLoading.value = false
  }
}

function normalizeDbType(dbType?: string) {
  return String(dbType || '').trim().toUpperCase().replace(/[\s-]+/g, '_')
}

function isUnsupportedMigrationDbType(dbType?: string) {
  return UNSUPPORTED_MIGRATION_DB_TYPES.has(normalizeDbType(dbType))
}

async function runMigrationPrecheck(configsOverride?: TableTransferConfigDTO[]) {
  const configs: TableTransferConfigDTO[] = configsOverride ?? tableMappings.value.map(m => ({
    sourceTableName: m.sourceTableName,
    targetTableName: m.targetTableName,
    createTargetTable: !m.exists,
  }))
  const res = await precheckMigration({
    sourceDataSourceId: props.connectionId,
    sourceDatabaseName: props.database,
    sourceSchemaName: props.schemaName,
    targetDataSourceId: targetDsId.value!,
    targetDatabaseName: targetDb.value,
    targetSchemaName: targetSchema.value || undefined,
    tables: configs,
    transferStructure: transferMode.value !== 'data',
    transferData: transferMode.value !== 'structure',
    batchSize: batchSize.value,
    stopOnError: true,
  })
  const precheck = ((res as any)?.data ?? res) as DataMigrationPrecheck
  migrationPrecheck.value = precheck
  const statusByTable = new Map((precheck.tables || []).map(t => [t.sourceTableName, t.status]))
  tableMappings.value = tableMappings.value.map(m => ({
    ...m,
    precheckStatus: statusByTable.get(m.sourceTableName) || precheck.status,
  }))
  if (precheck.blocked) {
    ElMessage.warning(dtText('precheckBlockedWarning', '迁移预检存在阻断项，请处理后再继续'))
  }
  return precheck
}

/**
 * 目标表名被改写后重算 exists。
 *
 * exists 原先只在 doPreview 里按「目标表名 == 源表名」算一次，改名之后不再更新，
 * 于是 createTargetTable = !exists 用的是旧判断：同库传输时源表必然存在，
 * exists 恒为 true，改成一个不存在的目标表名后仍然按「不建表」发请求，
 * 传输在 INSERT 阶段直接失败；反过来改成一个已存在的表又会重复 CREATE。
 */
function onTargetTableNameChange(row: typeof tableMappings.value[number]) {
  const name = (row.targetTableName || '').trim().toLowerCase()
  row.exists = name !== '' && targetExistingTables.value.has(name)
}

function onTableSelect(rows: typeof tableMappings.value) {
  selectedTables.value = rows
}

function autoMapTables() {
  // Already auto-mapped (same names). Just select all.
  tableMappings.value.forEach(m => m.selected = true)
  selectedTables.value = [...tableMappings.value]
}

function statusTagType(status: string) {
  if (status === 'BLOCKED') return 'danger'
  if (status === 'MANUAL' || status === 'WARN') return 'warning'
  return 'success'
}

function issueTagType(level: string) {
  if (level === 'BLOCKED') return 'danger'
  if (level === 'WARN' || level === 'MANUAL') return 'warning'
  return 'info'
}

async function doExecute() {
  const configs: TableTransferConfigDTO[] = selectedTables.value.map(m => ({
    sourceTableName: m.sourceTableName,
    targetTableName: m.targetTableName,
    createTargetTable: !m.exists,
  }))

  executing.value = true
  execTotal.value = configs.length
  execCompleted.value = 0
  execProgress.value = 0
  execCurrentTable.value = dtText('preparing', '准备中...')
  execRows.value = 0
  execRowsAreTotal.value = false
  pollWarning.value = ''

  let taskId = ''
  try {
    const res = await executeTransfer({
      sourceDataSourceId: props.connectionId,
      sourceDatabaseName: props.database,
      sourceSchemaName: props.schemaName,
      targetDataSourceId: targetDsId.value!,
      targetDatabaseName: targetDb.value,
      targetSchemaName: targetSchema.value || undefined,
      tables: configs,
      transferStructure: transferMode.value !== 'data',
      transferData: transferMode.value !== 'structure',
      batchSize: batchSize.value,
      stopOnError: true,
    })
    const data = (res as any)?.data ?? res
    taskId = data?.taskId
    if (!taskId) {
      // Fallback: sync mode result
      result.value = data
      if (result.value) {
        execCompleted.value = result.value.totalTables
        execRows.value = result.value.totalRowsTransferred
        execProgress.value = 100
        execCurrentTable.value = dtText('transferComplete', '传输完成')
        execRowsAreTotal.value = true
      }
      step.value = 3
      executing.value = false
      return
    }
  } catch (e: any) {
    ElMessage.error(e?.message || dtText('transferFailed', '传输失败'))
    executing.value = false
    return
  }

  cleanupPoll()
  const targetDataSource = dataSources.value.find(item => item.id === targetDsId.value)
  const sourceLabel = sourceInfo.value
  const targetLabel = `${targetDataSource?.name || targetDsId.value} / ${targetDb.value}`
  unsubscribePoll = startTransferTaskTracking({
    taskId,
    taskTitle: labels.value.dialogTitle,
    sourceLabel,
    targetLabel,
    totalTables: configs.length,
    toolId: isMigrationMode.value ? 'data-migration' : 'data-transfer',
    onSnapshot: ({ progress, consecutiveFailures, pollingDegraded }) => {
      if (consecutiveFailures > 0) {
        pollWarning.value = pollingDegraded
          ? dtText('pollDegraded', '网络持续不可用，已转为低频重试（最长每 60 秒）；可关闭窗口，恢复后会继续通知。')
          : dtTextWith(
              'pollRetrying',
              `网络暂时不可用，正在重试获取进度（${consecutiveFailures}/${TRANSFER_MAX_POLL_RETRIES}）…`,
              { failures: consecutiveFailures, max: TRANSFER_MAX_POLL_RETRIES },
            )
      } else {
        pollWarning.value = ''
      }
      if (!progress) return

      execCompleted.value = normalizedCount(progress.completedTables)
      execTotal.value = normalizedCount(progress.totalTables, configs.length)
      execProgress.value = progressPercentage(execCompleted.value, execTotal.value) ?? 0
      execCurrentTable.value = progress.currentTable || (isTerminalTransferStatus(progress.status)
        ? dtText('processingFinished', '处理结束')
        : dtText('transferring', '传输中...'))
      execRows.value = normalizedCount(progress.totalRowsTransferred ?? progress.currentTableRowsTransferred)
      execRowsAreTotal.value = isTerminalTransferStatus(progress.status)

      if (progress.status === 'COMPLETED' || progress.status === 'COMPLETED_WITH_ERRORS') {
        cleanupPoll()
        const failed = failedTableCount(progress) ?? 0
        const success = progress.status === 'COMPLETED'
          ? execTotal.value
          : Math.max(0, execTotal.value - failed)
        result.value = {
          taskId,
          totalTables: execTotal.value,
          successTables: success,
          failedTables: failed,
          totalRowsTransferred: execRows.value,
          totalDurationMs: normalizedCount(progress.totalDurationMs),
          tableResults: progress.tableResults || []
        }
        step.value = 3
        executing.value = false
        if (progress.status === 'COMPLETED_WITH_ERRORS') {
          ElMessage.warning(progress.message || dtTextWith(
            'transferCompletedWithFailures',
            `传输完成：${failed} 张表失败`,
            { failed },
          ))
        } else {
          ElMessage.success(dtText('transferComplete', '传输完成'))
        }
      } else if (progress.status === 'FAILED') {
        cleanupPoll()
        executing.value = false
        ElMessage.error(progress.message || dtText('transferFailed', '传输失败'))
      } else if (progress.status === 'CANCELED' || progress.status === 'CANCELLED') {
        cleanupPoll()
        executing.value = false
        ElMessage.warning(dtText('transferTaskCanceled', '传输任务已取消'))
      }
    },
  })
}
</script>

<style scoped>
.dt-title { font-size: 16px; font-weight: 600; }
.dt-step { min-height: 300px; }
.dt-alert { margin-bottom: 16px; }
.profile-empty {
  color: var(--el-text-color-secondary);
  font-size: 12px;
  line-height: 32px;
  text-align: center;
}
.migration-precheck {
  border: 1px solid var(--el-border-color);
  border-radius: 8px;
  padding: 12px;
  margin-bottom: 12px;
  background: var(--el-fill-color-lighter);
}
.migration-precheck.status-blocked {
  border-color: var(--el-color-danger-light-5);
  background: var(--el-color-danger-light-9);
}
.migration-precheck.status-manual,
.migration-precheck.status-warn {
  border-color: var(--el-color-warning-light-5);
  background: var(--el-color-warning-light-9);
}
.migration-precheck.status-ok {
  border-color: var(--el-color-success-light-5);
  background: var(--el-color-success-light-9);
}
.migration-precheck-header {
  display: flex;
  justify-content: space-between;
  gap: 12px;
}
.migration-precheck-title {
  font-size: 13px;
  font-weight: 600;
  margin-bottom: 4px;
}
.migration-precheck-summary,
.migration-precheck-meta {
  color: var(--el-text-color-secondary);
  font-size: 12px;
}
.migration-precheck-tags {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 6px;
}
.migration-issues {
  display: grid;
  gap: 6px;
  margin-top: 10px;
}
.migration-issue {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
}
.dt-toolbar { margin-bottom: 10px; }
.dt-map-table { width: 100%; }
.dt-progress { padding: 20px 0; }
.dt-progress-info { margin-top: 8px; color: var(--el-text-color-secondary); font-size: 13px; }
.dt-progress-hint { margin-top: 14px; color: var(--el-text-color-secondary); font-size: 12px; }
.dt-progress-alert { margin-top: 14px; }
.dt-confirm { padding: 20px 0; }
.dt-confirm p { margin: 8px 0; }
.dt-summary { margin-bottom: 16px; }
.dt-result-table { width: 100%; }
.dt-error { color: var(--el-color-danger); font-size: 12px; }
</style>
