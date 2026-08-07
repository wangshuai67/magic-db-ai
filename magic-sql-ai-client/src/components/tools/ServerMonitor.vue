<template>
  <div class="monitor-page">
    <div v-if="!conn" class="monitor-empty">
      <el-select v-model="selectedDsId" placeholder="选择数据源" filterable size="default" style="width: 280px" @change="onDsChange">
        <el-option v-for="ds in dataSources" :key="ds.id" :label="`${ds.name} (${ds.dbType})`" :value="ds.id!" />
      </el-select>
      <p class="empty-hint">选择数据源以查看真实服务器状态、活动进程、慢查询和变量</p>
    </div>

    <template v-else>
      <div class="monitor-toolbar">
        <el-select v-model="selectedDsId" filterable size="small" class="connection-select" @change="onDsChange">
          <el-option v-for="ds in dataSources" :key="ds.id" :label="`${ds.name} (${ds.dbType})`" :value="ds.id!" />
        </el-select>
        <span class="conn-info" :title="connectionSummary">
          <span class="conn-dot" :class="{ unsupported: Boolean(unsupportedReason) }" />
          {{ connectionSummary }}
        </span>
        <el-button size="small" @click="refresh()" :loading="loading" :disabled="Boolean(unsupportedReason)">刷新全部</el-button>
        <el-select v-model="refreshInterval" size="small" style="width: 120px" :disabled="Boolean(unsupportedReason)" @change="onRefreshIntervalChange">
          <el-option label="不自动刷新" :value="0" />
          <el-option label="每 5 秒" :value="5" />
          <el-option label="每 10 秒" :value="10" />
          <el-option label="每 30 秒" :value="30" />
        </el-select>
      </div>

      <el-alert
        v-if="unsupportedReason"
        :title="unsupportedReason"
        type="warning"
        :closable="false"
        show-icon
        class="region-alert"
      />

      <template v-else>
        <section ref="statusSectionRef" class="monitor-region status-region">
          <div class="region-header">
            <strong>服务器状态</strong>
            <el-button link size="small" :loading="areaLoading.status" @click="refreshStatus()">刷新状态</el-button>
          </div>
          <el-alert v-if="errors.status" :title="errors.status" type="error" :closable="false" show-icon class="region-alert">
            <template #default><el-button link type="primary" @click="refreshStatus()">重试</el-button></template>
          </el-alert>
          <div v-if="status" class="metrics-grid">
            <div v-for="m in status.metrics" :key="m.key" class="metric-card">
              <div class="metric-value">{{ m.value }}</div>
              <div class="metric-label">{{ m.label }}</div>
              <div v-if="m.unit" class="metric-unit">{{ m.unit }}</div>
            </div>
          </div>
          <div v-else-if="areaLoading.status" class="monitor-loading">正在读取服务器状态…</div>
          <el-empty v-else description="暂无服务器状态" :image-size="64" />
        </section>

        <el-tabs v-model="activeTab" class="monitor-tabs" @tab-change="onTabChange">
          <el-tab-pane label="进程列表" name="process">
            <div class="region-header">
              <span>活动进程（{{ processList.length }}）</span>
              <el-button link size="small" :loading="areaLoading.process" @click="refreshProcessList()">刷新进程</el-button>
            </div>
            <el-alert v-if="errors.process" :title="errors.process" type="error" :closable="false" show-icon class="region-alert">
              <template #default><el-button link type="primary" @click="refreshProcessList()">重试</el-button></template>
            </el-alert>
            <el-table :data="processList" row-key="id" stripe size="small" max-height="400" v-loading="areaLoading.process">
              <el-table-column prop="id" label="ID" width="90" />
              <el-table-column prop="user" label="用户" width="110" />
              <el-table-column prop="host" label="主机" width="160" />
              <el-table-column prop="db" label="数据库" width="130" />
              <el-table-column prop="command" label="命令" width="110" />
              <el-table-column prop="time" label="时间(s)" width="90" />
              <el-table-column prop="state" label="状态" width="150" />
              <el-table-column prop="info" label="SQL" min-width="240" show-overflow-tooltip />
              <el-table-column label="操作" width="80" fixed="right">
                <template #default="{ row }">
                  <el-popconfirm title="确认终止此数据库进程？" @confirm="doKill(row.id)">
                    <template #reference>
                      <el-button link type="danger" size="small" :loading="killLoadingIds.has(String(row.id))">Kill</el-button>
                    </template>
                  </el-popconfirm>
                </template>
              </el-table-column>
            </el-table>
          </el-tab-pane>

          <el-tab-pane label="慢查询" name="slow">
            <div class="region-header">
              <span>慢查询</span>
              <el-button link size="small" :loading="areaLoading.slow" @click="refreshSlowQueries()">刷新慢查询</el-button>
            </div>
            <el-alert v-if="errors.slow" :title="errors.slow" type="error" :closable="false" show-icon class="region-alert">
              <template #default><el-button link type="primary" @click="refreshSlowQueries()">重试</el-button></template>
            </el-alert>
            <el-table :data="slowQueries" stripe size="small" max-height="400" v-loading="areaLoading.slow">
              <el-table-column prop="executionTimeMs" label="耗时(ms)" width="110" />
              <el-table-column prop="schema" label="数据库" width="130" />
              <el-table-column prop="rowsExamined" label="扫描行数" width="110" />
              <el-table-column prop="rowsSent" label="返回行数" width="110" />
              <el-table-column prop="startTime" label="时间" width="180" />
              <el-table-column prop="sqlText" label="SQL" min-width="320" show-overflow-tooltip />
            </el-table>
          </el-tab-pane>

          <el-tab-pane label="变量" name="variables">
            <div class="region-header">
              <el-input v-model="varFilter" placeholder="搜索变量名…" size="small" clearable style="max-width: 300px" />
              <el-button link size="small" :loading="areaLoading.variables" @click="refreshVariables()">刷新变量</el-button>
            </div>
            <el-alert v-if="errors.variables" :title="errors.variables" type="error" :closable="false" show-icon class="region-alert">
              <template #default><el-button link type="primary" @click="refreshVariables()">重试</el-button></template>
            </el-alert>
            <el-table :data="filteredVariables" stripe size="small" max-height="400" v-loading="areaLoading.variables">
              <el-table-column prop="0" label="变量名" width="300" />
              <el-table-column prop="1" label="值" min-width="320" />
            </el-table>
          </el-tab-pane>
        </el-tabs>
      </template>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onUnmounted, reactive, ref } from 'vue'
import { ElMessage } from 'element-plus'
import { useDataSourceStore } from '../../stores/datasource'
import {
  getServerStatus,
  getProcessList,
  getSlowQueries,
  getVariables,
  killProcess,
  type ServerStatus,
  type ProcessListItem,
  type SlowQueryItem
} from '../../api/monitoring'
import { isRelationalToolUnsupportedDbType, relationalToolUnsupportedMessage } from '../../utils/dbTypeGuards'

type ServerMonitorInitialAction = 'open' | 'status' | 'process' | 'slow' | 'variables'

const props = withDefaults(defineProps<{
  initialDataSourceId?: number
  initialAction?: ServerMonitorInitialAction
}>(), {
  initialAction: 'open'
})

const dsStore = useDataSourceStore()
const dataSources = computed(() => dsStore.dataSourceList)
const selectedDsId = ref<number | null>(null)
const conn = ref<{ id: number; name: string; dbType: string; host: string; port?: number; database: string } | null>(null)
const activeTab = ref<'process' | 'slow' | 'variables'>('process')
const refreshInterval = ref(0)
const statusSectionRef = ref<HTMLElement | null>(null)
const status = ref<ServerStatus | null>(null)
const processList = ref<ProcessListItem[]>([])
const slowQueries = ref<SlowQueryItem[]>([])
const variables = ref<[string, string][]>([])
const varFilter = ref('')
const errors = reactive<Record<'status' | 'process' | 'slow' | 'variables', string>>({ status: '', process: '', slow: '', variables: '' })
const areaLoading = reactive<Record<'status' | 'process' | 'slow' | 'variables', boolean>>({ status: false, process: false, slow: false, variables: false })
const loaded = reactive<Record<'status' | 'process' | 'slow' | 'variables', boolean>>({ status: false, process: false, slow: false, variables: false })
const killLoadingIds = ref(new Set<string>())
let timer: ReturnType<typeof setInterval> | null = null
let contextVersion = 0

const loading = computed(() => Object.values(areaLoading).some(Boolean))
const filteredVariables = computed(() => {
  if (!varFilter.value) return variables.value
  const query = varFilter.value.toLowerCase()
  return variables.value.filter(([key]) => key.toLowerCase().includes(query))
})
const normalizedDbType = computed(() => (conn.value?.dbType || '').trim().replace(/[\s_-]/g, '').toUpperCase())
const unsupportedReason = computed(() => {
  if (!conn.value) return ''
  if (normalizedDbType.value === 'SQLITE') return 'SQLite 是嵌入式数据库，不支持服务器进程、慢查询、变量监控和 Kill。'
  if (isRelationalToolUnsupportedDbType(conn.value.dbType)) return relationalToolUnsupportedMessage(conn.value.dbType)
  return ''
})
const connectionSummary = computed(() => {
  if (!conn.value) return ''
  const address = [conn.value.host, conn.value.port].filter(value => value !== undefined && value !== '').join(':')
  const target = [address, conn.value.database].filter(Boolean).join('/')
  return `${conn.value.name} · ${conn.value.dbType}${target ? ` · ${target}` : ''}`
})

function apiErrorMessage(error: any, fallback: string) {
  return error?.response?.data?.message || error?.response?.data?.msg || error?.message || fallback
}

function clearMonitorState() {
  status.value = null
  processList.value = []
  slowQueries.value = []
  variables.value = []
  varFilter.value = ''
  killLoadingIds.value = new Set()
  for (const key of Object.keys(errors) as Array<keyof typeof errors>) {
    errors[key] = ''
    areaLoading[key] = false
    loaded[key] = false
  }
}

function actionTab(action: ServerMonitorInitialAction) {
  activeTab.value = action === 'slow' || action === 'variables' || action === 'process' ? action : 'process'
}

async function onDsChange(id: number, useInitialAction = false) {
  const ds = dataSources.value.find(item => item.id === id)
  if (!ds) {
    conn.value = null
    return
  }
  contextVersion += 1
  clearMonitorState()
  selectedDsId.value = id
  conn.value = {
    id: ds.id!,
    name: ds.name,
    dbType: ds.dbType,
    host: String((ds as any).host || ''),
    port: Number((ds as any).port || 0) || undefined,
    database: String((ds as any).databaseName || '')
  }
  const action = useInitialAction ? props.initialAction : 'open'
  actionTab(action)
  if (unsupportedReason.value) {
    stopTimer()
    refreshInterval.value = 0
    return
  }
  await runInitialAction(action)
}

async function connectInitialContext() {
  if (!dataSources.value.length) await dsStore.fetchDataSources()
  if (props.initialDataSourceId) await onDsChange(props.initialDataSourceId, true)
}

async function loadArea<T>(
  area: keyof typeof errors,
  request: (dataSourceId: number) => Promise<any>,
  apply: (value: T) => void,
  fallback: string
) {
  // request 闭包自行决定是否 silent（见 refresh* 的 silent 透传）；此处只负责本地 error 承接

  const current = conn.value
  if (!current || unsupportedReason.value) return
  const version = contextVersion
  areaLoading[area] = true
  try {
    const response = await request(current.id)
    if (version !== contextVersion || conn.value?.id !== current.id) return
    apply(((response as any)?.data ?? response) as T)
    errors[area] = ''
    loaded[area] = true
  } catch (error: any) {
    if (version !== contextVersion || conn.value?.id !== current.id) return
    errors[area] = apiErrorMessage(error, fallback)
    loaded[area] = true
  } finally {
    if (version === contextVersion && conn.value?.id === current.id) areaLoading[area] = false
  }
}

function refreshStatus(silent = false) {
  return loadArea<ServerStatus>('status', id => getServerStatus(id, conn.value?.database || undefined, { silent }), value => { status.value = value || null }, '获取服务器状态失败')
}
function refreshProcessList(silent = false) {
  return loadArea<ProcessListItem[]>('process', id => getProcessList(id, { silent }), value => { processList.value = Array.isArray(value) ? value : [] }, '获取活动进程失败')
}
function refreshSlowQueries(silent = false) {
  return loadArea<SlowQueryItem[]>('slow', id => getSlowQueries(id, conn.value?.database || undefined, 20, { silent }), value => { slowQueries.value = Array.isArray(value) ? value : [] }, '获取慢查询失败')
}
function refreshVariables(silent = false) {
  return loadArea<Record<string, string>>('variables', id => getVariables(id, undefined, { silent }), value => { variables.value = Object.entries(value || {}) }, '获取服务器变量失败')
}

// silent=true 用于定时自动刷新：失败只落本地 errors[area]，不弹全局通知
async function refresh(silent = false) {
  if (!conn.value || unsupportedReason.value || loading.value) return
  await Promise.allSettled([refreshStatus(silent), refreshProcessList(silent), refreshSlowQueries(silent), refreshVariables(silent)])
}

async function runInitialAction(action: ServerMonitorInitialAction) {
  if (action === 'status') {
    await refreshStatus()
    await nextTick()
    statusSectionRef.value?.scrollIntoView({ block: 'start' })
    return
  }
  if (action === 'process') {
    await Promise.allSettled([refreshStatus(), refreshProcessList()])
    return
  }
  if (action === 'slow') {
    await Promise.allSettled([refreshStatus(), refreshSlowQueries()])
    return
  }
  if (action === 'variables') {
    await Promise.allSettled([refreshStatus(), refreshVariables()])
    return
  }
  await refresh()
}

function onTabChange(name: string | number) {
  const tab = String(name) as 'process' | 'slow' | 'variables'
  if (loaded[tab] || areaLoading[tab]) return
  if (tab === 'process') void refreshProcessList()
  if (tab === 'slow') void refreshSlowQueries()
  if (tab === 'variables') void refreshVariables()
}

async function doKill(processId: string) {
  if (!conn.value || unsupportedReason.value) return
  const id = String(processId)
  if (killLoadingIds.value.has(id)) return
  killLoadingIds.value = new Set(killLoadingIds.value).add(id)
  try {
    const response = await killProcess(conn.value.id, id)
    const ok = (response as any)?.data ?? response
    if (ok) ElMessage.success(`进程 ${id} 已终止`)
    else ElMessage.warning(`进程 ${id} 未被终止，可能已经结束`)
  } catch (error: any) {
    ElMessage.error(apiErrorMessage(error, `终止进程 ${id} 失败`))
  } finally {
    const next = new Set(killLoadingIds.value)
    next.delete(id)
    killLoadingIds.value = next
    await Promise.allSettled([refreshProcessList(), refreshStatus()])
  }
}

function stopTimer() {
  if (timer) clearInterval(timer)
  timer = null
}
function onRefreshIntervalChange(value: number) {
  stopTimer()
  if (value > 0 && !unsupportedReason.value) {
    timer = setInterval(() => {
      if (!loading.value) void refresh(true)
    }, value * 1000)
  }
}

onUnmounted(() => {
  contextVersion += 1
  stopTimer()
})

void dsStore.fetchDataSources().then(connectInitialContext)
</script>

<style scoped>
.monitor-page {
  height: 100%;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 10px;
  overflow: hidden;
}
.monitor-empty {
  min-height: 240px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  padding: 16px;
  border: 1px dashed color-mix(in srgb, var(--border-color) 78%, transparent);
  border-radius: 8px;
}
.monitor-empty :deep(.el-select) { width: min(100%, 280px) !important; }
.empty-hint { margin: 0; font-size: 13px; color: var(--text-muted); text-align: center; }
.monitor-toolbar { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; flex-shrink: 0; }
.connection-select { width: 220px; }
.conn-info { min-width: 0; flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 13px; font-weight: 600; display: flex; align-items: center; gap: 6px; }
.conn-dot { width: 8px; height: 8px; border-radius: 50%; background: var(--success); flex: 0 0 auto; }
.conn-dot.unsupported { background: var(--warning); }
.monitor-loading { text-align: center; color: var(--text-muted); padding: 28px; }
.monitor-region { border: 1px solid color-mix(in srgb, var(--border-color) 78%, transparent); border-radius: 8px; padding: 10px; }
.status-region { flex-shrink: 0; }
.region-header { min-height: 32px; display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-bottom: 8px; }
.region-alert { margin-bottom: 10px; }
.metrics-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 10px; }
.metric-card { border: 1px solid color-mix(in srgb, var(--border-color) 78%, transparent); border-radius: 8px; background: color-mix(in srgb, var(--bg-elevated) 32%, transparent); padding: 10px; text-align: center; }
.metric-value { font-size: 19px; font-weight: 700; color: var(--accent); overflow-wrap: anywhere; }
.metric-label { font-size: 12px; color: var(--text-secondary); margin: 4px 0 0; }
.metric-unit { font-size: 11px; color: var(--text-muted); }
.monitor-tabs { flex: 1; min-height: 0; display: flex; flex-direction: column; }
.monitor-tabs :deep(.el-tabs__content) { flex: 1; min-height: 0; overflow: auto; }

@media (max-width: 720px) {
  .monitor-page { overflow: auto; }
  .monitor-toolbar { align-items: stretch; }
  .connection-select { width: 100%; }
  .conn-info { flex-basis: 100%; }
}
</style>