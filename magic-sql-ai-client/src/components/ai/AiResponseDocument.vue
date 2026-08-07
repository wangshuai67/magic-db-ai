<template>
  <article class="ai-response-document" :data-intent="document.intent" :aria-busy="document.partial || undefined">
    <div v-if="document.partial" class="document-state">{{ translateOr('aiPanel.generatingStructuredResponse', '正在生成结构化响应…') }}</div>

    <template v-for="(block, index) in document.blocks" :key="block.id || `${block.type}:${index}`">
      <section
        v-if="block.type === 'narrative'"
        class="response-block narrative-block"
        v-html="renderNarrative(block.markdown)"
      />

      <AiObjectListBlock
        v-else-if="block.type === 'object-list'"
        class="response-block"
        :block="block"
        @refresh="emitAction({ id: 'refresh-objects', blockId: block.id })"
        @open-object="payload => emitAction({ id: 'open-object', ...payload })"
        @open-structure="payload => emitAction({ id: 'open-object-structure', ...payload })"
        @generate-select="payload => emitAction({ id: 'generate-select', ...payload })"
        @copy-qualified-name="payload => emitAction({ id: 'copy-qualified-name', ...payload })"
      />

      <AiSqlBlock
        v-else-if="block.type === 'sql'"
        class="response-block"
        :block="block"
        :purpose="resolveSqlPurpose(block)"
        :safety="resolveSqlSafety(block)"
        @run="payload => emitAction({ id: 'execute-sql', ...payload })"
        @open-query="payload => emitAction({ id: 'open-sql-tab', ...payload })"
        @review="payload => emitAction({ id: 'review-sql', ...payload })"
        @copy="payload => emitAction({ id: 'copy-sql', ...payload })"
        @insert="payload => emitAction({ id: 'insert-sql', ...payload })"
        @append="payload => emitAction({ id: 'append-sql', ...payload })"
        @replace="payload => emitAction({ id: 'replace-sql', ...payload })"
      />

      <AiResultBlock v-else-if="block.type === 'result'" class="response-block" :block="block" />

      <AiRecoveryBlock
        v-else
        class="response-block"
        :block="block"
        @submit-clarification="payload => emitAction({ id: 'submit-clarification', ...payload })"
        @retry="payload => emitAction({ id: 'retry', ...payload })"
        @confirm-write="payload => emitAction({ id: 'confirm-write', ...payload })"
        @cancel-write="payload => emitAction({ id: 'cancel-write', ...payload })"
        @suggestion="emitModelAction"
      />
    </template>

    <div v-if="visibleDocumentActions.length" class="document-actions">
      <button
        v-for="action in visibleDocumentActions"
        :key="`${action.id}:${action.targetBlockId || ''}:${action.value || ''}`"
        type="button"
        :disabled="action.disabled"
        @click="emitModelAction(action)"
      >{{ action.label }}</button>
    </div>
  </article>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { renderSafeMarkdown } from '../../utils/safeMarkdown'
import { translateOr } from '../../utils/i18nText'
import {
  isAiResponseActionId,
  type AiObjectListItem,
  type AiResponseAction,
  type AiResponseActionId,
  type AiResponseDocument,
  type AiSqlBlock as AiSqlBlockModel
} from '../../lib/ai/aiResponse'
import AiObjectListBlock from './AiObjectListBlock.vue'
import AiRecoveryBlock from './AiRecoveryBlock.vue'
import AiResultBlock from './AiResultBlock.vue'
import AiSqlBlock from './AiSqlBlock.vue'

type AiResponseUiActionId = AiResponseActionId
  | 'refresh-objects'
  | 'open-object-structure'
  | 'generate-select'
  | 'copy-qualified-name'
  | 'review-sql'

type AiResponseUiAction = {
  id: AiResponseUiActionId
  blockId?: string
  targetBlockId?: string
  value?: string
  sql?: string
  item?: AiObjectListItem
  qualifiedName?: string
}

const props = defineProps<{
  document: AiResponseDocument
}>()

const emit = defineEmits<{
  action: [action: AiResponseUiAction]
}>()

const metadataInsertActions = new Set<AiResponseActionId>(['insert-sql', 'append-sql', 'replace-sql'])
const visibleDocumentActions = computed(() => (props.document.actions ?? []).filter(action => {
  if (!isAiResponseActionId(action.id)) return false
  return props.document.intent !== 'inspect-objects' || !metadataInsertActions.has(action.id)
}))

function resolveSqlPurpose(block: AiSqlBlockModel): 'query' | 'metadata' | 'write' | 'explain' {
  if (props.document.intent === 'inspect-objects') return 'metadata'
  if (props.document.intent === 'explain-sql') return 'explain'
  if (props.document.intent === 'review-write' || block.readOnly === false) return 'write'
  return 'query'
}

function resolveSqlSafety(block: AiSqlBlockModel): 'safe' | 'review-required' | 'blocked' {
  const readOnly = block.readOnly ?? block.statementType === 'query'
  if (readOnly && props.document.executionPolicy.mode === 'read-only') return 'safe'
  if (!readOnly && props.document.executionPolicy.mode === 'confirm-write') return 'review-required'
  return 'blocked'
}

function renderNarrative(markdown: string): string {
  return renderSafeMarkdown(markdown)
}

function emitAction(action: AiResponseUiAction) {
  emit('action', action)
}

function emitModelAction(action: AiResponseAction) {
  if (action.disabled || !isAiResponseActionId(action.id)) return
  emitAction({
    id: action.id,
    ...(action.targetBlockId ? { targetBlockId: action.targetBlockId } : {}),
    ...(action.value ? { value: action.value } : {})
  })
}
</script>

<style scoped>
.ai-response-document {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
}

.response-block {
  padding: 11px 12px;
  border: 1px solid color-mix(in srgb, var(--ai-border) 58%, var(--border-color));
  border-radius: 9px;
  background: color-mix(in srgb, var(--bg-panel) 96%, var(--ai-surface));
}

.narrative-block {
  color: var(--text-primary);
  font-size: 13px;
  line-height: 1.7;
  white-space: pre-wrap;
  word-break: break-word;
}

.document-state {
  color: var(--ai-primary);
  font-size: 11px;
}

.document-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 7px;
}

.document-actions button {
  padding: 6px 10px;
  border: 1px solid var(--ai-border);
  border-radius: 7px;
  background: var(--ai-surface);
  color: var(--ai-primary);
  font-size: 11px;
  cursor: pointer;
}

.document-actions button:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
</style>
