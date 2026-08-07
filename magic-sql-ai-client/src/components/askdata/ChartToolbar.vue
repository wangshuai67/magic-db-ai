<template>
  <div class="chart-toolbar">
    <!-- 图表类型切换 -->
    <div class="toolbar-section">
      <el-segmented v-model="localChartMode" :options="chartModeOptions" size="small" />
    </div>

    <!-- 表格视图切换 -->
    <div class="toolbar-section">
      <el-tooltip content="表格视图" placement="top">
        <el-button
          :type="localChartMode === 'table' ? 'primary' : 'default'"
          size="small"
          link
          @click="localChartMode = 'table'"
        >
          <i class="el-icon-tickets" />
        </el-button>
      </el-tooltip>
    </div>

    <!-- 显示/隐藏标签 -->
    <div class="toolbar-section">
      <el-tooltip :content="localShowLabel ? '隐藏标签' : '显示标签'" placement="top">
        <el-button size="small" link @click="localShowLabel = !localShowLabel">
          <i :class="localShowLabel ? 'el-icon-view' : 'el-icon-hide'" />
        </el-button>
      </el-tooltip>
    </div>

    <!-- 千分位格式化 -->
    <div v-if="numericColumns.length > 0" class="toolbar-section">
      <el-popover placement="bottom" :width="240" trigger="click">
        <template #reference>
          <el-button size="small" link>
            <i class="el-icon-setting" />
            千分位
          </el-button>
        </template>
        <div class="thousands-popover">
          <p class="popover-title">千分位格式化</p>
          <el-checkbox-group v-model="localThousandsColumns">
            <el-checkbox
              v-for="col in numericColumns"
              :key="col.name"
              :label="col.name"
              class="column-checkbox"
            >
              {{ col.name }}
            </el-checkbox>
          </el-checkbox-group>
        </div>
      </el-popover>
    </div>

    <!-- SQL 抽屉触发 -->
    <div v-if="sql" class="toolbar-section">
      <el-tooltip content="查看 SQL" placement="top">
        <el-button size="small" link @click="showSqlDrawer = true">
          <i class="el-icon-document" />
        </el-button>
      </el-tooltip>
    </div>

    <!-- 导出下拉 -->
    <div class="toolbar-section">
      <el-dropdown trigger="click" @command="handleExport">
        <el-button size="small" link>
          <i class="el-icon-download" />
          导出
        </el-button>
        <template #dropdown>
          <el-dropdown-menu>
            <el-dropdown-item command="svg">
              <i class="el-icon-picture-outline" /> 导出 SVG
            </el-dropdown-item>
            <el-dropdown-item command="csv">
              <i class="el-icon-document" /> 导出 CSV
            </el-dropdown-item>
            <el-dropdown-item command="png">
              <i class="el-icon-picture" /> 导出 PNG
            </el-dropdown-item>
          </el-dropdown-menu>
        </template>
      </el-dropdown>
    </div>

    <!-- 加入看板 -->
    <div class="toolbar-section">
      <el-tooltip content="加入看板" placement="top">
        <el-button size="small" link @click="emit('add-to-dashboard')">
          <i class="el-icon-plus" />
          看板
        </el-button>
      </el-tooltip>
    </div>

    <!-- 快速提问 -->
    <div class="toolbar-section">
      <el-popover placement="bottom" :width="280" trigger="click">
        <template #reference>
          <el-tooltip content="快速提问" placement="top">
            <el-button size="small" link>
              <i class="el-icon-chat-dot-round" />
              提问
            </el-button>
          </el-tooltip>
        </template>
        <div class="quick-question-popover">
          <p class="popover-title">基于当前图表提问</p>
          <div class="quick-question-list">
            <el-button
              v-for="q in quickQuestions"
              :key="q"
              size="small"
              text
              class="quick-question-btn"
              @click="emit('quick-question', q)"
            >
              {{ q }}
            </el-button>
          </div>
        </div>
      </el-popover>
    </div>

    <!-- 全屏 -->
    <div class="toolbar-section">
      <el-tooltip content="全屏查看" placement="top">
        <el-button size="small" link @click="emit('fullscreen')">
          <i class="el-icon-full-screen" />
        </el-button>
      </el-tooltip>
    </div>

    <!-- SQL 抽屉 -->
    <el-drawer
      v-model="showSqlDrawer"
      title="SQL 语句"
      direction="rtl"
      size="45%"
      append-to-body
    >
      <div class="sql-drawer-content">
        <pre class="sql-code">{{ sql }}</pre>
        <div class="drawer-actions">
          <el-button size="small" @click="copySql">
            <i class="el-icon-document-copy" /> 复制
          </el-button>
          <el-button size="small" type="primary" @click="openInWorkbench">
            <i class="el-icon-edit" /> 在工作台打开
          </el-button>
        </div>
      </div>
    </el-drawer>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch } from 'vue'
import { ElMessage } from 'element-plus'
import type { ChartMode } from '@/utils/chartData'
import type { ColumnNumericInfo } from '@/utils/chartData'
import { detectNumericColumns } from '@/utils/chartData'

interface Props {
  chartMode?: ChartMode
  showLabel?: boolean
  thousandsColumns?: string[]
  sql?: string
  columns?: string[]
  data?: Record<string, any>[]
}

const props = withDefaults(defineProps<Props>(), {
  chartMode: 'bar',
  showLabel: true,
  thousandsColumns: () => [],
  columns: () => [],
  data: () => []
})

const emit = defineEmits<{
  'update:chartMode': [mode: ChartMode]
  'update:showLabel': [show: boolean]
  'update:thousandsColumns': [columns: string[]]
  'export': [format: 'svg' | 'csv' | 'png']
  'add-to-dashboard': []
  'fullscreen': []
  'open-workbench': [sql: string]
  'quick-question': [question: string]
}>()

const chartModeOptions = [
  { label: '条形图', value: 'bar' },
  { label: '柱状图', value: 'column' },
  { label: '折线图', value: 'line' },
  { label: '饼图', value: 'pie' }
]

const localChartMode = ref<ChartMode>(props.chartMode)
const localShowLabel = ref(props.showLabel)
const localThousandsColumns = ref<string[]>([...props.thousandsColumns])
const showSqlDrawer = ref(false)

const numericColumns = computed<ColumnNumericInfo[]>(() => {
  if (!props.columns.length || !props.data.length) return []
  return detectNumericColumns(props.data, props.columns)
})

const quickQuestions = computed(() => {
  const questions: string[] = []
  const rowCount = props.data.length

  if (rowCount > 0) {
    questions.push(`详细解释这 ${rowCount} 条数据的含义`)
    questions.push(`这些数据有什么异常或值得关注的地方？`)
  }

  if (numericColumns.value.length > 0) {
    const firstMetric = numericColumns.value[0].name
    questions.push(`${firstMetric} 的趋势是什么？`)
    questions.push(`哪些因素影响了 ${firstMetric} 的变化？`)
  }

  if (props.columns.length > 1) {
    questions.push(`${props.columns[0]} 和 ${props.columns[1]} 之间有什么关联？`)
  }

  questions.push(`基于这些数据，给出业务建议`)

  return questions.slice(0, 5)
})

watch(localChartMode, (newMode) => {
  emit('update:chartMode', newMode)
})

watch(localShowLabel, (newShow) => {
  emit('update:showLabel', newShow)
})

watch(localThousandsColumns, (newCols) => {
  emit('update:thousandsColumns', newCols)
}, { deep: true })

watch(() => props.chartMode, (newMode) => {
  localChartMode.value = newMode
})

watch(() => props.showLabel, (newShow) => {
  localShowLabel.value = newShow
})

watch(() => props.thousandsColumns, (newCols) => {
  localThousandsColumns.value = [...newCols]
}, { deep: true })

function handleExport(command: 'svg' | 'csv' | 'png') {
  emit('export', command)
}

function copySql() {
  if (!props.sql) return
  navigator.clipboard.writeText(props.sql)
    .then(() => ElMessage.success('SQL 已复制'))
    .catch(() => ElMessage.error('复制失败'))
}

function openInWorkbench() {
  if (!props.sql) return
  emit('open-workbench', props.sql)
}
</script>

<style scoped>
.chart-toolbar {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  border-bottom: 1px solid var(--border-color);
  background: var(--bg-elevated);
  flex-wrap: wrap;
}

.toolbar-section {
  display: flex;
  align-items: center;
  gap: 4px;
}

.thousands-popover {
  display: grid;
  gap: 12px;
}

.popover-title {
  margin: 0;
  padding-bottom: 8px;
  border-bottom: 1px solid var(--border-color);
  font-size: 13px;
  font-weight: 600;
  color: var(--text-primary);
}

.el-checkbox-group {
  display: grid;
  gap: 8px;
}

.column-checkbox {
  margin: 0;
}

.quick-question-popover {
  display: grid;
  gap: 12px;
}

.quick-question-list {
  display: grid;
  gap: 6px;
}

.quick-question-btn {
  width: 100%;
  height: auto;
  min-height: 32px;
  padding: 8px 12px;
  text-align: left;
  white-space: normal;
  word-break: break-word;
  line-height: 1.4;
  justify-content: flex-start;
  border: 1px solid var(--border-color);
  border-radius: 4px;
}

.quick-question-btn:hover {
  border-color: var(--primary);
  color: var(--primary);
  background: var(--primary-bg);
}

.sql-drawer-content {
  display: grid;
  grid-template-rows: 1fr auto;
  gap: 16px;
  height: 100%;
}

.sql-code {
  margin: 0;
  padding: 16px;
  overflow: auto;
  border: 1px solid var(--border-color);
  border-radius: 6px;
  background: var(--bg-panel);
  color: var(--text-primary);
  font-family: 'Consolas', 'Monaco', monospace;
  font-size: 13px;
  line-height: 1.6;
  white-space: pre-wrap;
  word-break: break-all;
}

.drawer-actions {
  display: flex;
  gap: 8px;
  justify-content: flex-end;
  padding: 12px 0;
  border-top: 1px solid var(--border-color);
}
</style>
