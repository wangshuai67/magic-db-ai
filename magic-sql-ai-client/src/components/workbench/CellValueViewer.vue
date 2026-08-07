<template>
  <el-dialog
    :model-value="modelValue"
    class="cell-value-viewer-dialog"
    width="min(920px, 92vw)"
    top="6vh"
    append-to-body
    destroy-on-close
    @update:model-value="(v: boolean) => emit('update:modelValue', v)"
  >
    <template #header>
      <div class="cv-header">
        <div class="cv-title">{{ title }}</div>
        <div class="cv-subtitle">
          <span v-if="rowIndex >= 0">第 {{ rowIndex + 1 }} 行</span>
          <span v-if="columnTitle">{{ columnTitle }}</span>
          <span>{{ rawText.length.toLocaleString('zh-CN') }} 字符</span>
        </div>
      </div>
    </template>

    <div class="cv-toolbar">
      <el-radio-group v-if="isJsonLike" v-model="activeMode" size="small">
        <el-radio-button label="raw">原始</el-radio-button>
        <el-radio-button label="formatted">格式化 JSON</el-radio-button>
      </el-radio-group>
      <span v-else class="cv-mode-label">原始文本</span>

      <div class="cv-actions">
        <el-button v-if="editable && !editing" size="small" text :icon="Edit" @click="startEdit">
          编辑
        </el-button>
        <el-button size="small" text :icon="CopyDocument" @click="copyText(displayText)">
          复制当前视图
        </el-button>
        <el-button v-if="isJsonLike && activeMode === 'formatted'" size="small" text :icon="Document" @click="copyText(rawText)">
          复制原始值
        </el-button>
      </div>
    </div>

    <el-input
      v-if="editing"
      v-model="draftText"
      class="cv-editor"
      type="textarea"
      :autosize="false"
      resize="none"
      autofocus
    />
    <div
      v-else-if="activeMode === 'formatted' && isJsonLike"
      class="cv-content json-highlighted"
      v-html="highlightedJson"
    />
    <pre v-else class="cv-content">{{ displayText }}</pre>

    <template #footer>
      <template v-if="editing">
        <el-button @click="cancelEdit">取消</el-button>
        <el-button type="primary" :disabled="!hasDraftChanged" @click="saveEdit">保存修改</el-button>
      </template>
      <el-button v-else @click="emit('update:modelValue', false)">关闭</el-button>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { CopyDocument, Document, Edit } from '@element-plus/icons-vue'
import { ElMessage } from 'element-plus'
import Prism from 'prismjs'
import 'prismjs/components/prism-json'
import 'prismjs/themes/prism-tomorrow.css'

type CellValueViewMode = 'raw' | 'formatted'

const props = withDefaults(defineProps<{
  modelValue: boolean
  value: unknown
  columnLabel?: string
  columnProp?: string
  rowIndex?: number
  initialMode?: CellValueViewMode
  title?: string
  editable?: boolean
}>(), {
  columnLabel: '',
  columnProp: '',
  rowIndex: -1,
  initialMode: 'raw',
  title: '查看单元格内容',
  editable: false
})

const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void
  (e: 'save', value: string): void
}>()

const activeMode = ref<CellValueViewMode>('raw')
const editing = ref(false)
const draftText = ref('')

function toDisplayText(value: unknown): string {
  if (value === null) return 'NULL'
  if (value === undefined) return 'undefined'
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') return String(value)
  if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer) return '[BLOB]'
  try {
    return JSON.stringify(value, null, 2)
  } catch {
    return String(value)
  }
}

function parseJsonText(text: string): { ok: true; value: unknown } | { ok: false } {
  const trimmed = text.trim()
  if (!trimmed || !/^[{[]/.test(trimmed)) return { ok: false }
  try {
    return { ok: true, value: JSON.parse(trimmed) }
  } catch {
    return { ok: false }
  }
}

const rawText = computed(() => toDisplayText(props.value))
const parsedJson = computed(() => parseJsonText(rawText.value))
const isJsonLike = computed(() => parsedJson.value.ok)
const formattedText = computed(() => {
  if (!parsedJson.value.ok) return rawText.value
  return JSON.stringify(parsedJson.value.value, null, 2)
})
const displayText = computed(() => activeMode.value === 'formatted' && isJsonLike.value ? formattedText.value : rawText.value)
const columnTitle = computed(() => props.columnLabel || props.columnProp)
const hasDraftChanged = computed(() => draftText.value !== rawText.value)

const highlightedJson = computed(() => {
  if (activeMode.value !== 'formatted' || !isJsonLike.value) return ''
  const text = formattedText.value
  // 限制大 JSON 的高亮渲染，避免性能问题
  if (text.length > 100_000) {
    return text // 超过 100KB 不高亮，返回纯文本
  }
  try {
    return Prism.highlight(text, Prism.languages.json, 'json')
  } catch {
    return text // 高亮失败时降级为纯文本
  }
})

watch(
  () => [props.modelValue, props.initialMode, isJsonLike.value] as const,
  ([visible, mode, canFormat]) => {
    if (!visible) return
    activeMode.value = mode === 'formatted' && canFormat ? 'formatted' : 'raw'
    editing.value = false
    draftText.value = rawText.value
  },
  { immediate: true }
)

function startEdit() {
  if (!props.editable) return
  editing.value = true
  activeMode.value = 'raw'
  draftText.value = rawText.value
}

function cancelEdit() {
  editing.value = false
  draftText.value = rawText.value
}

function saveEdit() {
  if (!props.editable || !hasDraftChanged.value) return
  emit('save', draftText.value)
  editing.value = false
}

function copyText(text: string) {
  navigator.clipboard?.writeText(text).then(
    () => ElMessage.success(`已复制：${text.length > 28 ? text.slice(0, 26) + '...' : text}`),
    () => ElMessage.error('复制失败')
  )
}
</script>

<style scoped>
.cv-header {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.cv-title {
  font-size: 15px;
  font-weight: 600;
  color: var(--text-primary);
}
.cv-subtitle {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  font-size: 12px;
  color: var(--text-secondary);
}
.cv-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 10px;
}
.cv-mode-label {
  font-size: 12px;
  color: var(--text-secondary);
}
.cv-actions {
  display: flex;
  align-items: center;
  gap: 6px;
}
.cv-editor :deep(.el-textarea__inner) {
  height: min(62vh, 620px);
  min-height: 240px !important;
  padding: 12px;
  border-color: var(--border-color);
  background: var(--bg-elevated);
  color: var(--text-primary);
  font-family: ui-monospace, 'Cascadia Code', 'Fira Code', Consolas, 'Liberation Mono', monospace;
  font-size: 12px;
  line-height: 1.6;
}
.cv-content {
  max-height: min(62vh, 620px);
  min-height: 240px;
  margin: 0;
  padding: 12px;
  overflow: auto;
  border: 1px solid var(--border-color);
  border-radius: 6px;
  background: var(--bg-elevated);
  color: var(--text-primary);
  font-family: ui-monospace, 'Cascadia Code', 'Fira Code', Consolas, 'Liberation Mono', monospace;
  font-size: 12px;
  line-height: 1.6;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.cv-content.is-json {
  white-space: pre;
}
.cv-content.json-highlighted {
  white-space: pre;
  overflow-wrap: normal;
}

/* JSON 语法高亮颜色 - 适配暗色主题 */
.json-highlighted :deep(.token.property) {
  color: #79b8ff; /* 键名 - 蓝色 */
}
.json-highlighted :deep(.token.string) {
  color: #9ecbff; /* 字符串值 - 浅蓝 */
}
.json-highlighted :deep(.token.number) {
  color: #ffab70; /* 数字 - 橙色 */
}
.json-highlighted :deep(.token.boolean) {
  color: #56b6c2; /* true/false - 青色 */
}
.json-highlighted :deep(.token.null) {
  color: #c678dd; /* null - 紫色 */
}
.json-highlighted :deep(.token.punctuation) {
  color: var(--text-secondary); /* 括号、逗号 */
}
@media (max-width: 640px) {
  .cv-toolbar {
    align-items: flex-start;
    flex-direction: column;
  }
  .cv-actions {
    width: 100%;
    justify-content: flex-start;
  }
}
</style>
