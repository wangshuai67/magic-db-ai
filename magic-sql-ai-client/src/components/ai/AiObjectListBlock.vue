<template>
  <section class="ai-object-list-block" :aria-label="block.title || '数据库对象'">
    <header class="object-list-header">
      <div>
        <h4>{{ block.title || '数据库对象' }}</h4>
        <span class="object-count">{{ countLabel }}</span>
      </div>
      <button class="ai-btn-ghost object-refresh" type="button" :disabled="busy" @click="emit('refresh')">
        {{ busy ? '刷新中…' : '刷新' }}
      </button>
    </header>

    <label class="object-search">
      <span class="sr-only">搜索数据库对象</span>
      <input v-model="query" type="search" placeholder="搜索名称、类型或作用域" />
    </label>

    <div v-if="filteredItems.length" class="object-items">
      <article v-for="entry in filteredItems" :key="entry.key" class="object-item">
        <div class="object-summary">
          <div class="object-name-row">
            <strong class="object-name">{{ entry.item.name }}</strong>
            <span class="object-type">{{ entry.item.objectType }}</span>
            <span v-if="entry.item.status" class="object-status">{{ entry.item.status }}</span>
          </div>
          <div v-if="entry.scope" class="object-scope" :title="entry.qualifiedName">{{ entry.scope }}</div>
          <p v-if="entry.item.description" class="object-description">{{ entry.item.description }}</p>
        </div>
        <div class="object-actions">
          <button type="button" @click="emit('open-object', entry.payload)">打开</button>
          <button type="button" @click="emit('open-structure', entry.payload)">结构</button>
          <button type="button" @click="emit('generate-select', entry.payload)">生成 SELECT</button>
          <button type="button" @click="emit('copy-qualified-name', entry.payload)">复制限定名</button>
        </div>
      </article>
    </div>
    <div v-else class="object-empty">{{ query.trim() ? '没有匹配的对象' : '暂无数据库对象' }}</div>

    <footer v-if="block.truncated" class="object-truncated">仅展示部分对象，可刷新获取最新范围。</footer>
  </section>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import type { AiObjectListBlock, AiObjectListItem } from '../../lib/ai/aiResponse'

interface AiObjectListActionPayload {
  blockId?: string
  item: AiObjectListItem
  qualifiedName: string
}

const props = withDefaults(defineProps<{
  block: AiObjectListBlock
  busy?: boolean
}>(), {
  busy: false
})

const emit = defineEmits<{
  refresh: []
  'open-object': [payload: AiObjectListActionPayload]
  'open-structure': [payload: AiObjectListActionPayload]
  'generate-select': [payload: AiObjectListActionPayload]
  'copy-qualified-name': [payload: AiObjectListActionPayload]
}>()

const query = ref('')

function qualifiedName(item: AiObjectListItem): string {
  return [item.database, item.schema, item.name].filter(Boolean).join('.')
}

function scopeName(item: AiObjectListItem): string {
  return [item.database, item.schema].filter(Boolean).join(' / ')
}

const filteredItems = computed(() => {
  const needle = query.value.trim().toLocaleLowerCase()
  return props.block.items
    .map((item, index) => {
      const qualified = qualifiedName(item)
      return {
        item,
        qualifiedName: qualified,
        scope: scopeName(item),
        key: `${qualified}:${item.objectType}:${index}`,
        payload: {
          blockId: props.block.id,
          item,
          qualifiedName: qualified
        } satisfies AiObjectListActionPayload
      }
    })
    .filter(entry => {
      if (!needle) return true
      return [
        entry.item.name,
        entry.item.objectType,
        entry.item.database,
        entry.item.schema,
        entry.item.description,
        entry.item.status,
        entry.qualifiedName
      ].some(value => value?.toLocaleLowerCase().includes(needle))
    })
})

const countLabel = computed(() => {
  const shown = filteredItems.value.length
  const available = props.block.items.length
  const total = Math.max(props.block.total ?? available, available)
  if (query.value.trim()) return `${shown} / ${available} 项（共 ${total} 项）`
  return `${available} 项${total !== available ? `（共 ${total} 项）` : ''}`
})
</script>

<style scoped>
.ai-object-list-block {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.object-list-header,
.object-list-header > div,
.object-name-row,
.object-actions {
  display: flex;
  align-items: center;
}

.object-list-header {
  justify-content: space-between;
  gap: 12px;
}

.object-list-header > div,
.object-name-row {
  gap: 8px;
  min-width: 0;
}

.object-list-header h4 {
  margin: 0;
  color: var(--text-primary);
  font-size: 13px;
}

.object-count,
.object-scope,
.object-description,
.object-truncated {
  color: var(--text-secondary);
  font-size: 11px;
}

.object-search input {
  width: 100%;
  box-sizing: border-box;
  padding: 7px 10px;
  border: 1px solid var(--border-color);
  border-radius: 7px;
  outline: none;
  background: var(--bg-panel);
  color: var(--text-primary);
}

.object-search input:focus {
  border-color: var(--ai-border-active);
}

.object-items {
  display: flex;
  flex-direction: column;
  gap: 6px;
  max-height: 360px;
  overflow: auto;
}

.object-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 9px 10px;
  border: 1px solid var(--border-color);
  border-radius: 8px;
  background: var(--bg-panel);
}

.object-summary {
  min-width: 0;
}

.object-name {
  overflow: hidden;
  color: var(--text-primary);
  font-size: 12px;
  text-overflow: ellipsis;
}

.object-type,
.object-status {
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--ai-surface);
  color: var(--ai-primary);
  font-size: 10px;
}

.object-scope {
  margin-top: 3px;
}

.object-description {
  margin: 4px 0 0;
}

.object-actions {
  flex: 0 0 auto;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 4px;
}

.object-actions button {
  padding: 4px 7px;
  border: 1px solid transparent;
  border-radius: 5px;
  background: transparent;
  color: var(--text-secondary);
  font-size: 11px;
  cursor: pointer;
}

.object-actions button:hover {
  border-color: var(--ai-border);
  background: var(--ai-surface);
  color: var(--ai-primary);
}

.object-empty,
.object-truncated {
  padding: 12px;
  text-align: center;
}

.object-truncated {
  padding: 3px 0 0;
}

.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}

@media (max-width: 760px) {
  .object-item {
    align-items: flex-start;
    flex-direction: column;
  }

  .object-actions {
    justify-content: flex-start;
  }
}
</style>
