<template>
  <el-drawer
    v-model="localVisible"
    title="选择图表加入看板"
    direction="btt"
    size="90%"
    append-to-body
    :before-close="handleClose"
  >
    <div class="drawer-content">
      <!-- 左侧：会话列表 -->
      <div class="session-list">
        <div class="list-header">
          <h3>会话历史</h3>
          <el-input
            v-model="sessionSearchKeyword"
            placeholder="搜索会话..."
            clearable
            size="small"
            prefix-icon="Search"
          />
        </div>
        <div class="session-items">
          <div
            v-for="session in filteredSessions"
            :key="session.id"
            class="session-item"
            :class="{ active: selectedSessionId === session.id }"
            @click="selectSession(session.id)"
          >
            <div class="session-title">{{ session.title || '未命名会话' }}</div>
            <div class="session-meta">
              <span class="chart-count">{{ session.chartCount }} 个图表</span>
              <span class="session-time">{{ formatTime(session.time) }}</span>
            </div>
          </div>
          <div v-if="filteredSessions.length === 0" class="empty-state">
            <p>{{ sessionSearchKeyword ? '未找到匹配的会话' : '暂无会话历史' }}</p>
          </div>
        </div>
      </div>

      <!-- 右侧：图表网格 -->
      <div class="chart-grid-area">
        <div v-if="selectedSessionId" class="grid-header">
          <h3>选择图表</h3>
          <div class="selection-info">
            <el-checkbox
              :model-value="isAllSelected"
              :indeterminate="isSomeSelected && !isAllSelected"
              @change="toggleSelectAll"
            >
              全选
            </el-checkbox>
            <span class="selected-count">已选 {{ selectedCharts.length }} 个</span>
          </div>
        </div>
        <div v-if="selectedSessionId" class="chart-grid">
          <div
            v-for="chart in currentSessionCharts"
            :key="chart.id"
            class="chart-item"
            :class="{ selected: isChartSelected(chart.id) }"
            @click="toggleChart(chart.id)"
          >
            <div class="chart-checkbox">
              <el-checkbox :model-value="isChartSelected(chart.id)" @click.stop />
            </div>
            <div class="chart-preview">
              <div class="preview-placeholder">
                <i :class="getChartIcon(chart.mode)" />
                <span>{{ getChartModeLabel(chart.mode) }}</span>
              </div>
            </div>
            <div class="chart-info">
              <div class="chart-title">{{ chart.title || '未命名图表' }}</div>
              <div class="chart-sql">{{ truncateSql(chart.sql) }}</div>
            </div>
          </div>
          <div v-if="currentSessionCharts.length === 0" class="empty-state">
            <p>该会话暂无图表</p>
          </div>
        </div>
        <div v-else class="empty-prompt">
          <i class="el-icon-arrow-left" />
          <p>请从左侧选择一个会话</p>
        </div>
      </div>
    </div>

    <!-- 底部操作栏 -->
    <template #footer>
      <div class="drawer-footer">
        <div class="footer-info">
          已选 <strong>{{ selectedCharts.length }}</strong> 个图表
        </div>
        <div class="footer-actions">
          <el-button @click="handleClose">取消</el-button>
          <el-button
            type="primary"
            :disabled="selectedCharts.length === 0"
            @click="handleConfirm"
          >
            确定
          </el-button>
        </div>
      </div>
    </template>
  </el-drawer>
</template>

<script setup lang="ts">
import { ref, computed, watch } from 'vue'
import type { ChartMode } from '@/utils/chartData'

interface ChartItem {
  id: string
  title?: string
  sql: string
  mode: ChartMode
  dataSourceId: number
  databaseName?: string
  schemaName?: string
}

interface SessionItem {
  id: string
  title?: string
  chartCount: number
  time: string
  charts: ChartItem[]
}

interface Props {
  visible: boolean
  sessions: SessionItem[]
}

const props = withDefaults(defineProps<Props>(), {
  sessions: () => []
})

const emit = defineEmits<{
  'update:visible': [visible: boolean]
  'confirm': [charts: ChartItem[]]
}>()

const localVisible = ref(props.visible)
const sessionSearchKeyword = ref('')
const selectedSessionId = ref<string>()
const selectedCharts = ref<ChartItem[]>([])

watch(() => props.visible, (newVal) => {
  localVisible.value = newVal
  if (newVal) {
    // 打开时重置选择
    selectedCharts.value = []
    // 默认选中第一个会话
    if (props.sessions.length > 0) {
      selectedSessionId.value = props.sessions[0].id
    }
  }
})

watch(localVisible, (newVal) => {
  emit('update:visible', newVal)
})

const filteredSessions = computed(() => {
  const keyword = sessionSearchKeyword.value.trim().toLowerCase()
  if (!keyword) return props.sessions
  return props.sessions.filter(s =>
    (s.title?.toLowerCase().includes(keyword)) ||
    s.charts.some(c => c.sql.toLowerCase().includes(keyword))
  )
})

const currentSessionCharts = computed(() => {
  if (!selectedSessionId.value) return []
  const session = props.sessions.find(s => s.id === selectedSessionId.value)
  return session?.charts || []
})

const isAllSelected = computed(() => {
  return currentSessionCharts.value.length > 0 &&
    currentSessionCharts.value.every(c => isChartSelected(c.id))
})

const isSomeSelected = computed(() => {
  return currentSessionCharts.value.some(c => isChartSelected(c.id))
})

function selectSession(id: string) {
  selectedSessionId.value = id
}

function isChartSelected(chartId: string): boolean {
  return selectedCharts.value.some(c => c.id === chartId)
}

function toggleChart(chartId: string) {
  const chart = currentSessionCharts.value.find(c => c.id === chartId)
  if (!chart) return

  const index = selectedCharts.value.findIndex(c => c.id === chartId)
  if (index >= 0) {
    selectedCharts.value.splice(index, 1)
  } else {
    selectedCharts.value.push(chart)
  }
}

function toggleSelectAll(checked: boolean) {
  if (checked) {
    currentSessionCharts.value.forEach(chart => {
      if (!isChartSelected(chart.id)) {
        selectedCharts.value.push(chart)
      }
    })
  } else {
    currentSessionCharts.value.forEach(chart => {
      const index = selectedCharts.value.findIndex(c => c.id === chart.id)
      if (index >= 0) {
        selectedCharts.value.splice(index, 1)
      }
    })
  }
}

function handleClose() {
  localVisible.value = false
}

function handleConfirm() {
  emit('confirm', selectedCharts.value)
  localVisible.value = false
}

function formatTime(time: string): string {
  const date = new Date(time)
  const now = new Date()
  const diffMs = now.getTime() - date.getTime()
  const diffMins = Math.floor(diffMs / 60000)
  if (diffMins < 1) return '刚刚'
  if (diffMins < 60) return `${diffMins} 分钟前`
  const diffHours = Math.floor(diffMins / 60)
  if (diffHours < 24) return `${diffHours} 小时前`
  const diffDays = Math.floor(diffHours / 24)
  if (diffDays < 7) return `${diffDays} 天前`
  return date.toLocaleDateString()
}

function getChartIcon(mode: ChartMode): string {
  const iconMap: Record<ChartMode, string> = {
    bar: 'el-icon-data-line',
    column: 'el-icon-data-board',
    line: 'el-icon-trend-charts',
    pie: 'el-icon-pie-chart',
    table: 'el-icon-tickets'
  }
  return iconMap[mode] || 'el-icon-data-analysis'
}

function getChartModeLabel(mode: ChartMode): string {
  const labelMap: Record<ChartMode, string> = {
    bar: '条形图',
    column: '柱状图',
    line: '折线图',
    pie: '饼图',
    table: '表格'
  }
  return labelMap[mode] || mode
}

function truncateSql(sql: string): string {
  const maxLength = 60
  if (sql.length <= maxLength) return sql
  return sql.substring(0, maxLength) + '...'
}
</script>

<style scoped>
.drawer-content {
  display: grid;
  grid-template-columns: 280px 1fr;
  gap: 16px;
  height: 100%;
  overflow: hidden;
}

.session-list {
  display: grid;
  grid-template-rows: auto 1fr;
  gap: 12px;
  overflow: hidden;
  border-right: 1px solid var(--border-color);
  padding-right: 16px;
}

.list-header {
  display: grid;
  gap: 12px;
}

.list-header h3 {
  margin: 0;
  font-size: 16px;
  font-weight: 600;
  color: var(--text-primary);
}

.session-items {
  overflow: auto;
  display: grid;
  gap: 8px;
  align-content: start;
}

.session-item {
  padding: 12px;
  border: 1px solid var(--border-color);
  border-radius: 6px;
  background: var(--bg-elevated);
  cursor: pointer;
  transition: all 0.2s;
}

.session-item:hover {
  border-color: var(--accent);
  background: var(--bg-panel);
}

.session-item.active {
  border-color: var(--accent);
  background: color-mix(in srgb, var(--accent) 10%, var(--bg-elevated));
}

.session-title {
  margin-bottom: 6px;
  color: var(--text-primary);
  font-size: 14px;
  font-weight: 500;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.session-meta {
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-size: 12px;
  color: var(--text-muted);
}

.chart-grid-area {
  display: grid;
  grid-template-rows: auto 1fr;
  gap: 12px;
  overflow: hidden;
}

.grid-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding-bottom: 12px;
  border-bottom: 1px solid var(--border-color);
}

.grid-header h3 {
  margin: 0;
  font-size: 16px;
  font-weight: 600;
  color: var(--text-primary);
}

.selection-info {
  display: flex;
  align-items: center;
  gap: 16px;
}

.selected-count {
  color: var(--text-secondary);
  font-size: 13px;
}

.chart-grid {
  overflow: auto;
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(240px, 1fr));
  gap: 16px;
  align-content: start;
}

.chart-item {
  position: relative;
  display: grid;
  grid-template-rows: auto 1fr auto;
  gap: 8px;
  padding: 12px;
  border: 2px solid var(--border-color);
  border-radius: 8px;
  background: var(--bg-elevated);
  cursor: pointer;
  transition: all 0.2s;
}

.chart-item:hover {
  border-color: var(--accent);
  box-shadow: var(--shadow-sm);
}

.chart-item.selected {
  border-color: var(--accent);
  background: color-mix(in srgb, var(--accent) 10%, var(--bg-elevated));
}

.chart-checkbox {
  position: absolute;
  top: 8px;
  right: 8px;
}

.chart-preview {
  display: grid;
  place-items: center;
  height: 120px;
  border: 1px solid var(--border-color);
  border-radius: 6px;
  background: var(--bg-panel);
}

.preview-placeholder {
  display: grid;
  place-items: center;
  gap: 8px;
  color: var(--text-muted);
  text-align: center;
}

.preview-placeholder i {
  font-size: 32px;
}

.preview-placeholder span {
  font-size: 13px;
}

.chart-info {
  display: grid;
  gap: 4px;
}

.chart-title {
  color: var(--text-primary);
  font-size: 14px;
  font-weight: 500;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.chart-sql {
  color: var(--text-secondary);
  font-size: 12px;
  font-family: 'Consolas', 'Monaco', monospace;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.empty-state,
.empty-prompt {
  grid-column: 1 / -1;
  display: grid;
  place-items: center;
  padding: 48px;
  color: var(--text-muted);
  text-align: center;
}

.empty-prompt {
  display: grid;
  gap: 12px;
}

.empty-prompt i {
  font-size: 48px;
  color: var(--text-muted);
}

.empty-prompt p {
  margin: 0;
  font-size: 14px;
}

.drawer-footer {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 16px 0;
}

.footer-info {
  color: var(--text-secondary);
  font-size: 14px;
}

.footer-info strong {
  color: var(--accent);
  font-size: 16px;
}

.footer-actions {
  display: flex;
  gap: 8px;
}
</style>
