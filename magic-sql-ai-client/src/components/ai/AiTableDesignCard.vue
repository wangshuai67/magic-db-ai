<template>
  <div class="ai-response-card ai-table-design-card">
    <div class="design-header">
      <div class="design-head-text">
        <div class="design-title">
          {{ headerTitle }}
          <span v-if="loading" class="design-streaming">生成中…</span>
        </div>
      </div>
      <button class="ai-btn-ghost" type="button" @click="$emit('close')">关闭</button>
    </div>

    <div class="design-tabs">
      <button
        class="design-tab"
        :class="{ active: activeTab === 'explain' }"
        type="button"
        @click="activeTab = 'explain'"
      >
        说明
      </button>
      <button
        class="design-tab"
        :class="{ active: activeTab === 'fields' }"
        type="button"
        @click="activeTab = 'fields'"
      >
        表结构<span v-if="totalColumns" class="design-tab-badge">{{ totalColumns }}</span>
      </button>
      <button
        class="design-tab"
        :class="{ active: activeTab === 'sql' }"
        type="button"
        @click="activeTab = 'sql'"
      >
        SQL
      </button>
    </div>

    <!-- 说明 tab -->
    <div v-show="activeTab === 'explain'" class="design-tab-panel">
      <div v-if="loading && !result?.explanation" class="design-skeleton">
        <span class="ai-skeleton" />
        <span class="ai-skeleton" />
        <span class="ai-skeleton short" />
      </div>
      <div v-else-if="result?.explanation" class="design-explain">{{ result.explanation }}</div>
      <div v-else class="design-empty">暂无设计说明。</div>
    </div>

    <!-- 表结构 tab -->
    <div v-show="activeTab === 'fields'" class="design-tab-panel">
      <!-- 流式生成中且尚无结构化结果：骨架屏 -->
      <div v-if="loading && !tables.length" class="design-skeleton">
        <span class="ai-skeleton" />
        <span class="ai-skeleton" />
        <span class="ai-skeleton short" />
      </div>

      <template v-else-if="tables.length">
        <!-- 多表：左侧表选择器 -->
        <div v-if="tables.length > 1" class="design-table-picker">
          <button
            v-for="(t, idx) in tables"
            :key="t.tableName + idx"
            class="design-table-chip"
            :class="{ active: idx === activeTableIndex }"
            type="button"
            @click="activeTableIndex = idx"
          >
            {{ t.tableName || `表${idx + 1}` }}
            <span class="chip-count">{{ t.columns.length }}</span>
          </button>
        </div>

        <div class="design-table-wrap">
          <table class="design-dict-table">
            <thead>
              <tr>
                <th class="col-idx">#</th>
                <th>字段名</th>
                <th>类型</th>
                <th class="col-flag">主键</th>
                <th class="col-flag">允许空</th>
                <th>默认值</th>
                <th>注释</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="(field, idx) in activeColumns" :key="field.name + idx">
                <td class="col-idx">{{ idx + 1 }}</td>
                <td class="cell-name">
                  {{ field.name }}
                  <span v-if="field.primaryKey" class="pk-dot" title="主键">🔑</span>
                </td>
                <td class="cell-type">{{ field.type || '—' }}</td>
                <td class="col-flag">{{ field.primaryKey ? '是' : '' }}</td>
                <td class="col-flag">{{ field.nullable ? '是' : '否' }}</td>
                <td class="cell-default">{{ field.defaultValue || '—' }}</td>
                <td class="cell-comment">{{ field.comment || '—' }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </template>

      <div v-else class="design-empty">未能解析出表结构，请查看 SQL 选项卡。</div>
    </div>

    <!-- SQL tab -->
    <div v-show="activeTab === 'sql'" class="design-tab-panel">
      <div class="design-ddl">
        <pre><code>{{ displayDdl }}</code><span v-if="loading" class="cursor">▍</span></pre>
      </div>
    </div>

    <div v-if="ddlIncomplete" class="design-ddl-warning" role="alert">
      模型返回的 DDL 不完整，请重新生成
    </div>
    <div class="design-actions">
      <button class="ai-btn-primary" type="button" :disabled="!insertableDdl" @click="$emit('newTab', insertableDdl)">新 SQL 窗口</button>
      <button class="ai-btn-secondary" type="button" :disabled="!insertableDdl" @click="$emit('append', insertableDdl)">追加到末尾</button>
      <button class="ai-btn-secondary danger" type="button" :disabled="!insertableDdl" @click="$emit('replace', insertableDdl)">替换当前窗口</button>
      <button
        v-if="tables.length > 1 && activeTab === 'fields'"
        class="ai-btn-ghost"
        type="button"
        :disabled="!activeTableDdl"
        @click="$emit('append', activeTableDdl)"
      >仅插入当前表</button>
      <button class="ai-btn-ghost" type="button" :disabled="!insertableDdl" @click="copyDdl">复制</button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { ElMessage } from 'element-plus'
import type { DesignTableColumn, DesignTableEntry, DesignTableResult } from '../../api/ai'

const props = defineProps<{
  result: DesignTableResult | null
  loading?: boolean
  /** 流式生成过程中累积的原始 DDL 文本（complete 前实时显示用）。 */
  streamingDdl?: string
}>()

defineEmits<{
  insert: [ddl: string]
  append: [ddl: string]
  newTab: [ddl: string]
  replace: [ddl: string]
  close: []
}>()

const activeTab = ref<'explain' | 'fields' | 'sql'>('explain')
const activeTableIndex = ref(0)

// 结果切换时重置选中表
watch(() => props.result, () => { activeTableIndex.value = 0 })

function cleanFence(text: string): string {
  let t = text || ''
  t = t.replace(/^```\s*sql\s*\n?/i, '')
  t = t.replace(/\n?```\s*$/i, '')
  t = t.replace(/^```\s*\n?/i, '')
  return t.trim()
}

// 完整 DDL：优先用结构化结果，否则用流式累积文本
const fullDdl = computed(() => {
  if (props.result) return props.result.ddl || props.result.rawResponse || ''
  return props.streamingDdl || ''
})

// SQL tab 显示文本（去掉 markdown 围栏）
const displayDdl = computed(() => cleanFence(fullDdl.value))

interface ParsedTable {
  tableName: string
  ddl: string
  columns: DesignTableColumn[]
}

// 表列表：后端结构化 tables 优先；否则前端从 DDL 解析（兼容旧后端 / 流式兜底）
const tables = computed<ParsedTable[]>(() => {
  const backend = props.result?.tables
  if (backend && backend.length) {
    return backend.map((t: DesignTableEntry) => ({
      tableName: t.tableName,
      ddl: cleanFence(t.ddl),
      columns: t.columns || []
    }))
  }
  // 旧后端只有顶层 columns
  if (props.result?.columns && props.result.columns.length) {
    return [{
      tableName: props.result.tableName || '',
      ddl: displayDdl.value,
      columns: props.result.columns
    }]
  }
  // 完全兜底：前端解析（仅在无结构化数据时）
  return parseDdlTables(displayDdl.value)
})

const totalColumns = computed(() => tables.value.reduce((sum, t) => sum + t.columns.length, 0))

const activeTable = computed<ParsedTable | null>(() => {
  if (!tables.value.length) return null
  const idx = Math.min(activeTableIndex.value, tables.value.length - 1)
  return tables.value[idx]
})

const activeColumns = computed<DesignTableColumn[]>(() => activeTable.value?.columns || [])
const activeTableDdl = computed(() => activeTable.value?.ddl || '')

const headerTitle = computed(() => {
  if (tables.value.length > 1) return `AI 设计表（${tables.value.length} 张表）`
  return tables.value[0]?.tableName || props.result?.tableName || 'AI 设计表'
})

const insertableDdl = computed(() => isCompleteDdl(displayDdl.value) ? displayDdl.value : '')
const ddlIncomplete = computed(() => Boolean(displayDdl.value) && !isCompleteDdl(displayDdl.value))

function isCompleteDdl(ddl: string): boolean {
  if (!/\bCREATE\s+TABLE\b/i.test(ddl)) return false
  let depth = 0
  let inString = false
  let quote = ''
  for (let i = 0; i < ddl.length; i++) {
    const ch = ddl[i]
    if (inString) {
      if (ch === quote) {
        if (quote === "'" && ddl[i + 1] === "'") i++
        else inString = false
      }
      continue
    }
    if (ch === "'" || ch === '"' || ch === '`') { inString = true; quote = ch }
    else if (ch === '(') depth++
    else if (ch === ')' && --depth < 0) return false
  }
  return !inString && depth === 0
}

/**
 * 从 DDL 文本解析所有 CREATE TABLE（前端兜底，后端无结构化数据时使用）。
 */
function parseDdlTables(ddl: string): ParsedTable[] {
  if (!ddl) return []
  const result: ParsedTable[] = []
  const re = /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?[`"\[]?([\w$.]+)[`"\]]?/gi
  let m: RegExpExecArray | null
  while ((m = re.exec(ddl)) !== null) {
    const tableName = stripQuote(m[1])
    const open = ddl.indexOf('(', m.index)
    if (open < 0) continue
    const close = matchParen(ddl, open)
    if (close < 0) continue
    const body = ddl.slice(open + 1, close)
    const semi = ddl.indexOf(';', close)
    const tableDdl = (semi >= 0 ? ddl.slice(m.index, semi + 1) : ddl.slice(m.index, close + 1)).trim()
    result.push({ tableName, ddl: tableDdl, columns: parseColumnsFromBody(body) })
  }
  return result
}

function matchParen(text: string, open: number): number {
  let depth = 0
  let inStr = false
  let quote = ''
  for (let i = open; i < text.length; i++) {
    const ch = text[i]
    if (inStr) {
      if (ch === quote) inStr = false
      continue
    }
    if (ch === "'" || ch === '"' || ch === '`') { inStr = true; quote = ch; continue }
    if (ch === '(') depth++
    else if (ch === ')') { depth--; if (depth === 0) return i }
  }
  return -1
}

const stripQuote = (s: string) => s.replace(/^[`"\[]/, '').replace(/[`"\]]$/, '')

function parseColumnsFromBody(body: string): DesignTableColumn[] {
  const lines: string[] = []
  let depth = 0
  let buf = ''
  for (const ch of body) {
    if (ch === '(') depth++
    else if (ch === ')') depth--
    if (ch === ',' && depth === 0) {
      if (buf.trim()) lines.push(buf.trim())
      buf = ''
    } else {
      buf += ch
    }
  }
  if (buf.trim()) lines.push(buf.trim())

  const pkColumns = new Set<string>()
  const fields: DesignTableColumn[] = []
  const constraintKw = /^(PRIMARY\s+KEY|UNIQUE|KEY|INDEX|CONSTRAINT|FOREIGN\s+KEY|CHECK)\b/i

  for (const raw of lines) {
    const line = raw.trim()
    if (!line) continue
    if (/^PRIMARY\s+KEY/i.test(line)) {
      const mm = line.match(/\(([^)]*)\)/)
      if (mm) mm[1].split(',').forEach(c => pkColumns.add(stripQuote(c.trim()).toLowerCase()))
      continue
    }
    if (constraintKw.test(line)) continue

    const nameMatch = line.match(/^([`"\[]?[\w$]+[`"\]]?)\s+(.+)$/)
    if (!nameMatch) continue
    const name = stripQuote(nameMatch[1])
    const rest = nameMatch[2]

    const typeMatch = rest.match(/^([\w]+(\s*\([^)]*\))?(\s+unsigned)?(\s+zerofill)?)/i)
    const type = typeMatch ? typeMatch[1].replace(/\s+/g, ' ').trim() : ''

    const upper = rest.toUpperCase()
    const isPk = /\bPRIMARY\s+KEY\b/.test(upper)
    if (isPk) pkColumns.add(name.toLowerCase())
    const nullable = !/\bNOT\s+NULL\b/.test(upper) && !isPk

    let defaultValue = ''
    const defMatch = rest.match(/\bDEFAULT\s+('(?:[^']|'')*'|"[^"]*"|[^\s,]+)/i)
    if (defMatch) {
      defaultValue = defMatch[1].replace(/^'|'$/g, '').replace(/^"|"$/g, '')
      if (/^null$/i.test(defaultValue)) defaultValue = ''
    }
    if (/\bAUTO_INCREMENT\b/i.test(rest)) defaultValue = defaultValue || 'AUTO_INCREMENT'

    let comment = ''
    const commentMatch = rest.match(/\bCOMMENT\s+'((?:[^']|'')*)'/i)
    if (commentMatch) comment = commentMatch[1].replace(/''/g, "'")

    fields.push({ name, type, nullable, primaryKey: isPk, defaultValue, comment })
  }

  for (const f of fields) {
    if (pkColumns.has(f.name.toLowerCase())) {
      f.primaryKey = true
      f.nullable = false
    }
  }
  return fields
}

async function copyDdl() {
  if (!insertableDdl.value) return
  await navigator.clipboard.writeText(insertableDdl.value)
  ElMessage.success('已复制')
}
</script>

<style scoped>
.ai-table-design-card {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.design-header,
.design-actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.design-head-text {
  min-width: 0;
}

.design-title {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 14px;
  font-weight: 700;
  color: var(--text-primary);
}

.design-streaming {
  color: var(--ai-primary);
  font-size: 11px;
  font-weight: 500;
}

.design-subtitle {
  margin-top: 3px;
  color: var(--text-secondary);
  font-size: 12px;
}

/* ===== Tabs ===== */
.design-tabs {
  display: flex;
  gap: 4px;
  border-bottom: 1px solid var(--border-color);
}

.design-tab {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 6px 14px;
  border: none;
  border-bottom: 2px solid transparent;
  margin-bottom: -1px;
  background: transparent;
  color: var(--text-secondary);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}

.design-tab:hover {
  color: var(--text-primary);
}

.design-tab.active {
  color: var(--ai-primary);
  border-bottom-color: var(--ai-primary);
}

.design-tab-badge {
  min-width: 16px;
  padding: 0 5px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--ai-primary) 16%, transparent);
  color: var(--ai-primary);
  font-size: 10px;
  line-height: 16px;
  text-align: center;
}

.design-tab-panel {
  min-height: 60px;
}

/* ===== Multi-table picker ===== */
.design-table-picker {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-bottom: 8px;
}

.design-table-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 10px;
  border: 1px solid var(--border-color);
  border-radius: 999px;
  background: var(--bg-panel);
  color: var(--text-secondary);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}

.design-table-chip:hover {
  color: var(--text-primary);
  border-color: var(--ai-border-active);
}

.design-table-chip.active {
  color: #fff;
  background: var(--ai-primary);
  border-color: var(--ai-primary);
}

.chip-count {
  min-width: 16px;
  padding: 0 5px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--text-muted) 18%, transparent);
  font-size: 10px;
  line-height: 16px;
  text-align: center;
}

.design-table-chip.active .chip-count {
  background: rgba(255, 255, 255, 0.25);
}

/* ===== Data dictionary table ===== */
.design-table-wrap {
  max-height: 46vh;
  overflow: auto;
  scrollbar-color: var(--scrollbar-thumb) transparent;
  scrollbar-width: thin;
  border: 1px solid color-mix(in srgb, var(--ai-border) 58%, var(--border-color));
  border-radius: 8px;
}

.design-dict-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 12px;
}

.design-dict-table th,
.design-dict-table td {
  padding: 6px 10px;
  text-align: left;
  border-bottom: 1px solid var(--border-color);
  white-space: nowrap;
}

.design-dict-table thead th {
  position: sticky;
  top: 0;
  z-index: 1;
  background: color-mix(in srgb, var(--bg-elevated) 92%, var(--ai-surface));
  color: var(--text-secondary);
  font-weight: 600;
}

.design-dict-table tbody tr:last-child td {
  border-bottom: none;
}

.design-dict-table tbody tr:hover td {
  background: color-mix(in srgb, var(--ai-primary) 6%, transparent);
}

.col-idx {
  width: 36px;
  color: var(--text-muted);
  text-align: center;
}

.col-flag {
  width: 56px;
  text-align: center;
}

.cell-name {
  color: var(--text-primary);
  font-weight: 600;
}

.pk-dot {
  margin-left: 4px;
  font-size: 11px;
}

.cell-type {
  color: var(--ai-primary);
  font-family: ui-monospace, 'Cascadia Code', Consolas, monospace;
  font-size: 11px;
}

.cell-default,
.cell-comment {
  color: var(--text-secondary);
  white-space: normal;
}

.design-empty {
  padding: 16px;
  text-align: center;
  color: var(--text-muted);
  font-size: 12px;
}

.design-explain {
  padding: 12px 14px;
  border: 1px solid color-mix(in srgb, var(--ai-border) 58%, var(--border-color));
  border-radius: 8px;
  background: color-mix(in srgb, var(--bg-panel) 94%, var(--ai-surface));
  color: var(--text-primary);
  font-size: 13px;
  line-height: 1.7;
  white-space: pre-wrap;
  max-height: 46vh;
  overflow: auto;
  scrollbar-color: var(--scrollbar-thumb) transparent;
  scrollbar-width: thin;
}

.design-skeleton {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 8px;
}

.design-skeleton .short {
  width: 60%;
}

/* ===== SQL panel ===== */
.design-ddl pre {
  margin: 0;
  max-height: 46vh;
  overflow: auto;
  scrollbar-color: var(--scrollbar-thumb) transparent;
  scrollbar-width: thin;
  padding: 12px;
  border: 1px solid color-mix(in srgb, var(--ai-border) 58%, var(--border-color));
  border-radius: 8px;
  background:
    linear-gradient(180deg, color-mix(in srgb, var(--bg-panel) 94%, var(--ai-surface)), var(--bg-panel));
  color: var(--text-primary);
  font-family: ui-monospace, 'Cascadia Code', Consolas, monospace;
  font-size: 12px;
  line-height: 1.55;
  white-space: pre-wrap;
}

.design-table-wrap::-webkit-scrollbar,
.design-explain::-webkit-scrollbar,
.design-ddl pre::-webkit-scrollbar {
  width: 10px;
  height: 10px;
}

.design-table-wrap::-webkit-scrollbar-track,
.design-explain::-webkit-scrollbar-track,
.design-ddl pre::-webkit-scrollbar-track {
  background: transparent;
  border-radius: 999px;
}

.design-table-wrap::-webkit-scrollbar-thumb,
.design-explain::-webkit-scrollbar-thumb,
.design-ddl pre::-webkit-scrollbar-thumb {
  background: color-mix(in srgb, var(--scrollbar-thumb) 82%, var(--ai-primary) 18%);
  border: 2px solid transparent;
  border-radius: 999px;
  background-clip: content-box;
}

.design-table-wrap::-webkit-scrollbar-thumb:hover,
.design-explain::-webkit-scrollbar-thumb:hover,
.design-ddl pre::-webkit-scrollbar-thumb:hover {
  background: var(--scrollbar-thumb-hover);
  background-clip: content-box;
}

.cursor {
  color: var(--ai-streaming-cursor);
  animation: ai-blink 500ms infinite;
}

.design-actions {
  justify-content: flex-end;
  flex-wrap: wrap;
}

.danger {
  color: var(--danger);
  border-color: color-mix(in srgb, var(--danger) 35%, var(--ai-border));
}
</style>
