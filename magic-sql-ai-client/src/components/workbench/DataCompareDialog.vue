<template>
  <el-dialog
    :model-value="visible"
    @update:model-value="$emit('update:visible', $event)"
    :title="translateOr('dataCompare.title', '数据对比')"
    width="920px"
    top="4vh"
    destroy-on-close
    :close-on-click-modal="false"
    class="tool-form-dialog"
  >
    <el-steps :active="step" finish-status="success" simple class="dc-steps tool-wizard-steps">
      <el-step :title="translateOr('dataCompare.stepSelectTable', '选择表')" />
      <el-step :title="translateOr('dataCompare.stepCompareResult', '对比结果')" />
      <el-step :title="translateOr('dataCompare.stepSyncScript', '同步脚本')" />
      <el-step :title="translateOr('dataCompare.stepExecuteResult', '执行结果')" />
    </el-steps>

    <!-- Step 0: Select source/target/table -->
    <div v-if="step === 0" class="dc-step">
      <el-descriptions :column="1" border size="small" class="dc-source-info">
        <el-descriptions-item :label="translateOr('dataCompare.sourceDataSource', '源数据源')">{{ translateOrWith('dataCompare.sourceDataSourceValue', `${sourceConnName}（${dbType}）`, { name: sourceConnName, dbType }) }}</el-descriptions-item>
        <el-descriptions-item :label="translateOr('dataCompare.sourceDatabase', '源数据库')">{{ database }}</el-descriptions-item>
      </el-descriptions>
      <el-form label-width="var(--tool-label-width)" class="dc-target-form">
        <el-form-item :label="translateOr('dataCompare.loadConfig', '加载配置')">
          <el-select v-model="loadedSyncProfileId" :placeholder="translateOr('dataCompare.selectSavedConfig', '选择已保存配置')" class="full" clearable @change="onLoadSyncProfile">
            <el-option v-for="p in syncProfiles" :key="p.id" :label="p.name" :value="p.id" />
          </el-select>
        </el-form-item>
        <el-form-item :label="translateOr('dataCompare.targetDataSource', '目标数据源')">
          <el-select v-model="targetDsId" :placeholder="translateOr('dataCompare.selectTargetDataSource', '选择目标数据源')" class="full" filterable>
            <el-option v-for="c in dsList" :key="c.id" :label="`${c.name} (${c.dbType})`" :value="c.id!" />
          </el-select>
        </el-form-item>
        <el-form-item :label="translateOr('dataCompare.targetDatabase', '目标数据库')">
          <el-select v-model="targetDb" :placeholder="translateOr('dataCompare.selectDatabase', '选择数据库')" class="full" :disabled="!targetDsId" :loading="dbLoading">
            <el-option v-for="d in targetDbOptions" :key="d" :label="d" :value="d" />
          </el-select>
        </el-form-item>
        <el-form-item v-if="targetSchemaRequired" :label="translateOr('dataCompare.targetSchema', '目标 Schema')">
          <el-select
            v-model="targetSchema"
            :placeholder="translateOr('dataCompare.selectSchema', '请选择 Schema')"
            class="full"
            :disabled="!targetDb"
            :loading="schemaLoading"
            filterable
            data-testid="data-compare-target-schema"
          >
            <el-option v-for="schema in targetSchemaOptions" :key="schema" :label="schema" :value="schema" />
          </el-select>
        </el-form-item>
        <el-form-item :label="translateOr('dataCompare.compareTables', '对比表')">
          <el-select v-model="selectedTableNames" :placeholder="translateOr('dataCompare.selectTables', '选择表（可多选）')" class="full" filterable multiple :disabled="!targetDsId" :loading="tablesLoading">
            <el-option v-for="t in sourceTables" :key="t" :label="t" :value="t" />
          </el-select>
        </el-form-item>
        <el-form-item :label="translateOr('dataCompare.options', '选项')">
          <el-checkbox v-model="sampleMode">{{ translateOr('dataCompare.sampleCompare', '抽样对比') }}</el-checkbox>
          <el-input-number v-if="sampleMode" v-model="maxRows" :min="100" :max="100000" :step="1000" size="small" style="margin-left: 8px" />
          <span v-if="sampleMode" class="dc-hint">{{ translateOr('dataCompare.rowsUnit', '行') }}</span>
        </el-form-item>
        <el-form-item>
          <el-checkbox v-model="useAllColumnsAsKey">{{ translateOr('dataCompare.allColumnsAsKey', '无主键时使用全部列作为标识') }}</el-checkbox>
        </el-form-item>
      </el-form>
      <el-alert v-if="crossDbType" type="warning" :closable="false" class="dc-cross-warn">
        {{ translateOrWith('dataCompare.crossDbWarning', `源（${dbType}）和目标（${targetDsDbType}）为不同数据库类型，生成脚本时注意方言差异`, { sourceType: dbType, targetType: targetDsDbType }) }}
      </el-alert>
    </div>

    <!-- Step 1: Compare results -->
    <div v-if="step === 1" class="dc-step">
      <div v-if="comparing" class="dc-loading">
        <el-icon class="is-loading"><Loading /></el-icon> {{ translateOr('dataCompare.comparing', '正在对比数据...') }}
      </div>
      <template v-else>
        <!-- Multi-table tab bar -->
        <el-tabs v-if="multiTableResults.length > 1" v-model="activeResultTab" type="card" class="dc-result-tabs" @tab-change="onResultTabChange">
          <el-tab-pane v-for="tcr in multiTableResults" :key="tcr.tableName" :label="tcr.tableName" :name="tcr.tableName">
            <template #label>
              <span>{{ tcr.tableName }}
                <el-tag v-if="tcr.error" type="danger" size="small">{{ translateOr('dataCompare.failed', '失败') }}</el-tag>
                <el-tag v-else-if="tcr.result" type="success" size="small">{{ translateOrWith('dataCompare.differences', `${tcr.result.summary?.addedRows + tcr.result.summary?.deletedRows + tcr.result.summary?.modifiedRows}差异`, { count: tcr.result.summary?.addedRows + tcr.result.summary?.deletedRows + tcr.result.summary?.modifiedRows }) }}</el-tag>
              </span>
            </template>
          </el-tab-pane>
        </el-tabs>
        <div v-if="compareResult" class="dc-result-header">
          <div class="dc-summary">
            <span class="dc-chip dc-add">{{ translateOrWith('dataCompare.addedRows', `+ 新增 ${compareResult.summary.addedRows} 行`, { count: compareResult.summary.addedRows }) }}</span>
            <span class="dc-chip dc-del">{{ translateOrWith('dataCompare.deletedRows', `- 删除 ${compareResult.summary.deletedRows} 行`, { count: compareResult.summary.deletedRows }) }}</span>
            <span class="dc-chip dc-mod">{{ translateOrWith('dataCompare.modifiedRows', `~ 修改 ${compareResult.summary.modifiedRows} 行`, { count: compareResult.summary.modifiedRows }) }}</span>
            <span class="dc-chip">{{ translateOrWith('dataCompare.unchangedRows', `= 一致 ${compareResult.summary.unchangedRows} 行`, { count: compareResult.summary.unchangedRows }) }}</span>
          </div>
          <div class="dc-row-info">
            {{ translateOrWith('dataCompare.sourceTargetRows', `源表 ${compareResult.sourceRowCount} 行 · 目标表 ${compareResult.targetRowCount} 行`, { sourceCount: compareResult.sourceRowCount, targetCount: compareResult.targetRowCount }) }}
            <span v-if="compareResult.truncated" class="dc-truncated">{{ translateOr('dataCompare.truncatedHint', '（差异超过 1000 行，仅显示部分）') }}</span>
          </div>
        </div>
        <el-alert v-if="compareResult && !compareResult.hasPrimaryKey" type="warning" :closable="false" class="dc-no-pk">
          {{ translateOr('dataCompare.noPrimaryKey', '该表没有主键，无法进行行级对比。请勾选"无主键时使用全部列作为标识"后重试。') }}
        </el-alert>
        <el-table
          v-if="compareResult && compareResult.hasPrimaryKey"
          ref="diffTableRef"
          :data="compareResult.diffs"
          border
          size="small"
          max-height="380"
          @selection-change="onRowSelect"
        >
          <el-table-column type="selection" width="45" />
          <el-table-column :label="translateOr('dataCompare.type', '类型')" width="80" align="center">
            <template #default="{ row }">
              <el-tag :type="rowDiffTagType(row.diffType)" size="small" effect="dark">{{ rowDiffLabel(row.diffType) }}</el-tag>
            </template>
          </el-table-column>
          <el-table-column :label="translateOr('dataCompare.primaryKeyValue', '主键值')" min-width="200">
            <template #default="{ row }">{{ formatPkValues(row.pkValues) }}</template>
          </el-table-column>
          <el-table-column :label="translateOr('dataCompare.diffColumns', '差异列')" min-width="160">
            <template #default="{ row }">{{ row.diffType === 'MODIFIED' ? (row.diffColumns || []).join(', ') : '' }}</template>
          </el-table-column>
          <el-table-column type="expand">
            <template #default="{ row }">
              <div class="dc-expand">
                <template v-if="row.diffType === 'ADDED'">
                  <div class="dc-expand-title">{{ translateOr('dataCompare.sourceRowData', '源端行数据') }}</div>
                  <el-descriptions :column="2" border size="small">
                    <el-descriptions-item v-for="col in Object.keys(row.rowData || {})" :key="col" :label="col">
                      {{ row.rowData![col] ?? 'NULL' }}
                    </el-descriptions-item>
                  </el-descriptions>
                </template>
                <template v-else-if="row.diffType === 'DELETED'">
                  <div class="dc-expand-title">{{ translateOr('dataCompare.targetRowData', '目标端行数据') }}</div>
                  <el-descriptions :column="2" border size="small">
                    <el-descriptions-item v-for="col in Object.keys(row.rowData || {})" :key="col" :label="col">
                      {{ row.rowData![col] ?? 'NULL' }}
                    </el-descriptions-item>
                  </el-descriptions>
                </template>
                <template v-else>
                  <div class="dc-expand-title">{{ translateOr('dataCompare.columnComparison', '逐列对比') }}</div>
                  <el-table :data="modifiedColDiffs(row)" border size="small">
                    <el-table-column prop="col" :label="translateOr('dataCompare.columnName', '列名')" width="140" />
                    <el-table-column :label="translateOr('dataCompare.sourceValue', '源端值')" min-width="180">
                      <template #default="{ row: r }">
                        <span :class="{ 'dc-val-diff': r.diff }">{{ r.source ?? 'NULL' }}</span>
                      </template>
                    </el-table-column>
                    <el-table-column :label="translateOr('dataCompare.targetValue', '目标端值')" min-width="180">
                      <template #default="{ row: r }">
                        <span :class="{ 'dc-val-diff': r.diff }">{{ r.target ?? 'NULL' }}</span>
                      </template>
                    </el-table-column>
                  </el-table>
                </template>
              </div>
            </template>
          </el-table-column>
        </el-table>
        <div v-if="selectedRows.length > 0" class="dc-selected-count">
          {{ translateOrWith('dataCompare.selectedDiffRows', `已选 ${selectedRows.length} 行差异`, { count: selectedRows.length }) }}
        </div>
      </template>
    </div>

    <!-- Step 2: Script preview -->
    <div v-if="step === 2" class="dc-step">
      <div v-if="generating" class="dc-loading">
        <el-icon class="is-loading"><Loading /></el-icon> {{ translateOr('dataCompare.generatingScript', '正在生成脚本...') }}
      </div>
      <template v-else>
        <div v-if="scriptResult" class="dc-script-stats">
          <span class="dc-chip dc-add">INSERT {{ insertCount }}</span>
          <span class="dc-chip dc-mod">UPDATE {{ updateCount }}</span>
          <span class="dc-chip dc-del">DELETE {{ deleteCount }}</span>
        </div>
        <el-table :data="scriptResult?.scripts || []" border size="small" max-height="380" @selection-change="onScriptSelect">
          <el-table-column type="selection" width="45" :selectable="() => true" />
          <el-table-column :label="translateOr('dataCompare.type', '类型')" width="100" align="center">
            <template #default="{ row }">
              <el-tag :type="scriptTagType(row.type)" size="small">{{ row.type }}</el-tag>
            </template>
          </el-table-column>
          <el-table-column prop="label" :label="translateOr('dataCompare.description', '描述')" min-width="200" />
          <el-table-column label="SQL" min-width="300">
            <template #default="{ row }">
              <pre class="dc-sql-preview tool-code-text">{{ row.sql }}</pre>
            </template>
          </el-table-column>
        </el-table>
        <div class="dc-script-actions">
          <el-button size="small" @click="copyAllScripts">{{ translateOr('dataCompare.copyAllScripts', '复制全部脚本') }}</el-button>
        </div>
      </template>
    </div>

    <!-- Step 3: Execute results -->
    <div v-if="step === 3" class="dc-step">
      <div v-if="executing" class="dc-loading">
        <el-icon class="is-loading"><Loading /></el-icon> {{ translateOr('dataCompare.executing', '正在执行...') }}
      </div>
      <template v-else>
        <div v-if="executeResult" class="dc-exec-summary">
          <span class="dc-chip dc-add">{{ translateOrWith('dataCompare.successCount', `成功 ${executeResult.success}`, { count: executeResult.success }) }}</span>
          <span class="dc-chip dc-del" v-if="executeResult.failed > 0">{{ translateOrWith('dataCompare.failedCount', `失败 ${executeResult.failed}`, { count: executeResult.failed }) }}</span>
          <span class="dc-chip">{{ translateOrWith('dataCompare.totalCount', `共 ${executeResult.total} 条`, { count: executeResult.total }) }}</span>
        </div>
        <el-table v-if="executeResult" :data="executeResult.results" border size="small" max-height="380">
          <el-table-column label="#" width="50" prop="index" />
          <el-table-column :label="translateOr('dataCompare.status', '状态')" width="70" align="center">
            <template #default="{ row }">
              <el-icon v-if="row.success" color="var(--success)"><CircleCheckFilled /></el-icon>
              <el-icon v-else color="var(--danger)"><CircleCloseFilled /></el-icon>
            </template>
          </el-table-column>
          <el-table-column prop="sql" label="SQL" min-width="300" show-overflow-tooltip />
          <el-table-column prop="error" :label="translateOr('dataCompare.error', '错误')" min-width="200" show-overflow-tooltip />
        </el-table>
      </template>
    </div>

    <el-collapse class="records-collapse">
      <el-collapse-item :title="translateOr('dataCompare.usageRecords', '使用记录')">
        <ToolUsageRecordList fixed-tool-type="DATA_COMPARE" />
      </el-collapse-item>
    </el-collapse>
    <template #footer>
      <div class="dlg-footer">
        <div>
          <el-button v-if="step > 0" class="dlg-btn" @click="step--">{{ translateOr('dataCompare.previous', '上一步') }}</el-button>
        </div>
        <div class="dlg-footer-right">
          <el-button v-if="step === 0" class="dlg-btn" @click="saveSyncProfileVisible = true">{{ translateOr('dataCompare.saveConfig', '保存配置') }}</el-button>
          <el-button class="dlg-btn" @click="$emit('update:visible', false)">{{ translateOr('dataCompare.close', '关闭') }}</el-button>
          <el-button v-if="step === 0" type="primary" class="dlg-btn" :disabled="!canCompare" @click="doCompare">{{ translateOr('dataCompare.startCompare', '开始对比') }}</el-button>
          <el-button v-if="step === 1 && compareResult?.hasPrimaryKey" type="primary" class="dlg-btn" :disabled="selectedRows.length === 0" @click="doGenerateScripts">{{ translateOr('dataCompare.generateSyncScript', '生成同步脚本') }}</el-button>
          <el-button v-if="step === 2" type="primary" class="dlg-btn" @click="doExecute">{{ translateOr('dataCompare.executeSync', '执行同步') }}</el-button>
        </div>
      </div>
    </template>

    <!-- Save profile dialog -->
    <el-dialog v-model="saveSyncProfileVisible" :title="translateOr('dataCompare.saveCompareConfig', '保存对比配置')" width="400px" append-to-body class="tool-form-dialog">
      <el-form label-width="80px">
        <el-form-item :label="translateOr('dataCompare.configName', '配置名称')">
          <el-input v-model="profileName" :placeholder="translateOr('dataCompare.inputConfigName', '输入配置名称')" />
        </el-form-item>
      </el-form>
      <template #footer>
        <div class="dlg-footer">
          <div></div>
          <div class="dlg-footer-right">
            <el-button class="dlg-btn" @click="saveSyncProfileVisible = false">{{ translateOr('dataCompare.cancel', '取消') }}</el-button>
            <el-button type="primary" class="dlg-btn" @click="doSaveSyncProfile">{{ translateOr('dataCompare.save', '保存') }}</el-button>
          </div>
        </div>
      </template>
    </el-dialog>
  </el-dialog>
</template>

<script setup lang="ts">
import { ref, computed, watch } from 'vue'
import { ElMessage } from 'element-plus'
import { Loading, CircleCheckFilled, CircleCloseFilled } from '@element-plus/icons-vue'
import { getDataSourceList } from '../../api/datasource'
import { getDatabases, getSchemas, getTables } from '../../api/metadata'
import { compareData, compareMultipleTables, generateDataSyncScripts, executeDataSyncScripts } from '../../api/data-compare'
import type { DataCompareResult, RowDiff, TableCompareResult } from '../../api/data-compare'
import type { SyncScriptResult, SyncExecuteResult } from '../../api/sync'
import { listSyncProfiles, saveSyncProfile, type DataSyncProfileVO } from '../../api/profile'
import { getSchemaStrategy } from '../../utils/dbSchemaStrategy'
import { isRelationalToolUnsupportedDbType } from '../../utils/dbTypeGuards'
import { translateOr, translateOrWith } from '../../utils/i18nText'
import { publishAppNotification } from '../../notifications/events'
import ToolUsageRecordList from '../tools/ToolUsageRecordList.vue'

const props = defineProps<{
  visible: boolean
  connectionId: number
  database: string
  schemaName?: string
  initialTableName?: string
  dbType: string
}>()

const emit = defineEmits<{
  (e: 'update:visible', val: boolean): void
  (e: 'executed'): void
}>()

const step = ref(0)
const dsList = ref<any[]>([])
const targetDsId = ref<number | null>(null)
const targetDb = ref('')
const targetSchema = ref('')
const selectedScripts = ref<any[]>([])
const targetDbOptions = ref<string[]>([])
const targetSchemaOptions = ref<string[]>([])
const dbLoading = ref(false)
const schemaLoading = ref(false)
const tablesLoading = ref(false)
let targetDatabaseLoadGeneration = 0
let targetSchemaLoadGeneration = 0
let pendingProfileTarget: { dataSourceId: number; databaseName: string; schemaName?: string } | null = null
const sourceTables = ref<string[]>([])
const tableName = ref('')
const selectedTableNames = ref<string[]>([])
const multiTableResults = ref<TableCompareResult[]>([])
const activeResultTab = ref('')
const sampleMode = ref(false)
const maxRows = ref(10000)
const useAllColumnsAsKey = ref(false)

const comparing = ref(false)
const generating = ref(false)
const executing = ref(false)
const compareResult = ref<DataCompareResult | null>(null)
const scriptResult = ref<SyncScriptResult | null>(null)
const executeResult = ref<SyncExecuteResult | null>(null)
const selectedRows = ref<RowDiff[]>([])
// ElTable 是泛型组件，InstanceType<typeof ElTable> 拿不到构造签名（TS2344）。
// 这里只用到 clearSelection，用结构类型即可，既过类型检查也保留方法名校验。
const diffTableRef = ref<{ clearSelection: () => void } | null>(null)
const syncProfiles = ref<DataSyncProfileVO[]>([])
const loadedSyncProfileId = ref<number | null>(null)
const saveSyncProfileVisible = ref(false)
const profileName = ref('')

const sourceConnName = computed(() => {
  const c = dsList.value.find(d => d.id === props.connectionId)
  return c ? c.name : String(props.connectionId)
})

const targetDsDbType = computed(() => {
  const c = dsList.value.find(d => d.id === targetDsId.value)
  return c ? c.dbType : ''
})

const crossDbType = computed(() => {
  if (!targetDsDbType.value) return false
  return props.dbType.toUpperCase() !== targetDsDbType.value.toUpperCase()
})

function relationalUnsupportedText(dbType?: string) {
  const label = dbType || translateOr('dataCompare.currentDataSource', '当前数据源')
  return translateOrWith(
    'dataCompare.unsupportedRelational',
    `${label} 不支持关系型数据库工具，请使用对应的 NoSQL/Kafka 专用能力。`,
    { dbType: label }
  )
}

const targetSchemaRequired = computed(() =>
  getSchemaStrategy(targetDsDbType.value) === 'CATALOG_THEN_SCHEMA'
)

const canCompare = computed(() =>
  targetDsId.value &&
  selectedTableNames.value.length > 0 &&
  (!targetSchemaRequired.value || targetSchema.value) &&
  !isRelationalToolUnsupportedDbType(props.dbType) &&
  !isRelationalToolUnsupportedDbType(targetDsDbType.value)
)

const insertCount = computed(() => scriptResult.value?.scripts.filter((s: any) => s.type === 'DATA_INSERT').length ?? 0)
const updateCount = computed(() => scriptResult.value?.scripts.filter((s: any) => s.type === 'DATA_UPDATE').length ?? 0)
const deleteCount = computed(() => scriptResult.value?.scripts.filter((s: any) => s.type === 'DATA_DELETE').length ?? 0)

// Load data source list and source tables when dialog opens
watch(() => props.visible, async (val) => {
  if (val) {
    step.value = 0
    targetDsId.value = null
    targetDb.value = ''
    targetDbOptions.value = []
    targetSchema.value = ''
    targetSchemaOptions.value = []
    targetDatabaseLoadGeneration += 1
    targetSchemaLoadGeneration += 1
    pendingProfileTarget = null
    compareResult.value = null
    scriptResult.value = null
    executeResult.value = null
    selectedRows.value = []
    loadedSyncProfileId.value = null
    profileName.value = ''
    try {
      const res = await getDataSourceList()
      dsList.value = (res as any)?.data ?? res ?? []
    } catch (error: any) {
      dsList.value = []
      ElMessage.error(`加载数据源失败，可能缺少读取权限：${error?.message || '请检查连接后重试'}`)
    }
    if (isRelationalToolUnsupportedDbType(props.dbType)) {
      ElMessage.warning(relationalUnsupportedText(props.dbType))
      sourceTables.value = []
    } else {
      try {
        const res = await getTables(props.connectionId, props.database, props.schemaName)
        sourceTables.value = (res as any)?.data ?? res ?? []
      } catch (error: any) {
        sourceTables.value = []
        ElMessage.error(`加载源表失败，可能缺少数据库读取权限：${error?.message || '请检查连接后重试'}`)
      }
    }
    selectedTableNames.value = props.initialTableName && sourceTables.value.includes(props.initialTableName)
      ? [props.initialTableName]
      : []
    try {
      const res = await listSyncProfiles()
      syncProfiles.value = (res as any)?.data ?? res ?? []
    } catch { syncProfiles.value = [] }
  }
})

// Load target databases when target DS changes. Generation guards prevent stale responses.
watch(targetDsId, async (val) => {
  const generation = ++targetDatabaseLoadGeneration
  targetSchemaLoadGeneration += 1
  targetDb.value = ''
  targetDbOptions.value = []
  targetSchema.value = ''
  targetSchemaOptions.value = []
  if (!val) return
  if (isRelationalToolUnsupportedDbType(targetDsDbType.value)) {
    ElMessage.warning(relationalUnsupportedText(targetDsDbType.value))
    return
  }
  dbLoading.value = true
  try {
    const res = await getDatabases(val)
    if (generation !== targetDatabaseLoadGeneration) return
    const databases = (res as any)?.data ?? res ?? []
    targetDbOptions.value = Array.isArray(databases) ? databases.filter(Boolean) : []
    const pending = pendingProfileTarget
    if (pending?.dataSourceId === val && pending.databaseName) {
      targetDb.value = pending.databaseName
    } else if (targetDbOptions.value.length === 1) {
      targetDb.value = targetDbOptions.value[0]
    }
  } catch (error: any) {
    if (generation === targetDatabaseLoadGeneration) {
      targetDbOptions.value = []
      ElMessage.error(`加载目标数据库失败，可能缺少数据库读取权限：${error?.message || '请检查连接后重试'}`)
    }
  } finally {
    if (generation === targetDatabaseLoadGeneration) dbLoading.value = false
  }
})

watch(targetDb, async value => {
  const generation = ++targetSchemaLoadGeneration
  targetSchema.value = ''
  targetSchemaOptions.value = []
  if (!value || !targetDsId.value || !targetSchemaRequired.value) return
  schemaLoading.value = true
  try {
    const res = await getSchemas(targetDsId.value, value)
    if (generation !== targetSchemaLoadGeneration) return
    const schemas = (res as any)?.data ?? res ?? []
    targetSchemaOptions.value = Array.isArray(schemas) ? schemas.filter(Boolean) : []
    const pending = pendingProfileTarget
    if (pending?.dataSourceId === targetDsId.value && pending.databaseName === value) {
      targetSchema.value = pending.schemaName || ''
      pendingProfileTarget = null
    } else if (props.schemaName && targetSchemaOptions.value.includes(props.schemaName)) {
      targetSchema.value = props.schemaName
    } else if (targetSchemaOptions.value.length === 1) {
      targetSchema.value = targetSchemaOptions.value[0]
    }
  } catch (error: any) {
    if (generation === targetSchemaLoadGeneration) {
      targetSchemaOptions.value = []
      ElMessage.error(`加载目标 Schema 失败，可能缺少数据库读取权限：${error?.message || '请检查连接后重试'}`)
    }
  } finally {
    if (generation === targetSchemaLoadGeneration) schemaLoading.value = false
  }
})

function rowDiffTagType(type: string) {
  if (type === 'ADDED') return 'success'
  if (type === 'DELETED') return 'danger'
  return 'warning'
}

function rowDiffLabel(type: string) {
  if (type === 'ADDED') return translateOr('dataCompare.rowAdded', '新增')
  if (type === 'DELETED') return translateOr('dataCompare.rowDeleted', '删除')
  return translateOr('dataCompare.rowModified', '修改')
}

function scriptTagType(type: string) {
  if (type === 'DATA_INSERT') return 'success'
  if (type === 'DATA_UPDATE') return 'warning'
  if (type === 'DATA_DELETE') return 'danger'
  return 'info'
}

function formatPkValues(pkValues: Record<string, any>) {
  if (!pkValues) return ''
  return Object.entries(pkValues).map(([k, v]) => `${k}=${v}`).join(', ')
}

function modifiedColDiffs(row: RowDiff) {
  const src = row.sourceValues || {}
  const tgt = row.targetValues || {}
  const allCols = new Set([...Object.keys(src), ...Object.keys(tgt)])
  const diffCols = new Set(row.diffColumns || [])
  return Array.from(allCols).map(col => ({
    col,
    source: src[col],
    target: tgt[col],
    diff: diffCols.has(col)
  }))
}

function onRowSelect(rows: RowDiff[]) {
  selectedRows.value = rows
}

function onScriptSelect(rows: any[]) {
  selectedScripts.value = rows
}

async function doCompare() {
  if (!targetDsId.value || selectedTableNames.value.length === 0) return
  if (targetSchemaRequired.value && !targetSchema.value) {
    ElMessage.warning(translateOr('dataCompare.selectSchema', '请选择 Schema'))
    return
  }
  if (isRelationalToolUnsupportedDbType(props.dbType)) {
    ElMessage.warning(relationalUnsupportedText(props.dbType))
    return
  }
  if (isRelationalToolUnsupportedDbType(targetDsDbType.value)) {
    ElMessage.warning(relationalUnsupportedText(targetDsDbType.value))
    return
  }
  comparing.value = true
  multiTableResults.value = []
  const taskId = `data-compare-${Date.now()}`
  const tableDesc = selectedTableNames.value.length === 1
    ? selectedTableNames.value[0]
    : translateOrWith('dataCompare.multipleTables', `${selectedTableNames.value.length} 张表`, { count: selectedTableNames.value.length })

  publishAppNotification({
    id: taskId,
    dedupeKey: taskId,
    kind: 'task',
    level: 'info',
    status: 'running',
    title: translateOr('dataCompare.compareRunningTitle', '数据对比进行中'),
    message: translateOrWith('dataCompare.compareRunningMessage', `正在对比 ${tableDesc}`, { tables: tableDesc }),
    metadata: { operation: 'data-compare', tableCount: selectedTableNames.value.length }
  })

  try {
    if (selectedTableNames.value.length === 1) {
      // Single table: use existing single-table flow
      const res = await compareData({
        sourceDataSourceId: props.connectionId,
        sourceDatabaseName: props.database,
        sourceSchemaName: props.schemaName,
        targetDataSourceId: targetDsId.value!,
        targetDatabaseName: targetDb.value || undefined,
        targetSchemaName: targetSchema.value || undefined,
        tableName: selectedTableNames.value[0],
        maxRows: sampleMode.value ? maxRows.value : undefined,
        useAllColumnsAsKey: useAllColumnsAsKey.value || undefined
      })
      compareResult.value = (res as any)?.data ?? res
      tableName.value = selectedTableNames.value[0]
    } else {
      // Multi-table batch compare
      const res = await compareMultipleTables({
        sourceDataSourceId: props.connectionId,
        sourceDatabaseName: props.database,
        sourceSchemaName: props.schemaName,
        targetDataSourceId: targetDsId.value!,
        targetDatabaseName: targetDb.value || undefined,
        targetSchemaName: targetSchema.value || undefined,
        tableNames: selectedTableNames.value,
        maxRows: sampleMode.value ? maxRows.value : undefined,
        useAllColumnsAsKey: useAllColumnsAsKey.value || undefined
      })
      multiTableResults.value = ((res as any)?.data ?? res)?.results ?? []
      // Set first result as active
      if (multiTableResults.value.length > 0 && multiTableResults.value[0].result) {
        compareResult.value = multiTableResults.value[0].result
        tableName.value = multiTableResults.value[0].tableName
        activeResultTab.value = multiTableResults.value[0].tableName
      }
    }

    const totalDiffs = multiTableResults.value.length > 1
      ? multiTableResults.value.reduce((sum, t) => sum + (t.result?.summary ?
          t.result.summary.addedRows + t.result.summary.deletedRows + t.result.summary.modifiedRows : 0), 0)
      : (compareResult.value?.summary ?
          compareResult.value.summary.addedRows + compareResult.value.summary.deletedRows + compareResult.value.summary.modifiedRows : 0)

    publishAppNotification({
      id: taskId,
      dedupeKey: taskId,
      kind: 'task',
      level: 'success',
      status: 'completed',
      title: translateOr('dataCompare.compareCompletedTitle', '数据对比已完成'),
      message: translateOrWith('dataCompare.compareCompletedMessage', `${tableDesc} · ${totalDiffs} 处差异`, { tables: tableDesc, count: totalDiffs }),
      metadata: { operation: 'data-compare', tableCount: selectedTableNames.value.length, totalDiffs }
    })

    step.value = 1
  } catch (e: any) {
    const error = e.message || String(e)
    publishAppNotification({
      id: taskId,
      dedupeKey: taskId,
      kind: 'task',
      level: 'error',
      status: 'failed',
      title: translateOr('dataCompare.compareFailedTitle', '数据对比失败'),
      message: e.message || translateOr('dataCompare.compareProcessError', '对比过程中发生错误')
    })
    ElMessage.error(translateOrWith('dataCompare.compareFailedMessage', `对比失败: ${error}`, { error }))
  } finally {
    comparing.value = false
  }
}

function onResultTabChange(tabName: string | number) {
  const tcr = multiTableResults.value.find(t => t.tableName === tabName)
  if (tcr) {
    compareResult.value = tcr.result
    tableName.value = tcr.tableName
    selectedRows.value = []
    diffTableRef.value?.clearSelection()
  }
}

async function doGenerateScripts() {
  if (selectedRows.value.length === 0) return
  generating.value = true
  try {
    const res = await generateDataSyncScripts({
      sourceDataSourceId: props.connectionId,
      sourceDatabaseName: props.database,
      sourceSchemaName: props.schemaName,
      targetDataSourceId: targetDsId.value!,
      targetDatabaseName: targetDb.value || undefined,
      targetSchemaName: targetSchema.value || undefined,
      tableName: tableName.value,
      selectedDiffs: selectedRows.value.map((r: RowDiff) => ({
        diffType: r.diffType,
        pkValues: r.pkValues,
        sourceValues: r.diffType === 'DELETED' ? undefined : (r.sourceValues || r.rowData)
      }))
    })
    scriptResult.value = (res as any)?.data ?? res
    step.value = 2
  } catch (e: any) {
    const error = e.message || String(e)
    ElMessage.error(translateOrWith('dataCompare.generateFailedMessage', `生成脚本失败: ${error}`, { error }))
  } finally {
    generating.value = false
  }
}

async function doExecute() {
  if (!scriptResult.value?.scripts.length) return
  const toRun = selectedScripts.value.length ? selectedScripts.value : scriptResult.value.scripts
  executing.value = true
  const taskId = `data-sync-execute-${Date.now()}`

  publishAppNotification({
    id: taskId,
    dedupeKey: taskId,
    kind: 'task',
    level: 'info',
    status: 'running',
    title: translateOr('dataCompare.syncRunningTitle', '执行数据同步'),
    message: translateOrWith('dataCompare.syncRunningMessage', `正在执行 ${toRun.length} 条同步脚本`, { count: toRun.length }),
    metadata: { operation: 'data-sync-execute', scriptCount: toRun.length }
  })

  try {
    const scripts = toRun.map((s: any) => s.sql)
    const res = await executeDataSyncScripts({
      targetDataSourceId: targetDsId.value!,
      targetDatabaseName: targetDb.value || undefined,
      targetSchemaName: targetSchema.value || undefined,
      scripts
    })
    executeResult.value = (res as any)?.data ?? res

    const successCount = executeResult.value?.results?.filter((r: any) => r.success).length || 0
    const failCount = (executeResult.value?.results?.length || 0) - successCount

    publishAppNotification({
      id: taskId,
      dedupeKey: taskId,
      kind: 'task',
      level: failCount > 0 ? 'warning' : 'success',
      status: 'completed',
      title: translateOr('dataCompare.syncCompletedTitle', '数据同步已完成'),
      message: failCount > 0
        ? translateOrWith('dataCompare.syncPartialMessage', `${successCount} 条成功，${failCount} 条失败`, { successCount, failCount })
        : translateOrWith('dataCompare.syncSuccessMessage', `${successCount} 条脚本全部执行成功`, { count: successCount }),
      metadata: { operation: 'data-sync-execute', successCount, failCount }
    })

    step.value = 3
    emit('executed')
  } catch (e: any) {
    const error = e.message || String(e)
    publishAppNotification({
      id: taskId,
      dedupeKey: taskId,
      kind: 'task',
      level: 'error',
      status: 'failed',
      title: translateOr('dataCompare.syncFailedTitle', '数据同步失败'),
      message: e.message || translateOr('dataCompare.syncProcessError', '执行过程中发生错误')
    })
    ElMessage.error(translateOrWith('dataCompare.executeFailedMessage', `执行失败: ${error}`, { error }))
  } finally {
    executing.value = false
  }
}

function onLoadSyncProfile(id: number | null) {
  if (!id) return
  const p = syncProfiles.value.find(s => s.id === id)
  if (!p) return
  const sameTarget = targetDsId.value === p.targetDatasourceId
  pendingProfileTarget = {
    dataSourceId: p.targetDatasourceId,
    databaseName: p.targetDatabase || '',
    schemaName: p.targetSchemaName
  }
  targetDsId.value = p.targetDatasourceId
  if (sameTarget) {
    const sameDatabase = targetDb.value === (p.targetDatabase || '')
    targetDb.value = p.targetDatabase || ''
    if (sameDatabase) {
      targetSchema.value = p.targetSchemaName || ''
      pendingProfileTarget = null
    }
  }
  if (p.tableNames?.length) {
    selectedTableNames.value = p.tableNames.filter(t => sourceTables.value.includes(t))
  }
}

async function doSaveSyncProfile() {
  if (!profileName.value.trim()) {
    ElMessage.warning(translateOr('dataCompare.inputConfigNameWarning', '请输入配置名称'))
    return
  }
  try {
    await saveSyncProfile({
      name: profileName.value.trim(),
      sourceDatasourceId: props.connectionId,
      sourceDatabase: props.database,
      sourceSchemaName: props.schemaName,
      targetDatasourceId: targetDsId.value!,
      targetDatabase: targetDb.value,
      targetSchemaName: targetSchema.value,
      tableNames: selectedTableNames.value,
    })
    ElMessage.success(translateOr('dataCompare.configSaved', '配置已保存'))
    saveSyncProfileVisible.value = false
    profileName.value = ''
    // Refresh list
    const res = await listSyncProfiles()
    syncProfiles.value = (res as any)?.data ?? res ?? []
  } catch (e: any) {
    const error = e.message || String(e)
    ElMessage.error(translateOrWith('dataCompare.saveFailedMessage', `保存失败: ${error}`, { error }))
  }
}

function copyAllScripts() {
  if (!scriptResult.value?.fullScript) return
  navigator.clipboard.writeText(scriptResult.value.fullScript)
  ElMessage.success(translateOr('dataCompare.copiedToClipboard', '已复制到剪贴板'))
}
</script>

<style scoped>
.dc-step { min-height: 200px; }
.dc-source-info { margin-bottom: 16px; }
.dc-target-form { margin-top: 12px; }
.dc-target-form .full { width: 100%; }
.dc-cross-warn, .dc-no-pk { margin-top: 12px; }
.dc-hint { margin-left: 4px; color: var(--text-muted); font-size: 12px; }
.dc-loading { text-align: center; padding: 40px; color: var(--text-muted); font-size: 14px; }
.dc-result-header { margin-bottom: 12px; }
.dc-summary { display: flex; gap: 8px; flex-wrap: wrap; margin-bottom: 6px; }
.dc-chip { display: inline-block; padding: 2px 10px; border-radius: 4px; font-size: 12px; background: var(--bg-elevated); color: var(--text-secondary); }
.dc-chip.dc-add { background: color-mix(in srgb, var(--success) 18%, var(--bg-elevated)); color: var(--success); }
.dc-chip.dc-del { background: color-mix(in srgb, var(--danger) 18%, var(--bg-elevated)); color: var(--danger); }
.dc-chip.dc-mod { background: color-mix(in srgb, var(--warning) 18%, var(--bg-elevated)); color: var(--warning); }
.dc-row-info { font-size: 12px; color: var(--text-muted); }
.dc-truncated { color: var(--warning); font-weight: 500; }
.dc-expand { padding: 8px 16px; }
.dc-expand-title { font-weight: 600; margin-bottom: 6px; font-size: 13px; }
.dc-val-diff { background: color-mix(in srgb, var(--warning) 18%, var(--bg-elevated)); padding: 0 4px; border-radius: 2px; color: var(--warning); }
.dc-selected-count { margin-top: 8px; font-size: 12px; color: var(--accent); }
.dc-script-stats { margin-bottom: 12px; display: flex; gap: 8px; }
.dc-script-actions { margin-top: 8px; text-align: right; }
.dc-sql-preview { margin: 0; font-size: 12px; white-space: pre-wrap; word-break: break-all; max-height: 60px; overflow: auto; }
.dc-exec-summary { margin-bottom: 12px; display: flex; gap: 8px; }
</style>
