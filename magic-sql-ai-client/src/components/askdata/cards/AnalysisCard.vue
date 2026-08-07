<template>
  <div class="analysis-card">
    <!-- 卡片头部 -->
    <div class="card-header">
      <div class="header-left">
        <el-tag type="success" size="small">
          <i class="el-icon-data-analysis" /> AI 分析
        </el-tag>
      </div>
      <el-button
        v-if="analysis.rawResponse"
        size="small"
        link
        @click="showThinking = !showThinking"
      >
        <i :class="showThinking ? 'el-icon-arrow-up' : 'el-icon-arrow-down'" />
        {{ showThinking ? '收起' : '展开' }}思考过程
      </el-button>
    </div>

    <!-- 思考过程（可折叠） -->
    <transition name="slide">
      <div v-if="showThinking && analysis.rawResponse" class="thinking-section">
        <div class="thinking-content">
          <pre>{{ analysis.rawResponse }}</pre>
        </div>
      </div>
    </transition>

    <!-- 分析结论 -->
    <div v-if="analysis.overview" class="conclusion-section">
      <!-- eslint-disable-next-line vue/no-v-html -->
      <div class="markdown-content" v-html="renderedOverview"></div>
    </div>

    <!-- 关键发现 -->
    <div v-if="analysis.findings" class="findings-section">
      <h4 class="section-title">关键发现</h4>
      <!-- eslint-disable-next-line vue/no-v-html -->
      <div class="markdown-content findings-body" v-html="renderedFindings"></div>
    </div>

    <!-- 异常点 -->
    <div v-if="analysis.anomalies" class="anomalies-section">
      <h4 class="section-title">
        <i class="el-icon-warning" /> 异常点
      </h4>
      <!-- eslint-disable-next-line vue/no-v-html -->
      <div class="markdown-content anomalies-body" v-html="renderedAnomalies"></div>
    </div>

    <!-- 洞察 chips -->
    <div v-if="insightChips.length > 0" class="insights-section">
      <div class="insight-chips">
        <el-tag
          v-for="(chip, idx) in insightChips"
          :key="idx"
          class="insight-chip"
          type="info"
          size="small"
          effect="plain"
        >
          {{ chip }}
        </el-tag>
      </div>
    </div>

    <!-- 可视化建议 -->
    <div v-if="analysis.visualizationSuggestions" class="suggestions-section">
      <h4 class="section-title">可视化建议</h4>
      <!-- eslint-disable-next-line vue/no-v-html -->
      <div class="markdown-content" v-html="renderedSuggestions"></div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed } from 'vue'
import { renderSafeMarkdown } from '@/utils/safeMarkdown'
import type { AnalyzeResult } from '@/api/ai'

interface Props {
  analysis: AnalyzeResult
}

const props = defineProps<Props>()

defineEmits<{
  'apply-suggestion': [suggestion: string]
}>()

const showThinking = ref(false)

const renderedOverview = computed(() => renderSafeMarkdown(props.analysis.overview || ''))
const renderedFindings = computed(() => renderSafeMarkdown(props.analysis.findings || ''))
const renderedAnomalies = computed(() => renderSafeMarkdown(props.analysis.anomalies || ''))
const renderedSuggestions = computed(() =>
  renderSafeMarkdown(props.analysis.visualizationSuggestions || '')
)

/** 从 findings 正文里抽数字/百分比做概览 chips，最多 5 个。 */
const insightChips = computed(() => {
  const findings = props.analysis.findings
  if (!findings) return []
  const numbers = findings.match(/\d+\.?\d*%?/g)
  if (!numbers) return []
  return Array.from(new Set(numbers)).slice(0, 5)
})
</script>

<style scoped>
.analysis-card {
  display: grid;
  gap: 16px;
  padding: 16px;
  border: 1px solid var(--border-color);
  border-radius: 8px;
  background: var(--bg-elevated);
}

.card-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding-bottom: 12px;
  border-bottom: 1px solid var(--border-color);
}

.header-left {
  display: flex;
  align-items: center;
  gap: 12px;
}

.confidence-badge {
  padding: 4px 8px;
  border-radius: 4px;
  background: var(--bg-panel);
  color: var(--text-secondary);
  font-size: 12px;
}

.thinking-section {
  padding: 12px;
  border: 1px solid var(--border-color);
  border-radius: 6px;
  background: var(--bg-panel);
}

.thinking-content pre {
  margin: 0;
  overflow: auto;
  color: var(--text-secondary);
  font-family: 'Consolas', 'Monaco', monospace;
  font-size: 12px;
  line-height: 1.6;
  white-space: pre-wrap;
  word-break: break-word;
}

.slide-enter-active,
.slide-leave-active {
  transition: all 0.3s ease;
  max-height: 400px;
  overflow: hidden;
}

.slide-enter-from,
.slide-leave-to {
  max-height: 0;
  opacity: 0;
}

.conclusion-section {
  padding: 12px;
  border-left: 3px solid var(--success);
  background: color-mix(in srgb, var(--success) 8%, transparent);
}

.markdown-content {
  color: var(--text-primary);
  font-size: 14px;
  line-height: 1.7;
}

.markdown-content :deep(p) {
  margin: 0;
}

.markdown-content :deep(strong) {
  color: var(--accent);
  font-weight: 600;
}

.section-title {
  margin: 0 0 12px;
  color: var(--text-primary);
  font-size: 14px;
  font-weight: 600;
}

.section-title i {
  color: var(--warning);
}

.findings-body :deep(li) {
  margin: 6px 0;
}

.findings-body :deep(li::marker) {
  color: var(--success);
}

.anomalies-section {
  padding: 12px;
  border-left: 3px solid var(--warning);
  border-radius: 0 6px 6px 0;
  background: color-mix(in srgb, var(--warning) 8%, transparent);
}

.anomalies-body {
  color: var(--text-primary);
}

.anomalies-body :deep(li) {
  margin: 6px 0;
}

.anomalies-body :deep(li::marker) {
  color: var(--warning);
}

.insights-section {
  padding: 12px;
  border-radius: 6px;
  background: var(--bg-panel);
}

.insight-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.insight-chip {
  font-weight: 600;
}

.suggestions-section {
  padding-top: 12px;
  border-top: 1px solid var(--border-color);
}

.suggestion-list {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 8px;
}

.suggestion-button {
  border: 1px solid var(--border-color);
  border-radius: 16px;
  background: var(--bg-panel);
  transition: all 0.2s;
}

.suggestion-button:hover {
  border-color: var(--accent);
  background: var(--bg-elevated);
  color: var(--accent);
}
</style>
