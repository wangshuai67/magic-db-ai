<template>
  <article class="ask-turn" :class="`is-${turn.status}`">
    <div class="turn-question">
      <div class="question-avatar">
        <el-icon :size="24" color="var(--primary)"><User /></el-icon>
      </div>
      <span class="question-bubble">{{ turn.question }}</span>
    </div>

    <div class="turn-body">
      <div class="answer-avatar">
        <svg viewBox="0 0 24 24" width="24" height="24" fill="none" aria-hidden="true">
          <!-- 天线 -->
          <path d="M12 2.4v2.6" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>
          <circle cx="12" cy="2.2" r="1.35" fill="currentColor"/>
          <!-- 头部 -->
          <rect x="4" y="5.6" width="16" height="12.2" rx="4.2" stroke="currentColor" stroke-width="1.6"/>
          <!-- 眼睛 -->
          <circle cx="9.1" cy="11" r="1.5" fill="currentColor"/>
          <circle cx="14.9" cy="11" r="1.5" fill="currentColor"/>
          <!-- 微笑 -->
          <path d="M9.4 14.7c.7.7 1.6 1.05 2.6 1.05s1.9-.35 2.6-1.05"
                stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
          <!-- 耳部 -->
          <path d="M2.1 10.4v2.6M21.9 10.4v2.6" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>
        </svg>
      </div>
      <div class="answer-content">
        <div v-if="turn.status === 'running'" class="turn-running">
          <el-skeleton animated :rows="3" />
        </div>

        <template v-else>
        <div v-if="turn.status === 'error'" class="turn-error">
          <strong>{{ t('askData.executeFailed') }}</strong>
          <p>{{ turn.error || t('askData.unknownError') }}</p>
        </div>

        <div v-if="turn.autoFixed" class="autofix-card">
          <div class="evidence-title">{{ t('askData.autoFixed') }}</div>
          <p>{{ turn.autoFixReason || t('askData.autoFixedNoReason') }}</p>
          <details v-if="turn.originalSql" class="sql-details">
            <summary>{{ t('askData.originalSql') }}</summary>
            <pre>{{ turn.originalSql }}</pre>
          </details>
        </div>

        <div v-if="turn.repairFixedSql" class="repair-card">
          <div class="evidence-title">{{ t('askData.repairTitle') }}</div>
          <p>{{ turn.repairReason || t('askData.repairHint') }}</p>
          <pre>{{ turn.repairFixedSql }}</pre>
          <div class="sql-actions">
            <el-button size="small" @click="copyText(turn.repairFixedSql)">{{ t('askData.copyFixedSql') }}</el-button>
            <el-button size="small" @click="emit('open-workbench', turn.repairFixedSql)">{{ t('askData.openInWorkbench') }}</el-button>
          </div>
        </div>

        <BaseAnswerCard
          v-if="turn.answer"
          class="answer-text"
          :answer="turn.answer"
          :follow-ups="turn.followUps"
          @follow-up="onBaseAnswerFollowUp"
        />

        <div v-if="turn.answerMeta" class="evidence-card">
          <div class="evidence-title">{{ t('askData.evidenceTitle') }}</div>
          <div class="evidence-grid">
            <span>{{ t('askData.evidenceTables') }}{{ displayList(turn.answerMeta.usedTables) }}</span>
            <span>{{ t('askData.evidenceColumns') }}{{ displayList(turn.answerMeta.usedColumns) }}</span>
            <span>{{ t('askData.evidenceRows') }}{{ turn.answerMeta.rowCount }}</span>
            <span>{{ t('askData.evidenceSample') }}{{ turn.answerMeta.sampleRange }}</span>
            <span v-if="turn.elapsedMs !== undefined">{{ t('askData.evidenceSqlElapsed', { ms: turn.elapsedMs }) }}</span>
            <span>{{ t('askData.evidenceAiElapsed', { ms: turn.answerMeta.aiElapsedMs }) }}</span>
          </div>
          <div class="evidence-note">{{ turn.answerMeta.confidence }}</div>
        </div>

        <details v-if="turn.sql" class="sql-details sql-block">
          <summary>{{ t('askData.sqlBlockTitle') }}</summary>
          <pre>{{ turn.sql }}</pre>
          <p v-if="turn.explanation" class="explain-text">{{ turn.explanation }}</p>
          <div class="sql-actions">
            <el-button size="small" @click="copyText(turn.sql)">{{ t('askData.copySql') }}</el-button>
            <el-button size="small" @click="emit('open-workbench', turn.sql)">{{ t('askData.openInWorkbench') }}</el-button>
            <el-button size="small" @click="emit('save-sql', turn)">{{ t('askData.saveQuery') }}</el-button>
          </div>
        </details>

        <div v-if="turn.status === 'done'" class="turn-result">
          <template v-if="result">
            <el-tabs v-model="activeTab" class="turn-tabs">
              <el-tab-pane :label="t('askData.resultTab')" name="result">
                <div class="tab-pane-body">
                  <div class="tab-toolbar">
                    <span class="panel-meta">{{ resultMeta }}</span>
                    <el-dropdown trigger="click" @command="onResultExport">
                      <el-button size="small" :icon="Download" :disabled="!resultRows.length">
                        {{ t('askData.export') }}
                        <el-icon class="el-icon--right"><ArrowDown /></el-icon>
                      </el-button>
                      <template #dropdown>
                        <el-dropdown-menu>
                          <el-dropdown-item command="csv">{{ t('askData.exportCsv') }}</el-dropdown-item>
                          <el-dropdown-item command="excel">{{ t('askData.exportExcel') }}</el-dropdown-item>
                          <el-dropdown-item command="json">{{ t('askData.exportJson') }}</el-dropdown-item>
                        </el-dropdown-menu>
                      </template>
                    </el-dropdown>
                  </div>
                  <DataGrid
                    v-if="resultRows.length"
                    class="result-grid"
                    :columns="gridColumns"
                    :rows="resultRows"
                    height="280px"
                    row-selection="none"
                    show-column-settings
                    :persistence-key="`ask-data-result-${turn.id}`"
                  />
                  <div v-else class="empty-result">{{ t('askData.emptyResult') }}</div>
                </div>
              </el-tab-pane>

              <el-tab-pane :label="t('askData.chartTab')" name="chart">
                <div class="tab-pane-body">
                  <ChartToolbar
                    v-if="chartData.points.length"
                    :chart-mode="currentChartMode"
                    :show-label="true"
                    :thousands-columns="[]"
                    :columns="result?.columns || []"
                    :data="resultRows"
                    :sql="turn.sql"
                    @update:chart-mode="onChartModeChange"
                    @export="onChartExportCommand"
                    @add-to-dashboard="emit('add-to-dashboard', turn.id, currentChartMode)"
                    @open-workbench="turn.sql && emit('open-workbench', turn.sql)"
                    @quick-question="(q: string) => emit('follow-up', q)"
                  />
                  <div v-else class="tab-toolbar">
                    <span class="panel-meta">{{ chartTitle }}</span>
                  </div>
                  <div class="chart-context-area" @contextmenu.prevent.stop="onChartContextMenu">
                  <div v-if="chartData.points.length && currentChartMode === 'bar'" class="chart-list">
                    <div v-for="item in chartData.points" :key="item.label" class="chart-row">
                      <span class="chart-label" :title="item.label">{{ item.label }}</span>
                      <div class="chart-track">
                        <div class="chart-bar" :style="{ width: `${item.percent}%` }" />
                      </div>
                      <strong class="chart-value">{{ item.displayValue }}</strong>
                    </div>
                  </div>
                  <div v-else-if="chartData.points.length && currentChartMode === 'column'" class="chart-column-list">
                    <div v-for="item in chartData.points" :key="item.label" class="chart-column-item">
                      <div class="chart-column-track">
                        <div class="chart-column-bar" :style="{ height: `${item.percent}%` }" />
                      </div>
                      <span class="chart-column-label" :title="item.label">{{ item.label }}</span>
                      <strong>{{ item.displayValue }}</strong>
                    </div>
                  </div>
                  <div v-else-if="chartData.points.length && currentChartMode === 'line'" class="chart-line-panel">
                    <svg viewBox="0 0 640 240" role="img" aria-label="折线图">
                      <line x1="36" y1="204" x2="612" y2="204" class="chart-axis" />
                      <line x1="36" y1="28" x2="36" y2="204" class="chart-axis" />
                      <polyline :points="chartLinePolyline" class="chart-line" />
                      <circle
                        v-for="point in chartLineDots"
                        :key="point.label"
                        :cx="point.x"
                        :cy="point.y"
                        r="4"
                        class="chart-line-dot"
                      />
                    </svg>
                    <div class="chart-line-legend">
                      <span v-for="point in chartLineDots" :key="point.label">
                        {{ point.label }}：{{ point.displayValue }}
                      </span>
                    </div>
                  </div>
                  <div v-else-if="chartData.points.length && currentChartMode === 'pie'" class="chart-pie-panel">
                    <div class="chart-pie" :style="chartPieStyle">
                      <div class="chart-pie-hole">
                        <strong>{{ chartData.points.length }}</strong>
                        <span>{{ t('askData.pieItemCount') }}</span>
                      </div>
                    </div>
                    <div class="chart-pie-legend">
                      <div v-for="item in chartPieLegend" :key="item.label" class="chart-pie-legend-item">
                        <i :style="{ background: item.color }" />
                        <span :title="item.label">{{ item.label }}</span>
                        <strong>{{ item.displayValue }}</strong>
                      </div>
                    </div>
                  </div>
                  <div v-else-if="chartData.points.length && currentChartMode === 'table'" class="chart-data-table">
                    <table>
                      <thead>
                        <tr>
                          <th>{{ chartData.categoryLabel }}</th>
                          <th>{{ chartData.metricLabel }}</th>
                          <th>{{ t('askData.shareColumn') }}</th>
                        </tr>
                      </thead>
                      <tbody>
                        <tr v-for="item in chartData.points" :key="item.label">
                          <td>{{ item.label }}</td>
                          <td>{{ item.displayValue }}</td>
                          <td>{{ item.percent }}%</td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                  <div v-else class="empty-result">{{ t('askData.noChartData') }}</div>
                  </div><!-- .chart-context-area -->
                </div>
              </el-tab-pane>
            </el-tabs>
          </template>
          <div v-else-if="turn.sql" class="stale-result">
            <span>{{ t('askData.resultStale') }}</span>
            <el-button size="small" type="primary" :loading="rerunning" :disabled="busy" @click="onRerun">
              {{ t('askData.rerun') }}
            </el-button>
          </div>
        </div>

        <div v-if="turn.status === 'done' && result" class="insight-actions">
          <el-button
            size="small"
            :loading="turn.analysisLoading"
            :disabled="busy"
            @click="emit('analyze-result', turn)"
          >
            AI 深度分析
          </el-button>
          <el-button
            size="small"
            :disabled="busy || chartData.points.length < 3"
            @click="emit('forecast-trend', turn)"
          >
            趋势预测
          </el-button>
        </div>

        <AnalysisCard v-if="turn.analysis" :analysis="turn.analysis" />
        <PredictionCard
          v-if="turn.forecast?.ok"
          :forecast="turn.forecast"
          :chart-mode="currentChartMode === 'table' || currentChartMode === 'pie' ? 'line' : currentChartMode"
          :category-label="chartData.categoryLabel"
          :metric-label="chartData.metricLabel"
        />

        <!-- 旧轮次追问按钮 -->
        <div v-if="turn.status === 'done' && turn.sql" class="turn-actions">
          <el-button size="small" :icon="ChatLineRound" @click="onAskAgain">
            基于此结果继续提问
          </el-button>
        </div>
      </template>
      </div><!-- .answer-content -->
    </div>

    <!-- 图表右键菜单 -->
    <Teleport to="body">
      <div
        v-if="contextMenu.visible"
        class="chart-context-menu"
        :style="{ left: `${contextMenu.x}px`, top: `${contextMenu.y}px` }"
      >
        <button
          v-for="item in contextMenuItems"
          :key="item.command"
          type="button"
          class="chart-context-item"
          :class="{ 'is-active': item.active, 'is-divided': item.divided }"
          @click="onContextMenuCommand(item.command)"
        >
          {{ item.label }}
        </button>
      </div>
    </Teleport>
  </article>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue'
import { ElMessage } from 'element-plus'
import { ArrowDown, Download, User, ChatLineRound } from '@element-plus/icons-vue'
import { useI18n } from 'vue-i18n'
import { downloadBlob, escapeCsvValue, useResultExport } from '../../utils/resultExport'
import DataGrid from '../datagrid/DataGrid.vue'
import ChartToolbar from './ChartToolbar.vue'
import BaseAnswerCard from './cards/BaseAnswerCard.vue'
import AnalysisCard from './cards/AnalysisCard.vue'
import PredictionCard from './cards/PredictionCard.vue'
import type { DataGridColumn } from '../datagrid/types'
import type { SqlResult } from '../../api/sql'
import type { AskChartMode, AskTurn } from '../../utils/askDataConversation'

const props = defineProps<{
  turn: AskTurn
  result: SqlResult | null
  busy: boolean
  rerunning?: boolean
}>()

const emit = defineEmits<{
  (e: 'follow-up', text: string): void
  (e: 'open-workbench', sql: string): void
  (e: 'save-sql', turn: AskTurn): void
  (e: 'rerun', turn: AskTurn): void
  (e: 'chart-mode-change', turn: AskTurn, mode: AskChartMode): void
  (e: 'add-to-dashboard', turnId: string, mode: AskChartMode): void
  (e: 'ask-again', turn: AskTurn): void
  (e: 'analyze-result', turn: AskTurn): void
  (e: 'forecast-trend', turn: AskTurn): void
}>()

const { t } = useI18n()

const CHART_COLOR_TOKENS: Array<[string, string]> = [
  ['--accent', '#5B8FF9'],
  ['--success', '#61DDAA'],
  ['--warning', '#F6BD16'],
  ['--accent-secondary', '#7262FD'],
  ['--ai-primary', '#9661BC'],
  ['--danger', '#F08BB4'],
  ['--accent-strong', '#3B73DE'],
  ['--ai-secondary', '#6366F1']
]

const activeTab = ref('result')

/* --- 图表右键菜单 --- */

const MENU_WIDTH = 168
const MENU_ROW_HEIGHT = 32

/* 图表导出画布尺寸，SVG 与 PNG 共用，保证两种导出一致 */
const CHART_EXPORT_WIDTH = 920
const CHART_EXPORT_HEIGHT = 520

const contextMenu = reactive({ visible: false, x: 0, y: 0 })

type ChartContextCommand =
  | 'mode-bar'
  | 'mode-column'
  | 'mode-line'
  | 'mode-pie'
  | 'mode-table'
  | 'export-svg'
  | 'export-csv'
  | 'export-png'
  | 'add-to-dashboard'
  | 'copy-sql'
  | 'open-workbench'

const contextMenuItems = computed(() => {
  const modes: Array<{ command: ChartContextCommand; label: string; mode: AskChartMode }> = [
    { command: 'mode-bar', label: t('askData.chartBar'), mode: 'bar' },
    { command: 'mode-column', label: t('askData.chartColumn'), mode: 'column' },
    { command: 'mode-line', label: t('askData.chartLine'), mode: 'line' },
    { command: 'mode-pie', label: t('askData.chartPie'), mode: 'pie' },
    { command: 'mode-table', label: t('askData.chartTable'), mode: 'table' }
  ]
  const items = modes.map(item => ({
    command: item.command,
    label: item.label,
    active: currentChartMode.value === item.mode,
    divided: false
  }))
  items.push(
    { command: 'export-svg', label: t('askData.exportChartSvg'), active: false, divided: true },
    { command: 'export-png', label: t('askData.exportChartPng'), active: false, divided: false },
    { command: 'export-csv', label: t('askData.exportChartCsv'), active: false, divided: false },
    { command: 'add-to-dashboard', label: t('askData.addToDashboard'), active: false, divided: true }
  )
  if (props.turn.sql) {
    items.push(
      { command: 'copy-sql', label: t('askData.copySql'), active: false, divided: true },
      { command: 'open-workbench', label: t('askData.openInWorkbench'), active: false, divided: false }
    )
  }
  return items
})

function onChartContextMenu(event: MouseEvent) {
  if (!chartData.value.points.length) return
  const rows = contextMenuItems.value.length
  const dividers = contextMenuItems.value.filter(item => item.divided).length
  /* 8 = 菜单上下 padding，4 = 每条分隔线的 margin-top */
  const height = rows * MENU_ROW_HEIGHT + dividers * 4 + 8
  /* 贴边时向内翻转，避免菜单被视口裁掉 */
  contextMenu.x = Math.min(event.clientX, Math.max(8, window.innerWidth - MENU_WIDTH - 8))
  contextMenu.y = Math.min(event.clientY, Math.max(8, window.innerHeight - height - 8))
  contextMenu.visible = true
}

function closeContextMenu() {
  contextMenu.visible = false
}

function onContextMenuCommand(command: ChartContextCommand) {
  closeContextMenu()
  switch (command) {
    case 'mode-bar': return onChartModeChange('bar')
    case 'mode-column': return onChartModeChange('column')
    case 'mode-line': return onChartModeChange('line')
    case 'mode-pie': return onChartModeChange('pie')
    case 'mode-table': return onChartModeChange('table')
    case 'export-svg': return onChartExportCommand('svg')
    case 'export-csv': return onChartExportCommand('csv')
    case 'export-png': return onChartExportCommand('png')
    case 'add-to-dashboard': return emit('add-to-dashboard', props.turn.id, currentChartMode.value)
    case 'copy-sql': return void copyText(props.turn.sql)
    case 'open-workbench': return props.turn.sql ? emit('open-workbench', props.turn.sql) : undefined
  }
}

/* 菜单打开期间才挂全局监听，关闭即摘除 */
watch(() => contextMenu.visible, visible => {
  if (visible) {
    window.addEventListener('click', closeContextMenu)
    window.addEventListener('contextmenu', closeContextMenu)
    window.addEventListener('resize', closeContextMenu)
    window.addEventListener('keydown', onContextMenuKeydown)
    document.addEventListener('scroll', closeContextMenu, true)
  } else {
    window.removeEventListener('click', closeContextMenu)
    window.removeEventListener('contextmenu', closeContextMenu)
    window.removeEventListener('resize', closeContextMenu)
    window.removeEventListener('keydown', onContextMenuKeydown)
    document.removeEventListener('scroll', closeContextMenu, true)
  }
})

function onContextMenuKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') closeContextMenu()
}

onBeforeUnmount(closeContextMenu)

const resultRows = computed<Record<string, unknown>[]>(() => props.result?.data || [])
const resultExportState = computed(() => ({
  columns: (props.result?.columns || []).map(column => ({ prop: column, label: column })),
  breadcrumb: ['AI问数', props.turn.question.slice(0, 24) || 'result'].filter(Boolean).join(' · ')
}))
const {
  exportCsv: exportResultCsv,
  exportJson: exportResultJson,
  exportXls: exportResultXls
} = useResultExport(resultExportState, resultRows)
const gridColumns = computed<DataGridColumn[]>(() => {
  const columns = props.result?.columns || []
  return columns.map(key => ({
    key,
    title: key,
    minWidth: 120,
    sortable: true
  }))
})

const resultMeta = computed(() => {
  if (!props.result) return ''
  const rows = props.result.totalRows ?? props.result.rowCount ?? resultRows.value.length
  const elapsed = props.result.executionTime ?? 0
  return `${rows} 行 · ${elapsed} ms`
})

const currentChartMode = computed<AskChartMode>(() => props.turn.chartMode || 'bar')
const chartData = computed(() => buildChartData(resultRows.value, props.result?.columns || []))
const chartModeOptions = computed(() => [
  { label: t('askData.chartBar'), value: 'bar' },
  { label: t('askData.chartColumn'), value: 'column' },
  { label: t('askData.chartLine'), value: 'line' },
  { label: t('askData.chartPie'), value: 'pie' },
  { label: t('askData.chartTable'), value: 'table' }
])
const chartTitle = computed(() => {
  if (!chartData.value.points.length) return t('askData.noData')
  return `${chartData.value.categoryLabel} / ${chartData.value.metricLabel}`
})
const chartLineDots = computed(() => {
  const points = chartData.value.points
  if (!points.length) return []
  const values = points.map(point => point.value)
  const min = Math.min(...values, 0)
  const max = Math.max(...values, 0)
  const range = max - min || 1
  const usableWidth = 576
  const step = points.length > 1 ? usableWidth / (points.length - 1) : 0
  return points.map((point, index) => ({
    ...point,
    x: 36 + step * index,
    y: 204 - ((point.value - min) / range) * 176
  }))
})
const chartLinePolyline = computed(() => chartLineDots.value.map(point => `${point.x},${point.y}`).join(' '))
const chartPieLegend = computed(() => chartData.value.points.map((point, index) => ({
  ...point,
  color: getChartColor(index)
})))
const chartPieStyle = computed(() => {
  const total = chartData.value.points.reduce((sum, point) => sum + Math.abs(point.value), 0)
  if (!total) return { background: 'var(--bg-elevated)' }
  let cursor = 0
  const segments = chartData.value.points.map((point, index) => {
    const start = cursor
    const end = cursor + (Math.abs(point.value) / total) * 100
    cursor = end
    return `${getChartColor(index)} ${start.toFixed(2)}% ${end.toFixed(2)}%`
  })
  return { background: `conic-gradient(${segments.join(', ')})` }
})

function onChartModeChange(mode: string | number | boolean | undefined) {
  emit('chart-mode-change', props.turn, String(mode) as AskChartMode)
}

function onRerun() {
  emit('rerun', props.turn)
}

function onAskAgain() {
  emit('ask-again', props.turn)
}

function onBaseAnswerFollowUp(text: string) {
  emit('follow-up', text)
}

function onResultExport(command: string) {
  if (command === 'csv') exportResultCsv()
  if (command === 'json') exportResultJson()
  if (command === 'excel') exportResultXls()
}

function onChartExportCommand(format: 'svg' | 'csv' | 'png') {
  if (!chartData.value.points.length) {
    ElMessage.warning(t('askData.noChartExport'))
    return
  }
  if (format === 'csv') {
    void exportChartCsv()
  } else if (format === 'svg') {
    void exportChartSvg()
  } else {
    void exportChartPng()
  }
}

function buildChartData(rows: Record<string, unknown>[], columns: string[]) {
  const fallback = {
    categoryLabel: t('askData.chartCategory'),
    metricLabel: t('askData.chartMetric'),
    points: [] as Array<{ label: string; value: number; displayValue: string; percent: number }>
  }
  if (!rows.length || !columns.length) return fallback

  const numericColumn = columns.find(column => rows.some(row => toNumber(row[column]) !== null))
  if (numericColumn) {
    const labelColumn = columns.find(column => column !== numericColumn) || numericColumn
    const points = rows
      .map((row, index) => {
        const value = toNumber(row[numericColumn]) ?? 0
        const rawLabel = row[labelColumn]
        return {
          label: rawLabel === null || rawLabel === undefined || rawLabel === '' ? `第 ${index + 1} 行` : String(rawLabel),
          value
        }
      })
      .slice(0, 12)
    return normalizeChartPoints(labelColumn, numericColumn, points)
  }

  const categoryColumn = columns[0]
  const grouped = new Map<string, number>()
  for (const row of rows) {
    const raw = row[categoryColumn]
    const label = raw === null || raw === undefined || raw === '' ? '空值' : String(raw)
    grouped.set(label, (grouped.get(label) || 0) + 1)
  }
  const points = Array.from(grouped, ([label, value]) => ({ label, value }))
    .sort((a, b) => b.value - a.value)
    .slice(0, 12)
  return normalizeChartPoints(categoryColumn, '记录数', points)
}

function normalizeChartPoints(categoryLabel: string, metricLabel: string, points: Array<{ label: string; value: number }>) {
  const max = Math.max(...points.map(item => Math.abs(item.value)), 0)
  return {
    categoryLabel,
    metricLabel,
    points: points.map(item => ({
      ...item,
      displayValue: formatChartValue(item.value),
      percent: max > 0 ? Math.max(4, Math.round((Math.abs(item.value) / max) * 100)) : 4
    }))
  }
}

function toNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string') {
    const normalized = value.trim().replace(/,/g, '')
    if (!normalized) return null
    const parsed = Number(normalized)
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
}

function formatChartValue(value: number) {
  if (Math.abs(value) >= 10000) return value.toLocaleString('zh-CN', { maximumFractionDigits: 0 })
  if (Number.isInteger(value)) return String(value)
  return value.toLocaleString('zh-CN', { maximumFractionDigits: 2 })
}

async function exportChartCsv() {
  const header = [chartData.value.categoryLabel, chartData.value.metricLabel, 'displayValue'].map(escapeCsvValue).join(',')
  const body = chartData.value.points
    .map(point => [point.label, point.value, point.displayValue].map(escapeCsvValue).join(','))
    .join('\n')
  const saved = await downloadBlob(`${buildExportBaseName()}-chart-${Date.now()}.csv`, '﻿' + header + '\n' + body, 'text/csv')
  if (saved) ElMessage.success(t('askData.chartCsvExported', { count: chartData.value.points.length }))
}

async function exportChartSvg() {
  const saved = await downloadBlob(`${buildExportBaseName()}-${currentChartMode.value}-${Date.now()}.svg`, buildChartSvg(), 'image/svg+xml')
  if (saved) ElMessage.success(t('askData.chartSvgExported'))
}

/**
 * 真正导出 PNG：把 buildChartSvg() 生成的独立 SVG 光栅化到 canvas 再编码为 PNG。
 * 不走 DOM 截图，导出结果与 SVG 导出完全一致，且不会带上滚动条/局部裁切。
 */
async function exportChartPng() {
  try {
    const blob = await rasterizeSvgToPng(buildChartSvg())
    const saved = await downloadBlob(`${buildExportBaseName()}-${currentChartMode.value}-${Date.now()}.png`, blob, 'image/png')
    if (saved) ElMessage.success(t('askData.chartPngExported'))
  } catch (error: any) {
    ElMessage.error(t('askData.chartPngFailed') + (error?.message ? `: ${error.message}` : ''))
  }
}

function rasterizeSvgToPng(svg: string, scale = 2): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }))
    const image = new Image()
    image.onload = () => {
      try {
        const canvas = document.createElement('canvas')
        canvas.width = CHART_EXPORT_WIDTH * scale
        canvas.height = CHART_EXPORT_HEIGHT * scale
        const ctx = canvas.getContext('2d')
        if (!ctx) throw new Error('canvas 2d context unavailable')
        ctx.scale(scale, scale)
        ctx.drawImage(image, 0, 0, CHART_EXPORT_WIDTH, CHART_EXPORT_HEIGHT)
        canvas.toBlob(result => {
          if (result) resolve(result)
          else reject(new Error('canvas.toBlob returned null'))
        }, 'image/png')
      } catch (error) {
        reject(error)
      } finally {
        URL.revokeObjectURL(url)
      }
    }
    image.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error('SVG rasterization failed'))
    }
    image.src = url
  })
}

function getCssToken(name: string, fallback: string) {
  if (typeof document === 'undefined') return fallback
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback
}

function getChartColors() {
  return CHART_COLOR_TOKENS.map(([token, fallback]) => getCssToken(token, fallback))
}

function getChartColor(index: number) {
  const colors = getChartColors()
  return colors[index % colors.length]
}

function getChartExportTheme() {
  return {
    bg: getCssToken('--bg-app', '#111827'),
    panel: getCssToken('--bg-elevated', '#1F2937'),
    panelAlt: getCssToken('--bg-panel', '#182233'),
    text: getCssToken('--text-primary', '#F8FAFC'),
    secondary: getCssToken('--text-secondary', '#CBD5E1'),
    muted: getCssToken('--text-muted', '#94A3B8'),
    border: getCssToken('--border-color', '#334155'),
    colors: getChartColors()
  }
}

type ChartExportTheme = ReturnType<typeof getChartExportTheme>

function buildExportBaseName() {
  return [props.turn.question.slice(0, 24) || 'ask-data', chartData.value.metricLabel || 'result']
    .join('-')
    .replace(/[\\/:*?"<>|\s]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 80) || 'ask-data'
}

function buildChartSvg() {
  const width = CHART_EXPORT_WIDTH
  const height = CHART_EXPORT_HEIGHT
  const points = chartData.value.points
  const title = escapeXml(chartTitle.value)
  const subtitle = escapeXml(`${chartModeOptions.value.find(item => item.value === currentChartMode.value)?.label || '图表'} · ${points.length} 项`)
  const theme = getChartExportTheme()
  const body = currentChartMode.value === 'line'
    ? buildLineSvg(points, theme)
    : currentChartMode.value === 'column'
      ? buildColumnSvg(points, theme)
      : currentChartMode.value === 'pie'
        ? buildPieSvg(points, theme)
        : currentChartMode.value === 'table'
          ? buildTableSvg(points, theme)
          : buildBarSvg(points, theme)
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
    `<rect width="100%" height="100%" fill="${theme.bg}"/>`,
    `<text x="32" y="42" fill="${theme.text}" font-family="Arial, sans-serif" font-size="20" font-weight="700">${title}</text>`,
    `<text x="32" y="68" fill="${theme.muted}" font-family="Arial, sans-serif" font-size="13">${subtitle}</text>`,
    body,
    '</svg>'
  ].join('')
}

function buildBarSvg(points: Array<{ label: string; value: number; displayValue: string; percent: number }>, theme: ChartExportTheme) {
  return points.map((point, index) => {
    const y = 100 + index * 30
    const width = Math.max(8, point.percent * 5.8)
    return [
      `<text x="32" y="${y + 16}" fill="${theme.secondary}" font-family="Arial, sans-serif" font-size="12">${escapeXml(truncateText(point.label, 26))}</text>`,
      `<rect x="230" y="${y}" width="${width}" height="18" rx="8" fill="${theme.colors[index % theme.colors.length]}"/>`,
      `<text x="${Math.min(820, 242 + width)}" y="${y + 14}" fill="${theme.text}" font-family="Arial, sans-serif" font-size="12">${escapeXml(point.displayValue)}</text>`
    ].join('')
  }).join('')
}

function buildColumnSvg(points: Array<{ label: string; value: number; displayValue: string; percent: number }>, theme: ChartExportTheme) {
  const slot = Math.min(70, 760 / Math.max(points.length, 1))
  return [
    `<line x1="58" y1="440" x2="880" y2="440" stroke="${theme.border}"/>`,
    ...points.map((point, index) => {
      const height = Math.max(8, point.percent * 3.1)
      const x = 70 + index * slot
      const y = 440 - height
      return [
        `<rect x="${x}" y="${y}" width="${Math.max(18, slot - 18)}" height="${height}" rx="6" fill="${theme.colors[index % theme.colors.length]}"/>`,
        `<text x="${x}" y="${Math.max(92, y - 8)}" fill="${theme.text}" font-family="Arial, sans-serif" font-size="11">${escapeXml(point.displayValue)}</text>`,
        `<text x="${x}" y="464" fill="${theme.secondary}" font-family="Arial, sans-serif" font-size="10">${escapeXml(truncateText(point.label, 8))}</text>`
      ].join('')
    })
  ].join('')
}

function buildLineSvg(points: Array<{ label: string; value: number; displayValue: string }>, theme: ChartExportTheme) {
  const values = points.map(point => point.value)
  const min = Math.min(...values, 0)
  const max = Math.max(...values, 0)
  const range = max - min || 1
  const step = points.length > 1 ? 760 / (points.length - 1) : 0
  const dots = points.map((point, index) => ({
    ...point,
    x: 70 + step * index,
    y: 430 - ((point.value - min) / range) * 300
  }))
  return [
    `<line x1="58" y1="430" x2="880" y2="430" stroke="${theme.border}"/>`,
    `<line x1="58" y1="100" x2="58" y2="430" stroke="${theme.border}"/>`,
    `<polyline points="${dots.map(point => `${point.x},${point.y}`).join(' ')}" fill="none" stroke="${theme.colors[0]}" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>`,
    ...dots.map((point, index) => [
      `<circle cx="${point.x}" cy="${point.y}" r="5" fill="${theme.colors[index % theme.colors.length]}"/>`,
      `<text x="${point.x - 18}" y="${Math.max(96, point.y - 12)}" fill="${theme.text}" font-family="Arial, sans-serif" font-size="11">${escapeXml(point.displayValue)}</text>`,
      `<text x="${point.x - 18}" y="456" fill="${theme.secondary}" font-family="Arial, sans-serif" font-size="10">${escapeXml(truncateText(point.label, 8))}</text>`
    ].join(''))
  ].join('')
}

function buildPieSvg(points: Array<{ label: string; value: number; displayValue: string }>, theme: ChartExportTheme) {
  const total = points.reduce((sum, point) => sum + Math.abs(point.value), 0) || 1
  let offset = 0
  const circles = points.map((point, index) => {
    const fraction = Math.abs(point.value) / total
    const circle = `<circle cx="270" cy="280" r="128" fill="none" stroke="${theme.colors[index % theme.colors.length]}" stroke-width="58" pathLength="1" stroke-dasharray="${fraction} ${1 - fraction}" stroke-dashoffset="${-offset}" transform="rotate(-90 270 280)"/>`
    offset += fraction
    return circle
  })
  const legend = points.map((point, index) => {
    const y = 146 + index * 28
    return `<rect x="520" y="${y - 12}" width="12" height="12" rx="3" fill="${theme.colors[index % theme.colors.length]}"/><text x="542" y="${y}" fill="${theme.secondary}" font-family="Arial, sans-serif" font-size="12">${escapeXml(truncateText(point.label, 24))}：${escapeXml(point.displayValue)}</text>`
  }).join('')
  return `${circles.join('')}<circle cx="270" cy="280" r="86" fill="${theme.bg}"/><text x="242" y="286" fill="${theme.text}" font-family="Arial, sans-serif" font-size="22" font-weight="700">${points.length} 项</text>${legend}`
}

function buildTableSvg(points: Array<{ label: string; displayValue: string; percent: number }>, theme: ChartExportTheme) {
  const rows = points.slice(0, 12).map((point, index) => {
    const y = 118 + index * 30
    return [
      `<rect x="34" y="${y - 20}" width="852" height="28" rx="6" fill="${index % 2 ? theme.panelAlt : theme.panel}"/>`,
      `<text x="52" y="${y}" fill="${theme.secondary}" font-family="Arial, sans-serif" font-size="12">${escapeXml(truncateText(point.label, 54))}</text>`,
      `<text x="620" y="${y}" fill="${theme.text}" font-family="Arial, sans-serif" font-size="12">${escapeXml(point.displayValue)}</text>`,
      `<text x="780" y="${y}" fill="${theme.muted}" font-family="Arial, sans-serif" font-size="12">${point.percent}%</text>`
    ].join('')
  })
  return `<text x="52" y="98" fill="${theme.muted}" font-family="Arial, sans-serif" font-size="12">${escapeXml(chartData.value.categoryLabel)}</text><text x="620" y="98" fill="${theme.muted}" font-family="Arial, sans-serif" font-size="12">${escapeXml(chartData.value.metricLabel)}</text><text x="780" y="98" fill="${theme.muted}" font-family="Arial, sans-serif" font-size="12">占比</text>${rows.join('')}`
}

function escapeXml(value: unknown) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function truncateText(value: string, max: number) {
  return value.length > max ? `${value.slice(0, max - 1)}…` : value
}

function displayList(items?: string[]) {
  if (!items?.length) return '未识别'
  return items.slice(0, 8).join('、') + (items.length > 8 ? ` 等 ${items.length} 项` : '')
}

async function copyText(text?: string) {
  if (!text) return
  try {
    await navigator.clipboard.writeText(text)
    ElMessage.success(t('askData.copied'))
  } catch {
    ElMessage.warning(t('askData.copyFailed'))
  }
}
</script>

<style scoped>
.ask-turn {
  display: grid;
  gap: 8px;
}

.turn-question {
  display: flex;
  justify-content: flex-end;
  align-items: flex-start;
  gap: 10px;
}

.question-avatar {
  width: 32px;
  height: 32px;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 50%;
  background: var(--bg-elevated);
  border: 1px solid var(--border-color);
  flex-shrink: 0;
}

.question-bubble {
  max-width: 72%;
  padding: 8px 12px;
  border-radius: 10px 10px 2px 10px;
  background: color-mix(in srgb, var(--accent) 18%, var(--bg-elevated));
  border: 1px solid color-mix(in srgb, var(--accent) 38%, var(--border-color));
  color: var(--text-primary);
  font-size: 13px;
  line-height: 1.55;
  white-space: pre-wrap;
  word-break: break-word;
}

.turn-body {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  min-width: 0;
}

.answer-avatar {
  width: 32px;
  height: 32px;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 50%;
  background: linear-gradient(135deg, var(--primary) 0%, var(--accent) 100%);
  color: #fff;
  flex-shrink: 0;
  box-shadow: 0 2px 6px color-mix(in srgb, var(--primary) 32%, transparent);
}

.answer-avatar svg {
  width: 20px;
  height: 20px;
}

/* 生成中时天线闪烁 + 整体轻微缩放，提示"正在思考" */
.ask-turn.is-running .answer-avatar {
  animation: robot-thinking-pulse 1.6s ease-in-out infinite;
}

.ask-turn.is-running .answer-avatar svg > circle:first-of-type {
  animation: robot-antenna-blink 0.8s ease-in-out infinite;
}

@keyframes robot-thinking-pulse {
  0%, 100% { transform: scale(1); }
  50% { transform: scale(1.08); }
}

@keyframes robot-antenna-blink {
  0%, 45%, 100% { opacity: 1; }
  50%, 95% { opacity: 0.2; }
}

@media (prefers-reduced-motion: reduce) {
  .ask-turn.is-running .answer-avatar,
  .ask-turn.is-running .answer-avatar svg > circle:first-of-type {
    animation: none;
  }
}

.answer-content {
  flex: 1;
  display: grid;
  gap: 10px;
  min-width: 0;
}

.turn-error {
  display: grid;
  gap: 4px;
  padding: 10px;
  border: 1px solid color-mix(in srgb, var(--danger) 45%, var(--border-color));
  border-radius: 6px;
  background: color-mix(in srgb, var(--danger) 9%, var(--bg-elevated));
  color: var(--text-primary);
  font-size: 12px;
}

.turn-error p {
  margin: 0;
  color: var(--text-secondary);
  line-height: 1.5;
  word-break: break-word;
}

.evidence-card,
.repair-card,
.autofix-card {
  display: grid;
  gap: 8px;
  padding: 10px;
  border: 1px solid var(--border-color);
  border-radius: 6px;
  background: var(--bg-elevated);
}

.autofix-card {
  border-color: color-mix(in srgb, var(--success) 45%, var(--border-color));
  background: color-mix(in srgb, var(--success) 8%, var(--bg-elevated));
}

.evidence-title {
  color: var(--text-primary);
  font-size: 13px;
  font-weight: 700;
}

.evidence-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 6px 10px;
  color: var(--text-secondary);
  font-size: 12px;
}

.evidence-grid span {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.evidence-note,
.repair-card p,
.autofix-card p,
.explain-text {
  margin: 0;
  color: var(--text-muted);
  font-size: 12px;
  line-height: 1.5;
}

.repair-card pre,
.sql-details pre {
  max-height: 140px;
  margin: 0;
  overflow: auto;
  white-space: pre-wrap;
  word-break: break-word;
  color: var(--text-primary);
  font-family: Consolas, Monaco, 'Courier New', monospace;
  font-size: 12px;
}

.sql-details summary {
  cursor: pointer;
  color: var(--text-secondary);
  font-size: 12px;
  font-weight: 600;
}

.sql-details[open] summary {
  margin-bottom: 6px;
}

.sql-block {
  padding: 8px 10px;
  border: 1px solid var(--border-color);
  border-radius: 6px;
  background: var(--bg-elevated);
}

.sql-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  margin-top: 8px;
}

.answer-text {
  min-height: 0;
  overflow: auto;
  color: var(--text-primary);
  font-size: 13px;
  line-height: 1.65;
}

.turn-result {
  min-width: 0;
}

.turn-tabs :deep(.el-tabs__header) {
  margin: 0 0 8px;
}

.turn-tabs :deep(.el-tabs__nav-wrap::after) {
  background: var(--border-color);
}

.turn-tabs :deep(.el-tabs__item) {
  height: 28px;
  color: var(--text-secondary);
  font-weight: 600;
}

.turn-tabs :deep(.el-tabs__item.is-active) {
  color: var(--accent);
}

.tab-pane-body {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.tab-toolbar {
  min-height: 24px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.panel-meta {
  color: var(--text-muted);
  font-size: 12px;
  font-weight: 500;
}

.toolbar-actions {
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  justify-content: flex-end;
}

.toolbar-actions :deep(.el-segmented) {
  --el-segmented-item-selected-bg-color: color-mix(in srgb, var(--accent) 22%, var(--bg-elevated));
  --el-segmented-item-selected-color: var(--text-primary);
  background: var(--bg-elevated);
}

.toolbar-actions :deep(.el-segmented__item) {
  min-width: 44px;
  height: 26px;
  padding: 0 8px;
  font-size: 12px;
}

.result-grid {
  min-height: 0;
}

.stale-result {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  min-height: 56px;
  border: 1px dashed var(--border-color);
  border-radius: 6px;
  color: var(--text-muted);
  font-size: 12px;
}

.follow-up-list {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.sample-btn {
  min-height: 26px;
  padding: 4px 8px;
  border: 1px solid var(--border-color);
  border-radius: 6px;
  background: var(--bg-elevated);
  color: var(--text-secondary);
  font-size: 12px;
  text-align: left;
  cursor: pointer;
}

.sample-btn:hover {
  border-color: color-mix(in srgb, var(--accent) 46%, var(--border-color));
  color: var(--text-primary);
}

.chart-list {
  overflow: auto;
  display: grid;
  align-content: start;
  gap: 10px;
  padding: 6px 2px 2px;
}

.chart-column-list {
  overflow: auto;
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(72px, 1fr));
  align-items: end;
  gap: 10px;
  padding: 8px 4px 2px;
}

.chart-column-item {
  min-width: 0;
  display: grid;
  grid-template-rows: minmax(120px, 1fr) auto auto;
  gap: 6px;
  align-items: end;
  text-align: center;
}

.chart-column-track {
  width: 100%;
  height: 100%;
  min-height: 120px;
  display: flex;
  align-items: end;
  justify-content: center;
  border-bottom: 1px solid var(--border-color);
}

.chart-column-bar {
  width: min(42px, 70%);
  min-height: 8px;
  border-radius: 7px 7px 2px 2px;
  background: linear-gradient(180deg, var(--accent), var(--success));
  box-shadow: var(--shadow-accent);
}

.chart-column-label,
.chart-column-item strong {
  min-width: 0;
  overflow: hidden;
  color: var(--text-secondary);
  font-size: 12px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.chart-column-item strong {
  color: var(--text-primary);
}

.chart-line-panel {
  display: grid;
  grid-template-rows: minmax(220px, 1fr) auto;
  gap: 8px;
  overflow: hidden;
}

.chart-line-panel svg {
  width: 100%;
  height: 100%;
  min-height: 220px;
  border: 1px solid var(--border-color);
  border-radius: 6px;
  background: var(--bg-elevated);
}

.chart-axis {
  stroke: var(--border-color);
  stroke-width: 1;
}

.chart-line {
  fill: none;
  stroke: var(--accent);
  stroke-width: 3;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.chart-line-dot {
  fill: var(--success);
  stroke: var(--bg-elevated);
  stroke-width: 2;
}

.chart-line-legend {
  max-height: 72px;
  overflow: auto;
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.chart-line-legend span {
  max-width: 220px;
  padding: 3px 7px;
  overflow: hidden;
  border: 1px solid var(--border-color);
  border-radius: 5px;
  color: var(--text-secondary);
  background: var(--bg-elevated);
  font-size: 12px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.chart-pie-panel {
  overflow: auto;
  display: grid;
  grid-template-columns: minmax(180px, 280px) minmax(220px, 1fr);
  gap: 18px;
  align-items: center;
  padding: 10px;
}

.chart-pie {
  width: min(260px, 100%);
  aspect-ratio: 1;
  display: grid;
  place-items: center;
  border-radius: 50%;
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--border-color) 72%, transparent);
}

.chart-pie-hole {
  width: 48%;
  aspect-ratio: 1;
  display: grid;
  place-items: center;
  align-content: center;
  border-radius: 50%;
  background: var(--bg-panel);
  box-shadow: 0 0 0 1px var(--border-color);
}

.chart-pie-hole strong {
  color: var(--text-primary);
  font-size: 22px;
}

.chart-pie-hole span {
  color: var(--text-muted);
  font-size: 12px;
}

.chart-pie-legend {
  min-width: 0;
  display: grid;
  gap: 8px;
}

.chart-pie-legend-item {
  min-width: 0;
  display: grid;
  grid-template-columns: 10px minmax(0, 1fr) auto;
  gap: 8px;
  align-items: center;
  color: var(--text-secondary);
  font-size: 12px;
}

.chart-pie-legend-item i {
  width: 10px;
  height: 10px;
  border-radius: 3px;
}

.chart-pie-legend-item span {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.chart-pie-legend-item strong {
  color: var(--text-primary);
  font-size: 12px;
}

.chart-data-table {
  overflow: auto;
  border: 1px solid var(--border-color);
  border-radius: 6px;
}

.chart-data-table table {
  width: 100%;
  border-collapse: collapse;
  font-size: 12px;
}

.chart-data-table th,
.chart-data-table td {
  padding: 8px 10px;
  border-bottom: 1px solid var(--border-color);
  color: var(--text-secondary);
  text-align: left;
}

.chart-data-table th {
  position: sticky;
  top: 0;
  color: var(--text-primary);
  background: var(--bg-elevated);
  font-weight: 700;
}

.chart-row {
  display: grid;
  grid-template-columns: minmax(86px, 180px) minmax(120px, 1fr) minmax(52px, auto);
  gap: 10px;
  align-items: center;
  min-height: 28px;
}

.chart-label {
  min-width: 0;
  overflow: hidden;
  color: var(--text-secondary);
  font-size: 12px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.chart-track {
  height: 12px;
  overflow: hidden;
  border-radius: 999px;
  background: color-mix(in srgb, var(--bg-elevated) 78%, var(--border-color));
}

.chart-bar {
  height: 100%;
  border-radius: inherit;
  background: linear-gradient(90deg, var(--accent), var(--success));
  box-shadow: var(--shadow-accent);
}

.chart-value {
  color: var(--text-primary);
  font-size: 12px;
  text-align: right;
}

.empty-result {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 64px;
  border: 1px dashed var(--border-color);
  border-radius: 6px;
  color: var(--text-muted);
  font-size: 13px;
}

.markdown-body :deep(h1),
.markdown-body :deep(h2),
.markdown-body :deep(h3) {
  margin: 0 0 8px;
  color: var(--text-primary);
  font-size: 15px;
  line-height: 1.4;
}

.markdown-body :deep(h4),
.markdown-body :deep(h5),
.markdown-body :deep(h6) {
  margin: 10px 0 6px;
  color: var(--text-primary);
  font-size: 13px;
}

.markdown-body :deep(p) {
  margin: 0 0 8px;
}

.markdown-body :deep(ul),
.markdown-body :deep(ol) {
  margin: 0 0 10px;
  padding-left: 20px;
}

.markdown-body :deep(li) {
  margin: 3px 0;
}

.markdown-body :deep(pre) {
  margin: 8px 0;
  padding: 10px;
  overflow: auto;
  border: 1px solid var(--border-color);
  border-radius: 6px;
  background: var(--bg-elevated);
}

.markdown-body :deep(code) {
  padding: 1px 4px;
  border-radius: 4px;
  color: color-mix(in srgb, var(--accent) 86%, var(--text-primary));
  background: color-mix(in srgb, var(--accent) 10%, transparent);
  font-family: Consolas, Monaco, 'Courier New', monospace;
  font-size: 12px;
}

.markdown-body :deep(pre code) {
  padding: 0;
  color: var(--text-primary);
  background: transparent;
}

.markdown-body :deep(table) {
  width: 100%;
  margin: 8px 0 12px;
  border-collapse: collapse;
  font-size: 12px;
}

.markdown-body :deep(th),
.markdown-body :deep(td) {
  padding: 6px 8px;
  border: 1px solid var(--border-color);
  text-align: left;
}

.markdown-body :deep(th) {
  color: var(--text-primary);
  background: var(--bg-elevated);
}

/* 右键区域只作事件承载，display:contents 保证不改变 .tab-pane-body 的 flex 布局 */
.chart-context-area {
  display: contents;
}

/* 菜单 Teleport 到 body，scoped 样式仍会带上作用域属性 */
.chart-context-menu {
  position: fixed;
  z-index: 3000;
  min-width: 168px;
  padding: 4px;
  border: 1px solid var(--border-color);
  border-radius: 8px;
  background: var(--bg-elevated);
  box-shadow: 0 8px 24px rgb(0 0 0 / 32%);
}

.chart-context-item {
  display: flex;
  align-items: center;
  box-sizing: border-box;
  width: 100%;
  height: 32px;
  padding: 0 10px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--text-secondary);
  font-size: 12px;
  white-space: nowrap;
  text-align: left;
  cursor: pointer;
}

.chart-context-item:hover {
  background: color-mix(in srgb, var(--accent) 14%, transparent);
  color: var(--text-primary);
}

.chart-context-item.is-active {
  color: var(--accent);
  font-weight: 600;
}

/* 分组分隔线：margin-top 4px 已计入菜单高度估算 */
.chart-context-item.is-divided {
  margin-top: 4px;
  border-top: 1px solid var(--border-color);
}
</style>
