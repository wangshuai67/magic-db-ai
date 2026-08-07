<template>
  <div class="export-task-list">
    <div class="task-toolbar">
      <div class="task-filters">
        <el-select v-model="query.status" clearable :placeholder="translateOr('bigDataExport.allStatuses', '全部状态')" class="status-filter" @change="reloadFirstPage">
          <el-option :label="translateOr('bigDataExport.statusPending', '等待中')" value="PENDING" />
          <el-option :label="translateOr('bigDataExport.statusRunning', '导出中')" value="RUNNING" />
          <el-option :label="translateOr('bigDataExport.statusSuccess', '已完成')" value="SUCCESS" />
          <el-option :label="translateOr('bigDataExport.statusFailed', '失败')" value="FAILED" />
        </el-select>
        <el-input
          v-model="query.keyword"
          clearable
          :placeholder="translateOr('bigDataExport.searchTasks', '搜索文件、表或 SQL')"
          class="keyword-filter"
          @keyup.enter="reloadFirstPage"
          @clear="reloadFirstPage"
        >
          <template #prefix>
            <el-icon><Search /></el-icon>
          </template>
        </el-input>
      </div>
      <div class="task-toolbar-actions">
        <el-button :loading="loading" @click="loadTasks()">
          <el-icon><Refresh /></el-icon>
          {{ translateOr('bigDataExport.refresh', '刷新') }}
        </el-button>
        <el-button v-if="showCreateAction" type="primary" @click="emit('createExport')">
          {{ translateOr('bigDataExport.createExport', '新建导出') }}
        </el-button>
      </div>
    </div>

    <el-table v-loading="loading" :data="tasks" size="small" class="task-table" :empty-text="translateOr('bigDataExport.noTasks', '暂无导出任务')">
      <el-table-column :label="translateOr('bigDataExport.columnTask', '任务')" min-width="220">
        <template #default="{ row }">
          <div class="task-name">{{ row.fileName || translateOr('bigDataExport.exportTaskFallback', '导出任务') }}</div>
          <div class="task-sub">
            <span>{{ sourceLabel(row) }}</span>
            <span v-if="row.format">{{ formatLabel(row.format) }}</span>
            <span v-if="row.channel">{{ row.channel === 'BIG_DATA' ? translateOr('bigDataExport.title', '大数据导出') : translateOr('bigDataExport.standardExport', '普通导出') }}</span>
          </div>
        </template>
      </el-table-column>
      <el-table-column :label="translateOr('bigDataExport.columnStatus', '状态')" width="110">
        <template #default="{ row }">
          <el-tag :type="statusType(row.status)" size="small">
            {{ statusText(row.status) }}
          </el-tag>
        </template>
      </el-table-column>
      <el-table-column :label="translateOr('bigDataExport.columnProgress', '进度')" min-width="180">
        <template #default="{ row }">
          <el-progress :percentage="Number(row.progress || 0)" :status="row.status === 'FAILED' ? 'exception' : undefined" />
          <div class="row-count">{{ progressRows(row.exportedRows, row.totalRows) }}</div>
        </template>
      </el-table-column>
      <el-table-column :label="translateOr('bigDataExport.columnSize', '大小')" width="100">
        <template #default="{ row }">{{ row.fileSize ? formatBytes(row.fileSize) : '-' }}</template>
      </el-table-column>
      <el-table-column :label="translateOr('bigDataExport.columnTime', '时间')" width="180">
        <template #default="{ row }">
          <div>{{ formatTime(row.createTime) }}</div>
          <div v-if="row.finishTime" class="task-sub">{{ finishedAt(row.finishTime) }}</div>
        </template>
      </el-table-column>
      <el-table-column :label="translateOr('bigDataExport.columnActions', '操作')" width="150" fixed="right">
        <template #default="{ row }">
          <el-button
            text
            type="primary"
            :disabled="row.status !== 'SUCCESS'"
            @click="downloadTask(row)"
          >
            <el-icon><Download /></el-icon>
            {{ translateOr('bigDataExport.download', '下载') }}
          </el-button>
          <el-button
            text
            type="danger"
            :aria-label="translateOr('bigDataExport.delete', '删除')"
            :disabled="row.status === 'PENDING' || row.status === 'RUNNING'"
            @click="removeTask(row)"
          >
            <el-icon><Delete /></el-icon>
          </el-button>
        </template>
      </el-table-column>
    </el-table>

    <div class="task-footer">
      <div class="retention-note">{{ translateOr('bigDataExport.retentionNote', '导出文件按服务端保留策略保存，过期或删除任务后需重新导出。') }}</div>
      <el-pagination
        v-model:current-page="query.page"
        v-model:page-size="query.pageSize"
        :total="total"
        :page-sizes="[10, 20, 50, 100]"
        size="small"
        layout="total, sizes, prev, pager, next"
        @size-change="reloadFirstPage"
        @current-change="loadTasks()"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, reactive, ref, watch } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { Delete, Download, Refresh, Search } from '@element-plus/icons-vue'
import {
  deleteDataExportTask,
  downloadDataExportFile,
  listDataExportTasks,
  type DataExportTask
} from '../../api/data-export'
import { saveBlob } from '../../utils/fileDownload'
import { translateOr, translateOrWith } from '../../utils/i18nText'

const props = withDefaults(defineProps<{
  refreshKey?: number | string
  showCreateAction?: boolean
}>(), {
  showCreateAction: true
})

const emit = defineEmits<{
  createExport: []
}>()

const loading = ref(false)
const tasks = ref<DataExportTask[]>([])
const total = ref(0)
const query = reactive({
  status: '' as DataExportTask['status'] | '',
  keyword: '',
  page: 1,
  pageSize: 10
})
let timer: ReturnType<typeof setInterval> | null = null

const hasActiveTask = computed(() => tasks.value.some(task => task.status === 'PENDING' || task.status === 'RUNNING'))

watch(() => props.refreshKey, () => loadTasks())

onMounted(() => {
  loadTasks()
  timer = setInterval(() => {
    if (hasActiveTask.value) loadTasks(true)
  }, 2500)
})

onUnmounted(() => {
  if (timer) clearInterval(timer)
})

async function loadTasks(silent = false) {
  if (!silent) loading.value = true
  try {
    // API 恒走 silent：本组件独占错误展示所有权，避免"拦截器全局通知 + 组件 ElMessage"
    // 对同一次失败双弹。silent 参数只控制本地 spinner 与是否展示一条组件级提示。
    const page = await listDataExportTasks({
      status: query.status,
      keyword: query.keyword.trim() || undefined,
      page: query.page,
      pageSize: query.pageSize
    }, { silent: true })
    tasks.value = page.records || []
    total.value = page.total || 0
  } catch (e: any) {
    if (!silent) ElMessage.error(e?.message || translateOr('bigDataExport.loadTasksFailed', '加载导出任务失败'))
  } finally {
    if (!silent) loading.value = false
  }
}

function reloadFirstPage() {
  query.page = 1
  loadTasks()
}

async function downloadTask(task: DataExportTask) {
  if (task.status !== 'SUCCESS') return
  try {
    const blob = await downloadDataExportFile(task.taskId)
    await saveBlob(task.fileName || `export-${task.taskId}`, blob)
  } catch (e: any) {
    ElMessage.error(e?.message || translateOr('bigDataExport.downloadFailed', '下载失败'))
  }
}

async function removeTask(task: DataExportTask) {
  if (task.status === 'PENDING' || task.status === 'RUNNING') return
  const name = task.fileName || task.taskId
  try {
    await ElMessageBox.confirm(
      translateOrWith('bigDataExport.deleteConfirm', `确认删除导出任务「${name}」？`, { name }),
      translateOr('bigDataExport.deleteTitle', '删除导出任务'),
      {
        type: 'warning',
        confirmButtonText: translateOr('bigDataExport.delete', '删除'),
        cancelButtonText: translateOr('bigDataExport.cancel', '取消')
      }
    )
    await deleteDataExportTask(task.taskId)
    ElMessage.success(translateOr('bigDataExport.taskDeleted', '导出任务已删除'))
    loadTasks()
  } catch (e: any) {
    if (e !== 'cancel' && e !== 'close') {
      ElMessage.error(e?.message || translateOr('bigDataExport.deleteTaskFailed', '删除导出任务失败'))
    }
  }
}

function sourceLabel(task: DataExportTask) {
  if (task.sourceType === 'TABLE') {
    return [task.databaseName, task.schemaName, task.tableName].filter(Boolean).join('.') || translateOr('bigDataExport.tableExport', '表导出')
  }
  return task.sqlPreview || translateOr('bigDataExport.sqlExport', 'SQL 导出')
}

function formatLabel(format?: string) {
  if (format === 'XLSX') return translateOr('bigDataExport.formatXlsx', 'Excel 分片 (.xlsx)')
  if (format === 'CSV') return translateOr('bigDataExport.formatCsv', 'CSV')
  if (format === 'JSONL') return translateOr('bigDataExport.formatJsonl', 'JSON Lines')
  if (format === 'INSERT_SQL') return translateOr('bigDataExport.formatInsertSql', 'INSERT SQL')
  return format || '-'
}

function statusText(status: DataExportTask['status']) {
  if (status === 'PENDING') return translateOr('bigDataExport.statusPending', '等待中')
  if (status === 'RUNNING') return translateOr('bigDataExport.statusRunning', '导出中')
  if (status === 'SUCCESS') return translateOr('bigDataExport.statusSuccess', '已完成')
  if (status === 'FAILED') return translateOr('bigDataExport.statusFailed', '失败')
  return status
}

function statusType(status: DataExportTask['status']) {
  if (status === 'SUCCESS') return 'success'
  if (status === 'FAILED') return 'danger'
  if (status === 'RUNNING') return 'warning'
  return 'info'
}

function currentLocale() {
  return typeof document === 'undefined' ? 'zh-CN' : document.documentElement.lang || 'zh-CN'
}

function formatNumber(value?: number) {
  return Number(value || 0).toLocaleString(currentLocale())
}

function progressRows(exportedRows?: number, totalRows?: number) {
  const exported = formatNumber(exportedRows)
  const total = formatNumber(totalRows)
  return translateOrWith('bigDataExport.progressRows', `${exported} / ${total} 行`, { exported, total })
}

function formatBytes(bytes?: number) {
  const n = Number(bytes || 0)
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`
  return `${(n / 1024 / 1024 / 1024).toFixed(1)} GB`
}

function formatTime(value?: string) {
  if (!value) return '-'
  return new Date(value).toLocaleString(currentLocale(), { hour12: false })
}

function finishedAt(value: string) {
  const time = formatTime(value)
  return translateOrWith('bigDataExport.finishedAt', `完成 ${time}`, { time })
}
</script>

<style scoped>
.export-task-list {
  display: grid;
  gap: 10px;
  min-width: 0;
}
.task-toolbar,
.task-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  min-width: 0;
}
.task-filters {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.task-toolbar-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}
.status-filter {
  width: 130px;
}
.keyword-filter {
  width: 260px;
}
.task-table {
  width: 100%;
  border-radius: 8px;
  overflow: hidden;
}
.task-name {
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.task-sub,
.row-count,
.retention-note {
  color: var(--text-secondary);
  font-size: 12px;
}
.task-sub {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}
.row-count {
  margin-top: 4px;
}
@media (max-width: 760px) {
  .task-toolbar,
  .task-footer,
  .task-filters,
  .task-toolbar-actions {
    align-items: stretch;
    flex-direction: column;
  }
  .status-filter,
  .keyword-filter {
    width: 100%;
  }
}
</style>
