<template>
  <transition name="ai-prompt-slide">
    <section v-if="visible" class="ai-prompt-bar" :class="{ 'is-design-mode': props.mode === 'design-table' }">
      <div class="ai-prompt-head">
        <div class="ai-prompt-icon" :class="props.mode === 'design-table' ? 'is-design' : 'is-generate'">
          {{ props.mode === 'design-table' ? '⚡' : '✨' }}
        </div>
        <div class="ai-prompt-title-wrap">
          <div class="ai-prompt-title">{{ modeTitle }}</div>
        </div>
        <button class="ai-icon-btn" type="button" title="关闭" @click="$emit('close')">×</button>
      </div>
      <div class="ai-prompt-input-wrap">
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
      </div>
      <div class="ai-prompt-footer">
        <div class="ai-context-info">
          <span class="ai-context-dbtype">{{ context.dbType || 'SQL' }}</span>
          <span v-if="context.dataSourceName" class="ai-context-sep">·</span>
          <span v-if="context.dataSourceName" class="ai-context-dsname">{{ context.dataSourceName }}</span>
          <span v-if="context.databaseName" class="ai-context-sep">/</span>
          <span v-if="context.databaseName" class="ai-context-dbname">{{ context.databaseName }}</span>
          <span v-if="context.schemaName" class="ai-context-sep">/</span>
          <span v-if="context.schemaName" class="ai-context-schema">{{ context.schemaName }}</span>
        </div>
        <select
          v-if="providerOptions.length"
          v-model="selectedProvider"
          class="ai-provider-select"
          :disabled="loading"
          title="AI 供应商"
        >
          <option v-for="p in providerOptions" :key="p" :value="p">{{ p }}</option>
        </select>
        <button class="ai-btn-primary ai-prompt-submit" type="button" :aria-busy="loading" :disabled="loading || !prompt.trim()" @click="handleGenerate">
          <span>{{ loading ? '生成中…' : '生成' }}</span>
          <kbd v-if="!loading" class="ai-submit-shortcut">Enter</kbd>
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
import { designTableStream, generateSql, generateSqlStream, getProviders, type DesignTableResult } from '../../api/ai'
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
const providerOptions = ref<string[]>([])
const selectedProvider = ref('')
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
const modeTitle = computed(() => {
  if (props.mode === 'design-table') return 'AI 设计表'
  if (promptDataKind.value === 'redis') return 'AI 生成 Redis 命令'
  if (promptDataKind.value === 'mongo') return 'AI 生成 MongoDB 脚本'
  return 'AI 生成 SQL'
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
      loadProviderOptions()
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
    modelProvider: selectedProvider.value || localStorage.getItem('ui.aiDefaultProvider') || undefined,
    temperature: Number.isFinite(rawTemperature) ? rawTemperature : 0.3,
  }
}

async function loadProviderOptions() {
  try {
    const res = await getProviders()
    const data = (res as any)?.data ?? res ?? {}
    const providers = Array.isArray(data.providers) ? data.providers : []
    providerOptions.value = providers
    const stored = localStorage.getItem('ui.aiDefaultProvider') || ''
    const preferred = providers.includes(stored) ? stored : data.defaultProvider
    selectedProvider.value = providers.includes(preferred) ? preferred : (providers[0] || '')
  } catch {
    const stored = localStorage.getItem('ui.aiDefaultProvider') || ''
    providerOptions.value = stored ? [stored] : []
    selectedProvider.value = stored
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
  top: 92px;
  left: 50%;
  width: min(760px, calc(100vw - 48px));
  max-height: min(720px, calc(100vh - 128px));
  overflow: auto;
  overscroll-behavior: contain;
  scrollbar-gutter: stable;
  z-index: 2200;
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px;
  border: 1px solid color-mix(in srgb, var(--ai-border) 78%, var(--border-color));
  border-radius: 8px;
  background:
    radial-gradient(circle at 18% 0, color-mix(in srgb, var(--ai-primary) 12%, transparent), transparent 34%),
    linear-gradient(180deg, color-mix(in srgb, var(--bg-panel) 97%, var(--ai-surface)), var(--bg-panel));
  box-shadow:
    0 18px 46px rgba(15, 23, 42, 0.22),
    0 0 0 1px color-mix(in srgb, var(--ai-primary) 10%, transparent);
  transform: translateX(-50%);
  transition: width var(--ai-transition-panel);
}

/* 设计表模式：结果是数据字典表格 + SQL，需要更大的展示空间 */
.ai-prompt-bar.is-design-mode {
  width: min(960px, calc(100vw - 48px));
  max-height: min(760px, calc(100vh - 112px));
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

.ai-prompt-head {
  display: grid;
  grid-template-columns: 28px 1fr 24px;
  align-items: center;
  gap: 8px;
}

.ai-prompt-icon {
  width: 28px;
  height: 28px;
  border-radius: 6px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: var(--ai-gradient);
  color: #fff;
  font-size: 14px;
  box-shadow: 0 4px 12px color-mix(in srgb, var(--ai-primary) 26%, transparent);
}
.ai-prompt-icon.is-design {
  background: var(--warning-gradient);
}
.ai-prompt-icon.is-generate {
  background: var(--ai-gradient);
}

.ai-prompt-title-wrap {
  min-width: 0;
}

.ai-prompt-title {
  color: var(--text-primary);
  font-size: 13px;
  font-weight: 600;
  line-height: 1.25;
}

.ai-prompt-subtitle {
  display: none;
}

.ai-icon-btn {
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

.ai-prompt-input-wrap {
  position: relative;
  flex: 1;
  min-width: 0;
}

.ai-prompt-input {
  width: 100%;
  min-height: 60px;
  max-height: 140px;
  box-sizing: border-box;
  padding: 8px 10px;
  border: 1px solid var(--border-color);
  border-radius: 6px;
  outline: none;
  background: var(--bg-panel);
  color: var(--text-primary);
  font-size: 13px;
  line-height: 1.5;
  resize: vertical;
}
.ai-prompt-input:focus {
  border-color: var(--ai-border-active);
}

.ai-prompt-input:focus {
  border-color: var(--ai-border-active);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--ai-primary) 12%, transparent);
}

.ai-prompt-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.ai-context-info {
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
  flex: 1;
  font-size: 11px;
  color: var(--text-muted);
}

.ai-provider-select {
  width: 150px;
  height: 28px;
  border: 1px solid var(--border-color);
  border-radius: 6px;
  background: var(--bg-panel);
  color: var(--text-primary);
  font-size: 12px;
  padding: 0 8px;
  outline: none;
}

.ai-provider-select:focus {
  border-color: var(--ai-border-active);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--ai-primary) 12%, transparent);
}

.ai-context-dbtype {
  padding: 1px 6px;
  border-radius: 4px;
  background: color-mix(in srgb, var(--ai-primary) 12%, transparent);
  color: var(--ai-primary);
  font-weight: 600;
  font-size: 10px;
  text-transform: uppercase;
}

.ai-context-sep {
  color: var(--text-muted);
  opacity: 0.5;
}

.ai-context-dsname {
  color: var(--text-primary);
  font-weight: 600;
}

.ai-context-dbname,
.ai-context-schema {
  color: var(--text-secondary);
}

.ai-prompt-submit {
  min-height: 28px;
  min-width: 104px;
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  font-size: 12px;
  padding: 0 10px 0 14px;
  border-radius: 6px;
}

.ai-submit-shortcut {
  min-width: 36px;
  padding: 1px 5px;
  border: 1px solid color-mix(in srgb, currentColor 30%, transparent);
  border-radius: 4px;
  background: color-mix(in srgb, currentColor 10%, transparent);
  color: inherit;
  font: inherit;
  font-size: 10px;
  line-height: 16px;
  text-align: center;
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
  .ai-prompt-bar {
    top: 72px;
    width: calc(100% - 20px);
    max-height: calc(100vh - 92px);
    padding: 12px;
  }

  .ai-prompt-footer {
    align-items: stretch;
    flex-direction: column;
  }

  .ai-provider-select {
    width: 100%;
  }

  .ai-prompt-submit {
    width: 100%;
  }
}
</style>
