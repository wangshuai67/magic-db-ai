<template>
  <div class="ai-mini-toolbar" data-testid="ai-mini-toolbar" @mousedown.prevent.stop>
    <button class="ai-mini-btn" type="button" :title="translateOr('aiPanel.explainSelectedSqlTitle', '解释选中 SQL')" data-testid="ai-mini-explain" @click.stop="$emit('explain')">
      <span class="ai-mini-icon">?</span><span>{{ translateOr('aiPanel.explain', '解释') }}</span>
    </button>
    <button class="ai-mini-btn" type="button" :title="translateOr('aiPanel.optimizeSelectedSqlTitle', '优化选中 SQL')" data-testid="ai-mini-optimize" @click.stop="$emit('optimize')">
      <span class="ai-mini-icon">↑</span><span>{{ translateOr('aiPanel.optimize', '优化') }}</span>
    </button>
    <button class="ai-mini-btn" type="button" :title="translateOr('aiPanel.rewriteSelectedSqlTitle', '改写选中 SQL')" data-testid="ai-mini-rewrite" @click.stop="$emit('rewrite')">
      <span class="ai-mini-icon">↻</span><span>{{ translateOr('aiPanel.rewrite', '改写') }}</span>
    </button>
    <button class="ai-mini-btn" type="button" :title="translateOr('aiPanel.checkSqlRiskTitle', '检查 SQL 风险')" data-testid="ai-mini-risk" @click.stop="$emit('risk')">
      <span class="ai-mini-icon">!</span><span>{{ translateOr('aiPanel.risk', '风险') }}</span>
    </button>
  </div>
</template>

<script setup lang="ts">
import { translateOr } from '../../utils/i18nText'

defineEmits<{
  explain: []
  optimize: []
  rewrite: []
  risk: []
}>()
</script>

<style scoped>
.ai-mini-toolbar {
  display: inline-flex;
  align-items: center;
  flex-wrap: nowrap;
  gap: 3px;
  padding: 4px 5px;
  border: 1px solid color-mix(in srgb, var(--ai-border) 70%, var(--border-color));
  border-radius: 8px;
  background: color-mix(in srgb, var(--bg-panel) 96%, var(--ai-surface));
  box-shadow: 0 10px 26px rgba(15, 23, 42, 0.18), var(--ai-glow);
  backdrop-filter: blur(8px);
  pointer-events: auto;
  user-select: none;
}

.ai-mini-btn {
  height: 28px;
  min-width: 64px;
  padding: 0 8px;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: var(--text-secondary);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  white-space: nowrap;
  flex: 0 0 auto;
  transition: background 0.14s ease, color 0.14s ease, border-color 0.14s ease, transform 0.14s ease;
}

.ai-mini-btn:hover {
  border-color: var(--ai-border-active);
  background: var(--ai-surface-hover);
  color: var(--ai-primary-light);
  transform: translateY(-1px);
}

.ai-mini-icon {
  width: 14px;
  height: 14px;
  flex: 0 0 14px;
  border-radius: 50%;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: color-mix(in srgb, var(--ai-primary) 16%, transparent);
  color: var(--ai-primary);
  font-size: 10px;
  line-height: 1;
}
</style>
