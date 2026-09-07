<template>
  <div class="data-tab">
    <div v-if="status === 'loading'" class="data-tab-status">
      <el-icon class="is-loading" :size="20"><Loading /></el-icon>
      <span>{{ translateOr('workbenchOutput.dataTabLoading', '正在加载数据…') }}</span>
    </div>
    <div v-else-if="status === 'error'" class="data-tab-status data-tab-status-error">
      <span>{{ errorMsg }}</span>
      <el-button size="small" @click="loadData">{{ translateOr('workbenchOutput.dataTabRetry', '重试') }}</el-button>
    </div>
    <div v-else-if="status === 'idle'" class="data-tab-status">
      <span>{{ translateOr('workbenchOutput.dataTabIdleHint', '请选择连接和数据库后点击表名加载数据') }}</span>
    </div>
    <OutputPanel
      ref="outputPanelRef"
      v-else
      v-model="activeTab"
      :running="running"
      :last-execution="lastExecution"
      :execution-logs="[]"
      :result-state="resultState"
      :running-log="{ sql: buildSelectSql(), sqlPreview: buildSelectSql().slice(0, 240), startedAt: Date.now() }"
      :show-data-tab="true"
      :show-table-list-tab="false"
      :data-only="true"
      :search="search"
      :query-mode="queryMode"
      :database-filters="databaseFilters"
      :database-sorts="databaseSorts"
      :query-preview-sql="databasePreviewSql"
      :query-capability-reason="databaseQueryReason"
      :displayed-row-total="displayedRowTotal"
      :raw-row-total="rawRowTotal"
      :total-label-state="totalLabelState"
      :can-count-total="canCountTotal"
      :counting-total="countingTotal"
      :paged-rows="pagedRows"
      :grid-columns="gridColumns"
      :sort="sort ? { key: sort.prop, order: sort.order } : undefined"
      :persistence-key="`data-tab:${tabId}`"
      :filtered-total="filteredRows.length"
      :page="page"
      :page-size="pageSize"
      :table-rows="[]"
      :explain-text="''"
      :fetching-page="fetchingPage"
      :db-type="resultDbType"
      :read-only="isReadOnlyResultDb"
      :data-source-id="connectionId || undefined"
      :database-name="resultDatabase || undefined"
      :schema-name="resultSchema || undefined"
      :data-view-mode="dataViewMode"
      :result-ai-question-handler="handleAiQuestion"
      @update:search="search = $event"
      @update:queryMode="onQueryModeChange"
      @apply-database-query="onApplyDatabaseQuery"
      @clear-database-query="onClearDatabaseQuery"
      @update:page="onPageChange"
      @update:pageSize="onPageSizeChange"
      @count-total="() => totalCount.start({ manual: true })"
      @cancel-count="() => totalCount.cancel()"
      @update:dataViewMode="dataViewMode = $event"
      @delete-rows="onDeleteRows"
      @refresh="loadData"
      @insert-row="onInsertRow"
      @duplicate-rows="onDuplicateRows"
      :committing="committing"
      @commit-changes="onCommitChanges"
      @revert-inserts="onRevertInserts"
      @import-result="onImportResult"
      @sort-change="onSortChange"
      @cell-contextmenu="onCellContextMenu"
      @cell-dblclick="onCellDoubleClick"
      @header-contextmenu="onHeaderContextMenu"
      @ai-insight="onAiInsight"
      @ai-question="handleAiQuestion"
      @open-sql="openResultAiSql"
    />
    <!-- 右键菜单 -->
    <div
      v-if="ctxMenu.visible"
      class="wb-context-menu"
      :style="{ left: `${ctxMenu.x}px`, top: `${ctxMenu.y}px` }"
      @click.stop
    >
      <template v-for="(item, idx) in ctxMenuItems" :key="idx">
        <div v-if="item.divider" class="ctx-divider" />
        <div
          v-else
          class="ctx-item"
          :class="{ 'is-danger': item.danger, 'is-disabled': item.disabled }"
          @click="item.disabled ? undefined : runCtxMenu(item)"
        >
          <span class="ctx-item-label">{{ item.label }}</span>
          <span v-if="item.shortcut" class="ctx-item-shortcut">{{ item.shortcut }}</span>
        </div>
      </template>
    </div>
    <CellValueViewer
      v-model="cellViewer.visible"
      :value="cellViewer.value"
      :column-label="cellViewer.columnLabel"
      :column-prop="cellViewer.columnProp"
      :row-index="cellViewer.rowIndex"
      :initial-mode="cellViewer.initialMode"
      :title="cellViewer.title"
      :editable="cellViewer.editable"
      @save="saveCellViewerEdit"
    />
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, onActivated, h, watch } from 'vue'
import { Loading } from '@element-plus/icons-vue'
import { translateOr } from '../../../utils/i18nText'
import { ElMessage, ElMessageBox } from 'element-plus'
import OutputPanel from '../OutputPanel.vue'
import CellValueViewer from '../CellValueViewer.vue'
import { useTabStore } from '../../../stores/tabs'
import { useDataSourceStore } from '../../../stores/datasource'
import { useDatabaseCapabilitiesStore } from '../../../stores/databaseCapabilities'
import { useResultExport } from '../../../utils/resultExport'
import { formatResultGridClipboard, formatResultGridHeaders } from '../../../features/export/resultGridAdapter'
import { runSqlForTab } from '../../../utils/workbench/sqlRunner'
import { isTotalKnown, resolvePageTotal, type TotalLabelState } from '../../../utils/workbench/resultTotal'
import { resolveResultEditCapability } from '../../../utils/workbench/resultEditability'
import { useResultTotalCount } from '../../../composables/useResultTotalCount'
import { useUiStore } from '../../../stores/ui'
import { executeSelect, executeSql, queryResultPage } from '../../../api/sql'
import { analyzeResult, executeWithSnapshot, type ColumnStats } from '../../../api/ai'
import { getTableDetail } from '../../../api/metadata'
import { inferDbTypeFromUrl } from '../../../utils/ddlGenerator'
import { generateUpdateSqlsFromChanges, generateInsertSql, generateDeleteSql, clearPrimaryKeyValues, injectVirtualPk } from '../../../utils/dmlGenerator'
import type { CellChange, RowData } from '../../../utils/dmlGenerator'
import type { WorkbenchBrowserResult, ResultQueryMode, ResultDatabaseFilter, ResultDatabaseSort } from '../../../types/workbench'
import type { AiContextSnapshot } from '../../../types/ai-context'
import { resultAiResponseText } from '../../../utils/resultAiRequest'
import {
  buildSelect,
  freezeWorkbenchResultContext,
  getWorkbenchResultContext,
  isWorkbenchResultReadOnlyDbType,
} from '../../../utils/workbenchHelpers'

const props = defineProps<{ tabId: string }>()

const tabStore = useTabStore()
const dsStore = useDataSourceStore()
const databaseCapabilities = useDatabaseCapabilitiesStore()
const ui = useUiStore()

const outputPanelRef = ref<{
  aiInsightLoading?: boolean
  aiInsightResult?: any
  setCellValue?: (row: Record<string, unknown>, colKey: string, newValue: unknown) => boolean
} | null>(null)

type Status = 'idle' | 'loading' | 'loaded' | 'error'
const status = ref<Status>('idle')
const errorMsg = ref('')
const running = ref(false)
const fetchingPage = ref(false)
const committing = ref(false)

const activeTab = ref('data')
const dataViewMode = ref<'grid' | 'tree' | 'json' | 'form'>('grid')
const search = ref('')
const page = ref(1)
const pageSize = ref(100)
const sort = ref<{ prop: string; order: 'ascending' | 'descending' } | null>(null)
// 数据库筛选/排序模式：条件走后端分层查询（参数绑定），翻页也从 baseSql 重新组装。
const queryMode = ref<ResultQueryMode>('current-page')
const databaseFilters = ref<ResultDatabaseFilter[]>([])
const databaseSorts = ref<ResultDatabaseSort[]>([])
const databasePreviewSql = ref<string | undefined>(undefined)
const databaseQueryReason = ref<string | undefined>(undefined)

const lastExecution = ref<{
  success: boolean
  elapsedMs: number
  rowCount: number
  finishedAt: number
  error?: string
} | null>(null)

const emptyResult = (): WorkbenchBrowserResult => ({
  breadcrumb: '', kind: 'grid', columns: [], rows: []
})
const resultState = ref<WorkbenchBrowserResult>(emptyResult())

const tab = computed(() => tabStore.tabs.find(t => t.id === props.tabId))
const connectionId = computed(() => tab.value?.connectionId ?? null)
const database = computed(() => tab.value?.database ?? '')
const schemaName = computed(() => tab.value?.schemaName ?? '')
const tableName = computed(() => tab.value?.title ?? '')

const connObj = computed(() =>
  connectionId.value ? dsStore.dataSources.find(c => c.id === connectionId.value) : null
)
const dbType = computed(() => {
  const explicit = connObj.value?.dbType
  if (explicit) return explicit
  const inferred = inferDbTypeFromUrl(connObj.value?.url)
  if (inferred) return inferred
  return 'MYSQL'
})
function isResultDbTypeReadOnly(value?: string): boolean {
  return isWorkbenchResultReadOnlyDbType(value, {
    hasSnapshot: databaseCapabilities.hasSnapshot,
    tableDataEditSupported: databaseCapabilities.supports(value, 'tableDataEdit'),
  })
}
const resultContext = computed(() => getWorkbenchResultContext(resultState.value, {
  dbType: dbType.value,
  database: database.value,
  schema: schemaName.value || undefined,
  readOnly: isResultDbTypeReadOnly(dbType.value)
}))
const resultDbType = computed(() => resultContext.value.dbType || dbType.value)
const resultDatabase = computed(() => resultContext.value.database ?? database.value)
const resultSchema = computed(() => resultContext.value.schema ?? schemaName.value)
const isReadOnlyResultDb = computed(() => (
  resultContext.value.readOnly || isResultDbTypeReadOnly(resultDbType.value)
))
const resultEditCapability = computed(() => resolveResultEditCapability({
  viewType: resultState.value.viewType,
  dataKind: resultState.value.dataKind || 'relational',
  readOnly: isReadOnlyResultDb.value,
  tableName: resultState.value.tableName,
  primaryKeyColumns: resultState.value.primaryKeyColumns,
  resultColumns: resultState.value.columns.map(column => column.prop)
}))
const canEditResultRows = computed(() => resultEditCapability.value.editable)
/** 拼 SQL 用的 schema：为空时传 undefined，让生成器保持不限定 */
const schemaRef = computed(() => resultSchema.value || undefined)

// --- Filtered / paged data ---
const filteredRows = computed(() => {
  const rows = resultState.value.rows ?? []
  if (!search.value) return rows
  const kw = search.value.toLowerCase()
  return rows.filter(r =>
    Object.values(r).some(v => String(v ?? '').toLowerCase().includes(kw))
  )
})

const sortedRows = computed(() => {
  const rows = filteredRows.value
  if (!sort.value) return rows
  const { prop, order } = sort.value
  return [...rows].sort((a, b) => {
    const va = a[prop], vb = b[prop]
    if (va == null && vb == null) return 0
    if (va == null) return 1
    if (vb == null) return -1
    const cmp = typeof va === 'number' && typeof vb === 'number'
      ? va - vb
      : String(va).localeCompare(String(vb))
    return order === 'descending' ? -cmp : cmp
  })
})

const pagedRows = computed(() => {
  if (resultState.value.serverPaginated) return sortedRows.value
  const start = (page.value - 1) * pageSize.value
  return sortedRows.value.slice(start, start + pageSize.value)
})

const gridColumns = computed(() => (resultState.value.columns ?? []).map(c => {
  const meta = resultState.value.columnMeta?.[c.prop]
  return {
    key: c.prop,
    title: c.label,
    width: c.width,
    minWidth: c.minWidth,
    sortable: true,
    dataType: c.dataType,
    comment: meta?.comment || undefined
  }
}))
const displayedRowTotal = computed(() => {
  if (resultState.value.serverPaginated) return resultState.value.totalRows ?? 0
  return filteredRows.value.length
})
const rawRowTotal = computed(() => resultState.value.totalRows ?? resultState.value.rows?.length ?? 0)

/**
 * 页脚总数文案与分页器 total 的共同输入。
 *
 * `loadedRows` 要算上前面几页：服务端分页时 rows 只有当前页，只报当前页行数的话
 * 翻到第 3 页反而显示"已加载 100 条"，分页器也会把总数算小。更进一步用高水位
 * （历次翻页的最大值）兜底：从第 13 页跳回第 1 页时页码不应回缩。
 */
const totalLabelState = computed<TotalLabelState>(() => {
  const pageRows = resultState.value.rows?.length ?? 0
  return {
    totalRows: resultState.value.totalRows,
    totalState: resultState.value.totalState ?? 'exact',
    loadedRows: resultState.value.serverPaginated
      ? Math.max(resultState.value.loadedHighWater ?? 0, (page.value - 1) * pageSize.value + pageRows)
      : filteredRows.value.length,
    countFailed: resultState.value.countFailed
  }
})

/** 总数未知或统计失败时，页脚给出手动统计入口。 */
const canCountTotal = computed(() =>
  Boolean(resultState.value.serverPaginated && resultState.value.paginationSql)
  && (resultState.value.totalState === 'unknown' || resultState.value.countFailed === true)
)
const countingTotal = computed(() => resultState.value.totalState === 'calculating')

const totalCount = useResultTotalCount({
  buildRequest: () => {
    const dsId = Number(connectionId.value || 0)
    if (!dsId || !resultState.value.serverPaginated || !resultState.value.paginationSql) return null
    const base = {
      dataSourceId: dsId,
      databaseName: database.value || undefined,
      schemaName: schemaName.value || undefined
    }
    // 数据库筛选模式下统计必须带上筛选/排序条件，否则总数是未过滤的全表行数。
    if (queryMode.value === 'database') {
      return {
        ...base,
        resultQuery: {
          ...base,
          baseSql: resultState.value.paginationSql,
          columns: (resultState.value.columns || []).map(c => c.prop),
          filters: databaseFilters.value.map(({ id: _id, ...rule }) => rule),
          sorts: databaseSorts.value
        }
      }
    }
    return { ...base, sql: resultState.value.paginationSql }
  },
  currentTotalState: () => resultState.value.totalState ?? 'exact',
  applyTotal: patch => { resultState.value = { ...resultState.value, ...patch } },
  // Tab 关掉之后就不再写 UI 了。
  isStillCurrent: () => Boolean(tab.value),
  autoEnabled: () => Boolean(ui.autoCalculateTotalRows)
})

// --- Result export ---
const { exportCsv, exportTsv, exportMarkdown, exportJson, exportInsert, exportXls, buildInsertForRow, buildUpdateForRow } = useResultExport(
  resultState,
  filteredRows,
  dbType.value
)

// --- Context menu ---
interface CtxMenuItem {
  label: string
  action?: string
  shortcut?: string
  divider?: boolean
  danger?: boolean
  disabled?: boolean
}

type CellValueViewMode = 'raw' | 'formatted'

interface CtxCellPayload {
  rowIndex: number
  row: Record<string, unknown>
  colProp: string
  colLabel: string
  value: unknown
}

const ctxMenu = ref({
  visible: false,
  x: 0,
  y: 0,
  kind: '' as 'cell' | 'header' | '',
  cellRow: null as Record<string, unknown> | null,
  cellCol: null as { prop: string; label: string } | null,
  headerCol: null as { prop: string; label: string } | null,
})

const cellViewer = ref({
  visible: false,
  value: null as unknown,
  columnLabel: '',
  columnProp: '',
  rowIndex: -1,
  initialMode: 'raw' as CellValueViewMode,
  title: '查看单元格内容',
  editable: false,
  row: null as Record<string, unknown> | null
})

function closeCtxMenu() {
  ctxMenu.value.visible = false
}

function openCtxMenu(e: MouseEvent, kind: 'cell' | 'header', payload: { row?: Record<string, unknown>; column?: { prop: string; label: string } }) {
  const menuWidth = 240
  const menuHeight = 360
  ctxMenu.value = {
    visible: true,
    x: Math.min(e.clientX, window.innerWidth - menuWidth - 4),
    y: Math.min(e.clientY, window.innerHeight - menuHeight - 4),
    kind,
    cellRow: payload.row || null,
    cellCol: payload.column || null,
    headerCol: payload.column || null,
  }
  document.addEventListener('click', closeCtxMenuOnce, { capture: true, once: true })
}

function closeCtxMenuOnce() {
  closeCtxMenu()
}

function onCellContextMenu(row: Record<string, unknown>, column: any, _cell: HTMLElement, e: MouseEvent) {
  e.preventDefault()
  openCtxMenu(e, 'cell', { row, column: { prop: column.property ?? column.key ?? '', label: column.label ?? column.title ?? '' } })
}

function onHeaderContextMenu(column: any, _ev: Event, e: MouseEvent) {
  e.preventDefault()
  openCtxMenu(e, 'header', { column: { prop: column.property ?? column.key ?? '', label: column.label ?? column.title ?? '' } })
}

function toCellViewerText(value: unknown): string {
  if (value === null) return 'NULL'
  if (value === undefined) return 'undefined'
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') return String(value)
  if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer) return '[BLOB]'
  try {
    return JSON.stringify(value)
  } catch {
    return String(value)
  }
}

function canFormatCellValue(value: unknown): boolean {
  const text = toCellViewerText(value).trim()
  if (!text || !/^[{[]/.test(text)) return false
  try {
    JSON.parse(text)
    return true
  } catch {
    return false
  }
}

function currentCellValue(): unknown {
  const row = ctxMenu.value.cellRow
  const col = ctxMenu.value.cellCol
  return row && col ? row[col.prop] : undefined
}

function openCellViewerFromContext(initialMode: CellValueViewMode) {
  const row = ctxMenu.value.cellRow
  const col = ctxMenu.value.cellCol
  if (!row || !col) return
  const value = row[col.prop]
  const canFormat = canFormatCellValue(value)
  cellViewer.value = {
    visible: true,
    value,
    columnLabel: col.label,
    columnProp: col.prop,
    rowIndex: resultState.value.rows.indexOf(row),
    initialMode: initialMode === 'formatted' && canFormat ? 'formatted' : 'raw',
    title: '查看单元格内容',
    editable: canEditResultRows.value,
    row
  }
}

function openCellViewerFromPayload(cell: CtxCellPayload, initialMode: CellValueViewMode) {
  const canFormat = canFormatCellValue(cell.value)
  cellViewer.value = {
    visible: true,
    value: cell.value,
    columnLabel: cell.colLabel,
    columnProp: cell.colProp,
    rowIndex: cell.rowIndex,
    initialMode: initialMode === 'formatted' && canFormat ? 'formatted' : 'raw',
    title: '查看单元格内容',
    editable: canEditResultRows.value,
    row: cell.row
  }
}

function onCellDoubleClick(cell: CtxCellPayload) {
  openCellViewerFromPayload(cell, canFormatCellValue(cell.value) ? 'formatted' : 'raw')
}

function saveCellViewerEdit(value: string) {
  const row = cellViewer.value.row
  const colProp = cellViewer.value.columnProp
  if (!row || !colProp || !canEditResultRows.value) {
    ElMessage.info('当前单元格不可编辑')
    return
  }
  const ok = outputPanelRef.value?.setCellValue?.(row, colProp, value)
  if (ok) {
    cellViewer.value.value = value
    ElMessage.success('已更新单元格，提交后生效')
  } else {
    ElMessage.info('当前单元格无需变更')
  }
}

function buildVisibleRowJson(row: Record<string, unknown>) {
  const result: Record<string, unknown> = {}
  const columns = resultState.value.columns || []
  for (const col of columns) {
    const key = col.prop
    if (!key || key.startsWith('__')) continue
    result[key] = row[key]
  }
  return Object.keys(result).length ? result : row
}

function openRowJsonViewerFromContext() {
  const row = ctxMenu.value.cellRow
  if (!row) return
  cellViewer.value = {
    visible: true,
    value: buildVisibleRowJson(row),
    columnLabel: '当前行',
    columnProp: '',
    rowIndex: resultState.value.rows.indexOf(row),
    initialMode: 'formatted',
    title: 'JSON 格式查看当前行',
    editable: false,
    row: null
  }
}

const READ_ONLY_CONTEXT_ACTIONS = new Set([
  'copy-insert', 'copy-update', 'set-null', 'delete-row', 'duplicate-row', 'export-insert'
])

function filterReadOnlyContextItems(items: CtxMenuItem[]): CtxMenuItem[] {
  const filtered = !canEditResultRows.value
    ? items.filter(item => item.divider || !READ_ONLY_CONTEXT_ACTIONS.has(item.action || ''))
    : items
  return filtered.filter((item, index, all) => {
    if (!item.divider) return true
    return index > 0 && index < all.length - 1 && !all[index - 1].divider && !all[index + 1].divider
  })
}

const ctxMenuItems = computed<CtxMenuItem[]>(() => {
  if (ctxMenu.value.kind === 'header') {
    return filterReadOnlyContextItems([
      { label: '复制列名', action: 'copy-col-name' },
      { label: '复制表头 (TSV)', action: 'copy-headers' },
      { divider: true, label: '' },
      { label: '导出已加载数据 → CSV', action: 'export-csv' },
      { label: '导出已加载数据 → TSV', action: 'export-tsv' },
      { label: '导出已加载数据 → Markdown', action: 'export-markdown' },
      { label: '导出已加载数据 → JSON', action: 'export-json' },
      { label: '导出已加载数据 → Excel (.xls)', action: 'export-xls' },
      { label: '导出已加载数据 → INSERT SQL', action: 'export-insert' },
    ])
  }
  const canFormat = canFormatCellValue(currentCellValue())
  return filterReadOnlyContextItems([
    { label: '查看完整内容', action: 'view-cell' },
    { label: '格式化查看', action: 'view-cell-formatted', disabled: !canFormat },
    { label: 'JSON 格式查看当前行', action: 'view-row-json' },
    { divider: true, label: '' },
    { label: '复制单元格', action: 'copy-cell', shortcut: 'Ctrl+C' },
    { label: '复制整行 (TSV)', action: 'copy-row' },
    { label: '复制整行（含表头 TSV）', action: 'copy-row-with-headers' },
    { label: '复制整行 (Markdown)', action: 'copy-row-markdown' },
    { label: '复制整行 (JSON)', action: 'copy-row-json' },
    { label: '复制列名', action: 'copy-col-name' },
    { label: '复制表头 (TSV)', action: 'copy-headers' },
    { divider: true, label: '' },
    { label: '复制为 INSERT', action: 'copy-insert' },
    { label: '复制为 UPDATE', action: 'copy-update' },
    { divider: true, label: '' },
    { label: '设置为 NULL', action: 'set-null' },
    { divider: true, label: '' },
    { label: '删除行', action: 'delete-row', danger: true },
    { label: '克隆行', action: 'duplicate-row' },
    { label: '刷新数据', action: 'refresh' },
    { divider: true, label: '' },
    { label: '导出已加载数据 → CSV', action: 'export-csv' },
    { label: '导出已加载数据 → TSV', action: 'export-tsv' },
    { label: '导出已加载数据 → Markdown', action: 'export-markdown' },
    { label: '导出已加载数据 → JSON', action: 'export-json' },
    { label: '导出已加载数据 → Excel (.xls)', action: 'export-xls' },
    { label: '导出已加载数据 → INSERT SQL', action: 'export-insert' },
  ])
})

function copyText(t: string) {
  navigator.clipboard?.writeText(t).then(
    () => ElMessage.success(`已复制：${t.length > 28 ? t.slice(0, 26) + '...' : t}`),
    () => ElMessage.error('复制失败')
  )
}

function runCtxMenu(item: CtxMenuItem) {
  closeCtxMenu()
  if (!item.action) return
  if (!canEditResultRows.value && READ_ONLY_CONTEXT_ACTIONS.has(item.action)) {
    ElMessage.info(resultEditCapability.value.reason || '当前结果不可编辑')
    return
  }

  const row = ctxMenu.value.cellRow
  const col = ctxMenu.value.cellCol || ctxMenu.value.headerCol

  switch (item.action) {
    case 'view-cell':
      openCellViewerFromContext('raw')
      break
    case 'view-cell-formatted':
      openCellViewerFromContext('formatted')
      break
    case 'view-row-json':
      openRowJsonViewerFromContext()
      break
    case 'copy-cell':
      if (row && col) copyText(String(row[col.prop] ?? ''))
      break
    case 'copy-row':
      if (row) copyText(formatResultGridClipboard('tsv', resultState.value.columns, [row]))
      break
    case 'copy-row-with-headers':
      if (row) copyText(formatResultGridClipboard('tsv', resultState.value.columns, [row], { includeHeader: true }))
      break
    case 'copy-row-markdown':
      if (row) copyText(formatResultGridClipboard('markdown', resultState.value.columns, [row], { includeHeader: true }))
      break
    case 'copy-row-json':
      if (row) copyText(formatResultGridClipboard('json', resultState.value.columns, [row]))
      break
    case 'copy-col-name':
      copyText(col?.prop || '')
      break
    case 'copy-headers':
      copyText(formatResultGridHeaders(resultState.value.columns))
      break
    case 'copy-insert':
      if (row) copyText(buildInsertForRow(row))
      break
    case 'copy-update':
      if (row) {
        try {
          const sql = buildUpdateForRow(row, resultState.value.primaryKeyColumns || [])
          if (sql) copyText(sql)
          else ElMessage.warning('当前行没有可生成 UPDATE 的字段')
        } catch (error: unknown) {
          ElMessage.error(error instanceof Error ? error.message : '无法生成安全的行级 SQL')
        }
      }
      break
    case 'set-null':
      if (row && col) {
        const ok = outputPanelRef.value?.setCellValue?.(row, col.prop, null)
        if (ok) ElMessage.success('已设置为 NULL，提交后生效')
        else ElMessage.info('当前单元格无需变更')
      }
      break
    case 'delete-row':
      if (row) onDeleteRows([row])
      break
    case 'duplicate-row':
      if (row) onDuplicateRows([row])
      break
    case 'refresh':
      loadData()
      break
    case 'export-csv':
      exportCsv()
      break
    case 'export-tsv':
      exportTsv()
      break
    case 'export-markdown':
      exportMarkdown()
      break
    case 'export-json':
      exportJson()
      break
    case 'export-xls':
      exportXls()
      break
    case 'export-insert':
      exportInsert()
      break
  }
}

function buildColumnStats(rows: Record<string, unknown>[], cols: Array<{ key: string }>): ColumnStats[] {
  return cols.map(col => {
    const key = col.key
    const values = rows.map(r => r[key]).filter(v => v !== null && v !== undefined)
    const nullCount = rows.length - values.length
    const distinct = new Set(values.map(v => String(v)))
    const numericValues = values.map(v => Number(v)).filter(v => !Number.isNaN(v))
    const sorted = [...values].sort((a, b) => {
      const na = Number(a)
      const nb = Number(b)
      if (!Number.isNaN(na) && !Number.isNaN(nb)) return na - nb
      return String(a).localeCompare(String(b))
    })
    const freq = new Map<string, number>()
    values.forEach(v => {
      const s = String(v)
      freq.set(s, (freq.get(s) || 0) + 1)
    })

    return {
      name: key,
      dataType: typeof values[0],
      min: sorted[0],
      max: sorted[sorted.length - 1],
      avg: numericValues.length ? Number((numericValues.reduce((a, b) => a + b, 0) / numericValues.length).toFixed(2)) : undefined,
      nullCount,
      distinctCount: distinct.size,
      topValues: Array.from(freq.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 5)
        .map(([value, count]) => ({ value, count }))
    }
  })
}

async function onAiInsight() {
  const panel = outputPanelRef.value
  const rows = pagedRows.value
  const cols = gridColumns.value
  if (!rows.length || !cols.length) {
    ElMessage.warning('无法获取结果集数据')
    if (panel) panel.aiInsightLoading = false
    return
  }

  try {
    const res = await analyzeResult({
      sql: buildSelectSql(),
      dbType: dbType.value,
      rowCount: rows.length,
      columns: buildColumnStats(rows, cols)
    })
    if (panel) panel.aiInsightResult = res
  } catch (e: any) {
    ElMessage.error(e?.message || 'AI 分析失败')
  } finally {
    if (panel) panel.aiInsightLoading = false
  }
}

/** 结果集 AI 问数：OutputPanel 管理请求归属，这里只执行冻结快照并返回回答。 */
async function handleAiQuestion(payload: { question: string; context: Readonly<AiContextSnapshot> }) {
  try {
    const response = await executeWithSnapshot({
      ...payload.context,
      question: payload.question
    })
    return resultAiResponseText(response)
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error || 'AI 问数失败')
    ElMessage.error(message)
    throw error
  }
}

function openResultAiSql(sql: string, context?: Readonly<AiContextSnapshot>) {
  if (!context?.dataSourceId) {
    ElMessage.warning('AI SQL 缺少提交时的数据源上下文，已停止打开')
    return
  }
  tabStore.createTab({
    mode: 'query',
    title: 'AI SQL',
    sql,
    connectionId: context.dataSourceId,
    database: context.databaseName || '',
    schemaName: context.schemaName || ''
  })
}

// --- SQL execution ---
function buildSelectSql(): string {
  if (!tableName.value) return ''
  return buildSelect(tableName.value, resultDbType.value, resultDatabase.value || undefined, resultSchema.value || undefined)
    .replace(/;$/, '')
}

async function loadData() {
  const dsId = Number(connectionId.value || 0)
  if (!dsId || !tableName.value) {
    status.value = 'idle'
    return
  }
  // 方言未确定时绝不执行：dbType 回退到 MYSQL 会给 Oracle / SQLServer 拼出反引号
  if (!connObj.value) {
    running.value = false
    status.value = 'error'
    errorMsg.value = `未找到连接（id=${dsId}），无法确定数据库类型，请刷新连接列表后重试`
    return
  }

  running.value = true
  status.value = 'loading'
  const sql = buildSelectSql()

  try {
    const outcome = await runSqlForTab({
      dataSourceId: dsId,
      databaseName: resultDatabase.value || undefined,
      schemaName: resultSchema.value || undefined,
      sql,
      pageSize: pageSize.value,
      mode: 'all',
      dbType: resultDbType.value
    })
    running.value = false
    const loadedRows = injectVirtualPk((outcome.result.rows || []) as RowData[]) as Record<string, unknown>[]
    resultState.value = freezeWorkbenchResultContext({
      ...outcome.result,
      rows: loadedRows,
      loadedHighWater: outcome.result.serverPaginated ? loadedRows.length : undefined,
      tableName: outcome.result.tableName || tableName.value
    }, {
      dbType: resultDbType.value,
      database: resultDatabase.value,
      schema: resultSchema.value || undefined,
      tableName: outcome.result.tableName || tableName.value,
      readOnly: outcome.result.readOnly || isResultDbTypeReadOnly(resultDbType.value)
    })
    if (outcome.ok) {
      await ensurePrimaryKeyInfo()
    }
    lastExecution.value = {
      success: outcome.ok,
      elapsedMs: outcome.elapsedMs,
      rowCount: outcome.rowCount,
      finishedAt: outcome.finishedAt,
      error: outcome.error
    }
    page.value = 1
    sort.value = null
    search.value = ''
    // 重新加载整表后旧筛选条件全部作废，回到当前页模式。
    queryMode.value = 'current-page'
    databaseFilters.value = []
    databaseSorts.value = []
    databasePreviewSql.value = undefined
    databaseQueryReason.value = undefined
    status.value = outcome.ok ? 'loaded' : 'error'
    if (!outcome.ok) {
      errorMsg.value = outcome.error || '执行失败'
    }
    // 新结果作废旧统计；总数未知且开了自动统计时在后台补一次 COUNT。
    totalCount.discard()
    if (outcome.ok) void totalCount.start()
  } catch (e: any) {
    running.value = false
    status.value = 'error'
    errorMsg.value = e?.message || '网络错误'
  }
}

async function fetchPage(p: number, ps: number) {
  const dsId = Number(connectionId.value || 0)
  if (!dsId || !resultState.value.serverPaginated || !resultState.value.paginationSql) return
  fetchingPage.value = true
  try {
    const res = await executeSelect({
      dataSourceId: dsId,
      databaseName: database.value || undefined,
      schemaName: schemaName.value || undefined,
      sql: resultState.value.paginationSql,
      offset: (p - 1) * ps,
      limit: ps
    })
    if (res.success && String(res.sqlType || '').toUpperCase() === 'QUERY') {
      const cols = (res.columns || []).map(c => ({ prop: String(c), label: String(c), minWidth: 120 }))
      const data = injectVirtualPk((res.data || []) as RowData[]) as Record<string, unknown>[]
      // 翻页前已拿到精确总数或正在统计（同一查询，翻页不改变总数）就沿用，
      // 不要因为这一页没带总数而退回"未知"、更不要把在飞的 COUNT 冲掉。
      const prevState = resultState.value.totalState
      const prevKeepable = prevState === 'exact' || prevState === 'estimated' || prevState === 'calculating'
      const pageTotal = resolvePageTotal(res, data.length)
      const keepPrev = prevKeepable && pageTotal.totalState === 'unknown'
      resultState.value = {
        ...resultState.value,
        columns: cols,
        rows: data,
        totalRows: keepPrev ? resultState.value.totalRows : pageTotal.totalRows,
        totalState: keepPrev ? prevState : pageTotal.totalState,
        countFailed: keepPrev ? resultState.value.countFailed : false,
        countExecutionId: keepPrev ? resultState.value.countExecutionId : undefined,
        loadedHighWater: Math.max(resultState.value.loadedHighWater ?? 0, (p - 1) * ps + data.length),
        serverPaginated: true,
        paginationSql: resultState.value.paginationSql
      }
      // 同一查询翻页不改变总数：在飞的统计让它跑完，不丢弃不重启；
      // 只有总数确实未知且没有在飞的统计时才补一次 COUNT。
      if (!keepPrev) totalCount.discard()
      if (resultState.value.totalState === 'unknown' && !totalCount.isRunning()) {
        void totalCount.start()
      }
    }
  } catch (e: any) {
    ElMessage.error('翻页查询失败: ' + (e?.message || '未知错误'))
  } finally {
    fetchingPage.value = false
  }
}

/** 数据库筛选/排序：条件变更或翻页时走后端分层查询（值用参数绑定），从 baseSql 重新组装。 */
async function fetchDatabasePage(filters: ResultDatabaseFilter[], sorts: ResultDatabaseSort[], offset: number, limit: number) {
  const dsId = Number(connectionId.value || 0)
  const baseSql = resultState.value.paginationSql
  if (!dsId || !resultState.value.serverPaginated || !baseSql) return
  fetchingPage.value = true
  try {
    const response = await queryResultPage({
      dataSourceId: dsId,
      databaseName: database.value || undefined,
      schemaName: schemaName.value || undefined,
      baseSql,
      columns: (resultState.value.columns || []).map(c => c.prop),
      filters: filters.map(({ id: _id, ...rule }) => rule),
      sorts,
      offset,
      limit
    })
    if (!response.supported) {
      databaseQueryReason.value = response.reason
      ElMessage.warning(response.reason || '当前查询暂不支持数据库筛选/排序')
      return
    }
    const res = response.result
    if (!res || !res.success || String(res.sqlType || '').toUpperCase() !== 'QUERY') {
      throw new Error(res?.message || '数据库筛选查询失败')
    }
    const cols = (res.columns || []).map(c => ({ prop: String(c), label: String(c), minWidth: 120 }))
    const data = injectVirtualPk((res.data || []) as RowData[]) as Record<string, unknown>[]
    // 同一组条件下翻页：已有精确总数或正在统计（同条件翻页不改变总数）就沿用，
    // 不因这一页没带总数而退回"未知"、不把在飞的 COUNT 冲掉。
    const sameRules = queryMode.value === 'database'
      && JSON.stringify(databaseFilters.value) === JSON.stringify(filters)
      && JSON.stringify(databaseSorts.value) === JSON.stringify(sorts)
    const prevState = resultState.value.totalState
    const prevKeepable = sameRules
      && (prevState === 'exact' || prevState === 'estimated' || prevState === 'calculating')
    const pageTotal = resolvePageTotal(res, data.length)
    const keepPrev = prevKeepable && pageTotal.totalState === 'unknown'
    resultState.value = {
      ...resultState.value,
      columns: cols,
      rows: data,
      totalRows: keepPrev ? resultState.value.totalRows : pageTotal.totalRows,
      totalState: keepPrev ? prevState : pageTotal.totalState,
      countFailed: keepPrev ? resultState.value.countFailed : false,
      countExecutionId: keepPrev ? resultState.value.countExecutionId : undefined,
      loadedHighWater: sameRules
        ? Math.max(resultState.value.loadedHighWater ?? 0, offset + data.length)
        : offset + data.length,
      serverPaginated: true,
      paginationSql: baseSql
    }
    databasePreviewSql.value = response.previewSql
    databaseQueryReason.value = undefined
    // 条件变了旧统计作废；同条件翻页时让在飞的统计跑完，只在总数确实未知且没有
    // 在飞的统计时才补一次 COUNT。
    if (!keepPrev) totalCount.discard()
    if (resultState.value.totalState === 'unknown' && !totalCount.isRunning()) {
      void totalCount.start()
    }
  } catch (e: any) {
    ElMessage.error('数据库筛选查询失败: ' + (e?.message || '未知错误'))
  } finally {
    fetchingPage.value = false
  }
}

// --- Event handlers ---
function onQueryModeChange(mode: ResultQueryMode) {
  if (queryMode.value === mode) return
  queryMode.value = mode
  search.value = ''
  sort.value = null
  if (mode === 'current-page') {
    databasePreviewSql.value = undefined
    databaseQueryReason.value = undefined
  }
}

function onApplyDatabaseQuery(payload: { filters: ResultDatabaseFilter[]; sorts: ResultDatabaseSort[] }) {
  databaseFilters.value = payload.filters
  databaseSorts.value = payload.sorts
  page.value = 1
  search.value = ''
  sort.value = null
  // 筛选条件变了，旧总数（无论已精确还是在飞统计）都属于旧条件，全部作废；
  // 否则「全表 100 行」的旧总数会被沿用到「筛选后 3 行」的新结果上。
  if (resultState.value.serverPaginated) {
    totalCount.discard()
    resultState.value = {
      ...resultState.value,
      totalRows: undefined,
      totalState: 'unknown',
      countFailed: false,
      countExecutionId: undefined,
      loadedHighWater: 0
    }
  }
  void fetchDatabasePage(payload.filters, payload.sorts, 0, pageSize.value)
}

/** 清空数据库筛选：回到当前页模式并按原始 baseSql 重新取第 1 页。 */
function onClearDatabaseQuery() {
  databaseFilters.value = []
  databaseSorts.value = []
  databasePreviewSql.value = undefined
  databaseQueryReason.value = undefined
  queryMode.value = 'current-page'
  page.value = 1
  search.value = ''
  sort.value = null
  if (resultState.value.serverPaginated) {
    // 条件从「带筛选」回到「全表」，旧总数属于旧条件，作废重取重统。
    totalCount.discard()
    resultState.value = {
      ...resultState.value,
      totalRows: undefined,
      totalState: 'unknown',
      countFailed: false,
      countExecutionId: undefined,
      loadedHighWater: 0
    }
    fetchPage(1, pageSize.value)
  }
}

function onPageChange(v: number) {
  page.value = v
  if (!resultState.value.serverPaginated) return
  if (queryMode.value === 'database') {
    void fetchDatabasePage(databaseFilters.value, databaseSorts.value, (v - 1) * pageSize.value, pageSize.value)
    return
  }
  fetchPage(v, pageSize.value)
}

function onPageSizeChange(v: number) {
  pageSize.value = v
  page.value = 1
  if (!resultState.value.serverPaginated) return
  if (queryMode.value === 'database') {
    void fetchDatabasePage(databaseFilters.value, databaseSorts.value, 0, v)
    return
  }
  fetchPage(1, v)
}

/**
 * 精确总数到位（统计完成，或点到幻影页后由不满页推导出总数）时，
 * 当前页可能已超出真实页数 —— 自动回收跳到最后一页并补取数，
 * 不让用户停在「页码越界的空页」上。
 */
watch(() => [resultState.value.totalState, resultState.value.totalRows] as const, () => {
  const total = resultState.value.totalRows
  if (!resultState.value.serverPaginated || !isTotalKnown(resultState.value.totalState) || total == null) return
  const maxPage = Math.max(1, Math.ceil(total / Math.max(pageSize.value, 1)))
  if (page.value > maxPage) onPageChange(maxPage)
})

function onSortChange(payload: any) {
  // 数据库筛选模式下排序由条件面板统一组装，表头排序只对当前页生效，禁用避免误导。
  if (queryMode.value === 'database') return
  if (!payload?.prop) { sort.value = null; return }
  sort.value = { prop: payload.prop, order: payload.order || 'ascending' }
}

// --- Error localization ---
function localizeDbError(msg: string): string {
  if (!msg) return '未知错误'
  const m = msg.toLowerCase()
  if (m.includes('duplicate entry')) return msg.replace(/Duplicate entry '(.*?)' for key '(.*?)'/i, "重复值 '$1' 违反了唯一约束 '$2'")
  if (m.includes('foreign key constraint fails')) return '外键约束失败：引用的记录不存在'
  if (m.includes('cannot be null')) return '必填字段不能为空'
  if (m.includes('incorrect integer value')) return msg.replace(/Incorrect integer value: '(.*?)' for column '(.*?)'/i, "列 '$2' 的值 '$1' 不是有效的整数")
  if (m.includes('incorrect datetime value')) return msg.replace(/Incorrect datetime value: '(.*?)' for column '(.*?)'/i, "列 '$2' 的值 '$1' 不是有效的日期时间")
  if (m.includes('data too long')) return msg.replace(/Data too long for column '(.*?)'/i, "列 '$1' 的数据长度超过限制")
  if (m.includes('out of range value')) return msg.replace(/Out of range value for column '(.*?)'/i, "列 '$1' 的值超出范围")
  if (m.includes('check constraint violation')) return 'CHECK 约束失败：值不满足条件'
  if (m.includes('cannot delete or update a parent row')) return '无法删除或更新父行：存在关联的子记录'
  if (m.includes('cannot add or update a child row')) return '无法新增或更新子行：引用的父记录不存在'
  return msg
}

// --- DML execution ---
async function executeDml(sql: string, action: string): Promise<boolean> {
  const dsId = Number(connectionId.value || 0)
  if (!dsId) { ElMessage.warning('未选择连接'); return false }
  try {
    const res = await executeSql({
      dataSourceId: dsId,
      databaseName: database.value || undefined,
      schemaName: schemaName.value || undefined,
      sql
    })
    if (res.success) { ElMessage.success(`${action}成功`); return true }
    ElMessage.error(`${action}失败: ${localizeDbError(res.message)}`)
    return false
  } catch (e: any) {
    ElMessage.error(`${action}失败: ${localizeDbError(e?.message || '未知错误')}`)
    return false
  }
}

// --- Primary key info ---
async function ensurePrimaryKeyInfo(): Promise<{
  tableName: string
  pkCols: string[]
  columnMeta?: Record<string, { nullable?: boolean; maxLength?: number; dataType?: string; comment?: string }>
} | null> {
  const tbl = tableName.value
  if (!tbl) return null
  let pkCols = resultState.value.primaryKeyColumns || []
  let columnMeta = resultState.value.columnMeta
  if (pkCols.length === 0 || !columnMeta) {
    const dsId = Number(connectionId.value || 0)
    if (dsId) {
      try {
        const detail = await getTableDetail(dsId, tbl, database.value || undefined, schemaName.value || undefined)
        pkCols = (detail.columns || []).filter((c: any) => c.primaryKey).map((c: any) => c.columnName)
        columnMeta = {}
        const colTypeMap = new Map<string, string>()
        for (const col of (detail.columns || [])) {
          const meta: { nullable?: boolean; maxLength?: number; dataType?: string; comment?: string } = {
            nullable: col.nullable,
            dataType: col.dataType,
            comment: col.columnComment
          }
          if (col.columnSize && col.columnSize > 0) meta.maxLength = col.columnSize
          columnMeta[col.columnName] = meta
          colTypeMap.set(col.columnName, col.dataType)
        }
        const enrichedColumns = resultState.value.columns.map(c => ({
          ...c,
          dataType: colTypeMap.get(c.prop) || c.dataType
        }))
        resultState.value = {
          ...resultState.value,
          tableName: tbl,
          primaryKeyColumns: pkCols,
          columns: enrichedColumns,
          columnMeta
        }
      } catch { /* ignore */ }
    }
  }
  return { tableName: tbl, pkCols, columnMeta }
}

// --- Edit handlers ---
function ensureWritableResult(): boolean {
  if (resultEditCapability.value.editable) return true
  ElMessage.info(resultEditCapability.value.reason || '当前结果不可编辑')
  return false
}

function onInsertRow() {
  if (!ensureWritableResult()) return
  const cols = (resultState.value.columns || []).map(c => c.prop)
  const next: Record<string, unknown> = { __rowStatus: 'inserted' as any }
  for (const k of cols) next[k] = null
  injectVirtualPk([next] as RowData[])
  resultState.value = {
    ...resultState.value,
    rows: [next, ...(resultState.value.rows || [])]
  }
  page.value = 1
}

function onDuplicateRows(rows: Record<string, unknown>[]) {
  if (!ensureWritableResult() || !rows.length) return
  const pkCols = resultState.value.primaryKeyColumns || []
  const clones = rows.map(r => {
    const clone: Record<string, unknown> = { ...(r as any), __rowStatus: 'inserted' }
    clearPrimaryKeyValues(clone, pkCols)
    delete clone.__vpk
    return clone
  })
  injectVirtualPk(clones as RowData[])
  resultState.value = {
    ...resultState.value,
    rows: [...clones, ...(resultState.value.rows || [])]
  }
  page.value = 1
  ElMessage.success(`已克隆 ${rows.length} 行，请编辑后提交`)
}

function onDeleteRows(rows: Record<string, unknown>[]) {
  if (!ensureWritableResult()) return
  const tbl = resultState.value.tableName || tableName.value
  const pkCols = resultState.value.primaryKeyColumns || []

  if (tbl) {
    let fullSql: string
    try {
      fullSql = rows
        .map(row => generateDeleteSql(tbl, row as RowData, pkCols, dbType.value, schemaRef.value))
        .join('\n')
    } catch (error: unknown) {
      ElMessage.error(error instanceof Error ? error.message : '无法生成安全的行级 SQL')
      return
    }
    ElMessageBox.confirm(
      `将执行以下 SQL 删除 ${rows.length} 行：\n\n${fullSql}`,
      '确认删除',
      { confirmButtonText: '执行', cancelButtonText: '取消', type: 'warning' }
    ).then(async () => {
      const ok = await executeDml(fullSql, '删除')
      if (ok) {
        const set = new Set(rows as any[])
        resultState.value = {
          ...resultState.value,
          rows: (resultState.value.rows || []).filter((r: any) => !set.has(r))
        }
        page.value = 1
      }
    }).catch(() => { /* cancel */ })
  } else {
    const set = new Set(rows as any[])
    resultState.value = {
      ...resultState.value,
      rows: (resultState.value.rows || []).filter((r: any) => !set.has(r))
    }
    page.value = 1
    ElMessage.success('已从结果中移除（本地）')
  }
}

async function onCommitChanges(payload: {
  updates: CellChange[]
  inserts: Record<string, unknown>[]
  deletes: Record<string, unknown>[]
}) {
  if (!ensureWritableResult()) return
  committing.value = true
  try {
  const { updates, inserts, deletes } = payload
  if (!updates.length && !inserts.length && !deletes.length) return

  const info = await ensurePrimaryKeyInfo()
  if (!info) {
    ElMessage.info('当前结果无表名信息，无法生成 DML')
    return
  }

  const { tableName: tbl, pkCols, columnMeta } = info

  // Data validation for inserts
  const errors: string[] = []
  for (const row of inserts) {
    for (const [colName, value] of Object.entries(row)) {
      if (colName.startsWith('__')) continue
      const meta = columnMeta?.[colName]
      if (!meta) continue
      if (meta.nullable === false && (value === null || value === undefined || value === '')) {
        errors.push(`列 "${colName}" 不能为空`)
      }
      const dt = (meta.dataType || '').toUpperCase()
      if (dt.includes('JSON') && value !== null && value !== undefined && value !== '') {
        try { JSON.parse(String(value)) } catch {
          errors.push(`列 "${colName}" 的 JSON 格式不合法`)
        }
      }
      if (meta.maxLength && typeof value === 'string' && value.length > meta.maxLength) {
        errors.push(`列 "${colName}" 长度超过限制（最大 ${meta.maxLength} 字符）`)
      }
    }
  }
  if (errors.length) {
    ElMessageBox.alert(errors.slice(0, 10).join('\n'), '数据校验失败', { type: 'warning', confirmButtonText: '知道了' })
    return
  }

  // Generate DML
  const sqls: string[] = []
  try {
    for (const row of inserts) {
      const sql = generateInsertSql(tbl, row as RowData, dbType.value, schemaRef.value)
      if (sql) sqls.push(sql)
    }
    if (updates.length) {
      sqls.push(...generateUpdateSqlsFromChanges(tbl, updates, pkCols, dbType.value, schemaRef.value))
    }
    for (const row of deletes) {
      const sql = generateDeleteSql(tbl, row as RowData, pkCols, dbType.value, schemaRef.value)
      if (sql) sqls.push(sql)
    }
  } catch (error: unknown) {
    ElMessage.error(error instanceof Error ? error.message : '无法生成安全的行级 SQL')
    return
  }

  const fullSql = sqls.join('\n')
  if (!fullSql.trim()) {
    ElMessage.warning('没有可提交的变更（新增行未填写任何值）')
    return
  }

  // 无主键警告
  const noPkWarning = pkCols.length === 0 && (updates.length > 0 || deletes.length > 0)
    ? h('div', { class: 'commit-warning' }, [
        h('span', { class: 'warning-icon' }, '⚠️'),
        h('span', {}, '该表无主键，UPDATE/DELETE 使用全列匹配定位行。如果存在重复数据，可能误影响多行。已启用单行保护（LIMIT 1 / TOP 1）。')
      ])
    : null

  try {
    await ElMessageBox({
      title: '确认提交修改',
      message: h('div', { class: 'commit-confirm-dialog' }, [
        noPkWarning,
        h('div', { class: 'commit-summary' }, [
          inserts.length > 0 && h('div', { class: 'summary-item item-insert' }, [
            h('span', { class: 'summary-icon' }, '➕'),
            h('span', {}, `${inserts.length} 行新增`)
          ]),
          updates.length > 0 && h('div', { class: 'summary-item item-update' }, [
            h('span', { class: 'summary-icon' }, '✏️'),
            h('span', {}, `${updates.length} 处修改`)
          ]),
          deletes.length > 0 && h('div', { class: 'summary-item item-delete' }, [
            h('span', { class: 'summary-icon' }, '🗑️'),
            h('span', {}, `${deletes.length} 行删除`)
          ])
        ].filter(Boolean)),
        h('div', { class: 'commit-sql-label' }, '将执行以下 SQL：'),
        h('pre', { class: 'commit-sql-code' }, fullSql)
      ]),
      confirmButtonText: '执行',
      cancelButtonText: '取消',
      type: 'warning',
      customClass: 'commit-confirm-box',
      dangerouslyUseHTMLString: false
    })
  } catch { return }

  const ok = await executeDml(fullSql, '提交')
  if (ok) {
    // Clear row statuses
    const rows = resultState.value.rows || []
    for (const row of rows) {
      if ((row as any).__rowStatus) delete (row as any).__rowStatus
    }
    resultState.value = {
      ...resultState.value,
      rows: rows.filter((r: any) => !deletes.includes(r))
    }
    // Refresh data
    loadData()
  }
  } finally {
    committing.value = false
  }
}

function onRevertInserts() {
  resultState.value = {
    ...resultState.value,
    rows: (resultState.value.rows || []).filter((r: any) => r.__rowStatus !== 'inserted')
  }
}

function onImportResult(payload: {
  columns: Array<{ prop: string; label: string; width?: number; minWidth?: number }>
  rows: Record<string, unknown>[]
}) {
  if (!ensureWritableResult()) return
  const markedRows = payload.rows.map(r => ({ ...r, __rowStatus: 'inserted' }))
  injectVirtualPk(markedRows as RowData[])
  resultState.value = {
    ...resultState.value,
    kind: 'grid',
    columns: payload.columns,
    rows: markedRows as any
  }
  search.value = ''
  sort.value = null
  page.value = 1
  ElMessage.success(`已导入 ${payload.rows.length} 行，请点击「提交修改」写入数据库`)
}

let unwatchDs: (() => void) | null = null

async function tryLoadData() {
  const dsId = Number(connectionId.value || 0)
  if (!dsId || !tableName.value) return
  // 打开数据 tab 时目标数据源可能还没进 store，必须先等它到位，
  // 否则 dbType 会回退到 MYSQL，Oracle / SQLServer 会被拼成反引号导致语法错误
  if (!connObj.value) {
    if (!dsStore.loading) {
      await dsStore.fetchDataSources()
    } else {
      if (!unwatchDs) {
        unwatchDs = watch(
          () => dsStore.dataSources.find(ds => Number(ds.id) === dsId),
          (dataSource) => {
            if (dataSource) {
              loadData()
              unwatchDs?.()
              unwatchDs = null
            }
          }
        )
      }
      return
    }
  }
  if (!connObj.value) {
    status.value = 'error'
    errorMsg.value = `未找到连接（id=${dsId}），无法确定数据库类型，请刷新连接列表后重试`
    return
  }
  loadData()
}

onMounted(() => { tryLoadData() })
onActivated(() => {
  if (status.value === 'idle') tryLoadData()
})
</script>

<style scoped>
.data-tab {
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  height: 100%;
  min-height: 0;
  overflow: hidden;
}
.data-tab-status {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  flex: 1;
  color: var(--text-secondary);
  font-size: 13px;
}
.data-tab-status-error {
  flex-direction: column;
  gap: 12px;
}
:global(.commit-confirm-box) {
  width: min(880px, 92vw);
}
:global(.commit-confirm-box .el-message-box__message) {
  width: 100%;
}
:global(.commit-confirm-dialog) {
  display: flex;
  flex-direction: column;
  gap: 14px;
}
:global(.commit-summary) {
  display: flex;
  gap: 10px;
  flex-wrap: wrap;
}
:global(.commit-summary .summary-item) {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 6px 12px;
  border-radius: 999px;
  font-size: 13px;
  font-weight: 500;
}
:global(.commit-summary .item-insert) {
  background: var(--el-color-success-light-9);
  color: var(--el-color-success);
}
:global(.commit-summary .item-update) {
  background: var(--el-color-warning-light-9);
  color: var(--el-color-warning-dark-2);
}
:global(.commit-summary .item-delete) {
  background: var(--el-color-danger-light-9);
  color: var(--el-color-danger);
}
:global(.commit-sql-label) {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-secondary);
}
:global(.commit-sql-code) {
  margin: 0;
  max-height: 360px;
  overflow: auto;
  padding: 12px 14px;
  border-radius: 8px;
  background: var(--el-fill-color-light);
  border: 1px solid var(--el-border-color-lighter);
  font-family: 'Cascadia Code', 'Fira Code', monospace;
  font-size: 12px;
  line-height: 1.6;
  white-space: pre-wrap;
  word-break: break-word;
}
</style>
