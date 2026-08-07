<template>
  <div class="dg-root">
    <div ref="tableRef" class="dg-table ag-theme-alpine" :style="gridStyle">
      <AgGridVue
        style="width: 100%; height: 100%;"
        :row-data="rows"
        :column-defs="colDefs"
        :default-col-def="defaultColDef"
        :grid-options="gridOptions"
        theme="legacy"
        :get-row-id="getRowId"
        :row-selection="agRowSelection"
        :dom-layout="'normal'"
        :animate-rows="false"
        :components="frameworkComponents"
        @grid-ready="onGridReady"
        @first-data-rendered="onFirstDataRendered"
        @cell-context-menu="onCellContextMenu"
        @column-header-context-menu="onHeaderContextMenu"
        @sort-changed="onSortChanged"
        @filter-changed="onFilterChanged"
        @selection-changed="onSelectionChanged"
        @column-visible="onColumnStateMaybeChanged"
        @column-moved="onColumnStateMaybeChanged"
        @column-resized="onColumnStateMaybeChanged"
        @cell-double-clicked="onCellDoubleClicked"
        @cell-key-down="onCellKeyDown"
        @cell-value-changed="onCellValueChanged"
      />
    </div>

    <el-drawer v-model="columnSettingsOpen" size="260px" append-to-body :close-on-click-modal="true">
      <template #header>
        <div class="dg-drawer-head">
          <span class="dg-drawer-title">列设置</span>
          <span class="dg-drawer-count">{{ visibleCount }}/{{ columns.length }}</span>
        </div>
      </template>
      <div class="dg-col-panel">
        <div class="dg-col-panel-actions">
          <el-button size="small" text @click="selectAll">全选</el-button>
          <el-button size="small" text @click="resetColumns">重置</el-button>
        </div>
        <el-scrollbar max-height="calc(100vh - 160px)">
          <div class="dg-col-list">
            <label
              v-for="c in columns"
              :key="c.key"
              class="dg-col-item"
              :class="{ 'is-hidden': hiddenKeys.includes(c.key) }"
            >
              <el-checkbox
                :model-value="!hiddenKeys.includes(c.key)"
                @update:model-value="(v: boolean) => toggleColumn(c.key, v)"
              />
              <span class="dg-col-item-key">{{ c.key }}</span>
              <span class="dg-col-item-title">{{ c.title }}</span>
            </label>
          </div>
        </el-scrollbar>
      </div>
    </el-drawer>
  </div>
</template>

<script setup lang="ts">
import 'ag-grid-community/styles/ag-grid.css'
import 'ag-grid-community/styles/ag-theme-alpine.css'
import { computed, defineComponent, onBeforeUnmount, ref, useSlots, watch } from 'vue'
import { AgGridVue } from 'ag-grid-vue3'
import type { DataGridColumn, DataGridPersistenceState, DataGridSortState } from './types'
import './agGridSetup'
import { storageGet, storageSet, storageRemove } from '../../utils/storage'
import { useUiStore } from '../../stores/ui'
import { isTemporalColumnType, formatTemporalValue } from '../../utils/dateTimeFormatter'

const uiStore = useUiStore()

const slots = useSlots()
const hasCellSlot = computed(() => Boolean(slots.cell))

const props = withDefaults(
  defineProps<{
    columns: DataGridColumn[]
    rows: Record<string, any>[]
    height?: string | number
    border?: boolean
    rowKey?: string | ((row: any) => string)
    showOverflowTooltip?: boolean
    showColumnSettings?: boolean
    persistenceKey?: string
    sort?: DataGridSortState
    editable?: boolean
    rowSelection?: 'single' | 'multiple' | 'none'
    quickFilterText?: string
    showFloatingFilters?: boolean
    showCommentHeaders?: boolean
  }>(),
  {
    height: '100%',
    border: true,
    showOverflowTooltip: true,
    showColumnSettings: false,
    editable: false,
    rowSelection: 'multiple',
    quickFilterText: '',
    showFloatingFilters: false,
    showCommentHeaders: false
  }
)

const emit = defineEmits<{
  (e: 'cell-contextmenu', ...args: any[]): void
  (e: 'header-contextmenu', ...args: any[]): void
  (e: 'cell-dblclick', payload: { row: Record<string, any>; colKey: string; colLabel: string; rowIndex: number; value: unknown; event?: MouseEvent }): void
  (e: 'cell-keydown', payload: { row: Record<string, any>; colKey: string; colLabel: string; rowIndex: number; value: unknown; event?: KeyboardEvent }): void
  (e: 'sort-change', ...args: any[]): void
  (e: 'cell-value-changed', payload: { row: Record<string, any>; colKey: string; oldValue: unknown; newValue: unknown }): void
  (e: 'selection-changed', selectedRows: Record<string, any>[]): void
  (e: 'filter-state-change', payload: { active: Array<{ key: string; title: string; desc: string }>; model: any }): void
  (e: 'sort-state-change', payload: { active: Array<{ key: string; title: string; order: 'asc' | 'desc'; index: number }>; state: any }): void
}>()

type GridApiLike = any
type ColumnApiLike = any

const gridApi = ref<GridApiLike | null>(null)
const columnApi = ref<ColumnApiLike | null>(null)
const activeFilterState = ref<Array<{ key: string; title: string; desc: string }>>([])
const filterModelState = ref<any>({})
const activeSortState = ref<Array<{ key: string; title: string; order: 'asc' | 'desc'; index: number }>>([])
const columnSettingsOpen = ref(false)

const storageKey = computed(() => (props.persistenceKey ? `datagrid:${props.persistenceKey}` : null))

const hiddenKeys = ref<string[]>([])
const visibleCount = computed(() => props.columns.length - hiddenKeys.value.length)
const rowIdSeed = ref(0)
const rowIdMap = new WeakMap<object, string>()

function readPersistence(): DataGridPersistenceState | null {
  if (!storageKey.value) return null
  return storageGet<DataGridPersistenceState>(storageKey.value)
}

function writePersistence(next: DataGridPersistenceState) {
  if (!storageKey.value) return
  // 只保存必要列状态，异常不影响表格使用
  const minimal: DataGridPersistenceState = {
    hiddenKeys: Array.isArray(next.hiddenKeys) ? next.hiddenKeys : [],
    columnState: next.columnState
  }
  storageSet(storageKey.value, minimal, { silent: true })
}

function applyPersistence() {
  const s = readPersistence()
  hiddenKeys.value = Array.isArray(s?.hiddenKeys) ? s!.hiddenKeys : []
  if (gridApi.value && typeof gridApi.value.applyColumnState === 'function' && Array.isArray((s as any)?.columnState)) {
    gridApi.value.applyColumnState({ state: (s as any).columnState, applyOrder: true })
  } else if (columnApi.value && typeof columnApi.value.applyColumnState === 'function' && Array.isArray((s as any)?.columnState)) {
    columnApi.value.applyColumnState({ state: (s as any).columnState, applyOrder: true })
  }
  if (columnApi.value && typeof columnApi.value.setColumnsVisible === 'function') {
    const visibleKeys = props.columns.map(c => c.key).filter(k => !hiddenKeys.value.includes(k))
    const hideKeys = props.columns.map(c => c.key).filter(k => hiddenKeys.value.includes(k))
    columnApi.value.setColumnsVisible(visibleKeys, true)
    columnApi.value.setColumnsVisible(hideKeys, false)
  }
}

watch(storageKey, applyPersistence, { immediate: true })
watch(
  () => props.quickFilterText,
  v => {
    if (!gridApi.value || typeof gridApi.value.setGridOption !== 'function') return
    gridApi.value.setGridOption('quickFilterText', v || '')
  },
  { immediate: true }
)

function toggleColumn(key: string, visible: boolean) {
  const next = visible ? hiddenKeys.value.filter(k => k !== key) : [...new Set([...hiddenKeys.value, key])]
  hiddenKeys.value = next
  if (columnApi.value && typeof columnApi.value.setColumnsVisible === 'function') {
    columnApi.value.setColumnsVisible([key], visible)
  }
  const prev = readPersistence()
  writePersistence({ hiddenKeys: next, columnState: (prev as any)?.columnState })
}

function selectAll() {
  hiddenKeys.value = []
  if (columnApi.value && typeof columnApi.value.setColumnsVisible === 'function') {
    columnApi.value.setColumnsVisible(props.columns.map(c => c.key), true)
  }
  const prev = readPersistence()
  writePersistence({ hiddenKeys: [], columnState: (prev as any)?.columnState })
}

function resetColumns() {
  hiddenKeys.value = []
  if (storageKey.value) storageRemove(storageKey.value)
  if (columnApi.value && typeof columnApi.value.resetColumnState === 'function') {
    columnApi.value.resetColumnState()
  } else if (gridApi.value && typeof gridApi.value.resetColumnState === 'function') {
    gridApi.value.resetColumnState()
  }
}

const colDefs = computed(() => {
  const seqCol = {
    headerName: '#',
    width: 50,
    minWidth: 40,
    maxWidth: 60,
    pinned: 'left',
    suppressHeaderMenuButton: true,
    resizable: false,
    sortable: false,
    editable: false,
    filter: false,
    floatingFilter: false,
    valueGetter: (p: any) => (p?.node?.rowIndex ?? 0) + 1,
    cellStyle: { textAlign: 'center', color: 'var(--text-muted)', fontSize: '11px' }
  }
  const dataCols = props.columns
    .filter(c => !hiddenKeys.value.includes(c.key))
    .map(c => {
      const def: any = {
        field: c.key,
        headerName: c.title,
        headerValueGetter: () => (props.showCommentHeaders && c.comment ? c.comment : c.title),
        width: c.width,
        minWidth: c.minWidth,
        sortable: c.sortable !== false,
        suppressHeaderMenuButton: true,
        resizable: true
      }
      if (props.showOverflowTooltip) {
        def.tooltipValueGetter = (p: any) => (p?.value === null || p?.value === undefined ? '' : String(p.value))
      }
      if (c.cellType === 'checkbox') {
        const checkboxEditable = Boolean(props.editable && c.editable !== false)
        def.editable = false
        def.cellRenderer = (p: any) => {
          const el = document.createElement('input')
          el.type = 'checkbox'
          el.style.margin = '0 auto'
          el.style.cursor = checkboxEditable ? 'pointer' : 'default'
          el.disabled = !checkboxEditable
          el.checked = Boolean(p?.value)
          el.addEventListener('click', ev => {
            ev.preventDefault()
            ev.stopPropagation()
            if (!checkboxEditable) return
            p?.node?.setDataValue?.(c.key, !el.checked)
          })
          return el
        }
      } else if (props.editable && c.editable !== false) {
        const dt = (c.dataType || '').toUpperCase()
        // 二进制类型：禁用编辑
        if (['BLOB', 'BINARY', 'VARBINARY', 'BYTEA', 'RAW'].some(t => dt.includes(t))) {
          def.editable = false
        } else {
          def.editable = true
          // 布尔类型：BOOL / BOOLEAN / TINYINT(1)
          if (dt === 'BOOL' || dt === 'BOOLEAN' || dt === 'TINYINT(1)') {
            def.cellEditor = 'agTextCellEditor'
            def.valueParser = (p: any) => {
              const v = String(p.newValue).toLowerCase().trim()
              if (v === 'true' || v === '1') return 1
              if (v === 'false' || v === '0' || v === '' || v === 'null') return 0
              return p.oldValue
            }
          }
          // 数字类型
          else if (['INT', 'INTEGER', 'BIGINT', 'SMALLINT', 'TINYINT', 'MEDIUMINT', 'FLOAT', 'DOUBLE', 'DECIMAL', 'NUMERIC', 'REAL', 'NUMBER', 'BIT'].some(t => dt.includes(t))) {
            def.cellEditor = 'agNumberCellEditor'
          }
          // 日期/时间类型
          else if (['DATE', 'DATETIME', 'TIMESTAMP', 'TIME'].some(t => dt.includes(t))) {
            // TIME 列用文本编辑器，其它用日期编辑器且开启 includeTime
            if (dt.includes('TIME') && !dt.includes('DATETIME') && !dt.includes('TIMESTAMP')) {
              def.cellEditor = 'agTextCellEditor'
            } else {
              def.cellEditor = 'agDateStringCellEditor'
              def.cellEditorParams = {
                includeTime: dt.includes('DATETIME') || dt.includes('TIMESTAMP')
              }
            }
          }
          // JSON 类型
          else if (dt.includes('JSON')) {
            def.cellEditor = 'agLargeTextCellEditor'
          }
          else {
            def.cellEditor = 'agTextCellEditor'
          }
        }
      }
      if (c.align === 'right') def.cellStyle = { textAlign: 'right' }
      if (c.align === 'center') def.cellStyle = { textAlign: 'center' }

      // 时间列格式化：优先用户自定义 formatter，其次套用全局日期格式
      if (typeof c.formatter === 'function') {
        def.valueFormatter = (p: any) => c.formatter?.(p.data)
      } else if (c.dataType && isTemporalColumnType(c.dataType) && uiStore.dateTimeDisplayFormat) {
        def.valueFormatter = (p: any) => formatTemporalValue(p.value, uiStore.dateTimeDisplayFormat)
      }

      if (props.sort?.key === c.key && props.sort.order) {
        def.sort = props.sort.order === 'ascending' ? 'asc' : 'desc'
      }
      if (!props.editable && (typeof c.formatter === 'function' || hasCellSlot.value)) {
        def.cellRenderer = DgCellRenderer
      }
      return def
    })
  return [seqCol, ...dataCols]
})

const defaultColDef = computed(() => ({
  sortable: true,
  filter: true,
  floatingFilter: props.showFloatingFilters,
  editable: props.editable
}))

const gridOptions = computed(() => ({
  headerHeight: 32,
  rowHeight: 30,
  suppressFieldDotNotation: true,
  suppressClickEdit: false,
  suppressNoRowsOverlay: true,
  stopEditingWhenCellsLoseFocus: true,
  suppressScrollOnNewData: true,
  // 覆盖 AG Grid 默认的英文选择列 aria 文案，避免屏幕阅读器把英文提示直接读成表头/单元格内容
  localeText: {
    ariaHeaderSelection: '选择列',
    ariaRowSelectAll: '切换全选',
    ariaRowToggleSelection: '选择行',
    ariaChecked: '已选中',
    ariaUnchecked: '未选中',
    ariaIndeterminate: '部分选中'
  },
  getRowClass: (params: any) => {
    const status = params?.data?.__rowStatus
    if (status === 'inserted') return 'dg-row-inserted'
    if (status === 'updated') return 'dg-row-updated'
    if (status === 'deleted') return 'dg-row-deleted'
    return ''
  }
}))

const DgCellRenderer = defineComponent({
  props: {
    params: {
      type: Object as any,
      required: true
    }
  },
  setup(p) {
    return () => {
      const params: any = (p as any).params
      const data = params?.data
      const colDef = params?.colDef
      const field = colDef?.field || ''
      const headerName = colDef?.headerName || field
      if (slots.cell) return slots.cell({ row: data, column: { key: field, title: headerName } })
      const v = params?.value
      return v === null || v === undefined ? '' : String(v)
    }
  }
})

const frameworkComponents = computed(() => (hasCellSlot.value ? { DgCellRenderer } : undefined))

const agRowSelection = computed(() => {
  if (props.rowSelection === 'none') return undefined
  return {
    mode: props.rowSelection === 'single' ? ('singleRow' as const) : ('multiRow' as const),
    enableClickSelection: 'enableSelection' as const,
    checkboxes: props.rowSelection === 'multiple',
    headerCheckbox: props.rowSelection === 'multiple',
    selectAll: 'filtered' as const
  }
})

const gridStyle = computed(() => {
  if (typeof props.height === 'number') return { height: `${props.height}px` }
  if (typeof props.height === 'string') return { height: props.height, minHeight: '220px' }
  return { height: '100%', minHeight: '220px' }
})

function getRowId(params: any) {
  const row = params?.data
  if (!row) return String(params?.rowIndex ?? '')
  if (typeof props.rowKey === 'function') return String(props.rowKey(row))
  if (typeof props.rowKey === 'string') return String(row[props.rowKey])
  if (typeof row === 'object') {
    const cached = rowIdMap.get(row)
    if (cached) return cached
    rowIdSeed.value += 1
    const id = `r${rowIdSeed.value}`
    rowIdMap.set(row, id)
    return id
  }
  return String(row)
}

let refreshTimer: ReturnType<typeof setTimeout> | null = null

const tableRef = ref<HTMLElement | null>(null)

function refreshGridLayout(resetRows = false) {
  const api = gridApi.value
  if (!api) return
  if (refreshTimer) clearTimeout(refreshTimer)
  refreshTimer = setTimeout(() => {
    refreshTimer = null
    requestAnimationFrame(() => {
      api.refreshHeader?.()
      if (resetRows) {
        api.resetRowHeights?.()
        api.redrawRows?.()
      }
      const viewport = tableRef.value?.querySelector('.ag-body-viewport') as HTMLElement | null
      if (viewport && props.rows.length > 0) {
        viewport.scrollTop = 0
      }
    })
  }, 80)
}

function onGridReady(params: any) {
  gridApi.value = params.api
  columnApi.value = params.columnApi
  applyPersistence()
  emitFilterState()
  emitSortState()

  // 初始化 floatingFiltersHeight（已从 gridOptions 中移除，避免竞态）
  if (params.api.setGridOption) {
    params.api.setGridOption('floatingFiltersHeight', props.showFloatingFilters ? 28 : 0)
  }

  // 修复 AG Grid 34.x 在 flex 容器中初始布局时
  // body viewport top 计算延迟导致首行被 header 遮挡
  refreshGridLayout(true)
}

// 首次数据渲染完成后兜底刷新
function onFirstDataRendered() {
  refreshGridLayout(true)
}

onBeforeUnmount(() => {
  if (refreshTimer) {
    clearTimeout(refreshTimer)
    refreshTimer = null
  }
})

watch(
  [colDefs, defaultColDef],
  () => {
    const api = gridApi.value
    if (!api?.setGridOption) return
    api.setGridOption('defaultColDef', defaultColDef.value)
    api.setGridOption('columnDefs', colDefs.value)
    refreshGridLayout(true)
  },
  { deep: false }
)

watch(
  () => props.showCommentHeaders,
  () => {
    gridApi.value?.refreshHeader?.()
    refreshGridLayout(true)
  },
  { deep: false }
)

// 数据变化后强制刷新布局，防止首行被遮挡
watch(
  () => props.rows,
  () => refreshGridLayout(false),
  { deep: false }
)

// floatingFilters 显示/隐藏时 header 高度变化，需要重新计算布局
watch(
  () => props.showFloatingFilters,
  (show) => {
    const api = gridApi.value
    if (api?.setGridOption) {
      api.setGridOption('floatingFiltersHeight', show ? 28 : 0)
    }
    refreshGridLayout(true)
  },
  { deep: false }
)

function onSortChanged() {
  const api = gridApi.value
  if (!api || typeof api.getColumnState !== 'function') return
  const st = api.getColumnState() as Array<any>
  const first = st.find(s => s.sort)
  const prop = first?.colId || first?.field || null
  const order = first?.sort === 'asc' ? 'ascending' : first?.sort === 'desc' ? 'descending' : null
  emit('sort-change', { prop, order })
  emitSortState()
}

function onFilterChanged() {
  emitFilterState()
}

function formatFilterDesc(m: any): string {
  if (!m || typeof m !== 'object') return '已过滤'
  if (Array.isArray(m.values)) return `IN (${m.values.slice(0, 6).join(', ')}${m.values.length > 6 ? '…' : ''})`
  if (m.operator && (m.condition1 || m.condition2)) {
    const c1 = formatFilterDesc(m.condition1)
    const c2 = formatFilterDesc(m.condition2)
    return `${c1} ${String(m.operator).toUpperCase()} ${c2}`
  }
  if (typeof m.filter !== 'undefined') {
    const t = m.type ? String(m.type) : ''
    const v = String(m.filter)
    return t ? `${t}:${v}` : v
  }
  if (typeof m.dateFrom !== 'undefined') {
    const t = m.type ? String(m.type) : ''
    const v = String(m.dateFrom)
    return t ? `${t}:${v}` : v
  }
  return '已过滤'
}

function emitFilterState() {
  const api = gridApi.value
  if (!api || typeof api.getFilterModel !== 'function') return
  const model = api.getFilterModel() || {}
  const nextActive: Array<{ key: string; title: string; desc: string }> = []
  for (const key of Object.keys(model)) {
    const col = props.columns.find(c => c.key === key)
    const title = col?.title || key
    nextActive.push({ key, title, desc: formatFilterDesc((model as any)[key]) })
  }
  activeFilterState.value = nextActive
  filterModelState.value = model
  emit('filter-state-change', { active: nextActive, model })
}

function emitSortState() {
  const api = gridApi.value
  if (!api || typeof api.getColumnState !== 'function') return
  const st = api.getColumnState() as Array<any>
  const active: Array<{ key: string; title: string; order: 'asc' | 'desc'; index: number }> = []
  for (const s of st) {
    if (!s?.sort) continue
    const key = String(s.colId || s.field || '')
    if (!key) continue
    const col = props.columns.find(c => c.key === key)
    const title = col?.title || key
    const order = s.sort === 'desc' ? 'desc' : 'asc'
    const idx = Number.isFinite(s.sortIndex) ? Number(s.sortIndex) : active.length
    active.push({ key, title, order, index: idx })
  }
  active.sort((a, b) => a.index - b.index)
  activeSortState.value = active
  emit('sort-state-change', { active, state: st })
}

function onColumnStateMaybeChanged() {
  if (!storageKey.value) return
  const api = gridApi.value
  const state = api && typeof api.getColumnState === 'function' ? api.getColumnState() : null
  const prev = readPersistence()
  writePersistence({ hiddenKeys: prev?.hiddenKeys || [], columnState: state })
  emitSortState()
}

function onCellContextMenu(ev: any) {
  const e: MouseEvent | undefined = ev?.event
  e?.preventDefault?.()
  const row = (ev?.data || {}) as Record<string, unknown>
  const col = { property: ev?.colDef?.field || '', label: ev?.colDef?.headerName || ev?.colDef?.field || '' }
  emit('cell-contextmenu', row, col, null, e)
}

function onHeaderContextMenu(ev: any) {
  const e: MouseEvent | undefined = ev?.event
  e?.preventDefault?.()
  const col = ev?.column?.getColDef?.() || ev?.colDef || {}
  const columnLike = { property: col.field || '', label: col.headerName || col.field || '' }
  emit('header-contextmenu', columnLike, ev, e)
}

function onCellValueChanged(ev: any) {
  emit('cell-value-changed', {
    row: ev?.data,
    colKey: ev?.colDef?.field,
    oldValue: ev?.oldValue,
    newValue: ev?.newValue
  })
}

function onCellDoubleClicked(ev: any) {
  emit('cell-dblclick', {
    row: (ev?.data || {}) as Record<string, any>,
    colKey: ev?.colDef?.field || '',
    colLabel: ev?.colDef?.headerName || ev?.colDef?.field || '',
    rowIndex: Number(ev?.rowIndex ?? ev?.node?.rowIndex ?? -1),
    value: ev?.value,
    event: ev?.event
  })
}

function onCellKeyDown(ev: any) {
  emit('cell-keydown', {
    row: (ev?.data || {}) as Record<string, any>,
    colKey: ev?.colDef?.field || '',
    colLabel: ev?.colDef?.headerName || ev?.colDef?.field || '',
    rowIndex: Number(ev?.rowIndex ?? ev?.node?.rowIndex ?? -1),
    value: ev?.value,
    event: ev?.event
  })
}

function onSelectionChanged() {
  const selected = gridApi.value?.getSelectedRows ? gridApi.value.getSelectedRows() : []
  emit('selection-changed', selected)
}

defineExpose({
  getSelectedRows: () => (gridApi.value?.getSelectedRows ? gridApi.value.getSelectedRows() : []),
  exportCsv: (params?: any) => gridApi.value?.exportDataAsCsv?.(params),
  clearFilters: () => {
    if (gridApi.value?.setGridOption) gridApi.value.setGridOption('quickFilterText', '')
    if (gridApi.value?.setFilterModel) gridApi.value.setFilterModel(null)
    emitFilterState()
  },
  setFilterModel: (model: any) => {
    if (gridApi.value?.setFilterModel) gridApi.value.setFilterModel(model || null)
    emitFilterState()
  },
  clearFilterFor: (key: string) => {
    const api = gridApi.value
    if (!api?.getFilterModel || !api?.setFilterModel) return
    const m = api.getFilterModel() || {}
    if (!(key in m)) return
    const next = { ...(m as any) }
    delete (next as any)[key]
    api.setFilterModel(next)
    emitFilterState()
  },
  clearSort: () => {
    const api = gridApi.value
    const colApi = columnApi.value
    if (api?.setSortModel) {
      api.setSortModel([])
    } else if (colApi?.applyColumnState && api?.getColumnState) {
      const st = (api.getColumnState() as any[]) || []
      colApi.applyColumnState({
        state: st.map(s => ({ colId: s.colId, sort: null, sortIndex: null })),
        applyOrder: false
      })
    } else if (api?.applyColumnState && api?.getColumnState) {
      const st = (api.getColumnState() as any[]) || []
      api.applyColumnState({
        state: st.map(s => ({ colId: s.colId, sort: null, sortIndex: null })),
        applyOrder: false
      })
    }
    emitSortState()
  },
  clearSortFor: (key: string) => {
    const api = gridApi.value
    const colApi = columnApi.value
    if (!key) return
    if (colApi?.applyColumnState) {
      colApi.applyColumnState({
        state: [{ colId: key, sort: null, sortIndex: null }],
        applyOrder: false
      })
    } else if (api?.applyColumnState) {
      api.applyColumnState({
        state: [{ colId: key, sort: null, sortIndex: null }],
        applyOrder: false
      })
    }
    emitSortState()
  },
  clearSelection: () => gridApi.value?.deselectAll?.(),
  applyTransaction: (tx: any) => gridApi.value?.applyTransaction?.(tx),
  redrawRows: () => gridApi.value?.redrawRows?.(),
  startEditingCell: (rowIndex: number, colKey: string) => {
    if (!gridApi.value?.startEditingCell || rowIndex < 0 || !colKey) return
    gridApi.value.startEditingCell({ rowIndex, colKey })
  },
  getFilterState: () => ({ active: activeFilterState.value.slice(), model: filterModelState.value }),
  getSortState: () => ({ active: activeSortState.value.slice() }),
  openColumnSettings: () => {
    if (!props.showColumnSettings) return
    columnSettingsOpen.value = true
  },
  api: gridApi,
  columnApi
})
</script>

<style scoped>
.dg-root {
  height: 100%;
  display: flex;
  flex-direction: column;
  min-height: 0;
}
.dg-table {
  flex: 1;
  min-height: 0;
  width: 100%;
}
/* Column settings drawer */
.dg-drawer-head {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: 1;
}
.dg-drawer-title {
  font-weight: 600;
  font-size: 14px;
}
.dg-drawer-count {
  font-size: 12px;
  color: var(--text-secondary);
  margin-left: auto;
}
.dg-col-panel-actions {
  display: flex;
  justify-content: space-between;
  gap: 4px;
  padding-bottom: 8px;
  border-bottom: 1px solid var(--border-color);
  margin-bottom: 6px;
}
.dg-col-list {
  display: flex;
  flex-direction: column;
  gap: 1px;
}
.dg-col-item {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 5px 8px;
  border-radius: 4px;
  cursor: pointer;
  font-size: 13px;
  transition: background 0.15s;
}
.dg-col-item:hover {
  background: var(--bg-hover);
}
.dg-col-item.is-hidden {
  opacity: 0.5;
}
.dg-col-item-key {
  font-family: var(--font-mono, Consolas, monospace);
  font-size: 11px;
  color: var(--text-secondary);
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dg-col-item-title {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--text-primary);
}

.dg-table {
  border: 1px solid var(--border-color);
  border-radius: 10px;
  overflow: hidden;
}
.dg-table :deep(.ag-root-wrapper) {
  --ag-background-color: var(--bg-panel);
  --ag-foreground-color: var(--text-primary);
  --ag-header-background-color: color-mix(in srgb, var(--bg-hover) 88%, var(--bg-panel));
  --ag-header-foreground-color: var(--text-secondary);
  --ag-secondary-foreground-color: var(--text-secondary);
  --ag-border-color: color-mix(in srgb, var(--border-color) 68%, transparent);
  --ag-row-border-color: color-mix(in srgb, var(--border-color) 48%, transparent);
  --ag-odd-row-background-color: color-mix(in srgb, var(--bg-panel) 94%, var(--bg-elevated));
  --ag-row-hover-color: color-mix(in srgb, var(--accent) 9%, var(--bg-elevated));
  --ag-selected-row-background-color: color-mix(in srgb, var(--accent) 15%, var(--bg-elevated));
  --ag-range-selection-background-color: color-mix(in srgb, var(--accent) 12%, transparent);
  --ag-input-focus-border-color: color-mix(in srgb, var(--accent) 58%, var(--border-color));
  --ag-checkbox-background-color: var(--bg-panel);
  --ag-checkbox-unchecked-color: color-mix(in srgb, var(--text-secondary) 78%, var(--border-color));
  --ag-checkbox-checked-color: var(--accent);
  --ag-checkbox-indeterminate-color: var(--accent);
  border: none;
  border-radius: 0;
  background: var(--bg-panel);
  color: var(--text-primary);
}
.dg-table :deep(.ag-root),
.dg-table :deep(.ag-body),
.dg-table :deep(.ag-body-viewport),
.dg-table :deep(.ag-center-cols-viewport),
.dg-table :deep(.ag-center-cols-container),
.dg-table :deep(.ag-body-horizontal-scroll-viewport),
.dg-table :deep(.ag-overlay-no-rows-wrapper) {
  background: var(--bg-panel);
}
.dg-table :deep(.ag-header) {
  background: color-mix(in srgb, var(--bg-hover) 88%, var(--bg-panel));
  color: var(--text-secondary);
  border-bottom-color: color-mix(in srgb, var(--border-color) 72%, transparent);
}
.dg-table :deep(.ag-header-cell),
.dg-table :deep(.ag-header-group-cell),
.dg-table :deep(.ag-header-icon),
.dg-table :deep(.ag-sort-indicator-icon),
.dg-table :deep(.ag-overlay),
.dg-table :deep(.ag-overlay-wrapper) {
  color: var(--text-secondary);
}
.dg-table :deep(.ag-row) {
  background: var(--bg-elevated);
  border-bottom-color: color-mix(in srgb, var(--border-color) 46%, transparent);
}
.dg-table :deep(.ag-row.ag-row-odd) {
  background: color-mix(in srgb, var(--bg-panel) 94%, var(--bg-elevated));
}
.dg-table :deep(.ag-row.ag-row-hover) {
  background: color-mix(in srgb, var(--accent) 9%, var(--bg-elevated));
}
.dg-table :deep(.ag-row.ag-row-selected) {
  background: color-mix(in srgb, var(--accent) 15%, var(--bg-elevated));
}
.dg-table :deep(.ag-cell) {
  font-size: 12px;
  color: var(--text-primary);
  border-color: color-mix(in srgb, var(--border-color) 52%, transparent);
  font-family: ui-monospace, 'Cascadia Code', 'Fira Code', Consolas, 'Liberation Mono', monospace;
}
.dg-table :deep(.ag-cell input[type='checkbox']) {
  width: 14px;
  height: 14px;
  accent-color: var(--accent);
}
.dg-table :deep(.ag-checkbox-input-wrapper) {
  color: color-mix(in srgb, var(--text-secondary) 78%, var(--border-color));
  border-radius: 4px;
}
.dg-table :deep(.ag-checkbox-input-wrapper::after) {
  color: inherit;
}
.dg-table :deep(.ag-checkbox-input-wrapper.ag-checked),
.dg-table :deep(.ag-checkbox-input-wrapper.ag-indeterminate) {
  color: var(--accent);
}
.dg-table :deep(.ag-checkbox-input-wrapper:hover) {
  color: color-mix(in srgb, var(--accent) 72%, var(--text-secondary));
}
.dg-table :deep(.ag-checkbox-input-wrapper:focus-within) {
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--accent) 22%, transparent);
}
.dg-table :deep(.ag-header-cell-text) {
  font-weight: 600;
  font-size: 12px;
  color: var(--text-secondary);
}

.dg-table :deep(.ag-header-cell.ag-header-cell-filtered .ag-header-cell-text) {
  color: color-mix(in srgb, var(--accent) 80%, var(--text-secondary));
}

.dg-table :deep(.ag-floating-filter) {
  background: color-mix(in srgb, var(--bg-hover) 92%, transparent);
  border-top: 1px solid var(--border-color);
}

.dg-table :deep(.ag-floating-filter-body input),
.dg-table :deep(.ag-floating-filter-body .ag-input-field-input),
.dg-table :deep(.ag-floating-filter-input input),
.dg-table :deep(.ag-floating-filter-input .ag-input-field-input) {
  height: 26px;
  line-height: 26px;
  border-radius: 6px;
  border: 1px solid var(--border-color);
  background: color-mix(in srgb, var(--bg-elevated) 92%, transparent);
  color: var(--text-primary);
  padding: 0 8px;
  outline: none;
}

.dg-table :deep(.ag-floating-filter-body input::placeholder),
.dg-table :deep(.ag-floating-filter-body .ag-input-field-input::placeholder),
.dg-table :deep(.ag-floating-filter-input input::placeholder),
.dg-table :deep(.ag-floating-filter-input .ag-input-field-input::placeholder) {
  color: var(--text-muted);
}

.dg-table :deep(.ag-floating-filter-body input:focus),
.dg-table :deep(.ag-floating-filter-body .ag-input-field-input:focus),
.dg-table :deep(.ag-floating-filter-input input:focus),
.dg-table :deep(.ag-floating-filter-input .ag-input-field-input:focus) {
  border-color: color-mix(in srgb, var(--accent) 55%, var(--border-color));
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--accent) 14%, transparent);
}

.dg-table :deep(.ag-cell-focus),
.dg-table :deep(.ag-cell-range-selected) {
  outline: 2px solid color-mix(in srgb, var(--accent) 55%, transparent);
  outline-offset: -2px;
}

.dg-table :deep(.ag-body-vertical-scroll-viewport),
.dg-table :deep(.ag-body-horizontal-scroll-viewport),
.dg-table :deep(.ag-center-cols-viewport),
.dg-table :deep(.ag-body-viewport) {
  scrollbar-width: thin;
  scrollbar-color: var(--scrollbar-thumb) var(--scrollbar-track);
}
.dg-table :deep(.ag-body-vertical-scroll-viewport::-webkit-scrollbar),
.dg-table :deep(.ag-body-horizontal-scroll-viewport::-webkit-scrollbar),
.dg-table :deep(.ag-center-cols-viewport::-webkit-scrollbar),
.dg-table :deep(.ag-body-viewport::-webkit-scrollbar) {
  width: 10px;
  height: 10px;
}
.dg-table :deep(.ag-body-vertical-scroll-viewport::-webkit-scrollbar-track),
.dg-table :deep(.ag-body-horizontal-scroll-viewport::-webkit-scrollbar-track),
.dg-table :deep(.ag-center-cols-viewport::-webkit-scrollbar-track),
.dg-table :deep(.ag-body-viewport::-webkit-scrollbar-track) {
  background: var(--scrollbar-track);
}
.dg-table :deep(.ag-body-vertical-scroll-viewport::-webkit-scrollbar-thumb),
.dg-table :deep(.ag-body-horizontal-scroll-viewport::-webkit-scrollbar-thumb),
.dg-table :deep(.ag-center-cols-viewport::-webkit-scrollbar-thumb),
.dg-table :deep(.ag-body-viewport::-webkit-scrollbar-thumb) {
  min-width: 28px;
  min-height: 28px;
  border: 2px solid var(--scrollbar-track);
  border-radius: 999px;
  background: var(--scrollbar-thumb);
}
.dg-table :deep(.ag-body-vertical-scroll-viewport::-webkit-scrollbar-thumb:hover),
.dg-table :deep(.ag-body-horizontal-scroll-viewport::-webkit-scrollbar-thumb:hover),
.dg-table :deep(.ag-center-cols-viewport::-webkit-scrollbar-thumb:hover),
.dg-table :deep(.ag-body-viewport::-webkit-scrollbar-thumb:hover) {
  background: var(--scrollbar-thumb-hover);
}
.dg-table :deep(.ag-body-horizontal-scroll),
.dg-table :deep(.ag-body-vertical-scroll) {
  background: var(--scrollbar-track);
}
.dg-table :deep(.ag-pinned-left-cols-container) {
  box-shadow: 5px 0 12px color-mix(in srgb, #000 18%, transparent);
}

/* Row status indicators */
.dg-table :deep(.dg-row-inserted) {
  border-left: 3px solid var(--success) !important;
  box-shadow: inset 3px 0 0 var(--success);
}
.dg-table :deep(.dg-row-inserted .ag-cell) {
  background: color-mix(in srgb, var(--success) 14%, var(--bg-elevated));
}
.dg-table :deep(.dg-row-updated) {
  border-left: 3px solid var(--warning) !important;
  box-shadow: inset 3px 0 0 var(--warning);
}
.dg-table :deep(.dg-row-updated .ag-cell) {
  background: color-mix(in srgb, var(--warning) 16%, var(--bg-elevated));
}
.dg-table :deep(.dg-row-deleted) {
  border-left: 3px solid var(--danger) !important;
  box-shadow: inset 3px 0 0 var(--danger);
}
.dg-table :deep(.dg-row-deleted .ag-cell) {
  background: color-mix(in srgb, var(--danger) 16%, var(--bg-elevated));
  color: color-mix(in srgb, var(--text-primary) 62%, var(--text-muted));
  text-decoration: line-through;
  opacity: 0.82;
}
</style>
