<template>
  <el-popover
    v-model:visible="visible"
    trigger="click"
    placement="bottom-end"
    :width="360"
    popper-class="workbench-tab-switcher-popper"
    @show="focusSearch"
  >
    <template #reference>
      <button
        ref="triggerEl"
        type="button"
        class="tab-switcher-trigger"
        :aria-label="allTabsLabel"
        :aria-expanded="visible"
        aria-haspopup="listbox"
        data-testid="tab-switcher-trigger"
      >
        <DIcon name="database_navigator" :size="13" />
        <span>{{ allTabsLabel }}</span>
      </button>
    </template>

    <div class="tab-switcher-panel" data-testid="tab-switcher-popover" @keydown="onKeydown">
      <el-input
        ref="searchInput"
        v-model="search"
        size="small"
        clearable
        :placeholder="translateOr('workbench.tabSwitcherSearch', '搜索标题、模式或上下文')"
        :aria-label="translateOr('workbench.tabSwitcherSearch', '搜索标题、模式或上下文')"
        data-testid="tab-switcher-search"
      />

      <div
        v-if="filteredTabs.length"
        class="tab-switcher-list"
        role="listbox"
        :aria-label="allTabsLabel"
        :aria-activedescendant="highlightedTabId ? optionId(highlightedTabId) : undefined"
        data-testid="tab-switcher-list"
      >
        <div
          v-for="(tab, index) in filteredTabs"
          :id="optionId(tab.id)"
          :key="tab.id"
          class="tab-switcher-item"
          :class="{ 'is-current': tab.id === activeTabId, 'is-highlighted': index === highlightedIndex }"
          role="option"
          :aria-selected="tab.id === activeTabId"
          :data-tab-id="tab.id"
          data-testid="tab-switcher-item"
          @mouseenter="highlightedIndex = index"
          @click="selectTab(tab.id)"
        >
          <DIcon :name="modeIcon(tab.mode)" :size="14" class="tab-switcher-mode-icon" />
          <div class="tab-switcher-copy">
            <div class="tab-switcher-title-row">
              <span class="tab-switcher-title">{{ tab.title }}</span>
              <span class="tab-switcher-mode">{{ modeLabel(tab.mode) }}</span>
              <span v-if="tab.id === activeTabId" class="tab-switcher-status is-current-label">{{ translateOr('workbench.tabSwitcherCurrent', '当前') }}</span>
              <span v-if="tab.sql !== tab.savedSql" class="tab-switcher-status is-dirty">{{ translateOr('workbench.tabSwitcherDirty', '未保存') }}</span>
              <span v-if="tab.running" class="tab-switcher-status is-running">{{ translateOr('workbench.tabSwitcherRunning', '运行中') }}</span>
            </div>
            <div v-if="contextLabel(tab)" class="tab-switcher-context">{{ contextLabel(tab) }}</div>
          </div>
          <button
            type="button"
            class="tab-switcher-close"
            :disabled="tab.running"
            :aria-label="`${translateOr('workbench.tabSwitcherClose', '关闭标签')}：${tab.title}`"
            :data-tab-id="tab.id"
            data-testid="tab-switcher-close"
            @click.stop="closeTab(tab.id)"
          >
            <DIcon name="close" :size="12" />
          </button>
        </div>
      </div>
      <div v-else class="tab-switcher-empty" data-testid="tab-switcher-empty">
        {{ translateOr('workbench.tabSwitcherEmpty', '没有匹配的标签') }}
      </div>
    </div>
  </el-popover>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import DIcon from '../DIcon.vue'
import type { SqlTabMode, SqlTabState } from '../../stores/tabs'
import { translateOr } from '../../utils/i18nText'

const props = withDefaults(defineProps<{
  tabs: SqlTabState[]
  recentTabIds?: string[]
  activeTabId: string | null
  connectionNames?: Record<string, string>
}>(), {
  recentTabIds: () => [],
  connectionNames: () => ({})
})

const emit = defineEmits<{
  select: [id: string]
  close: [id: string]
}>()

const visible = ref(false)
const search = ref('')
const highlightedIndex = ref(0)
const searchInput = ref<{ focus?: () => void } | null>(null)
const triggerEl = ref<HTMLButtonElement | null>(null)

const allTabsLabel = computed(() => `${translateOr('workbench.tabSwitcherAll', '全部标签')} ${props.tabs.length}`)

const orderedTabs = computed(() => {
  const byId = new Map(props.tabs.map(tab => [tab.id, tab]))
  const ordered: SqlTabState[] = []
  const append = (id: string) => {
    const tab = byId.get(id)
    if (tab && !ordered.includes(tab)) ordered.push(tab)
  }
  props.recentTabIds.forEach(append)
  props.tabs.forEach(tab => append(tab.id))
  return ordered
})

const filteredTabs = computed(() => {
  const keywords = search.value.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean)
  if (!keywords.length) return orderedTabs.value
  return orderedTabs.value.filter(tab => {
    const searchable = [
      tab.title,
      tab.mode,
      modeLabel(tab.mode),
      props.connectionNames?.[String(tab.connectionId ?? '')],
      tab.database,
      tab.schemaName
    ].filter(Boolean).join(' ').toLocaleLowerCase()
    return keywords.every(keyword => searchable.includes(keyword))
  })
})

const highlightedTabId = computed(() => filteredTabs.value[highlightedIndex.value]?.id)

watch([filteredTabs, search], () => {
  highlightedIndex.value = 0
})

function modeLabel(mode: SqlTabMode): string {
  const labels: Record<SqlTabMode, string> = {
    query: translateOr('workbench.tabModeQuery', 'SQL'),
    script: translateOr('workbench.tabModeScript', '脚本'),
    data: translateOr('workbench.tabModeData', '表数据'),
    meta: translateOr('workbench.tabModeMeta', '结构'),
    ddl: 'DDL',
    designer: translateOr('workbench.tabModeDesigner', '表设计'),
    redis: 'Redis',
    redisTool: 'Redis',
    kafka: 'Kafka',
    vector: 'Vector'
  }
  return labels[mode]
}

function modeIcon(mode: SqlTabMode): string {
  const icons: Partial<Record<SqlTabMode, string>> = {
    query: 'sql', script: 'sql_console', data: 'page_data_grid', meta: 'details',
    ddl: 'sql', designer: 'tools'
  }
  return icons[mode] ?? 'database'
}

function contextLabel(tab: SqlTabState): string {
  return [
    props.connectionNames?.[String(tab.connectionId ?? '')],
    tab.database,
    tab.schemaName
  ].filter(Boolean).join(' / ')
}

function optionId(id: string): string {
  return `workbench-tab-option-${id}`
}

function focusSearch() {
  search.value = ''
  highlightedIndex.value = 0
  void nextTick(() => searchInput.value?.focus?.())
}

function selectTab(id: string) {
  emit('select', id)
  visible.value = false
  void nextTick(() => triggerEl.value?.focus())
}

function closeTab(id: string) {
  const tab = props.tabs.find(item => item.id === id)
  if (!tab || tab.running) return
  emit('close', id)
}

function moveHighlight(delta: number) {
  const count = filteredTabs.value.length
  if (!count) return
  highlightedIndex.value = (highlightedIndex.value + delta + count) % count
}

function onKeydown(event: KeyboardEvent) {
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault()
    moveHighlight(event.key === 'ArrowDown' ? 1 : -1)
    return
  }
  if (event.key === 'Enter' && highlightedTabId.value) {
    event.preventDefault()
    selectTab(highlightedTabId.value)
    return
  }
  if (event.key === 'Escape') {
    event.preventDefault()
    visible.value = false
    void nextTick(() => triggerEl.value?.focus())
  }
}
</script>

<style scoped>
.tab-switcher-trigger {
  height: 26px;
  min-height: 26px;
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 0 9px;
  border: 1px solid var(--border-color);
  border-radius: 4px;
  color: var(--text-secondary);
  background: var(--bg-elevated);
  font-size: 11px;
  cursor: pointer;
  white-space: nowrap;
}
.tab-switcher-trigger:hover,
.tab-switcher-trigger:focus-visible {
  color: var(--accent);
  border-color: color-mix(in srgb, var(--accent) 44%, var(--border-color));
  outline: none;
}
.tab-switcher-panel { display: flex; flex-direction: column; gap: 8px; }
.tab-switcher-list { max-height: 360px; overflow: auto; }
.tab-switcher-item {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 44px;
  padding: 6px 7px;
  border-radius: 5px;
  color: var(--text-primary);
  cursor: pointer;
}
.tab-switcher-item.is-highlighted { background: var(--bg-hover); }
.tab-switcher-item.is-current { box-shadow: inset 2px 0 0 var(--accent); }
.tab-switcher-mode-icon { color: var(--text-secondary); }
.tab-switcher-copy { min-width: 0; flex: 1; }
.tab-switcher-title-row { display: flex; align-items: center; gap: 5px; min-width: 0; }
.tab-switcher-title { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; }
.tab-switcher-mode,
.tab-switcher-status {
  flex: 0 0 auto;
  padding: 1px 4px;
  border-radius: 3px;
  background: var(--el-fill-color-light);
  color: var(--text-secondary);
  font-size: 10px;
}
.tab-switcher-status.is-current-label { color: var(--accent); }
.tab-switcher-status.is-dirty { color: var(--warning); }
.tab-switcher-status.is-running { color: var(--success); }
.tab-switcher-context {
  margin-top: 3px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--text-secondary);
  font-size: 10px;
}
.tab-switcher-close {
  width: 24px;
  height: 24px;
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 0;
  border-radius: 4px;
  color: var(--text-secondary);
  background: transparent;
  cursor: pointer;
}
.tab-switcher-close:hover:not(:disabled) { color: var(--danger); background: var(--bg-hover); }
.tab-switcher-close:disabled { opacity: .35; cursor: not-allowed; }
.tab-switcher-empty { padding: 24px 8px; text-align: center; color: var(--text-secondary); font-size: 12px; }
</style>
