<template>
  <div class="ai-message-content">
    <!-- 纯文本部分 -->
    <div v-if="textContent" class="ai-text-content" v-html="renderedText"></div>

    <!-- SQL 代码块 -->
    <div v-for="(block, idx) in codeBlocks" :key="idx" class="ai-code-block">
      <div class="ai-code-header">
        <span class="ai-code-lang">{{ block.lang || 'SQL' }}</span>
        <div class="ai-code-actions">
          <button type="button" class="ai-code-btn" title="复制" @click="copyCode(block.code)">
            <el-icon><DocumentCopy /></el-icon>
          </button>
          <button
            v-if="block.lang === 'sql'"
            type="button"
            class="ai-code-btn"
            title="插入到编辑器"
            @click="$emit('insert-sql', block.code)"
          >
            <el-icon><Plus /></el-icon>
          </button>
        </div>
      </div>
      <pre class="ai-code-content"><code>{{ formatCode(block.code, block.lang) }}</code></pre>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { ElMessage } from 'element-plus'
import { DocumentCopy, Plus } from '@element-plus/icons-vue'
import { renderSafeMarkdown } from '../../utils/safeMarkdown'

const props = defineProps<{
  content: string
}>()

defineEmits<{
  'insert-sql': [sql: string]
}>()

// 解析内容：分离纯文本和代码块
const parsed = computed(() => {
  const content = props.content || ''

  console.log('━━━━━━━━ [AiMessageContent] 解析消息 ━━━━━━━━')
  console.log('[AiMessageContent] 原始 content 长度:', content.length)
  console.log('[AiMessageContent] 原始 content 前500字符:')
  console.log(content.substring(0, 500))

  const blocks: Array<{ lang: string; code: string }> = []
  let text = content

  // 提取代码块：```lang\n code \n```
  // 注意：有些情况下，``` 后面可能没有换行符
  const codeBlockRegex = /```(\w*)\s*([\s\S]*?)```/g
  let match

  while ((match = codeBlockRegex.exec(content)) !== null) {
    console.log('[AiMessageContent] 找到代码块:', match[1] || 'sql', '长度:', match[2].length)
    blocks.push({
      lang: match[1] || 'sql',
      code: match[2].trim()
    })
  }

  // 如果没有找到代码块，但内容以 ``` 开头，说明格式有问题
  if (blocks.length === 0 && content.trim().startsWith('```')) {
    console.warn('[AiMessageContent] 内容以 ``` 开头但未找到代码块，可能格式不正确')
    console.log('[AiMessageContent] 尝试手动提取...')

    // 手动提取：``` 到 ``` 之间的内容
    const manualMatch = content.match(/```[\s\S]*?```/)
    if (manualMatch) {
      let code = manualMatch[0]
      // 移除开头的 ```sql 或 ```
      code = code.replace(/^```\w*\s*/, '')
      // 移除结尾的 ```
      code = code.replace(/```\s*$/, '')

      console.log('[AiMessageContent] 手动提取成功，长度:', code.length)
      blocks.push({
        lang: 'sql',
        code: code.trim()
      })
    }
  }

  // 移除代码块，保留纯文本
  text = content.replace(/```[\s\S]*?```/g, '').trim()

  console.log('[AiMessageContent] 解析结果:')
  console.log('[AiMessageContent] - 纯文本长度:', text.length)
  console.log('[AiMessageContent] - 代码块数量:', blocks.length)
  blocks.forEach((block, idx) => {
    console.log(`[AiMessageContent] - 代码块 ${idx + 1}:`, block.lang, block.code.substring(0, 100))
  })
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━')

  return { text, blocks }
})

const textContent = computed(() => parsed.value.text)
const codeBlocks = computed(() => parsed.value.blocks)

const renderedText = computed(() => renderSafeMarkdown(textContent.value))

// SSE 传输层已保证 SQL 原样到达（换行/缩进完整），不再做任何前端格式化，
// 避免正则在含中文注释/反引号/嵌套括号的复杂 DDL 上误删字符。
function formatCode(code: string, _lang: string): string {
  return code
}

async function copyCode(code: string) {
  try {
    await navigator.clipboard.writeText(code)
    ElMessage.success('已复制')
  } catch (e) {
    ElMessage.error('复制失败')
  }
}
</script>

<style scoped>
.ai-message-content {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.ai-text-content {
  color: var(--text-primary);
  font-size: 13px;
  line-height: 1.6;
  word-break: break-word;
}

.ai-text-content :deep(strong) {
  font-weight: 600;
  color: var(--text-primary);
}

.ai-code-block {
  border: 1px solid var(--border-color);
  border-radius: 6px;
  overflow: hidden;
  background: var(--bg-code);
}

.ai-code-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 6px 12px;
  background: var(--bg-panel);
  border-bottom: 1px solid var(--border-color);
}

.ai-code-lang {
  font-size: 11px;
  font-weight: 600;
  text-transform: uppercase;
  color: var(--text-tertiary);
  letter-spacing: 0.5px;
}

.ai-code-actions {
  display: flex;
  gap: 4px;
}

.ai-code-btn {
  width: 24px;
  height: 24px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  transition: all 0.15s ease;
}

.ai-code-btn:hover {
  background: var(--bg-hover);
  color: var(--text-primary);
}

.ai-code-content {
  margin: 0;
  padding: 12px;
  font-family: ui-monospace, 'Cascadia Code', Consolas, monospace;
  font-size: 12px;
  line-height: 1.6;
  color: var(--text-primary);
  white-space: pre-wrap;
  word-break: break-all;
  overflow-x: auto;
}

.ai-code-content code {
  font-family: inherit;
}
</style>
