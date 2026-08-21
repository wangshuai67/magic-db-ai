<template>
  <transition name="ai-prompt-slide">
    <section v-if="visible" class="ai-prompt-bar" :class="{ 'is-design-mode': props.mode === 'design-table' && (tableDesignResult || loading || result) }">
      <div class="ai-prompt-controls">
        <textarea
          ref="inputRef"
          v-model="prompt"
          class="ai-prompt-input"
          :placeholder="modePlaceholder"
          :disabled="loading"
          rows="3"
          @keydown.enter.exact.prevent="handleGenerate"
          @keydown.enter.ctrl.prevent="handleGenerate"
          @keydown.esc.prevent="$emit('close')"
        />
        <button class="ai-icon-btn" type="button" title="关闭" aria-label="关闭" @click="$emit('close')">×</button>
        <button class="ai-btn-primary ai-prompt-submit" type="button" :aria-busy="loading" :disabled="loading || !prompt.trim()" @click="handleGenerate">
          {{ loading ? '生成中…' : '生成' }}
        </button>
      </div>
      <div v-if="activeChips.length" class="ai-prompt-chips">
        <button v-for="chip in activeChips" :key="chip" class="ai-chip" type="button" @click="prompt = chip">{{ chip }}</button>
      </div>
      <AiResponseCard
        v-if="props.mode !== 'design-table' && (result || loading)"
        :sql="result"
        :loading="loading"
        @insert="$emit('insert', $event)"
        @append="$emit('append', $event)"
        @new-tab="$emit('newTab', $event)"
        @replace="$emit('replace', $event)"
        @close="clearResult"
      />
      <AiTableDesignCard
        v-if="props.mode === 'design-table' && (tableDesignResult || loading)"
        :result="tableDesignResult"
        :loading="loading"
        :streaming-ddl="result"
        @insert="$emit('insert', $event)"
        @append="$emit('append', $event)"
        @new-tab="$emit('newTab', $event)"
        @replace="$emit('replace', $event)"
        @close="clearResult"
      />
    </section>
  </transition>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { ElMessage } from 'element-plus'
import { designTableStream, generateSql, generateSqlStream, type DesignTableResult } from '../../api/ai'
import AiResponseCard from './AiResponseCard.vue'
import AiTableDesignCard from './AiTableDesignCard.vue'

const props = defineProps<{
  visible: boolean
  mode?: 'generate-sql' | 'design-table'
  context: {
    dataSourceId?: number
    dataSourceName?: string
    databaseName?: string
    schemaName?: string
    dbType?: string
    currentSql?: string
    schemaContext?: string
  }
}>()

defineEmits<{
  close: []
  insert: [sql: string]
  append: [sql: string]
  newTab: [sql: string]
  replace: [sql: string]
}>()

const inputRef = ref<HTMLTextAreaElement>()
const prompt = ref('')
const result = ref('')
const tableDesignResult = ref<DesignTableResult | null>(null)
const loading = ref(false)
let streamCtrl: AbortController | null = null

const chips: string[] = []
const designChips: string[] = []
const promptDataKind = computed<'sql' | 'mongo' | 'redis'>(() => {
  const dbType = String(props.context.dbType || '').toLowerCase()
  if (dbType.includes('redis')) return 'redis'
  if (dbType.includes('mongo')) return 'mongo'
  return 'sql'
})
const activeChips = computed(() => props.mode === 'design-table' ? designChips : chips)
const modePlaceholder = computed(() => {
  if (props.mode === 'design-table') return '描述你的业务实体...'
  if (promptDataKind.value === 'redis') return '描述你要生成的 Redis 命令...'
  if (promptDataKind.value === 'mongo') return '描述你要生成的 MongoDB 脚本...'
  return '描述你要生成的 SQL...'
})
function resetState() {
  stopStream()
  prompt.value = ''
  result.value = ''
  tableDesignResult.value = null
}

watch(
  () => props.visible,
  visible => {
    if (visible) {
      // 每次重新打开都从空白状态开始，避免残留上一次的输入与结果
      resetState()
      nextTick(() => inputRef.value?.focus())
    } else {
      stopStream()
    }
  }
)

// 在可见状态下切换模式（生成 SQL ↔ 设计表）时也清空，避免串台
watch(
  () => props.mode,
  () => {
    if (props.visible) resetState()
  }
)

function stopStream() {
  streamCtrl?.abort()
  streamCtrl = null
  loading.value = false
}

function clearResult() {
  result.value = ''
  tableDesignResult.value = null
}

function aiSettings() {
  const rawTemperature = Number(localStorage.getItem('ui.aiTemperature') ?? '0.3')
  return {
    streaming: localStorage.getItem('ui.aiStreaming') !== 'false',
    modelProvider: localStorage.getItem('ui.aiDefaultProvider') || undefined,
    temperature: Number.isFinite(rawTemperature) ? rawTemperature : 0.3,
  }
}

function handleGenerate() {
  const text = prompt.value.trim()
  if (!text || loading.value) return
  if (!props.context.dataSourceId) {
    ElMessage.warning('请先选择数据源')
    return
  }
  if (props.mode === 'design-table') {
    handleDesignTable(text)
    return
  }

  result.value = ''
  loading.value = true
  const settings = aiSettings()

  const aiRequest = {
    dataSourceId: props.context.dataSourceId,
    databaseName: props.context.databaseName,
    description: text,
    dbType: props.context.dbType,
    schemaContext: props.context.schemaContext,
    modelProvider: settings.modelProvider,
    temperature: settings.temperature
  }

  if (!settings.streaming) {
    generateSql(aiRequest)
      .then(payload => {
        result.value = payload.sql || payload.rawResponse || ''
      })
      .catch(error => {
        ElMessage.error(error?.message || 'AI 生成失败')
      })
      .finally(() => {
        loading.value = false
      })
    return
  }

  streamCtrl = generateSqlStream(aiRequest, {
    onToken: token => {
      result.value += token
    },
    onComplete: payload => {
      // 仅在流式内容为空时用 payload.sql 兜底，避免覆盖正常累积的内容
      if (payload.sql && !result.value.trim()) {
        result.value = payload.sql
      }
      loading.value = false
      streamCtrl = null
    },
    onDone: () => {
      loading.value = false
      streamCtrl = null
    },
    onError: error => {
      loading.value = false
      streamCtrl = null
      ElMessage.error(error || 'AI 生成失败')
    }
  })
}

function handleDesignTable(text: string) {
  tableDesignResult.value = null
  result.value = ''
  loading.value = true

  streamCtrl = designTableStream({
    description: text,
    dbType: props.context.dbType,
    modelProvider: aiSettings().modelProvider
  }, {
    onToken: token => {
      // 流式累积 DDL，供设计表卡片实时展示
      result.value += token
    },
    onComplete: payload => {
      tableDesignResult.value = payload
      loading.value = false
      streamCtrl = null
    },
    onDone: () => {
      loading.value = false
      streamCtrl = null
    },
    onError: error => {
      loading.value = false
      streamCtrl = null
      ElMessage.error(error || 'AI 设计表失败')
    }
  })
}
</script>

<style scoped>
.ai-prompt-bar {
  position: fixed;
  top: 148px;
  left: 50%;
  width: min(560px, calc(100vw - 48px));
  max-height: min(680px, calc(100vh - 180px));
  overflow: auto;
  overscroll-behavior: contain;
  scrollbar-gutter: stable;
  z-index: 2200;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 8px;
  border: 1px solid color-mix(in srgb, var(--ai-border) 62%, var(--border-color));
  border-radius: 10px;
  background: color-mix(in srgb, var(--bg-panel) 98%, var(--ai-surface));
  box-shadow:
    0 14px 36px rgba(15, 23, 42, 0.18),
    0 0 0 1px color-mix(in srgb, var(--ai-primary) 7%, transparent);
  transform: translateX(-50%);
  transition: width var(--ai-transition-panel);
}

/* 设计表结果是数据字典表格 + SQL，生成后需要更大的展示空间 */
.ai-prompt-bar.is-design-mode {
  width: min(960px, calc(100vw - 48px));
  max-height: min(760px, calc(100vh - 180px));
}

.ai-prompt-bar,
.ai-prompt-input {
  scrollbar-color: var(--scrollbar-thumb) transparent;
  scrollbar-width: thin;
}

.ai-prompt-bar::-webkit-scrollbar,
.ai-prompt-input::-webkit-scrollbar {
  width: 10px;
  height: 10px;
}

.ai-prompt-bar::-webkit-scrollbar-track,
.ai-prompt-input::-webkit-scrollbar-track {
  background: transparent;
  border-radius: 999px;
}

.ai-prompt-bar::-webkit-scrollbar-thumb,
.ai-prompt-input::-webkit-scrollbar-thumb {
  background: color-mix(in srgb, var(--scrollbar-thumb) 82%, var(--ai-primary) 18%);
  border: 2px solid transparent;
  border-radius: 999px;
  background-clip: content-box;
}

.ai-prompt-bar::-webkit-scrollbar-thumb:hover,
.ai-prompt-input::-webkit-scrollbar-thumb:hover {
  background: var(--scrollbar-thumb-hover);
  background-clip: content-box;
}

.ai-prompt-controls {
  position: relative;
}

.ai-icon-btn {
  position: absolute;
  top: 8px;
  right: 8px;
  width: 24px;
  height: 24px;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: var(--text-muted);
  font-size: 16px;
  line-height: 1;
  cursor: pointer;
}

.ai-icon-btn:hover {
  border-color: var(--border-color);
  background: var(--bg-elevated);
  color: var(--text-primary);
}

.ai-prompt-input {
  display: block;
  width: 100%;
  min-height: 96px;
  max-height: 180px;
  box-sizing: border-box;
  padding: 12px 40px 42px 12px;
  border: 1px solid var(--border-color);
  border-radius: 8px;
  outline: none;
  background: var(--bg-panel);
  color: var(--text-primary);
  font-size: 13px;
  line-height: 1.5;
  resize: none;
}

.ai-prompt-input:focus {
  border-color: var(--ai-border-active);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--ai-primary) 10%, transparent);
}

.ai-prompt-submit {
  position: absolute;
  right: 8px;
  bottom: 8px;
  min-height: 30px;
  min-width: 64px;
  font-size: 12px;
  padding: 0 14px;
  border-radius: 6px;
}

.ai-prompt-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.ai-prompt-slide-enter-active,
.ai-prompt-slide-leave-active {
  transition: opacity var(--ai-transition-panel), transform var(--ai-transition-panel);
}

.ai-prompt-slide-enter-from,
.ai-prompt-slide-leave-to {
  opacity: 0;
  transform: translate(-50%, -10px);
}

@media (max-width: 720px) {
  .ai-prompt-bar,
  .ai-prompt-bar.is-design-mode {
    top: 72px;
    width: calc(100% - 20px);
    max-height: calc(100vh - 92px);
    padding: 8px;
  }
}
</style>
