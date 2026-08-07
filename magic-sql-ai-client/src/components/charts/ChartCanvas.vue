<template>
  <div class="chart-canvas" :class="`is-${mode}`">
    <!-- 横向条形 -->
    <div v-if="mode === 'bar' && points.length" class="chart-list">
      <div v-for="item in points" :key="item.label" class="chart-row">
        <span class="chart-label" :title="item.label">{{ item.label }}</span>
        <div class="chart-track">
          <div class="chart-bar" :style="{ width: `${item.percent}%` }" />
        </div>
        <strong v-if="showLabel" class="chart-value">{{ item.displayValue }}</strong>
      </div>
    </div>

    <!-- 纵向柱状 -->
    <div v-else-if="mode === 'column' && points.length" class="chart-column-list">
      <div v-for="item in points" :key="item.label" class="chart-column-item">
        <div class="chart-column-track">
          <div class="chart-column-bar" :style="{ height: `${item.percent}%` }" />
        </div>
        <span class="chart-column-label" :title="item.label">{{ item.label }}</span>
        <strong v-if="showLabel">{{ item.displayValue }}</strong>
      </div>
    </div>

    <!-- 折线（含预测虚线段） -->
    <div v-else-if="mode === 'line' && points.length" class="chart-line-panel">
      <svg :viewBox="`0 0 ${VIEW_W} ${VIEW_H}`" role="img" :aria-label="ariaLabel">
        <line :x1="PAD_L" :y1="BASE_Y" :x2="VIEW_W - 28" :y2="BASE_Y" class="chart-axis" />
        <line :x1="PAD_L" y1="28" :x2="PAD_L" :y2="BASE_Y" class="chart-axis" />
        <polyline :points="historyPolyline" class="chart-line" />
        <polyline v-if="predictionPolyline" :points="predictionPolyline" class="chart-line is-predicted" />
        <circle
          v-for="point in lineDots"
          :key="point.label"
          :cx="point.x"
          :cy="point.y"
          r="4"
          class="chart-line-dot"
          :class="{ 'is-predicted': point.predicted }"
        />
      </svg>
      <div class="chart-line-legend">
        <span v-for="point in lineDots" :key="point.label" :class="{ 'is-predicted': point.predicted }">
          {{ point.label }}：{{ point.displayValue }}
        </span>
      </div>
    </div>

    <!-- 饼图 -->
    <div v-else-if="mode === 'pie' && points.length" class="chart-pie-panel">
      <div class="chart-pie" :style="pieStyle">
        <div class="chart-pie-hole">
          <strong>{{ points.length }}</strong>
          <span>{{ pieItemLabel }}</span>
        </div>
      </div>
      <div class="chart-pie-legend">
        <div v-for="item in pieLegend" :key="item.label" class="chart-pie-legend-item">
          <i :style="{ background: item.color }" />
          <span :title="item.label">{{ item.label }}</span>
          <strong v-if="showLabel">{{ item.displayValue }}</strong>
        </div>
      </div>
    </div>

    <!-- 表格视图 -->
    <div v-else-if="mode === 'table' && points.length" class="chart-data-table">
      <table>
        <thead>
          <tr>
            <th>{{ data.categoryLabel }}</th>
            <th>{{ data.metricLabel }}</th>
            <th>{{ shareLabel }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="item in points" :key="item.label">
            <td :title="item.label">{{ item.label }}</td>
            <td>{{ item.displayValue }}</td>
            <td>{{ item.percent }}%</td>
          </tr>
        </tbody>
      </table>
    </div>

    <div v-else class="empty-result">{{ emptyLabel }}</div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { ChartData, ChartMode } from '../../utils/chartData'
import type { ForecastPoint } from '../../utils/trendForecast'
import { CHART_COLOR_TOKENS, getCssToken } from '../../utils/chartTheme'

const props = withDefaults(defineProps<{
  data: ChartData
  mode?: ChartMode
  showLabel?: boolean
  /** 预测点：仅折线模式生效，接在历史点之后画虚线。 */
  prediction?: readonly ForecastPoint[]
  emptyLabel?: string
  pieItemLabel?: string
  shareLabel?: string
  ariaLabel?: string
}>(), {
  mode: 'bar',
  showLabel: true,
  prediction: () => [],
  emptyLabel: '暂无可视化数据',
  pieItemLabel: '项',
  shareLabel: '占比',
  ariaLabel: '图表'
})

const VIEW_W = 640
const VIEW_H = 240
const PAD_L = 36
const BASE_Y = 204
const TOP_Y = 28

const points = computed(() => props.data?.points ?? [])

/** 折线模式下把历史点与预测点接成一条序列，共用同一套 y 轴缩放。 */
const lineSeries = computed(() => {
  const history = points.value.map(point => ({
    label: point.label,
    value: point.value,
    displayValue: point.displayValue,
    predicted: false
  }))
  if (props.mode !== 'line') return history
  const predicted = (props.prediction ?? []).map(point => ({
    label: point.label,
    value: point.value,
    displayValue: point.displayValue,
    predicted: true
  }))
  return [...history, ...predicted]
})

const lineDots = computed(() => {
  const series = lineSeries.value
  if (!series.length) return []
  const values = series.map(item => item.value)
  const min = Math.min(...values, 0)
  const max = Math.max(...values, 0)
  const range = max - min || 1
  const usableWidth = VIEW_W - PAD_L - 28
  const step = series.length > 1 ? usableWidth / (series.length - 1) : 0
  return series.map((item, index) => ({
    ...item,
    x: PAD_L + step * index,
    y: BASE_Y - ((item.value - min) / range) * (BASE_Y - TOP_Y)
  }))
})

const historyPolyline = computed(() =>
  lineDots.value.filter(point => !point.predicted).map(point => `${point.x},${point.y}`).join(' ')
)

/**
 * 预测段要包含最后一个历史点，否则虚线会与实线断开一格。
 * 没有预测点时返回空串，模板据此不渲染这条 polyline。
 */
const predictionPolyline = computed(() => {
  const dots = lineDots.value
  const firstPredictedIndex = dots.findIndex(point => point.predicted)
  if (firstPredictedIndex <= 0) return ''
  return dots.slice(firstPredictedIndex - 1).map(point => `${point.x},${point.y}`).join(' ')
})

const pieLegend = computed(() =>
  points.value.map((point, index) => ({ ...point, color: getChartColor(index) }))
)

const pieStyle = computed(() => {
  const total = points.value.reduce((sum, point) => sum + Math.abs(point.value), 0)
  if (!total) return { background: 'var(--bg-elevated)' }
  let cursor = 0
  const segments = points.value.map((point, index) => {
    const start = cursor
    const end = cursor + (Math.abs(point.value) / total) * 100
    cursor = end
    return `${getChartColor(index)} ${start.toFixed(2)}% ${end.toFixed(2)}%`
  })
  return { background: `conic-gradient(${segments.join(', ')})` }
})

function getChartColor(index: number) {
  const colors = CHART_COLOR_TOKENS.map(([token, fallback]) => getCssToken(token, fallback))
  return colors[index % colors.length]
}
</script>

<style scoped>
.chart-canvas {
  min-height: 0;
  height: 100%;
  display: grid;
  align-content: stretch;
  overflow: hidden;
}

.chart-list {
  overflow: auto;
  display: grid;
  align-content: start;
  gap: 10px;
  padding: 6px 2px 2px;
}

.chart-row {
  display: grid;
  grid-template-columns: minmax(80px, 168px) 1fr auto;
  gap: 10px;
  align-items: center;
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
  height: 16px;
  border-radius: 8px;
  background: var(--bg-elevated);
  overflow: hidden;
}

.chart-bar {
  height: 100%;
  min-width: 8px;
  border-radius: 8px;
  background: linear-gradient(90deg, var(--accent), var(--success));
  box-shadow: var(--shadow-accent);
}

.chart-value {
  color: var(--text-primary);
  font-size: 12px;
  white-space: nowrap;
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
  grid-template-rows: minmax(180px, 1fr) auto;
  gap: 8px;
  overflow: hidden;
}

.chart-line-panel svg {
  width: 100%;
  height: 100%;
  min-height: 180px;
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

/* 预测段用虚线 + 警示色，和历史实线一眼可分 */
.chart-line.is-predicted {
  stroke: var(--warning);
  stroke-dasharray: 7 5;
}

.chart-line-dot {
  fill: var(--success);
  stroke: var(--bg-elevated);
  stroke-width: 2;
}

.chart-line-dot.is-predicted {
  fill: var(--warning);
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

.chart-line-legend span.is-predicted {
  border-color: color-mix(in srgb, var(--warning) 60%, var(--border-color));
  color: var(--warning);
}

.chart-pie-panel {
  overflow: auto;
  display: grid;
  grid-template-columns: minmax(150px, 260px) minmax(180px, 1fr);
  gap: 18px;
  align-items: center;
  padding: 10px;
}

.chart-pie {
  width: min(240px, 100%);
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
  font-size: 11px;
}

.chart-pie-legend {
  max-height: 240px;
  overflow: auto;
  display: grid;
  align-content: start;
  gap: 6px;
}

.chart-pie-legend-item {
  display: grid;
  grid-template-columns: 10px 1fr auto;
  gap: 8px;
  align-items: center;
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
  color: var(--text-secondary);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.chart-pie-legend-item strong {
  color: var(--text-primary);
}

.chart-data-table {
  overflow: auto;
}

.chart-data-table table {
  width: 100%;
  border-collapse: collapse;
  font-size: 12px;
}

.chart-data-table th,
.chart-data-table td {
  padding: 6px 10px;
  border-bottom: 1px solid var(--border-color);
  text-align: left;
}

.chart-data-table th {
  position: sticky;
  top: 0;
  color: var(--text-secondary);
  background: var(--bg-elevated);
  font-weight: 600;
}

.chart-data-table td {
  max-width: 280px;
  overflow: hidden;
  color: var(--text-primary);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.empty-result {
  display: grid;
  place-items: center;
  padding: 24px;
  color: var(--text-muted);
  font-size: 13px;
}
</style>
