<template>
  <el-drawer
    :model-value="modelValue"
    title="结果集 AI 问数"
    size="420px"
    append-to-body
    class="result-ai-drawer"
    @close="emit('update:modelValue', false)"
  >
    <div class="result-ai-body">
      <section class="context-section">
        <div class="section-title">
          <DIcon name="ai_robot" :size="16" />
          <span>当前上下文</span>
        </div>
        <div class="context-summary">{{ dynamicSummary || '暂无上下文摘要' }}</div>

        <!-- 紧凑的配置栏 -->
        <div class="config-bar">
          <div class="config-item">
            <span class="config-label">样例行数（最多 20 行）</span>
            <el-select v-model="selectedSampleRows" size="small" style="width: 70px">
              <el-option v-for="n in sampleRowOptions" :key="n" :label="n + '行'" :value="n" />
            </el-select>
          </div>
          <div class="config-item">
            <span class="config-label">分析列</span>
            <el-dropdown trigger="click" :max-height="200">
              <el-button size="small" type="primary" plain>
                {{ selectedColumns.length }}/{{ context.columns?.length || 0 }}
                <el-icon class="el-icon--right"><ArrowDown /></el-icon>
              </el-button>
              <template #dropdown>
                <el-dropdown-menu class="column-dropdown-menu">
                  <el-dropdown-item @click.stop>
                    <el-checkbox v-model="allColumnsSelected" @change="toggleAllColumns" size="small">
                      全选
                    </el-checkbox>
                  </el-dropdown-item>
                  <el-checkbox-group v-model="selectedColumns" class="column-checkbox-group">
                    <el-dropdown-item divided v-for="col in context.columns" :key="col.name" @click.stop>
                      <el-checkbox :label="col.name" :value="col.name" size="small">
                        {{ col.name }}
                        <span class="col-type">{{ col.dataType }}</span>
                      </el-checkbox>
                    </el-dropdown-item>
                  </el-checkbox-group>
                </el-dropdown-menu>
              </template>
            </el-dropdown>
          </div>
        </div>

        <div v-if="context.sampleRows?.length" class="context-hint">
          <el-alert type="info" :closable="false" show-icon>
            <template #title>
              <span style="font-size:12px">基于 {{ effectiveSampleRowCount }} 行样例、{{ selectedColumns.length }} 列分析</span>
            </template>
          </el-alert>
        </div>
      </section>

      <section class="question-section">
        <el-input
          v-model="question"
          type="textarea"
          :rows="5"
          maxlength="500"
          show-word-limit
          placeholder="输入要询问的问题"
        />
        <div class="prompt-actions">
          <el-button
            v-for="prompt in quickPrompts"
            :key="prompt"
            size="small"
            @click="question = prompt"
          >
            {{ prompt }}
          </el-button>
          <el-button
            size="small"
            type="primary"
            plain
            :disabled="!canGenerateNextQuery"
            :loading="nextQueryLoading"
            class="next-query-btn"
            @click="generateNextQuery"
          >
            下一步 SQL
          </el-button>
        </div>
      </section>

      <section v-if="loading || answerText" class="answer-section" :class="`is-${answerState.kind}`">
        <div class="answer-header">
          <span>AI 结果</span>
          <el-tag size="small" :type="answerState.tagType" effect="plain">
            {{ answerState.label }}
          </el-tag>
        </div>
        <div v-if="loading && !answerText" class="answer-placeholder">正在分析当前结果集…</div>
        <div v-else class="answer-content markdown-body" v-html="renderedAnswer"></div>
      </section>

      <section v-if="nextQueryLoading || nextQueryCandidates?.length" class="next-query-section">
        <div class="answer-header">
          <span>下一步 SQL 候选</span>
          <el-tag v-if="nextQueryCandidates?.length" size="small" type="info" effect="plain">
            {{ nextQueryCandidates.length }} 条
          </el-tag>
        </div>
        <div v-if="nextQueryLoading && !nextQueryCandidates?.length" class="answer-placeholder">正在生成下一步 SQL…</div>
        <div v-for="(candidate, index) in nextQueryCandidates" :key="index" class="next-query-item">
          <pre class="next-query-sql">{{ candidate.sql }}</pre>
          <p v-if="candidate.explanation" class="next-query-explanation">{{ candidate.explanation }}</p>
          <el-button size="small" type="primary" plain @click="emit('open-next-sql', candidate.sql)">
            在新查询页打开
          </el-button>
        </div>
      </section>
    </div>

    <template #footer>
      <div class="result-ai-footer">
        <el-button @click="emit('update:modelValue', false)">关闭</el-button>
        <el-button v-if="sqlCandidate" @click="emit('open-sql', sqlCandidate)">
          <el-icon><BottomRight /></el-icon>
          在新查询页打开
        </el-button>
        <el-button :disabled="!answerText" @click="emit('copy', answerText)">
          <el-icon><DocumentCopy /></el-icon>
          复制回答
        </el-button>
        <el-button type="primary" :disabled="!canSubmit" :loading="loading" @click="submit">
          <el-icon><Promotion /></el-icon>
          提交
        </el-button>
      </div>
    </template>
  </el-drawer>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { BottomRight, DocumentCopy, Promotion, ArrowDown } from '@element-plus/icons-vue'
import { ElMessage } from 'element-plus'
import DIcon from '../DIcon.vue'
import { renderSafeMarkdown } from '../../utils/safeMarkdown'
import { isSqlFenceLanguage, type AiResponseBlock, type AiResponseDocument } from '../../lib/ai/aiResponse'
import type { AiContextSnapshot } from '../../types/ai-context'

const props = defineProps<{
  modelValue: boolean
  context: AiContextSnapshot
  answer?: string | AiResponseDocument
  error?: string
  loading?: boolean
  nextQueryCandidates?: Array<{ sql: string; explanation?: string }>
  nextQueryLoading?: boolean
}>()

const emit = defineEmits<{
  'update:modelValue': [value: boolean]
  'result-ai-submit': [payload: { question: string; context: AiContextSnapshot }]
  'generate-next-query': [payload: { intent: string; context: AiContextSnapshot }]
  copy: [text: string]
  'open-sql': [sql: string]
  'open-next-sql': [sql: string]
}>()

const RESULT_AI_MAX_SAMPLE_ROWS = 20
const question = ref('')
const quickPrompts = ['总结这批数据', '找出异常值', '生成筛选 SQL', '生成排序 SQL', '生成聚合 SQL', '检查数据质量']
const sampleRowOptions = [5, 10, RESULT_AI_MAX_SAMPLE_ROWS]
const selectedSampleRows = ref(RESULT_AI_MAX_SAMPLE_ROWS)

const allColumnsSelected = ref(true)
const selectedColumns = ref<string[]>([])

watch(
  () => props.context.columns,
  (cols) => {
    if (cols && cols.length > 0) {
      selectedColumns.value = cols.map(c => c.name)
    }
  },
  { immediate: true }
)

function toggleAllColumns() {
  if (allColumnsSelected.value) {
    selectedColumns.value = props.context.columns?.map(c => c.name) || []
  } else {
    selectedColumns.value = []
  }
}

watch(
  selectedColumns,
  (val) => {
    const allCols = props.context.columns?.map(c => c.name) || []
    allColumnsSelected.value = val.length === allCols.length && allCols.length > 0
  },
  { deep: true }
)

const effectiveSampleRowCount = computed(() => Math.min(
  selectedSampleRows.value,
  props.context.sampleRows?.length ?? 0,
  RESULT_AI_MAX_SAMPLE_ROWS
))

const dynamicSummary = computed(() => {
  const ctx = props.context
  const parts: string[] = []
  if (ctx.dbType) parts.push(`数据库: ${ctx.dbType}`)
  if (ctx.databaseName) parts.push(`库: ${ctx.databaseName}`)
  const sql = ctx.executedSql
  if (sql) {
    const trimmed = sql.trim()
    parts.push(`SQL: ${trimmed.length > 30 ? trimmed.substring(0, 30) + '...' : trimmed}`)
  }
  if (ctx.rowCount !== undefined) parts.push(`结果: ${ctx.rowCount} 行`)
  parts.push(`样例: ${effectiveSampleRowCount.value} 行`)
  return parts.join(' | ')
})

const canSubmit = computed(() => question.value.trim().length > 0 && !props.loading)

function blockToMarkdown(block: AiResponseBlock): string {
  switch (block.type) {
    case 'narrative': return block.markdown
    case 'sql': return `\`\`\`sql\n${block.sql.trim()}\n\`\`\``
    case 'result': return block.summary || `分析结果：${block.rowCount ?? block.rows.length} 行`
    case 'diagnosis': return [block.summary, block.cause].filter(Boolean).join('\n\n')
    case 'clarification': return block.question
    case 'object-list': return [block.title, ...block.items.map(item => `- ${item.name}`)].filter(Boolean).join('\n')
    case 'write-review': return block.summary
    case 'suggestions': return [block.title, ...block.items.map(item => `- ${item.title}`)].filter(Boolean).join('\n')
  }
}

const structuredAnswer = computed<AiResponseDocument | null>(() => {
  const answer = props.answer
  if (!answer || typeof answer === 'string') return null
  return answer.version === 1 && answer.role === 'ai' && Array.isArray(answer.blocks) ? answer : null
})

const answerText = computed(() => {
  if (typeof props.answer === 'string') return props.answer.trim()
  if (structuredAnswer.value) return structuredAnswer.value.blocks.map(blockToMarkdown).filter(Boolean).join('\n\n')
  return props.error?.trim() || ''
})

function extractSingleFencedSql(markdown: string): string {
  const candidates: string[] = []
  const pattern = /(^|\r?\n)[\t ]*(`{3,}|~{3,})[\t ]*([a-zA-Z0-9_.+-]+)[\t ]*\r?\n([\s\S]*?)\r?\n[\t ]*\2[\t ]*(?=\r?\n|$)/g
  for (const match of markdown.matchAll(pattern)) {
    if (isSqlFenceLanguage(match[3])) {
      const sql = match[4].trim()
      if (sql) candidates.push(sql)
    }
  }
  return candidates.length === 1 ? candidates[0] : ''
}

const sqlCandidate = computed(() => {
  if (structuredAnswer.value) {
    const candidates = structuredAnswer.value.blocks
      .filter((block): block is Extract<AiResponseBlock, { type: 'sql' }> => block.type === 'sql')
      .map(block => block.sql.trim())
      .filter(Boolean)
    return candidates.length === 1 ? candidates[0] : ''
  }
  return typeof props.answer === 'string' ? extractSingleFencedSql(props.answer) : ''
})

const answerState = computed<{
  kind: 'loading' | 'answer' | 'sql' | 'error'
  label: string
  tagType: 'info' | 'success' | 'danger' | 'warning'
}>(() => {
  if (props.loading) return { kind: 'loading', label: '正在分析', tagType: 'info' }
  if (props.error || structuredAnswer.value?.blocks.some(block => block.type === 'diagnosis')) {
    return { kind: 'error', label: '分析失败', tagType: 'danger' }
  }
  if (sqlCandidate.value) return { kind: 'sql', label: 'SQL 候选', tagType: 'success' }
  return { kind: 'answer', label: '分析回答', tagType: 'info' }
})

const renderedAnswer = computed(() => renderSafeMarkdown(answerText.value))

watch(
  () => props.modelValue,
  visible => {
    if (!visible) {
      question.value = ''
    }
  }
)

function submit() {
  if (props.loading) {
    ElMessage.info('AI 正在分析，请稍候')
    return
  }
  if (!question.value.trim()) {
    ElMessage.warning('请输入要询问的问题')
    return
  }
  if (!canSubmit.value) return
  emit('result-ai-submit', {
    question: question.value.trim(),
    context: buildSubmitContext()
  })
}

/** 与问数提交同一套列/样例裁剪口径，供下一步 SQL 复用。 */
function buildSubmitContext(): AiContextSnapshot {
  return {
    ...props.context,
    columns: props.context.columns?.filter(c => selectedColumns.value.includes(c.name)),
    sampleRows: props.context.sampleRows?.map(row => {
      const filtered: Record<string, unknown> = {}
      selectedColumns.value.forEach(col => {
        if (col in row) filtered[col] = row[col]
      })
      return filtered
    }).slice(0, Math.min(selectedSampleRows.value, RESULT_AI_MAX_SAMPLE_ROWS))
  }
}

const canGenerateNextQuery = computed(() =>
  Boolean(props.context.executedSql?.trim()) && !props.nextQueryLoading)

function generateNextQuery() {
  if (!canGenerateNextQuery.value) return
  // intent 是后端必填项：用户没写问题时给一个明确的分析意图
  const intent = question.value.trim() || '基于当前结果生成下一步分析 SQL'
  emit('generate-next-query', { intent, context: buildSubmitContext() })
}
</script>

<style scoped>
.result-ai-body {
  display: flex;
  flex-direction: column;
  gap: 16px;
  height: 100%;
}

.context-section,
.question-section,
.answer-section {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.section-title,
.answer-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  min-height: 24px;
  font-size: 14px;
  font-weight: 600;
  color: var(--el-text-color-primary);
}

.section-title {
  justify-content: flex-start;
  gap: 8px;
}

.context-summary {
  padding: 10px 12px;
  border: 1px solid var(--el-border-color-light);
  border-radius: 6px;
  color: var(--el-text-color-regular);
  background: var(--el-fill-color-lighter);
  font-size: 13px;
  line-height: 1.5;
  word-break: break-word;
}

.context-stats {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
}

.context-stats span {
  min-width: 0;
  padding: 8px;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 6px;
  text-align: center;
  color: var(--el-text-color-secondary);
  background: var(--el-bg-color);
  font-size: 12px;
}

.config-bar {
  display: flex;
  align-items: center;
  gap: 16px;
  margin-top: 8px;
  padding: 8px 10px;
  border-radius: 6px;
  background: var(--el-fill-color-lighter);
}

.config-item {
  display: flex;
  align-items: center;
  gap: 6px;
}

.config-label {
  font-size: 12px;
  color: var(--el-text-color-secondary);
  white-space: nowrap;
}

.column-dropdown-menu {
  padding: 4px 0;
  min-width: 160px;
}

.column-dropdown-menu .el-dropdown-item {
  padding: 4px 12px;
  line-height: 1.5;
}

.column-dropdown-menu .el-checkbox {
  width: 100%;
  margin-right: 0;
}

.column-dropdown-menu .col-type {
  margin-left: 4px;
  font-size: 11px;
  color: var(--el-text-color-secondary);
}

.column-checkbox-group {
  display: flex;
  flex-direction: column;
}

.column-checkbox-group :deep(.el-checkbox) {
  width: 100%;
  margin-right: 0;
  padding: 4px 12px;
  line-height: 1.5;
}

.prompt-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.answer-section {
  min-height: 0;
  flex: 1;
}

.answer-section.is-error .answer-content {
  border-color: var(--el-color-danger-light-5);
  background: var(--el-color-danger-light-9);
}

.answer-section.is-sql .answer-content {
  border-color: var(--el-color-success-light-5);
}

.answer-placeholder {  min-height: 72px;
  padding: 12px;
  border: 1px dashed var(--el-border-color);
  border-radius: 6px;
  color: var(--el-text-color-secondary);
  background: var(--el-fill-color-lighter);
  font-size: 13px;
}

.answer-content {
  flex: 1;
  min-height: 120px;
  margin: 0;
  padding: 12px;
  overflow: auto;
  border: 1px solid var(--el-border-color-light);
  border-radius: 6px;
  color: var(--el-text-color-primary);
  background: var(--el-fill-color-lighter);
  font-size: 13px;
  line-height: 1.6;
}

.answer-content :deep(h1),
.answer-content :deep(h2),
.answer-content :deep(h3),
.answer-content :deep(h4) {
  margin: 12px 0 8px;
  font-weight: 600;
  color: var(--el-text-color-primary);
}

.answer-content :deep(h1) { font-size: 16px; }
.answer-content :deep(h2) { font-size: 15px; }
.answer-content :deep(h3) { font-size: 14px; }

.answer-content :deep(p) {
  margin: 8px 0;
}

.answer-content :deep(ul),
.answer-content :deep(ol) {
  margin: 8px 0;
  padding-left: 20px;
}

.answer-content :deep(li) {
  margin: 4px 0;
}

.answer-content :deep(code) {
  padding: 2px 6px;
  border-radius: 4px;
  background: var(--el-fill-color);
  font-family: 'JetBrains Mono', 'Fira Code', monospace;
  font-size: 12px;
}

.answer-content :deep(pre) {
  margin: 8px 0;
  padding: 12px;
  border-radius: 6px;
  background: var(--el-fill-color-darker);
  overflow-x: auto;
}

.answer-content :deep(pre code) {
  padding: 0;
  background: transparent;
}

.answer-content :deep(blockquote) {
  margin: 8px 0;
  padding: 8px 12px;
  border-left: 4px solid var(--el-border-color);
  background: var(--el-fill-color-lighter);
  color: var(--el-text-color-secondary);
}

.answer-content :deep(table) {
  width: 100%;
  border-collapse: collapse;
  margin: 8px 0;
}

.answer-content :deep(th),
.answer-content :deep(td) {
  padding: 6px 10px;
  border: 1px solid var(--el-border-color-lighter);
  text-align: left;
}

.answer-content :deep(th) {
  background: var(--el-fill-color);
  font-weight: 600;
}

.answer-content :deep(strong) {
  font-weight: 600;
  color: var(--el-text-color-primary);
}

.result-ai-footer {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}
.next-query-section {
  margin-top: 12px;
  padding-top: 10px;
  border-top: 1px dashed var(--el-border-color);
}

.next-query-item {
  margin-top: 10px;
  padding: 8px;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 6px;
  background: var(--el-fill-color-extra-light);
}

.next-query-sql {
  margin: 0;
  padding: 8px;
  border-radius: 4px;
  background: var(--el-fill-color-dark);
  font-family: var(--el-font-family-mono, monospace);
  font-size: 12px;
  white-space: pre-wrap;
  word-break: break-all;
}

.next-query-explanation {
  margin: 6px 0;
  font-size: 12px;
  color: var(--el-text-color-secondary);
}
</style>
