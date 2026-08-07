<template>
  <el-dialog
    :model-value="visible"
    @update:model-value="$emit('update:visible', $event)"
    title="ER 建模"
    width="96%"
    top="1vh"
    :close-on-click-modal="false"
    destroy-on-close
    class="er-modeling-dialog tool-form-dialog"
    :fullscreen="fullscreen"
  >
    <template #header>
      <DialogFullscreenHeader v-model:fullscreen="fullscreen" title="ER 建模" />
    </template>
    <!-- Toolbar -->
    <div class="er-toolbar">
      <el-input v-model="modelName" size="small" class="er-model-name" placeholder="模型名称" data-testid="er-model-name" />
      <el-button size="small" @click="saveCurrentModel" data-testid="er-save-model">保存</el-button>
      <el-button size="small" @click="saveAsModel" data-testid="er-save-as-model">另存为</el-button>
      <el-button size="small" @click="openModelList" data-testid="er-model-list-button">模型列表</el-button>
      <el-button size="small" @click="exportModelJson" data-testid="er-export-json">导出 JSON</el-button>
      <el-button size="small" @click="triggerModelImport" data-testid="er-import-json">导入 JSON</el-button>
      <input ref="modelImportInput" type="file" accept="application/json,.json" class="er-file-input" @change="importModelJson" />
      <el-divider direction="vertical" />
      <el-button size="small" @click="doReverseEngineering()" :loading="loading" :icon="RefreshRight">
        重新加载
      </el-button>
      <el-select
        v-model="selectedTableNames"
        multiple
        filterable
        collapse-tags
        collapse-tags-tooltip
        clearable
        size="small"
        placeholder="筛选并选择表"
        class="er-table-selector"
      >
        <el-option v-for="name in uniqueAvailableTables" :key="name" :label="name" :value="name" />
      </el-select>
      <el-button size="small" :disabled="loading || !selectedTableNames.length" @click="doReverseEngineering(selectedTableNames)">
        只加载选中表
      </el-button>
      <el-divider direction="vertical" />
      <el-button size="small" :icon="Plus" @click="addNewTable" data-testid="er-add-table">添加表</el-button>
      <el-button size="small" :icon="Connection" @click="startAddRelation" :type="addingRelation ? 'primary' : ''" data-testid="er-add-relation">
        {{ addingRelation ? '取消连线' : '添加关系' }}
      </el-button>
      <el-divider direction="vertical" />
      <el-button size="small" :icon="CaretRight" @click="showForwardEngineering" data-testid="er-forward-engineering">正向工程</el-button>
      <el-button size="small" @click="doAutoLayout">
        <DIcon name="expand_all" :size="15" aria-hidden="true" />
        自动布局
      </el-button>
      <el-button size="small" @click="exportSvg" data-testid="er-export-svg">
        <DIcon name="export" :size="15" aria-hidden="true" />
        导出 SVG
      </el-button>
      <span class="er-info">{{ erTables.length }} 张表 / {{ erRelations.length }} 个关系</span>
    </div>
    <div v-if="erRelations.length" class="er-relation-list" data-testid="er-relation-list">
      <span
        v-for="relation in erRelations"
        :key="relation.id"
        class="er-relation-item"
        :data-source-table="tableNameById(relation.sourceTable)"
        :data-target-table="tableNameById(relation.targetTable)"
      >
        {{ tableNameById(relation.sourceTable) }}.{{ relation.columnMappings.map(item => item.sourceColumn).join(', ') }}
        → {{ tableNameById(relation.targetTable) }}.{{ relation.columnMappings.map(item => item.targetColumn).join(', ') }}
      </span>
    </div>

    <div v-if="loading" class="er-loading">
      <el-icon class="is-loading" :size="24"><Loading /></el-icon>
      <span>正在加载表结构... {{ loadedCount }} / {{ loadingTotal }}</span>
    </div>
    <el-alert v-if="loadFailures.length" type="warning" :closable="false" show-icon class="er-load-failures">
      <template #title>已加载其余表，{{ loadFailures.length }} 张表失败</template>
      <div v-for="failure in loadFailures" :key="failure.tableName" class="er-load-failure-item">
        <strong>{{ failure.tableName }}</strong>：{{ failure.message }}
      </div>
    </el-alert>

    <!-- Relation adding dialog -->
    <el-dialog
      v-model="relationDialogVisible"
      title="添加关系"
      width="500px"
      append-to-body
      :fullscreen="relationFullscreen"
      class="tool-form-dialog"
    >
      <template #header>
        <DialogFullscreenHeader v-model:fullscreen="relationFullscreen" title="添加关系" />
      </template>
      <el-form label-width="80px" size="small">
        <el-form-item label="父表">
          <el-select v-model="relForm.sourceTable" filterable @change="onRelSourceChange" data-testid="er-relation-parent-table">
            <el-option v-for="t in erTables" :key="t.id" :label="t.name" :value="t.id" />
          </el-select>
        </el-form-item>
        <el-form-item label="父表列">
          <el-select v-model="relForm.sourceColumn" filterable data-testid="er-relation-parent-column">
            <el-option v-for="c in relSourceCols" :key="c.id" :label="c.name" :value="c.name" />
          </el-select>
        </el-form-item>
        <el-form-item label="子表">
          <el-select v-model="relForm.targetTable" filterable @change="onRelTargetChange" data-testid="er-relation-child-table">
            <el-option v-for="t in erTables" :key="t.id" :label="t.name" :value="t.id" />
          </el-select>
        </el-form-item>
        <el-form-item label="子表列">
          <el-select v-model="relForm.targetColumn" filterable data-testid="er-relation-child-column">
            <el-option v-for="c in relTargetCols" :key="c.id" :label="c.name" :value="c.name" />
          </el-select>
        </el-form-item>
      </el-form>
      <template #footer>
        <div class="dlg-footer">
          <div></div>
          <div class="dlg-footer-right">
            <el-button class="dlg-btn" @click="relationDialogVisible = false">取消</el-button>
            <el-button type="primary" class="dlg-btn" @click="confirmAddRelation" :disabled="!relForm.sourceColumn || !relForm.targetColumn">确定</el-button>
          </div>
        </div>
      </template>
    </el-dialog>

    <!-- Forward engineering dialog -->
    <el-dialog
      v-model="forwardDialogVisible"
      title="正向工程 — DDL 预览"
      width="700px"
      append-to-body
      :fullscreen="forwardFullscreen"
      class="tool-form-dialog"
    >
      <template #header>
        <DialogFullscreenHeader v-model:fullscreen="forwardFullscreen" title="正向工程 · DDL 预览" />
      </template>
      <div class="forward-info" data-testid="er-forward-summary">
        以下 DDL 将按依赖顺序创建 <strong>{{ forwardPlan?.tables.length || 0 }}</strong> 张新表和
        <strong>{{ forwardPlan?.relations.length || 0 }}</strong> 个外键关系
      </div>
      <el-alert
        v-for="warning in forwardPlan?.warnings || []"
        :key="warning"
        :title="warning"
        type="warning"
        :closable="false"
        show-icon
        class="forward-warning"
      />
      <el-input
        type="textarea"
        :model-value="forwardSql"
        :rows="20"
        readonly
        class="forward-sql tool-textarea--code"
        data-testid="er-forward-sql"
      />
      <template #footer>
        <div class="dlg-footer">
          <div class="forward-context">{{ props.database }}{{ props.schemaName ? ' / ' + props.schemaName : '' }} · {{ props.dbType }}</div>
          <div class="dlg-footer-right forward-actions">
            <el-button class="dlg-btn" @click="forwardDialogVisible = false">关闭</el-button>
            <el-button class="dlg-btn" @click="copyForwardSql" data-testid="er-forward-copy">复制 SQL</el-button>
            <el-button class="dlg-btn" @click="downloadForwardSql" data-testid="er-forward-download">下载 SQL</el-button>
            <el-button class="dlg-btn" @click="sendForwardSqlToEditor" data-testid="er-forward-send-editor">发送到 SQL 编辑器</el-button>
            <el-button type="primary" class="dlg-btn" :loading="forwardExecuting" @click="executeForwardSql" data-testid="er-forward-execute">
              直接执行并验证
            </el-button>
          </div>
        </div>
      </template>
    </el-dialog>

    <el-dialog v-model="modelListVisible" title="ER 模型列表" width="760px" append-to-body class="tool-form-dialog er-model-list-dialog">
      <el-table :data="savedModels" empty-text="当前数据源上下文暂无已保存模型" data-testid="er-saved-models">
        <el-table-column prop="name" label="模型名称" min-width="180" />
        <el-table-column prop="updatedAt" label="更新时间" min-width="180" />
        <el-table-column label="表/关系" width="110">
          <template #default="scope">{{ scope.row.tables.length }} / {{ scope.row.relations.length }}</template>
        </el-table-column>
        <el-table-column label="操作" width="220" fixed="right">
          <template #default="scope">
            <el-button text type="primary" @click="openSavedModel(scope.row)">打开</el-button>
            <el-button text @click="renameSavedModel(scope.row)">重命名</el-button>
            <el-button text type="danger" @click="removeSavedModel(scope.row)">删除</el-button>
          </template>
        </el-table-column>
      </el-table>
    </el-dialog>

    <!-- Main layout -->
    <div class="er-layout">
      <div ref="flowContainer" class="er-canvas">
        <VueFlow
          :nodes="flowNodes"
          :edges="flowEdges"
          :default-viewport="currentViewport"
          :min-zoom="0.1"
          :max-zoom="2"
          :nodes-draggable="true"
          :apply-default="false"
          @init="onFlowInit"
          @node-click="onNodeClick"
          @edge-click="onEdgeClick"
          @nodes-change="onNodesChange"
          @viewport-change="onViewportChangeEnd"
          @viewport-change-end="onViewportChangeEnd"
        >
          <template #node-erTable="nodeProps">
            <div class="er-node" :data-table-name="nodeProps.data.tableName" :class="{ 'er-node--selected': nodeProps.selected }">
              <div class="er-node-header" :class="{ 'er-node--new': !nodeProps.data.fromDb }">
                {{ nodeProps.data.tableName }}
                <span v-if="!nodeProps.data.fromDb" class="er-node-badge">新</span>
              </div>
              <div class="er-node-cols">
                <div
                  v-for="col in nodeProps.data.columns"
                  :key="col.id"
                  class="er-col"
                  :data-column-name="col.name"
                  :class="{ 'er-col--pk': col.primaryKey, 'er-col--fk': col.foreignKey }"
                >
                  <span class="er-col-badge">{{ col.primaryKey && col.foreignKey ? 'PK/FK' : col.primaryKey ? 'PK' : col.foreignKey ? 'FK' : '' }}</span>
                  <span class="er-col-name">{{ col.name }}</span>
                  <span class="er-col-type">{{ col.dataType }}</span>
                </div>
                <div v-if="!nodeProps.data.columns.length" class="er-col er-col--empty">
                  （空表，点击右侧添加列）
                </div>
              </div>
            </div>
          </template>
          <Background />
          <Controls position="bottom-left" />
        </VueFlow>
      </div>

      <!-- Properties panel -->
      <div class="er-props">
        <template v-if="selectedTable">
          <div class="panel-title">
            {{ selectedTable.name }}
            <el-tag v-if="!selectedTable.fromDb" size="small" type="success">新建</el-tag>
          </div>
          <div class="panel-sub">表名</div>
          <el-input v-model="selectedTable.name" size="small" placeholder="表名" style="margin-bottom: 8px" />

          <div class="panel-indexes" data-testid="er-indexes">
            <div class="panel-sub">索引</div>
            <div v-for="(index, indexPosition) in selectedTable.indices" :key="index.name + '-' + indexPosition" class="index-edit-row">
              <el-input v-model="index.name" size="small" placeholder="索引名称" :disabled="selectedTable.fromDb" />
              <el-select v-model="index.columns" multiple collapse-tags size="small" placeholder="索引字段" :disabled="selectedTable.fromDb">
                <el-option v-for="column in selectedTable.columns" :key="column.id" :label="column.name" :value="column.name" />
              </el-select>
              <el-switch v-model="index.unique" inline-prompt active-text="唯一" inactive-text="普通" :disabled="selectedTable.fromDb" />
              <el-button v-if="!selectedTable.fromDb" text type="danger" :icon="Delete" @click="removeIndex(indexPosition)" />
            </div>
            <el-button v-if="!selectedTable.fromDb" size="small" @click="addNewIndex" data-testid="er-add-index">添加索引</el-button>
          </div>

          <div class="panel-sub">列定义</div>
          <div class="col-list">
            <div
              v-for="col in selectedTable.columns"
              :key="col.id"
              class="col-item"
              :class="{ 'col-item--pk': col.primaryKey, 'col-item--active': editingColId === col.id }"
              @click="editColumn(col)"
            >
              <span class="col-badge">{{ col.primaryKey ? 'PK' : '' }}</span>
              <span class="col-name">{{ col.name }}</span>
              <span class="col-type">{{ col.dataType }}</span>
              <el-button size="small" text :icon="Delete" @click.stop="removeColumn(col.id)" />
            </div>
          </div>

          <!-- Column editing form -->
          <div v-if="editingCol" class="col-edit">
            <el-form size="small" label-width="56px">
              <el-form-item label="列名">
                <el-input v-model="editingCol.name" />
              </el-form-item>
              <el-form-item label="类型">
                <el-autocomplete
                  v-model="editingCol.dataType"
                  :fetch-suggestions="queryTypes"
                  placeholder="数据类型"
                />
              </el-form-item>
              <el-form-item label="可空">
                <el-switch v-model="editingCol.nullable" />
              </el-form-item>
              <el-form-item label="主键">
                <el-switch v-model="editingCol.primaryKey" />
              </el-form-item>
              <el-form-item label="自增">
                <el-switch v-model="editingCol.autoIncrement" />
              </el-form-item>
              <el-form-item label="默认值">
                <el-input v-model="editingCol.defaultValue" />
              </el-form-item>
              <el-form-item label="注释">
                <el-input v-model="editingCol.comment" />
              </el-form-item>
            </el-form>
          </div>

          <el-button size="small" :icon="Plus" @click="addNewColumn" style="margin-top: 8px; width: 100%">
            添加列
          </el-button>

          <el-button
            v-if="!selectedTable.fromDb"
            size="small"
            type="danger"
            :icon="Delete"
            @click="deleteTable"
            style="margin-top: 8px; width: 100%"
          >
            删除此表
          </el-button>
        </template>
        <template v-else>
          <div class="panel-empty">点击画布中的表节点以编辑属性</div>
        </template>
      </div>
    </div>
  </el-dialog>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, nextTick, ref, shallowRef, reactive, computed, watch } from 'vue'
import { VueFlow } from '@vue-flow/core'
import { Background } from '@vue-flow/background'
import { Controls } from '@vue-flow/controls'
import type { Node, Edge, NodeChange, ViewportTransform, VueFlowStore } from '@vue-flow/core'
import dagre from 'dagre'
import {
  Plus, Connection, Delete, RefreshRight, CaretRight, Loading
} from '@element-plus/icons-vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { evictMetadataCache, getTableDetail, getTables } from '../../api/metadata'
import type { TableDetail } from '../../api/metadata'
import { executeSql } from '../../api/sql'
import { newColumnId } from '../../utils/ddlGenerator'
import { buildErForwardEngineeringPlan, type ErForwardEngineeringPlan } from '../../utils/erForwardEngineering'
import { buildErModelSvg } from '../../utils/erSvgExport'
import { getColumnTypeOptions } from '../../utils/dbColumnTypes'
import DialogFullscreenHeader from './DialogFullscreenHeader.vue'
import DIcon from '../DIcon.vue'
import { observeErTheme, resolveErThemePalette } from '../../utils/erTheme'
import { saveText } from '../../utils/fileDownload'
import {
  ER_MODEL_VERSION, assertErModelContext, clearErDraft, createErModelId, deleteErModel, listErModels,
  loadErDraft, parseErModelJson, saveErDraft, saveErModel,
  type ErModelColumn, type ErModelContext, type ErModelDocument,
  type ErModelRelation, type ErModelTable, type ErModelViewport,
} from '../../utils/erModelStorage'
import '@vue-flow/core/dist/style.css'
import '@vue-flow/core/dist/theme-default.css'
import '@vue-flow/controls/dist/style.css'

const props = defineProps<{
  visible: boolean
  connectionId: number
  database: string
  schemaName?: string
  dbType: string
  tables: string[]
}>()

const emit = defineEmits<{
  'update:visible': [val: boolean]
  'send-sql': [payload: { sql: string; connectionId: number; database: string; schemaName?: string }]
}>()
const fullscreen = ref(false)
const relationFullscreen = ref(false)
const forwardFullscreen = ref(false)

// ─── Data model ────────────────────────────────────────────────

type ErColumn = ErModelColumn
type ErTable = ErModelTable
type ErRelation = ErModelRelation

let tableCounter = 0
function nextTableId() { return `t-${++tableCounter}` }

const erTables = ref<ErTable[]>([])
const erRelations = ref<ErRelation[]>([])
const loading = ref(false)
const loadedCount = ref(0)
const loadingTotal = ref(0)
const selectedTableNames = ref<string[]>([])
const loadFailures = ref<Array<{ tableName: string; message: string }>>([])
const uniqueAvailableTables = computed(() => Array.from(new Set(props.tables.filter(Boolean))).sort((a, b) => a.localeCompare(b)))
let reverseGeneration = 0
const flowContainer = ref<HTMLElement>()
const modelImportInput = ref<HTMLInputElement>()
const modelContext = computed<ErModelContext>(() => ({
  dataSourceId: props.connectionId,
  databaseName: props.database,
  schemaName: props.schemaName || undefined,
  dbType: props.dbType || 'MySQL',
}))
const modelName = ref('未命名模型')
const currentModelId = ref<string | null>(null)
const currentModelCreatedAt = ref('')
const draftModelId = ref(createErModelId())
const savedModels = ref<ErModelDocument[]>([])
const modelListVisible = ref(false)
const currentViewport = ref<ErModelViewport>({ x: 0, y: 0, zoom: 0.7 })
let flowStore: VueFlowStore | undefined
let pendingViewport: ErModelViewport | undefined
let applyingModel = false
let draftSaveQueued = false
const erThemePalette = ref(resolveErThemePalette())
let stopErThemeObserver: (() => void) | undefined

onMounted(() => {
  stopErThemeObserver = observeErTheme(palette => {
    erThemePalette.value = palette
  })
})

onBeforeUnmount(() => stopErThemeObserver?.())

const selectedTableId = ref<string | null>(null)
const editingColId = ref<string | null>(null)

function tableNameById(tableId: string) {
  return erTables.value.find(table => table.id === tableId)?.name || tableId
}

const selectedTable = computed(() =>
  erTables.value.find(t => t.id === selectedTableId.value) || null
)
const editingCol = computed(() => {
  if (!editingColId.value || !selectedTable.value) return null
  return selectedTable.value.columns.find(c => c.id === editingColId.value) || null
})

// ─── VueFlow nodes/edges ───────────────────────────────────────

const flowNodes = shallowRef<Node[]>([])
const flowEdges = computed<Edge[]>(() => {
  const palette = erThemePalette.value
  return erRelations.value.map(r => ({
    id: r.id,
    source: r.sourceTable,
    target: r.targetTable,
    sourceHandle: r.sourceColumn,
    targetHandle: r.targetColumn,
    label: r.columnMappings.map(m => `${m.sourceColumn} → ${m.targetColumn}`).join(', '),
    type: 'smoothstep',
    animated: true,
    style: { stroke: palette.edge, strokeWidth: 1.5 },
    labelStyle: { fontSize: '10px', fill: palette.edgeLabel },
    labelBgStyle: { fill: palette.edgeLabelBackground, fillOpacity: 0.9 },
    labelBgPadding: [4, 2] as [number, number],
    labelBgBorderRadius: 3,
  }))
})

const fallbackNodeGapX = 280
const fallbackNodeGapY = 220
const fallbackNodeColumns = 4

function getFallbackNodePosition(index: number) {
  return {
    x: (index % fallbackNodeColumns) * fallbackNodeGapX,
    y: Math.floor(index / fallbackNodeColumns) * fallbackNodeGapY,
  }
}

function syncNodes() {
  const existingNodes = new Map<string, Node>()
  for (const node of flowNodes.value) {
    existingNodes.set(node.id, node)
  }

  flowNodes.value = erTables.value.map((t, index) => ({
    id: t.id,
    type: 'erTable',
    position: existingNodes.get(t.id)?.position ?? getFallbackNodePosition(index),
    data: {
      tableName: t.name,
      columns: t.columns,
      fromDb: t.fromDb,
    },
  }))
}

// Auto-sync when data changes
watch([erTables, erRelations], () => {
  syncNodes()
}, { deep: true })

function onNodesChange(changes: NodeChange[]) {
  flowNodes.value = changes.reduce<Node[]>((nodes, change) => {
    if (change.type === 'position' && change.position) {
      return nodes.map(node => node.id === change.id ? { ...node, position: change.position! } : node)
    }
    if (change.type === 'select') return nodes.map(node => node.id === change.id ? { ...node, selected: change.selected } : node)
    if (change.type === 'remove') return nodes.filter(node => node.id !== change.id)
    if (change.type === 'add') return [...nodes, change.item as unknown as Node]
    return nodes
  }, flowNodes.value)
  queueDraftSave()
}

function onViewportChangeEnd(viewport: ViewportTransform) {
  currentViewport.value = { x: viewport.x, y: viewport.y, zoom: viewport.zoom }
  queueDraftSave()
}

function onFlowInit(store: VueFlowStore) {
  flowStore = store
  if (pendingViewport) {
    const viewport = pendingViewport
    pendingViewport = undefined
    void store.setViewport(viewport)
  }
}

function onNodeClick({ node }: { node: Node }) {
  selectedTableId.value = node.id
  editingColId.value = null
}

function onEdgeClick({ edge }: { edge: Edge }) {
  if (confirm('删除此关系？')) {
    erRelations.value = erRelations.value.filter(r => r.id !== edge.id)
  }
}

// ─── Reverse engineering ───────────────────────────────────────

async function doReverseEngineering(requestedTables: string[] = uniqueAvailableTables.value) {
  const tableNames = Array.from(new Set(requestedTables.filter(Boolean)))
  if (!props.connectionId || !tableNames.length) {
    ElMessage.info('请选择至少一张表进行逆向加载')
    return
  }
  const generation = ++reverseGeneration
  loading.value = true
  loadedCount.value = 0
  loadingTotal.value = tableNames.length
  loadFailures.value = []

  const loadedTables: ErTable[] = []
  const rawRelations: Array<{
    constraintName: string
    childTable: string
    childColumn: string
    parentTable: string
    parentColumn: string
  }> = []

  try {
    for (const tableName of tableNames) {
      if (generation !== reverseGeneration) return
      try {
        const detail: TableDetail = await getTableDetail(
          props.connectionId, tableName, props.database, props.schemaName
        )
        const foreignKeyColumns = new Set((detail.foreignKeys || []).map(fk => fk.columnName))
        loadedTables.push({
          id: nextTableId(),
          name: tableName,
          columns: (detail.columns || []).map(c => ({
            id: newColumnId(),
            name: c.columnName,
            dataType: c.dataType,
            nullable: c.nullable,
            defaultValue: c.defaultValue || '',
            comment: c.columnComment || '',
            primaryKey: c.primaryKey,
            autoIncrement: c.autoIncrement,
            foreignKey: foreignKeyColumns.has(c.columnName),
          })),
          indices: (detail.indices || []).map(index => ({
            name: index.indexName,
            unique: index.unique,
            columns: [...index.columnNames],
          })),
          fromDb: true,
        })
        for (const fk of detail.foreignKeys || []) {
          rawRelations.push({
            constraintName: fk.constraintName || `fk_${tableName}_${fk.columnName}`,
            childTable: tableName,
            childColumn: fk.columnName,
            parentTable: fk.referencedTableName,
            parentColumn: fk.referencedColumnName,
          })
        }
      } catch (error) {
        loadFailures.value.push({
          tableName,
          message: error instanceof Error ? error.message : String(error || '未知错误'),
        })
      } finally {
        loadedCount.value += 1
      }
    }

    if (generation !== reverseGeneration) return
    const tableByName = new Map(loadedTables.map(table => [table.name, table]))
    const relationGroups = new Map<string, typeof rawRelations>()
    for (const relation of rawRelations) {
      const key = `${relation.constraintName}::${relation.parentTable}::${relation.childTable}`
      const group = relationGroups.get(key) || []
      group.push(relation)
      relationGroups.set(key, group)
    }
    const resolvedRelations: ErRelation[] = []
    for (const [key, mappings] of relationGroups) {
      const first = mappings[0]
      const parent = tableByName.get(first.parentTable)
      const child = tableByName.get(first.childTable)
      if (!parent || !child) continue
      resolvedRelations.push({
        id: `rel-${key}`,
        sourceTable: parent.id,
        sourceColumn: first.parentColumn,
        targetTable: child.id,
        targetColumn: first.childColumn,
        columnMappings: mappings.map(mapping => ({
          sourceColumn: mapping.parentColumn,
          targetColumn: mapping.childColumn,
        })),
      })
    }

    erTables.value = loadedTables
    erRelations.value = resolvedRelations
    selectedTableId.value = null
    editingColId.value = null
    syncNodes()
    doAutoLayout()
  } finally {
    if (generation === reverseGeneration) loading.value = false
  }
}

// ─── Add table ─────────────────────────────────────────────────

function addNewTable() {
  const id = nextTableId()
  erTables.value.push({
    id,
    name: `new_table_${erTables.value.filter(t => !t.fromDb).length + 1}`,
    columns: [],
    indices: [],
    fromDb: false,
  })
  selectedTableId.value = id
  editingColId.value = null
}

function deleteTable() {
  if (!selectedTableId.value) return
  erTables.value = erTables.value.filter(t => t.id !== selectedTableId.value)
  erRelations.value = erRelations.value.filter(
    r => r.sourceTable !== selectedTableId.value && r.targetTable !== selectedTableId.value
  )
  selectedTableId.value = null
  editingColId.value = null
}

// ─── Column editing ────────────────────────────────────────────

function addNewColumn() {
  if (!selectedTable.value) return
  const col: ErColumn = {
    id: newColumnId(),
    name: `col_${selectedTable.value.columns.length + 1}`,
    dataType: 'VARCHAR(255)',
    nullable: true,
    defaultValue: '',
    comment: '',
    primaryKey: false,
    autoIncrement: false,
    foreignKey: false,
  }
  selectedTable.value.columns.push(col)
  editingColId.value = col.id
}

function editColumn(col: ErColumn) {
  editingColId.value = col.id
}

function removeColumn(colId: string) {
  if (!selectedTable.value) return
  selectedTable.value.columns = selectedTable.value.columns.filter(c => c.id !== colId)
  if (editingColId.value === colId) editingColId.value = null
}

function queryTypes(query: string, cb: (results: { value: string }[]) => void) {
  const types = getColumnTypeOptions(props.dbType || 'MySQL')
  const q = query.toLowerCase()
  cb(types.filter(t => t.toLowerCase().includes(q)).map(t => ({ value: t })))
}

function addNewIndex() {
  if (!selectedTable.value || selectedTable.value.fromDb) return
  const indexNumber = selectedTable.value.indices.length + 1
  selectedTable.value.indices.push({
    name: `idx_${selectedTable.value.name}_${indexNumber}`,
    unique: false,
    columns: selectedTable.value.columns[0]?.name ? [selectedTable.value.columns[0].name] : [],
  })
}

function removeIndex(indexPosition: number) {
  if (!selectedTable.value || selectedTable.value.fromDb) return
  selectedTable.value.indices.splice(indexPosition, 1)
}

// ─── Add relation ──────────────────────────────────────────────

const addingRelation = ref(false)
const relationDialogVisible = ref(false)
const relForm = reactive({
  sourceTable: '',
  sourceColumn: '',
  targetTable: '',
  targetColumn: '',
})

const relSourceCols = computed(() =>
  erTables.value.find(t => t.id === relForm.sourceTable)?.columns || []
)
const relTargetCols = computed(() =>
  erTables.value.find(t => t.id === relForm.targetTable)?.columns || []
)

function startAddRelation() {
  if (addingRelation.value) {
    addingRelation.value = false
    return
  }
  relForm.sourceTable = ''
  relForm.sourceColumn = ''
  relForm.targetTable = ''
  relForm.targetColumn = ''
  relationDialogVisible.value = true
  addingRelation.value = true
}

function onRelSourceChange() {
  relForm.sourceColumn = ''
}
function onRelTargetChange() {
  relForm.targetColumn = ''
}

function confirmAddRelation() {
  if (!relForm.sourceColumn || !relForm.targetColumn) return
  const srcName = erTables.value.find(t => t.id === relForm.sourceTable)?.name || ''
  const tgtName = erTables.value.find(t => t.id === relForm.targetTable)?.name || ''
  erRelations.value.push({
    id: `rel-${srcName}.${relForm.sourceColumn}->${tgtName}.${relForm.targetColumn}`,
    sourceTable: relForm.sourceTable,
    sourceColumn: relForm.sourceColumn,
    targetTable: relForm.targetTable,
    targetColumn: relForm.targetColumn,
    columnMappings: [{ sourceColumn: relForm.sourceColumn, targetColumn: relForm.targetColumn }],
  })
  const childColumn = erTables.value.find(table => table.id === relForm.targetTable)?.columns.find(column => column.name === relForm.targetColumn)
  if (childColumn) childColumn.foreignKey = true
  relationDialogVisible.value = false
  addingRelation.value = false
}

// ─── Forward engineering ───────────────────────────────────────

const forwardDialogVisible = ref(false)
const forwardSql = ref('')
const forwardPlan = ref<ErForwardEngineeringPlan | null>(null)
const forwardExecuting = ref(false)

function showForwardEngineering() {
  try {
    const plan = buildErForwardEngineeringPlan(erTables.value, erRelations.value, props.dbType || 'MySQL', props.schemaName)
    if (!plan.sql) {
      ElMessage.info('没有新建的表可生成 DDL')
      return
    }
    forwardPlan.value = plan
    forwardSql.value = plan.sql
    forwardDialogVisible.value = true
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '生成正向工程 DDL 失败')
  }
}

async function copyForwardSql() {
  try {
    await navigator.clipboard.writeText(forwardSql.value)
    ElMessage.success('DDL 已复制到剪贴板')
  } catch (error) {
    ElMessage.error(error instanceof Error ? `复制 DDL 失败：${error.message}` : '复制 DDL 失败')
  }
}

function safeDownloadName(value: string): string {
  return value.replace(/[\\/:*?"<>|]+/g, '_').trim() || 'database'
}

async function downloadForwardSql() {
  if (!forwardSql.value) return
  try {
    await saveText(`${safeDownloadName(props.schemaName || props.database)}_er_forward.sql`, forwardSql.value, 'application/sql')
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '下载 DDL 失败')
  }
}

function sendForwardSqlToEditor() {
  if (!forwardSql.value) return
  emit('send-sql', {
    sql: forwardSql.value,
    connectionId: props.connectionId,
    database: props.database,
    schemaName: props.schemaName,
  })
  ElMessage.success('DDL 已发送到 SQL 编辑器')
}

/**
 * 把方言写回的类型名归一到统一口径，用于正向工程后的 metadata 校验。
 *
 * Oracle 没有独立的整数类型：INTEGER / INT / SMALLINT / NUMERIC / DECIMAL 建表后一律
 * 回读成 NUMBER(38)。不归一的话，模型里写 INTEGER、DDL 执行完全成功，校验却报
 * 「类型不符：期望 INTEGER，实际 NUMBER」，整个正向工程被判定为失败。
 *
 * 数值家族的塌缩只对 Oracle 系做：PostgreSQL/MySQL 真的区分 INTEGER 和 BIGINT，
 * 那里的类型不符是需要报出来的真问题。
 */
function metadataTypeKey(value: string, dbType = props.dbType || ''): string {
  const upper = value.toUpperCase().replace(/\s*\(.*/, '').trim()
  const oracleFamily = /ORACLE|^DM$|OCEANBASE_ORACLE|XUGUDB/i.test(dbType)
  const aliases: Record<string, string> = {
    'CHARACTER VARYING': 'VARCHAR',
    VARCHAR2: 'VARCHAR',
    NVARCHAR2: 'NVARCHAR',
    INT4: 'INTEGER',
    INT8: 'BIGINT',
    BOOL: 'BOOLEAN',
  }
  const normalized = aliases[upper] || upper
  if (oracleFamily && ['INTEGER', 'INT', 'SMALLINT', 'BIGINT', 'NUMERIC', 'DECIMAL', 'NUMBER'].includes(normalized)) return 'NUMBER'
  return normalized
}

function erIdentifierKey(value: string): string {
  return value.trim().toLocaleLowerCase()
}

async function verifyForwardMetadata(plan: ErForwardEngineeringPlan): Promise<void> {
  await evictMetadataCache(props.connectionId)
  const names = await getTables(props.connectionId, props.database, props.schemaName)
  const actualNames = new Map((names || []).map(name => [erIdentifierKey(String(name)), String(name)]))
  const tableById = new Map(erTables.value.map(table => [table.id, table]))
  for (const expectedTable of plan.tables) {
    const actualName = actualNames.get(erIdentifierKey(expectedTable.name))
    if (!actualName) throw new Error(`执行后 metadata 未找到表 ${expectedTable.name}`)
    const detail = await getTableDetail(props.connectionId, actualName, props.database, props.schemaName)
    const actualColumns = new Map((detail.columns || []).map(column => [erIdentifierKey(column.columnName), column]))
    for (const expectedColumn of expectedTable.columns) {
      const actualColumn = actualColumns.get(erIdentifierKey(expectedColumn.name))
      if (!actualColumn) throw new Error(`表 ${expectedTable.name} 缺少字段 ${expectedColumn.name}`)
      const expectedType = metadataTypeKey(expectedColumn.dataType)
      const actualType = metadataTypeKey(actualColumn.dataType)
      if (expectedType !== actualType && !actualType.includes(expectedType) && !expectedType.includes(actualType)) {
        throw new Error(`表 ${expectedTable.name}.${expectedColumn.name} 类型不符：期望 ${expectedColumn.dataType}，实际 ${actualColumn.dataType}`)
      }
      if (!expectedColumn.nullable && !expectedColumn.primaryKey && actualColumn.nullable) {
        throw new Error(`表 ${expectedTable.name}.${expectedColumn.name} 应为 NOT NULL`)
      }
      if (expectedColumn.primaryKey && !actualColumn.primaryKey) {
        throw new Error(`表 ${expectedTable.name}.${expectedColumn.name} 的主键 metadata 未生效`)
      }
      const expectedDefault = expectedColumn.defaultValue.trim().replace(/^['"]|['"]$/g, '').toLocaleLowerCase()
      if (expectedDefault) {
        const actualDefault = String(actualColumn.defaultValue || '').toLocaleLowerCase()
        if (!actualDefault.includes(expectedDefault)) throw new Error(`表 ${expectedTable.name}.${expectedColumn.name} 默认值未生效`)
      }
    }
    const actualIndices = new Map((detail.indices || []).map(index => [erIdentifierKey(index.indexName), index]))
    for (const expectedIndex of expectedTable.indices) {
      const actualIndex = actualIndices.get(erIdentifierKey(expectedIndex.name))
      if (!actualIndex) throw new Error(`表 ${expectedTable.name} 缺少索引 ${expectedIndex.name}`)
      if (Boolean(actualIndex.unique) !== Boolean(expectedIndex.unique)) throw new Error(`表 ${expectedTable.name} 的索引 ${expectedIndex.name} 唯一性不符`)
    }
    const childRelations = plan.relations.filter(relation => relation.targetTable === expectedTable.id)
    for (const relation of childRelations) {
      const parent = tableById.get(relation.sourceTable)
      if (!parent) continue
      const mappings = relation.columnMappings?.length ? relation.columnMappings : [{ sourceColumn: relation.sourceColumn, targetColumn: relation.targetColumn }]
      for (const mapping of mappings) {
        const actualForeignKey = (detail.foreignKeys || []).find(foreignKey =>
          erIdentifierKey(foreignKey.columnName) === erIdentifierKey(mapping.targetColumn) &&
          erIdentifierKey(foreignKey.referencedTableName) === erIdentifierKey(parent.name) &&
          erIdentifierKey(foreignKey.referencedColumnName) === erIdentifierKey(mapping.sourceColumn)
        )
        if (!actualForeignKey) throw new Error(`表 ${expectedTable.name}.${mapping.targetColumn} 的外键 metadata 未生效`)
      }
    }
  }
}

async function executeForwardSql() {
  const plan = forwardPlan.value
  if (!plan?.sql || forwardExecuting.value) return
  forwardExecuting.value = true
  try {
    const result = await executeSql({
      dataSourceId: props.connectionId,
      databaseName: props.database,
      schemaName: props.schemaName,
      sql: plan.sql,
      stopOnError: true,
      transactional: false,
    })
    const failedItem = result.batchItems?.find(item => !item.success)
    if (!result.success || result.hasErrors || failedItem) throw new Error(failedItem?.message || result.message || 'DDL 执行失败')
    await verifyForwardMetadata(plan)
    const executedIds = new Set(plan.tables.map(table => table.id))
    erTables.value.forEach(table => {
      if (executedIds.has(table.id)) table.fromDb = true
    })
    saveErDraft(buildCurrentModel())
    forwardDialogVisible.value = false
    ElMessage.success(`正向工程执行成功，已通过 metadata 验证 ${plan.tables.length} 张表`)
  } catch (error) {
    ElMessage.error(error instanceof Error ? `正向工程失败：${error.message}` : '正向工程执行失败')
  } finally {
    forwardExecuting.value = false
  }
}

// ─── Auto layout ───────────────────────────────────────────────

function doAutoLayout() {
  if (!erTables.value.length) return
  if (flowNodes.value.length !== erTables.value.length) {
    syncNodes()
  }

  const g = new dagre.graphlib.Graph()
  g.setGraph({ rankdir: 'LR', nodesep: 80, ranksep: 200, marginx: 40, marginy: 40 })
  g.setDefaultNodeLabel(() => ({}))
  g.setDefaultEdgeLabel(() => ({ width: 10, height: 10 }))

  const colHeight = 22
  const headerHeight = 32
  const nodeWidth = 230

  for (const t of erTables.value) {
    const h = headerHeight + Math.max(t.columns.length, 1) * colHeight + 8
    g.setNode(t.id, { width: nodeWidth, height: h })
  }
  for (const r of erRelations.value) {
    g.setEdge(r.sourceTable, r.targetTable)
  }

  dagre.layout(g)

  const layoutPositions = new Map<string, { x: number; y: number }>()
  for (const table of erTables.value) {
    const pos = g.node(table.id)
    if (pos) {
      layoutPositions.set(table.id, { x: pos.x - pos.width / 2, y: pos.y - pos.height / 2 })
    }
  }

  flowNodes.value = flowNodes.value.map(node => {
    const position = layoutPositions.get(node.id)
    return position ? { ...node, position } : node
  })
}

// ─── Model persistence ─────────────────────────────────────────

function cloneModelValue<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function buildCurrentModel(options: { id?: string; name?: string; createdAt?: string; updatedAt?: string } = {}): ErModelDocument {
  const now = options.updatedAt || new Date().toISOString()
  const nodePositions = Object.fromEntries(flowNodes.value.map(node => [node.id, { x: node.position.x, y: node.position.y }]))
  return {
    id: options.id || currentModelId.value || draftModelId.value,
    name: (options.name || modelName.value || '未命名模型').trim(),
    ...modelContext.value,
    tables: cloneModelValue(erTables.value),
    relations: cloneModelValue(erRelations.value),
    nodePositions,
    viewport: { ...currentViewport.value },
    version: ER_MODEL_VERSION,
    createdAt: options.createdAt || currentModelCreatedAt.value || now,
    updatedAt: now,
  }
}

function reloadSavedModels() {
  try {
    savedModels.value = listErModels(modelContext.value)
  } catch (error) {
    savedModels.value = []
    ElMessage.error(error instanceof Error ? error.message : '读取 ER 模型列表失败')
  }
}

async function applyModel(model: ErModelDocument) {
  assertErModelContext(model, modelContext.value)
  applyingModel = true
  reverseGeneration += 1
  try {
    erTables.value = cloneModelValue(model.tables)
    erRelations.value = cloneModelValue(model.relations)
    selectedTableId.value = null
    editingColId.value = null
    loadFailures.value = []
    loading.value = false
    modelName.value = model.name
    currentModelId.value = model.id
    currentModelCreatedAt.value = model.createdAt
    draftModelId.value = model.id
    const positions = model.nodePositions
    flowNodes.value = erTables.value.map((table, index) => ({
      id: table.id,
      type: 'erTable',
      position: positions[table.id] || getFallbackNodePosition(index),
      data: { tableName: table.name, columns: table.columns, fromDb: table.fromDb },
    }))
    currentViewport.value = { ...model.viewport }
    pendingViewport = { ...model.viewport }
    await nextTick()
    if (flowStore) {
      pendingViewport = undefined
      await flowStore.setViewport(model.viewport)
    }
  } finally {
    applyingModel = false
  }
}

function queueDraftSave() {
  if (applyingModel || !props.visible || !props.connectionId || draftSaveQueued) return
  draftSaveQueued = true
  queueMicrotask(() => {
    draftSaveQueued = false
    if (applyingModel || !props.visible || !props.connectionId) return
    try { saveErDraft(buildCurrentModel()) }
    catch (error) { ElMessage.error(error instanceof Error ? `自动保存草稿失败：${error.message}` : '自动保存草稿失败') }
  })
}

async function saveCurrentModel() {
  if (!currentModelId.value) return saveAsModel()
  try {
    const model = saveErModel(buildCurrentModel({ id: currentModelId.value, createdAt: currentModelCreatedAt.value }))
    currentModelCreatedAt.value = model.createdAt
    modelName.value = model.name
    reloadSavedModels()
    saveErDraft(model)
    ElMessage.success('ER 模型已保存')
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : 'ER 模型保存失败')
  }
}

async function saveAsModel() {
  try {
    const { value } = await ElMessageBox.prompt('请输入模型名称', '另存为 ER 模型', {
      inputValue: modelName.value || `${props.database || 'database'} ER 模型`,
      inputValidator: value => Boolean(value.trim()) || '模型名称不能为空',
      confirmButtonText: '保存', cancelButtonText: '取消',
    })
    const now = new Date().toISOString()
    const model = saveErModel(buildCurrentModel({ id: createErModelId(), name: value.trim(), createdAt: now, updatedAt: now }))
    currentModelId.value = model.id
    currentModelCreatedAt.value = model.createdAt
    draftModelId.value = model.id
    modelName.value = model.name
    reloadSavedModels()
    saveErDraft(model)
    ElMessage.success('ER 模型已另存为新模型')
  } catch (error) {
    if (error !== 'cancel' && error !== 'close') ElMessage.error(error instanceof Error ? error.message : '另存为失败')
  }
}

function openModelList() {
  reloadSavedModels()
  modelListVisible.value = true
}

async function openSavedModel(model: ErModelDocument) {
  try {
    await applyModel(model)
    saveErDraft(model)
    modelListVisible.value = false
    ElMessage.success(`已打开模型：${model.name}`)
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '打开模型失败')
  }
}

async function renameSavedModel(model: ErModelDocument) {
  try {
    const { value } = await ElMessageBox.prompt('请输入新名称', '重命名 ER 模型', {
      inputValue: model.name,
      inputValidator: value => Boolean(value.trim()) || '模型名称不能为空',
      confirmButtonText: '重命名', cancelButtonText: '取消',
    })
    const renamed = saveErModel({ ...model, name: value.trim(), updatedAt: new Date().toISOString() })
    if (currentModelId.value === model.id) modelName.value = renamed.name
    reloadSavedModels()
    ElMessage.success('模型已重命名')
  } catch (error) {
    if (error !== 'cancel' && error !== 'close') ElMessage.error(error instanceof Error ? error.message : '重命名失败')
  }
}

async function removeSavedModel(model: ErModelDocument) {
  try {
    await ElMessageBox.confirm(`确定删除模型“${model.name}”吗？`, '删除 ER 模型', { type: 'warning' })
    deleteErModel(modelContext.value, model.id)
    if (currentModelId.value === model.id) {
      currentModelId.value = null
      currentModelCreatedAt.value = ''
      draftModelId.value = createErModelId()
      clearErDraft(modelContext.value)
    }
    reloadSavedModels()
    ElMessage.success('模型已删除')
  } catch (error) {
    if (error !== 'cancel' && error !== 'close') ElMessage.error(error instanceof Error ? error.message : '删除失败')
  }
}

function exportModelJson() {
  try {
    const model = buildCurrentModel()
    const filename = `${model.name.replace(/[\\/:*?"<>|]+/g, '_') || 'er-model'}.json`
    saveText(filename, JSON.stringify(model, null, 2), 'application/json')
      .catch(error => ElMessage.error(error instanceof Error ? error.message : '导出 ER 模型失败'))
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '导出 ER 模型失败')
  }
}

function triggerModelImport() {
  if (modelImportInput.value) {
    modelImportInput.value.value = ''
    modelImportInput.value.click()
  }
}

async function importModelJson(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return
  try {
    const model = parseErModelJson(await file.text())
    assertErModelContext(model, modelContext.value)
    await applyModel({ ...model, id: createErModelId(), name: `${model.name}（导入）`, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() })
    saveErDraft(buildCurrentModel())
    ElMessage.success('ER 模型 JSON 已导入')
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '导入 ER 模型失败')
  } finally {
    input.value = ''
  }
}

watch([erTables, erRelations, flowNodes, currentViewport, modelName], queueDraftSave, { deep: true })

// ─── Export ────────────────────────────────────────────────────

function exportSvg() {
  try {
    const nodePositions = Object.fromEntries(flowNodes.value.map(node => [node.id, { x: node.position.x, y: node.position.y }]))
    const svg = buildErModelSvg({
      title: `${modelName.value || props.database || 'ER 模型'} · ${props.schemaName || props.database}`,
      tables: erTables.value,
      relations: erRelations.value,
      nodePositions,
      palette: resolveErThemePalette(),
    })
    const filename = `er_model_${safeDownloadName(props.schemaName || props.database || 'diagram')}.svg`
    saveText(filename, svg, 'image/svg+xml')
      .catch(error => ElMessage.error(error instanceof Error ? error.message : '导出 SVG 失败'))
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '导出 SVG 失败')
  }
}

// ─── Init: auto reverse on open ────────────────────────────────

watch(
  () => [props.visible, props.connectionId, props.database, props.schemaName] as const,
  async ([visible], previous) => {
    const contextChanged = Boolean(previous) && (
      previous![1] !== props.connectionId || previous![2] !== props.database || previous![3] !== props.schemaName
    )
    if (contextChanged) {
      applyingModel = true
      reverseGeneration += 1
      erTables.value = []
      erRelations.value = []
      flowNodes.value = []
      selectedTableNames.value = []
      loadFailures.value = []
      selectedTableId.value = null
      editingColId.value = null
      loading.value = false
      currentModelId.value = null
      currentModelCreatedAt.value = ''
      draftModelId.value = createErModelId()
      modelName.value = '未命名模型'
      currentViewport.value = { x: 0, y: 0, zoom: 0.7 }
      applyingModel = false
    }
    if (!visible || !props.connectionId) return
    reloadSavedModels()
    if (erTables.value.length === 0) {
      try {
        const draft = loadErDraft(modelContext.value)
        if (draft) {
          await applyModel(draft)
          ElMessage.success(`已恢复草稿：${draft.name}`)
          return
        }
      } catch (error) {
        clearErDraft(modelContext.value)
        ElMessage.error(error instanceof Error ? `ER 草稿损坏，已忽略：${error.message}` : 'ER 草稿损坏，已忽略')
      }
      if (uniqueAvailableTables.value.length) {
        if (uniqueAvailableTables.value.length <= 50) void doReverseEngineering()
        else ElMessage.info('表数量较多，请筛选并选择需要逆向加载的表')
      }
    }
  },
  { immediate: true }
)
</script>

<style>
.er-modeling-dialog {
  max-width: calc(100vw - 24px);
}
.er-model-name { width: 180px; }
.er-file-input { display: none; }
.er-table-selector { width: 300px; }
.er-load-failures { margin-bottom: 10px; max-height: 120px; overflow: auto; }
.er-load-failure-item { margin-top: 4px; word-break: break-word; }
.er-relation-list { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 8px; }
.er-relation-item { padding: 3px 7px; border-radius: 4px; background: var(--el-fill-color-light); font-size: 11px; color: var(--el-text-color-secondary); }
.panel-indexes { margin-bottom: 10px; }
.index-edit-row { display: grid; grid-template-columns: minmax(110px, 1fr) minmax(130px, 1.4fr) auto auto; gap: 6px; align-items: center; margin-bottom: 6px; }
.forward-warning { margin: 8px 0; }
.forward-context { color: var(--el-text-color-secondary); font-size: 12px; }
.forward-actions { flex-wrap: wrap; justify-content: flex-end; }
.er-modeling-dialog .el-dialog__body {
  padding: 0 12px 12px;
  height: calc(94vh - 110px);
  display: flex;
  flex-direction: column;
  overflow: hidden;
}
.er-modeling-dialog.is-fullscreen .el-dialog__body {
  height: calc(100vh - 56px);
}
</style>

<style scoped>
.er-toolbar {
  display: flex; align-items: center; gap: 6px; padding: 8px 0;
  border-bottom: 1px solid var(--border-color); flex-shrink: 0;
  flex-wrap: wrap;
}
.er-info { margin-left: auto; font-size: 12px; color: var(--text-muted); }
.er-loading {
  display: flex; align-items: center; justify-content: center;
  gap: 10px; height: 200px; color: var(--text-secondary);
}

/* Main layout */
.er-layout { display: grid; grid-template-columns: minmax(0, 1fr) minmax(280px, 300px); gap: 10px; flex: 1; min-height: 0; margin-top: 8px; overflow: hidden; }
.er-canvas {
  border: 1px solid color-mix(in srgb, var(--border-color) 82%, transparent); border-radius: 8px;
  background: color-mix(in srgb, var(--bg-elevated) 28%, var(--bg-panel)); overflow: hidden; min-height: 0;
}

/* Properties panel */
.er-props {
  background: color-mix(in srgb, var(--bg-elevated) 30%, transparent); border: 1px solid color-mix(in srgb, var(--border-color) 82%, transparent);
  border-radius: 8px; padding: 12px; overflow: auto; display: flex; flex-direction: column;
}
.panel-title { font-size: 13px; font-weight: 700; margin-bottom: 8px; display: flex; align-items: center; gap: 6px; min-width: 0; }
.panel-sub { font-size: 12px; color: var(--text-muted); margin: 6px 0 4px; }
.panel-empty { color: var(--text-muted); text-align: center; padding-top: 40px; font-size: 13px; }

/* Column list */
.col-list { max-height: 200px; overflow-y: auto; }
.col-item {
  display: flex; align-items: center; padding: 4px 8px; gap: 4px;
  cursor: pointer; border-radius: 4px; font-size: 12px;
}
.col-item:hover { background: var(--bg-elevated); }
.col-item--pk { color: var(--el-color-primary); font-weight: 600; }
.col-item--active { background: color-mix(in srgb, var(--el-color-primary) 10%, transparent); }
.col-badge { width: 20px; font-size: 9px; font-weight: 700; color: var(--el-color-primary); text-align: center; flex-shrink: 0; }
.col-name { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.col-type { color: var(--text-muted); font-size: 11px; flex-shrink: 0; }

/* Column editing */
.col-edit { margin-top: 8px; padding-top: 8px; border-top: 1px solid var(--border-color); }

/* Forward engineering */
.forward-info { margin-bottom: 10px; font-size: 13px; color: var(--text-secondary); }
.forward-sql textarea { font-family: var(--font-mono); font-size: var(--font-size-md); }

/* ER node (VueFlow custom node) */
.er-node {
  width: 220px; background: var(--bg-panel, #fff); border: 1.5px solid var(--border-color);
  border-radius: 6px; font-size: 12px; box-shadow: 0 1px 3px rgba(0,0,0,.08); overflow: hidden;
}
.er-node--selected { border-color: var(--el-color-primary); box-shadow: 0 0 0 2px rgba(64,158,255,.2); }
.er-node-header {
  background: var(--el-color-primary-dark-2, #337ecc); color: #fff;
  padding: 5px 10px; font-weight: 600; font-size: 13px;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  display: flex; align-items: center; gap: 4px;
}
.er-node--new { background: var(--el-color-success-dark-2, #529b2e); }
.er-node-badge {
  font-size: 10px; background: rgba(255,255,255,.3); border-radius: 3px;
  padding: 0 4px; line-height: 16px;
}
.er-node-cols { padding: 2px 0; }
.er-col {
  display: flex; align-items: center; padding: 2px 8px; gap: 4px; line-height: 18px;
}
.er-col--pk { background: rgba(64,158,255,.06); }
.er-col--empty { color: var(--text-muted); font-style: italic; padding: 4px 8px; }
.er-col-badge {
  width: 20px; font-size: 9px; font-weight: 700; color: var(--el-color-primary);
  text-align: center; flex-shrink: 0;
}
.er-col-name { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.er-col-type { color: var(--text-muted); font-size: 11px; flex-shrink: 0; }

@media (max-width: 920px) {
  .er-toolbar {
    align-items: stretch;
  }
  .er-info {
    width: 100%;
    margin-left: 0;
  }
  .er-layout {
    grid-template-columns: 1fr;
    overflow: auto;
  }
  .er-canvas {
    min-height: 420px;
  }
  .er-props {
    min-height: 260px;
  }
}
</style>
