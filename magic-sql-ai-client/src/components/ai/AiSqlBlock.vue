<template>
  <section class="ai-sql-block" :data-purpose="resolvedPurpose" :data-safety="resolvedSafety">
    <header class="sql-header">
      <div class="sql-title-row">
        <h4>{{ block.title || 'SQL' }}</h4>
        <span v-if="block.dialect" class="sql-badge">{{ block.dialect }}</span>
        <span v-if="block.statementType" class="sql-badge">{{ block.statementType }}</span>
        <span class="sql-safety" :class="`is-${resolvedSafety}`">{{ safetyLabel }}</span>
      </div>
    </header>

    <p v-if="block.explanation" class="sql-explanation">{{ block.explanation }}</p>
    <pre class="sql-code"><code>{{ block.sql }}</code></pre>

    <div class="sql-actions">
      <button
        v-if="canRun"
        class="ai-btn-primary"
        type="button"
        :disabled="actionDisabled"
        @click="emit('run', payload)"
      >运行</button>
      <button
        v-if="showOpenQuery"
        class="ai-btn-secondary"
        type="button"
        :disabled="actionDisabled"
        @click="emit('open-query', payload)"
      >新查询页</button>
      <button
        v-if="showReview"
        class="ai-btn-secondary"
        type="button"
        :disabled="actionDisabled"
        @click="emit('review', payload)"
      >在编辑器中审查</button>
      <button class="ai-btn-ghost" type="button" :disabled="actionDisabled" @click="emit('copy', payload)">复制</button>
      <button
        v-if="showEditorActions"
        class="ai-btn-ghost edit-toggle"
        type="button"
        :aria-expanded="editorActionsOpen"
        :disabled="actionDisabled"
        @click="editorActionsOpen = !editorActionsOpen"
      >编辑操作</button>
    </div>

    <div v-if="showEditorActions && editorActionsOpen" class="sql-edit-actions">
      <button type="button" :disabled="actionDisabled" @click="emit('insert', payload)">插入光标处</button>
      <button type="button" :disabled="actionDisabled" @click="emit('append', payload)">追加到末尾</button>
      <button type="button" :disabled="actionDisabled" @click="emit('replace', payload)">替换当前 SQL</button>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import type { AiSqlBlock } from '../../lib/ai/aiResponse'

type AiSqlPurpose = 'query' | 'metadata' | 'write' | 'explain'
type AiSqlSafety = 'safe' | 'review-required' | 'blocked'

interface AiSqlActionPayload {
  blockId?: string
  sql: string
}

const props = withDefaults(defineProps<{
  block: AiSqlBlock
  purpose?: AiSqlPurpose
  safety?: AiSqlSafety
  disabled?: boolean
}>(), {
  purpose: undefined,
  safety: undefined,
  disabled: false
})

const emit = defineEmits<{
  run: [payload: AiSqlActionPayload]
  'open-query': [payload: AiSqlActionPayload]
  review: [payload: AiSqlActionPayload]
  copy: [payload: AiSqlActionPayload]
  insert: [payload: AiSqlActionPayload]
  append: [payload: AiSqlActionPayload]
  replace: [payload: AiSqlActionPayload]
}>()

const editorActionsOpen = ref(false)
const inferredReadOnly = computed(() => props.block.readOnly ?? props.block.statementType === 'query')
const resolvedPurpose = computed<AiSqlPurpose>(() =>
  props.purpose ?? (inferredReadOnly.value ? 'query' : 'write')
)
const resolvedSafety = computed<AiSqlSafety>(() =>
  props.safety ?? (inferredReadOnly.value ? 'safe' : 'review-required')
)
const actionDisabled = computed(() => props.disabled || !props.block.sql.trim())
const payload = computed<AiSqlActionPayload>(() => ({
  blockId: props.block.id,
  sql: props.block.sql
}))

const canRun = computed(() =>
  resolvedPurpose.value !== 'metadata'
  && inferredReadOnly.value
  && resolvedSafety.value === 'safe'
)
const showOpenQuery = computed(() => resolvedPurpose.value !== 'metadata')
const showReview = computed(() =>
  resolvedPurpose.value !== 'metadata'
  && (!inferredReadOnly.value || resolvedPurpose.value === 'write' || resolvedSafety.value !== 'safe')
)
const showEditorActions = computed(() => resolvedPurpose.value !== 'metadata')
const safetyLabel = computed(() => ({
  safe: inferredReadOnly.value ? '只读' : '可执行',
  'review-required': '需审查',
  blocked: '禁止直接运行'
})[resolvedSafety.value])
</script>

<style scoped>
.ai-sql-block {
  display: flex;
  flex-direction: column;
  gap: 9px;
}

.sql-header,
.sql-title-row,
.sql-actions,
.sql-edit-actions {
  display: flex;
  align-items: center;
}

.sql-header {
  justify-content: space-between;
}

.sql-title-row,
.sql-actions,
.sql-edit-actions {
  flex-wrap: wrap;
  gap: 7px;
}

.sql-title-row h4 {
  margin: 0;
  color: var(--text-primary);
  font-size: 13px;
}

.sql-badge,
.sql-safety {
  padding: 2px 7px;
  border-radius: 999px;
  background: var(--bg-elevated);
  color: var(--text-secondary);
  font-size: 10px;
  text-transform: uppercase;
}

.sql-safety.is-safe {
  color: var(--success);
}

.sql-safety.is-review-required {
  color: var(--warning);
}

.sql-safety.is-blocked {
  color: var(--danger);
}

.sql-explanation {
  margin: 0;
  color: var(--text-secondary);
  font-size: 12px;
  line-height: 1.6;
}

.sql-code {
  max-height: 320px;
  margin: 0;
  padding: 11px 12px;
  overflow: auto;
  border: 1px solid var(--border-color);
  border-radius: 8px;
  background: var(--bg-code, var(--bg-panel));
  color: var(--text-primary);
  font-family: ui-monospace, 'Cascadia Code', Consolas, monospace;
  font-size: 12px;
  line-height: 1.55;
  white-space: pre-wrap;
}

.sql-actions,
.sql-edit-actions {
  justify-content: flex-end;
}

.sql-edit-actions {
  padding-top: 8px;
  border-top: 1px dashed var(--border-color);
}

.sql-edit-actions button {
  padding: 5px 9px;
  border: 1px solid var(--border-color);
  border-radius: 6px;
  background: var(--bg-panel);
  color: var(--text-secondary);
  font-size: 11px;
  cursor: pointer;
}

.sql-edit-actions button:hover {
  border-color: var(--ai-border-active);
  color: var(--ai-primary);
}

button:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
</style>
