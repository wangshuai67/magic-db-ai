<template>
  <div class="prediction-card">
    <!-- 卡片头部 -->
    <div class="card-header">
      <div class="header-left">
        <el-tag type="warning" size="small">
          <i class="el-icon-trend-charts" /> 趋势预测
        </el-tag>
        <div class="confidence-info">
          <span class="confidence-label">置信度</span>
          <span class="confidence-value">{{ confidencePercent }}</span>
        </div>
        <el-tag
          :type="directionTagType"
          size="small"
          effect="plain"
        >
          <i :class="directionIcon" />
          {{ directionText }}
        </el-tag>
      </div>
    </div>

    <!-- 预测说明 -->
    <div v-if="forecast.reason" class="reason-section">
      <p class="reason-text">
        <i class="el-icon-info" />
        {{ reasonText }}
      </p>
    </div>

    <!-- 图表：历史 + 预测 -->
    <div class="chart-section">
      <ChartCanvas
        :data="chartData"
        :mode="chartMode"
        :show-label="true"
        :prediction="forecast.points.filter(p => p.predicted)"
        empty-label="暂无数据"
        :aria-label="`趋势预测图表，置信度 ${confidencePercent}`"
      />
    </div>

    <!-- 预测数据点列表 -->
    <div class="prediction-list">
      <h4 class="section-title">预测数据</h4>
      <div class="prediction-table">
        <div
          v-for="point in predictedPoints"
          :key="point.label"
          class="prediction-row"
        >
          <span class="point-label">{{ point.label }}</span>
          <span class="point-value">{{ point.displayValue }}</span>
        </div>
      </div>
    </div>

    <!-- 统计信息 -->
    <div class="stats-section">
      <div class="stat-item">
        <span class="stat-label">斜率</span>
        <span class="stat-value">{{ slopeText }}</span>
      </div>
      <div class="stat-item">
        <span class="stat-label">R²</span>
        <span class="stat-value">{{ r2Text }}</span>
      </div>
      <div class="stat-item">
        <span class="stat-label">方向</span>
        <span class="stat-value">{{ directionText }}</span>
      </div>
    </div>

    <!-- 警告提示 -->
    <div class="warning-section">
      <el-alert
        type="warning"
        :closable="false"
        show-icon
      >
        <template #title>
          <span class="warning-text">
            预测基于历史数据线性回归，实际结果可能受多种因素影响
          </span>
        </template>
      </el-alert>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { ForecastResult } from '@/utils/trendForecast'
import type { ChartData, ChartMode } from '@/utils/chartData'
import ChartCanvas from '@/components/charts/ChartCanvas.vue'

interface Props {
  forecast: ForecastResult
  chartMode?: ChartMode
  categoryLabel?: string
  metricLabel?: string
}

const props = withDefaults(defineProps<Props>(), {
  chartMode: 'line',
  categoryLabel: '时间',
  metricLabel: '数值'
})

const confidencePercent = computed(() => {
  return `${Math.round(props.forecast.confidence)}%`
})

const directionText = computed(() => {
  switch (props.forecast.direction) {
    case 'up': return '上升'
    case 'down': return '下降'
    case 'flat': return '平稳'
    default: return '未知'
  }
})

const directionIcon = computed(() => {
  switch (props.forecast.direction) {
    case 'up': return 'el-icon-top'
    case 'down': return 'el-icon-bottom'
    case 'flat': return 'el-icon-minus'
    default: return 'el-icon-help'
  }
})

const directionTagType = computed(() => {
  switch (props.forecast.direction) {
    case 'up': return 'success'
    case 'down': return 'danger'
    case 'flat': return 'info'
    default: return 'info'
  }
})

const reasonText = computed(() => {
  if (props.forecast.reason === 'no-variance') {
    return '历史数据无变化，预测值保持恒定'
  }
  return props.forecast.reason || ''
})

const chartData = computed<ChartData>(() => {
  const points = props.forecast.points
  // 历史与预测共用同一个 y 轴基准，否则虚线段的高度不可比
  const maxValue = points.reduce((max, p) => Math.max(max, Math.abs(p.value)), 0)
  return {
    categoryLabel: props.categoryLabel,
    metricLabel: props.metricLabel,
    points: points.map(p => ({
      label: p.label,
      value: p.value,
      displayValue: p.displayValue,
      percent: maxValue > 0 ? Math.max(4, Math.round((Math.abs(p.value) / maxValue) * 100)) : 4
    }))
  }
})

const predictedPoints = computed(() => {
  return props.forecast.points.filter(p => p.predicted)
})

const slopeText = computed(() => {
  const slope = props.forecast.slope
  return slope.toFixed(4)
})

const r2Text = computed(() => {
  const r2 = props.forecast.r2
  return r2.toFixed(4)
})
</script>

<style scoped>
.prediction-card {
  display: grid;
  gap: 16px;
  padding: 16px;
  border: 1px solid var(--border-color);
  border-radius: 8px;
  background: var(--bg-elevated);
}

.card-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding-bottom: 12px;
  border-bottom: 1px solid var(--border-color);
}

.header-left {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
}

.confidence-info {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 4px 10px;
  border-radius: 12px;
  background: var(--bg-panel);
}

.confidence-label {
  color: var(--text-secondary);
  font-size: 12px;
}

.confidence-value {
  color: var(--accent);
  font-size: 14px;
  font-weight: 600;
}

.reason-section {
  padding: 10px 12px;
  border-radius: 6px;
  background: color-mix(in srgb, var(--warning) 10%, transparent);
}

.reason-text {
  margin: 0;
  display: flex;
  align-items: center;
  gap: 8px;
  color: var(--text-primary);
  font-size: 13px;
  line-height: 1.6;
}

.reason-text i {
  flex-shrink: 0;
  color: var(--warning);
  font-size: 16px;
}

.chart-section {
  min-height: 240px;
  padding: 12px;
  border: 1px solid var(--border-color);
  border-radius: 6px;
  background: var(--bg-panel);
}

.section-title {
  margin: 0 0 12px;
  color: var(--text-primary);
  font-size: 14px;
  font-weight: 600;
}

.prediction-list {
  padding: 12px;
  border-radius: 6px;
  background: var(--bg-panel);
}

.prediction-table {
  display: grid;
  gap: 8px;
}

.prediction-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 8px 12px;
  border-radius: 4px;
  background: var(--bg-elevated);
}

.point-label {
  color: var(--text-secondary);
  font-size: 13px;
}

.point-value {
  color: var(--warning);
  font-size: 14px;
  font-weight: 600;
}

.stats-section {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 12px;
  padding: 12px;
  border-radius: 6px;
  background: var(--bg-panel);
}

.stat-item {
  display: grid;
  gap: 4px;
  text-align: center;
}

.stat-label {
  color: var(--text-secondary);
  font-size: 12px;
}

.stat-value {
  color: var(--text-primary);
  font-size: 15px;
  font-weight: 600;
}

.warning-section {
  margin-top: 8px;
}

.warning-text {
  font-size: 13px;
  line-height: 1.5;
}
</style>
