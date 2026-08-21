<template>
  <el-dialog
    :model-value="visible"
    class="sql-file-preview-dialog"
    width="min(860px, 88vw)"
    :title="title"
    destroy-on-close
    @update:model-value="emit('update:visible', $event)"
  >
    <div class="sql-file-preview-meta">
      <div v-if="source" class="sql-file-preview-source" :title="source">{{ source }}</div>
      <div v-if="metadata" class="sql-file-preview-details">{{ metadata }}</div>
    </div>

    <div v-if="loading" class="sql-file-preview-state" data-testid="sql-preview-loading">
      {{ translateOr('workbench.sqlFilesPreviewLoading', '正在加载预览…') }}
    </div>
    <div v-else-if="error" class="sql-file-preview-state is-error" data-testid="sql-preview-error">
      {{ error }}
    </div>
    <template v-else>
      <div v-if="truncated" class="sql-file-preview-truncated" data-testid="sql-preview-truncated">
        {{ translateOr('workbench.sqlFilesPreviewTruncated', '文件较大，仅显示前 20 KB。') }}
      </div>
      <pre class="sql-file-preview-code"><code>{{ content }}</code></pre>
    </template>

    <template #footer>
      <el-button @click="emit('update:visible', false)">
        {{ translateOr('common.cancel', '取消') }}
      </el-button>
      <el-button type="primary" :disabled="loading || Boolean(error)" @click="emit('open-in-editor')">
        {{ translateOr('workbench.sqlFilesOpenInEditor', '在 SQL 窗口打开') }}
      </el-button>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { translateOr } from '../../utils/i18nText'
import { formatFileSize } from '../../utils/localSqlFiles'

const props = defineProps<{
  visible: boolean
  title: string
  content: string
  source?: string
  size?: number
  mtimeMs?: number
  truncated?: boolean
  loading?: boolean
  error?: string
}>()

const emit = defineEmits<{
  'update:visible': [visible: boolean]
  'open-in-editor': []
}>()

const metadata = computed(() => {
  const parts: string[] = []
  if (props.size != null) parts.push(formatFileSize(props.size))
  if (props.mtimeMs != null) parts.push(new Date(props.mtimeMs).toLocaleString())
  return parts.join(' · ')
})
</script>

<style scoped>
.sql-file-preview-meta {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin-bottom: 10px;
}

.sql-file-preview-source,
.sql-file-preview-details {
  overflow: hidden;
  color: var(--text-muted, #6b7280);
  font-size: 12px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.sql-file-preview-truncated {
  margin-bottom: 8px;
  padding: 7px 10px;
  border: 1px solid color-mix(in srgb, var(--warning, #f59e0b) 35%, var(--border-color, #e5e7eb));
  background: color-mix(in srgb, var(--warning, #f59e0b) 10%, transparent);
  color: var(--warning, #b45309);
  font-size: 12px;
}

.sql-file-preview-code {
  max-height: 58vh;
  margin: 0;
  padding: 14px;
  overflow: auto;
  border: 1px solid var(--border-color, #e5e7eb);
  background: var(--bg-elevated, #f9fafb);
  color: var(--text-primary, #111827);
  font: 12px/1.6 Consolas, Monaco, monospace;
  white-space: pre;
}

.sql-file-preview-state {
  display: flex;
  min-height: 220px;
  align-items: center;
  justify-content: center;
  color: var(--text-muted, #6b7280);
}

.sql-file-preview-state.is-error {
  color: var(--danger, #dc2626);
}
</style>
