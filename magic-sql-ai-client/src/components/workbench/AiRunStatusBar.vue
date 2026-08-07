<template>
  <div class="ai-run-status" :class="`is-${status}`">
    <el-icon class="ai-run-icon" :class="{ 'is-spin': spinning }" :size="12">
      <component :is="icon" />
    </el-icon>
    <span class="ai-run-text">{{ text }}</span>
    <span v-if="turnText" class="ai-run-meta">{{ turnText }}</span>
    <span v-if="toolText" class="ai-run-meta">{{ toolText }}</span>
    <span v-if="tokenText" class="ai-run-meta">{{ tokenText }}</span>
    <span v-if="durationText" class="ai-run-meta">{{ durationText }}</span>
    <button
      v-if="cancellable"
      type="button"
      class="ai-run-stop"
      :disabled="status === 'cancelling'"
      @click="$emit('cancel')"
    >
      {{ status === 'cancelling' ? '正在停止…' : '停止' }}
    </button>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { CircleCheck, CircleClose, Loading, WarningFilled } from '@element-plus/icons-vue'
import { isRunningStatus, type AiAgentRunStats, type AiAgentRunStatus } from '@/lib/ai/aiAgentTypes'
import { formatDuration } from '@/lib/ai/aiToolPresentation'

const props = defineProps<{
  status: AiAgentRunStatus
  turn?: number
  maxTurns?: number
  stats?: AiAgentRunStats
  toolCount?: number
  errorText?: string
}>()

defineEmits<{ cancel: [] }>()

const spinning = computed(() => props.status === 'creating' || props.status === 'running')
const cancellable = computed(() => isRunningStatus(props.status))

const icon = computed(() => {
  switch (props.status) {
    case 'completed':
      return CircleCheck
    case 'failed':
      return CircleClose
    case 'cancelled':
      return WarningFilled
    default:
      return Loading
  }
})

const text = computed(() => {
  switch (props.status) {
    case 'creating':
      return '正在启动…'
    case 'running':
      return '推理中'
    case 'cancelling':
      return '正在停止'
    case 'completed':
      return '已完成'
    case 'cancelled':
      return '已取消'
    case 'failed':
      return props.errorText || '运行失败'
    default:
      return ''
  }
})

const turnText = computed(() => {
  if (!props.turn) return ''
  return props.maxTurns ? `第 ${props.turn}/${props.maxTurns} 轮` : `第 ${props.turn} 轮`
})

const toolText = computed(() => {
  const n = props.toolCount ?? props.stats?.toolCalls
  return n ? `${n} 次工具调用` : ''
})

const tokenText = computed(() => {
  const s = props.stats
  if (!s) return ''
  const input = s.promptTokens
  const output = s.completionTokens
  if (input == null && output == null) return ''
  return `↑${input ?? 0} ↓${output ?? 0}`
})

const durationText = computed(() => {
  // 只在结束后展示总耗时；运行中显示会一直跳动，反而干扰阅读
  if (isRunningStatus(props.status)) return ''
  return formatDuration(props.stats?.durationMs)
})
</script>

<style scoped>
.ai-run-status {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 5px 10px;
  border-top: 1px solid var(--border-color, #e5e7eb);
  background: var(--bg-elevated, #f9fafb);
  font-size: 11px;
  color: var(--text-muted, #6b7280);
  flex-shrink: 0;
  overflow: hidden;
  white-space: nowrap;
}

.ai-run-icon {
  flex-shrink: 0;
  color: var(--accent, #3b82f6);
}

.is-completed .ai-run-icon { color: var(--success, #22c55e); }
.is-failed .ai-run-icon { color: var(--danger, #de5b66); }
.is-cancelled .ai-run-icon { color: var(--warning, #d9a441); }

.ai-run-icon.is-spin {
  animation: ai-run-spin 1s linear infinite;
}

@keyframes ai-run-spin {
  to { transform: rotate(360deg); }
}

.ai-run-text {
  font-weight: 600;
  color: var(--text-primary, #111827);
  overflow: hidden;
  text-overflow: ellipsis;
  min-width: 0;
}

.is-failed .ai-run-text { color: var(--danger, #de5b66); }

.ai-run-meta {
  flex-shrink: 0;
  font-variant-numeric: tabular-nums;
}

.ai-run-stop {
  margin-left: auto;
  flex-shrink: 0;
  padding: 1px 8px;
  border: 1px solid var(--border-color, #e5e7eb);
  border-radius: 999px;
  background: var(--bg-panel, #ffffff);
  color: var(--text-primary, #111827);
  font-size: 11px;
  cursor: pointer;
}

.ai-run-stop:hover:not(:disabled) {
  border-color: var(--danger, #de5b66);
  color: var(--danger, #de5b66);
}

.ai-run-stop:disabled {
  cursor: default;
  opacity: 0.6;
}
</style>
