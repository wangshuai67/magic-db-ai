<template>
  <el-dialog
    :model-value="visible"
    @update:model-value="$emit('update:visible', $event)"
    :title="translateOr('dataImport.title', '数据导入')"
    width="860px"
    :close-on-click-modal="false"
    destroy-on-close
    class="import-wizard-dialog tool-form-dialog"
  >
    <template #header>
      <div class="iw-header">
        <span class="iw-header-icon" aria-hidden="true">
          <DIcon name="import" :size="18" />
        </span>
        <div class="iw-header-copy">
          <div class="iw-title">{{ translateOr('dataImport.title', '数据导入') }}</div>
          <div class="iw-sub">
            {{ selectedTable
              ? translateOrWith('dataImport.targetTable', `目标表：${selectedTable}`, { table: selectedTable })
              : translateOr('dataImport.wizardSubtitle', 'CSV / JSON / SQL 文件导入向导') }}
          </div>
        </div>
      </div>
    </template>

    <!-- 步骤指示器 -->
    <el-steps :active="step" align-center class="iw-steps tool-wizard-steps" finish-status="success">
      <el-step :title="translateOr('dataImport.steps.selectFile', '选择文件')" />
      <el-step :title="translateOr('dataImport.steps.previewData', '预览数据')" />
      <el-step :title="translateOr('dataImport.steps.fieldMapping', '字段映射')" />
      <el-step :title="translateOr('dataImport.steps.importOptions', '导入选项')" />
    </el-steps>

    <div class="iw-body">
      <!-- 步骤1: 文件选择 -->
      <div v-if="step === 0" class="iw-step">
        <el-form label-width="var(--tool-label-width)" class="iw-table-form">
          <el-form-item :label="translateOr('dataImport.targetTableLabel', '目标表')">
            <el-select
              v-model="selectedTable"
              :placeholder="translateOr('dataImport.selectTable', '请选择目标表')"
              :loading="loadingTableDetail"
              filterable
              size="default"
              class="iw-table-select"
              @change="onTableChange"
            >
              <el-option v-for="table in tableOptions" :key="table" :label="table" :value="table" />
            </el-select>
          </el-form-item>
          <el-form-item v-if="selectedTable">
            <span class="iw-table-columns">
              {{ loadingTableDetail
                ? translateOr('dataImport.table.loading', '正在加载表结构…')
                : translateOrWith('dataImport.table.columnCount', `目标表 ${currentTableColumns.length} 个字段`, { count: currentTableColumns.length }) }}
            </span>
          </el-form-item>
        </el-form>
        <el-upload
          ref="uploadRef"
          drag
          :auto-upload="false"
          :limit="1"
          accept=".csv,.json,.sql"
          :on-change="onFileChange"
          :on-remove="onFileRemove"
          class="iw-upload"
        >
          <el-icon class="el-icon--upload"><Upload /></el-icon>
          <div class="el-upload__text">
            {{ translateOr('dataImport.upload.dropOrChoose', '拖拽文件到此处，或') }}
            <em>{{ translateOr('dataImport.upload.choose', '点击选择') }}</em>
          </div>
          <template #tip>
            <div class="el-upload__tip">{{ translateOr('dataImport.upload.supportedTypes', '支持 CSV、JSON、SQL 脚本文件') }}</div>
          </template>
        </el-upload>
      </div>

      <!-- 步骤2: 预览 -->
      <div v-if="step === 1" class="iw-step">
        <div class="iw-info-bar">
          <span>{{ previewSummary }}</span>
          <span>{{ translateOrWith('dataImport.preview.columns', `列: ${preview.headers.length}`, { count: preview.headers.length }) }}</span>
          <span>{{ translateOrWith('dataImport.preview.file', `文件: ${fileName}`, { name: fileName }) }}</span>
        </div>
        <el-table :data="previewRows" border size="small" max-height="320" class="iw-preview-table">
          <el-table-column type="index" width="50" label="#" />
          <el-table-column v-for="h in preview.headers" :key="h" :prop="h" :label="h" min-width="100">
            <template #default="{ row }">
              <span class="iw-cell">{{ row[h] }}</span>
            </template>
          </el-table-column>
        </el-table>
      </div>

      <!-- 步骤3: 字段映射 -->
      <div v-if="step === 2" class="iw-step">
        <p class="iw-hint">{{ translateOr('dataImport.mapping.hint', '将源文件列映射到目标表列') }}</p>
        <el-table :data="mappings" border size="small" class="iw-map-table">
          <el-table-column :label="translateOr('dataImport.mapping.sourceColumn', '源列')" min-width="160">
            <template #default="{ row }">
              <span>{{ row.sourceName }}</span>
            </template>
          </el-table-column>
          <el-table-column :label="translateOr('dataImport.mapping.targetColumn', '目标列')" min-width="180">
            <template #default="{ row }">
              <el-select v-model="row.targetColumn" size="small" filterable clearable :placeholder="translateOr('dataImport.mapping.skip', '跳过')">
                <el-option v-for="c in currentTableColumns" :key="c" :label="c" :value="c" />
              </el-select>
            </template>
          </el-table-column>
          <el-table-column :label="translateOr('dataImport.mapping.sampleValue', '示例值')" min-width="150">
            <template #default="{ row }">
              <span class="iw-cell">{{ row.sampleValue }}</span>
            </template>
          </el-table-column>
        </el-table>
        <div class="iw-auto-map">
          <el-button size="small" @click="autoMap">
            <DIcon name="connect" :size="15" aria-hidden="true" />
            {{ translateOr('dataImport.mapping.autoMap', '自动映射') }}
          </el-button>
        </div>
      </div>

      <!-- 步骤4: 导入选项 + 执行 -->
      <div v-if="step === 3" class="iw-step">
        <el-form v-if="!isSqlFile" label-width="var(--tool-label-width)" class="iw-options-form">
          <el-form-item :label="translateOr('dataImport.options.importMode', '导入模式')">
            <el-select v-model="importMode" size="small">
              <el-option :label="translateOr('dataImport.options.append', '追加（INSERT）')" value="append" />
              <el-option :label="translateOr('dataImport.options.overwrite', '覆盖（DELETE + INSERT）')" value="overwrite" />
            </el-select>
          </el-form-item>
          <el-form-item :label="translateOr('dataImport.options.batchSize', '批大小')">
            <el-select v-model="batchSize" size="small">
              <el-option :label="50" :value="50" />
              <el-option :label="100" :value="100" />
              <el-option :label="500" :value="500" />
              <el-option :label="1000" :value="1000" />
            </el-select>
          </el-form-item>
          <el-alert
            v-if="importMode === 'overwrite'"
            :title="translateOr('dataImport.options.overwriteRisk', '覆盖模式会先清空目标表；若后续批次失败，表中可能只保留已成功写入的部分数据。')"
            type="warning"
            :closable="false"
            show-icon
            class="iw-mode-warning"
          />
        </el-form>

        <div class="iw-sql-preview tool-code-surface" v-if="generatedSql">
          <div class="iw-sql-header">
            <span>{{ isSqlFile
              ? translateOr('dataImport.options.pendingSql', '待执行 SQL（前500字符）')
              : translateOr('dataImport.options.generatedSql', '生成的 SQL（前500字符）') }}</span>
            <el-button size="small" text @click="copySql">
              <DIcon name="row_copy" :size="15" aria-hidden="true" />
              {{ translateOr('dataImport.options.copy', '复制') }}
            </el-button>
          </div>
          <pre class="iw-sql-code tool-code-text">{{ generatedSql.slice(0, 500) }}{{ generatedSql.length > 500 ? '…' : '' }}</pre>
        </div>

        <el-alert
          v-if="willRunInBackground && !backgroundTask"
          type="info"
          :closable="false"
          show-icon
          class="iw-background-hint"
          :title="backgroundHintTitle"
          :description="translateOr('dataImport.background.description', '逐批事务、尽力执行；可关闭窗口继续工作，完成或失败会在通知中心提醒。')"
        />

        <div v-if="backgroundTask" class="iw-background-task">
          <el-alert :title="backgroundTaskTitle" :type="backgroundTaskAlertType" :description="backgroundTask.currentStep || backgroundTask.errorMessage" :closable="false" show-icon />
          <el-progress :percentage="backgroundTask.progress" :status="backgroundTask.status === 'FAILED' ? 'exception' : undefined" />
          <div class="iw-result-detail">
            <span>{{ translateOrWith('dataImport.background.batches', `批次: ${backgroundTask.completedUnits}/${backgroundTask.totalUnits}`, { completed: backgroundTask.completedUnits, total: backgroundTask.totalUnits }) }}</span>
            <span>{{ translateOrWith('dataImport.background.successRows', `成功写入: ${backgroundTask.successRows}`, { count: backgroundTask.successRows }) }}</span>
            <span>{{ translateOrWith('dataImport.background.failedBatches', `失败批次: ${backgroundTask.failedUnits}`, { count: backgroundTask.failedUnits }) }}</span>
          </div>
          <div class="iw-background-actions">
            <el-button v-if="backgroundTask.cancelable" size="small" type="warning" plain @click="cancelBackgroundImport">{{ translateOr('dataImport.background.safeCancel', '安全取消') }}</el-button>
            <el-button v-if="backgroundTask.status === 'COMPLETED_WITH_ERRORS' && backgroundTask.failedUnits > 0" size="small" type="warning" plain :loading="executing" @click="retryBackgroundFailedBatches">{{ translateOr('dataImport.background.retryFailed', '只重试失败批次') }}</el-button>
          </div>
        </div>

        <div v-if="importResult" class="iw-result">
          <el-alert
            :title="resultTitle"
            :type="resultAlertType"
            :description="resultDescription"
            show-icon
            :closable="false"
          />
          <div class="iw-result-detail">
            <span>{{ isSqlFile
              ? translateOrWith('dataImport.result.totalStatements', `总语句: ${importResult.totalRows}`, { count: importResult.totalRows })
              : translateOrWith('dataImport.result.plannedRows', `计划行数: ${importResult.totalRows}`, { count: importResult.totalRows }) }}</span>
            <span>{{ isSqlFile
              ? translateOrWith('dataImport.result.successfulStatements', `成功语句: ${importResult.insertedRows}`, { count: importResult.insertedRows })
              : translateOrWith('dataImport.result.actualInserted', `实际写入: ${importResult.insertedRows}`, { count: importResult.insertedRows }) }}</span>
            <span>{{ translateOrWith('dataImport.result.failedRows', `失败: ${importResult.failedRows}`, { count: importResult.failedRows }) }}</span>
            <span v-if="!isSqlFile">{{ translateOrWith('dataImport.result.skippedRows', `跳过: ${importResult.skippedRows}`, { count: importResult.skippedRows }) }}</span>
            <span v-if="importResult.actualRows !== null">{{ translateOrWith('dataImport.result.currentRows', `数据库当前行数: ${importResult.actualRows}`, { count: importResult.actualRows }) }}</span>
          </div>

          <el-table v-if="importResult.batchResults.length" :data="importResult.batchResults" border size="small" max-height="240" class="iw-batch-table">
            <el-table-column type="index" :label="translateOr('dataImport.result.batch', '批次')" width="64" />
            <el-table-column :label="translateOr('dataImport.result.sourceRange', '来源范围')" min-width="120">
              <template #default="{ row }">
                {{ isSqlFile
                  ? translateOrWith('dataImport.result.statementRange', `语句 ${row.sourceStartRow}`, { start: row.sourceStartRow })
                  : translateOrWith('dataImport.result.fileRange', `文件行 ${row.sourceStartRow}-${row.sourceEndRow}`, { start: row.sourceStartRow, end: row.sourceEndRow }) }}
              </template>
            </el-table-column>
            <el-table-column prop="rowCount" :label="isSqlFile ? translateOr('dataImport.result.statementCount', '语句数') : translateOr('dataImport.result.plannedCount', '计划行数')" width="90" />
            <el-table-column prop="affectedRows" :label="isSqlFile ? translateOr('dataImport.result.successCount', '成功') : translateOr('dataImport.result.affectedRows', '影响行数')" width="90" />
            <el-table-column :label="translateOr('dataImport.result.status', '状态')" width="84">
              <template #default="{ row }">
                <el-tag :type="row.success ? 'success' : 'danger'" size="small">{{ row.success ? translateOr('dataImport.result.success', '成功') : translateOr('dataImport.result.failed', '失败') }}</el-tag>
              </template>
            </el-table-column>
            <el-table-column prop="error" :label="translateOr('dataImport.result.error', '错误')" min-width="220" show-overflow-tooltip />
          </el-table>

          <ul v-if="importResult.errors.length" class="iw-errors">
            <li v-for="(error, index) in importResult.errors" :key="index">{{ error }}</li>
          </ul>

          <el-button
            v-if="canRetryFailedBatches"
            type="warning"
            plain
            size="small"
            :loading="executing"
            @click="retryFailedBatches"
          >
            {{ translateOr('dataImport.background.retryFailed', '只重试失败批次') }}
          </el-button>
        </div>
      </div>
    </div>

    <template #footer>
      <div class="dlg-footer">
        <div>
          <el-button v-if="step > 0" class="dlg-btn" @click="previousStep">{{ translateOr('dataImport.actions.previous', '上一步') }}</el-button>
        </div>
        <div class="dlg-footer-right">
          <el-button class="dlg-btn" @click="$emit('update:visible', false)">{{ translateOr('dataImport.actions.cancel', '取消') }}</el-button>
          <el-button v-if="step < 3" type="primary" class="dlg-btn" :disabled="!canNext" :loading="step === 0 && readingFile" @click="nextStep">{{ translateOr('dataImport.actions.next', '下一步') }}</el-button>
          <el-button v-if="step === 3 && !importResult && !backgroundTask" type="primary" class="dlg-btn" :loading="executing" @click="executeImport">{{ translateOr('dataImport.actions.execute', '执行导入') }}</el-button>
        </div>
      </div>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { ref, computed, watch } from 'vue'
import { ElMessage } from 'element-plus'
import { Upload } from '@element-plus/icons-vue'
import type { UploadFile, UploadInstance } from 'element-plus'
import {
  detectDelimiter,
  generateImportSql,
  parseCsv,
  parseJson,
  parseSqlImport,
  previewImportFileHead,
  previewImportText,
  readFileAsText,
  type ImportBatchPlan,
  type ImportBatchResult,
  type ImportCell,
  type ImportPlan,
  type ImportPreview,
  type ImportResult,
} from '../../utils/importUtils'
import { executeSelect, executeSql, type SqlResult } from '../../api/sql'
import { quoteId } from '../../utils/dmlGenerator'
import {
  cancelImportTask,
  createImportTask,
  getImportBackgroundReasons,
  IMPORT_BACKGROUND_THRESHOLDS,
  retryImportTaskFailedBatches,
  shouldRunImportInBackground,
  trackImportTask,
  uploadImportTask,
  type ImportBackgroundMetrics,
  type ImportTask,
  type ImportTaskBatchInput,
} from '../../api/import-task'
import DIcon from '../DIcon.vue'
import { translateOr, translateOrWith } from '../../utils/i18nText'
import { getTableDetail } from '../../api/metadata'

const props = defineProps<{
  visible: boolean
  connectionId: number
  database: string
  schemaName?: string
  tableName?: string
  tables?: string[]
  tableColumns: string[]
  tableColumnTypes?: Record<string, string>
  dbType?: string
}>()

const emit = defineEmits<{
  'update:visible': [val: boolean]
  imported: []
}>()

const emptyPreview = (): ImportPreview => ({ fileType: null, totalRows: 0, headers: [], previewRows: [] })
const uploadRef = ref<UploadInstance>()
const step = ref(0)
const fileName = ref('')
const fileText = ref('')
const preview = ref<ImportPreview>(emptyPreview())
const parsedRows = ref<ImportCell[][]>([])
const mappings = ref<Array<{ sourceName: string; sourceIndex: number; targetColumn: string; sampleValue: ImportCell }>>([])
const importMode = ref<'append' | 'overwrite'>('append')
const batchSize = ref(100)
const executing = ref(false)
const importResult = ref<ImportResult | null>(null)
const importPlan = ref<ImportPlan | null>(null)
const generatedSql = ref('')
const readingFile = ref(false)
const selectedFileSize = ref(0)
const backgroundTask = ref<ImportTask | null>(null)
// 大文件直传模式：CSV/JSON 且达到后台阈值时保留原始 File，只读头部切片预览，
// 执行时直接 multipart 上传原文件，不整文件解析、不生成全量 SQL。
const directUploadFile = ref<File | null>(null)
let fileReadVersion = 0

// 表选择和列信息
const selectedTable = ref<string>('')
const currentTableColumns = ref<string[]>([])
const currentTableColumnTypes = ref<Record<string, string>>({})
const loadingTableDetail = ref(false)

// 调用方给了目标表但没给表清单时（对象树右键导入），至少保证当前表在选项里可见
const tableOptions = computed(() => {
  const list = props.tables ?? []
  if (selectedTable.value && !list.includes(selectedTable.value)) return [selectedTable.value, ...list]
  return list
})

const isSqlFile = computed(() => preview.value.fileType === 'sql')
// SQL 文件自带完整语句、不走字段映射，目标表非必需；CSV/JSON 必须先定目标表
const needsTargetTable = computed(() => !isSqlFile.value)
const canNext = computed(() => {
  if (step.value === 0) {
    if (needsTargetTable.value && !selectedTable.value) return false
    return (!!fileText.value || !!directUploadFile.value) && preview.value.totalRows > 0
  }
  if (step.value === 1) return preview.value.totalRows > 0
  if (step.value === 2) return mappings.value.some(mapping => mapping.targetColumn)
  return true
})

const previewRows = computed(() => {
  const headers = preview.value.headers
  return preview.value.previewRows.map(row => {
    const record: Record<string, ImportCell> = {}
    headers.forEach((header, index) => { record[header] = row[index] ?? null })
    return record
  })
})

const previewSummary = computed(() => {
  const unit = isSqlFile.value
    ? translateOr('dataImport.preview.statementUnit', '条语句')
    : translateOr('dataImport.preview.rowUnit', '行')
  if (preview.value.truncated) {
    const truncated = translateOr('dataImport.preview.truncated', '（大文件仅解析文件头部）')
    return translateOrWith(
      'dataImport.preview.head',
      `头部预览 ${preview.value.totalRows} ${unit}${truncated}`,
      { count: preview.value.totalRows, unit, truncated },
    )
  }
  return translateOrWith(
    'dataImport.preview.total',
    `共 ${preview.value.totalRows} ${unit}`,
    { count: preview.value.totalRows, unit },
  )
})

const resultAlertType = computed(() => {
  const result = importResult.value
  return result && result.failedRows === 0 && result.countMatched ? 'success' : 'warning'
})

const resultTitle = computed(() => {
  const result = importResult.value
  if (!result) return ''
  return isSqlFile.value
    ? translateOrWith('dataImport.result.executed', `成功执行 ${result.insertedRows} 条语句`, { count: result.insertedRows })
    : translateOrWith('dataImport.result.inserted', `实际写入 ${result.insertedRows} 行`, { count: result.insertedRows })
})

const resultDescription = computed(() => {
  const result = importResult.value
  if (!result) return ''
  if (result.failedRows > 0) {
    const unit = isSqlFile.value
      ? translateOr('dataImport.preview.statementUnit', '条语句')
      : translateOr('dataImport.preview.rowUnit', '行')
    return translateOrWith(
      'dataImport.result.failedDetail',
      `${result.failedRows} ${unit}失败，请查看批次明细`,
      { count: result.failedRows, unit },
    )
  }
  if (!result.countMatched) return translateOr('dataImport.result.countMismatch', '执行统计与数据库独立回查结果不一致，不能判定为完全成功')
  return isSqlFile.value
    ? translateOr('dataImport.result.allSqlSucceeded', '全部 SQL 语句执行成功')
    : translateOr('dataImport.result.countMatched', '执行统计与数据库行数回查一致')
})

const canRetryFailedBatches = computed(() => (
  !isSqlFile.value
  && !executing.value
  && Boolean(importResult.value?.batchResults.some(result => !result.success))
))

const backgroundMetrics = computed<ImportBackgroundMetrics>(() => ({
  fileSizeBytes: selectedFileSize.value,
  estimatedRows: preview.value.totalRows,
  batchCount: isSqlFile.value ? preview.value.totalRows : (importPlan.value?.batches.length ?? 0),
  sqlStatementCount: isSqlFile.value ? preview.value.totalRows : 0,
}))
const willRunInBackground = computed(() => shouldRunImportInBackground(backgroundMetrics.value))
const backgroundReasonText = computed(() => {
  const labels = {
    'file-size': translateOr('dataImport.background.reasonFileSize', '文件达到 10MB'),
    'estimated-rows': translateOr('dataImport.background.reasonRows', '数据达到 5 万行'),
    'batch-count': translateOr('dataImport.background.reasonBatches', '批次数达到 100'),
    'sql-statements': translateOr('dataImport.background.reasonStatements', 'SQL 语句达到 200 条'),
  } as const
  return getImportBackgroundReasons(backgroundMetrics.value)
    .map(reason => labels[reason])
    .join(translateOr('dataImport.background.reasonSeparator', '、'))
})
const backgroundHintTitle = computed(() => directUploadFile.value
  ? translateOrWith('dataImport.background.directHint', `将直接上传原文件后台导入（${backgroundReasonText.value}）`, { reason: backgroundReasonText.value })
  : translateOrWith('dataImport.background.taskHint', `将使用后台导入（${backgroundReasonText.value}）`, { reason: backgroundReasonText.value }))
const backgroundTaskAlertType = computed(() => backgroundTask.value?.status === 'FAILED' ? 'error' : backgroundTask.value?.status === 'COMPLETED_WITH_ERRORS' ? 'warning' : backgroundTask.value?.status === 'COMPLETED' ? 'success' : 'info')
const backgroundTaskTitle = computed(() => {
  const status = backgroundTask.value?.status
  if (status === 'COMPLETED') return translateOr('dataImport.background.completed', '后台导入已完成')
  if (status === 'COMPLETED_WITH_ERRORS') return translateOr('dataImport.background.partial', '后台导入部分完成')
  if (status === 'FAILED') return translateOr('dataImport.background.failed', '后台导入失败')
  if (status === 'CANCELED') return translateOr('dataImport.background.canceled', '后台导入已取消')
  if (status === 'CANCELING') return translateOr('dataImport.background.canceling', '正在安全停止后台导入')
  return translateOr('dataImport.background.running', '后台导入正在执行，可关闭窗口继续工作')
})

async function onTableChange(tableName: string): Promise<void> {
  // 换表后旧映射指向的是上一张表的列，必须失效重来
  mappings.value = []
  importPlan.value = null
  generatedSql.value = ''
  importResult.value = null
  if (!tableName) {
    currentTableColumns.value = []
    currentTableColumnTypes.value = {}
    return
  }
  loadingTableDetail.value = true
  try {
    const detail = await getTableDetail(
      props.connectionId,
      tableName,
      props.database,
      props.schemaName,
    )
    currentTableColumns.value = (detail.columns || []).map(column => column.columnName)
    currentTableColumnTypes.value = Object.fromEntries(
      (detail.columns || []).map(column => [column.columnName, column.dataType]),
    )
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : translateOr('dataImport.table.loadFailed', '加载表结构失败')
    ElMessage.error(message)
    currentTableColumns.value = []
    currentTableColumnTypes.value = {}
  } finally {
    loadingTableDetail.value = false
  }
}

function resetImportState(clearUpload = false): void {
  fileReadVersion += 1
  readingFile.value = false
  selectedFileSize.value = 0
  backgroundTask.value = null
  directUploadFile.value = null
  step.value = 0
  fileName.value = ''
  fileText.value = ''
  preview.value = emptyPreview()
  parsedRows.value = []
  mappings.value = []
  importResult.value = null
  importPlan.value = null
  generatedSql.value = ''
  importMode.value = 'append'
  batchSize.value = 100
  if (clearUpload) uploadRef.value?.clearFiles()
}

watch(() => props.visible, visible => {
  if (!visible) {
    resetImportState(true)
    return
  }
  // 调用方明确指定了目标表（如对象树右键导入）时沿用它并复用已加载的列信息；
  // 否则留空，由用户在第一步显式选择，不再默认落到第一张表。
  if (props.tableName) {
    selectedTable.value = props.tableName
    currentTableColumns.value = props.tableColumns
    currentTableColumnTypes.value = props.tableColumnTypes || {}
  } else {
    selectedTable.value = ''
    currentTableColumns.value = []
    currentTableColumnTypes.value = {}
  }
}, { immediate: true })

watch(
  () => [props.connectionId, props.database, props.schemaName],
  () => {
    if (props.visible && fileText.value) resetImportState(true)
  },
)

watch([importMode, batchSize], () => {
  if (step.value === 3 && !directUploadFile.value && !isSqlFile.value && mappings.value.some(mapping => mapping.targetColumn)) {
    buildSql()
    importResult.value = null
  }
})

function isDirectUploadCandidate(file: File, name: string): boolean {
  if (file.size < IMPORT_BACKGROUND_THRESHOLDS.fileSizeBytes) return false
  const ext = name.split('.').pop()?.toLowerCase()
  return ext === 'csv' || ext === 'json'
}

async function onFileChange(uploadFile: UploadFile) {
  const rawFile = uploadFile.raw
  if (!rawFile) return
  resetImportState()
  const currentReadVersion = ++fileReadVersion
  const selectedFileName = uploadFile.name
  fileName.value = selectedFileName
  selectedFileSize.value = rawFile.size
  readingFile.value = true
  try {
    if (isDirectUploadCandidate(rawFile, selectedFileName)) {
      const headPreview = await previewImportFileHead(rawFile)
      if (currentReadVersion !== fileReadVersion || !props.visible) return
      directUploadFile.value = rawFile
      preview.value = headPreview
      return
    }
    const text = await readFileAsText(rawFile)
    if (currentReadVersion !== fileReadVersion || !props.visible) return
    fileText.value = text
    preview.value = previewImportText(selectedFileName, text, props.dbType)
    if (preview.value.fileType === 'csv') {
      parsedRows.value = parseCsv(text, detectDelimiter(text)).rows
    } else if (preview.value.fileType === 'json') {
      parsedRows.value = parseJson(text).rows
    }
  } catch (error: unknown) {
    if (currentReadVersion !== fileReadVersion) return
    const message = error instanceof Error ? error.message : translateOr('dataImport.upload.unknownError', '未知错误')
    resetImportState(true)
    ElMessage.error(translateOrWith('dataImport.upload.readFailed', `文件读取失败：${message}`, { detail: message }))
  } finally {
    if (currentReadVersion === fileReadVersion) readingFile.value = false
  }
}

function onFileRemove() {
  resetImportState(false)
}

function nextStep() {
  if (step.value === 1 && isSqlFile.value) {
    generatedSql.value = fileText.value
    step.value = 3
    return
  }
  if (step.value === 1 && mappings.value.length === 0) {
    mappings.value = preview.value.headers.map((header, index) => ({
      sourceName: header,
      sourceIndex: index,
      targetColumn: '',
      sampleValue: preview.value.previewRows[0]?.[index] ?? null,
    }))
    autoMap()
  }
  if (step.value === 2 && !directUploadFile.value) buildSql()
  step.value++
}

function previousStep() {
  if (step.value === 3 && isSqlFile.value) step.value = 1
  else step.value--
}

function autoMap() {
  const normalizedColumns = currentTableColumns.value.map(column => column.toLowerCase())
  for (const mapping of mappings.value) {
    if (mapping.targetColumn) continue
    const normalized = mapping.sourceName.toLowerCase().replace(/[^a-z0-9_]/g, '_')
    const index = normalizedColumns.indexOf(normalized)
    if (index >= 0) mapping.targetColumn = currentTableColumns.value[index]
  }
}

function buildSql() {
  const activeMappings = mappings.value
    .filter(mapping => mapping.targetColumn)
    .map(mapping => ({ sourceIndex: mapping.sourceIndex, targetColumn: mapping.targetColumn, skip: false }))
  const plan = generateImportSql(preview.value.headers, parsedRows.value, {
    tableName: selectedTable.value,
    schemaName: props.schemaName,
    mappings: activeMappings,
    mode: importMode.value,
    batchSize: batchSize.value,
    skipHeader: true,
    skipRows: 0,
    dbType: props.dbType,
    columnTypes: currentTableColumnTypes.value,
  })
  importPlan.value = plan
  generatedSql.value = plan.sql
}

function isSqlResult(value: unknown): value is SqlResult {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const candidate = value as Partial<SqlResult>
  return typeof candidate.success === 'boolean'
    && (
      typeof candidate.executionTime === 'number'
      || typeof candidate.sqlType === 'string'
      || typeof candidate.updateCount === 'number'
      || typeof candidate.rowCount === 'number'
      || Array.isArray(candidate.columns)
      || Array.isArray(candidate.batchItems)
    )
}

function unwrapSqlResult(response: unknown): SqlResult {
  const result = isSqlResult(response)
    ? response
    : isSqlResult((response as { data?: unknown } | null)?.data)
      ? (response as { data: SqlResult }).data
      : null
  if (!result) throw new Error(translateOr('dataImport.result.sqlResponseInvalid', 'SQL 执行响应格式异常，无法读取执行结果'))

  const failedBatch = result.batchItems?.find(item => !item.success)
  if (!result.success || result.hasErrors || failedBatch) {
    throw new Error(failedBatch?.message || result.message || translateOr('dataImport.result.sqlFailedNoDetail', 'SQL 执行失败，后端未返回具体原因'))
  }
  return result
}

function affectedRows(result: SqlResult): number {
  if (typeof result.updateCount === 'number' && result.updateCount >= 0) return result.updateCount
  if (result.batchItems?.length) {
    return result.batchItems.reduce((sum, item) => sum + (item.success ? Math.max(0, item.updateCount ?? 0) : 0), 0)
  }
  return Math.max(0, result.rowCount ?? 0)
}

function qualifiedTableName(): string {
  const table = quoteId(selectedTable.value, props.dbType)
  return props.schemaName ? `${quoteId(props.schemaName, props.dbType)}.${table}` : table
}

async function executeStatement(sql: string): Promise<SqlResult> {
  const response = await executeSql({
    dataSourceId: props.connectionId,
    databaseName: props.database || undefined,
    schemaName: props.schemaName || undefined,
    sql,
    stopOnError: true,
    transactional: false,
  })
  return unwrapSqlResult(response)
}

async function queryTableCount(): Promise<number> {
  const response = await executeSelect({
    dataSourceId: props.connectionId,
    databaseName: props.database || undefined,
    schemaName: props.schemaName || undefined,
    sql: `SELECT COUNT(*) AS total FROM ${qualifiedTableName()}`,
    maxRows: 1,
  })
  const result = unwrapSqlResult(response)
  const row = result.data?.[0]
  const value = row?.total ?? row?.TOTAL ?? row?.['COUNT(*)'] ?? Object.values(row ?? {})[0]
  const count = Number(value)
  if (!Number.isFinite(count)) throw new Error(translateOrWith(
    'dataImport.result.countReadFailed',
    `数据库行数回查失败，无法识别 COUNT 结果：${String(value)}`,
    { value: String(value) },
  ))
  return count
}

async function runBatch(batch: ImportBatchPlan): Promise<ImportBatchResult> {
  try {
    const result = await executeStatement(batch.sql)
    return { ...batch, success: true, affectedRows: affectedRows(result) }
  } catch (error: unknown) {
    return {
      ...batch,
      success: false,
      affectedRows: 0,
      error: error instanceof Error ? error.message : String(error),
    }
  }
}

async function executeSqlFile(): Promise<ImportResult> {
  const statements = parseSqlImport(fileText.value, props.dbType)
  const batchResults: ImportBatchResult[] = []
  for (let index = 0; index < statements.length; index++) {
    const statement = statements[index]
    batchResults.push(await runBatch({
      index,
      sourceStartRow: index + 1,
      sourceEndRow: index + 1,
      rowCount: 1,
      sql: statement,
    }))
  }
  const failedRows = batchResults.filter(result => !result.success).length
  return {
    totalRows: statements.length,
    insertedRows: batchResults.filter(result => result.success).length,
    updatedRows: 0,
    skippedRows: 0,
    failedRows,
    actualRows: null,
    countMatched: failedRows === 0,
    errors: batchResults.flatMap(result => result.error ? [translateOrWith(
      'dataImport.result.statementError',
      `语句 ${result.index + 1}：${result.error}`,
      { index: result.index + 1, detail: result.error },
    )] : []),
    sql: fileText.value,
    batchResults,
  }
}

async function executeTabularImport(batches?: ImportBatchPlan[]): Promise<ImportResult> {
  if (!importPlan.value) buildSql()
  const plan = importPlan.value
  if (!plan || !plan.batches.length) throw new Error(plan?.errors[0] || translateOr('dataImport.result.noExecutableBatches', '没有可执行的导入批次'))
  const beforeCount = await queryTableCount()
  if (importMode.value === 'overwrite' && !batches) {
    await executeStatement(`DELETE FROM ${qualifiedTableName()}`)
  }
  const targetBatches = batches ?? plan.batches
  const batchResults: ImportBatchResult[] = []
  for (const batch of targetBatches) batchResults.push(await runBatch(batch))
  const insertedRows = batchResults.reduce((sum, result) => sum + result.affectedRows, 0)
  const failedRows = batchResults.reduce((sum, result) => sum + (result.success ? Math.max(0, result.rowCount - result.affectedRows) : result.rowCount), 0)
  const actualRows = await queryTableCount()
  const expectedRows = importMode.value === 'overwrite' && !batches ? insertedRows : beforeCount + insertedRows
  const countMatched = actualRows === expectedRows
  const errors = batchResults.flatMap(result => result.error
    ? [translateOrWith(
        'dataImport.result.fileBatchError',
        `文件行 ${result.sourceStartRow}-${result.sourceEndRow} 批次失败：${result.error}`,
        { start: result.sourceStartRow, end: result.sourceEndRow, detail: result.error },
      )]
    : [])
  if (!countMatched) errors.push(translateOrWith(
    'dataImport.result.expectedActualMismatch',
    `执行统计与数据库回查不一致：预计表中 ${expectedRows} 行，实际 ${actualRows} 行`,
    { expected: expectedRows, actual: actualRows },
  ))
  return {
    totalRows: targetBatches.reduce((sum, batch) => sum + batch.rowCount, 0),
    insertedRows,
    updatedRows: 0,
    skippedRows: plan.skippedRows,
    failedRows,
    actualRows,
    countMatched,
    errors,
    sql: targetBatches.map(batch => batch.sql).join('\n\n'),
    batchResults,
  }
}

function startBackgroundTaskTracking(task: ImportTask) {
  backgroundTask.value = task
  trackImportTask(task, updated => {
    if (props.visible) backgroundTask.value = updated
    if (updated.status === 'COMPLETED' || updated.status === 'COMPLETED_WITH_ERRORS') emit('imported')
  })
}

function buildBackgroundBatches(): ImportTaskBatchInput[] {
  if (isSqlFile.value) return parseSqlImport(fileText.value, props.dbType).map((sql, index) => ({ index, sourceStartRow: index + 1, sourceEndRow: index + 1, rowCount: 1, sql }))
  if (!importPlan.value) buildSql()
  return (importPlan.value?.batches ?? []).map(batch => ({ ...batch }))
}

async function executeBackgroundImport() {
  const batches = buildBackgroundBatches()
  if (!batches.length) throw new Error(translateOr('dataImport.background.noBatches', '没有可提交的后台导入批次'))
  const task = await createImportTask({
    dataSourceId: props.connectionId, databaseName: props.database || undefined, schemaName: props.schemaName || undefined, tableName: selectedTable.value || undefined,
    fileName: fileName.value, importType: (preview.value.fileType || 'csv').toUpperCase() as 'CSV' | 'JSON' | 'SQL', transactionMode: 'PER_BATCH_BEST_EFFORT',
    preludeSql: !isSqlFile.value && importMode.value === 'overwrite' ? `DELETE FROM ${qualifiedTableName()}` : undefined, batches,
  })
  startBackgroundTaskTracking(task)
  ElMessage.success(translateOr('dataImport.background.created', '文件较大，已转入后台导入；关闭窗口后仍会在通知中心更新进度'))
}

async function executeDirectUploadImport() {
  const file = directUploadFile.value
  if (!file) throw new Error(translateOr('dataImport.background.noUploadFile', '未选择要上传的导入文件'))
  const task = await uploadImportTask(file, {
    dataSourceId: props.connectionId,
    databaseName: props.database || undefined,
    schemaName: props.schemaName || undefined,
    tableName: selectedTable.value || undefined,
    fileName: fileName.value,
    importType: (preview.value.fileType === 'json' ? 'JSON' : 'CSV'),
    transactionMode: 'PER_BATCH_BEST_EFFORT',
    preludeSql: importMode.value === 'overwrite' ? `DELETE FROM ${qualifiedTableName()}` : undefined,
    batchSize: batchSize.value,
  })
  startBackgroundTaskTracking(task)
  ElMessage.success(translateOr('dataImport.background.directCreated', '大文件已直接上传并转入后台导入；关闭窗口后仍会在通知中心更新进度'))
}

async function executeImport() {
  if (executing.value) return
  if (!directUploadFile.value && !generatedSql.value.trim()) {
    ElMessage.warning(translateOr('dataImport.result.noExecutableSql', '没有可执行的 SQL'))
    return
  }
  executing.value = true
  importResult.value = null
  try {
    if (directUploadFile.value) { await executeDirectUploadImport(); return }
    if (willRunInBackground.value) { await executeBackgroundImport(); return }
    const result = isSqlFile.value ? await executeSqlFile() : await executeTabularImport()
    importResult.value = result
    if (result.failedRows > 0 || !result.countMatched) {
      ElMessage.warning(translateOrWith(
        'dataImport.result.importAnomaly',
        `导入存在异常：${result.failedRows} 行失败或数据库回查不一致，请查看批次明细`,
        { count: result.failedRows },
      ))
    } else {
      const count = result.actualRows ?? result.insertedRows
      ElMessage.success(translateOrWith(
        'dataImport.result.importSucceeded',
        `导入执行并回查成功，目标表当前 ${count} 行`,
        { count },
      ))
      emit('imported')
    }
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : translateOr('dataImport.result.importFailed', '导入失败')
    if (willRunInBackground.value || directUploadFile.value) {
      ElMessage.error(translateOrWith(
        'dataImport.background.createFailed',
        `后台导入任务创建失败：${message}`,
        { detail: message },
      ))
      return
    }
    importResult.value = { totalRows: preview.value.totalRows, insertedRows: 0, updatedRows: 0, skippedRows: 0, failedRows: preview.value.totalRows, actualRows: null, countMatched: false, errors: [message], sql: generatedSql.value, batchResults: [] }
    ElMessage.error(message)
  } finally { executing.value = false }
}

async function cancelBackgroundImport() {
  const task = backgroundTask.value
  if (!task?.cancelable) return
  try {
    backgroundTask.value = await cancelImportTask(task.taskId)
    ElMessage.info(translateOr('dataImport.background.cancelRequested', '已请求取消，将在当前批次安全停止'))
  } catch (error: unknown) {
    ElMessage.error(error instanceof Error ? error.message : translateOr('dataImport.background.cancelFailed', '取消后台导入失败'))
  }
}

async function retryBackgroundFailedBatches() {
  const task = backgroundTask.value
  if (!task || task.failedUnits <= 0) return
  executing.value = true
  try {
    const retried = await retryImportTaskFailedBatches(task.taskId)
    startBackgroundTaskTracking(retried)
    ElMessage.success(translateOr('dataImport.background.retryCreated', '已创建失败批次重试任务'))
  } catch (error: unknown) {
    ElMessage.error(error instanceof Error ? error.message : translateOr('dataImport.background.retryCreateFailed', '创建重试任务失败'))
  } finally { executing.value = false }
}

async function retryFailedBatches() {
  if (!importResult.value || isSqlFile.value || executing.value) return
  const previous = importResult.value
  const failed = previous.batchResults.filter(result => !result.success)
  if (!failed.length) return
  executing.value = true
  try {
    const retryResult = await executeTabularImport(failed)
    // 重试只执行了失败批次，按 index 合并回完整批次列表，保留之前成功批次的明细
    const retriedByIndex = new Map(retryResult.batchResults.map(result => [result.index, result]))
    const batchResults = previous.batchResults.map(result => retriedByIndex.get(result.index) ?? result)
    const insertedRows = batchResults.reduce((sum, result) => sum + result.affectedRows, 0)
    const failedRows = batchResults.reduce((sum, result) => sum + (result.success ? Math.max(0, result.rowCount - result.affectedRows) : result.rowCount), 0)
    const errors = batchResults.flatMap(result => result.error
      ? [translateOrWith(
          'dataImport.result.fileBatchError',
          `文件行 ${result.sourceStartRow}-${result.sourceEndRow} 批次失败：${result.error}`,
          { start: result.sourceStartRow, end: result.sourceEndRow, detail: result.error },
        )]
      : [])
    if (!retryResult.countMatched) errors.push(translateOrWith(
      'dataImport.result.currentCountMismatch',
      `执行统计与数据库回查不一致：数据库当前 ${retryResult.actualRows} 行`,
      { actual: retryResult.actualRows },
    ))
    importResult.value = {
      ...previous,
      insertedRows,
      failedRows,
      actualRows: retryResult.actualRows,
      countMatched: retryResult.countMatched,
      errors,
      batchResults,
    }
    if (importResult.value.failedRows === 0 && importResult.value.countMatched) {
      ElMessage.success(translateOr('dataImport.result.retrySucceeded', '失败批次重试成功'))
      emit('imported')
    } else {
      ElMessage.warning(translateOr('dataImport.result.retryPartial', '部分批次重试仍失败，请查看明细'))
    }
  } finally {
    executing.value = false
  }
}

async function copySql() {
  try {
    await navigator.clipboard.writeText(generatedSql.value)
    ElMessage.success(translateOr('dataImport.actions.sqlCopied', 'SQL 已复制'))
  } catch {
    ElMessage.error(translateOr('dataImport.actions.copyFailed', '复制失败'))
  }
}
</script>

<style scoped>
.iw-header {
  display: flex;
  align-items: center;
  min-width: 0;
  gap: 10px;
  padding-right: 36px;
}
.iw-header-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  flex: 0 0 32px;
  border: 1px solid color-mix(in srgb, var(--accent) 30%, transparent);
  border-radius: 9px;
  color: var(--accent);
  background: color-mix(in srgb, var(--accent) 12%, transparent);
}
.iw-header-copy { min-width: 0; }
.iw-title { font-size: 15px; font-weight: 650; line-height: 20px; }
.iw-sub {
  overflow: hidden;
  color: var(--text-secondary);
  font-size: 12px;
  line-height: 18px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.iw-body {
  min-height: 300px;
}

.iw-step {
  padding: 0 8px;
}

.iw-table-form {
  margin-bottom: 16px;
}

.iw-table-form :deep(.el-select) {
  width: 100%;
}

.iw-table-columns {
  color: var(--text-secondary);
  font-size: 12px;
}

.iw-upload {
  width: 100%;
}

.iw-info-bar {
  display: flex;
  gap: 16px;
  margin-bottom: 12px;
  color: var(--el-text-color-secondary);
  font-size: 13px;
}

.iw-preview-table {
  width: 100%;
}

.iw-cell {
  max-width: 160px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  display: block;
  font-size: 12px;
}

.iw-hint {
  margin: 0 0 8px;
  color: var(--el-text-color-secondary);
  font-size: 13px;
}

.iw-map-table {
  width: 100%;
}

.iw-auto-map {
  margin-top: 8px;
}

.iw-options-form {
  margin-bottom: 16px;
}

.iw-sql-preview {
  margin-bottom: 16px;
}

.iw-sql-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 8px;
  font-size: 13px;
  color: var(--el-text-color-secondary);
}

.iw-sql-code {
  margin: 0;
  font-size: 12px;
  line-height: 1.5;
  white-space: pre-wrap;
  word-break: break-all;
  color: var(--el-text-color-primary);
  max-height: 200px;
  overflow: auto;
}

.iw-background-hint,
.iw-background-task,
.iw-result { margin-top: 12px; }
.iw-background-task :deep(.el-progress) { margin-top: 12px; }
.iw-background-actions { display: flex; gap: 8px; margin-top: 12px; }

.iw-result-detail {
  display: flex;
  gap: 16px;
  margin-top: 8px;
  font-size: 13px;
  color: var(--el-text-color-secondary);
}

</style>

