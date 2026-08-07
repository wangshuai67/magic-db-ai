<template>
  <div class="ai-result-panel">
    <!-- 标题栏 -->
    <div class="ai-result-header">
      <div class="ai-result-title">
        <DIcon name="ai_robot" :size="16" />
        <span>{{ title }}</span>
      </div>
      <div class="ai-result-actions">
        <el-button v-if="showDiff" link size="small" @click="showDiff = false">
          <el-icon><View /></el-icon> 查看结果
        </el-button>
        <el-button v-else link size="small" @click="showDiff = true">
          <el-icon><Switch /></el-icon> 对比差异
        </el-button>
        <el-button link size="small" @click="$emit('close')">
          <el-icon><Close /></el-icon>
        </el-button>
      </div>
    </div>

    <!-- 说明文本 -->
    <div v-if="explanation" class="ai-result-explanation">
      <el-alert :title="explanation" type="info" :closable="false" show-icon />
    </div>

    <!-- Diff 模式 -->
    <div v-if="showDiff && originalSql && resultSql" class="ai-result-diff">
      <div class="diff-row" v-for="(line, idx) in diffLines" :key="idx" :class="line.type">
        <span class="diff-marker">{{ line.marker }}</span>
        <span class="diff-content">{{ line.content }}</span>
      </div>
    </div>

    <!-- 结果展示模式 -->
    <div v-else class="ai-result-code">
      <div class="code-header">
        <span class="code-label">{{ resultLabel }}</span>
        <div class="code-actions">
          <el-button link size="small" @click="copyResult">
            <el-icon><DocumentCopy /></el-icon> 复制
          </el-button>
        </div>
      </div>
      <pre class="code-block"><code>{{ resultSql }}</code></pre>
    </div>

    <!-- 风险提示 -->
    <div v-if="safetyCheck" class="ai-result-safety">
      <el-alert
        :title="`风险等级: ${safetyCheck.riskLevel} — ${safetyCheck.reason}`"
        :type="safetyCheck.riskLevel === 'HIGH' ? 'error' : safetyCheck.riskLevel === 'MEDIUM' ? 'warning' : 'info'"
        :closable="false"
        show-icon
      />
    </div>

    <!-- Token 用量 -->
    <div v-if="costInfo" class="ai-result-cost">
      <el-alert
        :title="costInfo"
        type="success"
        :closable="false"
        show-icon
      />
    </div>

    <!-- 底部操作 -->
    <div class="ai-result-footer">
      <el-button type="primary" size="small" @click="onInsert">
        <el-icon><BottomRight /></el-icon> 插入编辑器
      </el-button>
      <el-button type="danger" size="small" @click="onReplace">
        <el-icon><RefreshRight /></el-icon> 替换原 SQL
      </el-button>
      <el-button size="small" @click="$emit('close')">关闭</el-button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { Close, View, Switch, DocumentCopy, BottomRight, RefreshRight } from '@element-plus/icons-vue'
import DIcon from '../DIcon.vue'
import type { SqlSafetyCheck } from '../../api/ai'

interface DiffLine {
  type: 'same' | 'removed' | 'added'
  marker: string
  content: string
}

const props = defineProps<{
  title: string
  originalSql?: string
  resultSql: string
  explanation?: string
  resultLabel?: string
  safetyCheck?: SqlSafetyCheck
  costInfo?: string
}>()

const emit = defineEmits<{
  close: []
  insert: [sql: string]
  replace: [sql: string]
}>()

const showDiff = ref(false)

// 简单的行级 diff
const diffLines = computed<DiffLine[]>(() => {
  if (!props.originalSql || !props.resultSql) return []
  const orig = props.originalSql.split('\n')
  const result = props.resultSql.split('\n')
  const lines: DiffLine[] = []

  let i = 0, j = 0
  while (i < orig.length || j < result.length) {
    const a = orig[i]
    const b = result[j]
    if (i < orig.length && j < result.length && a === b) {
      lines.push({ type: 'same', marker: ' ', content: a })
      i++; j++
    } else if (i < orig.length) {
      lines.push({ type: 'removed', marker: '-', content: a })
      i++
    } else if (j < result.length) {
      lines.push({ type: 'added', marker: '+', content: b })
      j++
    }
  }
  return lines
})

function copyResult() {
  navigator.clipboard.writeText(props.resultSql).then(() => {
    ElMessage.success('已复制到剪贴板')
  }).catch(() => {
    ElMessage.error('复制失败')
  })
}

function onInsert() {
  emit('insert', props.resultSql)
}

async function onReplace() {
  try {
    await ElMessageBox.confirm(
      '替换后将覆盖编辑器中的原始 SQL，此操作不可撤销。是否继续？',
      '确认替换',
      { confirmButtonText: '替换', cancelButtonText: '取消', type: 'warning' }
    )
    emit('replace', props.resultSql)
  } catch {
    // 用户取消
  }
}
</script>

<style scoped>
.ai-result-panel {
  display: flex;
  flex-direction: column;
  height: 100%;
  background: var(--el-bg-color);
  border-radius: 8px;
  overflow: hidden;
}

.ai-result-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px 16px;
  border-bottom: 1px solid var(--el-border-color-light);
}

.ai-result-title {
  display: flex;
  align-items: center;
  gap: 8px;
  font-weight: 600;
  font-size: 14px;
  color: var(--el-text-color-primary);
}

.ai-result-actions {
  display: flex;
  gap: 4px;
}

.ai-result-explanation {
  padding: 12px 16px;
}

.ai-result-code {
  flex: 1;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.code-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8px 16px;
  background: var(--el-fill-color-light);
  border-bottom: 1px solid var(--el-border-color-lighter);
}

.code-label {
  font-size: 12px;
  color: var(--el-text-color-secondary);
  font-weight: 500;
}

.code-actions {
  display: flex;
  gap: 4px;
}

.code-block {
  flex: 1;
  margin: 0;
  padding: 12px 16px;
  overflow: auto;
  font-family: 'JetBrains Mono', 'Fira Code', monospace;
  font-size: 13px;
  line-height: 1.6;
  color: var(--el-text-color-primary);
  background: var(--el-fill-color-darker);
  white-space: pre-wrap;
  word-break: break-all;
}

.ai-result-diff {
  flex: 1;
  overflow: auto;
  padding: 12px 16px;
  font-family: 'JetBrains Mono', 'Fira Code', monospace;
  font-size: 13px;
  line-height: 1.6;
  background: var(--el-fill-color-darker);
}

.diff-row {
  display: flex;
  gap: 8px;
  padding: 1px 0;
}

.diff-row.same {
  color: var(--el-text-color-regular);
}

.diff-row.removed {
  background: color-mix(in srgb, var(--danger) 10%, transparent);
  color: var(--danger);
}

.diff-row.added {
  background: color-mix(in srgb, var(--success) 10%, transparent);
  color: var(--success);
}

.diff-marker {
  flex-shrink: 0;
  width: 16px;
  text-align: center;
  user-select: none;
}

.diff-content {
  white-space: pre-wrap;
  word-break: break-all;
}

.ai-result-safety {
  padding: 8px 16px;
  border-top: 1px solid var(--el-border-color-light);
}

.ai-result-footer {
  display: flex;
  gap: 8px;
  padding: 12px 16px;
  border-top: 1px solid var(--el-border-color-light);
  background: var(--el-fill-color-light);
}
.ai-result-cost {
  padding: 8px 16px;
  border-top: 1px solid var(--el-border-color-light);
}
</style>
