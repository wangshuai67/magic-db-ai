<template>
  <div class="td-shell">
    <TableDesignerHeader
      v-model:close-after-execute="closeAfterExecute"
      :is-alter="isAlter"
      :table-name="tableName"
      :columns-count="columns.length"
      :can-execute-ddl="canExecuteDdl"
      :can-copy-ddl="canCopyDdl"
      :executing="executing"
      @ai-comments="runAiCommentGen"
      @copy-ddl="copyDdl"
      @execute="executeDdl"
      @close="$emit('close')"
    />

    <div class="td-body">
      <TableMetaForm
        v-model:table-name="tableName"
        v-model:table-comment="tableComment"
        :is-alter="isAlter"
        :mysql-family="isMySQLFam"
        :pg-family="isPGFam"
        :db-type="props.dbType"
        :table-options="tableOptions"
        :collation-options="collationOptions"
      />

      <el-tabs v-model="activeTab">
        <el-tab-pane name="columns">
          <template #label>
            <span class="td-tab-label">{{ translateOr('workbenchOutput.tableDesignerTabColumns', '列') }} <span class="td-tab-count">{{ visibleColumns.length }}</span></span>
          </template>
          <ColumnsEditor
            v-model:selected-column-id="selectedColId"
            v-model:selected-column-ids="selectedColIds"
            :columns="visibleColumns"
            :type-options="typeOptions"
            :cat="cat"
            :row-class-name="colRowClass"
            :mark-modified="markModified"
            :on-required-change="onRequiredChange"
            :on-type-change="onTypeChange"
            @add="addColumn"
            @remove="removeColumn"
            @move-up="moveColumnUp"
            @move-down="moveColumnDown"
          />
        </el-tab-pane>

        <el-tab-pane name="indices">
          <template #label>
            <span class="td-tab-label">{{ translateOr('workbenchOutput.tableDesignerTabIndexes', '索引') }} <span class="td-tab-count">{{ visibleIndices.length }}</span></span>
          </template>
          <IndexesEditor
            v-model:selected-index-id="selectedIdxId"
            v-model:selected-index-ids="selectedIdxIds"
            :indices="visibleIndices"
            :all-column-names="allColumnNames"
            :row-class-name="idxRowClass"
            :mark-modified="markIdxModified"
            @add="addIndex"
            @remove="removeIndex"
          />
        </el-tab-pane>

        <el-tab-pane name="foreignKeys">
          <template #label>
            <span class="td-tab-label">外键 <span class="td-tab-count">{{ visibleFks.length }}</span></span>
          </template>
          <ForeignKeysEditor
            v-model:selected-foreign-key-id="selectedFkId"
            v-model:selected-foreign-key-ids="selectedFkIds"
            :foreign-keys="visibleFks"
            :all-column-names="allColumnNames"
            :ref-table-list="refTableList"
            :ref-table-columns="refTableColumns"
            :rule-options="fkRuleOptions"
            :row-class-name="fkRowClass"
            :mark-modified="markFkModified"
            :on-ref-table-change="onRefTableChange"
            @add="addFk"
            @remove="removeFk"
          />
        </el-tab-pane>

        <el-tab-pane name="checks">
          <template #label>
            <span class="td-tab-label">CHECK <span class="td-tab-count">{{ visibleChecks.length }}</span></span>
          </template>
          <ChecksEditor
            v-model:selected-check-id="selectedChkId"
            v-model:selected-check-ids="selectedChkIds"
            :checks="visibleChecks"
            :row-class-name="chkRowClass"
            :mark-modified="markChkModified"
            @add="addCheck"
            @remove="removeCheck"
          />
        </el-tab-pane>

        <el-tab-pane v-if="isAlter" name="triggers">
          <template #label>
            <span class="td-tab-label">触发器 <span class="td-tab-count">{{ triggers.length }}</span></span>
          </template>
          <ReadOnlyObjectsEditor
            kind="triggers"
            :triggers="triggers"
            :sequences="sequences"
            @drop-trigger="dropTrigger"
          />
        </el-tab-pane>

        <el-tab-pane v-if="isAlter && showSequences" name="sequences">
          <template #label>
            <span class="td-tab-label">序列 <span class="td-tab-count">{{ sequences.length }}</span></span>
          </template>
          <ReadOnlyObjectsEditor
            kind="sequences"
            :triggers="triggers"
            :sequences="sequences"
          />
        </el-tab-pane>

        <el-tab-pane label="DDL 预览" name="ddl">
          <DdlPreviewPane
            v-model:mode="ddlPreviewMode"
            :ddl="displayedDdlPreview"
            :show-mode-switch="isAlter"
          />
        </el-tab-pane>
      </el-tabs>
    </div>

    <!-- AI 结果弹窗 -->
    <AiResultDialog
      :visible="aiDialogVisible"
      :title="aiDialogTitle"
      :content="aiDialogContent"
      :loading="aiDialogLoading"
      :error="aiDialogError"
      :show-execute="aiDialogShowExecute"
      :hint-text="aiDialogHint"
      :icon="aiDialogIcon"
      @execute="onAiDialogExecute"
      @close="closeAiDialog"
    />
  </div>
</template>

<script setup lang="ts">
import { ref, reactive, computed, watch, onMounted } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { translateOr } from '../../utils/i18nText'
import { getDbCategory, getColumnTypeOptions, getDefaultPrimaryKeyType } from '../../utils/dbColumnTypes'
import {
  type DesignerColumn,
  type DesignerIndex,
  type DesignerForeignKey,
  type DesignerCheckConstraint,
  type DesignerTableOptions,
  isMySQLFamily,
  isPGFamily,
  isOracleFamily,
  generateCreateTableSql,
  generateAlterTableSql,
  generateDropTriggerSql,
  createEmptyColumn,
  createEmptyIndex,
  createEmptyForeignKey,
  createEmptyCheckConstraint,
  columnVO2Designer,
  indexVO2Designer,
  foreignKeyVO2Designer,
} from '../../utils/ddlGenerator'
import { needsSchemaSelector } from '../../utils/dbSchemaStrategy'
import type { ColumnVO, IndexVO, TableDetail, TriggerVO, SequenceVO, SequenceMetadataRow } from '../../api/metadata'
import { getTables, getTableDetail, getSequences } from '../../api/metadata'
import { executeSql } from '../../api/sql'
import AiResultDialog from '../ai/AiResultDialog.vue'
import TableDesignerHeader from './table-designer/TableDesignerHeader.vue'
import TableMetaForm from './table-designer/TableMetaForm.vue'
import ColumnsEditor from './table-designer/ColumnsEditor.vue'
import IndexesEditor from './table-designer/IndexesEditor.vue'
import ForeignKeysEditor from './table-designer/ForeignKeysEditor.vue'
import ChecksEditor from './table-designer/ChecksEditor.vue'
import ReadOnlyObjectsEditor from './table-designer/ReadOnlyObjectsEditor.vue'
import DdlPreviewPane from './table-designer/DdlPreviewPane.vue'
import { useAiCommentDialog } from './table-designer/useAiCommentDialog'

const props = defineProps<{
  mode: 'create' | 'alter'
  connectionId: number
  database: string
  schemaName?: string
  dbType: string
  existingTable?: TableDetail | null
}>()

const emit = defineEmits<{
  close: []
  executed: []
}>()

const isAlter = computed(() => props.mode === 'alter')
/**
 * DDL 里要不要写 schema 前缀。
 *
 * 只有 PG / SQLServer / Oracle 这类按 schema 寻址的方言才写：
 * SQLServer 后端只切库不切 schema，不写前缀会把"在 sales 下建表"建到 dbo；
 * MySQL 系写了反而多余（库已由连接切换），SQLite 系写了直接报错。
 */
const ddlSchemaName = computed(() =>
  needsSchemaSelector(props.dbType) ? (props.schemaName || undefined) : undefined
)
const isMySQLFam = computed(() => isMySQLFamily(props.dbType))
const isPGFam = computed(() => isPGFamily(props.dbType))
const showSequences = computed(() => isPGFam.value || isOracleFamily(props.dbType))
const cat = computed(() => getDbCategory(props.dbType))
const typeOptions = computed(() => getColumnTypeOptions(props.dbType))

const fkRuleOptions = ['NO ACTION', 'CASCADE', 'RESTRICT', 'SET NULL', 'SET DEFAULT']

const collationOptions = computed(() => {
  const db = props.dbType.toUpperCase()
  if (isMySQLFam.value) {
    return [
      'utf8mb4_unicode_ci', 'utf8mb4_general_ci', 'utf8mb4_bin',
      'utf8_general_ci', 'utf8_bin', 'latin1_swedish_ci', 'latin1_general_ci',
      'ascii_general_ci', 'binary'
    ]
  }
  if (isPGFam.value) {
    return ['C', 'POSIX', 'en_US.utf8', 'zh_CN.utf8']
  }
  if (db === 'ORACLE' || db === 'DM' || db.includes('OCEANBASE_ORACLE')) {
    return ['BINARY_CI', 'BINARY_AI', 'USING_NLS_COMP']
  }
  return []
})

type DdlPreviewMode = 'changes' | 'full'

const activeTab = ref('columns')
const tableName = ref('')
const tableComment = ref('')
const columns = reactive<DesignerColumn[]>([])
const indices = reactive<DesignerIndex[]>([])
const foreignKeys = reactive<DesignerForeignKey[]>([])
const checkConstraints = reactive<DesignerCheckConstraint[]>([])
const triggers = ref<TriggerVO[]>([])
const sequences = ref<SequenceVO[]>([])
const tableOptions = reactive<DesignerTableOptions>({})
const selectedColId = ref<string | null>(null)
const selectedColIds = ref<string[]>([])
const selectedIdxId = ref<string | null>(null)
const selectedIdxIds = ref<string[]>([])
const selectedFkId = ref<string | null>(null)
const selectedFkIds = ref<string[]>([])
const selectedChkId = ref<string | null>(null)
const selectedChkIds = ref<string[]>([])
const ddlPreviewMode = ref<DdlPreviewMode>(props.mode === 'alter' ? 'changes' : 'full')
const executing = ref(false)
const closeAfterExecute = ref(false)

const {
  aiDialogVisible,
  aiDialogTitle,
  aiDialogContent,
  aiDialogLoading,
  aiDialogError,
  aiDialogShowExecute,
  aiDialogHint,
  aiDialogIcon,
  closeAiDialog,
  onAiDialogExecute,
  runAiCommentGen,
} = useAiCommentDialog({
  props,
  columns,
  tableName,
  emitExecuted: () => emit('executed'),
})

// Ref table/column data for FK editor
const refTableList = ref<string[]>([])
const refTableColumns = reactive<Record<string, string[]>>({})

const visibleColumns = computed(() => columns.filter(c => c._status !== 'deleted'))
const visibleIndices = computed(() => indices.filter(i => i._status !== 'deleted'))
const visibleFks = computed(() => foreignKeys.filter(f => f._status !== 'deleted'))
const visibleChecks = computed(() => checkConstraints.filter(c => c._status !== 'deleted'))
const allColumnNames = computed(() => columns.filter(c => c._status !== 'deleted' && c.columnName).map(c => c.columnName))

const hasAlterChanges = computed(() => columns.some(c => c._status !== 'unchanged')
  || indices.some(i => i._status !== 'unchanged')
  || foreignKeys.some(f => f._status !== 'unchanged')
  || checkConstraints.some(c => c._status !== 'unchanged')
  || tableComment.value !== oldTableComment
  || JSON.stringify(tableOptions) !== JSON.stringify(oldTableOptions))

const ddlValidationMessage = computed(() => {
  if (!tableName.value.trim()) return '请输入表名'
  if (visibleColumns.value.length === 0) return '至少需要一个列'

  const colNames = visibleColumns.value.map(c => c.columnName.trim())
  if (colNames.some(name => !name)) return '请填写所有列名'
  if (new Set(colNames.map(name => name.toLowerCase())).size !== colNames.length) return '列名不能重复'

  const incompleteIndex = visibleIndices.value.find(i => !i.indexName.trim() || i.columnNames.some(c => !c.trim()))
  if (incompleteIndex) return '请完善索引名称和索引列'

  const incompleteFk = visibleFks.value.find(f =>
    !f.columnName.trim() || !f.referencedTableName.trim() || !f.referencedColumnName.trim()
  )
  if (incompleteFk) return '请完善外键列和引用表/列'

  const incompleteCheck = visibleChecks.value.find(c => !c.checkClause.trim())
  if (incompleteCheck) return '请填写 CHECK 检查表达式'

  if (isAlter.value && !hasAlterChanges.value) return '没有变更'
  return ''
})

const canExecuteDdl = computed(() => !ddlValidationMessage.value && !!ddlPreview.value.trim())

// Old state for alter diff
let oldTableComment = ''
let oldColumns: ColumnVO[] = []
let oldIndices: IndexVO[] = []
let oldTableOptions: DesignerTableOptions = {}

function referencedSequenceNames(tableColumns: readonly ColumnVO[]): Set<string> {
  const names = new Set<string>()
  for (const column of tableColumns) {
    const match = column.defaultValue?.match(/nextval\s*\(\s*'([^']+)'(?:::regclass)?/i)
    if (!match) continue
    const qualifiedName = match[1].replace(/''/g, "'")
    const bareName = qualifiedName.split('.').pop()?.replace(/^"|"$/g, '').replace(/""/g, '"')
    if (bareName) names.add(bareName.toLowerCase())
  }
  return names
}

function normalizeSequence(row: SequenceMetadataRow): SequenceVO | null {
  const sequenceName = row.sequenceName ?? row.sequencename
  if (!sequenceName) return null
  return {
    sequenceName,
    startValue: row.startValue ?? row.start_value ?? null,
    increment: row.increment ?? row.increment_by ?? null,
    minValue: row.minValue ?? row.min_value ?? null,
    maxValue: row.maxValue ?? row.max_value ?? null,
    cycle: row.cycle ?? null,
    cacheSize: row.cacheSize ?? row.cache_size ?? null,
  }
}

// Initialize on mount + on existingTable change
async function initFromProps() {
  columns.length = 0
  indices.length = 0
  foreignKeys.length = 0
  checkConstraints.length = 0
  triggers.value = []
  sequences.value = []
  Object.keys(tableOptions).forEach(k => delete (tableOptions as any)[k])
  Object.keys(refTableColumns).forEach(k => delete refTableColumns[k])
  selectedColId.value = null
  selectedColIds.value = []
  selectedIdxId.value = null
  selectedIdxIds.value = []
  selectedFkId.value = null
  selectedFkIds.value = []
  selectedChkId.value = null
  selectedChkIds.value = []
  ddlPreviewMode.value = props.mode === 'alter' ? 'changes' : 'full'
  activeTab.value = 'columns'

  if (props.mode === 'alter' && props.existingTable) {
    const t = props.existingTable
    tableName.value = t.tableName
    tableComment.value = t.tableComment || ''
    oldTableComment = t.tableComment || ''
    oldColumns = t.columns || []
    oldIndices = t.indices || []
    for (const c of t.columns || []) columns.push(columnVO2Designer(c))
    for (const i of t.indices || []) indices.push(indexVO2Designer(i))
    for (const fk of t.foreignKeys || []) foreignKeys.push(foreignKeyVO2Designer(fk))
    for (const chk of t.checkConstraints || []) {
      checkConstraints.push({
        id: `chk-${checkConstraints.length + 1}`,
        constraintName: chk.constraintName,
        checkClause: chk.checkClause,
        _status: 'unchanged' as const,
        _origConstraintName: chk.constraintName,
      })
    }
    triggers.value = t.triggers || []
    if (t.tableOptions) {
      if (t.tableOptions.engine) tableOptions.engine = t.tableOptions.engine
      if (t.tableOptions.charset) tableOptions.charset = t.tableOptions.charset
      if (t.tableOptions.collation) tableOptions.collation = t.tableOptions.collation
      if (t.tableOptions.tablespace) tableOptions.tablespace = t.tableOptions.tablespace
      if (t.tableOptions.fillfactor) tableOptions.fillfactor = t.tableOptions.fillfactor
      oldTableOptions = { ...tableOptions }
    }
    // PostgreSQL exposes schema-level sequences separately; only retain sequences
    // referenced by this table's column defaults so every designer stays table-scoped.
    if (isPGFam.value) {
      try {
        const referencedNames = referencedSequenceNames(t.columns || [])
        const response = await getSequences(props.connectionId, props.schemaName)
        const rows = ((response as any)?.data ?? response ?? []) as SequenceMetadataRow[]
        sequences.value = rows
          .map(normalizeSequence)
          .filter((sequence): sequence is SequenceVO =>
            sequence !== null && referencedNames.has(sequence.sequenceName.toLowerCase()))
      } catch {
        sequences.value = []
      }
    }
  } else {
    tableName.value = ''
    tableComment.value = ''
    oldTableComment = ''
    oldColumns = []
    oldIndices = []
    oldTableOptions = {}
    const c = createEmptyColumn()
    c.columnName = 'id'
    c.dataType = getDefaultPrimaryKeyType(props.dbType)
    c.columnSize = null
    c.primaryKey = true
    c.autoIncrement = true
    c.nullable = false
    c._required = true
    columns.push(c)
  }

  // Load ref tables for FK editor
  try {
    const res = await getTables(props.connectionId, props.database, props.schemaName)
    refTableList.value = (res as any)?.data ?? res ?? []
  } catch {
    refTableList.value = []
  }
}

onMounted(() => { initFromProps() })
watch(() => props.existingTable, () => { if (props.mode === 'alter') initFromProps() })

// Load columns for a referenced table when selected
async function onRefTableChange(fk: DesignerForeignKey) {
  markFkModified(fk)
  fk.referencedColumnName = ''
  if (!fk.referencedTableName || refTableColumns[fk.referencedTableName]) return
  try {
    const res = await getTableDetail(props.connectionId, fk.referencedTableName, props.database, props.schemaName)
    const detail = (res as any)?.data ?? res
    refTableColumns[fk.referencedTableName] = (detail?.columns || []).map((c: any) => c.columnName)
  } catch {
    refTableColumns[fk.referencedTableName] = []
  }
}

// DDL preview
const ddlPreview = computed(() => {
  if (ddlValidationMessage.value) return `-- ${ddlValidationMessage.value}`

  if (isAlter.value) {
    return generateAlterTableSql(
      tableName.value, tableComment.value, oldTableComment,
      columns, indices, props.dbType, oldColumns, oldIndices,
      foreignKeys, checkConstraints, tableOptions, oldTableOptions, ddlSchemaName.value
    )
  }
  return generateCreateTableSql(
    tableName.value, tableComment.value, columns, indices, props.dbType,
    foreignKeys, checkConstraints, tableOptions, ddlSchemaName.value
  )
})

const fullDdlPreview = computed(() => {
  const validationMessage = ddlValidationMessage.value
  if (validationMessage && validationMessage !== '没有变更') return `-- ${validationMessage}`

  return generateCreateTableSql(
    tableName.value, tableComment.value, columns, indices, props.dbType,
    foreignKeys, checkConstraints, tableOptions, ddlSchemaName.value
  )
})

const displayedDdlPreview = computed(() =>
  ddlPreviewMode.value === 'full' ? fullDdlPreview.value : ddlPreview.value
)

const canCopyDdl = computed(() => {
  const sql = displayedDdlPreview.value.trim()
  return Boolean(sql && !sql.startsWith('--'))
})

function markModified(col: DesignerColumn) {
  if (col._status === 'unchanged') col._status = 'modified'
}
function onRequiredChange(col: DesignerColumn) {
  col.nullable = !col._required
  // 设置必填时，清除矛盾的 NULL 默认值
  if (col._required && (col.defaultValue === 'NULL' || col.defaultValue === null || col.defaultValue === '')) {
    col.defaultValue = null
  }
  markModified(col)
}
function markIdxModified(idx: DesignerIndex) {
  if (idx._status === 'unchanged') idx._status = 'modified'
}
function markFkModified(fk: DesignerForeignKey) {
  if (fk._status === 'unchanged') fk._status = 'modified'
}
function markChkModified(chk: DesignerCheckConstraint) {
  if (chk._status === 'unchanged') chk._status = 'modified'
}

// Column operations
function addColumn() { columns.push(createEmptyColumn(props.dbType)) }
function removeColumn() {
  const targetIds = selectedColIds.value.length
    ? [...selectedColIds.value]
    : selectedColId.value
      ? [selectedColId.value]
      : []
  if (!targetIds.length) return

  const targetIdSet = new Set(targetIds)
  for (let index = columns.length - 1; index >= 0; index -= 1) {
    const col = columns[index]
    if (!targetIdSet.has(col.id)) continue
    if (isAlter.value && col._status !== 'new') {
      col._status = 'deleted'
    } else {
      columns.splice(index, 1)
    }
  }
  selectedColId.value = null
  selectedColIds.value = []
}
function moveColumnUp() {
  if (selectedColIds.value.length > 1) return
  const idx = columns.findIndex(c => c.id === selectedColId.value)
  if (idx <= 0) return
  ;[columns[idx - 1], columns[idx]] = [columns[idx], columns[idx - 1]]
}
function moveColumnDown() {
  if (selectedColIds.value.length > 1) return
  const idx = columns.findIndex(c => c.id === selectedColId.value)
  if (idx < 0 || idx >= columns.length - 1) return
  ;[columns[idx], columns[idx + 1]] = [columns[idx + 1], columns[idx]]
}

// Index operations
function addIndex() { indices.push(createEmptyIndex()) }
function removeIndex() {
  const targetIds = selectedIdxIds.value.length
    ? [...selectedIdxIds.value]
    : selectedIdxId.value
      ? [selectedIdxId.value]
      : []
  if (!targetIds.length) return

  const targetIdSet = new Set(targetIds)
  for (let index = indices.length - 1; index >= 0; index -= 1) {
    const idx = indices[index]
    if (!targetIdSet.has(idx.id)) continue
    if (isAlter.value && idx._status !== 'new') {
      idx._status = 'deleted'
    } else {
      indices.splice(index, 1)
    }
  }
  selectedIdxId.value = null
  selectedIdxIds.value = []
}

// FK operations
function addFk() { foreignKeys.push(createEmptyForeignKey()) }
function removeFk() {
  const targetIds = selectedFkIds.value.length
    ? [...selectedFkIds.value]
    : selectedFkId.value
      ? [selectedFkId.value]
      : []
  if (!targetIds.length) return

  const targetIdSet = new Set(targetIds)
  for (let index = foreignKeys.length - 1; index >= 0; index -= 1) {
    const fk = foreignKeys[index]
    if (!targetIdSet.has(fk.id)) continue
    if (isAlter.value && fk._status !== 'new') {
      fk._status = 'deleted'
    } else {
      foreignKeys.splice(index, 1)
    }
  }
  selectedFkId.value = null
  selectedFkIds.value = []
}

// CHECK operations
function addCheck() { checkConstraints.push(createEmptyCheckConstraint()) }
function removeCheck() {
  const targetIds = selectedChkIds.value.length
    ? [...selectedChkIds.value]
    : selectedChkId.value
      ? [selectedChkId.value]
      : []
  if (!targetIds.length) return

  const targetIdSet = new Set(targetIds)
  for (let index = checkConstraints.length - 1; index >= 0; index -= 1) {
    const chk = checkConstraints[index]
    if (!targetIdSet.has(chk.id)) continue
    if (isAlter.value && chk._status !== 'new') {
      chk._status = 'deleted'
    } else {
      checkConstraints.splice(index, 1)
    }
  }
  selectedChkId.value = null
  selectedChkIds.value = []
}

// Trigger drop
async function dropTrigger(trigger: TriggerVO) {
  try {
    const sql = generateDropTriggerSql(trigger.triggerName, tableName.value, props.dbType, props.schemaName || undefined)
    await ElMessageBox.confirm(`确认执行以下删除语句？\n\n${sql}`, '删除触发器', { type: 'warning' })
    const result = await executeSql({
      dataSourceId: props.connectionId,
      databaseName: props.database || undefined,
      schemaName: props.schemaName || undefined,
      sql,
    })
    if (!result?.success) {
      throw new Error(result?.message || 'DDL 执行失败')
    }
    ElMessage.success('触发器已删除')
    triggers.value = triggers.value.filter(t => t.triggerName !== trigger.triggerName)
    emit('executed')
  } catch { /* cancelled or error */ }
}

function onTypeChange(col: DesignerColumn) {
  markModified(col)
  if (!cat.value.hasSize(col.dataType)) {
    col.columnSize = null
    col.decimalDigits = null
  } else if (col.columnSize == null) {
    col.columnSize = 255
  }
}

function colRowClass({ row }: { row: DesignerColumn }) {
  return row._status === 'deleted' ? 'td-row-deleted' : row._status !== 'unchanged' ? 'td-row-changed' : ''
}
function idxRowClass({ row }: { row: DesignerIndex }) {
  return row._status === 'deleted' ? 'td-row-deleted' : row._status !== 'unchanged' ? 'td-row-changed' : ''
}
function fkRowClass({ row }: { row: DesignerForeignKey }) {
  return row._status === 'deleted' ? 'td-row-deleted' : row._status !== 'unchanged' ? 'td-row-changed' : ''
}
function chkRowClass({ row }: { row: DesignerCheckConstraint }) {
  return row._status === 'deleted' ? 'td-row-deleted' : row._status !== 'unchanged' ? 'td-row-changed' : ''
}

async function copyDdl() {
  if (!canCopyDdl.value) {
    ElMessage.warning(ddlValidationMessage.value || '暂无可复制的 DDL')
    return
  }
  try {
    await navigator.clipboard.writeText(displayedDdlPreview.value)
    ElMessage.success('DDL 已复制到剪贴板')
  } catch {
    ElMessage.error('复制失败')
  }
}

async function executeDdl() {
  const sql = ddlPreview.value.trim()
  if (!canExecuteDdl.value || !sql || sql.startsWith('--')) {
    ElMessage.warning(ddlValidationMessage.value || '暂无可执行的 DDL')
    return
  }

  try {
    await ElMessageBox.confirm(
      `即将执行以下 DDL：\n\n${sql.length > 500 ? sql.slice(0, 500) + '…' : sql}`,
      '确认执行',
      { confirmButtonText: '执行', cancelButtonText: '取消', type: 'warning', customStyle: { whiteSpace: 'pre-wrap' } }
    )
  } catch { return }

  executing.value = true
  try {
    const result = await executeSql({
      dataSourceId: props.connectionId,
      databaseName: props.database || undefined,
      schemaName: props.schemaName || undefined,
      sql,
    })
    if (!result?.success) {
      throw new Error(result?.message || 'DDL 执行失败')
    }
    ElMessage.success(isAlter.value ? '保存成功' : 'CREATE 执行成功')
    emit('executed')
    // 新建表：执行后关闭设计器；修改表：保留设计器，由父组件重新加载表结构后刷新为已保存状态
    if (!isAlter.value || closeAfterExecute.value) emit('close')
  } catch (e: any) {
    ElMessage.error(e?.message || 'DDL 执行失败')
  } finally {
    executing.value = false
  }
}
</script>

<style scoped>
.td-shell {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
  overflow: hidden;
}
:deep(.td-header) {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 4px 8px;
  border-bottom: 1px solid var(--el-border-color);
  flex: 0 0 auto;
  overflow: hidden;
  background: var(--el-bg-color);
}
:deep(.td-header .el-button) { flex-shrink: 0; }
:deep(.td-title) { font-size: 13px; font-weight: 600; white-space: nowrap; }
:deep(.td-sub) { color: var(--el-text-color-secondary); font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
:deep(.td-spacer) { flex: 1; min-width: 0; }
:deep(.td-close-after) {
  flex-shrink: 0;
  margin-right: 2px;
}

.td-body {
  flex: 1;
  min-height: 0;
  overflow: auto;
  padding: 0 6px 6px;
}
:deep(.td-top-form) {
  margin: 6px 0 4px;
}
.td-body :deep(.td-top-form .el-form-item) {
  margin-bottom: 0;
  margin-right: 10px;
}
.td-body :deep(.td-top-form .el-form-item__label) {
  height: 24px;
  line-height: 24px;
  font-size: 12px;
}

.td-body :deep(.td-opts-collapse) {
  margin-bottom: 2px;
}
.td-body :deep(.el-tabs__content) {
  overflow: auto;
}
.td-body :deep(.el-tabs__header) {
  margin: 0 0 6px;
}
.td-body :deep(.el-tabs__item) {
  height: 30px;
  line-height: 30px;
  font-size: 12px;
  padding: 0 12px;
}
:deep(.td-tab-label) {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}
:deep(.td-tab-count) {
  min-width: 16px;
  height: 16px;
  padding: 0 5px;
  border-radius: 8px;
  background: var(--el-fill-color-light);
  color: var(--el-text-color-secondary);
  font-size: 11px;
  line-height: 16px;
  text-align: center;
}
.td-body :deep(.el-tabs__item.is-active .td-tab-count) {
  background: var(--el-color-primary-light-9);
  color: var(--el-color-primary);
}
.td-body :deep(.td-opts-collapse .el-collapse-item__header) {
  font-size: 12px;
  height: 28px;
  line-height: 28px;
}
.td-body :deep(.td-opts-collapse .el-collapse-item__content) {
  padding-bottom: 6px;
}
.td-body :deep(.td-opts-collapse .el-form-item) {
  margin-bottom: 4px;
  margin-right: 10px;
}
.td-body :deep(.td-opts-collapse .el-form-item__label) {
  height: 24px;
  line-height: 24px;
  font-size: 12px;
}

:deep(.td-toolbar) {
  margin-bottom: 6px;
  display: flex;
  align-items: center;
  gap: 4px;
}
:deep(.td-selection-summary) {
  color: var(--el-text-color-secondary);
  font-size: 12px;
  margin-left: 4px;
}

:deep(.td-col-table), :deep(.td-idx-table), :deep(.td-fk-table), :deep(.td-chk-table), :deep(.td-trigger-table), :deep(.td-seq-table) {
  width: 100%;
}
.td-shell :deep(.td-col-table .el-table__cell),
.td-shell :deep(.td-idx-table .el-table__cell),
.td-shell :deep(.td-fk-table .el-table__cell),
.td-shell :deep(.td-chk-table .el-table__cell),
.td-shell :deep(.td-trigger-table .el-table__cell),
.td-shell :deep(.td-seq-table .el-table__cell) {
  padding: 2px 0;
}
.td-shell :deep(.td-col-table .cell),
.td-shell :deep(.td-idx-table .cell),
.td-shell :deep(.td-fk-table .cell),
.td-shell :deep(.td-chk-table .cell),
.td-shell :deep(.td-trigger-table .cell),
.td-shell :deep(.td-seq-table .cell) {
  padding: 0 6px;
  line-height: 22px;
}
.td-shell :deep(.el-button--small) {
  height: 24px;
  padding: 5px 8px;
  font-size: 12px;
}
.td-shell :deep(.el-input__wrapper),
.td-shell :deep(.el-select__wrapper) {
  min-height: 24px;
}
.td-shell :deep(.el-input__inner),
.td-shell :deep(.el-select__placeholder),
.td-shell :deep(.el-select__selected-item),
.td-shell :deep(.el-input-number .el-input__inner) {
  height: 22px;
  line-height: 22px;
  font-size: 12px;
}
.td-shell :deep(.el-input-number) {
  width: 66px;
}
.td-shell :deep(.el-input-number__decrease),
.td-shell :deep(.el-input-number__increase) {
  width: 18px;
}
.td-shell :deep(.el-checkbox) {
  height: 22px;
}

:deep(.td-muted) {
  color: var(--el-text-color-placeholder);
  font-size: 12px;
}

:deep(.td-idx-cols) {
  display: flex;
  align-items: flex-start;
  gap: 3px;
  flex-wrap: wrap;
}
:deep(.td-idx-col-row) {
  display: flex;
  align-items: center;
  gap: 2px;
}
:deep(.td-idx-col-select) {
  width: 120px;
}

:deep(.td-row-deleted) {
  opacity: 0.4;
  text-decoration: line-through;
}
.td-shell :deep(.td-row-changed .el-input__inner) {
  border-color: var(--el-color-primary-light-5);
}

:deep(.td-ddl-wrap) {
  background: var(--el-fill-color-light);
  border: 1px solid var(--el-border-color);
  border-radius: 4px;
  padding: 8px;
  max-height: 320px;
  overflow: auto;
}
:deep(.td-ddl-code) {
  margin: 0;
  font-family: var(--font-mono);
  font-size: 12px;
  line-height: 1.45;
  white-space: pre-wrap;
  word-break: break-all;
  color: var(--el-text-color-primary);
}

:deep(.td-footer) {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}
</style>
