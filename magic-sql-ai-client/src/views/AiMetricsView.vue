<template>
  <div class="ai-metrics-page">
    <header class="metrics-header">
      <div>
        <h1>AI 使用统计</h1>
        <p>调用质量、延迟和功能分布</p>
      </div>
      <div class="metrics-actions">
        <button class="ai-btn-secondary" type="button" :disabled="loading" @click="loadMetrics">刷新</button>
        <button class="ai-btn-ghost" type="button" :disabled="loading" @click="handleReset">重置</button>
      </div>
    </header>

    <section class="kpi-grid">
      <article v-for="item in kpis" :key="item.label" class="kpi-card">
        <span class="kpi-label">{{ item.label }}</span>
        <strong>{{ item.value }}</strong>
        <small>{{ item.hint }}</small>
      </article>
    </section>

    <section class="chart-grid">
      <article class="metrics-panel">
        <div class="panel-head">
          <h2>功能调用分布</h2>
          <span>{{ functionItems.length }} 类</span>
        </div>
        <DonutChart :items="functionItems" />
      </article>
      <article class="metrics-panel">
        <div class="panel-head">
          <h2>供应商调用分布</h2>
          <span>{{ providerItems.length }} 类</span>
        </div>
        <DonutChart :items="providerItems" />
      </article>
    </section>

    <section class="metrics-panel inline-panel">
      <div class="panel-head">
        <h2>内联补全统计</h2>
        <span>基于当前 metrics 记录估算</span>
      </div>
      <div class="inline-stats">
        <div>
          <span>触发次数</span>
          <strong>{{ inlineStats.total }}</strong>
        </div>
        <div>
          <span>接受率</span>
          <strong>{{ inlineStats.acceptRate }}</strong>
        </div>
        <div>
          <span>平均延迟</span>
          <strong>{{ inlineStats.avgLatency }}</strong>
        </div>
      </div>
    </section>

    <section class="metrics-panel">
      <div class="panel-head">
        <h2>最近调用</h2>
        <span>{{ recentRecords.length }} 条</span>
      </div>
      <div v-if="loading" class="metrics-loading">
        <span class="ai-skeleton" />
        <span class="ai-skeleton short" />
      </div>
      <table v-else class="records-table">
        <thead>
          <tr>
            <th>功能</th>
            <th>供应商</th>
            <th>状态</th>
            <th>耗时</th>
            <th>时间</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="record in recentRecords" :key="`${record.startTime}-${record.function}`">
            <td>{{ record.function || '-' }}</td>
            <td>{{ record.provider || '-' }}</td>
            <td>
              <span class="status-pill" :class="{ ok: record.success }">{{ record.success ? '成功' : '失败' }}</span>
            </td>
            <td>{{ formatMs(record.elapsedMs) }}</td>
            <td>{{ formatTime(record.startTime) }}</td>
          </tr>
          <tr v-if="!recentRecords.length">
            <td colspan="5" class="empty-cell">暂无 AI 调用记录</td>
          </tr>
        </tbody>
      </table>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed, defineComponent, h, onMounted, ref } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { getAiMetrics, resetAiMetrics, type AiCallMetrics, type AiCallRecord } from '../api/ai'

type ChartItem = { name: string; value: number; color: string }

const palette = ['#a855f7', '#22c55e', '#f59e0b', '#38bdf8', '#f43f5e', '#14b8a6']

const DonutChart = defineComponent({
  name: 'DonutChart',
  props: {
    items: {
      type: Array as () => ChartItem[],
      required: true
    }
  },
  setup(props) {
    return () => {
      const total = props.items.reduce((sum, item) => sum + item.value, 0)
      let offset = 25
      const radius = 42
      const circumference = 2 * Math.PI * radius
      const circles = props.items.map(item => {
        const dash = total ? (item.value / total) * circumference : 0
        const circle = h('circle', {
          cx: 55,
          cy: 55,
          r: radius,
          fill: 'none',
          stroke: item.color,
          'stroke-width': 14,
          'stroke-dasharray': `${dash} ${circumference - dash}`,
          'stroke-dashoffset': -offset,
          'stroke-linecap': 'round',
          transform: 'rotate(-90 55 55)'
        })
        offset += dash
        return circle
      })
      return h('div', { class: 'donut-wrap' }, [
        h('svg', { viewBox: '0 0 110 110', class: 'donut-svg' }, [
          h('circle', { cx: 55, cy: 55, r: radius, fill: 'none', stroke: 'var(--border-color)', 'stroke-width': 14 }),
          ...circles,
          h('text', { x: 55, y: 51, 'text-anchor': 'middle', class: 'donut-total' }, total || 0),
          h('text', { x: 55, y: 67, 'text-anchor': 'middle', class: 'donut-label' }, 'calls')
        ]),
        h('div', { class: 'donut-legend' }, props.items.length
          ? props.items.map(item => h('div', { class: 'legend-row', key: item.name }, [
            h('span', { class: 'legend-dot', style: { background: item.color } }),
            h('span', { class: 'legend-name', title: item.name }, item.name),
            h('strong', item.value)
          ]))
          : h('div', { class: 'empty-cell' }, '暂无数据'))
      ])
    }
  }
})

const loading = ref(false)
const metrics = ref<AiCallMetrics | null>(null)

const recentRecords = computed<AiCallRecord[]>(() => metrics.value?.recentRecords?.slice(0, 10) || [])
const successRate = computed(() => {
  const total = metrics.value?.totalCalls || 0
  if (!total) return '0%'
  return `${Math.round(((metrics.value?.successCalls || 0) / total) * 100)}%`
})

const todayCalls = computed(() => {
  const start = new Date()
  start.setHours(0, 0, 0, 0)
  return recentRecords.value.filter(record => Number(record.startTime || 0) >= start.getTime()).length
})

const kpis = computed(() => [
  { label: '总调用', value: String(metrics.value?.totalCalls || 0), hint: `${metrics.value?.failedCalls || 0} 次失败` },
  { label: '成功率', value: successRate.value, hint: `${metrics.value?.successCalls || 0} 次成功` },
  { label: '平均耗时', value: formatMs(metrics.value?.avgLatencyMs || 0), hint: `P95 ${formatMs(metrics.value?.p95LatencyMs || 0)}` },
  { label: '今日调用', value: String(todayCalls.value), hint: '来自最近调用记录' }
])

const functionItems = computed(() => distributionItems(metrics.value?.functionDistribution || {}))
const providerItems = computed(() => distributionItems(metrics.value?.providerDistribution || {}))

const inlineStats = computed(() => {
  const inlineRecords = recentRecords.value.filter(record => /inline|completion|补全/i.test(record.function || ''))
  const total = inlineRecords.length
  const ok = inlineRecords.filter(record => record.success).length
  const avg = total ? inlineRecords.reduce((sum, item) => sum + Number(item.elapsedMs || 0), 0) / total : 0
  return {
    total,
    acceptRate: total ? `${Math.round((ok / total) * 100)}%` : '0%',
    avgLatency: formatMs(avg)
  }
})

function distributionItems(record: Record<string, number>): ChartItem[] {
  return Object.entries(record)
    .filter(([, value]) => Number(value) > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([name, value], index) => ({ name: name || '未知', value: Number(value), color: palette[index % palette.length] }))
}

async function loadMetrics() {
  loading.value = true
  try {
    metrics.value = await getAiMetrics()
  } catch (e: any) {
    ElMessage.error(e?.message || '加载 AI 使用统计失败')
  } finally {
    loading.value = false
  }
}

async function handleReset() {
  try {
    await ElMessageBox.confirm('确认清空当前 AI 使用统计？', '重置统计', {
      type: 'warning',
      confirmButtonText: '重置',
      cancelButtonText: '取消'
    })
    await resetAiMetrics()
    ElMessage.success('AI 使用统计已重置')
    await loadMetrics()
  } catch {
    // cancelled
  }
}

function formatMs(value: number) {
  const ms = Math.round(Number(value) || 0)
  if (ms < 1000) return `${ms} ms`
  return `${(ms / 1000).toFixed(2)} s`
}

function formatTime(ts: number) {
  if (!ts) return '-'
  return new Date(ts).toLocaleString('zh-CN', { hour12: false })
}

onMounted(loadMetrics)
</script>

<style scoped>
.ai-metrics-page {
  min-height: 100%;
  padding: 16px;
  color: var(--text-primary);
  background: var(--bg-app);
}

.metrics-header {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 16px;
  margin-bottom: 16px;
}

.metrics-header h1 {
  margin: 0;
  font-size: 22px;
  line-height: 1.2;
}

.metrics-header p {
  margin: 6px 0 0;
  color: var(--text-secondary);
  font-size: 13px;
}

.metrics-actions {
  display: flex;
  gap: 8px;
}

.kpi-grid,
.chart-grid {
  display: grid;
  gap: 12px;
}

.kpi-grid {
  grid-template-columns: repeat(4, minmax(0, 1fr));
  margin-bottom: 12px;
}

.chart-grid {
  grid-template-columns: repeat(2, minmax(0, 1fr));
  margin-bottom: 12px;
}

.kpi-card,
.metrics-panel {
  border: 1px solid var(--border-color);
  border-radius: 8px;
  background: var(--bg-panel);
  box-shadow: var(--shadow-soft);
}

.kpi-card {
  padding: 14px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.kpi-label,
.kpi-card small,
.panel-head span {
  color: var(--text-muted);
  font-size: 12px;
}

.kpi-card strong {
  font-size: 24px;
  line-height: 1.1;
}

.metrics-panel {
  padding: 14px;
  margin-bottom: 12px;
}

.panel-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 10px;
  margin-bottom: 12px;
}

.panel-head h2 {
  margin: 0;
  font-size: 15px;
}

.donut-wrap {
  display: grid;
  grid-template-columns: 140px 1fr;
  gap: 14px;
  align-items: center;
}

.donut-svg {
  width: 130px;
  height: 130px;
}

.donut-total {
  fill: var(--text-primary);
  font-size: 18px;
  font-weight: 700;
}

.donut-label {
  fill: var(--text-muted);
  font-size: 10px;
}

.donut-legend {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
}

.legend-row {
  display: grid;
  grid-template-columns: 10px 1fr auto;
  gap: 8px;
  align-items: center;
  min-width: 0;
  font-size: 12px;
}

.legend-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
}

.legend-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.inline-stats {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 10px;
}

.inline-stats div {
  padding: 10px;
  border: 1px solid var(--ai-border);
  border-radius: 8px;
  background: var(--ai-surface);
}

.inline-stats span {
  display: block;
  color: var(--text-muted);
  font-size: 12px;
  margin-bottom: 6px;
}

.inline-stats strong {
  font-size: 18px;
}

.metrics-loading .short {
  width: 58%;
}

.records-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 12px;
}

.records-table th,
.records-table td {
  padding: 9px 8px;
  border-bottom: 1px solid color-mix(in srgb, var(--border-color) 70%, transparent);
  text-align: left;
}

.records-table th {
  color: var(--text-muted);
  font-weight: 600;
}

.status-pill {
  display: inline-flex;
  align-items: center;
  height: 20px;
  padding: 0 7px;
  border-radius: 999px;
  color: var(--danger);
  background: color-mix(in srgb, var(--danger) 12%, transparent);
}

.status-pill.ok {
  color: var(--success);
  background: color-mix(in srgb, var(--success) 12%, transparent);
}

.empty-cell {
  color: var(--text-muted);
  text-align: center;
}

@media (max-width: 980px) {
  .kpi-grid,
  .chart-grid,
  .inline-stats {
    grid-template-columns: 1fr;
  }

  .donut-wrap {
    grid-template-columns: 1fr;
  }
}
</style>
