<template>
  <transition name="ai-dialog-fade">
    <div v-if="visible" class="ai-result-dialog-overlay" @click.self="onClose">
      <div class="ai-result-dialog">
        <div class="ai-result-dialog-head">
          <div class="ai-result-dialog-icon" :class="iconClass">{{ icon }}</div>
          <div class="ai-result-dialog-title">{{ title }}</div>
          <button class="ai-result-dialog-close" type="button" title="关闭" @click="onClose">×</button>
        </div>

        <div class="ai-result-dialog-body">
          <div v-if="loading" class="ai-result-dialog-loading">
            <el-icon class="is-loading" :size="20"><Loading /></el-icon>
            <span>{{ loadingText }}</span>
          </div>
          <div v-else-if="error" class="ai-result-dialog-error">
            <el-icon :size="16"><CircleCloseFilled /></el-icon>
            <span>{{ error }}</span>
          </div>
          <div v-else class="ai-result-dialog-md markdown-body" v-html="renderedContent"></div>
        </div>

        <div v-if="!loading && !error && content" class="ai-result-dialog-footer">
          <div class="ai-result-dialog-hint">
            <el-icon :size="12"><InfoFilled /></el-icon>
            <span>{{ hintText }}</span>
          </div>
          <div class="ai-result-dialog-actions">
            <button
              v-if="showExecute"
              class="ai-btn-primary"
              type="button"
              @click="onExecute"
            >
              <el-icon :size="12"><VideoPlay /></el-icon>
              <span>执行 DDL</span>
            </button>
            <button
              v-if="showExecute && extractedSql"
              class="ai-btn-secondary"
              type="button"
              title="仅复制提取到的 SQL 代码块"
              @click="copySql"
            >
              <el-icon :size="12"><DocumentCopy /></el-icon>
              <span>复制 SQL</span>
            </button>
            <button class="ai-btn-secondary" type="button" @click="copyContent">
              <el-icon :size="12"><DocumentCopy /></el-icon>
              <span>复制全部</span>
            </button>
            <button class="ai-btn-ghost" type="button" @click="onClose">关闭</button>
          </div>
        </div>
      </div>
    </div>
  </transition>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { Loading, CircleCloseFilled, InfoFilled, VideoPlay, DocumentCopy } from '@element-plus/icons-vue'
import { renderSafeMarkdown } from '../../utils/safeMarkdown'

const props = defineProps<{
  visible: boolean
  title: string
  content: string
  loading?: boolean
  error?: string
  showExecute?: boolean
  hintText?: string
  icon?: string
}>()

const emit = defineEmits<{
  close: []
  execute: [content: string]
}>()

const icon = computed(() => props.icon || '🤖')
const iconClass = computed(() => {
  if (props.title.includes('注释')) return 'is-comment'
  if (props.title.includes('体检')) return 'is-health'
  return 'is-default'
})
const loadingText = computed(() => props.title.includes('注释') ? 'AI 生成注释中...' : 'AI 分析中...')

const renderedContent = computed(() => {
  if (!props.content) return ''
  return renderSafeMarkdown(props.content)
})

function onClose() {
  emit('close')
}

/**
 * 从 AI 返回的文本中提取可执行的 SQL 代码块。
 * 优先提取 markdown 代码块（```sql ... ```），
 * 如果没有代码块，则提取看起来像 SQL 的行（以 CREATE/ALTER/DROP/COMMENT 开头）。
 * 如果都没有找到，返回空字符串（避免把说明文字当作 SQL 执行）。
 */
function extractSql(text: string): string {
  if (!text) return ''

  // 1. 尝试提取 markdown 代码块
  const codeBlockRegex = /```(?:sql)?\s*\n?([\s\S]*?)```/gi
  const blocks: string[] = []
  let match
  while ((match = codeBlockRegex.exec(text)) !== null) {
    const block = match[1].trim()
    if (block) blocks.push(block)
  }
  if (blocks.length > 0) {
    return blocks.join('\n\n')
  }

  // 2. 没有代码块，尝试提取 SQL 语句行
  const lines = text.split('\n')
  const sqlLines: string[] = []
  for (const line of lines) {
    const trimmed = line.trim()
    // 匹配以 SQL 关键字开头的行（不区分大小写）
    if (/^(CREATE|ALTER|DROP|COMMENT|INSERT|UPDATE|DELETE|GRANT|REVOKE|TRUNCATE|SET)\s+/i.test(trimmed)) {
      sqlLines.push(trimmed)
    }
  }
  if (sqlLines.length > 0) {
    return sqlLines.join('\n')
  }

  // 3. 没有找到任何可执行的 SQL，返回空字符串
  return ''
}

const extractedSql = computed(() => extractSql(props.content || ''))

async function copyContent() {
  if (!props.content) return
  await navigator.clipboard.writeText(props.content)
  ElMessage.success('已复制全部内容')
}

async function copySql() {
  const sql = extractedSql.value
  if (!sql) {
    ElMessage.warning('未能提取到 SQL 代码块')
    return
  }
  await navigator.clipboard.writeText(sql)
  ElMessage.success('已复制 SQL')
}

async function onExecute() {
  if (!props.content) return
  const sql = extractedSql.value
  if (!sql) {
    ElMessage.warning('未能从 AI 返回内容中提取到可执行的 SQL，请手动复制执行')
    return
  }
  try {
    await ElMessageBox.confirm(
      '确定要执行以下 DDL 吗？\n\n执行前请确认 SQL 内容正确，且已在安全环境中。',
      '执行确认',
      {
        confirmButtonText: '执行',
        cancelButtonText: '取消',
        type: 'warning',
        dangerouslyUseHTMLString: false
      }
    )
    emit('execute', sql)
    emit('close')
  } catch {
    // 用户取消
  }
}
</script>

<style scoped>
.ai-result-dialog-overlay {
  position: fixed;
  inset: 0;
  z-index: 2000;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(0, 0, 0, 0.45);
  backdrop-filter: blur(2px);
}

.ai-result-dialog {
  display: flex;
  flex-direction: column;
  width: min(720px, calc(100vw - 32px));
  max-height: calc(100vh - 64px);
  border: 1px solid color-mix(in srgb, var(--ai-border) 78%, var(--border-color));
  border-radius: 10px;
  background:
    radial-gradient(circle at 18% 0, color-mix(in srgb, var(--ai-primary) 10%, transparent), transparent 34%),
    linear-gradient(180deg, color-mix(in srgb, var(--bg-panel) 97%, var(--ai-surface)), var(--bg-panel));
  box-shadow:
    0 24px 56px rgba(15, 23, 42, 0.28),
    0 0 0 1px color-mix(in srgb, var(--ai-primary) 10%, transparent);
  overflow: hidden;
}

.ai-result-dialog-head {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 12px 16px;
  border-bottom: 1px solid var(--border-color);
  flex-shrink: 0;
}

.ai-result-dialog-icon {
  width: 28px;
  height: 28px;
  border-radius: 6px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 14px;
  flex-shrink: 0;
}
.ai-result-dialog-icon.is-comment {
  background: var(--success-gradient);
  color: #fff;
}
.ai-result-dialog-icon.is-health {
  background: var(--accent-gradient);
  color: #fff;
}
.ai-result-dialog-icon.is-default {
  background: var(--ai-gradient);
  color: #fff;
}

.ai-result-dialog-title {
  flex: 1;
  min-width: 0;
  color: var(--text-primary);
  font-size: 14px;
  font-weight: 600;
}

.ai-result-dialog-close {
  width: 28px;
  height: 28px;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: var(--text-muted);
  font-size: 18px;
  line-height: 1;
  cursor: pointer;
  flex-shrink: 0;
}
.ai-result-dialog-close:hover {
  border-color: var(--border-color);
  background: var(--bg-elevated);
  color: var(--text-primary);
}

.ai-result-dialog-body {
  flex: 1;
  min-height: 0;
  padding: 12px 16px;
  overflow: hidden;
  display: flex;
}

.ai-result-dialog-md {
  flex: 1;
  min-height: 200px;
  max-height: calc(100vh - 220px);
  overflow: auto;
  padding: 14px 16px;
  border: 1px solid var(--border-color);
  border-radius: 8px;
  background: color-mix(in srgb, var(--bg-elevated) 60%, var(--bg-panel));
  color: var(--text-primary);
  font-size: 13px;
  line-height: 1.65;
}

.ai-result-dialog-loading,
.ai-result-dialog-error {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  width: 100%;
  height: 200px;
  color: var(--text-secondary);
  font-size: 13px;
}
.ai-result-dialog-error {
  color: var(--danger);
}

/* ---- markdown 渲染样式（与 ResultAiDrawer 保持一致） ---- */
.ai-result-dialog-md :deep(h1),
.ai-result-dialog-md :deep(h2),
.ai-result-dialog-md :deep(h3),
.ai-result-dialog-md :deep(h4) {
  margin: 14px 0 8px;
  font-weight: 600;
  color: var(--text-primary);
  line-height: 1.4;
}
.ai-result-dialog-md :deep(h1) { font-size: 16px; }
.ai-result-dialog-md :deep(h2) { font-size: 15px; }
.ai-result-dialog-md :deep(h3) { font-size: 14px; }
.ai-result-dialog-md :deep(h4) { font-size: 13px; }

.ai-result-dialog-md :deep(p) {
  margin: 8px 0;
}

.ai-result-dialog-md :deep(ul),
.ai-result-dialog-md :deep(ol) {
  margin: 8px 0;
  padding-left: 22px;
}
.ai-result-dialog-md :deep(li) {
  margin: 4px 0;
}

.ai-result-dialog-md :deep(code) {
  padding: 2px 6px;
  border-radius: 4px;
  background: var(--bg-elevated);
  font-family: 'JetBrains Mono', 'Fira Code', 'Consolas', monospace;
  font-size: 12px;
  color: var(--text-primary);
}

.ai-result-dialog-md :deep(pre) {
  margin: 10px 0;
  padding: 12px 14px;
  border: 1px solid var(--border-color);
  border-radius: 6px;
  background: var(--bg-elevated);
  overflow-x: auto;
}
.ai-result-dialog-md :deep(pre code) {
  padding: 0;
  background: transparent;
  font-size: 12.5px;
  line-height: 1.6;
  color: var(--text-primary);
}

.ai-result-dialog-md :deep(blockquote) {
  margin: 8px 0;
  padding: 8px 12px;
  border-left: 3px solid var(--ai-primary, #3b82f6);
  background: color-mix(in srgb, var(--ai-primary) 6%, transparent);
  color: var(--text-secondary);
  border-radius: 0 4px 4px 0;
}

.ai-result-dialog-md :deep(table) {
  width: 100%;
  border-collapse: collapse;
  margin: 10px 0;
  font-size: 12.5px;
}
.ai-result-dialog-md :deep(th),
.ai-result-dialog-md :deep(td) {
  padding: 6px 10px;
  border: 1px solid var(--border-color);
  text-align: left;
}
.ai-result-dialog-md :deep(th) {
  background: var(--bg-elevated);
  font-weight: 600;
}

.ai-result-dialog-md :deep(strong) {
  font-weight: 600;
  color: var(--text-primary);
}

.ai-result-dialog-md :deep(a) {
  color: var(--ai-primary, #3b82f6);
  text-decoration: none;
}
.ai-result-dialog-md :deep(a:hover) {
  text-decoration: underline;
}

.ai-result-dialog-md :deep(hr) {
  margin: 12px 0;
  border: none;
  border-top: 1px solid var(--border-color);
}

.ai-result-dialog-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 16px;
  border-top: 1px solid var(--border-color);
  flex-shrink: 0;
}

.ai-result-dialog-hint {
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--text-muted);
  font-size: 11px;
}

.ai-result-dialog-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

.ai-result-dialog-actions .ai-btn-primary,
.ai-result-dialog-actions .ai-btn-secondary,
.ai-result-dialog-actions .ai-btn-ghost {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-height: 30px;
  padding: 0 12px;
  border-radius: 6px;
  font-size: 12px;
  cursor: pointer;
}

.ai-result-dialog-actions .ai-btn-primary {
  border: 1px solid transparent;
  background: var(--ai-gradient);
  color: #fff;
}
.ai-result-dialog-actions .ai-btn-primary:hover {
  opacity: 0.92;
}

.ai-result-dialog-actions .ai-btn-secondary {
  border: 1px solid var(--ai-border);
  background: transparent;
  color: var(--text-primary);
}
.ai-result-dialog-actions .ai-btn-secondary:hover {
  background: var(--bg-elevated);
}

.ai-result-dialog-actions .ai-btn-ghost {
  border: 1px solid transparent;
  background: transparent;
  color: var(--text-muted);
}
.ai-result-dialog-actions .ai-btn-ghost:hover {
  color: var(--text-primary);
}

.ai-dialog-fade-enter-active,
.ai-dialog-fade-leave-active {
  transition: opacity 200ms ease;
}
.ai-dialog-fade-enter-from,
.ai-dialog-fade-leave-to {
  opacity: 0;
}
</style>
