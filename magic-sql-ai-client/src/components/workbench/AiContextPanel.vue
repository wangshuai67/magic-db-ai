<template>
  <div class="ai-context-panel" :class="{ collapsed: collapsed }">
    <div class="context-panel-header">
      <span>上下文</span>
      <span v-if="collapsed" class="context-panel-summary">{{ compactSummary }}</span>
      <button
        type="button"
        class="context-toggle"
        :title="collapsed ? '展开上下文' : '收起上下文'"
        @click="$emit('update:collapsed', !collapsed)"
      >
        <el-icon><ArrowDown /></el-icon>
      </button>
    </div>
    <div class="context-panel-body" :class="{ 'sql-expanded': sqlExpanded }">
      <div class="context-section">
        <div class="context-section-title">连接信息</div>
        <div class="context-item context-compact">
          {{ connection?.name || '未连接' }} • {{ connection?.dbType || '-' }}
          <template v-if="database"> • {{ database }}</template>
        </div>
      </div>

      <div v-if="currentSql" class="context-section">
        <div class="context-section-title">当前 SQL</div>
        <div class="context-sql-wrapper">
          <pre class="context-sql" :class="{ expanded: sqlExpanded }">{{ displaySql }}</pre>
          <button
            v-if="currentSql.length > 150"
            type="button"
            class="sql-expand-btn"
            @click="sqlExpanded = !sqlExpanded"
          >
            {{ sqlExpanded ? '收起' : '展开' }}
          </button>
        </div>
        <el-button size="small" text @click="$emit('import-sql')">导入到对话</el-button>
      </div>

      <div v-if="resultSummary" class="context-section">
        <div class="context-section-title">结果摘要</div>
        <div class="context-item">{{ resultSummary.rows }} 行 × {{ resultSummary.cols }} 列</div>
        <el-button size="small" text @click="$emit('import-result')">附加到对话</el-button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed } from 'vue'
import { ArrowDown } from '@element-plus/icons-vue'

const props = defineProps<{
  collapsed: boolean
  connection?: { name: string; dbType: string }
  database?: string
  currentSql?: string
  resultSummary?: { rows: number; cols: number; columns: string[] }
}>()

defineEmits<{
  'update:collapsed': [value: boolean]
  'import-sql': []
  'import-result': []
}>()

const sqlExpanded = ref(false)

const compactSummary = computed(() => {
  const parts = [
    connectionLabel.value,
    props.currentSql ? '已附加当前 SQL' : '',
    props.resultSummary ? `${props.resultSummary.rows} 行 × ${props.resultSummary.cols} 列` : ''
  ].filter(Boolean)
  return parts.join(' · ') || '暂无上下文'
})

const connectionLabel = computed(() => {
  const name = props.connection?.name || '未连接'
  const dbType = props.connection?.dbType || '-'
  return props.database ? `${name} · ${dbType} · ${props.database}` : `${name} · ${dbType}`
})

const displaySql = computed(() => {
  if (!props.currentSql) return ''
  if (sqlExpanded.value || props.currentSql.length <= 500) {
    return props.currentSql
  }
  // Show first 5 lines or 500 chars, whichever is shorter
  const lines = props.currentSql.split('\n')
  const first5Lines = lines.slice(0, 5).join('\n')
  return first5Lines.length > 500
    ? props.currentSql.slice(0, 500) + '...'
    : first5Lines + (lines.length > 5 ? '\n...' : '')
})
</script>

<style scoped>
.ai-context-panel {
  display: flex;
  flex-direction: column;
  background: var(--bg-elevated, #f9fafb);
  border-top: 1px solid var(--border-color, #e5e7eb);
  overflow: hidden;
  flex-shrink: 0;
  transition: max-height 0.2s ease, opacity 0.2s ease;
}

.ai-context-panel.collapsed {
  max-height: 32px;
}

.ai-context-panel.collapsed .context-panel-body {
  display: none;
}

.context-panel-header {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 10px;
  flex-shrink: 0;
  font-size: 11px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: var(--text-muted, #6b7280);
}

.context-panel-summary {
  flex: 1;
  min-width: 0;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  line-height: 1.4;
  text-transform: none;
  letter-spacing: 0;
  font-weight: 500;
  color: var(--text-secondary, #374151);
}

.context-toggle {
  margin-left: auto;
  width: 20px;
  height: 20px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: var(--text-muted, #6b7280);
  cursor: pointer;
  transition: transform 0.2s ease;
}

.context-toggle:hover {
  border-color: var(--border-color, #e5e7eb);
  background: var(--bg-hover, #f3f4f6);
  color: var(--text-primary, #111827);
}

.ai-context-panel.collapsed .context-toggle {
  transform: rotate(180deg);
}

.context-panel-body {
  display: grid;
  grid-template-columns: minmax(120px, 0.8fr) minmax(0, 1.4fr) minmax(120px, 0.8fr);
  gap: 8px;
  /* 必须 >= .context-sql 的 max-height + 标题/按钮高度，否则父容器先裁掉子元素，
     子元素放宽 max-height 也看不见（旧值 116px < SQL 块 120px，正是"只显示一点点"的原因） */
  max-height: 200px;
  overflow: auto;
  padding: 0 10px 8px;
}

/* SQL 展开时同步放宽父容器，否则 .context-sql.expanded 的 400px 只会变成父容器滚动 */
.context-panel-body.sql-expanded {
  max-height: 460px;
}

.context-section {
  min-width: 0;
}

.context-section-title {
  font-size: 12px;
  font-weight: 600;
  color: var(--text-primary, #111827);
  margin-bottom: 4px;
}

.context-item {
  font-size: 11px;
  color: var(--text-secondary, #374151);
  padding: 4px 0;
  line-height: 1.5;
}

.context-item.context-compact {
  white-space: normal;
  word-break: break-word;
  overflow-wrap: break-word;
  line-height: 1.5;
  font-weight: 500;
  color: var(--text-primary, #111827);
}

.context-sql-wrapper {
  position: relative;
}

.context-sql {
  font-size: 11px;
  font-family: ui-monospace, 'Cascadia Code', Consolas, monospace;
  color: var(--text-secondary, #374151);
  background: var(--bg-panel, #ffffff);
  padding: 6px;
  border-radius: 4px;
  margin: 4px 0;
  overflow: hidden;
  white-space: pre-wrap;
  word-break: break-all;
  max-height: 120px;
  transition: max-height 0.2s ease;
}

.context-sql.expanded {
  max-height: 400px;
  overflow-y: auto;
}

.sql-expand-btn {
  position: absolute;
  right: 8px;
  bottom: 14px;
  padding: 2px 8px;
  font-size: 11px;
  background: var(--bg-elevated, #f9fafb);
  border: 1px solid var(--border-color, #e5e7eb);
  border-radius: 4px;
  color: var(--text-secondary, #374151);
  cursor: pointer;
  transition: all 0.15s ease;
}

.sql-expand-btn:hover {
  background: var(--bg-hover, #f3f4f6);
  color: var(--text-primary, #111827);
  border-color: var(--ai-border, #d1d5db);
}

@media (max-width: 1280px) {
  .context-panel-body {
    grid-template-columns: 1fr;
  }
}
</style>
