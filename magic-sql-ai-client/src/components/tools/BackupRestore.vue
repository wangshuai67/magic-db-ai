<template>
  <div class="backup-page">
    <!-- No connection selected -->
    <div v-if="!conn" class="backup-empty">
      <p style="margin-bottom:10px">选择数据源和数据库以管理备份</p>
      <div style="display:flex;gap:8px;align-items:center">
        <el-select v-model="selectedDsId" placeholder="选择数据源" filterable size="default" style="width:220px" @change="onDsChange">
          <el-option v-for="ds in dataSources" :key="ds.id" :label="`${ds.name} (${ds.dbType})`" :value="ds.id!" />
        </el-select>
        <el-select v-model="selectedDb" placeholder="选择数据库" filterable size="default" style="width:180px" :disabled="!selectedDsId" :loading="dbLoading">
          <el-option v-for="db in dbOptions" :key="db" :label="db" :value="db" />
        </el-select>
        <el-button type="primary" size="default" :disabled="!selectedDsId || !selectedDb" @click="connectDs">连接</el-button>
      </div>
    </div>

    <!-- Connected -->
    <template v-else>
      <div class="backup-toolbar">
        <span class="conn-info">{{ conn.name }} / {{ conn.database }}</span>
        <el-button type="primary" size="small" @click="showNewForm = true">新建备份</el-button>
        <el-button size="small" @click="loadWorkspaceData">刷新</el-button>
        <el-button size="small" @click="disconnect">切换数据源</el-button>
      </div>

      <div v-if="tasks.length" class="backup-task-panel">
        <div class="backup-task-header">
          <strong>后台任务</strong>
          <span>关闭此页面不会中止任务，完成后会在右上角通知。</span>
        </div>
        <div v-for="task in tasks" :key="task.taskId" class="backup-task-item">
          <div class="backup-task-main">
            <div class="backup-task-title-row">
              <span class="backup-task-title">{{ task.title }}</span>
              <el-tag :type="taskStatusTagType(task.status)" size="small">{{ taskStatusLabel(task.status) }}</el-tag>
            </div>
            <div class="backup-task-step">{{ task.currentStep || '等待进度' }}</div>
            <el-progress
              v-if="task.progress != null"
              :percentage="task.progress"
              :status="task.status === 'COMPLETED' ? 'success' : task.status === 'FAILED' ? 'exception' : undefined"
              :stroke-width="8"
            />
            <div v-else class="backup-task-indeterminate">正在处理，当前阶段暂时无法计算百分比</div>
            <div class="backup-task-meta">
              <span v-if="task.totalUnits != null">{{ task.completedUnits || 0 }} / {{ task.totalUnits }}</span>
              <span v-else-if="task.completedUnits">已完成 {{ task.completedUnits }}</span>
              <span>耗时 {{ formatTaskElapsed(task) }}</span>
              <span v-if="task.errorMessage" class="backup-task-error">{{ task.errorMessage }}</span>
            </div>
          </div>
          <el-button
            v-if="task.cancelable && !isTaskTerminal(task.status)"
            size="small"
            :loading="task.status === 'CANCELING'"
            @click="cancelTask(task)"
          >{{ task.status === 'CANCELING' ? '正在停止' : '取消任务' }}</el-button>
        </div>
      </div>

      <el-tabs v-model="activeTab">
        <el-tab-pane label="备份列表" name="list">

      <el-table :data="backups" stripe size="small" v-loading="loading">
        <el-table-column prop="name" label="备份名称" min-width="180" />
        <el-table-column prop="backupType" label="类型" width="80">
          <template #default="{ row }">
            <el-tag size="small">{{ row.backupType === 'full' ? '全量' : row.backupType === 'schema' ? '仅结构' : '增量' }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column label="大小" width="90">
          <template #default="{ row }">{{ formatSize(row.fileSize) }}</template>
        </el-table-column>
        <el-table-column prop="tableCount" label="表数" width="70" />
        <el-table-column prop="rowCount" label="行数" width="90">
          <template #default="{ row }">{{ row.rowCount?.toLocaleString() || '—' }}</template>
        </el-table-column>
        <el-table-column prop="createTime" label="时间" width="160" />
        <el-table-column label="状态" width="80">
          <template #default="{ row }">
            <el-tag :type="row.status === 'completed' ? 'success' : row.status === 'failed' ? 'danger' : 'warning'" size="small">
              {{ row.status === 'completed' ? '完成' : row.status === 'failed' ? '失败' : row.status === 'canceled' ? '已取消' : '运行中' }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column label="操作" width="210">
          <template #default="{ row }">
                        <el-button v-if="row.status === 'completed'" link type="primary" size="small" @click="downloadBackup(row.id)">下载</el-button>
            <el-button v-if="row.status === 'completed'" link type="success" size="small" :loading="restoringId === row.id" @click="doRestore(row)">恢复</el-button>
            <el-popconfirm title="确认删除此备份？" @confirm="doDelete(row.id)">
              <template #reference>
                <el-button link type="danger" size="small">删除</el-button>
              </template>
            </el-popconfirm>
          </template>
        </el-table-column>
      </el-table>
        </el-tab-pane>
        <el-tab-pane label="使用记录" name="records">
          <ToolUsageRecordList fixed-tool-type="BACKUP" :data-source-id="conn?.id" />
        </el-tab-pane>
      </el-tabs>

      <!-- New backup form -->
      <el-dialog v-model="showNewForm" title="新建备份" width="480px" append-to-body :fullscreen="newFormFullscreen" class="tool-form-dialog">
        <template #header>
          <DialogFullscreenHeader v-model:fullscreen="newFormFullscreen" title="新建备份" />
        </template>
        <el-form label-width="90px" size="default">
          <el-form-item label="名称">
            <el-input v-model="newBackup.name" placeholder="备份名称（可选）" />
          </el-form-item>
          <el-form-item label="备份类型">
            <el-radio-group v-model="newBackup.backupType" @change="onBackupTypeChange">
              <el-radio value="full">全量备份</el-radio>
              <el-radio value="schema">仅结构</el-radio>
            </el-radio-group>
          </el-form-item>
          <el-form-item label="包含数据">
            <el-switch v-model="newBackup.includeData" />
          </el-form-item>
          <el-form-item label="包含结构">
            <el-switch v-model="newBackup.includeStructure" />
          </el-form-item>
          <el-form-item label="GZIP 压缩">
            <el-switch v-model="newBackup.compressed" />
          </el-form-item>
        </el-form>
        <template #footer>
          <div class="dlg-footer">
            <div></div>
            <div class="dlg-footer-right">
              <el-button class="dlg-btn" @click="showNewForm = false">取消</el-button>
              <el-button type="primary" class="dlg-btn" :loading="creating" @click="doCreateBackup">开始后台备份</el-button>
            </div>
          </div>
        </template>
      </el-dialog>
    </template>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { useDataSourceStore } from '../../stores/datasource'
import { getDatabases } from '../../api/metadata'
import {
  listBackups,
  createBackupTask,
  listBackupTasks,
  cancelBackupTask,
  trackBackupTask,
  deleteBackup,
  downloadBackupFile,
  type BackupRecord,
  type BackupTask,
  type BackupTaskStatus
} from '../../api/backup'
import { isRelationalToolUnsupportedDbType, relationalToolUnsupportedMessage } from '../../utils/dbTypeGuards'
import { saveBlob } from '../../utils/fileDownload'
import ToolUsageRecordList from './ToolUsageRecordList.vue'
import DialogFullscreenHeader from './DialogFullscreenHeader.vue'

const props = defineProps<{
  initialDataSourceId?: number
  initialDatabase?: string
}>()

const activeTab = ref('list')

const dsStore = useDataSourceStore()
const dataSources = computed(() => dsStore.dataSourceList)

const selectedDsId = ref<number | null>(null)
const selectedDb = ref('')
const dbOptions = ref<string[]>([])
const dbLoading = ref(false)

const conn = ref<{ id: number; name: string; dbType: string; database: string } | null>(null)
const backups = ref<BackupRecord[]>([])
const loading = ref(false)
const creating = ref(false)
const restoringId = ref<number | null>(null)
const tasks = ref<BackupTask[]>([])
const taskUnsubscribers = new Map<string, () => void>()
const now = ref(Date.now())
let elapsedTimer: ReturnType<typeof setInterval> | undefined
const showNewForm = ref(false)
const newFormFullscreen = ref(false)

const newBackup = ref({
  name: '',
  backupType: 'full',
  includeData: true,
  includeStructure: true,
  compressed: false
})

function onBackupTypeChange(type: string | number | boolean | undefined) {
  if (type === 'schema') {
    newBackup.value.includeData = false
    newBackup.value.includeStructure = true
  } else if (type === 'full') {
    newBackup.value.includeData = true
    newBackup.value.includeStructure = true
  }
}

async function onDsChange(id: number) {
  selectedDb.value = ''
  dbOptions.value = []
  if (!id) return
  const ds = dataSources.value.find(d => d.id === id)
  if (isRelationalToolUnsupportedDbType(ds?.dbType)) {
    ElMessage.warning(relationalToolUnsupportedMessage(ds?.dbType))
    return
  }
  dbLoading.value = true
  try {
    const res = await getDatabases(id)
    dbOptions.value = ((res as any)?.data ?? res as any) || []
  } catch { dbOptions.value = [] }
  dbLoading.value = false
}

function connectDs() {
  if (!selectedDsId.value || !selectedDb.value) return
  const ds = dataSources.value.find(d => d.id === selectedDsId.value)
  if (!ds) return
  if (isRelationalToolUnsupportedDbType(ds.dbType)) {
    ElMessage.warning(relationalToolUnsupportedMessage(ds.dbType))
    return
  }
  conn.value = { id: ds.id!, name: ds.name, dbType: ds.dbType, database: selectedDb.value }
  void loadWorkspaceData()
}

async function connectInitialContext() {
  if (!props.initialDataSourceId) return
  if (!dataSources.value.length) await dsStore.fetchDataSources()
  const ds = dataSources.value.find(d => d.id === props.initialDataSourceId)
  if (!ds) return
  if (isRelationalToolUnsupportedDbType(ds.dbType)) {
    ElMessage.warning(relationalToolUnsupportedMessage(ds.dbType))
    return
  }
  selectedDsId.value = ds.id!
  if (props.initialDatabase) {
    selectedDb.value = props.initialDatabase
    conn.value = { id: ds.id!, name: ds.name, dbType: ds.dbType, database: props.initialDatabase }
    await loadWorkspaceData()
  } else {
    await onDsChange(ds.id!)
  }
}

function disconnect() {
  clearTaskSubscriptions()
  conn.value = null
  backups.value = []
  tasks.value = []
}

async function loadBackups() {
  if (!conn.value) return
  loading.value = true
  try {
    const res = await listBackups(conn.value.id)
    backups.value = ((res as any)?.data ?? res as any) || []
  } catch { backups.value = [] }
  loading.value = false
}

async function loadWorkspaceData() {
  await Promise.all([loadBackups(), loadTaskHistory()])
}

async function loadTaskHistory() {
  if (!conn.value) return
  try {
    const recent = await listBackupTasks(conn.value.id, 20)
    tasks.value = recent.filter(task => task.databaseName === conn.value?.database).slice(0, 8)
    tasks.value
      .filter(task => !isTaskTerminal(task.status))
      .forEach(watchTask)
  } catch {
    // 任务历史暂时不可用不影响备份记录列表；模块级追踪器会继续重试已知任务。
  }
}

function watchTask(task: BackupTask) {
  mergeTask(task)
  if (taskUnsubscribers.has(task.taskId) || isTaskTerminal(task.status)) return
  const unsubscribe = trackBackupTask(task, updated => {
    mergeTask(updated)
    if (isTaskTerminal(updated.status)) {
      taskUnsubscribers.get(updated.taskId)?.()
      taskUnsubscribers.delete(updated.taskId)
      if (updated.taskType === 'BACKUP') void loadBackups()
    }
  })
  taskUnsubscribers.set(task.taskId, unsubscribe)
}

function mergeTask(task: BackupTask) {
  const next = tasks.value.filter(item => item.taskId !== task.taskId)
  next.unshift(task)
  tasks.value = next
    .sort((left, right) => Date.parse(right.createdAt || '') - Date.parse(left.createdAt || ''))
    .slice(0, 8)
}

function clearTaskSubscriptions() {
  taskUnsubscribers.forEach(unsubscribe => unsubscribe())
  taskUnsubscribers.clear()
}

async function doCreateBackup() {
  if (!conn.value) return
  if (isRelationalToolUnsupportedDbType(conn.value.dbType)) {
    ElMessage.warning(relationalToolUnsupportedMessage(conn.value.dbType))
    return
  }
  if (!newBackup.value.includeData && !newBackup.value.includeStructure) {
    ElMessage.warning('请至少选择“包含数据”或“包含结构”')
    return
  }
  creating.value = true
  try {
    const task = await createBackupTask({
      taskType: 'BACKUP',
      dataSourceId: conn.value.id,
      databaseName: conn.value.database,
      name: newBackup.value.name || undefined,
      backupType: newBackup.value.backupType,
      includeData: newBackup.value.includeData,
      includeStructure: newBackup.value.includeStructure,
      compressed: newBackup.value.compressed
    })
    watchTask(task)
    showNewForm.value = false
    ElMessage.success('备份已转入后台，可关闭此页面继续工作')
  } catch (e: any) {
    ElMessage.error(e?.message || '创建备份任务失败')
  } finally {
    creating.value = false
  }
}

async function doRestore(record: BackupRecord) {
  if (!conn.value || !record.id) return
  try {
    await ElMessageBox.confirm(
      `将把“${record.name}”恢复到 ${conn.value.database}。恢复会执行备份中的结构和数据 SQL，目标库可能已有同名对象，请确认已评估覆盖或冲突风险。`,
      '确认后台恢复',
      { confirmButtonText: '确认恢复', cancelButtonText: '取消', type: 'warning' }
    )
  } catch {
    return
  }
  restoringId.value = record.id
  try {
    const task = await createBackupTask({
      taskType: 'RESTORE',
      dataSourceId: conn.value.id,
      databaseName: conn.value.database,
      backupId: record.id
    })
    watchTask(task)
    ElMessage.success('恢复任务已启动，可关闭此页面继续工作')
  } catch (e: any) {
    ElMessage.error(e?.message || '创建恢复任务失败')
  } finally {
    restoringId.value = null
  }
}

async function cancelTask(task: BackupTask) {
  if (!task.cancelable || isTaskTerminal(task.status)) return
  try {
    const updated = await cancelBackupTask(task.taskId)
    mergeTask(updated)
    ElMessage.info('已请求安全停止，当前表或语句完成后会取消')
  } catch (e: any) {
    ElMessage.error(e?.message || '取消任务失败')
  }
}

function isTaskTerminal(status: BackupTaskStatus) {
  return status === 'COMPLETED' || status === 'FAILED' || status === 'CANCELED'
}

function taskStatusLabel(status: BackupTaskStatus) {
  return ({
    PENDING: '等待开始',
    RUNNING: '执行中',
    COMPLETED: '已完成',
    FAILED: '失败',
    CANCELING: '正在停止',
    CANCELED: '已取消'
  } satisfies Record<BackupTaskStatus, string>)[status]
}

function taskStatusTagType(status: BackupTaskStatus) {
  if (status === 'COMPLETED') return 'success'
  if (status === 'FAILED') return 'danger'
  if (status === 'CANCELED' || status === 'CANCELING') return 'warning'
  return 'primary'
}

function formatTaskElapsed(task: BackupTask) {
  const start = Date.parse(task.startedAt || task.createdAt || '')
  if (!Number.isFinite(start)) return '—'
  const end = task.finishedAt ? Date.parse(task.finishedAt) : now.value
  const seconds = Math.max(0, Math.floor((end - start) / 1000))
  if (seconds < 60) return `${seconds} 秒`
  const minutes = Math.floor(seconds / 60)
  const remainder = seconds % 60
  return `${minutes} 分 ${remainder} 秒`
}
async function doDelete(id: number) {
  try {
    await deleteBackup(id)
    ElMessage.success('已删除')
    await loadBackups()
  } catch (e: any) {
    ElMessage.error(e?.message || '删除失败')
  }
}

async function downloadBackup(id: number) {
  try {
    const blob = await downloadBackupFile(id)
    await saveBlob(`backup_${id}.sql`, blob)
  } catch (e: any) {
    ElMessage.error(e?.message || '下载失败')
  }
}

function formatSize(bytes?: number) {
  if (!bytes) return '—'
  if (bytes < 1024) return bytes + ' B'
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB'
  return (bytes / 1024 / 1024).toFixed(1) + ' MB'
}

onMounted(async () => {
  elapsedTimer = setInterval(() => { now.value = Date.now() }, 1000)
  await dsStore.fetchDataSources()
  await connectInitialContext()
})

onUnmounted(() => {
  if (elapsedTimer) clearInterval(elapsedTimer)
  clearTaskSubscriptions()
})
</script>

<style scoped>
.backup-page {
  height: 100%;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 10px;
  overflow: hidden;
}
.backup-empty {
  min-height: 240px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  padding: 16px;
  border: 1px dashed color-mix(in srgb, var(--border-color) 78%, transparent);
  border-radius: 8px;
  color: var(--text-secondary);
}
.backup-empty > p {
  margin: 0 !important;
  font-size: 13px;
}
.backup-empty > div {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 8px;
  width: 100%;
}
.backup-empty :deep(.el-select) {
  width: min(100%, 220px) !important;
}
.backup-toolbar {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  flex-shrink: 0;
}
.backup-task-panel {
  display: flex;
  flex-direction: column;
  gap: 8px;
  max-height: 240px;
  overflow: auto;
  padding: 10px;
  border: 1px solid var(--border-color);
  border-radius: 8px;
  background: color-mix(in srgb, var(--bg-color) 92%, var(--el-color-primary) 8%);
  flex-shrink: 0;
}
.backup-task-header,
.backup-task-title-row,
.backup-task-meta {
  display: flex;
  align-items: center;
  gap: 8px;
}
.backup-task-header {
  justify-content: space-between;
  color: var(--text-secondary);
  font-size: 12px;
}
.backup-task-header strong {
  color: var(--text-primary);
  font-size: 13px;
}
.backup-task-item {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px;
  border-radius: 6px;
  background: var(--panel-bg, var(--el-bg-color));
}
.backup-task-main {
  min-width: 0;
  flex: 1;
}
.backup-task-title-row {
  justify-content: space-between;
}
.backup-task-title {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 600;
}
.backup-task-step,
.backup-task-indeterminate,
.backup-task-meta {
  margin-top: 6px;
  color: var(--text-secondary);
  font-size: 12px;
}
.backup-task-meta {
  flex-wrap: wrap;
}
.backup-task-error {
  color: var(--el-color-danger);
  word-break: break-all;
}.backup-page :deep(.el-tabs) {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
}
.backup-page :deep(.el-tabs__content) {
  flex: 1;
  min-height: 0;
  overflow: auto;
}
.conn-info {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 13px;
  font-weight: 600;
}

@media (max-width: 720px) {
  .backup-toolbar {
    align-items: stretch;
  }
  .backup-toolbar .conn-info {
    flex-basis: 100%;
  }
  .backup-toolbar :deep(.el-button) {
    flex: 1 1 auto;
  }
}
</style>
