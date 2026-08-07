<template>
  <section class="ai-insight-panel" :class="{ 'is-expanded': expanded }" :style="{ height: expanded ? `${height}px` : '42px' }">
    <div v-if="expanded" class="ai-panel-resizer" @mousedown="startResize" />
    <div class="ai-panel-collapsed">
      <button class="ai-panel-title" type="button" :disabled="disabled" @click="toggleExpanded">
        <DIcon name="ai_assistant" :size="14" />
        <span>AI 洞察</span>
      </button>
      <div class="ai-panel-chips">
        <button
          v-for="chip in smartChips"
          :key="chip"
          class="ai-chip"
          type="button"
          :disabled="disabled || loading"
          @click="sendChip(chip)"
        >
          {{ chip }}
        </button>
      </div>
      <button class="ai-btn-ghost" type="button" :disabled="disabled" @click="toggleExpanded">
        {{ expanded ? '收起' : '展开' }}
      </button>
    </div>

    <div v-if="expanded" class="ai-panel-body">
      <div class="ai-panel-input-row">
        <input
          v-model="question"
          class="ai-panel-input"
          type="text"
          placeholder="向当前结果集提问..."
          :disabled="disabled || loading"
          @keydown.enter.prevent="submitQuestion"
        />
        <button class="ai-btn-primary" type="button" :aria-busy="loading" :disabled="disabled || loading || !question.trim()" @click="submitQuestion">
          发送
        </button>
      </div>
      <div class="ai-panel-answer">
        <div v-if="loading" class="ai-panel-loading">
          <span class="ai-skeleton" />
          <span class="ai-skeleton short" />
        </div>
        <div v-else-if="answer" class="ai-panel-markdown" v-html="renderAnswer(answer)" />
        <div v-else-if="nextSql" class="ai-next-sql">
          <pre><code>{{ nextSql }}</code></pre>
          <button class="ai-btn-secondary" type="button" @click="$emit('insertSql', nextSql)">插入编辑器</button>
        </div>
        <div v-else class="ai-panel-empty">选择一个快捷问题，或直接输入问题。</div>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import DIcon from '../DIcon.vue'
import type { AiContextSnapshot, ColumnStats } from '../../types/ai-context'
import { renderSafeMarkdown } from '../../utils/safeMarkdown'

const props = defineProps<{
  context: AiContextSnapshot
  answer?: string
  loading?: boolean
  disabled?: boolean
}>()

const emit = defineEmits<{
  submit: [payload: { question: string; context: AiContextSnapshot }]
  nextQuery: [payload: { intent: string; context: AiContextSnapshot }]
  insertSql: [sql: string]
}>()

const expanded = ref(false)
const height = ref(220)
const question = ref('')
const nextSql = ref('')
let startY = 0
let startHeight = 0

const smartChips = computed(() => computeSmartChips(props.context.columns || []))

function computeSmartChips(columns: ColumnStats[]): string[] {
  const chips = ['总结这批数据', '生成下一步 SQL', '数据质量检查']
  const types = columns.map(c => String(c.dataType || '').toLowerCase())
  const names = columns.map(c => c.name.toLowerCase())
  if (types.some(t => /int|decimal|number|double|float|numeric/.test(t))) chips.push('统计分布', '找异常值')
  if (types.some(t => /date|time|timestamp/.test(t)) || names.some(n => /date|time|created|updated/.test(n))) chips.push('按时间趋势', '最近N天')
  if (columns.some(c => (c.distinctCount ?? 999) > 1 && (c.distinctCount ?? 999) <= 12)) chips.push('按状态分组')
  return chips
}

function toggleExpanded() {
  if (props.disabled) return
  expanded.value = !expanded.value
}

function sendChip(chip: string) {
  question.value = chip
  if (!expanded.value) expanded.value = true
  if (chip === '生成下一步 SQL') {
    nextSql.value = ''
    emit('nextQuery', { intent: chip, context: props.context })
    return
  }
  submitQuestion()
}

function showNextSql(sql: string) {
  nextSql.value = sql
}

defineExpose({ showNextSql })

function submitQuestion() {
  const text = question.value.trim()
  if (!text || props.disabled || props.loading) return
  emit('submit', { question: text, context: props.context })
}

function startResize(e: MouseEvent) {
  startY = e.clientY
  startHeight = height.value
  document.addEventListener('mousemove', onResize)
  document.addEventListener('mouseup', stopResize)
}

function onResize(e: MouseEvent) {
  const delta = startY - e.clientY
  height.value = Math.min(360, Math.max(160, startHeight + delta))
}

function stopResize() {
  document.removeEventListener('mousemove', onResize)
  document.removeEventListener('mouseup', stopResize)
}

function renderAnswer(text: string): string {
  return renderSafeMarkdown(text)
}

onBeforeUnmount(stopResize)
</script>

<style scoped>
.ai-insight-panel {
  position: relative;
  flex: 0 0 auto;
  overflow: hidden;
  border-top: 1px solid var(--ai-border);
  background: color-mix(in srgb, var(--bg-panel) 95%, var(--ai-surface));
  transition: height var(--ai-transition-expand);
}

.ai-panel-resizer {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  height: 5px;
  cursor: ns-resize;
}

.ai-panel-collapsed {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 42px;
  padding: 6px 10px;
}

.ai-panel-title {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  border: none;
  background: transparent;
  color: var(--ai-primary);
  font-weight: 700;
  cursor: pointer;
}

.ai-panel-chips {
  display: flex;
  flex: 1;
  gap: 6px;
  overflow: hidden;
}

.ai-panel-body {
  display: flex;
  height: calc(100% - 42px);
  min-height: 0;
  flex-direction: column;
  gap: 8px;
  padding: 0 10px 10px;
}

.ai-panel-input-row {
  display: flex;
  gap: 8px;
}

.ai-panel-input {
  flex: 1;
  height: 32px;
  box-sizing: border-box;
  padding: 0 10px;
  border: 1px solid var(--ai-border);
  border-radius: 6px;
  outline: none;
  background: var(--bg-elevated);
  color: var(--text-primary);
}

.ai-panel-answer {
  flex: 1;
  min-height: 0;
  overflow: auto;
  border: 1px solid var(--ai-border);
  border-radius: 6px;
  padding: 10px;
  background: var(--ai-surface);
}

.ai-panel-loading .short {
  width: 60%;
}

.ai-panel-markdown {
  color: var(--text-primary);
  font-size: 12px;
  line-height: 1.6;
}

.ai-next-sql {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.ai-next-sql pre {
  margin: 0;
  padding: 8px;
  border-radius: 6px;
  background: var(--bg-panel);
  color: var(--text-primary);
  font-family: ui-monospace, 'Cascadia Code', Consolas, monospace;
  font-size: 12px;
  line-height: 1.55;
  white-space: pre-wrap;
}

.ai-panel-empty {
  color: var(--text-muted);
  font-size: 12px;
}
</style>
