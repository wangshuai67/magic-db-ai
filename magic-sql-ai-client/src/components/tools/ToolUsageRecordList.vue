<template>
  <div class="tool-usage-records">
    <div class="record-header">
      <div class="record-filters">
        <el-select v-if="!fixedToolType" v-model="filters.toolType" :placeholder="translateOr('dataToolsShared.usageRecords.toolType', '工具类型')" clearable style="width: 140px" @change="loadRecords">
          <el-option v-for="(label, key) in toolTypeLabels" :key="key" :label="label" :value="key" />
        </el-select>
        <el-select v-model="filters.status" :placeholder="translateOr('dataToolsShared.usageRecords.status', '状态')" clearable style="width: 100px" @change="loadRecords">
          <el-option :label="translateOr('dataToolsShared.usageRecords.success', '成功')" value="success" />
          <el-option :label="translateOr('dataToolsShared.usageRecords.failed', '失败')" value="failed" />
        </el-select>
        <el-button :icon="Refresh" :aria-label="translateOr('dataToolsShared.usageRecords.refresh', '刷新记录')" @click="loadRecords" />
      </div>
      <el-button type="danger" plain size="small" :disabled="!records.length" @click="onClearRecords">{{ translateOr('dataToolsShared.usageRecords.clear', '清空记录') }}</el-button>
    </div>

    <el-table :data="records" v-loading="loading" stripe size="small" style="width: 100%">
      <el-table-column prop="toolType" :label="translateOr('dataToolsShared.usageRecords.tool', '工具')" width="120">
        <template #default="{ row }">
          {{ toolTypeLabels[row.toolType] || TOOL_TYPE_LABELS[row.toolType] || row.toolType }}
        </template>
      </el-table-column>
      <el-table-column prop="databaseName" :label="translateOr('dataToolsShared.usageRecords.database', '数据库')" width="140" show-overflow-tooltip />
      <el-table-column :label="translateOr('dataToolsShared.usageRecords.target', '目标')" width="140" show-overflow-tooltip>
        <template #default="{ row }">
          {{ row.targetDatabaseName || '—' }}
        </template>
      </el-table-column>
      <el-table-column prop="status" :label="translateOr('dataToolsShared.usageRecords.status', '状态')" width="80" align="center">
        <template #default="{ row }">
          <el-tag :type="row.status === 'success' ? 'success' : 'danger'" size="small">
            {{ row.status === 'success' ? translateOr('dataToolsShared.usageRecords.success', '成功') : translateOr('dataToolsShared.usageRecords.failed', '失败') }}
          </el-tag>
        </template>
      </el-table-column>
      <el-table-column :label="translateOr('dataToolsShared.usageRecords.duration', '耗时')" width="90" align="right">
        <template #default="{ row }">
          {{ row.duration != null ? (row.duration >= 1000 ? (row.duration / 1000).toFixed(1) + 's' : row.duration + 'ms') : '—' }}
        </template>
      </el-table-column>
      <el-table-column prop="createTime" :label="translateOr('dataToolsShared.usageRecords.time', '时间')" width="170" />
      <el-table-column :label="translateOr('dataToolsShared.usageRecords.result', '结果')" min-width="180" show-overflow-tooltip>
        <template #default="{ row }">
          <span v-if="row.status === 'failed' && row.errorMessage" class="err-text">{{ row.errorMessage }}</span>
          <span v-else>{{ formatSummary(row) }}</span>
        </template>
      </el-table-column>
      <el-table-column label="" width="60" align="center">
        <template #default="{ row }">
          <el-button type="danger" link size="small" @click="onDelete(row)">{{ translateOr('dataToolsShared.usageRecords.delete', '删除') }}</el-button>
        </template>
      </el-table-column>
    </el-table>

    <div class="record-pagination">
      <el-pagination
        v-model:current-page="page"
        v-model:page-size="pageSize"
        :total="total"
        :page-sizes="[10, 20, 50]"
        layout="total, sizes, prev, pager, next"
        size="small"
        @change="loadRecords"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, onMounted, watch } from 'vue'
import { Refresh } from '@element-plus/icons-vue'
import { listToolRecords, deleteToolRecord, batchDeleteToolRecords, TOOL_TYPE_LABELS, type ToolUsageRecord } from '../../api/tool-records'
import { ElMessage, ElMessageBox } from 'element-plus'
import { translateOr, translateOrWith } from '../../utils/i18nText'

const props = defineProps<{
  fixedToolType?: string
  dataSourceId?: number
}>()

const records = ref<ToolUsageRecord[]>([])
const loading = ref(false)
const total = ref(0)
const page = ref(1)
const pageSize = ref(20)

const filters = ref({
  toolType: props.fixedToolType || '',
  status: ''
})

const toolTypeLabels = computed<Record<string, string>>(() => ({
  DATA_SYNC: translateOr('dataToolsShared.toolNames.dataSync', '数据同步'),
  DATA_COMPARE: translateOr('dataToolsShared.toolNames.dataCompare', '数据对比'),
  DATA_TRANSFER: translateOr('dataToolsShared.toolNames.dataTransfer', '数据传输'),
  DATA_MIGRATION: translateOr('dataToolsShared.toolNames.dataMigration', '数据迁移'),
  DATA_IMPORT: translateOr('dataToolsShared.toolNames.dataImport', '数据导入'),
  DATA_GENERATOR: translateOr('dataToolsShared.toolNames.dataGenerator', '数据生成器')
}))

async function loadRecords() {
  loading.value = true
  try {
    const res = await listToolRecords({
      toolType: filters.value.toolType || undefined,
      dataSourceId: props.dataSourceId,
      status: filters.value.status || undefined,
      page: page.value,
      pageSize: pageSize.value
    })
    records.value = res.records || []
    total.value = res.total || 0
  } catch {
    records.value = []
    total.value = 0
  } finally {
    loading.value = false
  }
}

function formatSummary(row: ToolUsageRecord): string {
  if (!row.resultSummary) return '—'
  try {
    const obj = JSON.parse(row.resultSummary)
    const parts: string[] = []
    if (obj.diffs != null) parts.push(translateOrWith('dataToolsShared.usageRecords.summary.differences', `差异 ${obj.diffs} 项`, { count: obj.diffs }))
    if (obj.differences != null) parts.push(translateOrWith('dataToolsShared.usageRecords.summary.differences', `差异 ${obj.differences} 项`, { count: obj.differences }))
    if (obj.matched != null) parts.push(translateOrWith('dataToolsShared.usageRecords.summary.matched', `匹配 ${obj.matched}`, { count: obj.matched }))
    if (obj.mismatched != null) parts.push(translateOrWith('dataToolsShared.usageRecords.summary.mismatched', `不匹配 ${obj.mismatched}`, { count: obj.mismatched }))
    if (obj.successTables != null) parts.push(translateOrWith('dataToolsShared.usageRecords.summary.successTables', `成功 ${obj.successTables} 表`, { count: obj.successTables }))
    if (obj.failedTables != null) parts.push(translateOrWith('dataToolsShared.usageRecords.summary.failedTables', `失败 ${obj.failedTables} 表`, { count: obj.failedTables }))
    if (obj.totalRows != null) parts.push(translateOrWith('dataToolsShared.usageRecords.summary.rows', `${obj.totalRows} 行`, { count: obj.totalRows }))
    if (obj.rowsInserted != null) parts.push(translateOrWith('dataToolsShared.usageRecords.summary.rowsInserted', `插入 ${obj.rowsInserted} 行`, { count: obj.rowsInserted }))
    if (obj.success != null && obj.failed != null) parts.push(translateOrWith('dataToolsShared.usageRecords.summary.successFailed', `成功 ${obj.success}, 失败 ${obj.failed}`, { success: obj.success, failed: obj.failed }))
    if (obj.tables != null) parts.push(translateOrWith('dataToolsShared.usageRecords.summary.tables', `${obj.tables} 表`, { count: obj.tables }))
    if (obj.tableCount != null) parts.push(translateOrWith('dataToolsShared.usageRecords.summary.tables', `${obj.tableCount} 表`, { count: obj.tableCount }))
    if (obj.rowCount != null) parts.push(translateOrWith('dataToolsShared.usageRecords.summary.rows', `${obj.rowCount} 行`, { count: obj.rowCount }))
    if (obj.length != null) parts.push(translateOrWith('dataToolsShared.usageRecords.summary.characters', `${obj.length} 字符`, { count: obj.length }))
    if (obj.format != null) parts.push(obj.format.toUpperCase())
    return parts.length ? parts.join(', ') : row.resultSummary
  } catch {
    return row.resultSummary
  }
}

async function onDelete(row: ToolUsageRecord) {
  try {
    await ElMessageBox.confirm(
      translateOr('dataToolsShared.usageRecords.deleteConfirmMessage', '确定删除此记录？'),
      translateOr('dataToolsShared.usageRecords.deleteConfirmTitle', '删除确认'),
      { type: 'warning' }
    )
    await deleteToolRecord(row.id)
    ElMessage.success(translateOr('dataToolsShared.usageRecords.deleted', '已删除'))
    loadRecords()
  } catch { /* cancelled */ }
}

async function onClearRecords() {
  try {
    await ElMessageBox.confirm(
      translateOr('dataToolsShared.usageRecords.clearConfirmMessage', '确定清空所有记录？此操作不可恢复。'),
      translateOr('dataToolsShared.usageRecords.clearConfirmTitle', '清空确认'),
      { type: 'warning' }
    )
    await batchDeleteToolRecords({ toolType: filters.value.toolType || undefined })
    ElMessage.success(translateOr('dataToolsShared.usageRecords.cleared', '已清空'))
    loadRecords()
  } catch { /* cancelled */ }
}

onMounted(loadRecords)
watch(() => props.dataSourceId, loadRecords)
</script>

<style scoped>
.tool-usage-records { padding: 12px 0; }
.record-header { display: flex; justify-content: space-between; align-items: center; margin-bottom: 12px; }
.record-filters { display: flex; gap: 8px; align-items: center; }
.record-pagination { margin-top: 12px; display: flex; justify-content: flex-end; }
.err-text { color: var(--el-color-danger); }
</style>
