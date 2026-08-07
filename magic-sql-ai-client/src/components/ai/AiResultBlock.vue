<template>
  <section class="ai-result-block">
    <header class="result-header">
      <div>
        <h4>{{ translateOr('aiPanel.queryResult', '查询结果') }}</h4>
        <span class="result-metrics">{{ metricsLabel }}</span>
      </div>
      <span v-if="block.truncated" class="result-truncated">{{ translateOr('aiPanel.resultTruncated', '结果已截断') }}</span>
    </header>

    <p v-if="block.summary" class="result-summary">{{ block.summary }}</p>

    <div v-if="block.columns.length" class="result-table-wrap">
      <table>
        <thead>
          <tr>
            <th v-for="column in block.columns" :key="column.key">
              <span>{{ column.label || column.key }}</span>
              <small v-if="column.dataType">{{ column.dataType }}</small>
            </th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="(row, rowIndex) in block.rows" :key="rowIndex">
            <td v-for="column in block.columns" :key="column.key" :title="formatValue(row[column.key])">
              {{ formatValue(row[column.key]) }}
            </td>
          </tr>
        </tbody>
      </table>
      <div v-if="!block.rows.length" class="result-empty">{{ translateOr('aiPanel.querySuccessNoRows', '查询成功，无返回行') }}</div>
    </div>
    <div v-else class="result-empty">{{ translateOr('aiPanel.noDisplayableColumns', '没有可展示的结果列') }}</div>
  </section>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { translateOr } from '../../utils/i18nText'
import type { AiResultBlock } from '../../lib/ai/aiResponse'

const props = defineProps<{
  block: AiResultBlock
}>()

const metricsLabel = computed(() => {
  const rowCount = props.block.rowCount ?? props.block.rows.length
  const parts = [`${rowCount} 行`, `${props.block.columns.length} 列`]
  if (props.block.elapsedMs !== undefined) parts.push(`${props.block.elapsedMs} ms`)
  return parts.join(' · ')
})

function formatValue(value: unknown): string {
  if (value === null) return 'NULL'
  if (value === undefined) return '—'
  if (typeof value === 'string') return value
  if (typeof value === 'bigint') return value.toString()
  if (typeof value === 'object') {
    try {
      return JSON.stringify(value)
    } catch {
      return String(value)
    }
  }
  return String(value)
}
</script>

<style scoped>
.ai-result-block {
  display: flex;
  flex-direction: column;
  gap: 9px;
}

.result-header,
.result-header > div {
  display: flex;
  align-items: center;
  gap: 8px;
}

.result-header {
  justify-content: space-between;
}

.result-header h4 {
  margin: 0;
  color: var(--text-primary);
  font-size: 13px;
}

.result-metrics,
.result-truncated {
  color: var(--text-secondary);
  font-size: 11px;
}

.result-truncated {
  color: var(--warning);
}

.result-summary {
  margin: 0;
  color: var(--text-secondary);
  font-size: 12px;
}

.result-table-wrap {
  max-height: 320px;
  overflow: auto;
  border: 1px solid var(--border-color);
  border-radius: 8px;
}

table {
  width: 100%;
  border-collapse: collapse;
  font-size: 12px;
}

th,
td {
  padding: 7px 10px;
  border-right: 1px solid var(--border-color);
  border-bottom: 1px solid var(--border-color);
  text-align: left;
  white-space: nowrap;
}

th:last-child,
td:last-child {
  border-right: 0;
}

th {
  position: sticky;
  top: 0;
  z-index: 1;
  background: var(--bg-elevated);
  color: var(--text-secondary);
  font-weight: 600;
}

th small {
  display: block;
  margin-top: 2px;
  color: var(--text-muted);
  font-size: 9px;
  font-weight: 400;
}

td {
  max-width: 280px;
  overflow: hidden;
  background: var(--bg-panel);
  color: var(--text-primary);
  text-overflow: ellipsis;
}

.result-empty {
  padding: 18px;
  color: var(--text-muted);
  font-size: 12px;
  text-align: center;
}
</style>
