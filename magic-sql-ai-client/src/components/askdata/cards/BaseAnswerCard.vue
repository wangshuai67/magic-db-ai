<template>
  <div class="base-answer-card">
    <!-- 用户问题气泡 -->
    <div v-if="question" class="user-bubble">
      <div class="bubble-content">{{ question }}</div>
    </div>

    <!-- AI 回答 -->
    <div class="ai-answer">
      <div class="answer-body" @mouseenter="showCopy = true" @mouseleave="showCopy = false">
        <!-- eslint-disable-next-line vue/no-v-html -->
        <div class="markdown-content" v-html="renderedMarkdown"></div>

        <transition name="fade">
          <el-button
            v-show="showCopy"
            class="copy-button"
            size="small"
            link
            @click="copyAnswer"
          >
            <i class="el-icon-document-copy" />
          </el-button>
        </transition>
      </div>

      <!-- Follow-up 建议 chips（可选） -->
      <div v-if="followUps && followUps.length > 0" class="follow-up-section">
        <p class="follow-up-label">继续追问：</p>
        <div class="follow-up-list">
          <el-button
            v-for="(suggestion, idx) in followUps"
            :key="idx"
            class="follow-up-chip"
            size="small"
            @click="emit('follow-up', suggestion)"
          >
            {{ suggestion }}
          </el-button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed } from 'vue'
import { ElMessage } from 'element-plus'
import { renderSafeMarkdown } from '@/utils/safeMarkdown'

interface Props {
  question?: string
  answer: string
  followUps?: string[]
}

const props = withDefaults(defineProps<Props>(), {
  followUps: () => []
})

const emit = defineEmits<{
  'follow-up': [suggestion: string]
}>()

const showCopy = ref(false)

const renderedMarkdown = computed(() => {
  return renderSafeMarkdown(props.answer)
})

function copyAnswer() {
  navigator.clipboard.writeText(props.answer)
    .then(() => ElMessage.success('已复制到剪贴板'))
    .catch(() => ElMessage.error('复制失败'))
}
</script>

<style scoped>
.base-answer-card {
  display: grid;
  gap: 16px;
  padding: 16px;
}

.user-bubble {
  display: flex;
  justify-content: flex-end;
}

.bubble-content {
  max-width: 70%;
  padding: 10px 14px;
  border-radius: 16px;
  background: var(--bg-muted);
  color: var(--text-primary);
  font-size: 14px;
  line-height: 1.6;
  white-space: pre-wrap;
  word-break: break-word;
}

.ai-answer {
  display: grid;
  gap: 12px;
}

.answer-body {
  position: relative;
  padding: 16px;
  border: 1px solid var(--border-color);
  border-radius: 8px;
  background: var(--bg-elevated);
}

.markdown-content {
  color: var(--text-primary);
  font-size: 14px;
  line-height: 1.7;
}

.markdown-content :deep(h1),
.markdown-content :deep(h2),
.markdown-content :deep(h3) {
  margin: 16px 0 8px;
  color: var(--text-primary);
  font-weight: 600;
}

.markdown-content :deep(h1) { font-size: 20px; }
.markdown-content :deep(h2) { font-size: 18px; }
.markdown-content :deep(h3) { font-size: 16px; }

.markdown-content :deep(p) {
  margin: 8px 0;
}

.markdown-content :deep(code) {
  padding: 2px 6px;
  border-radius: 3px;
  background: var(--bg-panel);
  color: var(--accent);
  font-family: 'Consolas', 'Monaco', monospace;
  font-size: 0.9em;
}

.markdown-content :deep(pre) {
  margin: 12px 0;
  padding: 12px;
  overflow: auto;
  border-radius: 6px;
  background: var(--bg-panel);
  font-family: 'Consolas', 'Monaco', monospace;
  font-size: 13px;
  line-height: 1.5;
}

.markdown-content :deep(pre code) {
  padding: 0;
  background: transparent;
  color: var(--text-primary);
}

.markdown-content :deep(ul),
.markdown-content :deep(ol) {
  margin: 8px 0;
  padding-left: 24px;
}

.markdown-content :deep(li) {
  margin: 4px 0;
}

.markdown-content :deep(blockquote) {
  margin: 12px 0;
  padding: 8px 12px;
  border-left: 3px solid var(--accent);
  background: var(--bg-panel);
  color: var(--text-secondary);
}

.markdown-content :deep(a) {
  color: var(--accent);
  text-decoration: none;
}

.markdown-content :deep(a:hover) {
  text-decoration: underline;
}

.markdown-content :deep(table) {
  margin: 12px 0;
  width: 100%;
  border-collapse: collapse;
  font-size: 13px;
}

.markdown-content :deep(th),
.markdown-content :deep(td) {
  padding: 8px 12px;
  border: 1px solid var(--border-color);
  text-align: left;
}

.markdown-content :deep(th) {
  background: var(--bg-panel);
  font-weight: 600;
}

.copy-button {
  position: absolute;
  top: 12px;
  right: 12px;
  padding: 6px 10px;
  background: var(--bg-panel);
  box-shadow: var(--shadow-sm);
}

.fade-enter-active,
.fade-leave-active {
  transition: opacity 0.2s;
}

.fade-enter-from,
.fade-leave-to {
  opacity: 0;
}

.follow-up-section {
  display: grid;
  gap: 8px;
}

.follow-up-label {
  margin: 0;
  color: var(--text-secondary);
  font-size: 13px;
  font-weight: 500;
}

.follow-up-list {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.follow-up-chip {
  max-width: 280px;
  padding: 6px 12px;
  overflow: hidden;
  border: 1px solid var(--border-color);
  border-radius: 16px;
  background: var(--bg-elevated);
  color: var(--text-primary);
  font-size: 13px;
  text-overflow: ellipsis;
  white-space: nowrap;
  transition: all 0.2s;
}

.follow-up-chip:hover {
  border-color: var(--accent);
  background: var(--bg-panel);
  color: var(--accent);
}
</style>
