<template>
  <section class="ai-recovery-block" :class="`is-${block.type}`">
    <template v-if="clarification">
      <h4>{{ clarification.question }}</h4>
      <p v-if="clarification.context" class="recovery-context">{{ clarification.context }}</p>
      <div v-if="clarification.options?.length" class="clarification-options">
        <button
          v-for="option in clarification.options"
          :key="option.value"
          type="button"
          @click="emit('submit-clarification', actionPayload(option.value))"
        >
          <strong>{{ option.label }}</strong>
          <span v-if="option.description">{{ option.description }}</span>
        </button>
      </div>
      <form v-if="clarification.allowFreeText" class="clarification-form" @submit.prevent="submitFreeText">
        <input v-model="freeText" aria-label="补充说明" placeholder="输入补充说明" />
        <button class="ai-btn-primary" type="submit" :disabled="!freeText.trim()">提交</button>
      </form>
    </template>

    <template v-else-if="diagnosis">
      <div class="recovery-heading">
        <h4>问题诊断</h4>
        <span v-if="diagnosis.errorCode" class="error-code">{{ diagnosis.errorCode }}</span>
      </div>
      <p class="diagnosis-summary">{{ diagnosis.summary }}</p>
      <dl v-if="diagnosis.cause" class="diagnosis-cause">
        <dt>可能原因</dt>
        <dd>{{ diagnosis.cause }}</dd>
      </dl>
      <div v-if="diagnosis.evidence?.length" class="recovery-list">
        <strong>诊断依据</strong>
        <ul><li v-for="item in diagnosis.evidence" :key="item">{{ item }}</li></ul>
      </div>
      <div v-if="diagnosis.recommendations?.length" class="recovery-list">
        <strong>建议处理</strong>
        <ol><li v-for="item in diagnosis.recommendations" :key="item">{{ item }}</li></ol>
      </div>
      <div class="recovery-actions">
        <button class="ai-btn-secondary" type="button" @click="emit('retry', actionPayload())">重试</button>
      </div>
    </template>

    <template v-else-if="writeReview">
      <div class="recovery-heading">
        <h4>写操作审查</h4>
        <span class="risk-badge" :class="`is-${writeReview.risk}`">{{ riskLabel }}</span>
      </div>
      <p class="diagnosis-summary">{{ writeReview.summary }}</p>
      <dl class="review-facts">
        <template v-if="writeReview.target"><dt>目标</dt><dd>{{ writeReview.target }}</dd></template>
        <dt>操作</dt><dd>{{ writeReview.operation.toUpperCase() }}</dd>
        <template v-if="writeReview.estimatedAffectedRows !== undefined">
          <dt>预计影响</dt><dd>{{ writeReview.estimatedAffectedRows }} 行</dd>
        </template>
      </dl>
      <div v-if="writeReview.warnings?.length" class="recovery-list warning-list">
        <strong>风险提示</strong>
        <ul><li v-for="warning in writeReview.warnings" :key="warning">{{ warning }}</li></ul>
      </div>
      <div class="recovery-actions">
        <button class="ai-btn-secondary" type="button" @click="emit('cancel-write', actionPayload())">取消</button>
        <button class="ai-btn-primary" type="button" @click="emit('confirm-write', actionPayload())">在编辑器中审查</button>
      </div>
    </template>

    <template v-else-if="suggestions">
      <h4>{{ suggestions.title || '接下来可以' }}</h4>
      <div class="suggestion-items">
        <button
          v-for="(item, index) in suggestions.items"
          :key="`${item.title}:${index}`"
          type="button"
          :disabled="!item.action || item.action.disabled || !isAllowedAction(item.action)"
          @click="submitSuggestion(item.action)"
        >
          <strong>{{ item.title }}</strong>
          <span v-if="item.description">{{ item.description }}</span>
        </button>
      </div>
    </template>
  </section>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import {
  isAiResponseActionId,
  type AiClarificationBlock,
  type AiDiagnosisBlock,
  type AiResponseAction,
  type AiSuggestionsBlock,
  type AiWriteReviewBlock
} from '../../lib/ai/aiResponse'

type AiRecoveryResponseBlock =
  | AiClarificationBlock
  | AiDiagnosisBlock
  | AiWriteReviewBlock
  | AiSuggestionsBlock

interface AiRecoveryActionPayload {
  blockId?: string
  value?: string
  targetBlockId?: string
}

const props = defineProps<{
  block: AiRecoveryResponseBlock
}>()

const emit = defineEmits<{
  'submit-clarification': [payload: AiRecoveryActionPayload]
  retry: [payload: AiRecoveryActionPayload]
  'confirm-write': [payload: AiRecoveryActionPayload]
  'cancel-write': [payload: AiRecoveryActionPayload]
  suggestion: [action: AiResponseAction]
}>()

const freeText = ref('')
const clarification = computed(() => props.block.type === 'clarification' ? props.block : null)
const diagnosis = computed(() => props.block.type === 'diagnosis' ? props.block : null)
const writeReview = computed(() => props.block.type === 'write-review' ? props.block : null)
const suggestions = computed(() => props.block.type === 'suggestions' ? props.block : null)
const riskLabel = computed(() => ({ low: '低风险', medium: '中风险', high: '高风险' })[writeReview.value?.risk ?? 'low'])

function actionPayload(value?: string): AiRecoveryActionPayload {
  return {
    blockId: props.block.id,
    ...(value !== undefined ? { value } : {}),
    ...(props.block.type === 'write-review' && props.block.sqlBlockId
      ? { targetBlockId: props.block.sqlBlockId }
      : {})
  }
}

function submitFreeText() {
  const value = freeText.value.trim()
  if (!value) return
  emit('submit-clarification', actionPayload(value))
  freeText.value = ''
}

function isAllowedAction(action: AiResponseAction): boolean {
  return isAiResponseActionId(action.id)
}

function submitSuggestion(action?: AiResponseAction) {
  if (!action || action.disabled || !isAllowedAction(action)) return
  emit('suggestion', action)
}
</script>

<style scoped>
.ai-recovery-block {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 11px 12px;
  border: 1px solid var(--border-color);
  border-radius: 8px;
  background: var(--bg-panel);
}

.ai-recovery-block h4,
.ai-recovery-block p,
.ai-recovery-block dl,
.ai-recovery-block ul,
.ai-recovery-block ol {
  margin: 0;
}

.ai-recovery-block h4 {
  color: var(--text-primary);
  font-size: 13px;
}

.recovery-context,
.diagnosis-summary,
.recovery-list,
.review-facts {
  color: var(--text-secondary);
  font-size: 12px;
  line-height: 1.6;
}

.clarification-options,
.suggestion-items {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
  gap: 7px;
}

.clarification-options button,
.suggestion-items button {
  display: flex;
  align-items: flex-start;
  flex-direction: column;
  gap: 3px;
  padding: 8px 10px;
  border: 1px solid var(--border-color);
  border-radius: 7px;
  background: var(--bg-elevated);
  color: var(--text-primary);
  text-align: left;
  cursor: pointer;
}

.clarification-options button:hover,
.suggestion-items button:not(:disabled):hover {
  border-color: var(--ai-border-active);
  background: var(--ai-surface);
}

.clarification-options span,
.suggestion-items span {
  color: var(--text-secondary);
  font-size: 11px;
}

.suggestion-items button:disabled {
  cursor: default;
  opacity: 0.72;
}

.clarification-form {
  display: flex;
  gap: 7px;
}

.clarification-form input {
  flex: 1;
  min-width: 0;
  padding: 7px 9px;
  border: 1px solid var(--border-color);
  border-radius: 6px;
  background: var(--bg-elevated);
  color: var(--text-primary);
}

.recovery-heading,
.recovery-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.recovery-heading {
  justify-content: space-between;
}

.recovery-actions {
  justify-content: flex-end;
}

.error-code,
.risk-badge {
  padding: 2px 7px;
  border-radius: 999px;
  background: var(--bg-elevated);
  color: var(--danger);
  font-family: ui-monospace, Consolas, monospace;
  font-size: 10px;
}

.risk-badge.is-low {
  color: var(--success);
}

.risk-badge.is-medium {
  color: var(--warning);
}

.diagnosis-cause,
.review-facts {
  display: grid;
  grid-template-columns: max-content 1fr;
  gap: 4px 10px;
}

.diagnosis-cause dt,
.review-facts dt,
.recovery-list strong {
  color: var(--text-primary);
  font-size: 11px;
  font-weight: 600;
}

.diagnosis-cause dd,
.review-facts dd {
  margin: 0;
  color: var(--text-secondary);
  font-size: 12px;
}

.recovery-list ul,
.recovery-list ol {
  padding-left: 20px;
}

.warning-list {
  color: var(--warning);
}
</style>
