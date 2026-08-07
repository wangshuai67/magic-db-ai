<template>
  <el-dialog
    :model-value="visible"
    @update:model-value="$emit('update:visible', $event)"
    width="780px"
    destroy-on-close
    :close-on-click-modal="false"
    class="snippet-insert-dialog"
  >
    <template #header>
      <div class="si-header">
        <span class="si-title">插入代码片段</span>
        <el-input
          v-model="keyword"
          placeholder="搜索片段名称或内容..."
          prefix-icon="Search"
          clearable
          size="default"
          class="si-search"
        />
      </div>
    </template>

    <div class="si-body">
      <!-- Category filter -->
      <div class="si-categories">
        <span
          class="si-cat-item"
          :class="{ active: activeCategory === '' }"
          @click="activeCategory = ''"
        >全部</span>
        <span
          v-for="cat in categories"
          :key="cat"
          class="si-cat-item"
          :class="{ active: activeCategory === cat }"
          @click="activeCategory = cat"
        >{{ cat }}</span>
      </div>

      <!-- Main content: list + preview -->
      <div class="si-content">
        <div class="si-list">
          <div v-if="filteredSnippets.length === 0" class="si-empty">
            <el-empty description="无匹配片段" :image-size="60" />
          </div>
          <div
            v-for="s in filteredSnippets"
            :key="s.id"
            class="si-item"
            :class="{ active: selectedId === s.id }"
            @click="selectedId = s.id!"
            @dblclick="doInsert(s)"
          >
            <div class="si-item-name">{{ s.title }}</div>
            <div class="si-item-meta">
              <span v-if="s.category" class="si-item-cat">{{ s.category }}</span>
              <span class="si-item-preview">{{ firstLine(s.content) }}</span>
            </div>
          </div>
        </div>
        <div class="si-preview">
          <div v-if="!selectedSnippet" class="si-preview-empty">
            选择片段查看内容
          </div>
          <template v-else>
            <div class="si-preview-title">{{ selectedSnippet.title }}</div>
            <pre class="si-preview-code"><code>{{ selectedSnippet.content }}</code></pre>
            <div v-if="selectedSnippet.tags" class="si-preview-tags">
              <el-tag v-for="tag in selectedSnippet.tags.split(',')" :key="tag" size="small" type="info" class="si-tag">
                {{ tag.trim() }}
              </el-tag>
            </div>
          </template>
        </div>
      </div>
    </div>

    <template #footer>
      <div class="dlg-footer">
        <div></div>
        <div class="dlg-footer-right">
          <el-button class="dlg-btn" @click="$emit('update:visible', false)">取消</el-button>
          <el-button type="primary" class="dlg-btn" :disabled="!selectedSnippet" @click="doInsert(selectedSnippet!)">插入</el-button>
        </div>
      </div>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { ref, computed, watch } from 'vue'
import { getSnippets, getSnippetCategories, type SqlSnippet } from '../../api/snippets'

const props = defineProps<{ visible: boolean }>()
const emit = defineEmits<{
  (e: 'update:visible', val: boolean): void
  (e: 'insert', sql: string): void
}>()

const keyword = ref('')
const activeCategory = ref('')
const snippets = ref<SqlSnippet[]>([])
const categories = ref<string[]>([])
const selectedId = ref<number | null>(null)
const loading = ref(false)

const filteredSnippets = computed(() => {
  let list = snippets.value
  if (activeCategory.value) {
    list = list.filter(s => s.category === activeCategory.value)
  }
  if (keyword.value.trim()) {
    const q = keyword.value.trim().toLowerCase()
    list = list.filter(
      s => s.title.toLowerCase().includes(q)
        || s.content.toLowerCase().includes(q)
        || (s.tags || '').toLowerCase().includes(q)
    )
  }
  return list
})

const selectedSnippet = computed(() =>
  selectedId.value != null
    ? snippets.value.find(s => s.id === selectedId.value) ?? null
    : null
)

function firstLine(sql: string) {
  const line = sql.split('\n')[0]
  return line.length > 60 ? line.slice(0, 60) + '...' : line
}

async function loadData() {
  loading.value = true
  try {
    const [sRes, cRes] = await Promise.all([
      getSnippets(),
      getSnippetCategories()
    ])
    snippets.value = (sRes as any)?.data ?? sRes ?? []
    categories.value = (cRes as any)?.data ?? cRes ?? []
  } catch {
    snippets.value = []
    categories.value = []
  } finally {
    loading.value = false
  }
}

function doInsert(s: SqlSnippet) {
  emit('insert', s.content)
  emit('update:visible', false)
}

watch(() => props.visible, (v) => {
  if (v) {
    keyword.value = ''
    activeCategory.value = ''
    selectedId.value = null
    loadData()
  }
})
</script>

<style scoped>
.snippet-insert-dialog :deep(.el-dialog__body) {
  padding: 0;
}

.si-header {
  display: flex;
  align-items: center;
  gap: 16px;
  width: 100%;
}

.si-title {
  font-size: 16px;
  font-weight: 600;
  white-space: nowrap;
}

.si-search {
  flex: 1;
  max-width: 280px;
}

.si-body {
  display: flex;
  flex-direction: column;
  min-height: 400px;
}

/* Category bar */
.si-categories {
  display: flex;
  gap: 4px;
  padding: 8px 20px;
  border-bottom: 1px solid var(--el-border-color-lighter);
  overflow-x: auto;
  flex-shrink: 0;
}

.si-cat-item {
  padding: 4px 12px;
  border-radius: 4px;
  font-size: 13px;
  cursor: pointer;
  white-space: nowrap;
  color: var(--el-text-color-regular);
  background: var(--el-fill-color-light);
  transition: all 0.15s;
}

.si-cat-item:hover {
  color: var(--el-color-primary);
  background: var(--el-color-primary-light-9);
}

.si-cat-item.active {
  color: #fff;
  background: var(--el-color-primary);
}

/* Content: list + preview */
.si-content {
  display: flex;
  flex: 1;
  min-height: 0;
}

.si-list {
  width: 280px;
  border-right: 1px solid var(--el-border-color-lighter);
  overflow-y: auto;
  flex-shrink: 0;
}

.si-empty {
  padding: 40px 0;
}

.si-item {
  padding: 8px 14px;
  cursor: pointer;
  border-bottom: 1px solid var(--el-border-color-extra-light);
  transition: background 0.15s;
}

.si-item:hover {
  background: var(--el-fill-color-light);
}

.si-item.active {
  background: var(--el-color-primary-light-9);
}

.si-item-name {
  font-size: 13px;
  font-weight: 500;
  color: var(--el-text-color-primary);
  margin-bottom: 2px;
}

.si-item-meta {
  display: flex;
  align-items: center;
  gap: 6px;
}

.si-item-cat {
  font-size: 11px;
  color: var(--el-color-primary);
  background: var(--el-color-primary-light-9);
  padding: 1px 6px;
  border-radius: 3px;
  flex-shrink: 0;
}

.si-item-preview {
  font-size: 11px;
  color: var(--el-text-color-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* Preview panel */
.si-preview {
  flex: 1;
  padding: 16px 20px;
  overflow-y: auto;
  min-width: 0;
}

.si-preview-empty {
  display: flex;
  align-items: center;
  justify-content: center;
  height: 100%;
  color: var(--el-text-color-placeholder);
  font-size: 14px;
}

.si-preview-title {
  font-size: 15px;
  font-weight: 600;
  margin-bottom: 12px;
  color: var(--el-text-color-primary);
}

.si-preview-code {
  background: var(--el-fill-color-darker);
  border-radius: 6px;
  padding: 14px 16px;
  overflow-x: auto;
  font-family: var(--font-mono);
  font-size: 13px;
  line-height: 1.6;
  color: var(--el-text-color-primary);
  white-space: pre-wrap;
  word-break: break-all;
  margin: 0;
}

.si-preview-tags {
  margin-top: 12px;
  display: flex;
  gap: 4px;
  flex-wrap: wrap;
}

.si-tag {
  border-radius: 3px;
}
</style>
