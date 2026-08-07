<template>
  <el-dialog
    :model-value="visible"
    @update:model-value="$emit('update:visible', $event)"
    title="ER 图"
    width="90%"
    top="3vh"
    :close-on-click-modal="false"
    destroy-on-close
    class="er-dialog tool-form-dialog"
  >
    <div v-if="loading" class="er-loading">
      <el-icon class="is-loading" :size="24"><Loading /></el-icon>
      <span>正在加载表结构... {{ loadedCount }} / {{ tables.length }}</span>
    </div>
    <div v-else-if="error" class="er-error">
      <el-result icon="error" :title="error" />
    </div>
    <div v-else class="er-workspace">
      <div class="er-toolbar">
        <el-button size="small" @click="fitView">
          <DIcon name="expand_all" :size="15" aria-hidden="true" />
          适应画布
        </el-button>
        <el-button size="small" @click="exportPng">
          <DIcon name="export" :size="15" aria-hidden="true" />
          导出 PNG
        </el-button>
        <span class="er-info">{{ nodes.length }} 张表 · {{ edges.length }} 个关系</span>
      </div>
      <div ref="flowContainer" class="er-flow">
        <VueFlow
          :id="flowId"
          :nodes="nodes"
          :edges="edges"
          :default-viewport="{ zoom: 0.8 }"
          :min-zoom="0.1"
          :max-zoom="2"
          fit-view-on-init
          @nodes-initialized="onNodesInit"
        >
          <template #node-erTable="nodeProps">
            <div class="er-node" :class="{ 'er-node--selected': nodeProps.selected }">
              <div class="er-node-header">{{ nodeProps.data.tableName }}</div>
              <div class="er-node-cols">
                <div
                  v-for="col in nodeProps.data.columns"
                  :key="col.name"
                  class="er-col"
                  :class="{ 'er-col--pk': col.pk }"
                >
                  <span class="er-col-badge">{{ col.pk ? 'PK' : col.fk ? 'FK' : '' }}</span>
                  <span class="er-col-name">{{ col.name }}</span>
                  <span class="er-col-type">{{ col.type }}</span>
                </div>
              </div>
            </div>
          </template>
          <Background />
          <Controls position="bottom-left" />
        </VueFlow>
      </div>
    </div>
  </el-dialog>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { VueFlow, useVueFlow } from '@vue-flow/core'
import { Background } from '@vue-flow/background'
import { Controls } from '@vue-flow/controls'
import '@vue-flow/core/dist/style.css'
import '@vue-flow/core/dist/theme-default.css'
import '@vue-flow/controls/dist/style.css'
import dagre from 'dagre'
import { toPng } from 'html-to-image'
import { Loading } from '@element-plus/icons-vue'
import DIcon from '../DIcon.vue'
import { getTableDetail } from '../../api/metadata'
import type { TableDetail } from '../../api/metadata'
import type { Node, Edge } from '@vue-flow/core'
import { observeErTheme, resolveErThemePalette, type ErThemePalette } from '../../utils/erTheme'
import { saveBlob } from '../../utils/fileDownload'

const props = defineProps<{
  visible: boolean
  connectionId: number
  database: string
  schemaName?: string
  tables: string[]
}>()

defineEmits<{ 'update:visible': [val: boolean] }>()

interface ErColumn { name: string; type: string; pk: boolean; fk: boolean }

const loading = ref(false)
const error = ref('')
const loadedCount = ref(0)
const nodes = ref<Node[]>([])
const edges = ref<Edge[]>([])
const flowContainer = ref<HTMLElement>()
const erThemePalette = ref(resolveErThemePalette())

// 使用唯一 ID 避免多个 ER 图实例同时存在时 Vue Flow store 冲突
const flowId = `er-diagram-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
const { fitView: vfFitView } = useVueFlow({ id: flowId })

// 取消标志，用于组件卸载或关闭时中断加载
let cancelled = false
let stopErThemeObserver: (() => void) | undefined

function applyThemeToEdges(palette: ErThemePalette) {
  for (const edge of edges.value) {
    edge.style = { stroke: palette.edge, strokeWidth: 1.5 }
    edge.labelStyle = { fontSize: '10px', fill: palette.edgeLabel }
    edge.labelBgStyle = { fill: palette.edgeLabelBackground, fillOpacity: 0.9 }
  }
}

onMounted(() => {
  stopErThemeObserver = observeErTheme(palette => {
    erThemePalette.value = palette
    applyThemeToEdges(palette)
  })
})

onBeforeUnmount(() => {
  cancelled = true
  stopErThemeObserver?.()
})

function onNodesInit() {
  vfFitView({ padding: 0.15 })
}

function fitView() {
  vfFitView({ padding: 0.15 })
}

async function loadAndLayout() {
  if (!props.visible || !props.tables.length) return
  loading.value = true
  error.value = ''
  loadedCount.value = 0
  cancelled = false

  const tableDetails = new Map<string, TableDetail>()

  // 限制并发数，避免同时发起过多请求
  const CONCURRENCY = 6
  const tables = [...props.tables]
  let index = 0

  async function worker() {
    while (index < tables.length && !cancelled) {
      const i = index++
      const tableName = tables[i]
      try {
        const raw = await getTableDetail(props.connectionId, tableName, props.database, props.schemaName)
        const detail: TableDetail = (raw as any)?.data ?? raw
        if (detail && detail.columns) {
          tableDetails.set(tableName, detail)
        }
      } catch { /* skip failed tables */ }
      loadedCount.value = Math.min(i + 1, tables.length)
    }
  }

  const workers = Array.from({ length: Math.min(CONCURRENCY, tables.length) }, () => worker())
  await Promise.all(workers)

  if (cancelled) {
    loading.value = false
    return
  }

  if (tableDetails.size === 0) {
    error.value = '无法加载任何表结构'
    loading.value = false
    return
  }

  // 让出主线程，让 UI 先更新进度
  await new Promise(r => setTimeout(r, 0))
  if (cancelled) {
    loading.value = false
    return
  }

  const g = new dagre.graphlib.Graph()
  g.setGraph({ rankdir: 'LR', nodesep: 80, ranksep: 160, marginx: 40, marginy: 40 })
  g.setDefaultNodeLabel(() => ({}))
  g.setDefaultEdgeLabel(() => ({ width: 10, height: 10 }))

  const nodeMap: Node[] = []
  const edgeMap: Edge[] = []
  const palette = erThemePalette.value
  const colHeight = 22
  const headerHeight = 32
  const nodeWidth = 230

  tableDetails.forEach((detail, tableName) => {
    const cols: ErColumn[] = (detail.columns || []).map(c => ({
      name: c.columnName,
      type: c.dataType,
      pk: !!c.primaryKey,
      fk: !!(detail.foreignKeys || []).some(fk => fk.columnName === c.columnName)
    }))
    const nodeHeight = headerHeight + cols.length * colHeight + 8

    g.setNode(tableName, { width: nodeWidth, height: nodeHeight })
    nodeMap.push({
      id: tableName,
      type: 'erTable',
      position: { x: 0, y: 0 },
      data: { tableName, columns: cols },
    })

    for (const fk of detail.foreignKeys || []) {
      if (tableDetails.has(fk.referencedTableName)) {
        const edgeId = `${tableName}.${fk.columnName}->${fk.referencedTableName}.${fk.referencedColumnName}`
        edgeMap.push({
          id: edgeId,
          source: tableName,
          target: fk.referencedTableName,
          sourceHandle: fk.columnName,
          targetHandle: fk.referencedColumnName,
          label: `${fk.columnName} → ${fk.referencedColumnName}`,
          type: 'smoothstep',
          animated: true,
          style: { stroke: palette.edge, strokeWidth: 1.5 },
          labelStyle: { fontSize: '10px', fill: palette.edgeLabel },
          labelBgStyle: { fill: palette.edgeLabelBackground, fillOpacity: 0.9 },
          labelBgPadding: [4, 2] as [number, number],
          labelBgBorderRadius: 3,
        })
      }
    }
  })

  // Also add edges for tables not yet in graph but referenced
  edgeMap.forEach(e => g.setEdge(e.source, e.target))
  dagre.layout(g)

  for (const n of nodeMap) {
    const pos = g.node(n.id)
    if (pos) {
      n.position = { x: pos.x - pos.width / 2, y: pos.y - pos.height / 2 }
    }
  }

  if (!cancelled) {
    nodes.value = nodeMap
    edges.value = edgeMap
  }
  loading.value = false
}

watch(() => props.visible, v => {
  if (v) {
    loadAndLayout()
  } else {
    cancelled = true
  }
})

async function exportPng() {
  const el = flowContainer.value?.querySelector('.vue-flow__viewport') as HTMLElement
  if (!el) return
  try {
    const dataUrl = await toPng(el, {
      backgroundColor: resolveErThemePalette().canvasBackground,
      pixelRatio: window.devicePixelRatio,
    })
    const blob = await (await fetch(dataUrl)).blob()
    await saveBlob(`er_${props.database || 'diagram'}.png`, blob)
  } catch {
    // ignore export errors
  }
}
</script>

<style>
.er-dialog.tool-form-dialog .el-dialog__body {
  box-sizing: border-box;
  display: flex;
  height: calc(94vh - 64px);
  max-height: none;
  flex-direction: column;
  overflow: hidden;
  padding: 0 12px 12px;
}
</style>

<style scoped>
.er-loading {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  flex: 1;
  min-height: 200px;
  color: var(--text-secondary);
}
.er-error { flex: 1; min-height: 200px; display: flex; align-items: center; justify-content: center; }
.er-workspace {
  display: flex;
  flex: 1;
  min-height: 0;
  flex-direction: column;
}
.er-toolbar {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 0;
}
.er-info { margin-left: auto; font-size: 12px; color: var(--text-muted); }
.er-flow {
  flex: 1;
  min-height: 0;
  overflow: hidden;
  border: 1px solid var(--border-color);
  border-radius: 8px;
  background: var(--bg-panel);
}

/* ER node */
.er-node {
  width: 220px;
  background: var(--bg-panel, #fff);
  border: 1.5px solid var(--border-color);
  border-radius: 6px;
  font-size: 12px;
  box-shadow: 0 1px 3px rgba(0,0,0,.08);
  overflow: hidden;
}
.er-node--selected { border-color: var(--el-color-primary); box-shadow: 0 0 0 2px rgba(64,158,255,.2); }
.er-node-header {
  background: var(--el-color-primary-dark-2, #337ecc);
  color: #fff;
  padding: 5px 10px;
  font-weight: 600;
  font-size: 13px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.er-node-cols { padding: 2px 0; }
.er-col {
  display: flex;
  align-items: center;
  padding: 2px 8px;
  gap: 4px;
  line-height: 18px;
}
.er-col--pk { background: rgba(64,158,255,.06); }
.er-col-badge {
  width: 20px;
  font-size: 9px;
  font-weight: 700;
  color: var(--el-color-primary);
  text-align: center;
  flex-shrink: 0;
}
.er-col-name { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.er-col-type { color: var(--text-muted); font-size: 11px; flex-shrink: 0; }
</style>
