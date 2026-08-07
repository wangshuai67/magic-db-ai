<template>
  <button
    type="button"
    class="tool-card"
    :class="`tool-card--${density}`"
    :aria-label="cardAriaLabel"
    @click="emit('select', tool)"
  >
    <span class="card-icon" :class="`icon-${tool.category}`" aria-hidden="true">
      <DIcon :name="tool.iconName" :size="22" />
    </span>
    <span class="card-body">
      <span class="card-name">
        <span class="card-name__text">{{ toolName }}</span>
        <el-tag :type="tool.status === 'live' ? 'success' : 'info'" size="small" class="status-tag">
          {{ toolStatusLabel }}
        </el-tag>
      </span>
      <span class="card-desc">{{ toolDescription }}</span>
    </span>
    <el-icon class="card-arrow" aria-hidden="true"><ArrowRight /></el-icon>
  </button>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { ArrowRight } from '@element-plus/icons-vue'
import DIcon from '../DIcon.vue'
import { getToolStatusLabel, getToolName, getToolDescription } from '../../composables/useToolLauncher'
import { translateOrWith } from '../../utils/i18nText'
import type { ToolItem } from '../../tool-center/types'

type ToolCardDensity = 'compact' | 'comfortable'

const props = withDefaults(defineProps<{
  tool: ToolItem
  density?: ToolCardDensity
}>(), {
  density: 'comfortable',
})

const emit = defineEmits<{
  select: [tool: ToolItem]
}>()

const toolName = computed(() => getToolName(props.tool))
const toolDescription = computed(() => getToolDescription(props.tool))
const toolStatusLabel = computed(() => getToolStatusLabel(props.tool.status))

const cardAriaLabel = computed(() =>
  translateOrWith(
    'dataToolsShared.cardAriaOpen',
    `打开${toolName.value}，${toolStatusLabel.value}`,
    { name: toolName.value, status: toolStatusLabel.value }
  )
)
</script>

<style scoped>
.tool-card {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 12px;
  border: 1px solid var(--border-color);
  border-radius: var(--radius-lg);
  color: inherit;
  background: var(--bg-panel);
  cursor: pointer;
  font: inherit;
  text-align: left;
  transition: border-color 0.15s ease, background-color 0.15s ease, box-shadow 0.15s ease, transform 0.15s ease;
}
.tool-card--compact {
  padding: 12px 14px;
}
.tool-card--comfortable {
  padding: 14px 16px;
}
.tool-card:hover {
  border-color: color-mix(in srgb, var(--accent) 50%, var(--border-color));
  background: color-mix(in srgb, var(--accent) 8%, var(--bg-elevated));
  transform: translateY(-1px);
  box-shadow: 0 2px 8px color-mix(in srgb, var(--accent) 12%, transparent);
}
.tool-card:focus-visible {
  border-color: var(--accent);
  outline: 2px solid color-mix(in srgb, var(--accent) 35%, transparent);
  outline-offset: 2px;
  box-shadow: 0 2px 8px color-mix(in srgb, var(--accent) 16%, transparent);
}
.card-icon {
  width: 40px;
  height: 40px;
  border-radius: var(--radius-lg);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}
.tool-card--compact .card-icon {
  width: 38px;
  height: 38px;
}
.card-icon.icon-data {
  background: color-mix(in srgb, #6366f1 10%, var(--bg-elevated));
  border: 1px solid color-mix(in srgb, #6366f1 20%, var(--border-color));
}
.card-icon.icon-structure {
  background: color-mix(in srgb, #0ea5e9 10%, var(--bg-elevated));
  border: 1px solid color-mix(in srgb, #0ea5e9 20%, var(--border-color));
}
.card-icon.icon-ops {
  background: color-mix(in srgb, #f59e0b 10%, var(--bg-elevated));
  border: 1px solid color-mix(in srgb, #f59e0b 20%, var(--border-color));
}
.card-icon.icon-aibi {
  background: color-mix(in srgb, #10b981 10%, var(--bg-elevated));
  border: 1px solid color-mix(in srgb, #10b981 20%, var(--border-color));
}
.card-body {
  display: block;
  flex: 1;
  min-width: 0;
}
.card-name {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  margin-bottom: 2px;
  font-size: 14px;
  font-weight: 600;
}
.tool-card--compact .card-name {
  font-size: 13px;
}
.card-name__text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.status-tag {
  flex-shrink: 0;
  transform: scale(0.85);
  transform-origin: left center;
}
.card-desc {
  display: block;
  overflow: hidden;
  color: var(--text-secondary);
  font-size: var(--font-size-sm);
  text-overflow: ellipsis;
  white-space: nowrap;
}
.card-arrow {
  flex-shrink: 0;
  color: var(--text-muted);
  font-size: 14px;
}
@media (prefers-reduced-motion: reduce) {
  .tool-card {
    transition: none;
  }
  .tool-card:hover {
    transform: none;
  }
}
</style>
