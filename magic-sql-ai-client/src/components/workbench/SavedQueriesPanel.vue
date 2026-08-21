<template>
  <aside v-show="visible" class="saved-queries-panel" :style="{ width: `${width}px` }">
    <div class="saved-queries-resizer" @mousedown="emit('resize', $event)" />

    <header class="saved-queries-header">
      <div class="saved-queries-title">
        <DIcon name="sql" :size="16" />
        <span>{{ translateOr('workbench.sqlFilesTitle', 'SQL 文件') }}</span>
      </div>
      <div class="saved-queries-actions">
        <button type="button" class="saved-query-icon-btn" data-testid="local-root-add" :title="translateOr('workbench.sqlFilesAddLocalRoot', '添加本地目录')" @click="emit('add-local-root')">
          <DIcon name="folder_add" :size="14" />
        </button>
        <button type="button" class="saved-query-icon-btn" data-testid="saved-query-refresh" :title="translateOr('workbench.sqlFilesRefreshAll', '全部刷新')" @click="emit('refresh-all')">
          <DIcon name="refresh" :size="14" />
        </button>
        <button type="button" class="saved-query-icon-btn is-primary" data-testid="saved-query-new" :title="translateOr('workbench.sqlFilesNew', '新建查询')" @click="emit('new-query')">
          <el-icon :size="14"><Plus /></el-icon>
        </button>
        <button type="button" class="saved-query-icon-btn" data-testid="saved-query-close" :title="translateOr('workbench.sqlFilesClose', '关闭')" @click="emit('close')">
          <DIcon name="close" :size="14" />
        </button>
      </div>
    </header>

    <div class="saved-queries-search">
      <el-input v-model="searchText" clearable size="small" :placeholder="translateOr('workbench.sqlFilesSearch', '搜索已保存 SQL、本地文件或路径')">
        <template #prefix><el-icon><Search /></el-icon></template>
      </el-input>
    </div>

    <div class="saved-queries-list">
      <section class="sql-file-group" data-testid="saved-query-group">
        <button type="button" class="sql-file-group-header" @click="savedGroupCollapsed = !savedGroupCollapsed">
          <el-icon><component :is="savedGroupCollapsed ? ArrowRight : ArrowDown" /></el-icon>
          <DIcon name="sql" :size="14" />
          <span>{{ translateOr('workbench.sqlFilesSavedGroup', '已保存 SQL') }}</span>
          <span class="sql-file-group-count">{{ filteredQueries.length }}</span>
        </button>
        <div v-show="!savedGroupCollapsed" class="sql-file-group-content">
          <div
            v-for="query in filteredQueries"
            :key="query.id"
            class="saved-query-row"
            role="button"
            tabindex="0"
            @click="emit('open-saved-query', query)"
            @keydown.enter="emit('open-saved-query', query)"
          >
            <DIcon name="sql" :size="14" class="sql-file-row-icon" />
            <div class="saved-query-main">
              <span class="saved-query-name" :title="query.name">{{ query.name }}</span>
              <span class="saved-query-context" :title="contextLabel(query)">{{ contextLabel(query) }}</span>
            </div>
            <div class="sql-file-row-actions">
              <button type="button" class="saved-query-more" :title="translateOr('workbench.sqlFilesPreview', '预览')" @click.stop="emit('preview-saved-query', query)">
                <el-icon><View /></el-icon>
              </button>
              <button type="button" class="saved-query-more" :title="translateOr('workbench.sqlFilesOpenInEditor', '在 SQL 窗口打开')" @click.stop="emit('open-saved-query', query)">
                <el-icon><Position /></el-icon>
              </button>
              <el-dropdown trigger="click" placement="bottom-end" @command="handleSavedCommand($event, query)">
                <button type="button" class="saved-query-more" :aria-label="translateOr('workbench.sqlFilesMore', '更多操作')" @click.stop>
                  <el-icon><MoreFilled /></el-icon>
                </button>
                <template #dropdown>
                  <el-dropdown-menu>
                    <el-dropdown-item command="rename"><DIcon name="edit" :size="14" /><span>{{ translateOr('workbench.sqlFilesRename', '重命名') }}</span></el-dropdown-item>
                    <el-dropdown-item command="delete" divided><DIcon name="delete" :size="14" /><span>{{ translateOr('workbench.sqlFilesDelete', '删除') }}</span></el-dropdown-item>
                  </el-dropdown-menu>
                </template>
              </el-dropdown>
            </div>
          </div>
          <div v-if="!filteredQueries.length && !searchText.trim()" class="sql-file-group-empty">
            {{ translateOr('workbench.sqlFilesSavedEmpty', '暂无已保存 SQL') }}
          </div>
        </div>
      </section>

      <section v-for="root in filteredLocalRoots" :key="root.rootPath" class="sql-file-group local-sql-root" :data-root-path="root.rootPath">
        <div class="local-root-header">
          <button type="button" class="sql-file-group-header local-root-toggle" @click="toggleRoot(root.rootPath)">
            <el-icon><component :is="isRootCollapsed(root.rootPath) ? ArrowRight : ArrowDown" /></el-icon>
            <el-icon><Folder /></el-icon>
            <span class="local-root-name">{{ root.name }}</span>
          </button>
          <div class="local-root-actions">
            <button type="button" class="saved-query-more" :title="translateOr('workbench.sqlFilesRefreshRoot', '刷新目录')" @click="emit('refresh-local-root', root)"><DIcon name="refresh" :size="13" /></button>
            <button type="button" class="saved-query-more" :title="translateOr('workbench.sqlFilesRemoveRoot', '移除目录')" @click="emit('remove-local-root', root)"><DIcon name="close" :size="13" /></button>
          </div>
        </div>
        <div class="local-root-path" :title="root.rootPath">{{ root.rootPath }}</div>
        <div v-if="root.error" class="local-root-error" :title="root.error">{{ root.error }}</div>
        <div v-show="!isRootCollapsed(root.rootPath)" class="sql-file-group-content local-file-tree">
          <div v-for="item in flattenedEntries(root)" :key="`${root.rootPath}:${item.entry.relativePath}`" class="local-file-row" :class="{ 'is-directory': item.entry.kind === 'directory' }" :style="{ paddingLeft: `${10 + item.depth * 16}px` }">
            <button v-if="item.entry.kind === 'directory'" type="button" class="local-directory-main" @click="toggleDirectory(root.rootPath, item.entry.relativePath)">
              <el-icon><component :is="isDirectoryCollapsed(root.rootPath, item.entry.relativePath) ? ArrowRight : ArrowDown" /></el-icon>
              <el-icon><Folder /></el-icon>
              <span :title="item.entry.relativePath">{{ item.entry.name }}</span>
            </button>
            <template v-else>
              <DIcon name="sql" :size="14" class="sql-file-row-icon" />
              <button type="button" class="local-file-main" :title="item.entry.relativePath" @click="emit('open-local-file', root, item.entry)">
                <span class="saved-query-name">{{ item.entry.name }}</span>
                <span class="saved-query-context">{{ item.entry.relativePath }}</span>
              </button>
              <span class="local-file-size">{{ formatFileSize(item.entry.size) }}</span>
              <div class="sql-file-row-actions">
                <button type="button" class="saved-query-more" :title="translateOr('workbench.sqlFilesPreview', '预览')" @click="emit('preview-local-file', root, item.entry)"><el-icon><View /></el-icon></button>
                <button type="button" class="saved-query-more" :title="translateOr('workbench.sqlFilesOpenInEditor', '在 SQL 窗口打开')" @click="emit('open-local-file', root, item.entry)"><el-icon><Position /></el-icon></button>
              </div>
            </template>
          </div>
          <div v-if="!root.error && !flattenedEntries(root).length && !searchText.trim()" class="sql-file-group-empty">
            {{ translateOr('workbench.sqlFilesLocalEmpty', '目录中暂无 SQL 文件') }}
          </div>
        </div>
      </section>

      <div v-if="searchText.trim() && !hasSearchResults" class="saved-queries-empty">
        <DIcon name="sql" :size="32" />
        <span>{{ translateOr('workbench.sqlFilesNoResults', '未找到匹配的 SQL 文件') }}</span>
      </div>
      <div v-else-if="!searchText.trim() && !queries.length && !localRoots.length" class="saved-queries-empty">
        <DIcon name="sql" :size="32" />
        <span>{{ translateOr('workbench.sqlFilesEmpty', '暂无 SQL 文件') }}</span>
      </div>
    </div>
  </aside>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { ArrowDown, ArrowRight, Folder, MoreFilled, Plus, Position, Search, View } from '@element-plus/icons-vue'
import DIcon from '../DIcon.vue'
import { translateOr } from '../../utils/i18nText'
import { formatFileSize, type LocalSqlEntry, type LocalSqlRoot } from '../../utils/localSqlFiles'
import type { SavedQuery } from '../../utils/workbenchHelpers'

interface SavedQueryConnection {
  id: number
  name: string
}

interface FlattenedLocalEntry {
  entry: LocalSqlEntry
  depth: number
}

const props = defineProps<{
  visible: boolean
  width: number
  queries: SavedQuery[]
  connections: SavedQueryConnection[]
  localRoots: LocalSqlRoot[]
}>()

const emit = defineEmits<{
  resize: [event: MouseEvent]
  close: []
  'new-query': []
  'add-local-root': []
  'refresh-all': []
  'refresh-local-root': [root: LocalSqlRoot]
  'remove-local-root': [root: LocalSqlRoot]
  'preview-saved-query': [query: SavedQuery]
  'open-saved-query': [query: SavedQuery]
  'preview-local-file': [root: LocalSqlRoot, entry: LocalSqlEntry]
  'open-local-file': [root: LocalSqlRoot, entry: LocalSqlEntry]
  'rename-saved-query': [query: SavedQuery]
  'delete-saved-query': [query: SavedQuery]
}>()

const searchText = ref('')
const savedGroupCollapsed = ref(false)
const collapsedRoots = ref<Record<string, boolean>>({})
const collapsedDirectories = ref<Record<string, boolean>>({})
const connectionNames = computed(() => new Map(props.connections.map(connection => [connection.id, connection.name])))
const keyword = computed(() => searchText.value.trim().toLocaleLowerCase())

const filteredQueries = computed(() => [...props.queries]
  .filter(query => !keyword.value || [
    query.name,
    query.sql,
    connectionNames.value.get(query.connectionId),
    query.database,
    query.schemaName,
  ].some(value => String(value || '').toLocaleLowerCase().includes(keyword.value)))
  .sort((a, b) => b.updatedAt - a.updatedAt))

const filteredLocalRoots = computed(() => props.localRoots.filter(root => {
  if (!keyword.value) return true
  return root.name.toLocaleLowerCase().includes(keyword.value) ||
    root.rootPath.toLocaleLowerCase().includes(keyword.value) ||
    filterEntries(root.entries, keyword.value).length > 0
}))

const hasSearchResults = computed(() => filteredQueries.value.length > 0 || filteredLocalRoots.value.some(root => flattenedEntries(root).some(item => item.entry.kind === 'file')))

function contextLabel(query: SavedQuery): string {
  return [connectionNames.value.get(query.connectionId), query.database, query.schemaName].filter(Boolean).join(' / ')
}

function handleSavedCommand(command: string, query: SavedQuery) {
  if (command === 'rename') emit('rename-saved-query', query)
  if (command === 'delete') emit('delete-saved-query', query)
}

function isRootCollapsed(rootPath: string): boolean {
  return Boolean(collapsedRoots.value[rootPath]) && !keyword.value
}

function toggleRoot(rootPath: string) {
  collapsedRoots.value = { ...collapsedRoots.value, [rootPath]: !collapsedRoots.value[rootPath] }
}

function directoryKey(rootPath: string, relativePath: string): string {
  return `${rootPath}\n${relativePath}`
}

function isDirectoryCollapsed(rootPath: string, relativePath: string): boolean {
  return Boolean(collapsedDirectories.value[directoryKey(rootPath, relativePath)]) && !keyword.value
}

function toggleDirectory(rootPath: string, relativePath: string) {
  const key = directoryKey(rootPath, relativePath)
  collapsedDirectories.value = { ...collapsedDirectories.value, [key]: !collapsedDirectories.value[key] }
}

function flattenedEntries(root: LocalSqlRoot): FlattenedLocalEntry[] {
  const entries = keyword.value ? filterEntries(root.entries, keyword.value) : root.entries
  const flattened: FlattenedLocalEntry[] = []
  const walk = (nodes: LocalSqlEntry[], depth: number) => {
    for (const entry of nodes) {
      flattened.push({ entry, depth })
      if (entry.kind === 'directory' && entry.children?.length && !isDirectoryCollapsed(root.rootPath, entry.relativePath)) {
        walk(entry.children, depth + 1)
      }
    }
  }
  walk(entries, 0)
  return flattened
}

function filterEntries(entries: LocalSqlEntry[], search: string): LocalSqlEntry[] {
  return entries.flatMap(entry => {
    if (entry.kind === 'file') {
      return entry.name.toLocaleLowerCase().includes(search) || entry.relativePath.toLocaleLowerCase().includes(search)
        ? [entry]
        : []
    }
    const children = filterEntries(entry.children || [], search)
    const matchesSelf = entry.name.toLocaleLowerCase().includes(search) || entry.relativePath.toLocaleLowerCase().includes(search)
    if (!matchesSelf && !children.length) return []
    return [{ ...entry, children: matchesSelf ? entry.children : children }]
  })
}
</script>

<style scoped>
.saved-queries-panel {
  position: relative;
  display: flex;
  flex: 0 0 auto;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  box-sizing: border-box;
  overflow: hidden;
  border: 0;
  border-left: 1px solid var(--border-color, #e5e7eb);
  border-radius: 0;
  background: var(--bg-panel, #fff);
  box-shadow: none;
}

.saved-queries-resizer {
  position: absolute;
  top: 0;
  bottom: 0;
  left: 0;
  z-index: 10;
  width: 8px;
  cursor: ew-resize;
}

.saved-queries-header,
.local-root-header,
.saved-queries-title,
.saved-queries-actions,
.sql-file-group-header,
.local-root-actions,
.saved-query-row,
.local-file-row,
.local-directory-main,
.sql-file-row-actions {
  display: flex;
  align-items: center;
}

.saved-queries-header {
  flex-shrink: 0;
  justify-content: space-between;
  padding: 8px 10px;
  border-bottom: 1px solid var(--border-color, #e5e7eb);
  background: var(--bg-elevated, #f9fafb);
}

.saved-queries-title {
  gap: 6px;
  color: var(--text-primary, #111827);
  font-size: 13px;
  font-weight: 600;
}

.saved-queries-actions {
  gap: 2px;
}

.saved-query-icon-btn,
.saved-query-more,
.sql-file-group-header,
.local-directory-main,
.local-file-main {
  border: 1px solid transparent;
  background: transparent;
  color: var(--text-muted, #6b7280);
  cursor: pointer;
}

.saved-query-icon-btn,
.saved-query-more {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  padding: 0;
}

.saved-query-icon-btn:hover,
.saved-query-more:hover {
  border-color: var(--border-color, #e5e7eb);
  background: var(--bg-hover, #f3f4f6);
  color: var(--text-primary, #111827);
}

.saved-query-icon-btn.is-primary {
  border-color: color-mix(in srgb, var(--accent, #3b82f6) 42%, transparent);
  background: color-mix(in srgb, var(--accent, #3b82f6) 12%, var(--bg-elevated, #f9fafb));
  color: var(--accent-strong, #2563eb);
}

.saved-queries-search {
  flex-shrink: 0;
  padding: 8px 10px;
  border-bottom: 1px solid var(--border-color, #e5e7eb);
}

.saved-queries-list {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding-bottom: 8px;
}

.sql-file-group {
  border-bottom: 1px solid var(--border-color, #e5e7eb);
}

.sql-file-group-header {
  min-width: 0;
  gap: 5px;
  width: 100%;
  padding: 7px 9px;
  color: var(--text-primary, #111827);
  font-size: 12px;
  font-weight: 600;
  text-align: left;
}

.sql-file-group-header:hover {
  background: var(--bg-hover, #f3f4f6);
}

.sql-file-group-count {
  margin-left: auto;
  color: var(--text-muted, #6b7280);
  font-size: 11px;
  font-weight: 400;
}

.local-root-header {
  min-width: 0;
}

.local-root-toggle {
  flex: 1;
}

.local-root-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.local-root-actions {
  flex-shrink: 0;
  padding-right: 5px;
}

.local-root-path,
.local-root-error {
  overflow: hidden;
  padding: 0 10px 6px 29px;
  color: var(--text-muted, #6b7280);
  font-size: 10px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.local-root-error {
  color: var(--danger, #dc2626);
}

.saved-query-row,
.local-file-row {
  min-width: 0;
  gap: 7px;
  padding: 6px 7px 6px 12px;
  color: var(--text-primary, #111827);
  outline: none;
}

.saved-query-row {
  cursor: pointer;
}

.saved-query-row:hover,
.saved-query-row:focus-visible,
.local-file-row:hover {
  background: var(--bg-hover, #f3f4f6);
}

.saved-query-main,
.local-file-main {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.local-file-main {
  padding: 0;
  text-align: left;
}

.saved-query-name,
.saved-query-context {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.saved-query-name {
  color: var(--text-primary, #111827);
  font-size: 12px;
  font-weight: 500;
}

.saved-query-context,
.local-file-size {
  color: var(--text-muted, #6b7280);
  font-size: 10px;
}

.sql-file-row-icon,
.local-file-size {
  flex-shrink: 0;
}

.sql-file-row-actions {
  flex-shrink: 0;
  opacity: 0;
}

.saved-query-row:hover .sql-file-row-actions,
.local-file-row:hover .sql-file-row-actions,
.saved-query-more:focus-visible {
  opacity: 1;
}

.local-directory-main {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 5px;
  padding: 0;
  color: var(--text-primary, #111827);
  font-size: 12px;
}

.local-directory-main span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.sql-file-group-empty {
  padding: 8px 12px 10px 29px;
  color: var(--text-muted, #6b7280);
  font-size: 11px;
}

.saved-queries-empty {
  display: flex;
  min-height: 180px;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  color: var(--text-muted, #6b7280);
  font-size: 12px;
}
</style>
