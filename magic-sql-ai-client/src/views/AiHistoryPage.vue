<template>
  <div class="page ai-history-page">
    <div class="page-header">
      <h1 class="page-title">
        <DIcon name="ai_assistant" :size="20" />
        {{ translateOr('aiHistory.pageTitle', 'AI 调用历史') }}
      </h1>
      <div class="page-subtitle">{{ translateOr('aiHistory.pageSubtitle', '查看 AI 生成、问数与分析的调用记录（由后端持久化）') }}</div>
    </div>

    <div class="history-card">
      <!-- 筛选栏 -->
      <div class="filter-bar">
        <el-select v-model="scene" :placeholder="translateOr('aiHistory.scene', '场景')" clearable size="default" style="width: 140px" @change="onSearch">
          <el-option :label="translateOr('aiHistory.filterAll', '全部')" value="" />
          <el-option v-for="option in SCENE_OPTIONS" :key="option.value" :label="option.label" :value="option.value" />
        </el-select>
        <el-input
          v-model="keyword"
          :placeholder="translateOr('aiHistory.searchPlaceholder', '搜索问题或回答...')"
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
        <el-date-picker
          v-model="dateRange"
          type="datetimerange"
          :range-separator="translateOr('aiHistory.dateRangeSeparator', '至')"
          :start-placeholder="translateOr('aiHistory.startTimePlaceholder', '开始时间')"
          :end-placeholder="translateOr('aiHistory.endTimePlaceholder', '结束时间')"
          value-format="YYYY-MM-DDTHH:mm:ss"
          size="default"
          style="width: 340px"
          @change="onSearch"
        />
        <el-button type="primary" size="default" :icon="Search" @click="onSearch">{{ translateOr('aiHistory.search', '搜索') }}</el-button>
        <el-button size="default" :icon="Refresh" @click="onReset">{{ translateOr('aiHistory.reset', '重置') }}</el-button>
      </div>

      <!-- 工具条 -->
      <div class="toolbar">
        <el-tag type="info" size="small">{{ translateOrWith('aiHistory.totalRecords', `共 ${total} 条记录`, { total }) }}</el-tag>
        <el-button
          size="small"
          type="danger"
          plain
          :disabled="!selectedIds.length"
          @click="onDeleteSelected"
        >
          {{ translateOrWith('aiHistory.deleteSelected', `删除选中（${selectedIds.length}）`, { count: selectedIds.length }) }}
        </el-button>
      </div>

      <!-- 记录表 -->
      <el-table
        v-loading="loading"
        :data="records"
        size="default"
        @selection-change="onSelectionChange"
      >
        <el-table-column type="selection" width="42" />
        <el-table-column :label="translateOr('aiHistory.colTime', '时间')" prop="createTime" width="170" />
        <el-table-column :label="translateOr('aiHistory.colScene', '场景')" width="120">
          <template #default="{ row }">
            <el-tag size="small" :type="sceneTagType(row.scene)">{{ sceneLabel(row.scene) }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column :label="translateOr('aiHistory.colQuestion', '问题')" min-width="220" show-overflow-tooltip>
          <template #default="{ row }">
            <span>{{ row.question || '-' }}</span>
          </template>
        </el-table-column>
        <el-table-column :label="translateOr('aiHistory.colProvider', '模型')" prop="modelProvider" width="100">
          <template #default="{ row }">
            <span>{{ row.modelProvider || '-' }}</span>
          </template>
        </el-table-column>
        <el-table-column :label="translateOr('aiHistory.colStatus', '状态')" width="90">
          <template #default="{ row }">
            <el-tag size="small" :type="row.status === 'SUCCESS' ? 'success' : 'danger'">
              {{ row.status === 'SUCCESS' ? translateOr('aiHistory.statusSuccess', '成功') : translateOr('aiHistory.statusFail', '失败') }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column :label="translateOr('aiHistory.colDuration', '耗时')" width="90">
          <template #default="{ row }">
            <span>{{ row.durationMs != null ? row.durationMs + ' ms' : '-' }}</span>
          </template>
        </el-table-column>
        <el-table-column :label="translateOr('aiHistory.colActions', '操作')" width="140" fixed="right">
          <template #default="{ row }">
            <el-button link type="primary" size="small" @click="openDetail(row)">{{ translateOr('aiHistory.detail', '详情') }}</el-button>
            <el-button link type="danger" size="small" @click="onDeleteOne(row)">{{ translateOr('aiHistory.delete', '删除') }}</el-button>
          </template>
        </el-table-column>
      </el-table>

      <!-- 分页 -->
      <div class="pagination-bar">
        <el-pagination
          v-model:current-page="pageNum"
          v-model:page-size="pageSize"
          :total="total"
          :page-sizes="[20, 50, 100]"
          layout="total, sizes, prev, pager, next"
          @current-change="loadRecords"
          @size-change="onSearch"
        />
      </div>
    </div>

    <!-- 详情 -->
    <el-dialog v-model="detailVisible" :title="translateOr('aiHistory.detailTitle', '调用详情')" width="720px" top="6vh">
      <template v-if="detailRow">
        <div class="detail-grid">
          <div class="detail-item">
            <span class="detail-label">{{ translateOr('aiHistory.colTime', '时间') }}</span>
            <span>{{ detailRow.createTime }}</span>
          </div>
          <div class="detail-item">
            <span class="detail-label">{{ translateOr('aiHistory.colScene', '场景') }}</span>
            <span>{{ sceneLabel(detailRow.scene) }}</span>
          </div>
          <div class="detail-item">
            <span class="detail-label">{{ translateOr('aiHistory.colProvider', '模型') }}</span>
            <span>{{ detailRow.modelProvider || '-' }}</span>
          </div>
          <div class="detail-item">
            <span class="detail-label">{{ translateOr('aiHistory.colDuration', '耗时') }}</span>
            <span>{{ detailRow.durationMs != null ? detailRow.durationMs + ' ms' : '-' }}</span>
          </div>
        </div>
        <div v-if="detailRow.question" class="detail-block">
          <div class="detail-block-label">{{ translateOr('aiHistory.detailQuestion', '问题') }}</div>
          <pre class="detail-pre">{{ detailRow.question }}</pre>
        </div>
        <div v-if="detailRow.errorMsg" class="detail-block">
          <div class="detail-block-label">{{ translateOr('aiHistory.detailError', '错误信息') }}</div>
          <pre class="detail-pre is-error">{{ detailRow.errorMsg }}</pre>
        </div>
        <div class="detail-block">
          <div class="detail-block-label">{{ translateOr('aiHistory.detailAnswer', '回答') }}</div>
          <pre class="detail-pre">{{ detailRow.answer || '-' }}</pre>
        </div>
        <div v-if="contextSnapshotPretty" class="detail-block">
          <div class="detail-block-label">{{ translateOr('aiHistory.detailContext', '上下文快照') }}</div>
          <pre class="detail-pre">{{ contextSnapshotPretty }}</pre>
        </div>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { Refresh, Search } from '@element-plus/icons-vue'
import { translateOr, translateOrWith } from '../utils/i18nText'
import DIcon from '../components/DIcon.vue'
import { deleteAiChatHistory, queryAiChatHistory, type AiChatHistory } from '../api/ai-chat-history'

/** 后端 saveAiChatHistory 实际写入的场景值；未知场景原样展示 */
const SCENE_OPTIONS = [
  { value: 'sql-generate', label: translateOr('aiHistory.sceneGenerate', '生成 SQL') },
  { value: 'result-question', label: translateOr('aiHistory.sceneResultQuestion', '结果问数') },
  { value: 'analyze-result', label: translateOr('aiHistory.sceneAnalyze', '结果分析') },
] as const

const SCENE_LABELS: Record<string, string> = Object.fromEntries(SCENE_OPTIONS.map(option => [option.value, option.label]))

const scene = ref('')
const keyword = ref('')
const dateRange = ref<[string, string] | null>(null)
const pageNum = ref(1)
const pageSize = ref(20)
const total = ref(0)
const loading = ref(false)
const records = ref<AiChatHistory[]>([])
const selectedIds = ref<number[]>([])
const detailVisible = ref(false)
const detailRow = ref<AiChatHistory | null>(null)

const contextSnapshotPretty = computed(() => {
  const raw = detailRow.value?.contextSnapshot
  if (!raw) return ''
  try {
    return JSON.stringify(JSON.parse(raw), null, 2)
  } catch {
    return raw
  }
})

function sceneLabel(value: string) {
  return SCENE_LABELS[value] || value
}

function sceneTagType(value: string) {
  if (value === 'sql-generate') return 'success' as const
  if (value === 'result-question' || value === 'analyze-result') return 'warning' as const
  return 'info' as const
}

async function loadRecords() {
  loading.value = true
  try {
    const [startTime, endTime] = dateRange.value || []
    const result = await queryAiChatHistory({
      scene: scene.value || undefined,
      keyword: keyword.value.trim() || undefined,
      startTime: startTime || undefined,
      endTime: endTime || undefined,
      pageNum: pageNum.value,
      pageSize: pageSize.value,
    })
    records.value = result.list || []
    total.value = Number(result.total || 0)
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error || '查询失败')
    ElMessage.error(message)
  } finally {
    loading.value = false
  }
}

function onSearch() {
  pageNum.value = 1
  loadRecords()
}

function onReset() {
  scene.value = ''
  keyword.value = ''
  dateRange.value = null
  onSearch()
}

function onSelectionChange(rows: AiChatHistory[]) {
  selectedIds.value = rows.map(row => row.id)
}

async function onDelete(ids: number[]) {
  try {
    await ElMessageBox.confirm(
      translateOrWith('aiHistory.deleteConfirm', `确定删除选中的 ${ids.length} 条 AI 调用记录吗？`, { count: ids.length }),
      translateOr('aiHistory.deleteTitle', '删除记录'),
      { type: 'warning' }
    )
  } catch {
    return
  }
  try {
    await deleteAiChatHistory(ids)
    ElMessage.success(translateOr('aiHistory.deleteDone', '已删除'))
    loadRecords()
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error || '删除失败')
    ElMessage.error(message)
  }
}

function onDeleteOne(row: AiChatHistory) {
  onDelete([row.id])
}

function onDeleteSelected() {
  onDelete([...selectedIds.value])
}

function openDetail(row: AiChatHistory) {
  detailRow.value = row
  detailVisible.value = true
}

onMounted(loadRecords)
</script>

<style scoped>
.ai-history-page {
  display: flex;
  flex-direction: column;
  gap: 12px;
  height: 100%;
  overflow: hidden;
}

.history-card {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 14px;
  border-radius: 10px;
  background: var(--card-bg, #fff);
  border: 1px solid var(--el-border-color-lighter);
  overflow: hidden;
}

.filter-bar {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
}

.toolbar {
  display: flex;
  align-items: center;
  gap: 10px;
}

.pagination-bar {
  display: flex;
  justify-content: flex-end;
}

.detail-grid {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 8px;
  margin-bottom: 12px;
}

.detail-item {
  display: flex;
  flex-direction: column;
  gap: 2px;
  font-size: 12px;
}

.detail-label {
  color: var(--el-text-color-secondary);
}

.detail-block {
  margin-top: 10px;
}

.detail-block-label {
  font-size: 12px;
  color: var(--el-text-color-secondary);
  margin-bottom: 4px;
}

.detail-pre {
  margin: 0;
  padding: 10px;
  border-radius: 6px;
  background: var(--el-fill-color-light);
  font-size: 12px;
  max-height: 260px;
  overflow: auto;
  white-space: pre-wrap;
  word-break: break-all;
}

.detail-pre.is-error {
  color: var(--el-color-danger);
}
</style>
