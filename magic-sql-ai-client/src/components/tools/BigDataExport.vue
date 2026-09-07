<template>
  <div class="big-export">
    <div class="export-head">
      <div>
        <div class="export-title">{{ translateOr('bigDataExport.title', '大数据导出') }}</div>
        <div class="export-sub">{{ translateOr('bigDataExport.subtitle', '按表或 SQL 导出大批量数据，支持分片 Excel、CSV/JSONL/INSERT SQL 与 zip 包。') }}</div>
      </div>
      <div class="export-head-actions">
        <el-tag type="info" effect="plain">{{ translateOr('bigDataExport.backgroundTask', '后台任务') }}</el-tag>
        <el-button size="small" @click="emit('openTasks')">{{ translateOr('bigDataExport.exportTasks', '导出任务') }}</el-button>
      </div>
    </div>

    <el-form label-width="110px" size="default" class="export-form" @submit.prevent>
      <div class="form-grid">
        <el-form-item :label="translateOr('bigDataExport.dataSource', '数据源')">
          <el-select v-model="form.dataSourceId" filterable :placeholder="translateOr('bigDataExport.selectDataSource', '选择数据源')" @change="onDataSourceChange">
            <el-option v-for="ds in dataSources" :key="ds.id" :label="`${ds.name} (${ds.dbType})`" :value="ds.id!" />
          </el-select>
        </el-form-item>
        <el-form-item :label="translateOr('bigDataExport.database', '数据库')">
          <el-select v-model="form.databaseName" filterable :placeholder="translateOr('bigDataExport.selectDatabase', '选择数据库')" :disabled="!form.dataSourceId" :loading="dbLoading" @change="onDatabaseChange">
            <el-option v-for="db in dbOptions" :key="db" :label="db" :value="db" />
          </el-select>
        </el-form-item>
        <el-form-item :label="translateOr('bigDataExport.schema', 'Schema')">
          <el-select v-model="form.schemaName" filterable clearable :placeholder="translateOr('bigDataExport.optional', '可选')" :disabled="!form.databaseName" :loading="schemaLoading" @change="loadTables">
            <el-option v-for="schema in schemaOptions" :key="schema" :label="schema" :value="schema" />
          </el-select>
        </el-form-item>
        <el-form-item :label="translateOr('bigDataExport.source', '来源')">
          <el-radio-group v-model="form.sourceType" @change="loadTables">
            <el-radio-button label="TABLE">{{ translateOr('bigDataExport.sourceTable', '表') }}</el-radio-button>
            <el-radio-button label="SQL">{{ translateOr('bigDataExport.sourceSql', 'SQL') }}</el-radio-button>
          </el-radio-group>
        </el-form-item>
        <el-form-item :label="translateOr('bigDataExport.exportMode', '导出方式')">
          <el-radio-group v-model="form.exportMode">
            <el-radio-button label="SYNC">{{ translateOr('bigDataExport.syncExport', '同步导出') }}</el-radio-button>
            <el-radio-button label="ASYNC">{{ translateOr('bigDataExport.asyncExport', '异步导出') }}</el-radio-button>
          </el-radio-group>
        </el-form-item>
      </div>

      <el-form-item v-if="form.sourceType === 'TABLE'" :label="translateOr('bigDataExport.table', '表')">
        <el-select v-model="form.tableName" filterable :placeholder="translateOr('bigDataExport.selectTable', '选择表')" :disabled="!form.databaseName" :loading="tableLoading" class="full">
          <el-option v-for="table in tableOptions" :key="table" :label="table" :value="table" />
        </el-select>
      </el-form-item>
      <el-form-item v-else :label="translateOr('bigDataExport.exportSql', '导出 SQL')">
        <el-input
          v-model="form.sql"
          type="textarea"
          :rows="6"
          :placeholder="translateOr('bigDataExport.sqlPlaceholder', `输入只读查询 SQL，例如 SELECT * FROM orders WHERE created_at >= '2026-01-01'`)"
        />
      </el-form-item>

      <div class="form-grid">
        <el-form-item :label="translateOr('bigDataExport.format', '格式')">
          <el-select v-model="form.format">
            <el-option :label="translateOr('bigDataExport.formatXlsx', 'Excel 分片 (.xlsx)')" value="XLSX" />
            <el-option :label="translateOr('bigDataExport.formatCsv', 'CSV')" value="CSV" />
            <el-option :label="translateOr('bigDataExport.formatJsonl', 'JSON Lines')" value="JSONL" />
            <el-option :label="translateOr('bigDataExport.formatInsertSql', 'INSERT SQL')" value="INSERT_SQL" />
          </el-select>
        </el-form-item>
        <el-form-item :label="translateOr('bigDataExport.rowsPerPart', '每片行数')">
          <el-input-number v-model="form.splitRows" :min="1000" :max="1048575" :step="10000" controls-position="right" />
        </el-form-item>
        <el-form-item :label="translateOr('bigDataExport.maxRows', '最大行数')">
          <el-input-number v-model="form.maxRows" :min="0" :max="5000000" :step="100000" controls-position="right" />
        </el-form-item>
        <el-form-item :label="translateOr('bigDataExport.fetchSize', 'Fetch Size')">
          <el-input-number v-model="form.fetchSize" :min="100" :max="50000" :step="500" controls-position="right" />
        </el-form-item>
      </div>

      <div class="option-row">
        <el-checkbox v-model="form.compressed">{{ translateOr('bigDataExport.zipOutput', '输出 zip 压缩包') }}</el-checkbox>
        <el-checkbox v-model="form.includeHeader">{{ translateOr('bigDataExport.includeHeader', '包含表头') }}</el-checkbox>
      </div>

      <div class="action-row">
        <el-button :loading="estimating" :disabled="!canEstimate" @click="estimate">{{ translateOr('bigDataExport.estimateRows', '估算行数') }}</el-button>
        <el-button type="primary" :loading="creating" :disabled="!canStart" @click="startExport">
          {{ form.exportMode === 'SYNC' ? translateOr('bigDataExport.startExport', '开始导出') : translateOr('bigDataExport.asyncExport', '异步导出') }}
        </el-button>
      </div>
    </el-form>

    <el-alert
      v-if="estimateResult"
      class="export-alert"
      :type="estimateResult.ordinaryExportSupported ? 'success' : 'warning'"
      :closable="false"
      show-icon
    >
      {{ estimateSummary(estimateResult) }}
      {{ estimateResult.ordinaryExportSupported ? translateOr('bigDataExport.ordinaryExportAvailable', '可使用普通全量导出，也可在此按规则导出。') : translateOr('bigDataExport.bigExportRecommended', '已超过普通导出上限，建议使用当前大数据导出任务。') }}
    </el-alert>

    <div v-if="task" class="task-panel">
      <div class="task-head">
        <span>{{ task.fileName || translateOr('bigDataExport.exportTaskFallback', '导出任务') }}</span>
        <el-tag :type="task.status === 'SUCCESS' ? 'success' : task.status === 'FAILED' ? 'danger' : 'warning'" size="small">
          {{ statusText(task.status) }}
        </el-tag>
      </div>
      <el-progress :percentage="task.progress || 0" />
      <div class="task-meta">
        <span>{{ progressRows(task.exportedRows, task.totalRows) }}</span>
        <span>{{ task.message }}</span>
        <span v-if="task.fileSize">{{ formatBytes(task.fileSize) }}</span>
      </div>
      <div class="task-actions">
        <el-button v-if="task.status === 'SUCCESS'" type="primary" @click="downloadTask">{{ translateOr('bigDataExport.downloadFile', '下载文件') }}</el-button>
      </div>
    </div>

    <DataExportTaskList :refresh-key="taskListRefreshKey" :show-create-action="false" @create-export="emit('createExport')" />
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, reactive, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { ElMessage } from 'element-plus'
import { useDataSourceStore } from '../../stores/datasource'
import { getDatabases, getSchemas, getTables } from '../../api/metadata'
import { isRelationalToolUnsupportedDbType } from '../../utils/dbTypeGuards'
import { translateOr, translateOrWith } from '../../utils/i18nText'
import DataExportTaskList from './DataExportTaskList.vue'
import {
  createDataExportTask,
  downloadDataExportFile,
  estimateDataExport,
  getDataExportTask,
  type DataExportEstimate,
  type DataExportFormat,
  type DataExportTask
} from '../../api/data-export'
import { saveBlob } from '../../utils/fileDownload'
import { publishAppNotification } from '../../notifications/events'

const props = defineProps<{
  initialDataSourceId?: number
  initialDatabase?: string
  initialSchemaName?: string
  initialSql?: string
  initialTableName?: string
}>()

const emit = defineEmits<{
  openTasks: []
  createExport: []
}>()

const route = useRoute()
const dsStore = useDataSourceStore()
const dataSources = computed(() => dsStore.dataSourceList)

const form = reactive({
  dataSourceId: props.initialDataSourceId || undefined as number | undefined,
  databaseName: props.initialDatabase || '',
  schemaName: props.initialSchemaName || '',
  sourceType: props.initialTableName ? 'TABLE' : 'SQL',
  tableName: props.initialTableName || '',
  sql: props.initialSql || '',
  format: 'XLSX' as DataExportFormat,
  exportMode: 'ASYNC' as 'SYNC' | 'ASYNC',
  fileName: '',
  splitRows: 100000,
  maxRows: 0,
  fetchSize: 1000,
  compressed: true,
  includeHeader: true
})
const selectedDataSource = computed(() => dataSources.value.find(ds => ds.id === form.dataSourceId))
const selectedDbTypeUnsupported = computed(() => isRelationalToolUnsupportedDbType(selectedDataSource.value?.dbType))

const dbOptions = ref<string[]>([])
const schemaOptions = ref<string[]>([])
const tableOptions = ref<string[]>([])
const dbLoading = ref(false)
const schemaLoading = ref(false)
const tableLoading = ref(false)
const estimating = ref(false)
const creating = ref(false)
const estimateResult = ref<DataExportEstimate | null>(null)
const task = ref<DataExportTask | null>(null)
const taskListRefreshKey = ref(0)
let pollTimer: ReturnType<typeof setInterval> | null = null

const canEstimate = computed(() => Boolean(form.dataSourceId && !selectedDbTypeUnsupported.value && (form.sourceType === 'TABLE' ? form.tableName : form.sql.trim())))
const syncTaskRunning = computed(() => form.exportMode === 'SYNC' && Boolean(task.value && !['SUCCESS', 'FAILED'].includes(task.value.status)))
const canStart = computed(() => canEstimate.value && !creating.value && !syncTaskRunning.value)

watch(
  () => [props.initialDataSourceId, props.initialDatabase, props.initialSchemaName, props.initialSql, props.initialTableName] as const,
  () => applyPropsContext()
)
watch(() => route.query.exportContext, () => applyRouteContext())

onMounted(async () => {
  if (!dataSources.value.length) await dsStore.fetchDataSources()
  applyRouteContext()
  applyPropsContext()
  if (form.dataSourceId) await ensureConnectionOptions()
})

onUnmounted(() => stopPolling())

function applyPropsContext() {
  if (props.initialDataSourceId) form.dataSourceId = props.initialDataSourceId
  if (props.initialDatabase) form.databaseName = props.initialDatabase
  if (props.initialSchemaName) form.schemaName = props.initialSchemaName
  if (props.initialSql) {
    form.sourceType = 'SQL'
    form.sql = props.initialSql
  }
  if (props.initialTableName) {
    form.sourceType = 'TABLE'
    form.tableName = props.initialTableName
  }
}

function applyRouteContext() {
  const key = typeof route.query.exportContext === 'string' ? route.query.exportContext : ''
  if (!key) return
  try {
    const raw = sessionStorage.getItem(`big-data-export:${key}`)
    if (!raw) return
    const ctx = JSON.parse(raw)
    if (ctx.dataSourceId) form.dataSourceId = Number(ctx.dataSourceId)
    form.databaseName = ctx.databaseName || ''
    form.schemaName = ctx.schemaName || ''
    form.sourceType = ctx.tableName ? 'TABLE' : 'SQL'
    form.tableName = ctx.tableName || ''
    form.sql = ctx.sql || ''
    form.fileName = ctx.fileName || ''
    void ensureConnectionOptions()
  } catch {
    // ignore stale context
  }
}

async function ensureConnectionOptions() {
  await loadDatabases()
  if (form.databaseName) await Promise.all([loadSchemas(), loadTables()])
}

function unsupportedDataSourceMessage() {
  const dbType = selectedDataSource.value?.dbType || translateOr('bigDataExport.unknownDbType', '当前类型')
  return translateOrWith(
    'bigDataExport.unsupportedDataSource',
    `大数据导出暂不支持 ${dbType} 数据源`,
    { dbType }
  )
}

async function onDataSourceChange() {
  form.databaseName = ''
  form.schemaName = ''
  form.tableName = ''
  dbOptions.value = []
  schemaOptions.value = []
  tableOptions.value = []
  estimateResult.value = null
  if (selectedDbTypeUnsupported.value) {
    ElMessage.warning(unsupportedDataSourceMessage())
    return
  }
  await loadDatabases()
}

async function onDatabaseChange() {
  form.schemaName = ''
  form.tableName = ''
  schemaOptions.value = []
  tableOptions.value = []
  estimateResult.value = null
  await Promise.all([loadSchemas(), loadTables()])
}

async function loadDatabases() {
  if (!form.dataSourceId) return
  if (selectedDbTypeUnsupported.value) {
    ElMessage.warning(unsupportedDataSourceMessage())
    return
  }
  dbLoading.value = true
  try {
    const list = await getDatabases(form.dataSourceId)
    dbOptions.value = Array.isArray(list) ? list : []
    if (!form.databaseName && dbOptions.value.length) form.databaseName = dbOptions.value[0]
  } catch {
    dbOptions.value = []
  } finally {
    dbLoading.value = false
  }
}

async function loadSchemas() {
  if (!form.dataSourceId || !form.databaseName) return
  schemaLoading.value = true
  try {
    const list = await getSchemas(form.dataSourceId, form.databaseName)
    schemaOptions.value = Array.isArray(list) ? list : []
  } catch {
    schemaOptions.value = []
  } finally {
    schemaLoading.value = false
  }
}

async function loadTables() {
  if (!form.dataSourceId || !form.databaseName || form.sourceType !== 'TABLE') return
  tableLoading.value = true
  try {
    const list = await getTables(form.dataSourceId, form.databaseName, form.schemaName || undefined)
    tableOptions.value = Array.isArray(list) ? list : []
    if (!form.tableName && tableOptions.value.length) form.tableName = tableOptions.value[0]
  } catch {
    tableOptions.value = []
  } finally {
    tableLoading.value = false
  }
}

function buildPayload() {
  return {
    dataSourceId: form.dataSourceId!,
    databaseName: form.databaseName || undefined,
    schemaName: form.schemaName || undefined,
    sourceType: form.sourceType as 'TABLE' | 'SQL',
    tableName: form.sourceType === 'TABLE' ? form.tableName : undefined,
    sql: form.sourceType === 'SQL' ? form.sql : undefined,
    format: form.format,
    channel: 'BIG_DATA' as const,
    fileName: buildFileName(),
    splitRows: form.splitRows,
    compressed: form.compressed,
    includeHeader: form.includeHeader,
    maxRows: form.maxRows > 0 ? form.maxRows : undefined,
    fetchSize: form.fetchSize
  }
}

function buildFileName() {
  if (form.fileName.trim()) return form.fileName.trim()
  const source = form.sourceType === 'TABLE' ? form.tableName : 'query_result'
  return `${source || 'data_export'}_${new Date().toISOString().slice(0, 10)}`
}

async function estimate() {
  if (!canEstimate.value) return
  if (selectedDbTypeUnsupported.value) {
    ElMessage.warning(unsupportedDataSourceMessage())
    return
  }
  estimating.value = true
  try {
    estimateResult.value = await estimateDataExport(buildPayload())
  } catch (e: any) {
    ElMessage.error(e?.message || translateOr('bigDataExport.estimateFailed', '估算失败'))
  } finally {
    estimating.value = false
  }
}

async function startExport() {
  if (!canStart.value) return
  if (selectedDbTypeUnsupported.value) {
    ElMessage.warning(unsupportedDataSourceMessage())
    return
  }
  creating.value = true
  try {
    const created = await createDataExportTask(buildPayload())
    const exportName = created.fileName || form.fileName || form.tableName || translateOr('bigDataExport.dataExportFallback', '数据导出')
    publishAppNotification({
      id: `export-task:${created.taskId}`,
      dedupeKey: `export-task:${created.taskId}`,
      kind: 'task',
      level: 'info',
      status: created.status === 'PENDING' ? 'pending' : 'running',
      title: form.exportMode === 'ASYNC'
        ? translateOr('bigDataExport.asyncTaskCreated', '异步导出任务已创建')
        : translateOr('bigDataExport.taskCreated', '导出任务已创建'),
      message: translateOrWith(
        'bigDataExport.notificationReminder',
        `${exportName} · 完成后会在通知中心提醒`,
        { name: exportName }
      ),
      progress: created.progress || 0,
      action: {
        type: 'open-tool',
        toolId: 'export-tasks',
        label: translateOr('bigDataExport.viewTasks', '查看任务')
      },
      metadata: { taskId: created.taskId, fileName: exportName }
    })
    taskListRefreshKey.value++
    if (form.exportMode === 'SYNC') {
      task.value = created
      startPolling(created.taskId)
      ElMessage.success(translateOr('bigDataExport.syncTrackingStarted', '导出任务已创建，正在同步跟踪进度'))
    } else {
      task.value = null
      stopPolling()
      ElMessage.success(translateOr('bigDataExport.asyncCreateNext', '异步导出任务已创建，可继续修改条件创建下一个任务'))
    }
  } catch (e: any) {
    ElMessage.error(e?.message || translateOr('bigDataExport.createTaskFailed', '创建导出任务失败'))
  } finally {
    creating.value = false
  }
}

function startPolling(taskId: string) {
  stopPolling()
  pollTimer = setInterval(async () => {
    try {
      const latest = await getDataExportTask(taskId, { silent: true })
      task.value = latest
      if (latest.status === 'SUCCESS' || latest.status === 'FAILED') {
        taskListRefreshKey.value++
        stopPolling()
      }
    } catch {
      stopPolling()
    }
  }, 1200)
}

function stopPolling() {
  if (pollTimer) clearInterval(pollTimer)
  pollTimer = null
}

async function downloadTask() {
  if (!task.value?.taskId) return
  try {
    const blob = await downloadDataExportFile(task.value.taskId)
    await saveBlob(task.value.fileName || `export-${task.value.taskId}`, blob)
  } catch (e: any) {
    ElMessage.error(e?.message || translateOr('bigDataExport.downloadFailed', '下载失败'))
  }
}

function currentLocale() {
  return typeof document === 'undefined' ? 'zh-CN' : document.documentElement.lang || 'zh-CN'
}

function formatNumber(value?: number) {
  return Number(value || 0).toLocaleString(currentLocale())
}

function estimateSummary(result: DataExportEstimate) {
  const estimated = formatNumber(result.estimatedRows)
  const threshold = formatNumber(result.ordinaryThresholdRows)
  return translateOrWith(
    'bigDataExport.estimateSummary',
    `预计 ${estimated} 行；普通导出上限 ${threshold} 行。`,
    { estimated, threshold }
  )
}

function progressRows(exportedRows?: number, totalRows?: number) {
  const exported = formatNumber(exportedRows)
  const total = formatNumber(totalRows)
  return translateOrWith('bigDataExport.progressRows', `${exported} / ${total} 行`, { exported, total })
}

function statusText(status: DataExportTask['status']) {
  if (status === 'PENDING') return translateOr('bigDataExport.statusPending', '等待中')
  if (status === 'RUNNING') return translateOr('bigDataExport.statusRunning', '导出中')
  if (status === 'SUCCESS') return translateOr('bigDataExport.statusSuccess', '已完成')
  if (status === 'FAILED') return translateOr('bigDataExport.statusFailed', '失败')
  return status
}

function formatBytes(bytes?: number) {
  const n = Number(bytes || 0)
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`
  return `${(n / 1024 / 1024 / 1024).toFixed(1)} GB`
}
</script>

<style scoped>
.big-export {
  min-height: 100%;
  display: flex;
  flex-direction: column;
  gap: 10px;
  color: var(--text-primary);
}
.export-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding-bottom: 10px;
  border-bottom: 1px solid var(--border-color);
}
.export-head-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}
.export-sub {
  color: var(--text-secondary);
  font-size: 12px;
  line-height: 1.5;
}
.export-form {
  min-width: 0;
  padding: 12px;
  border: 1px solid color-mix(in srgb, var(--border-color) 78%, transparent);
  border-radius: 8px;
  background: color-mix(in srgb, var(--bg-elevated) 30%, transparent);
}
.form-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
  gap: 0 12px;
}
.full {
  width: 100%;
}
.option-row,
.action-row,
.task-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 12px;
  margin-top: 8px;
}
.option-row {
  justify-content: flex-start;
  padding-left: 110px;
  flex-wrap: wrap;
}
.export-alert {
  line-height: 1.6;
}
.task-panel {
  display: grid;
  gap: 10px;
  padding: 12px;
  border: 1px solid color-mix(in srgb, var(--border-color) 78%, transparent);
  border-radius: 8px;
  background: color-mix(in srgb, var(--bg-elevated) 42%, transparent);
}
.task-head,
.task-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}
.task-head {
  font-weight: 600;
}
.task-meta {
  color: var(--text-secondary);
  font-size: 12px;
  min-width: 0;
}
.task-meta span {
  min-width: 0;
  overflow-wrap: anywhere;
}
@media (max-width: 760px) {
  .export-head,
  .export-head-actions,
  .action-row,
  .task-actions {
    align-items: stretch;
    flex-direction: column;
  }
  .form-grid {
    grid-template-columns: 1fr;
  }
  .option-row {
    padding-left: 0;
  }
  .task-meta {
    align-items: flex-start;
    flex-direction: column;
  }
}
</style>
