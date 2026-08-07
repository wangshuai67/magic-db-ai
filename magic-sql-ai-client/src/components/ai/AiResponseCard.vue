<template>
  <div class="ai-response-card ai-sql-response">
    <div class="ai-response-head">
      <span class="ai-response-title">生成结果</span>
      <span v-if="loading" class="ai-response-state">正在生成</span>
    </div>
    <div v-if="loading && !displaySql" class="ai-response-loading">
      <span class="ai-skeleton" />
      <span class="ai-skeleton short" />
    </div>
    <pre v-else class="ai-response-code"><code>{{ cleanSql }}</code><span v-if="loading" class="cursor">▍</span></pre>
    <div class="ai-response-actions">
      <button class="ai-btn-primary" type="button" :disabled="actionDisabled" @click="$emit('newTab', cleanSql)">新 SQL 窗口</button>
      <button class="ai-btn-secondary" type="button" :disabled="actionDisabled" @click="$emit('append', cleanSql)">追加到末尾</button>
      <button class="ai-btn-secondary danger" type="button" :disabled="actionDisabled" @click="$emit('replace', cleanSql)">替换当前窗口</button>
      <button class="ai-btn-ghost" type="button" :disabled="actionDisabled" @click="copySql">复制</button>
      <button class="ai-btn-ghost" type="button" @click="$emit('close')">关闭</button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, toRef, watch } from 'vue'
import { ElMessage } from 'element-plus'
import { useStreamingText } from '../../composables/useAiAnimation'

const props = defineProps<{
  sql: string
  loading?: boolean
}>()

defineEmits<{
  insert: [sql: string]
  append: [sql: string]
  newTab: [sql: string]
  replace: [sql: string]
  close: []
}>()

const sqlRef = toRef(props, 'sql')
const { displayText: displaySql, flush } = useStreamingText(sqlRef, 16)
const actionDisabled = computed(() => props.loading || !props.sql.trim())

// 清理markdown代码块标记，只保留纯SQL
const cleanSql = computed(() => {
  let text = displaySql.value || ''

  console.log('━━━━━━━━ [AiResponseCard] cleanSql 计算 ━━━━━━━━')
  console.log('[AiResponseCard] 原始 displaySql 长度:', text.length)
  console.log('[AiResponseCard] 原始 displaySql 前300字符:')
  console.log(text.substring(0, 300))
  console.log('[AiResponseCard] 原始 displaySql 完整内容:')
  console.log(text)

  // 移除 ```sql 和 ``` 标记
  text = text.replace(/^```\s*sql\s*\n?/i, '')
  text = text.replace(/\n?```\s*$/i, '')
  text = text.replace(/^```\s*\n?/i, '')

  const cleaned = text.trim()

  console.log('[AiResponseCard] 清理后 cleanSql 长度:', cleaned.length)
  console.log('[AiResponseCard] 清理后 cleanSql 前300字符:')
  console.log(cleaned.substring(0, 300))
  console.log('[AiResponseCard] 清理后 cleanSql 完整内容:')
  console.log(cleaned)
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━')

  return cleaned
})

watch(
  () => props.loading,
  loading => {
    if (!loading) {
      flush()
    }
  }
)

async function copySql() {
  if (!cleanSql.value) return
  await navigator.clipboard.writeText(cleanSql.value)
  ElMessage.success('已复制')
}

</script>

<style scoped>
.ai-sql-response {
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-height: 96px;
}

.ai-response-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding-left: 2px;
}

.ai-response-title {
  color: var(--text-primary);
  font-size: 12px;
  font-weight: 700;
}

.ai-response-state {
  color: var(--ai-primary);
  font-size: 11px;
}

.ai-response-loading {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding-left: 8px;
}

.ai-response-loading .short {
  width: 62%;
}

.ai-response-code {
  margin: 0;
  padding: 12px;
  max-height: 50vh;
  overflow: auto;
  scrollbar-color: var(--scrollbar-thumb) transparent;
  scrollbar-width: thin;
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

.ai-response-code::-webkit-scrollbar {
  width: 10px;
  height: 10px;
}

.ai-response-code::-webkit-scrollbar-track {
  background: transparent;
  border-radius: 999px;
}

.ai-response-code::-webkit-scrollbar-thumb {
  background: color-mix(in srgb, var(--scrollbar-thumb) 82%, var(--ai-primary) 18%);
  border: 2px solid transparent;
  border-radius: 999px;
  background-clip: content-box;
}

.ai-response-code::-webkit-scrollbar-thumb:hover {
  background: var(--scrollbar-thumb-hover);
  background-clip: content-box;
}

.cursor {
  color: var(--ai-streaming-cursor);
  animation: ai-blink 500ms infinite;
}

.ai-response-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  justify-content: flex-end;
  padding-top: 2px;
}

.ai-response-actions .ai-btn-primary,
.ai-response-actions .ai-btn-secondary,
.ai-response-actions .ai-btn-ghost {
  min-height: 30px;
}

.ai-response-actions button:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.danger {
  color: var(--danger);
  border-color: color-mix(in srgb, var(--danger) 35%, var(--ai-border));
}
</style>
