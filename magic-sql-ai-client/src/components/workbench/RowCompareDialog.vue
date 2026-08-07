<template>
  <el-dialog
    :model-value="visible"
    title="选中行对比"
    width="min(1080px, 92vw)"
    destroy-on-close
    class="row-compare-dialog"
    @update:model-value="$emit('update:visible', $event)"
  >
    <div class="rc-toolbar">
      <div class="rc-summary">
        <span>已选 {{ compareRows.length }} 行</span>
        <span>差异字段 {{ diffItems.length }}</span>
      </div>
      <el-switch v-model="diffOnly" active-text="只看差异" />
    </div>

    <el-table
      v-if="visibleItems.length"
      :data="visibleItems"
      border
      size="small"
      max-height="60vh"
      class="rc-table"
      :row-class-name="rowClassName"
    >
      <el-table-column prop="title" label="字段" width="200" fixed show-overflow-tooltip />
      <el-table-column
        v-for="(_, rowIndex) in compareRows"
        :key="rowIndex"
        :label="rowTitle(rowIndex)"
        min-width="180"
        show-overflow-tooltip
      >
        <template #default="{ row }">
          <span class="rc-value" :class="{ 'is-diff': row.different, 'is-null': row.values[rowIndex].empty }">
            {{ row.values[rowIndex].display }}
          </span>
        </template>
      </el-table-column>
    </el-table>

    <el-empty v-else description="没有可对比的字段" />

    <template #footer>
      <div class="rc-footer">
        <el-button @click="$emit('update:visible', false)">关闭</el-button>
        <el-button type="primary" :disabled="!diffItems.length" @click="copyDiffs">复制差异</el-button>
      </div>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { ElMessage } from 'element-plus'
import type { DataGridColumn } from '../datagrid/types'

const props = defineProps<{
  visible: boolean
  rows: Record<string, unknown>[]
  columns: DataGridColumn[]
  keyColumns?: string[]
}>()

defineEmits<{
  (e: 'update:visible', val: boolean): void
}>()

interface CompareCell {
  raw: unknown
  display: string
  normalized: string
  empty: boolean
}

interface CompareItem {
  key: string
  title: string
  different: boolean
  values: CompareCell[]
}

const diffOnly = ref(false)
const compareRows = computed(() => (props.rows || []).slice(0, 10))
const keyColumns = computed(() => (props.keyColumns || []).filter(Boolean))

watch(() => props.visible, visible => {
  if (visible) diffOnly.value = false
})

const compareColumns = computed(() => {
  const fromGrid = (props.columns || [])
    .map(col => ({ key: col.key, title: col.title || col.key }))
    .filter(col => col.key && !col.key.startsWith('__'))
  if (fromGrid.length) return fromGrid

  const seen = new Set<string>()
  const fallback: Array<{ key: string; title: string }> = []
  for (const row of compareRows.value) {
    for (const key of Object.keys(row || {})) {
      if (key.startsWith('__') || seen.has(key)) continue
      seen.add(key)
      fallback.push({ key, title: key })
    }
  }
  return fallback
})

const compareItems = computed<CompareItem[]>(() => {
  return compareColumns.value.map(column => {
    const values = compareRows.value.map(row => toCell(row?.[column.key]))
    const uniqueValues = new Set(values.map(cell => cell.normalized))
    return {
      key: column.key,
      title: column.title,
      different: uniqueValues.size > 1,
      values
    }
  })
})

const diffItems = computed(() => compareItems.value.filter(item => item.different))
const visibleItems = computed(() => diffOnly.value ? diffItems.value : compareItems.value)

function toCell(value: unknown): CompareCell {
  const raw = unwrapValue(value)
  const display = formatValue(raw)
  return {
    raw,
    display,
    normalized: normalizeValue(raw),
    empty: raw === null || raw === undefined || raw === ''
  }
}

function unwrapValue(value: unknown): unknown {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const obj = value as Record<string, unknown>
    if ('value' in obj && 'type' in obj) return obj.value
  }
  return value
}

function normalizeValue(value: unknown): string {
  const raw = unwrapValue(value)
  if (raw === null || raw === undefined || raw === '') return '<empty>'
  if (raw instanceof Date) return raw.toISOString()
  if (typeof raw === 'object') return stableStringify(raw)
  return String(raw).trim()
}

function formatValue(value: unknown): string {
  if (value === null || value === undefined) return 'NULL'
  if (value === '') return '(empty)'
  if (value instanceof Date) return value.toISOString().replace('T', ' ').replace(/\.\d{3}Z$/, '')
  if (typeof value === 'bigint') return value.toString()
  if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer) return '[BLOB]'
  if (typeof value === 'object') return stableStringify(value)
  return String(value)
}

function stableStringify(value: unknown): string {
  try {
    return JSON.stringify(value, (_key, val) => {
      if (!val || typeof val !== 'object' || Array.isArray(val)) return val
      return Object.keys(val).sort().reduce((acc, key) => {
        ;(acc as Record<string, unknown>)[key] = (val as Record<string, unknown>)[key]
        return acc
      }, {} as Record<string, unknown>)
    })
  } catch {
    return String(value)
  }
}

function rowTitle(index: number) {
  const row = compareRows.value[index]
  const keys = keyColumns.value
    .map(key => `${key}=${formatValue(row?.[key])}`)
    .filter(Boolean)
  return keys.length ? `记录 ${index + 1} · ${keys.join(', ')}` : `记录 ${index + 1}`
}

function rowClassName({ row }: { row: CompareItem }) {
  return row.different ? 'rc-row-diff' : ''
}

async function copyDiffs() {
  const lines = diffItems.value.map(item => {
    const values = item.values.map((cell, index) => `${rowTitle(index)}: ${cell.display}`).join(' | ')
    return `${item.title}: ${values}`
  })
  try {
    await navigator.clipboard.writeText(lines.join('\n'))
    ElMessage.success('已复制差异')
  } catch {
    ElMessage.error('复制失败')
  }
}
</script>

<style scoped>
.rc-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 12px;
}

.rc-summary {
  display: flex;
  align-items: center;
  gap: 12px;
  color: var(--text-secondary);
  font-size: 13px;
}

.rc-table :deep(.rc-row-diff td) {
  background: color-mix(in srgb, var(--warning) 9%, transparent);
}

.rc-value {
  display: inline-block;
  max-width: 100%;
  color: var(--text-primary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  vertical-align: bottom;
}

.rc-value.is-diff {
  color: var(--warning);
  font-weight: 600;
}

.rc-value.is-null {
  color: var(--text-muted);
  font-style: italic;
}

.rc-footer {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}
</style>
