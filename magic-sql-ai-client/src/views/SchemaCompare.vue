<template>
  <div class="page schema-compare-page">
    <el-tabs v-model="activeTab">
      <el-tab-pane :label="translateOr('miscViews.tabCompare', '结构对比')" name="compare">
    <div class="compare-header">
      <section class="db-picker">
        <h4>{{ translateOr('miscViews.sourceDatabase', '源数据库') }}</h4>
        <el-select v-model="srcDsId" :placeholder="translateOr('miscViews.selectDataSource', '选择数据源')" @change="onSrcDsChange">
          <el-option v-for="ds in dataSources" :key="ds.id" :label="ds.name" :value="ds.id" />
        </el-select>
        <el-select v-model="srcDb" :placeholder="translateOr('miscViews.selectDatabase', '选择数据库')" :loading="srcDbLoading" @change="onSrcDbChange">
          <el-option v-for="db in srcDatabases" :key="db" :label="db" :value="db" />
        </el-select>
        <el-select
          v-if="sourceSchemaRequired"
          v-model="srcSchema"
          data-testid="schema-compare-source-schema"
          :placeholder="translateOr('miscViews.selectSourceSchema', '选择源 Schema')"
          :loading="srcSchemaLoading"
          :disabled="!srcDb"
        >
          <el-option v-for="schema in srcSchemas" :key="schema" :label="schema" :value="schema" />
        </el-select>
      </section>

      <div class="compare-arrow">
        <el-button :icon="Right" circle :disabled="!canCompare" @click="runCompare" :loading="comparing" />
      </div>

      <section class="db-picker">
        <h4>{{ translateOr('miscViews.targetDatabase', '目标数据库') }}</h4>
        <el-select v-model="tgtDsId" :placeholder="translateOr('miscViews.selectDataSource', '选择数据源')" @change="onTgtDsChange">
          <el-option v-for="ds in dataSources" :key="ds.id" :label="ds.name" :value="ds.id" />
        </el-select>
        <el-select v-model="tgtDb" :placeholder="translateOr('miscViews.selectDatabase', '选择数据库')" :loading="tgtDbLoading" @change="onTgtDbChange">
          <el-option v-for="db in tgtDatabases" :key="db" :label="db" :value="db" />
        </el-select>
        <el-select
          v-if="targetSchemaRequired"
          v-model="tgtSchema"
          data-testid="schema-compare-target-schema"
          :placeholder="translateOr('miscViews.selectTargetSchema', '选择目标 Schema')"
          :loading="tgtSchemaLoading"
          :disabled="!tgtDb"
        >
          <el-option v-for="schema in tgtSchemas" :key="schema" :label="schema" :value="schema" />
        </el-select>
      </section>
    </div>

    <div v-if="result" class="compare-body">
      <div class="diff-summary">
        <el-tag type="success">{{ translateOrWith('miscViews.statsAdded', '新增 {count} 表', { count: stats.added }) }}</el-tag>
        <el-tag type="danger">{{ translateOrWith('miscViews.statsRemoved', '删除 {count} 表', { count: stats.removed }) }}</el-tag>
        <el-tag type="warning">{{ translateOrWith('miscViews.statsModified', '修改 {count} 表', { count: stats.modified }) }}</el-tag>
        <el-tag type="info">{{ translateOrWith('miscViews.statsUnchanged', '一致 {count} 表', { count: stats.unchanged }) }}</el-tag>
      </div>

      <el-collapse v-model="expandedTables" class="diff-list">
        <el-collapse-item
          v-for="td in result.tableDiffs"
          :key="td.tableName"
          :name="td.tableName"
        >
          <template #title>
            <span class="diff-table-title">
              <el-tag :type="tagType(td.type)" size="small">{{ tagLabel(td.type) }}</el-tag>
              <span class="table-name">{{ td.tableName }}</span>
              <span v-if="td.type === 'MODIFIED'" class="diff-count">
                {{ translateOrWith('miscViews.columnDiffCount', '{count} 列差异', { count: td.columnDiffs.length }) }}
              </span>
            </span>
          </template>

          <el-table v-if="td.columnDiffs.length" :data="td.columnDiffs" size="small" border>
            <el-table-column prop="columnName" :label="translateOr('miscViews.columnName', '列名')" width="180" />
            <el-table-column prop="type" :label="translateOr('miscViews.diffType', '差异类型')" width="100">
              <template #default="{ row }">
                <el-tag :type="tagType(row.type)" size="small">{{ tagLabel(row.type) }}</el-tag>
              </template>
            </el-table-column>
            <el-table-column prop="sourceType" :label="translateOr('miscViews.sourceColumn', '源')" />
            <el-table-column prop="targetType" :label="translateOr('miscViews.targetColumn', '目标')" />
          </el-table>

          <div v-if="td.indexDiffs.length" class="idx-diffs">
            <span class="idx-label">{{ translateOr('miscViews.indexDiffLabel', '索引差异：') }}</span>
            <el-tag v-for="idx in td.indexDiffs" :key="idx.indexName" :type="tagType(idx.type)" size="small">
              {{ tagLabel(idx.type) }} {{ idx.indexName }}
            </el-tag>
          </div>

          <div v-if="td.alterSql" class="alter-preview">
            <pre class="tool-code-block"><code>{{ td.alterSql }}</code></pre>
            <el-button size="small" text @click="copyText(td.alterSql)">{{ translateOr('miscViews.copy', '复制') }}</el-button>
          </div>
        </el-collapse-item>
      </el-collapse>

      <div class="sync-section">
        <div class="sync-header">
          <h4>{{ translateOr('miscViews.syncScriptTitle', '同步脚本（目标侧执行）') }}</h4>
          <el-button size="small" @click="copyText(result.syncSql)" :disabled="!result.syncSql">{{ translateOr('miscViews.copyAll', '复制全部') }}</el-button>
          <el-button size="small" @click="downloadSql" :disabled="!result.syncSql">{{ translateOr('miscViews.downloadSql', '下载 .sql') }}</el-button>
        </div>
        <pre class="sync-sql tool-code-block"><code>{{ result.syncSql || translateOr('miscViews.noDiffPlaceholder', '-- 无差异') }}</code></pre>
      </div>
    </div>

    <div v-else-if="!comparing" class="compare-empty">
      <span class="compare-empty__icon" aria-hidden="true">
        <DIcon name="compare" :size="28" />
      </span>
      <strong>{{ translateOr('miscViews.emptyTitle', '选择源和目标数据库') }}</strong>
      <p>{{ translateOr('miscViews.emptyHint', '完成配置后，点击中间的对比按钮查看结构差异') }}</p>
    </div>
      </el-tab-pane>
      <el-tab-pane :label="translateOr('miscViews.tabRecords', '使用记录')" name="records">
        <ToolUsageRecordList fixed-tool-type="SCHEMA_COMPARE" />
      </el-tab-pane>
    </el-tabs>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { ElMessage } from 'element-plus'
import { Right } from '@element-plus/icons-vue'
import { useDataSourceStore } from '../stores/datasource'
import { getDatabases, getSchemas, compareSchema, type SchemaCompareResult } from '../api/metadata'
import { isRelationalToolUnsupportedDbType, relationalToolUnsupportedMessage } from '../utils/dbTypeGuards'
import { needsSchemaSelector } from '../utils/dbSchemaStrategy'
import { saveText } from '../utils/fileDownload'
import { translateOr, translateOrWith } from '../utils/i18nText'
import ToolUsageRecordList from '../components/tools/ToolUsageRecordList.vue'
import DIcon from '../components/DIcon.vue'

const activeTab = ref('compare')

const dsStore = useDataSourceStore()

const srcDsId = ref<number | null>(null)
const srcDb = ref('')
const srcSchema = ref('')
const tgtDsId = ref<number | null>(null)
const tgtDb = ref('')
const tgtSchema = ref('')

const srcDatabases = ref<string[]>([])
const srcSchemas = ref<string[]>([])
const tgtDatabases = ref<string[]>([])
const tgtSchemas = ref<string[]>([])
const srcDbLoading = ref(false)
const srcSchemaLoading = ref(false)
const tgtDbLoading = ref(false)
const tgtSchemaLoading = ref(false)
let srcSchemaLoadGeneration = 0
let tgtSchemaLoadGeneration = 0

const comparing = ref(false)
const result = ref<SchemaCompareResult | null>(null)
const expandedTables = ref<string[]>([])

const dataSources = computed(() => dsStore.dataSources)
const sourceDbType = computed(() => dataSources.value.find(d => d.id === srcDsId.value)?.dbType || '')
const targetDbType = computed(() => dataSources.value.find(d => d.id === tgtDsId.value)?.dbType || '')
const sourceSchemaRequired = computed(() => needsSchemaSelector(sourceDbType.value))
const targetSchemaRequired = computed(() => needsSchemaSelector(targetDbType.value))
const canCompare = computed(() =>
  srcDsId.value && srcDb.value && tgtDsId.value && tgtDb.value &&
  (!sourceSchemaRequired.value || srcSchema.value) &&
  (!targetSchemaRequired.value || tgtSchema.value) &&
  !isRelationalToolUnsupportedDbType(sourceDbType.value) &&
  !isRelationalToolUnsupportedDbType(targetDbType.value)
)

const stats = computed(() => {
  if (!result.value) return { added: 0, removed: 0, modified: 0, unchanged: 0 }
  const diffs = result.value.tableDiffs
  return {
    added: diffs.filter(d => d.type === 'ADDED').length,
    removed: diffs.filter(d => d.type === 'REMOVED').length,
    modified: diffs.filter(d => d.type === 'MODIFIED').length,
    unchanged: diffs.filter(d => d.type === 'UNCHANGED').length,
  }
})

onMounted(() => { dsStore.fetchDataSources() })

async function onSrcDsChange(id: number) {
  srcSchemaLoadGeneration += 1
  srcDb.value = ''
  srcSchema.value = ''
  srcDatabases.value = []
  srcSchemas.value = []
  const ds = dataSources.value.find(d => d.id === id)
  if (isRelationalToolUnsupportedDbType(ds?.dbType)) {
    ElMessage.warning(relationalToolUnsupportedMessage(ds?.dbType))
    return
  }
  srcDbLoading.value = true
  try {
    const res = await getDatabases(id)
    srcDatabases.value = Array.isArray(res) ? res : []
  } catch (error: any) {
    ElMessage.error(`加载源数据库失败，可能缺少数据库读取权限：${error?.message || '请检查连接后重试'}`)
  }
  srcDbLoading.value = false
}

async function onSrcDbChange(databaseName: string) {
  const generation = ++srcSchemaLoadGeneration
  srcSchema.value = ''
  srcSchemas.value = []
  if (!srcDsId.value || !databaseName || !sourceSchemaRequired.value) return
  srcSchemaLoading.value = true
  try {
    const res = await getSchemas(srcDsId.value, databaseName)
    if (generation !== srcSchemaLoadGeneration) return
    srcSchemas.value = Array.isArray(res) ? res.filter(Boolean) : []
    if (srcSchemas.value.length === 1) srcSchema.value = srcSchemas.value[0]
  } catch (error: any) {
    ElMessage.error(`加载源 Schema 失败，可能缺少数据库读取权限：${error?.message || '请检查连接后重试'}`)
  }
  if (generation === srcSchemaLoadGeneration) srcSchemaLoading.value = false
}

async function onTgtDsChange(id: number) {
  tgtSchemaLoadGeneration += 1
  tgtDb.value = ''
  tgtSchema.value = ''
  tgtDatabases.value = []
  tgtSchemas.value = []
  const ds = dataSources.value.find(d => d.id === id)
  if (isRelationalToolUnsupportedDbType(ds?.dbType)) {
    ElMessage.warning(relationalToolUnsupportedMessage(ds?.dbType))
    return
  }
  tgtDbLoading.value = true
  try {
    const res = await getDatabases(id)
    tgtDatabases.value = Array.isArray(res) ? res : []
  } catch (error: any) {
    ElMessage.error(`加载目标数据库失败，可能缺少数据库读取权限：${error?.message || '请检查连接后重试'}`)
  }
  tgtDbLoading.value = false
}

async function onTgtDbChange(databaseName: string) {
  const generation = ++tgtSchemaLoadGeneration
  tgtSchema.value = ''
  tgtSchemas.value = []
  if (!tgtDsId.value || !databaseName || !targetSchemaRequired.value) return
  tgtSchemaLoading.value = true
  try {
    const res = await getSchemas(tgtDsId.value, databaseName)
    if (generation !== tgtSchemaLoadGeneration) return
    tgtSchemas.value = Array.isArray(res) ? res.filter(Boolean) : []
    if (tgtSchemas.value.length === 1) tgtSchema.value = tgtSchemas.value[0]
  } catch (error: any) {
    ElMessage.error(`加载目标 Schema 失败，可能缺少数据库读取权限：${error?.message || '请检查连接后重试'}`)
  }
  if (generation === tgtSchemaLoadGeneration) tgtSchemaLoading.value = false
}

async function runCompare() {
  if (!canCompare.value) return
  if (isRelationalToolUnsupportedDbType(sourceDbType.value)) {
    ElMessage.warning(relationalToolUnsupportedMessage(sourceDbType.value))
    return
  }
  if (isRelationalToolUnsupportedDbType(targetDbType.value)) {
    ElMessage.warning(relationalToolUnsupportedMessage(targetDbType.value))
    return
  }
  comparing.value = true
  result.value = null
  expandedTables.value = []
  try {
    const res = await compareSchema({
      sourceDataSourceId: srcDsId.value!,
      sourceDatabaseName: srcDb.value,
      sourceSchemaName: srcSchema.value || undefined,
      targetDataSourceId: tgtDsId.value!,
      targetDatabaseName: tgtDb.value,
      targetSchemaName: tgtSchema.value || undefined,
    })
    result.value = res ?? null
    const modifiedTables = (result.value?.tableDiffs ?? []).filter(d => d.type === 'MODIFIED').map(d => d.tableName)
    expandedTables.value = modifiedTables.slice(0, 5)
  } catch (e: any) {
    ElMessage.error(translateOrWith('miscViews.compareFailed', '对比失败: {msg}', {
      msg: e?.response?.data?.message || e.message || translateOr('miscViews.unknownError', '未知错误')
    }))
  }
  comparing.value = false
}

function tagType(type: string) {
  switch (type) {
    case 'ADDED': return 'success'
    case 'REMOVED': return 'danger'
    case 'MODIFIED': return 'warning'
    default: return 'info'
  }
}

function tagLabel(type: string) {
  switch (type) {
    case 'ADDED': return translateOr('miscViews.tagAdded', '新增')
    case 'REMOVED': return translateOr('miscViews.tagRemoved', '删除')
    case 'MODIFIED': return translateOr('miscViews.tagModified', '修改')
    default: return translateOr('miscViews.tagUnchanged', '一致')
  }
}

function copyText(text: string) {
  navigator.clipboard.writeText(text).then(() => ElMessage.success(translateOr('miscViews.copied', '已复制')))
}

async function downloadSql() {
  if (!result.value?.syncSql) return
  try {
    await saveText(`schema_diff_${srcDb.value}_to_${tgtDb.value}.sql`, result.value.syncSql, 'text/sql')
  } catch (e: any) {
    ElMessage.error(translateOrWith('miscViews.downloadFailed', '下载失败: {msg}', {
      msg: e?.message || translateOr('miscViews.unknownError', '未知错误')
    }))
  }
}
</script>

<style scoped>
.schema-compare-page {
  box-sizing: border-box;
  width: 100%;
  max-width: 1200px;
  margin: 0 auto;
  padding: var(--spacing-5);
}

.compare-header {
  display: flex;
  align-items: flex-end;
  gap: 16px;
  margin-bottom: 20px;
  padding: var(--spacing-5);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-lg);
  background: var(--bg-elevated);
}

.db-picker {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.db-picker h4 {
  margin: 0;
  font-size: 13px;
  color: var(--text-secondary);
}

.db-picker .el-select {
  width: 100%;
}

.compare-arrow {
  padding-bottom: 4px;
}

.diff-summary {
  display: flex;
  gap: 8px;
  margin-bottom: 16px;
}

.diff-list {
  margin-bottom: 20px;
}

.diff-table-title {
  display: flex;
  align-items: center;
  gap: 8px;
}

.table-name {
  font-weight: 500;
}

.diff-count {
  font-size: 12px;
  color: var(--text-muted);
}

.idx-diffs {
  margin-top: 8px;
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.idx-label {
  font-size: 12px;
  color: var(--text-muted);
}

.alter-preview {
  margin-top: 8px;
  position: relative;
}

.alter-preview pre {
  max-height: 200px;
}

.sync-section {
  border-top: 1px solid var(--border-color);
  padding-top: 16px;
}

.sync-header {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 8px;
}

.sync-header h4 {
  margin: 0;
  flex: 1;
}

.sync-sql {
  max-height: 300px;
}

.compare-empty {
  min-height: 220px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 32px;
  border: 1px dashed var(--border-color);
  border-radius: var(--radius-lg);
  color: var(--text-muted);
  text-align: center;
}

.compare-empty__icon {
  width: 52px;
  height: 52px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  margin-bottom: 4px;
  border-radius: 14px;
  color: var(--accent);
  background: color-mix(in srgb, var(--accent) 12%, var(--bg-elevated));
}

.compare-empty strong {
  color: var(--text-primary);
  font-size: var(--font-size-md);
}

.compare-empty p {
  margin: 0;
  font-size: var(--font-size-sm);
}

@media (max-width: 720px) {
  .schema-compare-page {
    padding: var(--spacing-3);
  }

  .compare-header {
    flex-direction: column;
    align-items: stretch;
    padding: var(--spacing-4);
  }

  .compare-arrow {
    align-self: center;
    padding: 0;
    transform: rotate(90deg);
  }
}
</style>
