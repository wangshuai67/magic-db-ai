<template>
  <el-dialog
    :model-value="visible"
    @update:model-value="$emit('update:visible', $event)"
    :title="translateOr('dataSync.title', '数据同步')"
    width="860px"
    destroy-on-close
    :close-on-click-modal="false"
    class="tool-form-dialog"
  >
    <el-steps :active="step" finish-status="success" simple class="ds-steps tool-wizard-steps">
      <el-step :title="translateOr('dataSync.steps.selectTarget', '选择目标')" />
      <el-step :title="translateOr('dataSync.steps.compareStructure', '结构对比')" />
      <el-step :title="translateOr('dataSync.steps.syncScript', '同步脚本')" />
      <el-step :title="translateOr('dataSync.steps.executeResult', '执行结果')" />
    </el-steps>

    <!-- Step 0: Select target -->
    <div v-if="step === 0" class="ds-step">
      <el-descriptions :column="1" border size="small" class="ds-source-info">
        <el-descriptions-item :label="translateOr('dataSync.sourceDataSource', '源数据源')">{{ translateOrWith('dataSync.sourceConnectionValue', `${sourceConnName}（${dbType}）`, { name: sourceConnName, dbType }) }}</el-descriptions-item>
        <el-descriptions-item :label="translateOr('dataSync.sourceDatabase', '源数据库')">{{ database }}</el-descriptions-item>
        <el-descriptions-item v-if="schemaName" :label="translateOr('dataSync.sourceSchema', '源 Schema')">{{ schemaName }}</el-descriptions-item>
      </el-descriptions>
      <el-form label-width="var(--tool-label-width)" class="ds-target-form">
        <el-form-item :label="translateOr('dataSync.targetDataSource', '目标数据源')">
          <el-select v-model="targetDsId" :placeholder="translateOr('dataSync.selectTargetDataSource', '选择目标数据源')" class="full" filterable data-testid="sync-target-datasource">
            <el-option v-for="c in dsList" :key="c.id" :label="`${c.name} (${c.dbType})`" :value="c.id!" />
          </el-select>
        </el-form-item>
        <el-form-item :label="translateOr('dataSync.targetDatabase', '目标数据库')">
          <el-select v-model="targetDb" :placeholder="translateOr('dataSync.selectDatabase', '选择数据库')" class="full" :disabled="!targetDsId" :loading="dbLoading" data-testid="sync-target-database">
            <el-option v-for="d in targetDbOptions" :key="d" :label="d" :value="d" />
          </el-select>
        </el-form-item>
        <el-form-item v-if="targetRequiresSchema" :label="translateOr('dataSync.targetSchema', '目标 Schema')">
          <el-select
            v-model="targetSchema"
            :placeholder="translateOr('dataSync.selectSchema', '选择 Schema')"
            class="full"
            :disabled="!targetDb"
            :loading="schemaLoading"
            filterable
            data-testid="sync-target-schema"
          >
            <el-option v-for="schema in targetSchemaOptions" :key="schema" :label="schema" :value="schema" />
          </el-select>
        </el-form-item>
      </el-form>
      <el-alert v-if="crossDbType" type="warning" :closable="false" class="ds-cross-warn">
        {{ translateOrWith('dataSync.crossDatabaseWarning', `源（${compareResult?.sourceDbType || dbType}）和目标（${targetDsDbType}）为不同数据库类型，生成的脚本可能不兼容`, { sourceType: compareResult?.sourceDbType || dbType, targetType: targetDsDbType }) }}
      </el-alert>
    </div>

    <!-- Step 1: Compare results -->
    <div v-if="step === 1" class="ds-step">
      <div v-if="comparing" class="ds-loading">
        <el-icon class="is-loading"><Loading /></el-icon> {{ translateOr('dataSync.comparing', '正在对比结构...') }}
      </div>
      <template v-else>
        <el-alert
          v-if="compareResult?.partial && compareResult.warnings?.length"
          type="warning"
          :closable="false"
          show-icon
          class="ds-verify-alert"
          :title="translateOr('dataSync.partialCompareWarning', '结构对比不完整，以下对象无法读取，不能把结果视为完整一致')"
        >
          <ul class="ds-warning-list">
            <li v-for="warning in compareResult.warnings" :key="warning">{{ warning }}</li>
          </ul>
        </el-alert>
        <div class="ds-summary">
          <span class="ds-chip ds-add">{{ translateOrWith('dataSync.summaryAddedTables', `新增 ${compareResult!.summary.tablesToAdd} 表`, { count: compareResult!.summary.tablesToAdd }) }}</span>
          <span class="ds-chip ds-drop">{{ translateOrWith('dataSync.summaryDroppedTables', `删除 ${compareResult!.summary.tablesToDrop} 表`, { count: compareResult!.summary.tablesToDrop }) }}</span>
          <span class="ds-chip ds-modify">{{ translateOrWith('dataSync.summaryModifiedTables', `修改 ${compareResult!.summary.tablesToModify} 表`, { count: compareResult!.summary.tablesToModify }) }}</span>
          <span class="ds-chip">{{ translateOrWith('dataSync.summaryColumnChanges', `${compareResult!.summary.totalColumnChanges} 列变更`, { count: compareResult!.summary.totalColumnChanges }) }}</span>
          <span class="ds-chip">{{ translateOrWith('dataSync.summaryIndexChanges', `${compareResult!.summary.totalIndexChanges} 索引变更`, { count: compareResult!.summary.totalIndexChanges }) }}</span>
        </div>
        <el-table
          ref="diffTableRef"
          :data="compareResult!.tableDiffs"
          border
          size="small"
          max-height="400"
          @selection-change="onTableSelect"
        >
          <el-table-column type="selection" width="45" />
          <el-table-column :label="translateOr('dataSync.type', '类型')" width="70" align="center">
            <template #default="{ row }">
              <el-tag :type="diffTagType(row.diffType)" size="small" effect="dark">{{ diffTypeLabel(row.diffType) }}</el-tag>
            </template>
          </el-table-column>
          <el-table-column prop="tableName" :label="translateOr('dataSync.tableName', '表名')" min-width="160" />
          <el-table-column :label="translateOr('dataSync.columnChanges', '列变更')" width="80" align="center">
            <template #default="{ row }">{{ row.columnDiffs?.length || 0 }}</template>
          </el-table-column>
          <el-table-column :label="translateOr('dataSync.indexChanges', '索引变更')" width="80" align="center">
            <template #default="{ row }">{{ row.indexDiffs?.length || 0 }}</template>
          </el-table-column>
          <el-table-column type="expand">
            <template #default="{ row }">
              <div v-if="row.columnDiffs?.length" class="ds-expand">
                <div class="ds-expand-title">{{ translateOr('dataSync.columnDifferences', '列差异') }}</div>
                <el-table :data="row.columnDiffs" border size="small">
                  <el-table-column :label="translateOr('dataSync.type', '类型')" width="60" align="center">
                    <template #default="{ row: c }">
                      <el-tag :type="diffTagType(c.diffType)" size="small">{{ diffTypeLabel(c.diffType) }}</el-tag>
                    </template>
                  </el-table-column>
                  <el-table-column prop="columnName" :label="translateOr('dataSync.columnName', '列名')" width="130" />
                  <el-table-column :label="translateOr('dataSync.sourceType', '源类型')" width="130">
                    <template #default="{ row: c }">{{ c.sourceType || '-' }}</template>
                  </el-table-column>
                  <el-table-column :label="translateOr('dataSync.targetType', '目标类型')" width="130">
                    <template #default="{ row: c }">{{ c.targetType || '-' }}</template>
                  </el-table-column>
                  <el-table-column :label="translateOr('dataSync.sourceNullable', '源可空')" width="70" align="center">
                    <template #default="{ row: c }">{{ nullableLabel(c.sourceNullable) }}</template>
                  </el-table-column>
                  <el-table-column :label="translateOr('dataSync.targetNullable', '目标可空')" width="70" align="center">
                    <template #default="{ row: c }">{{ nullableLabel(c.targetNullable) }}</template>
                  </el-table-column>
                </el-table>
              </div>
              <div v-if="row.indexDiffs?.length" class="ds-expand">
                <div class="ds-expand-title">{{ translateOr('dataSync.indexDifferences', '索引差异') }}</div>
                <el-table :data="row.indexDiffs" border size="small">
                  <el-table-column :label="translateOr('dataSync.type', '类型')" width="60" align="center">
                    <template #default="{ row: i }">
                      <el-tag :type="diffTagType(i.diffType)" size="small">{{ diffTypeLabel(i.diffType) }}</el-tag>
                    </template>
                  </el-table-column>
                  <el-table-column prop="indexName" :label="translateOr('dataSync.indexName', '索引名')" width="150" />
                  <el-table-column :label="translateOr('dataSync.sourceColumns', '源列')" min-width="150">
                    <template #default="{ row: i }">{{ i.sourceColumns?.join(', ') || '-' }}</template>
                  </el-table-column>
                  <el-table-column :label="translateOr('dataSync.targetColumns', '目标列')" min-width="150">
                    <template #default="{ row: i }">{{ i.targetColumns?.join(', ') || '-' }}</template>
                  </el-table-column>
                </el-table>
              </div>
            </template>
          </el-table-column>
        </el-table>
      </template>
    </div>

    <!-- Step 2: Script preview -->
    <div v-if="step === 2" class="ds-step">
      <div v-if="generating" class="ds-loading">
        <el-icon class="is-loading"><Loading /></el-icon> {{ translateOr('dataSync.generating', '正在生成脚本...') }}
      </div>
      <template v-else>
        <div class="ds-script-bar">
          <span>{{ translateOrWith('dataSync.scriptCount', `${scriptResult!.scripts.length} 条脚本`, { count: scriptResult!.scripts.length }) }}</span>
          <el-button size="small" @click="copyAllScripts">{{ translateOr('dataSync.copyAll', '复制全部') }}</el-button>
        </div>
        <div class="ds-script-list">
          <div v-for="(s, i) in scriptResult!.scripts" :key="i" class="ds-script-item">
            <el-checkbox v-model="scriptChecked[i]" />
            <div class="ds-script-body">
              <div class="ds-script-label">{{ s.label }}</div>
              <pre class="ds-script-sql tool-code-text">{{ s.sql }}</pre>
            </div>
          </div>
        </div>
      </template>
    </div>

    <!-- Step 3: Execute results -->
    <div v-if="step === 3" class="ds-step">
      <div v-if="executing" class="ds-loading">
        <el-icon class="is-loading"><Loading /></el-icon> {{ translateOr('dataSync.executing', '正在执行...') }}
      </div>
      <template v-else>
        <div class="ds-exec-summary">
          <span class="ds-chip ds-add">{{ translateOrWith('dataSync.successCount', `成功 ${executeResult!.success}`, { count: executeResult!.success }) }}</span>
          <span v-if="executeResult!.failed" class="ds-chip ds-drop">{{ translateOrWith('dataSync.failedCount', `失败 ${executeResult!.failed}`, { count: executeResult!.failed }) }}</span>
          <span class="ds-chip">{{ translateOrWith('dataSync.totalCount', `共 ${executeResult!.total} 条`, { count: executeResult!.total }) }}</span>
        </div>
        <el-alert
          v-if="verificationError"
          type="error"
          :closable="false"
          show-icon
          :title="translateOrWith('dataSync.verificationFailed', `SQL 已执行，但结构验证失败：${verificationError}`, { error: verificationError })"
          class="ds-verify-alert"
        />
        <el-alert
          v-else-if="postCompareResult && structureConverged"
          type="success"
          :closable="false"
          show-icon
          :title="translateOr('dataSync.verificationConverged', '二次比较通过：目标结构已收敛为 0 差异')"
          class="ds-verify-alert"
        />
        <el-alert
          v-else-if="postCompareResult"
          type="warning"
          :closable="false"
          show-icon
          :title="translateOrWith('dataSync.verificationRemaining', `二次比较仍有 ${postCompareResult.tableDiffs.length} 个表存在差异，不能视为同步成功`, { count: postCompareResult.tableDiffs.length })"
          class="ds-verify-alert"
        />
        <el-table :data="executeResult!.results" border size="small" max-height="400">
          <el-table-column type="index" width="50" label="#" />
          <el-table-column :label="translateOr('dataSync.status', '状态')" width="70" align="center">
            <template #default="{ row }">
              <el-icon v-if="row.success" color="var(--el-color-success)"><CircleCheck /></el-icon>
              <el-icon v-else color="var(--el-color-danger)"><CircleClose /></el-icon>
            </template>
          </el-table-column>
          <el-table-column :label="translateOr('dataSync.duration', '耗时')" width="90" align="right">
            <template #default="{ row }">{{ row.executionTimeMs ?? 0 }} ms</template>
          </el-table-column>
          <el-table-column label="SQL" min-width="300">
            <template #default="{ row }"><pre class="ds-script-sql tool-code-text">{{ row.sql }}</pre></template>
          </el-table-column>
          <el-table-column :label="translateOr('dataSync.error', '错误')" min-width="200">
            <template #default="{ row }">{{ row.error || '-' }}</template>
          </el-table-column>
        </el-table>
      </template>
    </div>

    <el-collapse class="records-collapse">
      <el-collapse-item :title="translateOr('dataSync.usageRecords', '使用记录')">
        <ToolUsageRecordList fixed-tool-type="DATA_SYNC" />
      </el-collapse-item>
    </el-collapse>
    <template #footer>
      <div class="dlg-footer">
        <div>
          <el-button v-if="step > 0 && !executing" class="dlg-btn" @click="step--">{{ translateOr('dataSync.previous', '上一步') }}</el-button>
        </div>
        <div class="dlg-footer-right">
          <el-button class="dlg-btn" @click="$emit('update:visible', false)">{{ translateOr('dataSync.cancel', '取消') }}</el-button>
          <el-button v-if="step === 0" type="primary" class="dlg-btn" :disabled="!canCompare" :loading="comparing" @click="doCompare">{{ translateOr('dataSync.startCompare', '开始比较') }}</el-button>
          <el-button v-if="step === 1" type="primary" class="dlg-btn" :disabled="selectedTables.length === 0" @click="doGenerate">{{ translateOr('dataSync.generateScript', '生成脚本') }}</el-button>
          <el-button v-if="step === 2" type="primary" class="dlg-btn" :disabled="!hasCheckedScripts" :loading="executing" @click="doExecute">{{ translateOr('dataSync.executeSync', '执行同步') }}</el-button>
          <el-button v-if="step === 3 && failedResults.length" type="warning" class="dlg-btn" :loading="executing" @click="retryFailedScripts">{{ translateOr('dataSync.retryFailedOnly', '只重试失败项') }}</el-button>
          <el-button v-if="step === 3" type="primary" class="dlg-btn" @click="$emit('update:visible', false); $emit('executed')">{{ translateOr('dataSync.done', '完成') }}</el-button>
        </div>
      </div>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { ElMessage } from 'element-plus'
import { CircleCheck, CircleClose, Loading } from '@element-plus/icons-vue'
import { getDataSourceList, type DataSource } from '../../api/datasource'
import { evictMetadataCache, getDatabases, getMetadataStrategy, getSchemas } from '../../api/metadata'
import { compareStructure, generateSyncScripts, executeSyncScripts, type ScriptItem, type SyncCompareResult, type SyncScriptResult, type SyncExecuteResult } from '../../api/sync'
import { publishAppNotification } from '../../notifications/events'
import { isRelationalToolUnsupportedDbType } from '../../utils/dbTypeGuards'
import { translateOr, translateOrWith } from '../../utils/i18nText'
import ToolUsageRecordList from '../tools/ToolUsageRecordList.vue'

const props = defineProps<{
  visible: boolean
  connectionId: number
  database: string
  schemaName?: string
  dbType: string
}>()

defineEmits<{
  'update:visible': [val: boolean]
  executed: []
}>()

const step = ref(0)
const comparing = ref(false)
const generating = ref(false)
const executing = ref(false)

// Step 0
const dsList = ref<DataSource[]>([])
const targetDsId = ref<number | null>(null)
const targetDb = ref('')
const targetDbOptions = ref<string[]>([])
const targetSchema = ref('')
const targetSchemaOptions = ref<string[]>([])
const targetStrategy = ref('')
const dbLoading = ref(false)
const schemaLoading = ref(false)
let targetLoadGeneration = 0
let targetSchemaLoadGeneration = 0

// Step 1
const compareResult = ref<SyncCompareResult | null>(null)
const selectedTables = ref<string[]>([])
const diffTableRef = ref()

// Step 2
const scriptResult = ref<SyncScriptResult | null>(null)
const scriptChecked = ref<boolean[]>([])

// Step 3
const executeResult = ref<SyncExecuteResult | null>(null)
const postCompareResult = ref<SyncCompareResult | null>(null)
const verificationError = ref('')

const sourceConnName = computed(() => dsList.value.find(c => c.id === props.connectionId)?.name || `#${props.connectionId}`)
const targetDsDbType = computed(() => dsList.value.find(c => c.id === targetDsId.value)?.dbType || '')
const crossDbType = computed(() => {
  if (!compareResult.value) return false
  return compareResult.value.sourceDbType !== compareResult.value.targetDbType
})
const hasCheckedScripts = computed(() => scriptChecked.value.some(Boolean))
const structureConverged = computed(() => Boolean(
  postCompareResult.value && !postCompareResult.value.partial && postCompareResult.value.tableDiffs?.length === 0,
))
const failedResults = computed(() => executeResult.value?.results.filter(item => !item.success) ?? [])
const targetRequiresSchema = computed(() => targetStrategy.value === 'CATALOG_THEN_SCHEMA')
const effectiveTargetSchema = computed(() => {
  if (targetStrategy.value === 'SCHEMA_ONLY') return targetDb.value || undefined
  return targetSchema.value || undefined
})
const canCompare = computed(() => Boolean(
  targetDsId.value && targetDb.value && (!targetRequiresSchema.value || targetSchema.value),
))

function unsupportedDbTypeMessage(dbType?: string): string {
  const label = dbType || translateOr('dataSync.currentDataSource', '当前数据源')
  return translateOrWith(
    'dataSync.relationalUnsupported',
    `${label} 不支持关系型数据库工具，请使用对应的 NoSQL/Kafka 专用能力。`,
    { label }
  )
}

function unknownError(error: any): string {
  return error?.message || translateOr('dataSync.unknownError', '未知错误')
}

function diffTypeLabel(type: string): string {
  if (type === 'ADD') return translateOr('dataSync.diffAdd', '新增')
  if (type === 'DROP') return translateOr('dataSync.diffDrop', '删除')
  if (type === 'MODIFY') return translateOr('dataSync.diffModify', '修改')
  return type
}

function nullableLabel(nullable: boolean | null | undefined): string {
  if (nullable == null) return '-'
  return nullable
    ? translateOr('dataSync.yes', '是')
    : translateOr('dataSync.no', '否')
}

function clearGeneratedState(options: { keepCompare?: boolean } = {}) {
  if (!options.keepCompare) {
    compareResult.value = null
    selectedTables.value = []
  }
  scriptResult.value = null
  scriptChecked.value = []
  executeResult.value = null
  postCompareResult.value = null
  verificationError.value = ''
  if (step.value > (options.keepCompare ? 1 : 0)) step.value = options.keepCompare ? 1 : 0
}

// Load data sources on open
watch(() => props.visible, async (v) => {
  if (!v) return
  step.value = 0
  targetDsId.value = null
  targetDb.value = ''
  targetDbOptions.value = []
  targetSchema.value = ''
  targetSchemaOptions.value = []
  targetStrategy.value = ''
  clearGeneratedState()
  if (isRelationalToolUnsupportedDbType(props.dbType)) {
    ElMessage.warning(unsupportedDbTypeMessage(props.dbType))
  }
  try {
    const res = await getDataSourceList()
    dsList.value = (res as any)?.data ?? res ?? []
  } catch {}
})

watch(targetDsId, async (id) => {
  const generation = ++targetLoadGeneration
  targetSchemaLoadGeneration += 1
  targetDb.value = ''
  targetDbOptions.value = []
  targetSchema.value = ''
  targetSchemaOptions.value = []
  targetStrategy.value = ''
  clearGeneratedState()
  if (!id) return
  if (isRelationalToolUnsupportedDbType(targetDsDbType.value)) {
    ElMessage.warning(unsupportedDbTypeMessage(targetDsDbType.value))
    return
  }
  dbLoading.value = true
  try {
    const [databasesResult, strategyResult] = await Promise.allSettled([
      getDatabases(id),
      getMetadataStrategy(id),
    ])
    if (generation !== targetLoadGeneration) return
    if (databasesResult.status === 'rejected') throw databasesResult.reason
    const databases = (databasesResult.value as any)?.data ?? databasesResult.value ?? []
    targetDbOptions.value = Array.isArray(databases) ? databases.filter(Boolean) : []
    if (strategyResult.status === 'fulfilled') {
      targetStrategy.value = String((strategyResult.value as any)?.data ?? strategyResult.value ?? '')
    }
    if (targetDbOptions.value.length === 1) targetDb.value = targetDbOptions.value[0]
  } catch (error: any) {
    if (generation === targetLoadGeneration) {
      const detail = unknownError(error)
      ElMessage.error(translateOrWith('dataSync.loadTargetDatabaseFailed', `加载目标数据库失败：${detail}`, { error: detail }))
    }
  } finally {
    if (generation === targetLoadGeneration) dbLoading.value = false
  }
})

watch(targetDb, async (value, oldValue) => {
  const generation = ++targetSchemaLoadGeneration
  targetSchema.value = ''
  targetSchemaOptions.value = []
  if (oldValue) clearGeneratedState()
  if (!value || !targetDsId.value || !targetRequiresSchema.value) return
  schemaLoading.value = true
  try {
    const res = await getSchemas(targetDsId.value, value)
    if (generation !== targetSchemaLoadGeneration) return
    const schemas = (res as any)?.data ?? res ?? []
    targetSchemaOptions.value = Array.isArray(schemas) ? schemas.filter(Boolean) : []
    if (props.schemaName && targetSchemaOptions.value.includes(props.schemaName)) {
      targetSchema.value = props.schemaName
    } else if (targetSchemaOptions.value.length === 1) {
      targetSchema.value = targetSchemaOptions.value[0]
    }
  } catch (error: any) {
    if (generation === targetSchemaLoadGeneration) {
      const detail = unknownError(error)
      ElMessage.error(translateOrWith('dataSync.loadTargetSchemaFailed', `加载目标 Schema 失败：${detail}`, { error: detail }))
    }
  } finally {
    if (generation === targetSchemaLoadGeneration) schemaLoading.value = false
  }
})

function diffTagType(t: string) {
  if (t === 'ADD') return 'success'
  if (t === 'DROP') return 'danger'
  return 'warning'
}

function onTableSelect(rows: any[]) {
  selectedTables.value = rows.map(r => r.tableName)
}

async function doCompare() {
  if (comparing.value) return
  if (!canCompare.value) {
    ElMessage.warning(targetRequiresSchema.value
      ? translateOr('dataSync.selectTargetWithSchema', '请选择目标数据源、数据库和 Schema')
      : translateOr('dataSync.selectTargetWithoutSchema', '请选择目标数据源和数据库'))
    return
  }
  if (isRelationalToolUnsupportedDbType(props.dbType)) {
    ElMessage.warning(unsupportedDbTypeMessage(props.dbType))
    return
  }
  if (isRelationalToolUnsupportedDbType(targetDsDbType.value)) {
    ElMessage.warning(unsupportedDbTypeMessage(targetDsDbType.value))
    return
  }
  clearGeneratedState()
  comparing.value = true
  const taskId = `structure-compare-${Date.now()}`

  publishAppNotification({
    id: taskId,
    dedupeKey: taskId,
    kind: 'task',
    level: 'info',
    status: 'running',
    title: translateOr('dataSync.compareRunningTitle', '结构对比进行中'),
    message: translateOrWith('dataSync.compareRunningMessage', `正在对比 ${props.database}`, { database: props.database }),
    metadata: { operation: 'structure-compare' }
  })

  try {
    const res = await compareStructure({
      sourceDataSourceId: props.connectionId,
      sourceDatabaseName: props.database,
      sourceSchemaName: props.schemaName,
      targetDataSourceId: targetDsId.value!,
      targetDatabaseName: targetDb.value,
      targetSchemaName: effectiveTargetSchema.value
    })
    compareResult.value = (res as any)?.data ?? res
    const tableDiffs = compareResult.value?.tableDiffs ?? []
    selectedTables.value = tableDiffs.map(row => row.tableName)

    const summary = compareResult.value?.summary
    const totalChanges = (summary?.tablesToAdd || 0) + (summary?.tablesToDrop || 0) + (summary?.tablesToModify || 0)

    publishAppNotification({
      id: taskId,
      dedupeKey: taskId,
      kind: 'task',
      level: 'success',
      status: 'completed',
      title: translateOr('dataSync.compareCompletedTitle', '结构对比已完成'),
      message: translateOrWith('dataSync.compareCompletedMessage', `${totalChanges} 张表存在差异`, { count: totalChanges }),
      metadata: { operation: 'structure-compare', totalChanges }
    })

    step.value = 1
    await nextTick()
    if (diffTableRef.value) {
      diffTableRef.value.clearSelection()
      tableDiffs.forEach(row => diffTableRef.value.toggleRowSelection(row, true))
    }
  } catch (e: any) {
    const detail = e?.message || translateOr('dataSync.compareProcessError', '对比过程中发生错误')
    publishAppNotification({
      id: taskId,
      dedupeKey: taskId,
      kind: 'task',
      level: 'error',
      status: 'failed',
      title: translateOr('dataSync.compareFailedTitle', '结构对比失败'),
      message: detail
    })
    const messageDetail = unknownError(e)
    ElMessage.error(translateOrWith('dataSync.compareFailedMessage', `对比失败：${messageDetail}`, { error: messageDetail }))
  } finally {
    comparing.value = false
  }
}

async function doGenerate() {
  if (generating.value) return
  if (!selectedTables.value.length) {
    ElMessage.warning(translateOr('dataSync.selectDifferenceTable', '请选择至少一个差异表'))
    return
  }
  if (compareResult.value?.partial) {
    ElMessage.warning(translateOr('dataSync.partialCompareBlocked', '结构对比存在未读取对象，请补充数据库读取权限后再生成同步脚本'))
    return
  }
  clearGeneratedState({ keepCompare: true })
  generating.value = true
  try {
    const res = await generateSyncScripts({
      sourceDataSourceId: props.connectionId,
      sourceDatabaseName: props.database,
      sourceSchemaName: props.schemaName,
      targetDataSourceId: targetDsId.value!,
      targetDatabaseName: targetDb.value,
      targetSchemaName: effectiveTargetSchema.value,
      tableNames: selectedTables.value
    })
    scriptResult.value = (res as any)?.data ?? res
    scriptChecked.value = (scriptResult.value?.scripts || []).map(() => true)
    step.value = 2
    if (!scriptResult.value?.scripts.length) {
      ElMessage.warning(translateOr('dataSync.noAutomaticScripts', '没有可自动执行的同步脚本'))
    }
  } catch (e: any) {
    const detail = unknownError(e)
    ElMessage.error(translateOrWith('dataSync.generateFailed', `生成失败：${detail}`, { error: detail }))
  } finally {
    generating.value = false
  }
}

async function executeScripts(scripts: ScriptItem[], retriedItems?: SyncExecuteResult['results']) {
  if (executing.value) return
  if (!scripts.length) {
    ElMessage.warning(translateOr('dataSync.selectSyncScript', '请选择至少一条同步脚本'))
    return
  }

  executing.value = true
  verificationError.value = ''
  postCompareResult.value = null
  const taskId = retriedItems ? `structure-sync-retry-${Date.now()}` : `structure-sync-${Date.now()}`

  publishAppNotification({
    id: taskId,
    dedupeKey: taskId,
    kind: 'task',
    level: 'info',
    status: 'running',
    title: retriedItems
      ? translateOr('dataSync.retryFailedScriptsTitle', '重试失败脚本')
      : translateOr('dataSync.executeStructureSyncTitle', '执行结构同步'),
    message: translateOrWith('dataSync.executingScriptsMessage', `正在执行 ${scripts.length} 条同步脚本`, { count: scripts.length }),
    metadata: { operation: 'structure-sync', scriptCount: scripts.length }
  })

  try {
    const res = await executeSyncScripts({
      targetDataSourceId: targetDsId.value!,
      targetDatabaseName: targetDb.value,
      targetSchemaName: effectiveTargetSchema.value,
      scripts: scripts.map(item => item.sql)
    })
    const execution = ((res as any)?.data ?? res) as SyncExecuteResult
    if (retriedItems && executeResult.value) {
      // 重试只提交了失败项，将重试结果按原位置合并回完整结果集，避免成功项从界面消失
      const previous = executeResult.value
      const retriedByIndex = new Map(retriedItems.map((item, i) => [item.index, execution.results[i]]))
      const results = previous.results.map(item => {
        const retried = retriedByIndex.get(item.index)
        return retried ? { ...retried, index: item.index } : item
      })
      const success = results.filter(item => item.success).length
      executeResult.value = { total: results.length, success, failed: results.length - success, results }
    } else {
      executeResult.value = execution
    }
    step.value = 3

    try {
      await evictMetadataCache(targetDsId.value!)
      const verifyRes = await compareStructure({
        sourceDataSourceId: props.connectionId,
        sourceDatabaseName: props.database,
        sourceSchemaName: props.schemaName,
        targetDataSourceId: targetDsId.value!,
        targetDatabaseName: targetDb.value,
        targetSchemaName: effectiveTargetSchema.value,
        tableNames: selectedTables.value
      })
      postCompareResult.value = (verifyRes as any)?.data ?? verifyRes
    } catch (error: any) {
      verificationError.value = error?.message || translateOr('dataSync.metadataVerificationFailed', '目标 metadata 刷新或二次比较失败')
    }

    const successCount = executeResult.value.success
    const failCount = executeResult.value.failed
    const converged = structureConverged.value

    if (failCount > 0) {
      publishAppNotification({
        id: taskId,
        dedupeKey: taskId,
        kind: 'task',
        level: 'warning',
        status: 'completed',
        title: translateOr('dataSync.syncPartiallyFailedTitle', '结构同步部分失败'),
        message: translateOrWith('dataSync.syncCountsMessage', `${successCount} 条成功，${failCount} 条失败`, { success: successCount, failed: failCount }),
        metadata: { operation: 'structure-sync', successCount, failCount }
      })
      ElMessage.warning(translateOrWith('dataSync.syncPartiallyFailedMessage', `同步部分失败：成功 ${successCount} 条，失败 ${failCount} 条`, { success: successCount, failed: failCount }))
    } else if (verificationError.value) {
      publishAppNotification({
        id: taskId,
        dedupeKey: taskId,
        kind: 'task',
        level: 'warning',
        status: 'completed',
        title: translateOr('dataSync.syncVerificationFailedTitle', '结构同步完成但验证失败'),
        message: verificationError.value,
        metadata: { operation: 'structure-sync', successCount }
      })
      ElMessage.warning(translateOrWith('dataSync.verificationFailed', `SQL 已执行，但结构验证失败：${verificationError.value}`, { error: verificationError.value }))
    } else if (!converged) {
      const remainingDiffs = postCompareResult.value?.tableDiffs.length || 0
      publishAppNotification({
        id: taskId,
        dedupeKey: taskId,
        kind: 'task',
        level: 'warning',
        status: 'completed',
        title: translateOr('dataSync.syncNotConvergedTitle', '结构同步完成但未完全收敛'),
        message: translateOrWith('dataSync.remainingDifferencesMessage', `仍有 ${remainingDiffs} 个表存在差异`, { count: remainingDiffs }),
        metadata: { operation: 'structure-sync', successCount, remainingDiffs }
      })
      ElMessage.warning(translateOrWith('dataSync.syncNotConvergedMessage', `SQL 已执行，但二次比较仍有 ${remainingDiffs} 个表存在差异`, { count: remainingDiffs }))
    } else {
      publishAppNotification({
        id: taskId,
        dedupeKey: taskId,
        kind: 'task',
        level: 'success',
        status: 'completed',
        title: translateOr('dataSync.syncCompletedTitle', '结构同步已完成'),
        message: translateOrWith('dataSync.syncCompletedMessage', `${successCount} 条脚本全部执行成功，目标结构已收敛`, { count: successCount }),
        metadata: { operation: 'structure-sync', successCount }
      })
      ElMessage.success(translateOr('dataSync.syncSuccessMessage', '同步执行成功，目标结构已收敛'))
    }
  } catch (e: any) {
    const detail = e?.message || translateOr('dataSync.executeProcessError', '执行过程中发生错误')
    publishAppNotification({
      id: taskId,
      dedupeKey: taskId,
      kind: 'task',
      level: 'error',
      status: 'failed',
      title: translateOr('dataSync.syncFailedTitle', '结构同步失败'),
      message: detail
    })
    const messageDetail = unknownError(e)
    ElMessage.error(translateOrWith('dataSync.executeFailedMessage', `执行失败：${messageDetail}`, { error: messageDetail }))
  } finally {
    executing.value = false
  }
}

async function doExecute() {
  const scripts = (scriptResult.value?.scripts || []).filter((_, index) => scriptChecked.value[index])
  await executeScripts(scripts)
}

async function retryFailedScripts() {
  const failed = failedResults.value
  const scripts = failed.map((item, index) => ({
    type: 'RETRY_FAILED',
    label: translateOrWith('dataSync.retryScriptLabel', `重试失败脚本 ${index + 1}`, { index: index + 1 }),
    sql: item.sql
  }))
  await executeScripts(scripts, failed)
}

function copyAllScripts() {
  if (!scriptResult.value) return
  navigator.clipboard?.writeText(scriptResult.value.fullScript).then(
    () => ElMessage.success(translateOr('dataSync.copied', '已复制')),
    () => ElMessage.error(translateOr('dataSync.copyFailed', '复制失败'))
  )
}
</script>

<style scoped>
.ds-step { min-height: 200px; }
.ds-source-info { margin-bottom: 16px; }
.ds-target-form { margin-top: 12px; }
.ds-target-form .full { width: 100%; }
.ds-cross-warn { margin-top: 12px; }
.ds-loading {
  text-align: center;
  padding: 60px 0;
  color: var(--text-muted);
  font-size: 14px;
}
.ds-summary {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
  margin-bottom: 12px;
}
.ds-chip {
  display: inline-block;
  padding: 2px 10px;
  border-radius: 4px;
  font-size: 12px;
  background: var(--bg-elevated);
  border: 1px solid var(--border-color);
}
.ds-chip.ds-add { color: var(--el-color-success); border-color: var(--el-color-success-light-5); }
.ds-chip.ds-drop { color: var(--el-color-danger); border-color: var(--el-color-danger-light-5); }
.ds-chip.ds-modify { color: var(--el-color-warning); border-color: var(--el-color-warning-light-5); }
.ds-expand { padding: 8px 16px; }
.ds-expand-title { font-size: 12px; font-weight: 600; margin-bottom: 6px; color: var(--text-secondary); }
.ds-script-bar {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 8px;
  font-size: 12px;
  color: var(--text-secondary);
}
.ds-script-list { max-height: 420px; overflow-y: auto; }
.ds-script-item {
  display: flex;
  gap: 8px;
  padding: 8px;
  border: 1px solid var(--border-color);
  border-radius: 6px;
  margin-bottom: 6px;
  align-items: flex-start;
}
.ds-script-body { flex: 1; min-width: 0; }
.ds-script-label { font-size: 12px; color: var(--text-secondary); margin-bottom: 4px; }
.ds-script-sql {
  margin: 0;
  font-size: 11.5px;
  white-space: pre-wrap;
  word-break: break-word;
  color: var(--text-primary);
  line-height: 1.5;
}
.ds-exec-summary {
  display: flex;
  gap: 8px;
  margin-bottom: 12px;
}
</style>
