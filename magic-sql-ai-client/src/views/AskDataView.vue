<template>
  <div class="ask-data-page">
    <header class="ask-header">
      <div>
        <h1>{{ t('askData.pageTitle') }}</h1>
        <p>{{ activeConnectionLabel }}</p>
      </div>
      <div class="ask-header-actions">
        <el-popover
          v-model:visible="sessionHistoryVisible"
          placement="bottom-end"
          :width="340"
          trigger="click"
          :teleported="false"
        >
          <template #reference>
            <el-button :icon="Clock">历史会话</el-button>
          </template>
          <div class="session-history">
            <div class="session-search">
              <el-input
                v-model="sessionSearchKeyword"
                size="small"
                placeholder="搜索会话..."
                clearable
                :prefix-icon="Search"
              />
            </div>
            <div class="session-list">
              <template v-for="group in groupedSessions" :key="group.label">
                <div class="session-group-label">{{ group.label }}</div>
                <div
                  v-for="session in group.sessions"
                  :key="session.id"
                  class="session-item"
                  :class="{ active: session.id === askSessionId }"
                  @click="onSessionChange(session.id)"
                >
                  <div class="session-item-header">
                    <span class="session-title">{{ session.title || t('askData.untitledSession') }}</span>
                    <el-dropdown trigger="click" @command="(cmd: string) => handleSessionAction(cmd, session)">
                      <el-button size="small" text :icon="MoreFilled" @click.stop />
                      <template #dropdown>
                        <el-dropdown-menu>
                          <el-dropdown-item command="rename">
                            <el-icon><Edit /></el-icon>
                            重命名
                          </el-dropdown-item>
                          <el-dropdown-item command="export">
                            <el-icon><Download /></el-icon>
                            导出会话
                          </el-dropdown-item>
                          <el-dropdown-item command="delete" :divided="true">
                            <el-icon><Delete /></el-icon>
                            删除
                          </el-dropdown-item>
                        </el-dropdown-menu>
                      </template>
                    </el-dropdown>
                  </div>
                  <div class="session-item-meta">
                    <span>{{ getSessionChartCount(session) }} 个图表</span>
                    <span>{{ formatSessionTime(session.createdAt) }}</span>
                  </div>
                </div>
              </template>
              <div v-if="!filteredSessions.length" class="session-empty">
                {{ sessionSearchKeyword ? '未找到匹配的会话' : '暂无会话' }}
              </div>
            </div>
          </div>
        </el-popover>
        <el-button @click="startNewSession">{{ t('askData.newSession') }}</el-button>
        <el-button :icon="Refresh" :loading="loadingConnections" @click="loadConnections">刷新连接</el-button>
      </div>
    </header>

    <section class="ask-workspace">
      <aside class="ask-side">
        <div class="field-block">
          <label>数据源</label>
          <el-select
            v-model="selectedDataSourceId"
            filterable
            placeholder="选择 SQL 数据源"
            :loading="loadingConnections"
            @change="onDataSourceChange"
          >
            <el-option-group v-if="askableDataSources.length" label="SQL 数据源">
              <el-option
                v-for="item in askableDataSources"
                :key="item.id"
                :label="`${item.name} · ${item.dbType}`"
                :value="item.id"
              />
            </el-option-group>
            <el-option-group v-if="unsupportedDataSources.length" label="暂不支持问数">
              <el-option
                v-for="item in unsupportedDataSources"
                :key="item.id"
                :label="`${item.name} · ${item.dbType}（不支持）`"
                :value="item.id"
                disabled
              />
            </el-option-group>
          </el-select>
          <p v-if="unsupportedDataSourceCount" class="field-hint">
            {{ unsupportedDataSourceCount }} 个非 SQL 数据源已置灰：{{ unsupportedDataSourceTypeText }}
          </p>
          <p v-if="!askableDataSources.length && !loadingConnections" class="field-hint warning">
            当前没有可用于问数的 SQL 数据源。
          </p>
        </div>

        <div class="field-block">
          <label>数据库</label>
          <el-select
            v-model="selectedDatabase"
            filterable
            clearable
            placeholder="选择数据库"
            :loading="loadingDatabases"
            :disabled="!canUseSelectedDataSource"
            @change="onDatabaseChange"
          >
            <el-option v-for="name in databaseOptions" :key="name" :label="name" :value="name" />
          </el-select>
        </div>

        <div class="field-block">
          <label>Schema</label>
          <el-select
            v-model="selectedSchema"
            filterable
            clearable
            placeholder="默认"
            :loading="loadingSchemas"
            :disabled="!schemaOptions.length"
            @change="onSchemaChange"
          >
            <el-option v-for="name in schemaOptions" :key="name" :label="name" :value="name" />
          </el-select>
        </div>

        <div class="field-block table-block grow">
          <label>表</label>
          <el-input
            v-model="tableSearch"
            clearable
            placeholder="搜索表名或备注"
            :disabled="!canUseSelectedDataSource || loadingTables"
          />
          <div class="table-list">
            <template v-if="canUseSelectedDataSource">
              <button
                type="button"
                class="table-item"
                :class="{ active: !selectedTableName }"
                @click="selectTable('')"
              >
                <span class="table-name">全部表</span>
                <span class="table-comment">让 AI 自动匹配相关表</span>
              </button>
              <button
                v-for="table in filteredTableOptions"
                :key="table.name"
                type="button"
                class="table-item"
                :class="{ active: selectedTableName === table.name }"
                @click="selectTable(table.name)"
              >
                <span class="table-name">{{ table.name }}</span>
                <span v-if="table.comment || loadingTableComments" class="table-comment">
                  {{ table.comment || '备注加载中' }}
                </span>
              </button>
              <div v-if="loadingTables" class="table-empty">正在加载表</div>
              <div v-else-if="!filteredTableOptions.length" class="table-empty">
                {{ tableOptions.length ? '没有匹配的表' : '当前数据库没有可问数的表' }}
              </div>
            </template>
            <div v-else class="table-empty table-scope-empty">
              请选择 SQL 数据源后查看表
            </div>
          </div>
        </div>

        <div v-if="clarification" class="clarify-box">
          <div class="clarify-title">需要确认口径</div>
          <p>{{ clarification.reason }}</p>
          <el-select
            v-if="clarification.metricOptions.length"
            v-model="clarificationMetric"
            size="small"
            placeholder="选择指标字段"
          >
            <el-option v-for="name in clarification.metricOptions" :key="name" :label="name" :value="name" />
          </el-select>
          <el-select
            v-if="clarification.timeOptions.length"
            v-model="clarificationTime"
            size="small"
            clearable
            placeholder="选择时间字段"
          >
            <el-option v-for="name in clarification.timeOptions" :key="name" :label="name" :value="name" />
          </el-select>
          <el-button size="small" type="primary" @click="applyClarificationAndAsk">应用口径并开始</el-button>
        </div>

        <div v-if="recommendedSamples.length" class="sample-list">
          <button
            v-for="sample in recommendedSamples"
            :key="sample"
            type="button"
            class="sample-btn"
            @click="applySample(sample)"
          >
            {{ sample }}
          </button>
        </div>
      </aside>

      <main class="ask-main">
        <div ref="messageListRef" class="message-list">
          <template v-if="turns.length">
            <AskTurnCard
              v-for="turn in turns"
              :key="turn.id"
              :turn="turn"
              :result="turnResults.get(turn.id) || null"
              :busy="busy"
              :rerunning="rerunningTurnId === turn.id"
              @follow-up="askFollowUp"
              @open-workbench="openSqlInWorkbench"
              @save-sql="saveTurnSql"
              @rerun="rerunTurn"
              @chart-mode-change="onChartModeChange"
              @add-to-dashboard="openDashboardDrawer"
              @ask-again="askAgainFromTurn"
              @analyze-result="analyzeTurnResult"
              @forecast-trend="forecastTurnTrend"
            />
          </template>
          <div v-else class="answer-empty" :class="{ 'unsupported-empty': !canUseSelectedDataSource }">
            <div v-if="!canUseSelectedDataSource" class="context-card unsupported-context">
              <div class="context-card-title">数据源范围</div>
              <strong>{{ askableDataSources.length ? '请选择 SQL 数据源' : '当前没有 SQL 数据源' }}</strong>
              <span>AI 问数依赖表、字段和只读 SQL 执行链路。Redis、Kafka、MongoDB 不在这个页面执行，避免生成无法验证的答案。</span>
            </div>
            <template v-else>
              <div class="context-card">
                <div class="context-card-title">当前表</div>
                <strong>{{ contextPreviewTable?.tableName || '全部表' }}</strong>
                <span>{{ contextPreviewSummary }}</span>
              </div>
              <div class="context-card">
                <div class="context-card-title">字段预览</div>
                <div v-if="previewColumns.length" class="field-chip-list">
                  <span v-for="column in previewColumns" :key="column">{{ column }}</span>
                </div>
                <span v-else>暂无字段信息</span>
              </div>
              <div class="context-card">
                <div class="context-card-title">可问问题</div>
                <div class="empty-prompt-list">
                  <button
                    v-for="sample in recommendedSamples"
                    :key="sample"
                    type="button"
                    class="sample-btn"
                    @click="applySample(sample)"
                  >
                    {{ sample }}
                  </button>
                </div>
              </div>
              <div v-if="tableOverview.length" class="context-card table-overview-card">
                <div class="context-card-title">数据表概览</div>
                <div class="table-overview-list">
                  <button
                    v-for="table in tableOverview"
                    :key="table.name"
                    type="button"
                    class="table-overview-item"
                    :class="{ active: selectedTableName === table.name }"
                    @click="selectTable(table.name)"
                  >
                    <strong>{{ table.name }}</strong>
                    <span>{{ table.summary }}</span>
                    <div v-if="table.fields.length" class="overview-field-list">
                      <span v-for="field in table.fields" :key="field">{{ field }}</span>
                    </div>
                  </button>
                </div>
              </div>
            </template>
          </div>
        </div>

        <div ref="composerRef" class="composer">
          <el-input
            ref="questionInputRef"
            v-model="question"
            type="textarea"
            :rows="2"
            resize="none"
            maxlength="500"
            :disabled="!canUseSelectedDataSource"
            :placeholder="questionPlaceholder"
            @keydown.enter="onComposerEnter"
          />
          <div class="composer-actions">
            <el-button v-if="busy" @click="cancelAsk()">停止</el-button>
            <el-button type="primary" :icon="Promotion" :loading="busy" :disabled="!canAsk" @click="askData()">
              发送
            </el-button>
          </div>
        </div>
      </main>
    </section>

    <!-- 加入看板抽屉 -->
    <ChartSelectionDrawer
      v-model:visible="showDashboardDrawer"
      :sessions="dashboardSessions"
      @confirm="handleAddToDashboard"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, onBeforeUnmount, reactive, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { ElMessage, ElMessageBox } from 'element-plus'
import { Promotion, Refresh, Search, MoreFilled, Edit, Delete, Download, Clock } from '@element-plus/icons-vue'
import { useI18n } from 'vue-i18n'
import { analyzeResult, askDataWithSnapshot, fixSql, generateSql, type AiFixResult, type ColumnStats } from '../api/ai'
import { executeSelect, type SqlResult } from '../api/sql'
import { getSmartSchemaContext, getTableDetail, type SchemaHint, type TableDetail } from '../api/metadata'
import { createSavedQuery } from '../api/saved-queries'
import { useDataSourceStore } from '../stores/datasource'
import {
  buildAiQueryRequestContext,
  classifyAiQueryExecutionError,
  createAiQueryRequestLifecycle,
  createLatestAsyncRequestGuard,
  freezeAiQueryScope,
  isReadOnlySql,
  normalizeAiQueryExecutionSnapshot,
  type AiQueryRequestGeneration,
  type AiQueryScope
} from '../composables/useAiQueryPipeline'
import { useAiSession } from '../composables/useAiSession'
import {
  appendTurn,
  buildConversationContext,
  createAskTurn,
  deserializeTurns,
  resolveChartMode,
  toPersistableTurns,
  type AskChartMode,
  type AskTurn
} from '../utils/askDataConversation'
import { shouldAutoFix } from '../utils/askDataRepair'
import { buildChartData } from '../utils/chartData'
import { forecastTrend } from '../utils/trendForecast'
import AskTurnCard from '../components/askdata/AskTurnCard.vue'
import ChartSelectionDrawer from '../components/dashboard/ChartSelectionDrawer.vue'
import type { DataSource } from '../api/datasource'
import { createDashboard, type DashboardWidget } from '../api/bi-dashboard'

const { t } = useI18n()
const dataSourceStore = useDataSourceStore()
const router = useRouter()

const MAX_RESULT_ROWS = 200
const SAMPLE_ROW_LIMIT = 20
const ASK_DATA_SESSION_KEY = 'ai.sessions.askdata.v1'

const selectedDataSourceId = ref<number | undefined>()
const selectedDatabase = ref('')
const selectedSchema = ref('')
const selectedTableName = ref('')
const tableSearch = ref('')
const databaseOptions = ref<string[]>([])
const schemaOptions = ref<string[]>([])
const tableOptions = ref<Array<{ name: string; comment: string }>>([])
const question = ref('')
const clarification = ref<{
  reason: string
  metricOptions: string[]
  timeOptions: string[]
} | null>(null)
const clarificationMetric = ref('')
const clarificationTime = ref('')

const loadingConnections = ref(false)
const loadingDatabases = ref(false)
const loadingSchemas = ref(false)
const loadingTables = ref(false)
const loadingTableComments = ref(false)
const generating = ref(false)
const running = ref(false)
const answering = ref(false)
const rerunningTurnId = ref('')
const tableDetailCache = new Map<string, TableDetail>()
const askRequestLifecycle = createAiQueryRequestLifecycle()
const databaseLoadGuard = createLatestAsyncRequestGuard()
const schemaLoadGuard = createLatestAsyncRequestGuard()
let tableLoadSeq = 0

// 看板相关
const showDashboardDrawer = ref(false)
const pendingChartForDashboard = ref<{ turnId: string; chartMode: AskChartMode } | null>(null)

// 会话搜索和操作；历史会话收进头部弹层
const sessionSearchKeyword = ref('')
const sessionHistoryVisible = ref(false)

/* --- 会话与对话轮次：turn 可持久化部分落 localStorage，结果行只存内存 --- */
const askSessionStore = useAiSession(ASK_DATA_SESSION_KEY)
const { sessions: askSessions, currentSessionId: askSessionId } = askSessionStore
const turns = ref<AskTurn[]>(deserializeTurns(askSessionStore.messages.value[0]?.askTurns))
const turnResults = reactive(new Map<string, SqlResult>())
const messageListRef = ref<HTMLElement | null>(null)
const composerRef = ref<HTMLElement | null>(null)
/* el-input 实例：type=textarea 时通过 .textarea 拿到原生元素以定位光标 */
const questionInputRef = ref<{ focus?: () => void; textarea?: HTMLTextAreaElement } | null>(null)

const dataSources = computed(() => dataSourceStore.dataSourceList.filter(item => item.id))
const askableDataSources = computed(() => dataSources.value.filter(isSupportedAskDataSource))
const unsupportedDataSources = computed(() => dataSources.value.filter(item => !isSupportedAskDataSource(item)))
const unsupportedDataSourceCount = computed(() => dataSources.value.length - askableDataSources.value.length)
const unsupportedDataSourceTypeText = computed(() => {
  const names = Array.from(new Set(unsupportedDataSources.value.map(item => item.dbType).filter(Boolean)))
  return names.slice(0, 4).join('、') + (names.length > 4 ? ` 等 ${names.length} 类` : '')
})
const activeDataSource = computed(() => dataSources.value.find(item => item.id === selectedDataSourceId.value))
const busy = computed(() => generating.value || running.value || answering.value)
const canUseSelectedDataSource = computed(() => isSupportedAskDataSource(activeDataSource.value))
const canAsk = computed(() => Boolean(selectedDataSourceId.value && canUseSelectedDataSource.value && question.value.trim()) && !busy.value)
const questionPlaceholder = computed(() => canUseSelectedDataSource.value
  ? '例如：最近 30 天每天的订单金额趋势，追问可直接说「只看最近 7 天」'
  : '先选择 SQL 数据源后再提问'
)
const activeConnectionLabel = computed(() => {
  const ds = activeDataSource.value
  if (!ds) return '未选择数据源'
  if (!isSupportedAskDataSource(ds)) return `${ds.name} / ${ds.dbType} 暂不支持 AI 问数`
  return [ds.name, selectedDatabase.value, selectedSchema.value, selectedTableName.value].filter(Boolean).join(' / ')
})
const selectedTableDetail = computed(() => selectedTableName.value ? findCachedTableDetail(selectedTableName.value) : null)
const recommendedTableDetail = computed(() => {
  if (selectedTableDetail.value) return selectedTableDetail.value
  const preferred = ['orders', 'order', 'customer', 'product']
  for (const keyword of preferred) {
    const match = tableOptions.value.find(table => table.name.toLowerCase().includes(keyword))
    if (match) {
      const detail = findCachedTableDetail(match.name)
      if (detail) return detail
    }
  }
  for (const table of tableOptions.value) {
    const detail = findCachedTableDetail(table.name)
    if (detail) return detail
  }
  return null
})
const contextPreviewTable = computed(() => selectedTableDetail.value || recommendedTableDetail.value)
const previewColumns = computed(() => (contextPreviewTable.value?.columns || []).slice(0, 18).map(column => {
  const comment = column.columnComment ? ` · ${column.columnComment}` : ''
  return `${column.columnName}${comment}`
}))
const contextPreviewSummary = computed(() => {
  const table = contextPreviewTable.value
  if (!table) {
    return tableOptions.value.length ? `${tableOptions.value.length} 张表` : '暂无表结构'
  }
  const comment = table.tableComment ? ` · ${table.tableComment}` : ''
  return `${table.columns?.length || 0} 个字段${comment}`
})
const tableOverview = computed(() => tableOptions.value.map(table => {
  const detail = findCachedTableDetail(table.name)
  const columnCount = detail?.columns?.length
  const comment = detail?.tableComment || table.comment
  return {
    name: table.name,
    summary: [columnCount !== undefined ? `${columnCount} 个字段` : '', comment].filter(Boolean).join(' · ') || '字段信息加载中',
    fields: (detail?.columns || []).slice(0, 5).map(column => column.columnName)
  }
}))

const filteredTableOptions = computed(() => {
  const keyword = tableSearch.value.trim().toLowerCase()
  if (!keyword) return tableOptions.value
  return tableOptions.value.filter(item => {
    const text = `${item.name} ${item.comment || ''}`.toLowerCase()
    return text.includes(keyword)
  })
})

const filteredSessions = computed(() => {
  const keyword = sessionSearchKeyword.value.trim().toLowerCase()
  if (!keyword) return askSessions.value
  return askSessions.value.filter(session => {
    const title = (session.title || '').toLowerCase()
    return title.includes(keyword)
  })
})

const groupedSessions = computed(() => {
  const sessions = filteredSessions.value
  const now = new Date()
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  const yesterdayStart = todayStart - 86400000
  const sevenDaysStart = todayStart - 7 * 86400000
  const thirtyDaysStart = todayStart - 30 * 86400000

  const groups: Array<{ label: string; sessions: any[] }> = [
    { label: '今天', sessions: [] },
    { label: '昨天', sessions: [] },
    { label: '近 7 天', sessions: [] },
    { label: '近 30 天', sessions: [] },
    { label: '更早', sessions: [] }
  ]

  sessions.forEach(session => {
    const timestamp = session.createdAt || 0
    if (timestamp >= todayStart) {
      groups[0].sessions.push(session)
    } else if (timestamp >= yesterdayStart) {
      groups[1].sessions.push(session)
    } else if (timestamp >= sevenDaysStart) {
      groups[2].sessions.push(session)
    } else if (timestamp >= thirtyDaysStart) {
      groups[3].sessions.push(session)
    } else {
      groups[4].sessions.push(session)
    }
  })

  return groups.filter(group => group.sessions.length > 0)
})

const recommendedSamples = computed(() => {
  if (!canUseSelectedDataSource.value) return []
  const detail = recommendedTableDetail.value
  if (!detail?.columns?.length) {
    if (tableOptions.value.length) {
      const names = tableOptions.value.slice(0, 3).map(item => item.name).join('、')
      return [`查看 ${names} 的数据概况`, '找出记录数最多的表', '列出各表适合分析的问题']
    }
    return []
  }
  const cols = detail.columns.map(c => c.columnName)
  const metric = findMetricColumns(detail)[0]
  const time = findTimeColumns(detail)[0]
  const category = cols.find(c => /status|state|type|category|city|region|province|状态|类型|分类|城市|地区|区域/i.test(c))
  return [
    category ? `统计 ${detail.tableName} 按 ${category} 分组的记录数` : `查看 ${detail.tableName} 的记录数和字段概况`,
    metric ? `找出 ${detail.tableName} 中 ${metric} 最高的 10 条记录` : `查看 ${detail.tableName} 最近的 10 条记录`,
    time ? `按 ${time} 汇总 ${detail.tableName} 最近 30 天趋势` : `检查 ${detail.tableName} 的空值和重复值`
  ]
})

onMounted(loadConnections)
onBeforeUnmount(() => cancelAsk(false))

/* turns 任何变化都落盘（running 会在序列化时收敛为 error），刷新后会话可恢复 */
watch(turns, persistTurns, { deep: true })
watch(() => turns.value.length, async () => {
  await nextTick()
  const list = messageListRef.value
  if (list) list.scrollTop = list.scrollHeight
})

function persistTurns() {
  const persistable = toPersistableTurns(turns.value)
  askSessionStore.messages.value = persistable.length
    ? [{ role: 'user', text: persistable[0].question, ts: persistable[0].createdAt, askTurns: persistable }]
    : []
  askSessionStore.syncCurrentSession()
}

function onSessionChange(id: unknown) {
  if (typeof id !== 'string' || !id || id === askSessionId.value) return
  sessionHistoryVisible.value = false
  cancelAsk(false)
  askSessionStore.loadSession(id)
  turns.value = deserializeTurns(askSessionStore.messages.value[0]?.askTurns)
  turnResults.clear()
}

function startNewSession() {
  cancelAsk(false)
  askSessionStore.newSession({
    connectionId: selectedDataSourceId.value,
    connectionName: activeDataSource.value?.name,
    database: selectedDatabase.value || undefined,
    schemaName: selectedSchema.value || undefined,
    tableName: selectedTableName.value || undefined,
    dbType: activeDataSource.value?.dbType
  })
  turns.value = []
  turnResults.clear()
}

function getSessionChartCount(session: any) {
  const turns = deserializeTurns(session.messages?.[0]?.askTurns)
  return turns.filter(turn => turn.status === 'done' && turn.sql).length
}

function formatSessionTime(timestamp?: number) {
  if (!timestamp) return ''
  const date = new Date(timestamp)
  const now = new Date()
  const diff = now.getTime() - date.getTime()
  const minutes = Math.floor(diff / 60000)
  const hours = Math.floor(diff / 3600000)
  const days = Math.floor(diff / 86400000)

  if (minutes < 1) return '刚刚'
  if (minutes < 60) return `${minutes} 分钟前`
  if (hours < 24) return `${hours} 小时前`
  if (days < 7) return `${days} 天前`

  return date.toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' })
}

async function handleSessionAction(command: string, session: any) {
  if (command === 'rename') {
    const { value } = await ElMessageBox.prompt('请输入新的会话名称', '重命名会话', {
      confirmButtonText: '确定',
      cancelButtonText: '取消',
      inputValue: session.title || '',
      inputPlaceholder: '会话名称'
    })
    if (value && value.trim()) {
      // 直接修改 session 对象并同步到 localStorage
      const targetSession = askSessions.value.find(s => s.id === session.id)
      if (targetSession) {
        targetSession.title = value.trim()
        askSessionStore.syncCurrentSession()
      }
    }
  } else if (command === 'export') {
    exportSession(session)
  } else if (command === 'delete') {
    await ElMessageBox.confirm('确定删除此会话？删除后无法恢复。', '删除会话', {
      confirmButtonText: '删除',
      cancelButtonText: '取消',
      type: 'warning'
    })
    askSessionStore.deleteSession(session.id)
    if (session.id === askSessionId.value) {
      // 如果删除的是当前会话，自动切换到第一个会话或创建新会话
      if (askSessions.value.length > 0) {
        onSessionChange(askSessions.value[0].id)
      } else {
        startNewSession()
      }
    }
  }
}

function exportSession(session: any) {
  try {
    const turns = deserializeTurns(session.messages?.[0]?.askTurns)
    const exportData = {
      version: '1.0',
      exportTime: new Date().toISOString(),
      session: {
        id: session.id,
        title: session.title || '未命名会话',
        createdAt: session.createdAt,
        connectionName: session.connectionName,
        database: session.database,
        schema: session.schemaName,
        table: session.tableName
      },
      turns: turns.map(turn => ({
        question: turn.question,
        sql: turn.sql,
        answer: turn.answer,
        explanation: turn.explanation,
        chartMode: turn.chartMode,
        status: turn.status,
        error: turn.error,
        elapsedMs: turn.elapsedMs
      }))
    }

    const blob = new Blob([JSON.stringify(exportData, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `${session.title || '会话'}_${new Date().toISOString().slice(0, 10)}.json`
    a.click()
    URL.revokeObjectURL(url)

    ElMessage.success('会话已导出')
  } catch (e: any) {
    ElMessage.error(e?.message || '导出失败')
  }
}

function normalizeDbType(dbType?: string) {
  return String(dbType || '').trim().toUpperCase().replace(/[\s_-]+/g, '')
}

function isSupportedAskDataSource(ds?: DataSource) {
  const type = normalizeDbType(ds?.dbType)
  if (!ds?.id || !type) return false
  const sqlTypes = new Set([
    'MYSQL',
    'MARIADB',
    'POSTGRESQL',
    'POSTGRES',
    'SQLITE',
    'H2',
    'ORACLE',
    'SQLSERVER',
    'MSSQL',
    'DB2',
    'CLICKHOUSE',
    'HIVE',
    'DORIS',
    'STARROCKS',
    'DUCKDB',
    'OCEANBASE',
    'OPENGAUSS',
    'GAUSSDB',
    'KINGBASE',
    'DM',
    'DAMENG',
    'GBASE',
    'TIDB',
    'REDSHIFT',
    'PRESTO',
    'TRINO',
    'BIGQUERY',
    'KYLIN',
    'TDENGINE',
    'INFORMIX',
    'COCKROACH'
  ])
  return sqlTypes.has(type)
}

function captureCurrentScope(schemaContext = ''): Readonly<AiQueryScope> {
  const ds = activeDataSource.value
  const databaseName = selectedDatabase.value
  const schemaName = selectedSchema.value
  const selectedTable = selectedTableName.value
  return freezeAiQueryScope({
    dataSourceId: Number(selectedDataSourceId.value || 0),
    databaseName,
    schemaName,
    dbType: ds?.dbType || '',
    selectedTableName: selectedTable,
    connectionLabel: [ds?.name, databaseName, schemaName, selectedTable].filter(Boolean).join(' / '),
    schemaContext
  })
}

function resetSourceScope() {
  databaseLoadGuard.invalidate()
  schemaLoadGuard.invalidate()
  tableLoadSeq += 1
  loadingDatabases.value = false
  loadingSchemas.value = false
  loadingTables.value = false
  loadingTableComments.value = false
  selectedDatabase.value = ''
  selectedSchema.value = ''
  selectedTableName.value = ''
  tableSearch.value = ''
  databaseOptions.value = []
  schemaOptions.value = []
  tableOptions.value = []
  clarification.value = null
}

async function loadConnections() {
  loadingConnections.value = true
  try {
    const list = await dataSourceStore.fetchDataSources()
    const current = list.find(item => item.id === selectedDataSourceId.value)
    const firstSupported = list.find(isSupportedAskDataSource)
    if (!selectedDataSourceId.value || !isSupportedAskDataSource(current)) {
      selectedDataSourceId.value = firstSupported?.id
      resetSourceScope()
    }
    if (selectedDataSourceId.value) {
      await loadDatabases()
    }
  } catch (e: any) {
    ElMessage.error(e?.message || '加载数据源失败')
  } finally {
    loadingConnections.value = false
  }
}

async function onDataSourceChange() {
  cancelAsk(false)
  resetSourceScope()
  if (!canUseSelectedDataSource.value) {
    ElMessage.warning('AI 问数当前只支持 SQL 数据源，Redis、Kafka、MongoDB 暂不支持')
    return
  }
  await loadDatabases()
}

async function onDatabaseChange() {
  cancelAsk(false)
  databaseLoadGuard.invalidate()
  schemaLoadGuard.invalidate()
  tableLoadSeq += 1
  loadingDatabases.value = false
  loadingSchemas.value = false
  loadingTables.value = false
  loadingTableComments.value = false
  selectedSchema.value = ''
  selectedTableName.value = ''
  tableSearch.value = ''
  tableOptions.value = []
  await loadSchemas()
  await loadTables()
}

async function onSchemaChange() {
  cancelAsk(false)
  schemaLoadGuard.invalidate()
  tableLoadSeq += 1
  loadingSchemas.value = false
  loadingTables.value = false
  loadingTableComments.value = false
  selectedTableName.value = ''
  tableSearch.value = ''
  await loadTables()
}

async function loadDatabases() {
  const request = databaseLoadGuard.start()
  const id = Number(selectedDataSourceId.value || 0)
  const fallback = activeDataSource.value?.databaseName
  if (!id || !canUseSelectedDataSource.value) {
    loadingDatabases.value = false
    loadingSchemas.value = false
    loadingTables.value = false
    loadingTableComments.value = false
    databaseOptions.value = []
    schemaOptions.value = []
    tableOptions.value = []
    return
  }
  loadingDatabases.value = true
  try {
    const dbs = await dataSourceStore.loadDatabasesForConnection(id)
    if (!request.isCurrent() || Number(selectedDataSourceId.value || 0) !== id) return
    databaseOptions.value = dbs.length ? dbs : (fallback ? [fallback] : [])
    if (!selectedDatabase.value && databaseOptions.value.length) {
      selectedDatabase.value = databaseOptions.value[0]
    }
    await loadSchemas()
    if (!request.isCurrent()) return
    await loadTables()
  } finally {
    if (request.isCurrent()) loadingDatabases.value = false
  }
}

async function loadSchemas() {
  const request = schemaLoadGuard.start()
  const id = Number(selectedDataSourceId.value || 0)
  const database = selectedDatabase.value
  if (!id || !database || !canUseSelectedDataSource.value) {
    loadingSchemas.value = false
    schemaOptions.value = []
    return
  }
  loadingSchemas.value = true
  try {
    const schemas = await dataSourceStore.loadSchemasForDatabase(id, database)
    if (!request.isCurrent()
      || Number(selectedDataSourceId.value || 0) !== id
      || selectedDatabase.value !== database) return
    schemaOptions.value = schemas
    if (!selectedSchema.value && schemas.includes('public')) {
      selectedSchema.value = 'public'
    }
  } finally {
    if (request.isCurrent()) loadingSchemas.value = false
  }
}

async function loadTables() {
  const scope = captureCurrentScope()
  const seq = ++tableLoadSeq
  if (!scope.dataSourceId || !scope.databaseName || !canUseSelectedDataSource.value) {
    loadingTables.value = false
    loadingTableComments.value = false
    tableOptions.value = []
    selectedTableName.value = ''
    return
  }
  loadingTables.value = true
  loadingTableComments.value = false
  try {
    const tables = await dataSourceStore.loadTablesForDatabase(
      scope.dataSourceId,
      scope.databaseName,
      scope.schemaName || undefined
    )
    if (seq !== tableLoadSeq
      || Number(selectedDataSourceId.value || 0) !== scope.dataSourceId
      || selectedDatabase.value !== scope.databaseName
      || selectedSchema.value !== scope.schemaName) return
    tableOptions.value = tables.map(name => ({ name, comment: '' }))
    if (selectedTableName.value && !tables.includes(selectedTableName.value)) {
      selectedTableName.value = ''
    }
    void loadTableComments(seq, tables, scope)
  } finally {
    if (seq === tableLoadSeq) loadingTables.value = false
  }
}

async function loadTableComments(seq: number, tables: string[], scope: Readonly<AiQueryScope>) {
  if (!scope.dataSourceId || !scope.databaseName || !tables.length) return
  loadingTableComments.value = true
  const comments = new Map<string, string>()
  const workers = Array.from({ length: Math.min(6, tables.length) }, async (_, workerIndex) => {
    for (let i = workerIndex; i < tables.length; i += 6) {
      if (seq !== tableLoadSeq) return
      const name = tables[i]
      try {
        const detail = await loadTableDetail(name, scope)
        comments.set(name, detail.tableComment || '')
      } catch {
        comments.set(name, '')
      }
    }
  })
  await Promise.all(workers)
  if (seq !== tableLoadSeq) return
  tableOptions.value = tableOptions.value.map(item => ({
    ...item,
    comment: comments.get(item.name) || item.comment
  }))
  loadingTableComments.value = false
}

async function loadTableDetail(tableName: string, scope = captureCurrentScope()) {
  if (!scope.dataSourceId) throw new Error('AI 问数当前只支持 SQL 数据源')
  const cacheKey = [scope.dataSourceId, scope.databaseName, scope.schemaName, tableName].join('|')
  const cached = tableDetailCache.get(cacheKey)
  if (cached) return cached
  const detail = await getTableDetail(
    scope.dataSourceId,
    tableName,
    scope.databaseName || undefined,
    scope.schemaName || undefined
  )
  tableDetailCache.set(cacheKey, detail)
  return detail
}

function selectTable(tableName: string) {
  cancelAsk(false)
  selectedTableName.value = tableName
  clarification.value = null
}

function applySample(sample: string) {
  question.value = sample
  const table = tableOptions.value.find(item => sample.includes(item.name))
  if (table && selectedTableName.value !== table.name) {
    cancelAsk(false)
    selectedTableName.value = table.name
    clarification.value = null
  }
}

/* 回车发送；Shift+Enter 换行；输入法组词中的回车是选词，不能发送 */
function onComposerEnter(event: KeyboardEvent) {
  if (event.isComposing || event.shiftKey) return
  event.preventDefault()
  void askData()
}

async function askData(options?: { followUp?: boolean; text?: string; skipClarify?: boolean }) {
  const initialScope = captureCurrentScope()
  const text = (options?.text ?? question.value).trim()
  if (!initialScope.dataSourceId || !text) return
  if (!canUseSelectedDataSource.value) {
    ElMessage.warning('AI 问数当前只支持 SQL 数据源，Redis、Kafka、MongoDB 暂不支持')
    return
  }
  const request = askRequestLifecycle.start()
  let scope = initialScope
  let turn: AskTurn | null = null
  try {
    if (!options?.skipClarify && await maybeClarify(text, request, initialScope)) return
    if (!request.isCurrent()) return

    // SQLBot 式多轮上下文：最近几轮 问题→SQL 拼进 description 前缀，后端无感
    const lastDone = [...turns.value].reverse().find(item => item.status === 'done' && item.sql)
    const conversationContext = buildConversationContext(turns.value)
    if (!askSessions.value.some(session => session.id === askSessionId.value)) {
      askSessionStore.newSession({
        connectionId: initialScope.dataSourceId,
        connectionName: activeDataSource.value?.name,
        database: initialScope.databaseName || undefined,
        schemaName: initialScope.schemaName || undefined,
        tableName: initialScope.selectedTableName || undefined,
        dbType: initialScope.dbType || undefined
      })
    }
    turn = createAskTurn(text)
    turns.value = appendTurn(turns.value, turn)
    turn = turns.value[turns.value.length - 1]
    generating.value = true
    const schemaContext = await buildSchemaContext(initialScope, text)
    if (!request.isCurrent()) return
    scope = freezeAiQueryScope({ ...initialScope, schemaContext })
    const aiSql = await generateSql(buildAiQueryRequestContext({
      dataSourceId: scope.dataSourceId,
      question: conversationContext ? `${conversationContext}\n\n本轮问题：${text}` : text,
      databaseName: scope.databaseName || undefined,
      schemaContext: scope.schemaContext,
      dbType: scope.dbType || undefined,
      selectedTableName: scope.selectedTableName || undefined,
      followUp: options?.followUp,
      previousQuestion: lastDone?.question,
      previousSql: lastDone?.sql,
      maxResultRows: MAX_RESULT_ROWS
    }), request.signal)
    if (!request.isCurrent()) return
    const sqlText = ensureSqlLimit(normalizeSql(aiSql.sql || aiSql.rawResponse))
    turn.sql = sqlText
    turn.explanation = aiSql.explanation || ''

    if (!isReadOnlySql(sqlText)) {
      turn.status = 'error'
      turn.error = '生成的 SQL 不是只读查询，已停止执行'
      ElMessage.warning(turn.error)
      return
    }

    running.value = true
    const sqlStartedAt = Date.now()
    const executed = await executeWithAutoFix(scope, turn, sqlText, text, request)
    if (!request.isCurrent()) return
    const elapsedMs = executed.result.executionTime ?? (Date.now() - sqlStartedAt)
    turn.elapsedMs = elapsedMs
    turnResults.set(turn.id, executed.result)

    await answerFromResult(scope, turn, text, executed.sql, executed.result, elapsedMs, request)
    if (!request.isCurrent()) return
    turn.status = 'done'
    if (!turn.chartModeLocked) {
      turn.chartMode = resolveChartMode(turn.chartSuggestion, hasNumericResult(executed.result))
    }
    if (!options?.text) question.value = ''
  } catch (e: unknown) {
    if (!request.isCurrent()) return
    const executionError = classifyAiQueryExecutionError(e)
    if (turn) {
      turn.status = 'error'
      turn.error = executionError.message || String(e)
    }
    if (executionError.kind === 'cancelled') {
      ElMessage.info('已停止问数')
    } else {
      ElMessage.error(executionError.message || 'AI 问数失败')
    }
  } finally {
    if (request.finish()) {
      generating.value = false
      running.value = false
      answering.value = false
    }
  }
}

/**
 * 执行只读 SQL；失败且判定可修复时调 fixSql 自动重跑一次。
 * 结构上只重试一次（不存在循环路径），取消/竞态经 request.isCurrent() 上抛。
 */
async function executeWithAutoFix(
  scope: Readonly<AiQueryScope>,
  turn: AskTurn,
  sqlText: string,
  text: string,
  request: AiQueryRequestGeneration
): Promise<{ result: SqlResult; sql: string }> {
  try {
    const result = await executeTurnSelect(scope, sqlText, request)
    if (!result.success) throw new Error(result.message || '执行 SQL 失败')
    return { result, sql: sqlText }
  } catch (firstError) {
    if (!request.isCurrent()) throw firstError
    const classified = classifyAiQueryExecutionError(firstError)
    if (classified.kind === 'cancelled' || !shouldAutoFix(classified)) throw firstError
    const suggestion = await requestFixSuggestion(classified.message || String(firstError), scope, sqlText, text, request)
    if (!request.isCurrent()) throw firstError
    const fixedSql = suggestion?.fixedSql ? ensureSqlLimit(normalizeSql(suggestion.fixedSql)) : ''
    if (suggestion && fixedSql && fixedSql !== sqlText && isReadOnlySql(fixedSql)) {
      try {
        const result = await executeTurnSelect(scope, fixedSql, request)
        if (!result.success) throw new Error(result.message || '执行 SQL 失败')
        turn.autoFixed = true
        turn.autoFixReason = suggestion.reason
        turn.originalSql = sqlText
        turn.sql = fixedSql
        return { result, sql: fixedSql }
      } catch (retryError) {
        turn.repairFixedSql = suggestion.fixedSql
        turn.repairReason = suggestion.reason
        throw retryError
      }
    }
    if (suggestion) {
      turn.repairFixedSql = suggestion.fixedSql
      turn.repairReason = suggestion.reason
    }
    throw firstError
  }
}

function executeTurnSelect(scope: Readonly<AiQueryScope>, sql: string, request: AiQueryRequestGeneration) {
  return executeSelect({
    dataSourceId: scope.dataSourceId,
    databaseName: scope.databaseName || undefined,
    schemaName: scope.schemaName || undefined,
    sql,
    limit: MAX_RESULT_ROWS,
    maxRows: MAX_RESULT_ROWS
  }, request.signal)
}

async function requestFixSuggestion(
  errorMessage: string,
  scope: Readonly<AiQueryScope>,
  sql: string,
  text: string,
  request: AiQueryRequestGeneration
): Promise<AiFixResult | null> {
  try {
    const schemaContext = scope.schemaContext || await buildSchemaContext(scope, text)
    if (!request.isCurrent()) return null
    const suggestion = await fixSql({
      sql,
      errorMessage,
      dbType: scope.dbType || undefined,
      schemaContext
    }, request.signal)
    return request.isCurrent() ? suggestion : null
  } catch {
    return null
  }
}

/** 刷新后旧 turn 的结果行已不在内存，用持久化的 SQL 直接重跑。 */
async function rerunTurn(turn: AskTurn) {
  const sqlText = turn.sql
  if (!sqlText || rerunningTurnId.value) return
  const scope = captureCurrentScope()
  if (!scope.dataSourceId || !canUseSelectedDataSource.value) {
    ElMessage.warning('AI 问数当前只支持 SQL 数据源，Redis、Kafka、MongoDB 暂不支持')
    return
  }
  if (!isReadOnlySql(sqlText)) {
    ElMessage.warning('当前 SQL 不是只读查询，已停止执行')
    return
  }
  const request = askRequestLifecycle.start()
  rerunningTurnId.value = turn.id
  try {
    const queryResult = await executeTurnSelect(scope, sqlText, request)
    if (!request.isCurrent()) return
    turnResults.set(turn.id, queryResult)
    turn.elapsedMs = queryResult.executionTime ?? turn.elapsedMs
    if (turn.status === 'error') {
      turn.status = 'done'
      turn.error = undefined
    }
    if (!turn.chartModeLocked) {
      turn.chartMode = resolveChartMode(turn.chartSuggestion, hasNumericResult(queryResult))
    }
  } catch (e: unknown) {
    if (!request.isCurrent()) return
    const executionError = classifyAiQueryExecutionError(e)
    if (executionError.kind !== 'cancelled') {
      ElMessage.error(executionError.message || '执行 SQL 失败')
    }
  } finally {
    if (request.finish()) {
      rerunningTurnId.value = ''
    }
  }
}

function onChartModeChange(turn: AskTurn, mode: AskChartMode) {
  turn.chartMode = mode
  // 用户手切后 chartSuggestion 不再覆盖该轮图表
  turn.chartModeLocked = true
}

function buildAskColumnStats(result: SqlResult): ColumnStats[] {
  const rows = result.data || []
  return (result.columns || []).map(name => {
    const values = rows.map(row => row[name]).filter(value => value !== null && value !== undefined)
    const numericValues = values.map(value => Number(value)).filter(Number.isFinite)
    const sorted = [...values].sort((left, right) => {
      const leftNumber = Number(left)
      const rightNumber = Number(right)
      if (Number.isFinite(leftNumber) && Number.isFinite(rightNumber)) return leftNumber - rightNumber
      return String(left).localeCompare(String(right))
    })
    const frequencies = new Map<string, number>()
    values.forEach(value => {
      const key = String(value)
      frequencies.set(key, (frequencies.get(key) || 0) + 1)
    })
    return {
      name,
      dataType: typeof values[0],
      min: sorted[0],
      max: sorted[sorted.length - 1],
      avg: numericValues.length
        ? Number((numericValues.reduce((sum, value) => sum + value, 0) / numericValues.length).toFixed(2))
        : undefined,
      nullCount: rows.length - values.length,
      distinctCount: new Set(values.map(String)).size,
      topValues: Array.from(frequencies.entries())
        .sort((left, right) => right[1] - left[1])
        .slice(0, 5)
        .map(([value, count]) => ({ value, count }))
    }
  })
}

async function analyzeTurnResult(turn: AskTurn) {
  const result = turnResults.get(turn.id)
  if (!turn.sql || !result || turn.analysisLoading) return
  turn.analysisLoading = true
  try {
    turn.analysis = await analyzeResult({
      sql: turn.sql,
      dbType: activeDataSource.value?.dbType,
      rowCount: result.totalRows ?? result.rowCount ?? result.data?.length ?? 0,
      columns: buildAskColumnStats(result)
    })
  } catch (error: any) {
    ElMessage.error(error?.message || 'AI 分析失败')
  } finally {
    turn.analysisLoading = false
  }
}

function forecastTurnTrend(turn: AskTurn) {
  const result = turnResults.get(turn.id)
  if (!result) return
  const chart = buildChartData(result.data || [], result.columns || [], { maxPoints: 100 })
  const forecast = forecastTrend(chart.points)
  if (!forecast.ok) {
    ElMessage.warning('趋势预测至少需要 3 个有效数值点')
    return
  }
  // 卡片要同时显示历史实线和未来虚线，因此在落盘前补回历史点。
  turn.forecast = {
    ...forecast,
    points: [
      ...chart.points.map(point => ({
        label: point.label,
        value: point.value,
        displayValue: point.displayValue,
        predicted: false
      })),
      ...forecast.points
    ]
  }
}

function cancelAsk(notify = true) {
  const wasBusy = busy.value
  askRequestLifecycle.cancel()
  const activeTurn = [...turns.value].reverse().find(turn => turn.status === 'running')
  if (activeTurn) {
    activeTurn.status = 'error'
    activeTurn.error = '问数已取消'
  }
  generating.value = false
  running.value = false
  answering.value = false
  if (notify && wasBusy) ElMessage.info('已停止问数')
}

async function askFollowUp(prompt: string) {
  const text = prompt.trim()
  if (!text) return
  await askData({ followUp: true, text, skipClarify: true })
}

async function askAgainFromTurn(turn: AskTurn) {
  // 基于旧轮次预填充问题输入框，滚动到输入区域并聚焦
  const result = turnResults.get(turn.id)
  const rowCount = result?.data?.length || 0
  const contextHint = `【基于第 ${turns.value.indexOf(turn) + 1} 轮结果继续提问】\n原问题：${turn.question}\n结果行数：${rowCount} 行\n\n`

  question.value = contextHint

  // 等 v-model 写入 DOM 后再滚动并聚焦
  await nextTick()
  composerRef.value?.scrollIntoView({ behavior: 'smooth', block: 'end' })

  const textarea = questionInputRef.value?.textarea
  if (textarea) {
    textarea.focus()
    // 光标移到末尾，便于直接续写追问内容
    textarea.setSelectionRange(textarea.value.length, textarea.value.length)
  } else {
    questionInputRef.value?.focus?.()
  }
}

async function applyClarificationAndAsk() {
  const additions = [
    clarificationMetric.value ? `指标字段使用 ${clarificationMetric.value}` : '',
    clarificationTime.value ? `时间字段使用 ${clarificationTime.value}` : ''
  ].filter(Boolean)
  if (additions.length) {
    question.value = `${question.value.trim()}\n口径：${additions.join('，')}。`
  }
  clarification.value = null
  await askData({ skipClarify: true })
}

async function buildSchemaContext(scope: Readonly<AiQueryScope>, text: string) {
  if (!scope.dataSourceId) return ''
  if (scope.selectedTableName) {
    try {
      const detail = await loadTableDetail(scope.selectedTableName, scope)
      return formatTableDetail(detail)
    } catch {
      const cacheKey = [scope.dataSourceId, scope.databaseName, scope.schemaName, scope.selectedTableName].join('|')
      const comment = tableDetailCache.get(cacheKey)?.tableComment
      return [`Table: ${scope.selectedTableName}`, comment ? `Comment: ${comment}` : ''].filter(Boolean).join('\n')
    }
  }
  try {
    const hint = await getSmartSchemaContext(
      scope.dataSourceId,
      scope.databaseName || undefined,
      scope.schemaName || undefined,
      text
    )
    return formatSchemaHint(hint)
  } catch {
    return ''
  }
}

async function maybeClarify(
  text: string,
  request: AiQueryRequestGeneration,
  scope: Readonly<AiQueryScope>
) {
  clarification.value = null
  clarificationMetric.value = ''
  clarificationTime.value = ''
  if (!scope.selectedTableName) return false
  if (!/(销售额|金额|收入|趋势|最近|本月|每天|按天|统计|汇总)/i.test(text)) return false
  let detail: TableDetail | null = null
  try {
    detail = await loadTableDetail(scope.selectedTableName, scope)
  } catch {
    detail = null
  }
  if (!request.isCurrent() || !detail) return false
  const lowerText = text.toLowerCase()
  const metricOptions = findMetricColumns(detail).filter(name => !lowerText.includes(name.toLowerCase()))
  const timeOptions = findTimeColumns(detail).filter(name => !lowerText.includes(name.toLowerCase()))
  const metricAmbiguous = /(销售额|金额|收入)/i.test(text) && metricOptions.length > 1
  const timeAmbiguous = /(趋势|最近|本月|每天|按天)/i.test(text) && timeOptions.length > 1
  if (!metricAmbiguous && !timeAmbiguous) return false
  clarification.value = {
    reason: '这个问题涉及指标或时间口径，当前表里有多个可能字段。请选择后再生成 SQL。',
    metricOptions: metricAmbiguous ? metricOptions : [],
    timeOptions: timeAmbiguous ? timeOptions : []
  }
  clarificationMetric.value = metricOptions[0] || ''
  clarificationTime.value = timeOptions[0] || ''
  return true
}

function findMetricColumns(detail: TableDetail) {
  return (detail.columns || [])
    .filter(column => {
      const text = `${column.columnName} ${column.columnComment || ''} ${column.dataType || ''}`
      return /(amount|price|fee|cost|total|sum|money|revenue|sales|金额|销售额|收入|费用|价格|总额)/i.test(text)
        || /(int|decimal|double|float|number|numeric|real)/i.test(column.dataType || '')
    })
    .map(column => column.columnName)
}

function findTimeColumns(detail: TableDetail) {
  return (detail.columns || [])
    .filter(column => {
      const text = `${column.columnName} ${column.columnComment || ''} ${column.dataType || ''}`
      return /(date|time|created|updated|paid|day|month|日期|时间|创建|更新|支付)/i.test(text)
    })
    .map(column => column.columnName)
}

function findCachedTableDetail(tableName: string) {
  const id = Number(selectedDataSourceId.value || 0)
  const cacheKey = [id, selectedDatabase.value, selectedSchema.value, tableName].join('|')
  return tableDetailCache.get(cacheKey) || null
}

async function answerFromResult(
  scope: Readonly<AiQueryScope>,
  turn: AskTurn,
  text: string,
  executedSql: string,
  sqlResult: SqlResult,
  elapsedMs: number,
  request: AiQueryRequestGeneration
) {
  if (!request.isCurrent()) return
  answering.value = true
  const payload = await askDataWithSnapshot(normalizeAiQueryExecutionSnapshot({
    dataSourceId: scope.dataSourceId,
    databaseName: scope.databaseName || undefined,
    schemaName: scope.schemaName || undefined,
    dbType: scope.dbType || undefined,
    executedSql,
    question: text,
    tableName: scope.selectedTableName || undefined,
    result: sqlResult,
    connectionLabel: scope.connectionLabel,
    elapsedMs,
    maxSampleRows: SAMPLE_ROW_LIMIT
  }), request.signal)
  if (!request.isCurrent()) return
  turn.answer = payload.answer || payload.rawResponse || '已完成'
  turn.followUps = payload.followUps || []
  turn.chartSuggestion = payload.chartSuggestion || ''
  turn.answerMeta = {
    usedTables: payload.usedTables || [],
    usedColumns: payload.usedColumns || [],
    rowCount: payload.rowCount,
    sampleRange: payload.sampleRange,
    aiElapsedMs: payload.elapsedMs,
    confidence: payload.confidence
  }
}

function hasNumericResult(result: SqlResult) {
  const rows = result.data || []
  return (result.columns || []).some(column => rows.some(row => toNumber(row[column]) !== null))
}

function toNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string') {
    const normalized = value.trim().replace(/,/g, '')
    if (!normalized) return null
    const parsed = Number(normalized)
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
}

function ensureSqlLimit(sql: string) {
  const trimmed = sql.trim().replace(/;+\s*$/, '')
  if (!trimmed) return trimmed
  if (!/^(SELECT|WITH)\b/i.test(trimmed)) return trimmed
  if (/\bLIMIT\s+\d+\b/i.test(trimmed) || /\bFETCH\s+FIRST\s+\d+\s+ROWS\b/i.test(trimmed) || /\bTOP\s+\d+\b/i.test(trimmed)) {
    return trimmed
  }
  return `${trimmed}\nLIMIT ${MAX_RESULT_ROWS}`
}

function formatSchemaHint(hint: SchemaHint) {
  const lines: string[] = []
  for (const table of hint.tables || []) {
    lines.push(`Table: ${table}`)
    const detail = hint.columnDetails?.[table] || hint.columns?.[table] || []
    for (const column of detail.slice(0, 24)) {
      lines.push(`  - ${column}`)
    }
  }
  return lines.join('\n')
}

function formatTableDetail(table: TableDetail) {
  const lines = [`Table: ${table.tableName}`]
  if (table.tableComment) {
    lines.push(`Comment: ${table.tableComment}`)
  }
  for (const column of table.columns || []) {
    const parts = [
      column.columnName,
      column.dataType,
      column.nullable === false ? 'NOT NULL' : '',
      column.primaryKey ? 'PRIMARY KEY' : '',
      column.columnComment ? `COMMENT '${column.columnComment}'` : ''
    ].filter(Boolean)
    lines.push(`  - ${parts.join(' ')}`)
  }
  return lines.join('\n')
}

function normalizeSql(text: string) {
  return String(text || '')
    .replace(/^```(?:sql)?/i, '')
    .replace(/```$/i, '')
    .trim()
}

function openSqlInWorkbench(sql: string) {
  if (!sql) return
  sessionStorage.setItem('workbench.pendingSql', sql)
  if (selectedDataSourceId.value) {
    sessionStorage.setItem('workbench.pendingConnectionId', String(selectedDataSourceId.value))
  }
  if (selectedDatabase.value) {
    sessionStorage.setItem('workbench.pendingDatabase', selectedDatabase.value)
  }
  router.push('/workspace')
  ElMessage.success('已打开工作台')
}

async function saveTurnSql(turn: AskTurn) {
  if (!turn.sql?.trim()) return
  try {
    await createSavedQuery({
      name: turn.question.trim().slice(0, 40) || `AI 问数 ${new Date().toLocaleString()}`,
      sqlContent: turn.sql,
      dataSourceId: selectedDataSourceId.value || null,
      databaseName: selectedDatabase.value || undefined,
      schemaName: selectedSchema.value || undefined
    })
    ElMessage.success('已保存查询')
  } catch (e: any) {
    ElMessage.error(e?.message || '保存查询失败')
  }
}

/* --- 看板集成 --- */

const currentSessionTitle = computed(() => {
  const current = askSessions.value.find(s => s.id === askSessionId.value)
  return current?.title || ''
})

const dashboardSessions = computed(() => {
  // 转换当前会话的图表为 ChartSelectionDrawer 需要的格式
  if (!turns.value.length) return []

  const charts = turns.value
    .filter((turn: AskTurn) => turn.chartMode && turn.sql && turn.status === 'done')
    .map((turn: AskTurn) => ({
      id: turn.id,
      title: turn.question.slice(0, 40),
      sql: turn.sql!,
      mode: turn.chartMode!,
      dataSourceId: selectedDataSourceId.value || 0,
      databaseName: selectedDatabase.value,
      schemaName: selectedSchema.value
    }))

  if (charts.length === 0) return []

  return [
    {
      id: askSessionId.value || 'current',
      title: currentSessionTitle.value || '当前会话',
      chartCount: charts.length,
      time: new Date().toISOString(),
      charts
    }
  ]
})

function openDashboardDrawer(turnId?: string, chartMode?: AskChartMode) {
  if (turnId && chartMode) {
    pendingChartForDashboard.value = { turnId, chartMode }
  }
  showDashboardDrawer.value = true
}

async function handleAddToDashboard(charts: any[]) {
  if (charts.length === 0) {
    ElMessage.warning('未选择任何图表')
    return
  }

  try {
    const widgets: DashboardWidget[] = charts.map((chart, index) => ({
      i: `widget-${Date.now()}-${index}`,
      x: (index % 2) * 6,
      y: Math.floor(index / 2) * 4,
      w: 6,
      h: 4,
      title: chart.title || '未命名图表',
      sql: chart.sql,
      dataSourceId: chart.dataSourceId,
      databaseName: chart.databaseName,
      schemaName: chart.schemaName,
      chartMode: chart.mode,
      showLabel: true,
      thousandsColumns: []
    }))

    const dashboardName = `${currentSessionTitle.value || '问数会话'} - ${new Date().toLocaleString('zh-CN', {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit'
    })}`

    await createDashboard({
      name: dashboardName,
      description: `从 AI 问数会话创建，包含 ${charts.length} 个图表`,
      layout: JSON.stringify(widgets)
    })

    ElMessage.success(`已创建看板：${dashboardName}`)
    showDashboardDrawer.value = false

    // 可选：询问是否跳转
    // router.push(`/tools?open=biDashboard&id=${result.id}`)
  } catch (e: any) {
    ElMessage.error(e?.message || '创建看板失败')
  }
}

// 导出供 AskTurnCard 调用
defineExpose({
  openDashboardDrawer
})
</script>

<style scoped>
.ask-data-page {
  height: 100%;
  min-height: 0;
  display: grid;
  grid-template-rows: auto minmax(0, 1fr);
  gap: 12px;
  padding: 12px 14px;
  color: var(--text-primary);
  background: var(--bg-app);
  overflow: hidden;
}

.ask-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  min-height: 48px;
  padding: 0 2px;
}

.ask-header h1 {
  margin: 0;
  font-size: 21px;
  line-height: 1.25;
  font-weight: 700;
}

.ask-header p {
  margin: 5px 0 0;
  color: var(--text-secondary);
  font-size: 13px;
}

.ask-header-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

.ask-workspace {
  min-height: 0;
  display: grid;
  grid-template-columns: minmax(280px, 332px) minmax(0, 1fr);
  gap: 12px;
  overflow: hidden;
}

.ask-side {
  border: 1px solid var(--border-color);
  border-radius: 8px;
  background: var(--bg-panel);
  box-shadow: var(--shadow-button);
}

.ask-side {
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px;
  overflow: hidden;
}

.session-history {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-height: 0;
}

.session-search {
  margin-bottom: 4px;
}

.session-list {
  min-height: 0;
  max-height: 400px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding-right: 4px;
}

.session-group-label {
  padding: 6px 8px 4px;
  font-size: 11px;
  font-weight: 600;
  color: var(--text-muted);
  text-transform: uppercase;
  letter-spacing: 0.5px;
  margin-top: 8px;
}

.session-group-label:first-child {
  margin-top: 0;
}

.session-item {
  padding: 10px;
  border: 1px solid var(--border-color);
  border-radius: 6px;
  background: var(--bg-elevated);
  cursor: pointer;
  transition: all 0.2s;
}

.session-item:hover {
  border-color: var(--primary);
  background: var(--bg-hover);
}

.session-item.active {
  border-color: var(--primary);
  background: var(--primary-bg);
}

.session-item-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 6px;
}

.session-title {
  flex: 1;
  font-size: 13px;
  font-weight: 500;
  color: var(--text-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.session-item.active .session-title {
  color: var(--primary);
}

.session-item-meta {
  display: flex;
  justify-content: space-between;
  font-size: 11px;
  color: var(--text-muted);
}

.session-empty {
  padding: 20px;
  text-align: center;
  color: var(--text-muted);
  font-size: 12px;
}

.field-block {
  display: grid;
  gap: 5px;
}

.field-block.grow {
  min-height: 0;
}

.table-block {
  min-height: 0;
}

.field-block label {
  color: var(--text-secondary);
  font-size: 11px;
  font-weight: 600;
}

.field-hint {
  margin: 0;
  color: var(--text-muted);
  font-size: 12px;
  line-height: 1.45;
}

.field-hint.warning {
  color: var(--warning);
}

.ask-side :deep(.el-input__wrapper) {
  min-height: 30px;
  padding: 0 9px;
}

.ask-side :deep(.el-input__inner) {
  height: 28px;
  font-size: 12px;
}

.table-list {
  min-height: 0;
  overflow: auto;
  display: grid;
  align-content: start;
  gap: 4px;
  padding-right: 2px;
}

.table-item {
  width: 100%;
  min-height: 32px;
  display: grid;
  gap: 2px;
  padding: 5px 9px;
  border: 1px solid var(--border-color);
  border-radius: 6px;
  background: var(--bg-elevated);
  color: var(--text-secondary);
  text-align: left;
  cursor: pointer;
}

.table-item:has(.table-comment) {
  min-height: 40px;
}

.table-item:hover,
.table-item.active {
  border-color: color-mix(in srgb, var(--accent) 52%, var(--border-color));
  color: var(--text-primary);
  background: color-mix(in srgb, var(--accent) 10%, var(--bg-elevated));
}

.table-name,
.table-comment {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.table-name {
  color: var(--text-primary);
  font-size: 12px;
  font-weight: 700;
}

.table-comment {
  color: var(--text-muted);
  font-size: 11px;
}

.table-empty {
  min-height: 34px;
  display: flex;
  align-items: center;
  justify-content: center;
  border: 1px dashed var(--border-color);
  border-radius: 6px;
  color: var(--text-muted);
  font-size: 12px;
}

.table-scope-empty {
  min-height: 58px;
  background: var(--bg-elevated);
}

.sample-list {
  display: grid;
  gap: 5px;
  max-height: 92px;
  overflow: auto;
}

.sample-btn {
  width: 100%;
  min-height: 26px;
  padding: 4px 8px;
  border: 1px solid var(--border-color);
  border-radius: 6px;
  background: var(--bg-elevated);
  color: var(--text-secondary);
  font-size: 12px;
  text-align: left;
  cursor: pointer;
}

.sample-btn:hover {
  border-color: color-mix(in srgb, var(--accent) 46%, var(--border-color));
  color: var(--text-primary);
}

.clarify-box {
  display: grid;
  gap: 8px;
  padding: 10px;
  border: 1px solid color-mix(in srgb, var(--warning) 45%, var(--border-color));
  border-radius: 6px;
  background: color-mix(in srgb, var(--warning) 9%, var(--bg-elevated));
}

.clarify-title {
  color: var(--text-primary);
  font-size: 13px;
  font-weight: 700;
}

.clarify-box p {
  margin: 0;
  color: var(--text-secondary);
  font-size: 12px;
  line-height: 1.5;
}

.ask-main {
  min-height: 0;
  display: grid;
  grid-template-rows: minmax(0, 1fr) auto;
  gap: 10px;
  overflow: hidden;
}

.message-list {
  min-height: 0;
  overflow: auto;
  display: grid;
  align-content: start;
  gap: 18px;
  padding: 12px;
  border: 1px solid var(--border-color);
  border-radius: 8px;
  background: var(--bg-panel);
  box-shadow: var(--shadow-button);
}

.composer {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 8px;
  align-items: end;
  padding: 10px;
  border: 1px solid var(--border-color);
  border-radius: 8px;
  background: var(--bg-panel);
  box-shadow: var(--shadow-button);
}

.composer :deep(.el-textarea__inner) {
  font-size: 13px;
  line-height: 1.55;
}

.composer-actions {
  display: flex;
  align-items: center;
  gap: 6px;
}

.answer-empty {
  height: 100%;
  min-height: 0;
  overflow: auto;
  display: grid;
  grid-template-columns: minmax(220px, 0.8fr) minmax(280px, 1.2fr) minmax(260px, 1fr);
  grid-auto-rows: min-content;
  gap: 10px;
  align-content: start;
  align-items: start;
}

.answer-empty.unsupported-empty {
  grid-template-columns: minmax(0, 1fr);
  grid-auto-rows: min-content;
  align-content: start;
}

.context-card {
  min-width: 0;
  display: grid;
  align-content: start;
  gap: 8px;
  min-height: 0;
  padding: 12px;
  border: 1px solid var(--border-color);
  border-radius: 6px;
  background: var(--bg-elevated);
}

.context-card-title {
  color: var(--text-muted);
  font-size: 12px;
  font-weight: 700;
}

.context-card strong {
  min-width: 0;
  overflow: hidden;
  color: var(--text-primary);
  font-size: 15px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.context-card > span {
  color: var(--text-secondary);
  font-size: 12px;
  line-height: 1.5;
}

.unsupported-context {
  grid-column: 1 / -1;
  border-color: color-mix(in srgb, var(--warning) 42%, var(--border-color));
  background: color-mix(in srgb, var(--warning) 8%, var(--bg-elevated));
}

.field-chip-list {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.field-chip-list span {
  max-width: 190px;
  min-height: 24px;
  padding: 3px 7px;
  overflow: hidden;
  border: 1px solid color-mix(in srgb, var(--border-color) 72%, transparent);
  border-radius: 5px;
  color: var(--text-secondary);
  background: var(--bg-panel);
  font-size: 12px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.empty-prompt-list {
  display: grid;
  gap: 6px;
}

.table-overview-card {
  grid-column: 1 / -1;
}

.table-overview-list {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
  gap: 8px;
}

.table-overview-item {
  min-width: 0;
  display: grid;
  gap: 4px;
  min-height: 72px;
  padding: 8px 10px;
  border: 1px solid var(--border-color);
  border-radius: 6px;
  color: var(--text-secondary);
  background: var(--bg-panel);
  text-align: left;
  cursor: pointer;
}

.table-overview-item:hover,
.table-overview-item.active {
  border-color: color-mix(in srgb, var(--accent) 48%, var(--border-color));
  background: color-mix(in srgb, var(--accent) 8%, var(--bg-panel));
}

.table-overview-item strong,
.table-overview-item span {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.table-overview-item strong {
  color: var(--text-primary);
  font-size: 13px;
}

.table-overview-item span {
  font-size: 12px;
}

.overview-field-list {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  min-width: 0;
  margin-top: 2px;
}

.overview-field-list span {
  max-width: 92px;
  min-height: 20px;
  padding: 2px 6px;
  border: 1px solid color-mix(in srgb, var(--border-color) 72%, transparent);
  border-radius: 5px;
  background: var(--bg-elevated);
  color: var(--text-muted);
  font-size: 11px;
  line-height: 1.35;
}

@media (max-width: 960px) {
  .ask-data-page {
    overflow: auto;
  }

  .ask-header {
    align-items: stretch;
    flex-direction: column;
  }

  .ask-header-actions {
    justify-content: flex-end;
  }

  .ask-workspace {
    grid-template-columns: 1fr;
  }

  .ask-side {
    min-height: 420px;
    overflow: visible;
  }

  .ask-main {
    min-height: 560px;
  }
}
</style>
