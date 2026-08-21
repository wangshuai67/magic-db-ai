<template>
  <div class="vector-tab">
    <header class="vector-header">
      <div class="vector-title">
        <h2>{{ collectionName }}</h2>
        <p>
          {{ productName }} · Collection
          <el-tag v-if="dimensionBadge" size="small" effect="plain" class="vector-dim-badge">{{ dimensionBadge }}</el-tag>
        </p>
      </div>
      <div class="vector-actions">
        <el-radio-group v-model="operationMode" size="small" @change="onModeChange">
          <el-radio-button value="browse">{{ translateOr('vector.mode.browse', '浏览') }}</el-radio-button>
          <el-radio-button value="search">{{ translateOr('vector.mode.search', '搜索') }}</el-radio-button>
        </el-radio-group>
        <el-button size="small" :disabled="loading" @click="resetRequest">
          <el-icon><RefreshLeft /></el-icon>
          {{ translateOr('vector.reset', '重置') }}
        </el-button>
        <el-button size="small" :disabled="loading" @click="refreshResult">
          <el-icon><Refresh /></el-icon>
          {{ translateOr('vector.refresh', '刷新') }}
        </el-button>
        <el-button size="small" type="primary" :loading="loading" :disabled="executeDisabled" @click="runRequest">
          <el-icon v-if="!loading"><component :is="operationMode === 'search' ? Search : VideoPlay" /></el-icon>
          {{ operationMode === 'search' ? translateOr('vector.mode.search', '搜索') : translateOr('vector.execute', '执行') }}
        </el-button>
      </div>
    </header>

    <div v-if="operationMode === 'search'" class="vector-search-bar">
      <span class="vector-field-label">{{ translateOr('vector.vectorLabel', '向量') }}</span>
      <el-input
        v-model="searchVector"
        size="small"
        class="vector-input"
        placeholder="[0.1, 0.2, ...]"
        spellcheck="false"
      />
      <span class="vector-field-label">topK</span>
      <el-input-number v-model="searchTopK" size="small" :min="1" :max="1000" controls-position="right" class="vector-topk" />
    </div>

    <div class="vector-editor">
      <el-input
        v-model="requestText"
        type="textarea"
        class="vector-request-editor"
        :aria-label="translateOr('vector.requestEditor', 'REST 请求')"
        spellcheck="false"
      />
    </div>

    <div class="vector-result">
      <div v-if="errorMsg" class="vector-state is-error">
        <el-icon><WarningFilled /></el-icon>
        <span>{{ errorMsg }}</span>
      </div>
      <div v-else-if="loading && !result" class="vector-state">
        <el-icon class="is-loading"><Loading /></el-icon>
        <span>{{ translateOr('vector.executing', '执行中…') }}</span>
      </div>
      <template v-else-if="result">
        <div class="vector-result-status">
          {{ translateOrWith('vector.resultStatus', '{rows} 行 · {ms} ms', { rows: result.rowCount ?? result.data.length, ms: result.executionTime }) }}
        </div>
        <el-table :data="result.data" size="small" border class="vector-table" height="100%">
          <el-table-column
            v-for="col in result.columns"
            :key="col"
            :prop="col"
            :label="col"
            min-width="140"
            show-overflow-tooltip
          >
            <template #default="{ row }">{{ formatCell(row[col]) }}</template>
          </el-table-column>
        </el-table>
      </template>
      <div v-else class="vector-state">
        <span>{{ translateOr('vector.emptyHint', '点击「执行」运行上方 REST 请求') }}</span>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Loading, Refresh, RefreshLeft, Search, VideoPlay, WarningFilled } from '@element-plus/icons-vue'
import { vectorCollectionDetail, vectorQuery } from '../../api/vector'
import type { VectorQueryResult } from '../../api/vector'
import { useTabStore } from '../../stores/tabs'
import { translateOr, translateOrWith } from '../../utils/i18nText'
import {
  buildVectorRequestText,
  formatDimensionBadge,
  VECTOR_DEFAULT_TOP_K,
  type VectorOperationMode
} from './requestTemplates'

const props = defineProps<{ tabId: string }>()

const tabStore = useTabStore()
const tab = computed(() => tabStore.tabs.find(t => t.id === props.tabId))
const info = computed(() => tab.value?.vectorInfo)
const connectionId = computed(() => Number(tab.value?.connectionId || 0))
const collectionName = computed(() => info.value?.collection || tab.value?.title || '')
const dbType = computed(() => info.value?.dbType || 'QDRANT')
const productName = computed(() => {
  switch (String(dbType.value).trim().toUpperCase().replace(/[\s_-]+/g, '')) {
    case 'MILVUS': return 'Milvus'
    case 'WEAVIATE': return 'Weaviate'
    case 'CHROMA':
    case 'CHROMADB': return 'ChromaDB'
    default: return 'Qdrant'
  }
})
const dimension = ref<number | null>(info.value?.dimension ?? null)
const dimensionBadge = computed(() => formatDimensionBadge(dimension.value))

const operationMode = ref<VectorOperationMode>('browse')
const searchVector = ref('')
const searchTopK = ref(VECTOR_DEFAULT_TOP_K)
const requestText = ref(buildRequestText())
const loading = ref(false)
const errorMsg = ref('')
const result = ref<VectorQueryResult | null>(null)

const executeDisabled = computed(() => loading.value || !requestText.value.trim() || !collectionName.value)

function buildRequestText(mode: VectorOperationMode = operationMode.value): string {
  return buildVectorRequestText({
    collection: collectionName.value,
    mode,
    dbType: dbType.value,
    dimension: dimension.value,
    vectorText: searchVector.value,
    topK: searchTopK.value
  })
}

function onModeChange() {
  resetRequest()
}

function resetRequest() {
  requestText.value = buildRequestText()
  errorMsg.value = ''
}

// search 模式下向量 / topK 变化时同步模板；browse 模式请求文本完全由用户掌控
watch([searchVector, searchTopK], () => {
  if (operationMode.value === 'search') requestText.value = buildRequestText('search')
})

async function executeQuery(text: string): Promise<VectorQueryResult> {
  const res = await vectorQuery(connectionId.value, text)
  if (!res.success) throw new Error(res.message || '执行失败')
  return res
}

async function runRequest() {
  if (executeDisabled.value) return
  loading.value = true
  errorMsg.value = ''
  try {
    result.value = await executeQuery(requestText.value)
  } catch (e: any) {
    errorMsg.value = e?.message || '执行失败'
  } finally {
    loading.value = false
  }
}

async function refreshResult() {
  if (loading.value) return
  loading.value = true
  errorMsg.value = ''
  try {
    result.value = await executeQuery(buildRequestText('browse'))
  } catch (e: any) {
    errorMsg.value = e?.message || '执行失败'
  } finally {
    loading.value = false
  }
}

// 维度未知时静默再取一次详情；取不到保持 null，不阻塞 search（向量可手填）
async function loadDetail() {
  if (dimension.value != null || !connectionId.value || !collectionName.value) return
  try {
    const detail = await vectorCollectionDetail(connectionId.value, collectionName.value)
    dimension.value = detail.dimension ?? null
  } catch { /* 静默降级：维度徽标不显示 */ }
}

function formatCell(value: unknown): string {
  if (value == null) return ''
  if (typeof value === 'object') {
    try { return JSON.stringify(value) } catch { return String(value) }
  }
  return String(value)
}

loadDetail()
watch([connectionId, collectionName], loadDetail)
</script>

<style scoped>
.vector-tab {
  height: 100%;
  display: flex;
  flex-direction: column;
  padding: 12px 16px;
  gap: 10px;
  overflow: hidden;
  background: var(--bg-app);
  color: var(--text-primary);
}

.vector-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
}

.vector-title h2 {
  margin: 0;
  font-size: 18px;
  font-weight: 650;
}

.vector-title p {
  margin: 4px 0 0;
  color: var(--text-muted);
  font-size: 12px;
  display: flex;
  align-items: center;
  gap: 6px;
}

.vector-dim-badge {
  font-family: var(--font-mono);
}

.vector-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.vector-search-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.vector-field-label {
  color: var(--text-muted);
  font-size: 12px;
}

.vector-input {
  width: 320px;
  font-family: var(--font-mono);
}

.vector-topk {
  width: 110px;
}

.vector-editor {
  flex: 0 0 160px;
  min-height: 120px;
}

.vector-request-editor {
  height: 100%;
}

.vector-request-editor :deep(.el-textarea__inner) {
  height: 100%;
  font-family: var(--font-mono);
  font-size: 12px;
  line-height: 1.6;
}

.vector-result {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  border: 1px solid var(--border-color);
  border-radius: 6px;
  background: var(--bg-panel);
  overflow: hidden;
}

.vector-state {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 24px;
  color: var(--text-secondary);
}

.vector-state.is-error {
  color: var(--danger);
}

.vector-result-status {
  padding: 6px 10px;
  border-bottom: 1px solid var(--border-color);
  color: var(--text-muted);
  font-size: 12px;
}

.vector-table {
  flex: 1;
  min-height: 0;
}
</style>
