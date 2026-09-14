<template>
  <div class="bi-dashboard">
    <!-- List view -->
    <div v-if="view === 'list'" class="dashboard-list">
      <div class="list-header">
        <el-input
          v-model="searchKeyword"
          placeholder="搜索看板..."
          clearable
          prefix-icon="Search"
          style="width: 280px"
          @input="loadDashboards"
        />
        <el-button type="primary" @click="createNew">
          <i class="el-icon-plus" /> 新建看板
        </el-button>
      </div>

      <div v-loading="loading" class="dashboard-grid">
        <div
          v-for="board in dashboards"
          :key="board.id"
          class="dashboard-card"
          @click="openDashboard(board.id!)"
        >
          <div class="card-header">
            <h3>{{ board.name }}</h3>
            <div class="card-actions" @click.stop>
              <el-button link size="small" @click="editDashboard(board.id!)">
                <i class="el-icon-edit" />
              </el-button>
              <el-button link size="small" type="danger" @click="confirmDelete(board)">
                <i class="el-icon-delete" />
              </el-button>
            </div>
          </div>
          <p v-if="board.description" class="card-description">{{ board.description }}</p>
          <div class="card-footer">
            <span class="widget-count">{{ getWidgetCount(board) }} 个部件</span>
            <span class="update-time">{{ formatTime(board.updateTime) }}</span>
          </div>
        </div>

        <div v-if="!loading && dashboards.length === 0" class="empty-state">
          <p>{{ searchKeyword ? '未找到匹配的看板' : '还没有看板，点击右上角新建一个' }}</p>
        </div>
      </div>
    </div>

    <!-- Editor view -->
    <div v-else-if="view === 'editor'" class="dashboard-editor">
      <div class="editor-toolbar">
        <el-button link @click="backToList">
          <i class="el-icon-arrow-left" /> 返回
        </el-button>
        <div class="editor-title">
          <el-input
            v-model="currentDashboard.name"
            placeholder="看板名称"
            style="width: 240px"
          />
          <el-input
            v-model="currentDashboard.description"
            placeholder="描述（可选）"
            style="width: 320px"
          />
        </div>
        <div class="editor-actions">
          <el-button @click="addWidget">
            <i class="el-icon-plus" /> 添加部件
          </el-button>
          <el-button :loading="refreshing" @click="refreshAll">
            <i class="el-icon-refresh" /> 刷新全部
          </el-button>
          <el-button type="primary" :loading="saving" @click="saveDashboard">
            保存
          </el-button>
        </div>
      </div>

      <div ref="gridContainerRef" class="grid-container is-editing">
        <div
          v-for="widget in widgets"
          :key="widget.i"
          class="grid-item"
          :class="{
            'is-layout-active': layoutInteraction?.widgetId === widget.i,
            'is-dragging': layoutInteraction?.mode === 'move' && layoutInteraction.widgetId === widget.i,
            'is-resizing': layoutInteraction?.mode === 'resize' && layoutInteraction.widgetId === widget.i
          }"
          :style="getWidgetStyle(widget)"
          :data-widget-id="widget.i"
        >
          <div class="widget-header widget-drag-handle" @pointerdown="startWidgetMove($event, widget)">
            <span class="widget-title">{{ widget.title || '未命名部件' }}</span>
            <div class="widget-controls" @pointerdown.stop>
              <el-button link size="small" @click="configureWidget(widget)">
                <i class="el-icon-setting" />
              </el-button>
              <el-button link size="small" type="danger" @click="removeWidget(widget.i)">
                <i class="el-icon-close" />
              </el-button>
            </div>
          </div>
          <div v-loading="widgetLoading[widget.i]" class="widget-body">
            <div v-if="widgetErrors[widget.i]" class="widget-error">
              {{ widgetErrors[widget.i] }}
            </div>
            <ChartCanvas
              v-else-if="widgetData[widget.i]"
              :data="widgetData[widget.i]"
              :mode="widget.chartMode || 'bar'"
              :show-label="widget.showLabel !== false"
            />
            <div v-else class="widget-placeholder">
              点击右上角配置部件
            </div>
          </div>
          <button
            type="button"
            class="widget-resize-handle"
            :aria-label="`调整${widget.title || '未命名部件'}大小`"
            @pointerdown.stop.prevent="startWidgetResize($event, widget)"
          />
        </div>
      </div>
    </div>

    <!-- Read-only view -->
    <div v-else-if="view === 'view'" class="dashboard-view">
      <div class="view-toolbar">
        <el-button link @click="backToList">
          <i class="el-icon-arrow-left" /> 返回
        </el-button>
        <div class="view-title">
          <h2>{{ currentDashboard.name }}</h2>
          <p v-if="currentDashboard.description">{{ currentDashboard.description }}</p>
        </div>
        <div class="view-actions">
          <span v-if="lastRefreshTime" class="refresh-time">
            最后刷新：{{ formatTime(lastRefreshTime) }}
          </span>
          <el-button :loading="refreshing" @click="refreshAll">
            <i class="el-icon-refresh" /> 刷新
          </el-button>
          <el-button @click="exportHtmlReport">
            <i class="el-icon-download" /> 导出 HTML
          </el-button>
          <el-button @click="editDashboard(currentDashboard.id!)">
            <i class="el-icon-edit" /> 编辑
          </el-button>
        </div>
      </div>

      <div class="grid-container">
        <div
          v-for="widget in widgets"
          :key="widget.i"
          class="grid-item"
          :style="getWidgetStyle(widget)"
        >
          <div class="widget-header">
            <span class="widget-title">{{ widget.title || '未命名部件' }}</span>
          </div>
          <div v-loading="widgetLoading[widget.i]" class="widget-body">
            <div v-if="widgetErrors[widget.i]" class="widget-error">
              {{ widgetErrors[widget.i] }}
            </div>
            <ChartCanvas
              v-else-if="widgetData[widget.i]"
              :data="widgetData[widget.i]"
              :mode="widget.chartMode || 'bar'"
              :show-label="widget.showLabel !== false"
            />
          </div>
        </div>
      </div>
    </div>

    <!-- Widget configuration dialog -->
    <el-dialog
      v-model="showWidgetConfig"
      title="配置部件"
      width="600px"
      append-to-body
    >
      <el-form v-if="editingWidget" label-width="100px">
        <el-form-item label="标题">
          <el-input v-model="editingWidget.title" placeholder="部件标题" />
        </el-form-item>
        <el-form-item label="数据源">
          <el-select v-model="editingWidget.dataSourceId" placeholder="选择数据源">
            <el-option
              v-for="ds in dataSources"
              :key="ds.id"
              :label="ds.name"
              :value="ds.id"
            />
          </el-select>
        </el-form-item>
        <el-form-item label="数据库">
          <el-input v-model="editingWidget.databaseName" placeholder="数据库名称" />
        </el-form-item>
        <el-form-item label="SQL">
          <el-input
            v-model="editingWidget.sql"
            type="textarea"
            :rows="6"
            placeholder="SELECT * FROM ..."
          />
        </el-form-item>
        <el-form-item label="图表类型">
          <el-radio-group v-model="editingWidget.chartMode">
            <el-radio-button label="bar">条形图</el-radio-button>
            <el-radio-button label="column">柱状图</el-radio-button>
            <el-radio-button label="line">折线图</el-radio-button>
            <el-radio-button label="pie">饼图</el-radio-button>
            <el-radio-button label="table">表格</el-radio-button>
          </el-radio-group>
        </el-form-item>
        <el-form-item label="显示标签">
          <el-switch v-model="editingWidget.showLabel" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="showWidgetConfig = false">取消</el-button>
        <el-button type="primary" @click="saveWidgetConfig">确定</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { ref, reactive, onMounted, onBeforeUnmount } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import type { BiDashboard, DashboardWidget } from '@/api/bi-dashboard'
import {
  listDashboards,
  getDashboard,
  createDashboard,
  updateDashboard,
  deleteDashboard,
  parseLayout
} from '@/api/bi-dashboard'
import { getDataSourceList } from '@/api/datasource'
import { executeSelect } from '@/api/sql'
import { buildChartData, type ChartData } from '@/utils/chartData'
import { buildDashboardHtmlReport } from '@/utils/biDashboardExport'
import { saveText } from '@/utils/fileDownload'
import ChartCanvas from '@/components/charts/ChartCanvas.vue'

type ViewMode = 'list' | 'editor' | 'view'

const view = ref<ViewMode>('list')
const searchKeyword = ref('')
const loading = ref(false)
const saving = ref(false)
const refreshing = ref(false)
const dashboards = ref<BiDashboard[]>([])
const currentDashboard = reactive<BiDashboard>({ name: '', description: '', layout: '[]' })
const widgets = ref<DashboardWidget[]>([])
const widgetData = ref<Record<string, ChartData>>({})
const widgetErrors = ref<Record<string, string>>({})
const widgetLoading = ref<Record<string, boolean>>({})
const lastRefreshTime = ref<string>()
const dataSources = ref<any[]>([])
const showWidgetConfig = ref(false)
const editingWidget = ref<DashboardWidget>()
const gridContainerRef = ref<HTMLElement | null>(null)

type LayoutInteractionMode = 'move' | 'resize'
interface LayoutInteraction {
  mode: LayoutInteractionMode
  widgetId: string
  startClientX: number
  startClientY: number
  startX: number
  startY: number
  startW: number
  startH: number
  columnWidth: number
  rowHeight: number
}

const layoutInteraction = ref<LayoutInteraction | null>(null)
const GRID_COLUMNS = 12
const GRID_GAP = 16
const GRID_ROW_HEIGHT = 60
const MIN_WIDGET_WIDTH = 2
const MIN_WIDGET_HEIGHT = 2

let nextWidgetId = 1
let latestDashboardListRequest = 0

onMounted(async () => {
  await loadDashboards()
  await loadDataSources()
})

onBeforeUnmount(() => stopLayoutInteraction())

async function loadDashboards() {
  const requestId = ++latestDashboardListRequest
  loading.value = true
  try {
    const keyword = searchKeyword.value.trim() || undefined
    const result = await listDashboards(keyword)
    if (requestId === latestDashboardListRequest) {
      dashboards.value = result
    }
  } catch (err: any) {
    if (requestId === latestDashboardListRequest) {
      ElMessage.error(err.message || '加载看板列表失败')
    }
  } finally {
    if (requestId === latestDashboardListRequest) {
      loading.value = false
    }
  }
}

async function loadDataSources() {
  try {
    dataSources.value = await getDataSourceList()
  } catch (err: any) {
    console.error('加载数据源失败', err)
  }
}

function getWidgetCount(board: BiDashboard): number {
  try {
    return parseLayout(board.layout).length
  } catch {
    return 0
  }
}

function formatTime(time?: string): string {
  if (!time) return ''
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

function createNew() {
  Object.assign(currentDashboard, { id: undefined, name: '新看板', description: '', layout: '[]' })
  widgets.value = []
  widgetData.value = {}
  widgetErrors.value = {}
  widgetLoading.value = {}
  view.value = 'editor'
}

async function openDashboard(id: number) {
  loading.value = true
  try {
    const board = await getDashboard(id)
    Object.assign(currentDashboard, board)
    widgets.value = parseLayout(board.layout)
    view.value = 'view'
    await refreshAll()
  } catch (err: any) {
    ElMessage.error(err.message || '打开看板失败')
  } finally {
    loading.value = false
  }
}

async function editDashboard(id: number) {
  loading.value = true
  try {
    const board = await getDashboard(id)
    Object.assign(currentDashboard, board)
    widgets.value = parseLayout(board.layout)
    widgetData.value = {}
    widgetErrors.value = {}
    widgetLoading.value = {}
    view.value = 'editor'
    // Load widget data in editor too
    await refreshAll()
  } catch (err: any) {
    ElMessage.error(err.message || '编辑看板失败')
  } finally {
    loading.value = false
  }
}

function confirmDelete(board: BiDashboard) {
  ElMessageBox.confirm(`确定删除看板"${board.name}"？`, '删除确认', {
    type: 'warning',
    confirmButtonText: '删除',
    cancelButtonText: '取消'
  })
    .then(() => doDelete(board.id!))
    .catch(() => {})
}

async function doDelete(id: number) {
  try {
    await deleteDashboard(id)
    ElMessage.success('删除成功')
    await loadDashboards()
  } catch (err: any) {
    ElMessage.error(err.message || '删除失败')
  }
}

function addWidget() {
  const widget: DashboardWidget = {
    i: `widget-${nextWidgetId++}`,
    x: 0,
    y: widgets.value.length * 4,
    w: 6,
    h: 4,
    title: '',
    sql: '',
    dataSourceId: 0,
    chartMode: 'bar'
  }
  widgets.value.push(widget)
}

function removeWidget(id: string) {
  const index = widgets.value.findIndex((w) => w.i === id)
  if (index >= 0) {
    widgets.value.splice(index, 1)
    delete widgetData.value[id]
    delete widgetErrors.value[id]
    delete widgetLoading.value[id]
  }
}

function configureWidget(widget: DashboardWidget) {
  editingWidget.value = { ...widget }
  showWidgetConfig.value = true
}

function saveWidgetConfig() {
  if (!editingWidget.value) return
  const index = widgets.value.findIndex((w) => w.i === editingWidget.value!.i)
  if (index >= 0) {
    widgets.value[index] = { ...editingWidget.value }
    // Reload this widget's data
    executeWidget(widgets.value[index])
  }
  showWidgetConfig.value = false
}

async function saveDashboard() {
  if (!currentDashboard.name.trim()) {
    ElMessage.warning('请输入看板名称')
    return
  }
  saving.value = true
  try {
    const payload: BiDashboard = {
      ...currentDashboard,
      layout: JSON.stringify(widgets.value)
    }
    if (currentDashboard.id) {
      await updateDashboard(currentDashboard.id, payload)
      ElMessage.success('保存成功')
    } else {
      const created = await createDashboard(payload)
      currentDashboard.id = created.id
      ElMessage.success('创建成功')
    }
  } catch (err: any) {
    ElMessage.error(err.message || '保存失败')
  } finally {
    saving.value = false
  }
}

async function exportHtmlReport() {
  if (!currentDashboard.id) return
  const html = buildDashboardHtmlReport(
    currentDashboard,
    widgets.value.map(widget => ({
      widget,
      data: widgetData.value[widget.i],
      error: widgetErrors.value[widget.i]
    })),
    lastRefreshTime.value
  )
  const safeName = currentDashboard.name.trim().replace(/[\\/:*?"<>|]+/g, '_') || 'bi-dashboard'
  try {
    const saved = await saveText(`${safeName}.html`, html, 'text/html')
    if (saved) ElMessage.success('报表已导出')
  } catch (err: any) {
    ElMessage.error(err.message || '导出失败')
  }
}

async function refreshAll() {
  refreshing.value = true
  const promises = widgets.value.map((w) => executeWidget(w))
  await Promise.allSettled(promises)
  refreshing.value = false
  lastRefreshTime.value = new Date().toISOString()
}

async function executeWidget(widget: DashboardWidget) {
  if (!widget.sql || !widget.dataSourceId) return
  widgetLoading.value[widget.i] = true
  delete widgetErrors.value[widget.i]
  try {
    const result = await executeSelect({
      dataSourceId: widget.dataSourceId,
      databaseName: widget.databaseName,
      schemaName: widget.schemaName,
      sql: widget.sql,
      offset: 0,
      limit: 500
    })
    const chartData = buildChartData(result.data, result.columns, {
      thousandsColumns: widget.thousandsColumns || []
    })
    widgetData.value[widget.i] = chartData
  } catch (err: any) {
    delete widgetData.value[widget.i]
    widgetErrors.value[widget.i] = err.message || '执行失败'
  } finally {
    widgetLoading.value[widget.i] = false
  }
}

function getWidgetStyle(widget: DashboardWidget) {
  const x = Math.max(0, Math.min(GRID_COLUMNS - 1, Math.round(widget.x)))
  const width = Math.max(MIN_WIDGET_WIDTH, Math.min(GRID_COLUMNS - x, Math.round(widget.w)))
  const y = Math.max(0, Math.round(widget.y))
  const height = Math.max(MIN_WIDGET_HEIGHT, Math.round(widget.h))
  return {
    gridColumn: `${x + 1} / span ${width}`,
    gridRow: `${y + 1} / span ${height}`,
    minHeight: `${height * GRID_ROW_HEIGHT + (height - 1) * GRID_GAP}px`
  }
}

function startWidgetMove(event: PointerEvent, widget: DashboardWidget) {
  if (event.button !== 0 || (event.target as HTMLElement).closest('.widget-controls')) return
  startLayoutInteraction(event, widget, 'move')
}

function startWidgetResize(event: PointerEvent, widget: DashboardWidget) {
  if (event.button !== 0) return
  startLayoutInteraction(event, widget, 'resize')
}

function startLayoutInteraction(event: PointerEvent, widget: DashboardWidget, mode: LayoutInteractionMode) {
  const grid = gridContainerRef.value
  if (!grid) return
  const availableWidth = grid.clientWidth - GRID_GAP * (GRID_COLUMNS - 1)
  const columnWidth = availableWidth / GRID_COLUMNS
  if (columnWidth <= 0) return

  event.preventDefault()
  layoutInteraction.value = {
    mode,
    widgetId: widget.i,
    startClientX: event.clientX,
    startClientY: event.clientY,
    startX: widget.x,
    startY: widget.y,
    startW: widget.w,
    startH: widget.h,
    columnWidth,
    rowHeight: GRID_ROW_HEIGHT + GRID_GAP
  }
  window.addEventListener('pointermove', onLayoutPointerMove)
  window.addEventListener('pointerup', stopLayoutInteraction)
  window.addEventListener('pointercancel', stopLayoutInteraction)
}

function onLayoutPointerMove(event: PointerEvent) {
  const interaction = layoutInteraction.value
  if (!interaction) return
  const widget = widgets.value.find(item => item.i === interaction.widgetId)
  if (!widget) return

  const deltaColumns = Math.round((event.clientX - interaction.startClientX) / (interaction.columnWidth + GRID_GAP))
  const deltaRows = Math.round((event.clientY - interaction.startClientY) / interaction.rowHeight)
  if (interaction.mode === 'move') {
    widget.x = Math.max(0, Math.min(GRID_COLUMNS - widget.w, interaction.startX + deltaColumns))
    widget.y = Math.max(0, interaction.startY + deltaRows)
  } else {
    widget.w = Math.max(MIN_WIDGET_WIDTH, Math.min(GRID_COLUMNS - widget.x, interaction.startW + deltaColumns))
    widget.h = Math.max(MIN_WIDGET_HEIGHT, interaction.startH + deltaRows)
  }
}

function stopLayoutInteraction() {
  layoutInteraction.value = null
  window.removeEventListener('pointermove', onLayoutPointerMove)
  window.removeEventListener('pointerup', stopLayoutInteraction)
  window.removeEventListener('pointercancel', stopLayoutInteraction)
}

function backToList() {
  view.value = 'list'
  loadDashboards()
}
</script>

<style scoped>
.bi-dashboard {
  height: 100%;
  display: grid;
  grid-template-rows: 1fr;
  overflow: hidden;
}

.dashboard-list {
  display: grid;
  grid-template-rows: auto 1fr;
  gap: 16px;
  padding: 16px;
  overflow: hidden;
}

.list-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.dashboard-grid {
  overflow: auto;
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(280px, 1fr));
  gap: 16px;
  align-content: start;
}

.dashboard-card {
  padding: 16px;
  border: 1px solid var(--border-color);
  border-radius: 8px;
  background: var(--bg-elevated);
  cursor: pointer;
  transition: all 0.2s;
}

.dashboard-card:hover {
  border-color: var(--accent);
  box-shadow: var(--shadow-accent);
}

.card-header {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  margin-bottom: 8px;
}

.card-header h3 {
  margin: 0;
  font-size: 16px;
  font-weight: 600;
  color: var(--text-primary);
}

.card-actions {
  display: flex;
  gap: 4px;
}

.card-description {
  margin: 0 0 12px;
  color: var(--text-secondary);
  font-size: 13px;
  line-height: 1.5;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.card-footer {
  display: flex;
  justify-content: space-between;
  padding-top: 12px;
  border-top: 1px solid var(--border-color);
  font-size: 12px;
  color: var(--text-muted);
}

.empty-state {
  grid-column: 1 / -1;
  display: grid;
  place-items: center;
  padding: 48px;
  color: var(--text-muted);
}

.dashboard-editor,
.dashboard-view {
  display: grid;
  grid-template-rows: auto 1fr;
  gap: 16px;
  overflow: hidden;
}

.editor-toolbar,
.view-toolbar {
  display: flex;
  align-items: center;
  gap: 16px;
  padding: 12px 16px;
  border-bottom: 1px solid var(--border-color);
  background: var(--bg-elevated);
}

.editor-title,
.view-title {
  flex: 1;
  display: flex;
  align-items: center;
  gap: 12px;
}

.view-title h2 {
  margin: 0;
  font-size: 18px;
  font-weight: 600;
}

.view-title p {
  margin: 0;
  color: var(--text-secondary);
  font-size: 13px;
}

.editor-actions,
.view-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.refresh-time {
  margin-right: 8px;
  color: var(--text-muted);
  font-size: 12px;
}

.grid-container {
  overflow: auto;
  display: grid;
  grid-template-columns: repeat(12, 1fr);
  gap: 16px;
  padding: 16px;
  align-content: start;
}

.grid-item {
  position: relative;
  display: grid;
  grid-template-rows: auto 1fr;
  border: 1px solid var(--border-color);
  border-radius: 8px;
  background: var(--bg-elevated);
  overflow: hidden;
  transition: border-color 0.15s, box-shadow 0.15s;
}

.grid-item.is-layout-active {
  z-index: 2;
  border-color: var(--accent);
  box-shadow: var(--shadow-accent);
  user-select: none;
}

.is-editing .widget-drag-handle {
  cursor: grab;
  touch-action: none;
}

.grid-item.is-dragging .widget-drag-handle {
  cursor: grabbing;
}

.widget-resize-handle {
  position: absolute;
  right: 3px;
  bottom: 3px;
  width: 18px;
  height: 18px;
  padding: 0;
  border: 0;
  background: linear-gradient(135deg, transparent 45%, var(--text-muted) 46% 54%, transparent 55% 65%, var(--text-muted) 66% 74%, transparent 75%);
  cursor: nwse-resize;
  touch-action: none;
}

.widget-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 12px 16px;
  border-bottom: 1px solid var(--border-color);
  background: var(--bg-panel);
}

.widget-title {
  font-size: 14px;
  font-weight: 600;
  color: var(--text-primary);
}

.widget-controls {
  display: flex;
  gap: 4px;
}

.widget-body {
  position: relative;
  min-height: 200px;
  padding: 12px;
  overflow: auto;
}

.widget-placeholder,
.widget-error {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  color: var(--text-muted);
  font-size: 13px;
}

.widget-error {
  color: var(--danger);
}
</style>
