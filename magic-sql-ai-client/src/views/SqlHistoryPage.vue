<template>
  <div class="page sql-history-page">
    <div class="page-header">
      <h1 class="page-title">
        <DIcon name="clock_play" :size="20" />
        {{ translateOr('sqlHistory.pageTitle', 'SQL 执行历史') }}
      </h1>
      <div class="page-subtitle">{{ translateOr('sqlHistory.pageSubtitle', '查看所有数据源在指定时间段内的 SQL 执行记录') }}</div>
    </div>

    <div class="history-card">
      <!-- 筛选栏 -->
      <div class="filter-bar">
        <el-date-picker
          v-model="dateRange"
          type="datetimerange"
          :range-separator="translateOr('sqlHistory.dateRangeSeparator', '至')"
          :start-placeholder="translateOr('sqlHistory.startTimePlaceholder', '开始时间')"
          :end-placeholder="translateOr('sqlHistory.endTimePlaceholder', '结束时间')"
          value-format="YYYY-MM-DDTHH:mm:ss"
          size="default"
          style="width: 340px"
          @change="onSearch"
        />
        <el-input
          v-model="keyword"
          :placeholder="translateOr('sqlHistory.searchPlaceholder', '搜索 SQL 内容...')"
          clearable
          size="default"
          style="width: 220px"
          @clear="onSearch"
          @keyup.enter="onSearch"
        >
          <template #prefix>
            <el-icon><Search /></el-icon>
          </template>
        </el-input>
        <el-select v-model="status" :placeholder="translateOr('sqlHistory.status', '状态')" clearable size="default" style="width: 100px" @change="onSearch">
          <el-option :label="translateOr('sqlHistory.filterAll', '全部')" value="" />
          <el-option :label="translateOr('sqlHistory.statusSuccess', '成功')" :value="1" />
          <el-option :label="translateOr('sqlHistory.statusFail', '失败')" :value="0" />
        </el-select>
        <el-select v-model="dataSourceId" :placeholder="translateOr('sqlHistory.dataSource', '数据源')" clearable size="default" style="width: 160px" @change="onSearch">
          <el-option :label="translateOr('sqlHistory.allDataSources', '全部数据源')" value="" />
          <el-option v-for="ds in dataSourceList" :key="ds.id" :label="ds.name" :value="ds.id!" />
        </el-select>
        <el-button type="primary" size="default" :icon="Search" @click="onSearch">{{ translateOr('sqlHistory.search', '搜索') }}</el-button>
        <el-button size="default" :icon="Refresh" @click="onReset">{{ translateOr('sqlHistory.reset', '重置') }}</el-button>
      </div>

      <!-- 统计摘要 -->
      <div class="stats-bar">
        <el-tag type="info" size="small">{{ translateOrWith('sqlHistory.totalRecords', `共 ${total} 条记录`, { total }) }}</el-tag>
        <el-tag v-if="successCount !== null" type="success" size="small">{{ translateOrWith('sqlHistory.successCountTag', `成功 ${successCount} 条`, { count: successCount }) }}</el-tag>
        <el-tag v-if="failCount !== null" type="danger" size="small">{{ translateOrWith('sqlHistory.failCountTag', `失败 ${failCount} 条`, { count: failCount }) }}</el-tag>
      </div>

      <!-- 工具栏 -->
      <div class="toolbar">
        <div class="toolbar-left">
          <!-- 视图切换 -->
          <div class="toolbar-group">
            <el-tooltip :content="translateOr('sqlHistory.tableView', '表格视图')" placement="top">
              <el-button
                class="toolbar-btn"
                :class="{ 'is-active': viewMode === 'table' }"
                size="small"
                @click="viewMode = 'table'"
              >
                <el-icon><Grid /></el-icon>
              </el-button>
            </el-tooltip>
            <el-tooltip :content="translateOr('sqlHistory.cardView', '卡片视图')" placement="top">
              <el-button
                class="toolbar-btn"
                :class="{ 'is-active': viewMode === 'card' }"
                size="small"
                @click="viewMode = 'card'"
              >
                <el-icon><List /></el-icon>
              </el-button>
            </el-tooltip>
          </div>

          <div class="toolbar-divider" />

          <!-- 自动刷新 -->
          <div class="toolbar-group auto-refresh-group">
            <el-switch v-model="autoRefresh" size="small" />
            <span class="toolbar-label">{{ translateOr('sqlHistory.autoRefresh', '自动刷新') }}</span>
            <el-select v-if="autoRefresh" v-model="refreshInterval" size="small" style="width: 72px">
              <el-option :value="10" label="10s" />
              <el-option :value="30" label="30s" />
              <el-option :value="60" label="60s" />
            </el-select>
            <span v-if="autoRefresh && refreshCountdown > 0" class="refresh-countdown">
              <el-icon class="refresh-pulse"><VideoPlay /></el-icon>
              {{ refreshCountdown }}s
            </span>
          </div>
        </div>

        <div class="toolbar-right">
          <el-button size="small" :icon="DocumentChecked" @click="openDdlChangeHistory">
            {{ translateOr('sqlHistory.viewDdlChanges', '查看 DDL 变更') }}
          </el-button>
          <!-- 导出 -->
          <el-dropdown @command="onExport" trigger="click">
            <el-button size="small" :icon="Download">
              {{ translateOr('sqlHistory.export', '导出') }}
              <el-icon class="el-icon--right"><ArrowDown /></el-icon>
            </el-button>
            <template #dropdown>
              <el-dropdown-menu>
                <el-dropdown-item command="csv">{{ translateOr('sqlHistory.exportCsv', '导出 CSV') }}</el-dropdown-item>
                <el-dropdown-item command="json">{{ translateOr('sqlHistory.exportJson', '导出 JSON') }}</el-dropdown-item>
                <el-dropdown-item command="excel">{{ translateOr('sqlHistory.exportExcel', '导出 Excel') }}</el-dropdown-item>
              </el-dropdown-menu>
            </template>
          </el-dropdown>
        </div>
      </div>

      <!-- 表格 -->
      <el-table
        v-if="viewMode === 'table'"
        v-loading="loading"
        :data="records"
        stripe
        class="history-table"
        row-key="id"
        @row-click="onRowClick"
      >
        <el-table-column prop="createTime" :label="translateOr('sqlHistory.colExecuteTime', '执行时间')" width="165" />
        <el-table-column prop="dataSourceName" :label="translateOr('sqlHistory.colDataSource', '数据源')" width="140" />
        <el-table-column prop="databaseName" :label="translateOr('sqlHistory.colDatabase', '数据库')" width="110" />
        <el-table-column :label="translateOr('sqlHistory.colSqlContent', 'SQL 内容')" min-width="300">
          <template #default="{ row }">
            <el-tooltip :content="row.sqlContent" placement="top" :show-after="400">
              <div class="sql-preview">{{ row.sqlContent }}</div>
            </el-tooltip>
          </template>
        </el-table-column>
        <el-table-column :label="translateOr('sqlHistory.colDuration', '耗时')" width="90" align="right">
          <template #default="{ row }">
            <span class="time-cell">{{ row.executionTime }}ms</span>
          </template>
        </el-table-column>
        <el-table-column :label="translateOr('sqlHistory.colRowCount', '行数')" width="80" align="right">
          <template #default="{ row }">
            {{ row.rowCount ?? '-' }}
          </template>
        </el-table-column>
        <el-table-column :label="translateOr('sqlHistory.colStatus', '状态')" width="80" align="center">
          <template #default="{ row }">
            <el-tag :type="row.status === 1 ? 'success' : 'danger'" size="small">
              {{ row.status === 1 ? translateOr('sqlHistory.statusSuccess', '成功') : translateOr('sqlHistory.statusFail', '失败') }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column :label="translateOr('sqlHistory.colError', '错误信息')" width="160">
          <template #default="{ row }">
            <el-tooltip v-if="row.errorMessage" :content="row.errorMessage" placement="top">
              <span class="error-preview">{{ row.errorMessage }}</span>
            </el-tooltip>
            <span v-else class="text-muted">-</span>
          </template>
        </el-table-column>
        <el-table-column :label="translateOr('sqlHistory.colActions', '操作')" width="88" align="center" fixed="right">
          <template #default="{ row }">
            <div style="display:flex;gap:0;justify-content:center;white-space:nowrap">
              <el-tooltip :content="translateOr('sqlHistory.actionCopySql', '复制 SQL')" placement="top">
                <el-button link size="small" @click.stop="copySql(row)" style="color:var(--accent)">
                  <el-icon><CopyDocument /></el-icon>
                </el-button>
              </el-tooltip>
              <el-tooltip :content="translateOr('sqlHistory.actionOpenInWorkbench', '在工作台打开')" placement="top">
                <el-button link size="small" @click.stop="openInWorkbench(row)" style="color:var(--accent)">
                  <el-icon><Position /></el-icon>
                </el-button>
              </el-tooltip>
            </div>
          </template>
        </el-table-column>
      </el-table>

      <!-- 分页 -->
      <div class="pagination-wrap">
        <el-pagination
          v-model:current-page="page"
          v-model:page-size="pageSize"
          :total="total"
          :page-sizes="[20, 50, 100]"
          layout="total, sizes, prev, pager, next, jumper"
          size="small"
          @change="onSearch"
        />
      </div>

      <!-- 空状态 -->
      <el-empty v-if="!loading && !records.length" :description="translateOr('sqlHistory.emptyDescription', '暂无执行历史记录')" />

      <!-- 卡片视图 -->
      <div v-if="viewMode === 'card' && records.length" class="card-view">
        <div
          v-for="rec in records"
          :key="rec.id"
          class="history-item"
          :class="{ 'is-error': rec.status === 0 }"
          @click="onRowClick(rec)"
        >
          <div class="item-status-dot" :class="rec.status === 1 ? 'dot-success' : 'dot-error'" />
          <div class="item-body">
            <div class="item-header">
              <span class="item-time">{{ rec.createTime }}</span>
              <span class="item-source">{{ rec.dataSourceName || '-' }}</span>
              <span class="item-db">{{ rec.databaseName || '-' }}</span>
              <span class="item-metric">{{ rec.executionTime }}ms</span>
              <span class="item-metric">{{ translateOrWith('sqlHistory.rowCountUnit', '{count} 行', { count: rec.rowCount ?? '-' }) }}</span>
              <el-tag :type="rec.status === 1 ? 'success' : 'danger'" size="small" class="item-status-tag">
                {{ rec.status === 1 ? translateOr('sqlHistory.statusSuccess', '成功') : translateOr('sqlHistory.statusFail', '失败') }}
              </el-tag>
            </div>
            <div class="item-sql">{{ rec.sqlContent }}</div>
            <div v-if="rec.errorMessage" class="item-error">{{ rec.errorMessage }}</div>
          </div>
          <div class="item-actions">
            <el-tooltip :content="translateOr('sqlHistory.actionCopySql', '复制 SQL')" placement="top">
              <el-button link size="small" @click.stop="copySql(rec)" style="color:var(--accent)">
                <el-icon><CopyDocument /></el-icon>
              </el-button>
            </el-tooltip>
            <el-tooltip :content="translateOr('sqlHistory.actionOpenInWorkbench', '在工作台打开')" placement="top">
              <el-button link size="small" @click.stop="openInWorkbench(rec)" style="color:var(--accent)">
                <el-icon><Position /></el-icon>
              </el-button>
            </el-tooltip>
          </div>
        </div>
      </div>
      <div v-if="viewMode === 'card' && loading" v-loading="true" style="min-height:80px" />
    </div>

    <!-- SQL 详情弹窗 -->
    <el-dialog v-model="detailVisible" :title="translateOr('sqlHistory.detailTitle', 'SQL 详情')" width="700px" destroy-on-close>
      <div v-if="selectedRow" class="sql-detail">
        <div class="detail-item">
          <span class="detail-label">{{ translateOr('sqlHistory.colExecuteTime', '执行时间') }}</span>
          <span class="detail-value">{{ selectedRow.createTime }}</span>
        </div>
        <div class="detail-item">
          <span class="detail-label">{{ translateOr('sqlHistory.colDataSource', '数据源') }}</span>
          <span class="detail-value">{{ selectedRow.dataSourceName || '-' }} (ID: {{ selectedRow.dataSourceId }})</span>
        </div>
        <div class="detail-item">
          <span class="detail-label">{{ translateOr('sqlHistory.colDatabase', '数据库') }}</span>
          <span class="detail-value">{{ selectedRow.databaseName || '-' }}</span>
        </div>
        <div class="detail-item">
          <span class="detail-label">{{ translateOr('sqlHistory.colStatus', '状态') }}</span>
          <el-tag :type="selectedRow.status === 1 ? 'success' : 'danger'" size="small">
            {{ selectedRow.status === 1 ? translateOr('sqlHistory.statusSuccess', '成功') : translateOr('sqlHistory.statusFail', '失败') }}
          </el-tag>
        </div>
        <div class="detail-item">
          <span class="detail-label">{{ translateOr('sqlHistory.colDuration', '耗时') }}</span>
          <span class="detail-value">{{ selectedRow.executionTime }}ms</span>
        </div>
        <div class="detail-item">
          <span class="detail-label">{{ translateOr('sqlHistory.detailReturnedRows', '返回行数') }}</span>
          <span class="detail-value">{{ selectedRow.rowCount ?? 0 }}</span>
        </div>
        <div class="detail-block">
          <div class="detail-label">{{ translateOr('sqlHistory.colSqlContent', 'SQL 内容') }}</div>
          <pre class="detail-sql">{{ selectedRow.sqlContent }}</pre>
        </div>
        <div v-if="selectedRow.errorMessage" class="detail-block">
          <div class="detail-label">{{ translateOr('sqlHistory.colError', '错误信息') }}</div>
          <pre class="detail-error">{{ selectedRow.errorMessage }}</pre>
        </div>
      </div>
      <template #footer>
        <div class="dlg-footer">
          <div></div>
          <div class="dlg-footer-right">
            <el-button class="dlg-btn" :icon="CopyDocument" @click="copySql(selectedRow!)">{{ translateOr('sqlHistory.actionCopySql', '复制 SQL') }}</el-button>
            <el-button type="primary" class="dlg-btn" :icon="Position" @click="openInWorkbench(selectedRow!)">{{ translateOr('sqlHistory.actionOpenInWorkbench', '在工作台打开') }}</el-button>
          </div>
        </div>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { ref, onMounted, onUnmounted, watch } from 'vue'
import { useRouter } from 'vue-router'
import { translateOr, translateOrWith } from '../utils/i18nText'
import {
  Search, Refresh, CopyDocument, Position, Grid, List, Download,
  VideoPlay, ArrowDown, DocumentChecked
} from '@element-plus/icons-vue'
import { ElMessage } from 'element-plus'
import DIcon from '../components/DIcon.vue'
import { searchSqlHistory, type SqlHistoryItem, type SqlHistoryPageResult } from '../api/sql'
import { getDataSourceList, type DataSource } from '../api/datasource'
import { useTabStore } from '../stores/tabs'
import { downloadBlob, escapeCsvValue, escapeHtml } from '../utils/resultExport'

const router = useRouter()
const emit = defineEmits<{ (e: 'open-ddl-changes', payload: { dataSourceId?: number; databaseName?: string; startTime?: string; endTime?: string; keyword?: string }): void }>()
const tabStore = useTabStore()

// ===== 筛选状态 =====
const keyword = ref('')
const status = ref<number | ''>('')
const dataSourceId = ref<number | ''>('')
const dateRange = ref<string[]>([])

// ===== 分页状态 =====
const page = ref(1)
const pageSize = ref(20)
const total = ref(0)
const records = ref<SqlHistoryItem[]>([])
const loading = ref(false)

// ===== 数据源列表 =====
const dataSourceList = ref<DataSource[]>([])

// ===== 统计 =====
const successCount = ref<number | null>(null)
const failCount = ref<number | null>(null)

// ===== 视图模式 =====
const viewMode = ref<'table' | 'card'>('table')

// ===== 自动刷新 =====
const autoRefresh = ref(false)
const refreshInterval = ref(10) // 秒
const refreshTimer = ref<ReturnType<typeof setInterval> | null>(null)
const nextRefreshAt = ref<number>(0)
const refreshCountdown = ref(0)
const countdownTimer = ref<ReturnType<typeof setInterval> | null>(null)

// ===== 详情弹窗 =====
const detailVisible = ref(false)
const selectedRow = ref<SqlHistoryItem | null>(null)

// 计算默认时间范围（最近7天）
function getDefaultDateRange(): string[] {
  const end = new Date()
  const start = new Date()
  start.setDate(start.getDate() - 7)
  start.setHours(0, 0, 0, 0)
  const fmt = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}T${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`
  return [fmt(start), fmt(end)]
}

async function loadDataSources() {
  try {
    const res = await getDataSourceList()
    const data = (res as any)?.data ?? res
    dataSourceList.value = Array.isArray(data) ? data : []
  } catch (e: any) {
    console.warn(translateOr('sqlHistory.loadDataSourceFailed', '加载数据源列表失败'), e)
  }
}

async function onSearch() {
  loading.value = true
  try {
    const params: Record<string, any> = {
      page: page.value,
      pageSize: pageSize.value,
    }
    if (keyword.value) params.keyword = keyword.value
    if (status.value !== '') params.status = status.value
    if (dataSourceId.value !== '') params.dataSourceId = dataSourceId.value
    if (dateRange.value?.length === 2) {
      params.startTime = dateRange.value[0]
      params.endTime = dateRange.value[1]
    }

    const res = await searchSqlHistory(params)
    const data: SqlHistoryPageResult = (res as any)?.data ?? res
    records.value = data?.records ?? []
    total.value = data?.total ?? 0

    // 简单统计（基于当前页数据，如需全局统计需后端支持）
    successCount.value = records.value.filter(r => r.status === 1).length
    failCount.value = records.value.filter(r => r.status === 0).length
  } catch (e: any) {
    ElMessage.error(e?.message || translateOr('sqlHistory.queryFailed', '查询执行历史失败'))
  } finally {
    loading.value = false
  }
}

function onReset() {
  keyword.value = ''
  status.value = ''
  dataSourceId.value = ''
  dateRange.value = getDefaultDateRange()
  page.value = 1
  pageSize.value = 20
  onSearch()
}


function openDdlChangeHistory() {
  emit('open-ddl-changes', {
    dataSourceId: dataSourceId.value === '' ? undefined : Number(dataSourceId.value),
    databaseName: undefined,
    startTime: dateRange.value?.[0],
    endTime: dateRange.value?.[1],
    keyword: keyword.value || undefined
  })
}

function onRowClick(row: SqlHistoryItem) {
  selectedRow.value = row
  detailVisible.value = true
}

function copySql(row: SqlHistoryItem) {
  navigator.clipboard.writeText(row.sqlContent ?? '').then(
    () => ElMessage.success(translateOr('sqlHistory.copied', '已复制到剪贴板')),
    () => ElMessage.error(translateOr('sqlHistory.copyFailed', '复制失败'))
  )
}

function openInWorkbench(row: SqlHistoryItem) {
  tabStore.createTab({
    sql: row.sqlContent ?? '',
    connectionId: row.dataSourceId ?? null,
    database: row.databaseName ?? '',
    title: `历史 · ${(row.sqlContent ?? '').slice(0, 20).trim()}…`,
  })
  router.push('/workspace')
}

// ===== 自动刷新 =====
function startAutoRefresh() {
  if (refreshTimer.value) clearInterval(refreshTimer.value)
  if (countdownTimer.value) clearInterval(countdownTimer.value)
  nextRefreshAt.value = Date.now() + refreshInterval.value * 1000
  refreshCountdown.value = refreshInterval.value
  countdownTimer.value = setInterval(() => {
    const remain = Math.ceil((nextRefreshAt.value - Date.now()) / 1000)
    refreshCountdown.value = Math.max(0, remain)
  }, 1000)
  refreshTimer.value = setInterval(() => {
    onSearch()
    nextRefreshAt.value = Date.now() + refreshInterval.value * 1000
    refreshCountdown.value = refreshInterval.value
  }, refreshInterval.value * 1000)
}

function stopAutoRefresh() {
  if (refreshTimer.value) {
    clearInterval(refreshTimer.value)
    refreshTimer.value = null
  }
  if (countdownTimer.value) {
    clearInterval(countdownTimer.value)
    countdownTimer.value = null
  }
  refreshCountdown.value = 0
}

watch(autoRefresh, (val) => {
  if (val) startAutoRefresh()
  else stopAutoRefresh()
})

watch(refreshInterval, () => {
  if (autoRefresh.value) startAutoRefresh()
})

// ===== 导出 =====
async function exportCsv() {
  if (!records.value.length) { ElMessage.warning(translateOr('sqlHistory.exportNoData', '没有可导出的数据')); return }
  const headers = [
    translateOr('sqlHistory.colExecuteTime', '执行时间'),
    translateOr('sqlHistory.colDataSource', '数据源'),
    translateOr('sqlHistory.colDatabase', '数据库'),
    translateOr('sqlHistory.colSqlContent', 'SQL 内容'),
    translateOr('sqlHistory.colDuration', '耗时') + '(ms)',
    translateOr('sqlHistory.colRowCount', '行数'),
    translateOr('sqlHistory.colStatus', '状态'),
    translateOr('sqlHistory.colError', '错误信息')
  ]
  const rows = records.value.map(r => [
    r.createTime ?? '',
    r.dataSourceName ?? '',
    r.databaseName ?? '',
    r.sqlContent ?? '',
    String(r.executionTime ?? ''),
    String(r.rowCount ?? ''),
    r.status === 1 ? translateOr('sqlHistory.statusSuccess', '成功') : translateOr('sqlHistory.statusFail', '失败'),
    r.errorMessage ?? ''
  ])
  const headerLine = headers.map(h => escapeCsvValue(h)).join(',')
  const bodyLines = rows.map(row => row.map(v => escapeCsvValue(v)).join(','))
  const bom = '﻿'
  const saved = await downloadBlob(`sql-history-${Date.now()}.csv`, bom + headerLine + '\n' + bodyLines.join('\n'), 'text/csv')
  if (saved) ElMessage.success(translateOrWith('sqlHistory.exportedCsv', '已导出 CSV（{count} 条）', { count: records.value.length }))
}

async function exportJson() {
  if (!records.value.length) { ElMessage.warning(translateOr('sqlHistory.exportNoData', '没有可导出的数据')); return }
  const saved = await downloadBlob(`sql-history-${Date.now()}.json`, JSON.stringify(records.value, null, 2), 'application/json')
  if (saved) ElMessage.success(translateOrWith('sqlHistory.exportedJson', '已导出 JSON（{count} 条）', { count: records.value.length }))
}

async function exportExcel() {
  if (!records.value.length) { ElMessage.warning(translateOr('sqlHistory.exportNoData', '没有可导出的数据')); return }
  const headers = [
    translateOr('sqlHistory.colExecuteTime', '执行时间'),
    translateOr('sqlHistory.colDataSource', '数据源'),
    translateOr('sqlHistory.colDatabase', '数据库'),
    translateOr('sqlHistory.colSqlContent', 'SQL 内容'),
    translateOr('sqlHistory.colDuration', '耗时') + '(ms)',
    translateOr('sqlHistory.colRowCount', '行数'),
    translateOr('sqlHistory.colStatus', '状态'),
    translateOr('sqlHistory.colError', '错误信息')
  ]
  const th = headers.map(h => `<th>${escapeHtml(h)}</th>`).join('')
  const body = records.value.map(r => {
    const statusText = r.status === 1 ? translateOr('sqlHistory.statusSuccess', '成功') : translateOr('sqlHistory.statusFail', '失败')
    return `<tr>` +
      `<td>${escapeHtml(r.createTime ?? '')}</td>` +
      `<td>${escapeHtml(r.dataSourceName ?? '')}</td>` +
      `<td>${escapeHtml(r.databaseName ?? '')}</td>` +
      `<td>${escapeHtml(r.sqlContent ?? '')}</td>` +
      `<td>${escapeHtml(String(r.executionTime ?? ''))}</td>` +
      `<td>${escapeHtml(String(r.rowCount ?? ''))}</td>` +
      `<td>${escapeHtml(statusText)}</td>` +
      `<td>${escapeHtml(r.errorMessage ?? '')}</td>` +
      `</tr>`
  }).join('')
  const html = `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns="http://www.w3.org/TR/REC-html40"><head><meta charset="UTF-8"><style>th{background:#f0f0f0;font-weight:bold;}td{word-break:break-all;}</style></head><body><table border="1"><thead><tr>${th}</tr></thead><tbody>${body}</tbody></table></body></html>`
  const saved = await downloadBlob(`sql-history-${Date.now()}.xls`, html, 'application/vnd.ms-excel')
  if (saved) ElMessage.success(translateOrWith('sqlHistory.exportedExcel', '已导出 Excel（{count} 条）', { count: records.value.length }))
}

function onExport(command: string) {
  if (command === 'csv') exportCsv()
  else if (command === 'json') exportJson()
  else if (command === 'excel') exportExcel()
}

onMounted(() => {
  dateRange.value = getDefaultDateRange()
  loadDataSources()
  onSearch()
})

onUnmounted(() => {
  stopAutoRefresh()
})
</script>

<style scoped>
.sql-history-page {
  padding: 16px 20px;
  max-width: 1400px;
  margin: 0 auto;
}

.page-header {
  margin-bottom: 16px;
}

.page-title {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 18px;
  font-weight: 600;
  color: var(--text-primary);
  margin: 0 0 4px;
}

.page-subtitle {
  font-size: 12px;
  color: var(--text-muted);
}

.history-card {
  background: var(--bg-panel);
  border: 1px solid var(--border-color);
  border-radius: 10px;
  padding: 16px;
}

.filter-bar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
  margin-bottom: 12px;
}

.stats-bar {
  display: flex;
  gap: 8px;
  margin-bottom: 12px;
}

.history-table {
  --el-table-header-bg-color: var(--bg-elevated);
  --el-table-row-hover-bg-color: var(--bg-hover);
  overflow-x: auto;
}

.sql-preview {
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-family: 'SF Mono', Monaco, 'Cascadia Code', monospace;
  font-size: 12px;
  color: var(--text-primary);
}

.time-cell {
  font-variant-numeric: tabular-nums;
  color: var(--text-secondary);
}

.error-preview {
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--danger);
  font-size: 12px;
}

.text-muted {
  color: var(--text-muted);
}

.pagination-wrap {
  display: flex;
  justify-content: flex-end;
  margin-top: 12px;
}

.sql-detail {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.detail-item {
  display: flex;
  align-items: center;
  gap: 8px;
}

.detail-label {
  font-size: 12px;
  color: var(--text-muted);
  min-width: 70px;
  flex-shrink: 0;
}

.detail-value {
  font-size: 13px;
  color: var(--text-primary);
}

.detail-block {
  margin-top: 4px;
}

.detail-sql,
.detail-error {
  margin: 6px 0 0;
  padding: 10px 12px;
  border-radius: 6px;
  background: var(--bg-elevated);
  border: 1px solid var(--border-color);
  font-family: 'SF Mono', Monaco, 'Cascadia Code', monospace;
  font-size: 12px;
  line-height: 1.6;
  white-space: pre-wrap;
  word-break: break-word;
  color: var(--text-primary);
  max-height: 300px;
  overflow: auto;
}

.detail-error {
  color: var(--danger);
  background: color-mix(in srgb, var(--danger) 6%, var(--bg-elevated));
  border-color: color-mix(in srgb, var(--danger) 25%, var(--border-color));
}

/* ===== 工具栏 ===== */
.toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 12px;
  padding: 6px 0;
}

.toolbar-left {
  display: flex;
  align-items: center;
  gap: 8px;
}

.toolbar-right {
  display: flex;
  align-items: center;
  gap: 8px;
}

.toolbar-group {
  display: flex;
  align-items: center;
  gap: 2px;
}

.toolbar-btn {
  border: none !important;
  background: transparent !important;
  padding: 5px 8px !important;
  color: var(--text-muted) !important;
  border-radius: 6px !important;
}

.toolbar-btn:hover {
  color: var(--text-primary) !important;
  background: var(--bg-hover) !important;
}

.toolbar-btn.is-active {
  color: var(--accent) !important;
  background: color-mix(in srgb, var(--accent) 10%, transparent) !important;
}

.toolbar-divider {
  width: 1px;
  height: 18px;
  background: var(--border-color);
  margin: 0 4px;
}

.toolbar-label {
  font-size: 12px;
  color: var(--text-secondary);
  margin-left: 4px;
}

.auto-refresh-group {
  gap: 6px;
}

.refresh-countdown {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  font-size: 11px;
  color: var(--accent);
  font-variant-numeric: tabular-nums;
}

.refresh-pulse {
  animation: pulse 1.5s ease-in-out infinite;
}

@keyframes pulse {
  0%, 100% { opacity: 0.5; }
  50% { opacity: 1; }
}

/* ===== 卡片视图 ===== */
.card-view {
  display: flex;
  flex-direction: column;
  gap: 8px;
  max-height: 600px;
  overflow-y: auto;
}

.history-item {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 10px 12px;
  border: 1px solid var(--border-color);
  border-radius: 8px;
  background: var(--bg-elevated);
  cursor: pointer;
  transition: border-color 0.15s, box-shadow 0.15s;
}

.history-item:hover {
  border-color: var(--accent);
  box-shadow: 0 1px 6px color-mix(in srgb, var(--accent) 12%, transparent);
}

.history-item.is-error {
  border-left: 3px solid var(--danger);
}

.item-status-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  margin-top: 6px;
  flex-shrink: 0;
}

.dot-success { background: var(--success, #22c55e); }
.dot-error { background: var(--danger, #de5b66); }

.item-body {
  flex: 1;
  min-width: 0;
}

.item-header {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  margin-bottom: 4px;
}

.item-time {
  font-size: 12px;
  color: var(--text-secondary);
  font-variant-numeric: tabular-nums;
}

.item-source,
.item-db {
  font-size: 12px;
  color: var(--text-secondary);
}

.item-metric {
  font-size: 11px;
  color: var(--text-muted);
  background: var(--bg-panel);
  padding: 1px 6px;
  border-radius: 4px;
}

.item-status-tag {
  margin-left: auto;
}

.item-sql {
  font-family: 'SF Mono', Monaco, 'Cascadia Code', monospace;
  font-size: 12px;
  color: var(--text-primary);
  line-height: 1.5;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 100%;
}

.item-error {
  margin-top: 4px;
  font-size: 12px;
  color: var(--danger);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.item-actions {
  display: flex;
  gap: 2px;
  flex-shrink: 0;
  margin-top: 2px;
}
</style>
