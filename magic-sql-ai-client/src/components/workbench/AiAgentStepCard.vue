<template>
  <div class="ai-step-card" :class="`tone-${step.tone}`">
    <button
      type="button"
      class="ai-step-head"
      :class="{ 'is-static': !expandable }"
      :disabled="!expandable"
      @click="expandable && (open = !open)"
    >
      <el-icon class="ai-step-icon" :class="{ 'is-spin': step.status === 'running' }" :size="12">
        <component :is="icon" />
      </el-icon>
      <span class="ai-step-label">{{ step.label }}</span>
      <span v-if="step.toolName" class="ai-step-tool">{{ step.toolName }}</span>
      <span v-if="step.truncated" class="ai-step-badge">已截断</span>
      <span v-if="durationText" class="ai-step-time">{{ durationText }}</span>
      <el-icon v-if="expandable" class="ai-step-chevron" :class="{ 'is-open': open }" :size="12">
        <ArrowRight />
      </el-icon>
    </button>
    <div v-if="open && expandable" class="ai-step-body">
      <div v-if="step.argsSummary" class="ai-step-row">
        <span class="ai-step-row-key">参数</span>
        <code class="ai-step-row-val">{{ step.argsSummary }}</code>
      </div>
      <div v-if="step.errorMessage || step.errorCode" class="ai-step-row is-error">
        <span class="ai-step-row-key">错误</span>
        <span class="ai-step-row-val">{{ step.errorMessage || errorCodeText(step.errorCode) }}</span>
      </div>
      <div v-else-if="step.resultSummary" class="ai-step-row">
        <span class="ai-step-row-key">结果</span>
        <code class="ai-step-row-val">{{ step.resultSummary }}</code>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import {
  ArrowRight,
  CircleCheck,
  CircleClose,
  InfoFilled,
  Loading,
  WarningFilled
} from '@element-plus/icons-vue'
import type { AiAgentStepItem } from '@/lib/ai/aiAgentTypes'
import { errorCodeText, formatDuration } from '@/lib/ai/aiToolPresentation'

const props = defineProps<{ step: AiAgentStepItem }>()

// 默认折叠：一次 run 可能有十几张卡，全展开会把助手回答顶出可视区
const open = ref(false)

const expandable = computed(
  () => Boolean(props.step.argsSummary || props.step.resultSummary || props.step.errorMessage || props.step.errorCode)
)

const durationText = computed(() => formatDuration(props.step.durationMs))

const icon = computed(() => {
  switch (props.step.tone) {
    case 'danger':
      return CircleClose
    case 'warning':
      return WarningFilled
    case 'active':
      return Loading
    case 'muted':
      return InfoFilled
    default:
      return CircleCheck
  }
})
</script>

<style scoped>
.ai-step-card {
  border: 1px solid var(--border-color, #e5e7eb);
  border-radius: 6px;
  background: var(--bg-elevated, #f9fafb);
  overflow: hidden;
  font-size: 11px;
}

/* 5 档色调：边框 ~30%、底色 ~8%，深浅主题都靠 color-mix 自适应 */
.ai-step-card.tone-success {
  border-color: color-mix(in srgb, var(--success, #22c55e) 30%, var(--border-color, #e5e7eb));
  background: color-mix(in srgb, var(--success, #22c55e) 8%, var(--bg-elevated, #f9fafb));
}

.ai-step-card.tone-active {
  border-color: color-mix(in srgb, var(--accent, #3b82f6) 32%, var(--border-color, #e5e7eb));
  background: color-mix(in srgb, var(--accent, #3b82f6) 8%, var(--bg-elevated, #f9fafb));
}

.ai-step-card.tone-warning {
  border-color: color-mix(in srgb, var(--warning, #f59e0b) 32%, var(--border-color, #e5e7eb));
  background: color-mix(in srgb, var(--warning, #f59e0b) 8%, var(--bg-elevated, #f9fafb));
}

.ai-step-card.tone-danger {
  border-color: color-mix(in srgb, var(--danger, #ef4444) 32%, var(--border-color, #e5e7eb));
  background: color-mix(in srgb, var(--danger, #ef4444) 8%, var(--bg-elevated, #f9fafb));
}

.ai-step-head {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  padding: 5px 8px;
  border: 0;
  background: transparent;
  color: var(--text-primary, #111827);
  text-align: left;
  cursor: pointer;
  min-width: 0;
}

.ai-step-head.is-static {
  cursor: default;
}

.ai-step-icon {
  flex-shrink: 0;
}

.tone-success .ai-step-icon { color: var(--success, #22c55e); }
.tone-active .ai-step-icon { color: var(--accent, #3b82f6); }
.tone-warning .ai-step-icon { color: var(--warning, #f59e0b); }
.tone-danger .ai-step-icon { color: var(--danger, #ef4444); }
.tone-muted .ai-step-icon { color: var(--text-muted, #6b7280); }

.ai-step-icon.is-spin {
  animation: ai-step-spin 1s linear infinite;
}

@keyframes ai-step-spin {
  to { transform: rotate(360deg); }
}

.ai-step-label {
  font-weight: 600;
  white-space: nowrap;
}

.ai-step-tool {
  color: var(--text-muted, #6b7280);
  font-family: var(--font-mono, ui-monospace, monospace);
  font-size: 10px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  min-width: 0;
}

.ai-step-badge {
  flex-shrink: 0;
  padding: 0 4px;
  border-radius: 3px;
  background: color-mix(in srgb, var(--warning, #f59e0b) 18%, transparent);
  color: var(--warning, #f59e0b);
  font-size: 10px;
  line-height: 14px;
}

.ai-step-time {
  margin-left: auto;
  flex-shrink: 0;
  color: var(--text-muted, #6b7280);
  font-size: 10px;
  font-variant-numeric: tabular-nums;
}

.ai-step-chevron {
  flex-shrink: 0;
  color: var(--text-muted, #6b7280);
  transition: transform 0.15s ease;
}

/* 没有耗时文本时 chevron 需要自己顶到右侧 */
.ai-step-time + .ai-step-chevron { margin-left: 4px; }
.ai-step-label + .ai-step-chevron,
.ai-step-tool + .ai-step-chevron,
.ai-step-badge + .ai-step-chevron { margin-left: auto; }

.ai-step-chevron.is-open {
  transform: rotate(90deg);
}

.ai-step-body {
  border-top: 1px solid color-mix(in srgb, currentColor 10%, transparent);
  padding: 5px 8px 6px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.ai-step-row {
  display: flex;
  gap: 6px;
  min-width: 0;
}

.ai-step-row-key {
  flex-shrink: 0;
  color: var(--text-muted, #6b7280);
  font-size: 10px;
}

.ai-step-row-val {
  flex: 1;
  min-width: 0;
  max-height: 120px;
  overflow: auto;
  color: var(--text-primary, #111827);
  font-family: var(--font-mono, ui-monospace, monospace);
  font-size: 10px;
  line-height: 1.5;
  white-space: pre-wrap;
  word-break: break-all;
}

.ai-step-row.is-error .ai-step-row-val {
  color: var(--danger, #ef4444);
  font-family: inherit;
}
</style>
