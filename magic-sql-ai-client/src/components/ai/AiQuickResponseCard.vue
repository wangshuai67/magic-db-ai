<template>
  <transition name="ai-quick-slide">
    <div v-if="visible" class="ai-quick-response-card">
      <div class="ai-quick-head">
        <div class="ai-quick-icon" :class="`is-${actionType}`">
          {{ actionIcon }}
        </div>
        <div class="ai-quick-title">{{ actionTitle }}</div>
        <button class="ai-quick-close" type="button" title="关闭" @click="$emit('close')">×</button>
      </div>

      <div v-if="loading && !content" class="ai-quick-loading">
        <span class="ai-skeleton" />
        <span class="ai-skeleton short" />
      </div>

      <div v-else class="ai-quick-content">
        <div v-if="usesMarkdown" class="ai-quick-markdown markdown-body" v-html="renderedDisplayContent"></div>
        <pre class="ai-quick-text">{{ displayContent }}<span v-if="loading" class="cursor">▍</span></pre>
      </div>

      <div v-if="!loading && content" class="ai-quick-actions">
        <el-button size="small" type="primary" @click="handleApply('replace')">
          <el-icon><RefreshRight /></el-icon>
          替换当前 SQL
        </el-button>
        <el-button size="small" @click="handleApply('append')">
          <el-icon><Bottom /></el-icon>
          追加到末尾
        </el-button>
        <el-button size="small" @click="handleApply('newTab')">
          <el-icon><DocumentAdd /></el-icon>
          新 Tab 打开
        </el-button>
        <el-button size="small" plain @click="copyContent">
          <el-icon><DocumentCopy /></el-icon>
          复制
        </el-button>
      </div>
    </div>
  </transition>
</template>

<script setup lang="ts">
import { computed, toRef } from 'vue'
import { ElMessage } from 'element-plus'
import { RefreshRight, Bottom, DocumentAdd, DocumentCopy } from '@element-plus/icons-vue'
import { renderSafeMarkdown } from '../../utils/safeMarkdown'
import { useStreamingText } from '../../composables/useAiAnimation'
import { smartFormatSql, cleanMarkdownCodeBlock } from '@/utils/sqlFormatter'

const props = defineProps<{
  visible: boolean
  actionType: 'explain' | 'optimize' | 'rewrite' | 'risk'
  content: string
  loading?: boolean
}>()

const emit = defineEmits<{
  close: []
  replace: [sql: string]
  append: [sql: string]
  newTab: [sql: string]
}>()

const contentRef = toRef(props, 'content')
const { displayText: rawDisplayContent } = useStreamingText(contentRef, 16)
const usesMarkdown = computed(() => ['explain', 'risk'].includes(props.actionType))

// 清理和格式化显示内容
const displayContent = computed(() => {
  let text = rawDisplayContent.value || ''
  if (usesMarkdown.value) return text

  // 清理 Markdown 代码块标记
  text = cleanMarkdownCodeBlock(text)

  // 如果是 SQL 相关操作，进行格式化
  if (['optimize', 'rewrite'].includes(props.actionType)) {
    text = smartFormatSql(text)
  }

  return text
})

const renderedDisplayContent = computed(() => {
  if (!usesMarkdown.value || !displayContent.value) return ''
  return renderSafeMarkdown(displayContent.value)
})

// 获取格式化后的内容用于操作
const formattedContent = computed(() => {
  let text = props.content || ''
  text = cleanMarkdownCodeBlock(text)
  if (['optimize', 'rewrite'].includes(props.actionType)) {
    text = smartFormatSql(text)
  }
  return text
})

const actionIcon = computed(() => {
  const icons = {
    explain: '💡',
    optimize: '🚀',
    rewrite: '✨',
    risk: '⚠️'
  }
  return icons[props.actionType] || '🤖'
})

const actionTitle = computed(() => {
  const titles = {
    explain: 'AI 解释',
    optimize: 'AI 优化',
    rewrite: 'AI 改写',
    risk: 'AI 风险检查'
  }
  return titles[props.actionType] || 'AI 分析'
})

function handleApply(action: 'replace' | 'append' | 'newTab') {
  const content = formattedContent.value
  if (!content) return

  switch (action) {
    case 'replace':
      emit('replace', content)
      ElMessage.success('已替换当前 SQL')
      break
    case 'append':
      emit('append', content)
      ElMessage.success('已追加到末尾')
      break
    case 'newTab':
      emit('newTab', content)
      ElMessage.success('已在新 Tab 打开')
      break
  }

  emit('close')
}

async function copyContent() {
  const textToCopy = formattedContent.value
  if (!textToCopy) return

  try {
    await navigator.clipboard.writeText(textToCopy)
    ElMessage.success('已复制')
  } catch (e) {
    ElMessage.error('复制失败')
  }
}
</script>

<style scoped>
.ai-quick-slide-enter-active,
.ai-quick-slide-leave-active {
  transition: all 0.25s cubic-bezier(0.4, 0, 0.2, 1);
}

.ai-quick-slide-enter-from {
  opacity: 0;
  transform: translate(-50%, -12px);
}

.ai-quick-slide-leave-to {
  opacity: 0;
  transform: translate(-50%, -8px);
}

.ai-quick-response-card {
  position: fixed;
  top: 92px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 2200;
  width: min(calc(100vw - 48px), 760px);
  background: var(--bg-panel, #ffffff);
  border: 1px solid var(--ai-border, #e0e7ff);
  border-radius: 10px;
  box-shadow:
    0 12px 32px rgba(99, 102, 241, 0.12),
    0 2px 8px rgba(0, 0, 0, 0.08);
  backdrop-filter: blur(12px);
  padding: 14px 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
  max-height: min(620px, calc(100vh - 128px));
  overflow: hidden;
}

.ai-quick-head {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-shrink: 0;
}

.ai-quick-icon {
  width: 28px;
  height: 28px;
  border-radius: 8px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 16px;
  flex-shrink: 0;
  background: var(--ai-gradient);
}

.ai-quick-icon.is-explain {
  background: var(--warning-gradient);
}

.ai-quick-icon.is-optimize {
  background: var(--success-gradient);
}

.ai-quick-icon.is-rewrite {
  background: var(--accent-gradient);
}

.ai-quick-icon.is-risk {
  background: var(--danger-gradient);
}

.ai-quick-title {
  flex: 1;
  font-size: 13px;
  font-weight: 600;
  color: var(--text-primary, #111827);
}

.ai-quick-close {
  width: 24px;
  height: 24px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text-muted, #6b7280);
  cursor: pointer;
  font-size: 18px;
  line-height: 1;
  transition: all 0.15s ease;
  flex-shrink: 0;
}

.ai-quick-close:hover {
  background: var(--bg-hover, #f3f4f6);
  color: var(--text-primary, #111827);
}

.ai-quick-loading {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 8px 0;
}

.ai-skeleton {
  height: 12px;
  background: linear-gradient(90deg, #f3f4f6 25%, #e5e7eb 50%, #f3f4f6 75%);
  background-size: 200% 100%;
  animation: skeleton 1.5s ease-in-out infinite;
  border-radius: 4px;
}

.ai-skeleton.short {
  width: 60%;
}

@keyframes skeleton {
  0% { background-position: 200% 0; }
  100% { background-position: -200% 0; }
}

.ai-quick-content {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 8px 0;
  scrollbar-color: var(--scrollbar-thumb) transparent;
  scrollbar-width: thin;
}

.ai-quick-content::-webkit-scrollbar,
.ai-quick-markdown :deep(pre)::-webkit-scrollbar {
  width: 10px;
  height: 10px;
}

.ai-quick-content::-webkit-scrollbar-track,
.ai-quick-markdown :deep(pre)::-webkit-scrollbar-track {
  background: transparent;
  border-radius: 999px;
}

.ai-quick-content::-webkit-scrollbar-thumb,
.ai-quick-markdown :deep(pre)::-webkit-scrollbar-thumb {
  background: color-mix(in srgb, var(--scrollbar-thumb) 82%, var(--ai-primary) 18%);
  border: 2px solid transparent;
  border-radius: 999px;
  background-clip: content-box;
}

.ai-quick-content::-webkit-scrollbar-thumb:hover,
.ai-quick-markdown :deep(pre)::-webkit-scrollbar-thumb:hover {
  background: var(--scrollbar-thumb-hover);
  background-clip: content-box;
}

.ai-quick-text {
  font-size: 12px;
  font-family: ui-monospace, 'Cascadia Code', Consolas, monospace;
  color: var(--text-secondary, #374151);
  line-height: 1.6;
  white-space: pre-wrap;
  word-break: break-word;
  margin: 0;
}

.ai-quick-markdown + .ai-quick-text {
  display: none;
}

.ai-quick-markdown {
  color: var(--text-primary, #111827);
  font-size: 13px;
  line-height: 1.7;
  word-break: break-word;
}

.ai-quick-markdown :deep(h1),
.ai-quick-markdown :deep(h2),
.ai-quick-markdown :deep(h3),
.ai-quick-markdown :deep(h4) {
  margin: 12px 0 8px;
  color: var(--text-primary, #111827);
  font-weight: 700;
  line-height: 1.35;
}

.ai-quick-markdown :deep(h1) { font-size: 18px; }
.ai-quick-markdown :deep(h2) { font-size: 16px; }
.ai-quick-markdown :deep(h3) { font-size: 15px; }
.ai-quick-markdown :deep(h4) { font-size: 14px; }

.ai-quick-markdown :deep(p) {
  margin: 0 0 10px;
}

.ai-quick-markdown :deep(ul),
.ai-quick-markdown :deep(ol) {
  margin: 6px 0 12px;
  padding-left: 20px;
}

.ai-quick-markdown :deep(li) {
  margin: 4px 0;
}

.ai-quick-markdown :deep(strong) {
  color: color-mix(in srgb, var(--text-primary) 90%, var(--ai-primary));
  font-weight: 700;
}

.ai-quick-markdown :deep(code) {
  padding: 1px 5px;
  border: 1px solid color-mix(in srgb, var(--border-color) 70%, transparent);
  border-radius: 4px;
  background: color-mix(in srgb, var(--bg-elevated) 78%, var(--ai-surface));
  color: color-mix(in srgb, var(--ai-primary) 82%, var(--text-primary));
  font-family: ui-monospace, 'Cascadia Code', Consolas, monospace;
  font-size: 12px;
}

.ai-quick-markdown :deep(pre) {
  margin: 10px 0 12px;
  padding: 10px 12px;
  overflow: auto;
  scrollbar-color: var(--scrollbar-thumb) transparent;
  scrollbar-width: thin;
  border: 1px solid color-mix(in srgb, var(--border-color) 80%, transparent);
  border-radius: 8px;
  background: color-mix(in srgb, var(--bg-elevated) 88%, var(--bg-panel));
}

.ai-quick-markdown :deep(pre code) {
  display: block;
  padding: 0;
  border: none;
  background: transparent;
  color: var(--text-primary, #111827);
  white-space: pre;
}

.ai-quick-markdown :deep(blockquote) {
  margin: 10px 0;
  padding: 8px 12px;
  border-left: 3px solid var(--ai-primary);
  border-radius: 0 6px 6px 0;
  background: var(--ai-surface);
  color: var(--text-secondary, #374151);
}

.ai-quick-markdown :deep(table) {
  width: 100%;
  margin: 10px 0 12px;
  border-collapse: collapse;
  font-size: 12px;
}

.ai-quick-markdown :deep(th),
.ai-quick-markdown :deep(td) {
  padding: 6px 8px;
  border: 1px solid var(--border-color, #e5e7eb);
  text-align: left;
}

.ai-quick-markdown :deep(th) {
  background: color-mix(in srgb, var(--bg-elevated) 82%, var(--ai-surface));
  color: var(--text-primary, #111827);
}

.cursor {
  display: inline-block;
  width: 2px;
  height: 1em;
  background: var(--ai-primary, #3b82f6);
  margin-left: 2px;
  animation: blink 1s step-end infinite;
  vertical-align: text-bottom;
}

@keyframes blink {
  50% { opacity: 0; }
}

.ai-quick-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
  padding-top: 4px;
  border-top: 1px solid var(--border-color, #e5e7eb);
  flex-wrap: wrap;
}

.ai-quick-actions :deep(.el-button) {
  font-size: 12px;
  height: 28px;
  padding: 0 12px;
}

.ai-quick-actions :deep(.el-icon) {
  font-size: 14px;
}
</style>
