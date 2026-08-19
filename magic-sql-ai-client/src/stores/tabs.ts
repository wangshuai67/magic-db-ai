import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import type { LastExecution } from './workbench'
import type { ExecutionMessage, QueryResultRun, SqlRunStatus, WorkbenchBrowserResult } from '../types/workbench'
import { storageGet, storageSet, storageRemove } from '../utils/storage'
import type { ResultRunUiState } from '../types/workbench'
import {
  buildSqlPreview,
  createResultRun,
  nextResultRunSequence,
  pickAdjacentResultRunId,
  projectResultRun,
  selectEvictableResultRunIds
} from '../utils/workbench/resultRuns'
import { DEFAULT_MAX_RESULT_RUNS } from '../utils/workbench/resultRuns'

/* ------------------------------------------------------------------ */
/*  Types                                                              */
/* ------------------------------------------------------------------ */

export interface MetaInfo {
  tableKey: string
  dbName: string
  schemaName?: string
  metaKey: 'columns' | 'indexes' | 'foreign keys' | 'partitions'
}

export interface ObjectInfo {
  objectKind: 'view' | 'function' | 'procedure' | 'trigger' | 'table' | 'package' | 'package_body'
  objectName: string
  dbName: string
  schemaName?: string
}

export interface DesignerInfo {
  designerMode: 'create' | 'alter'
  tableName?: string
  dbName: string
  schemaName?: string
}

export type RedisToolKind = 'monitor' | 'info' | 'memory' | 'keyspace' | 'db'

export interface RedisToolInfo {
  kind: RedisToolKind
  title: string
  db: number
}

export type KafkaTabKind = 'cluster' | 'topic' | 'consumerGroup'

export interface KafkaTabInfo {
  kind: KafkaTabKind
  title: string
  topicName?: string
  groupId?: string
}

export interface VectorTabInfo {
  title: string
  collection: string
  /** 向量维度；null 表示未知（空集合 / 版本差异），UI 不显示维度徽标 */
  dimension?: number | null
}

export type SqlTabMode = 'query' | 'script' | 'data' | 'meta' | 'ddl' | 'designer' | 'redis' | 'redisTool' | 'kafka' | 'vector'

export type { ExecutionMessage, QueryResultRun, SqlRunStatus }

export interface SqlTabState {
  id: string
  title: string
  mode: SqlTabMode

  // SQL content
  sql: string
  savedSql: string

  // Connection context (per tab)
  connectionId: number | null
  database: string
  schemaName?: string

  // Monaco model reference (not persisted)
  modelUri: string

  // Editor view state JSON (cursor, scroll, folds)
  viewStateJson: string | null

  // Execution state (per tab)
  running: boolean
  lastExecution: LastExecution | null

  // Result state (per tab)
  // 这四个字段仍然是结果区唯一的渲染源；结果运行只是把它们按执行归档一份，
  // 切换结果标签时再投影回来（见 utils/workbench/resultRuns.ts）。
  resultState: WorkbenchBrowserResult
  resultSets: WorkbenchBrowserResult[]
  activeResultSetIndex: number
  executionMessages: ExecutionMessage[]

  // 结果运行归档（仅内存，不持久化）
  resultRuns: QueryResultRun[]
  activeResultRunId?: string

  // Result UI state (per tab)
  dataViewMode: 'grid' | 'tree' | 'json' | 'form'
  activeResultTab: string
  resultSearch: string
  resultPage: number
  resultPageSize: number
  resultSort: { prop: string; order: 'ascending' | 'descending' } | null
  showDataTab: boolean
  showTableListTab: boolean

  // Optional payloads for non-query tabs (consumed by MetaTab / DdlTab / DesignerTab)
  metaInfo?: MetaInfo
  objectInfo?: ObjectInfo
  designerInfo?: DesignerInfo
  redisToolInfo?: RedisToolInfo
  kafkaInfo?: KafkaTabInfo
  vectorInfo?: VectorTabInfo

  createdAt: number
}

/** 一次执行结束时写回结果运行的补丁 */
export interface FinishResultRunPatch {
  status: SqlRunStatus
  result?: WorkbenchBrowserResult
  resultSets?: WorkbenchBrowserResult[]
  executionMessages?: ExecutionMessage[]
  error?: string
  elapsedMs?: number
  rowCount?: number
  finishedAt?: number
  /** 服务端回显的执行标识；与运行上记录的不一致则整个 patch 丢弃 */
  executionId?: string
  /**
   * 只更新状态，不动已归档的数据。
   *
   * 失败 / 取消 / 超时走这条：原地重跑时被复用的运行就是「上一次的结果」，
   * 把错误文本写进去等于把用户上一次跑出来的数据删了。
   */
  preservePayload?: boolean
}

/** Subset that gets persisted to localStorage */
interface PersistedTab {
  id: string
  title: string
  mode: SqlTabMode
  sql: string
  savedSql: string
  connectionId: number | null
  database: string
  schemaName?: string
  viewStateJson: string | null
  metaInfo?: MetaInfo
  objectInfo?: ObjectInfo
  designerInfo?: DesignerInfo
  redisToolInfo?: RedisToolInfo
  kafkaInfo?: KafkaTabInfo
  vectorInfo?: VectorTabInfo
  createdAt: number
}

interface PersistedState {
  version: number
  tabs: PersistedTab[]
  activeTabId: string | null
}

/* ------------------------------------------------------------------ */
/*  Defaults                                                           */
/* ------------------------------------------------------------------ */

const STORAGE_KEY = 'workbench.tabs'
const MAX_TABS = 20

function emptyResult(): WorkbenchBrowserResult {
  return { breadcrumb: '', kind: 'grid', columns: [], rows: [] }
}

type CreateTabOpts = Partial<Pick<SqlTabState, 'sql' | 'mode' | 'connectionId' | 'database' | 'schemaName' | 'title' | 'metaInfo' | 'objectInfo' | 'designerInfo' | 'redisToolInfo' | 'kafkaInfo' | 'vectorInfo'>>

function defaultTab(overrides?: CreateTabOpts): SqlTabState {
  const id = `sql-tab-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`
  const mode = overrides?.mode ?? 'query'
  const defaultSql = ''
  return {
    id,
    title: overrides?.title ?? 'SQL 1',
    mode,
    sql: overrides?.sql ?? defaultSql,
    savedSql: overrides?.sql ?? defaultSql,
    connectionId: overrides?.connectionId ?? null,
    database: overrides?.database ?? '',
    schemaName: overrides?.schemaName,
    modelUri: `inmemory://${id}`,
    viewStateJson: null,
    running: false,
    lastExecution: null,
    resultState: emptyResult(),
    resultSets: [],
    activeResultSetIndex: 0,
    executionMessages: [],
    resultRuns: [],
    activeResultRunId: undefined,
    dataViewMode: 'grid',
    activeResultTab: 'data',
    resultSearch: '',
    resultPage: 1,
    resultPageSize: 100,
    resultSort: null,
    showDataTab: false,
    showTableListTab: false,
    metaInfo: overrides?.metaInfo,
    objectInfo: overrides?.objectInfo,
    designerInfo: overrides?.designerInfo,
    redisToolInfo: overrides?.redisToolInfo,
    kafkaInfo: overrides?.kafkaInfo,
    vectorInfo: overrides?.vectorInfo,
    createdAt: Date.now()
  }
}

/* ------------------------------------------------------------------ */
/*  Store                                                              */
/* ------------------------------------------------------------------ */

export const useTabStore = defineStore('tabs', () => {
  const tabs = ref<SqlTabState[]>([])
  const activeTabId = ref<string | null>(null)
  let _tabSeq = 1

  // -- Computed --
  const activeTab = computed(() => tabs.value.find(t => t.id === activeTabId.value) ?? null)
  const hasDirtyTabs = computed(() => tabs.value.some(t => t.sql !== t.savedSql))

  // -- Tab CRUD --
  function createTab(opts?: CreateTabOpts): SqlTabState {
    const tab = defaultTab(opts)
    tab.title = opts?.title ?? `SQL ${_tabSeq++}`
    if (tabs.value.length >= MAX_TABS) {
      // Remove oldest non-running tab
      const idx = tabs.value.findIndex(t => !t.running)
      if (idx >= 0) tabs.value.splice(idx, 1)
    }
    tabs.value.push(tab)
    activeTabId.value = tab.id
    return tab
  }

  function removeTab(id: string): string | null {
    const idx = tabs.value.findIndex(t => t.id === id)
    if (idx < 0) return activeTabId.value

    const tab = tabs.value[idx]
    if (tab.running) return activeTabId.value // Don't remove running tabs

    tabs.value.splice(idx, 1)

    // If the removed tab was active, select a fallback
    if (activeTabId.value === id) {
      if (tabs.value.length === 0) {
        // Auto-create a new tab
        const newTab = createTab()
        activeTabId.value = newTab.id
      } else {
        // Select nearest tab
        const nextIdx = Math.min(idx, tabs.value.length - 1)
        activeTabId.value = tabs.value[nextIdx].id
      }
    }
    return activeTabId.value
  }

  function removeOtherTabs(keepId: string) {
    tabs.value = tabs.value.filter(t => t.id === keepId || t.running)
    if (!tabs.value.some(t => t.id === activeTabId.value)) {
      activeTabId.value = keepId
    }
  }

  function removeRightTabs(fromId: string) {
    const idx = tabs.value.findIndex(t => t.id === fromId)
    if (idx < 0) return
    tabs.value = tabs.value.filter((t, i) => i <= idx || t.running)
    if (!tabs.value.some(t => t.id === activeTabId.value)) {
      activeTabId.value = tabs.value[tabs.value.length - 1]?.id ?? null
    }
  }

  function removeAllTabs() {
    tabs.value = tabs.value.filter(t => t.running)
    if (tabs.value.length === 0) {
      const newTab = createTab()
      activeTabId.value = newTab.id
    } else if (!tabs.value.some(t => t.id === activeTabId.value)) {
      activeTabId.value = tabs.value[0].id
    }
  }

  function switchTab(id: string) {
    if (tabs.value.some(t => t.id === id)) {
      activeTabId.value = id
    }
  }

  // -- Per-tab state updates --
  function renameTab(id: string, title: string): boolean {
    const tab = tabs.value.find(t => t.id === id)
    const normalizedTitle = title.trim()
    if (!tab || !normalizedTitle) return false
    tab.title = normalizedTitle
    return true
  }

  function updateTabSql(id: string, sql: string) {
    const tab = tabs.value.find(t => t.id === id)
    if (tab) tab.sql = sql
  }

  function updateTabResult(id: string, result: WorkbenchBrowserResult, resultSets?: WorkbenchBrowserResult[], executionMessages?: ExecutionMessage[], runId?: string) {
    const idx = tabs.value.findIndex(t => t.id === id)
    if (idx < 0) return
    const tab = tabs.value[idx]
    // runId 标出结果归属的运行。不传时沿用旧行为：写进当前活动运行。
    // 「在新结果标签执行」途中用户切回旧结果标签时，活动运行 ≠ 本次执行的运行，
    // 不写死归属会把新结果盖进旧运行，旧数据直接蒸发。
    const targetRunId = runId ?? tab.activeResultRunId
    const isForegroundRun = !targetRunId || targetRunId === tab.activeResultRunId
    const resultRuns = targetRunId
      ? tab.resultRuns.map(run => run.id === targetRunId
        ? {
            ...run,
            result,
            resultSets: resultSets ?? run.resultSets,
            activeResultSetIndex: isForegroundRun ? tab.activeResultSetIndex : (resultSets ? 0 : run.activeResultSetIndex)
          }
        : run)
      : tab.resultRuns
    // 结果属于后台运行时只更新归档：用户正在看的旧结果（扁平字段）不能被替换。
    if (!isForegroundRun) {
      tabs.value[idx] = { ...tab, resultRuns }
      return
    }
    tabs.value[idx] = {
      ...tab,
      resultState: result,
      resultSets: resultSets ?? [],
      activeResultSetIndex: resultSets ? 0 : tab.activeResultSetIndex,
      executionMessages: executionMessages ?? tab.executionMessages,
      resultRuns
    }
  }

  /* ---------------- 结果运行（result runs） ---------------- */

  /** 每个 tab 保留的结果运行数量上限，由设置页驱动（见 stores/ui.ts 的 maxResultRuns）。 */
  const maxResultRuns = ref(DEFAULT_MAX_RESULT_RUNS)

  function setMaxResultRuns(value: number) {
    const n = Math.floor(Number(value))
    if (!Number.isFinite(n) || n < 1) return
    maxResultRuns.value = n
    for (const tab of tabs.value) evictResultRuns(tab)
  }

  function captureRunUi(tab: SqlTabState): ResultRunUiState {
    return {
      resultPage: tab.resultPage,
      resultPageSize: tab.resultPageSize,
      resultSearch: tab.resultSearch,
      resultSort: tab.resultSort,
      activeResultTab: tab.activeResultTab,
      dataViewMode: tab.dataViewMode,
      showDataTab: tab.showDataTab,
      showTableListTab: tab.showTableListTab
    }
  }

  /** 把某个运行投影回 tab 的扁平结果字段 —— 结果区只认扁平字段。 */
  function applyProjection(tab: SqlTabState, run: QueryResultRun | null | undefined) {
    const projection = projectResultRun(run, emptyResult)
    const patch: Partial<SqlTabState> = {
      resultState: projection.resultState,
      resultSets: projection.resultSets,
      activeResultSetIndex: projection.activeResultSetIndex,
      executionMessages: projection.executionMessages
    }
    if (run?.ui) Object.assign(patch, run.ui)
    replaceTab(tab.id, patch)
  }

  function replaceTab(id: string, patch: Partial<SqlTabState>) {
    const idx = tabs.value.findIndex(t => t.id === id)
    if (idx >= 0) tabs.value[idx] = { ...tabs.value[idx], ...patch }
  }

  /** 超出上限时按 LRU 淘汰；活动中/运行中/固定/忙碌的运行永不淘汰。 */
  function evictResultRuns(tab: SqlTabState) {
    const doomed = selectEvictableResultRunIds(tab.resultRuns, maxResultRuns.value, { activeRunId: tab.activeResultRunId })
    if (doomed.length === 0) return
    const kept = tab.resultRuns.filter(run => !doomed.includes(run.id))
    replaceTab(tab.id, { resultRuns: kept })
  }

  /**
   * 开始一次执行：复用当前运行（普通执行）或新建一个运行（在新结果标签执行）。
   *
   * 普通执行沿用旧行为 —— 请求还在路上时结果区继续显示上一次的数据，不闪空。
   * 新标签执行会立刻切到空的新标签，旧运行原样留在归档里。
   */
  function beginResultRun(
    tabId: string,
    opts: { sql: string; database?: string; executionId?: string; newTab?: boolean; startedAt?: number }
  ): QueryResultRun | null {
    const tab = tabs.value.find(t => t.id === tabId)
    if (!tab) return null

    const active = tab.resultRuns.find(r => r.id === tab.activeResultRunId)
    if (!opts.newTab && active) {
      // 原地重跑：id / 序号 / 标题都保持不变，用户看到的是同一个结果标签在刷新
      const refreshed: QueryResultRun = {
        ...active,
        executionId: opts.executionId,
        sql: opts.sql,
        sqlPreview: buildSqlPreview(opts.sql),
        database: opts.database,
        startedAt: opts.startedAt ?? Date.now(),
        finishedAt: undefined,
        status: 'running',
        elapsedMs: undefined,
        rowCount: undefined,
        error: undefined
      }
      replaceTab(tab.id, { resultRuns: tab.resultRuns.map(r => (r.id === active.id ? refreshed : r)) })
      return refreshed
    }

    const run = createResultRun({
      id: `run-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`,
      sequence: nextResultRunSequence(tab.resultRuns),
      sql: opts.sql,
      database: opts.database,
      executionId: opts.executionId,
      startedAt: opts.startedAt
    })
    replaceTab(tab.id, { resultRuns: [...tab.resultRuns, run], activeResultRunId: run.id })
    const next = tabs.value.find(t => t.id === tabId)
    if (next) {
      applyProjection(next, run)
      evictResultRuns(tabs.value.find(t => t.id === tabId)!)
    }
    return run
  }

  /**
   * 一次执行结束，把结果写回对应的运行。
   *
   * 两道闸门：运行必须还在（可能已被关闭或淘汰），executionId 必须对得上
   * （取消后重跑的旧响应不能污染新运行）。任一不满足就整条丢弃，返回 false。
   */
  function finishResultRun(tabId: string, runId: string, patch: FinishResultRunPatch): boolean {
    const tab = tabs.value.find(t => t.id === tabId)
    if (!tab) return false
    const run = tab.resultRuns.find(r => r.id === runId)
    if (!run) return false
    if (patch.executionId && run.executionId && patch.executionId !== run.executionId) return false

    const updated: QueryResultRun = {
      ...run,
      status: patch.status,
      error: patch.error,
      elapsedMs: patch.elapsedMs,
      rowCount: patch.rowCount,
      finishedAt: patch.finishedAt ?? Date.now()
    }
    if (!patch.preservePayload) {
      updated.result = patch.result ?? run.result
      updated.resultSets = patch.resultSets ?? []
      updated.activeResultSetIndex = 0
      updated.executionMessages = patch.executionMessages ?? []
      updated.ui = undefined
    }
    replaceTab(tab.id, { resultRuns: tab.resultRuns.map(r => (r.id === runId ? updated : r)) })

    const current = tabs.value.find(t => t.id === tabId)
    if (current && current.activeResultRunId === runId && !patch.preservePayload) {
      const projection = projectResultRun(updated, emptyResult)
      replaceTab(tab.id, {
        resultState: projection.resultState,
        resultSets: projection.resultSets,
        activeResultSetIndex: projection.activeResultSetIndex,
        executionMessages: projection.executionMessages
      })
    }
    return true
  }

  /** 切换到另一个结果标签：先把当前 UI 快照存回旧运行，再投影新运行。 */
  function setActiveResultRun(tabId: string, runId: string): boolean {
    const tab = tabs.value.find(t => t.id === tabId)
    if (!tab) return false
    const target = tab.resultRuns.find(r => r.id === runId)
    if (!target) return false
    if (tab.activeResultRunId === runId) return true

    const runs = tab.resultRuns.map(r =>
      r.id === tab.activeResultRunId ? { ...r, ui: captureRunUi(tab) } : r
    )
    replaceTab(tab.id, { resultRuns: runs, activeResultRunId: runId })
    const next = tabs.value.find(t => t.id === tabId)
    if (next) applyProjection(next, next.resultRuns.find(r => r.id === runId))
    return true
  }

  /** 关闭一个结果标签。运行中的结果不允许关闭 —— 先取消再关。 */
  function removeResultRun(tabId: string, runId: string): boolean {
    const tab = tabs.value.find(t => t.id === tabId)
    if (!tab) return false
    const idx = tab.resultRuns.findIndex(r => r.id === runId)
    if (idx < 0) return false
    if (tab.resultRuns[idx].status === 'running') return false

    const remaining = tab.resultRuns.filter(r => r.id !== runId)
    const wasActive = tab.activeResultRunId === runId
    const nextActiveId = wasActive ? pickAdjacentResultRunId(remaining, idx) : tab.activeResultRunId ?? null
    replaceTab(tab.id, { resultRuns: remaining, activeResultRunId: nextActiveId ?? undefined })
    if (wasActive) {
      const next = tabs.value.find(t => t.id === tabId)
      if (next) applyProjection(next, next.resultRuns.find(r => r.id === nextActiveId))
    }
    return true
  }

  /** 关闭其它结果：保留目标、运行中和固定的。 */
  function removeOtherResultRuns(tabId: string, keepRunId: string) {
    const tab = tabs.value.find(t => t.id === tabId)
    if (!tab) return
    const remaining = tab.resultRuns.filter(r => r.id === keepRunId || r.status === 'running' || r.pinned)
    if (remaining.length === tab.resultRuns.length) return
    const keepExists = remaining.some(r => r.id === keepRunId)
    replaceTab(tab.id, { resultRuns: remaining, activeResultRunId: keepExists ? keepRunId : remaining[0]?.id })
    const next = tabs.value.find(t => t.id === tabId)
    if (next) applyProjection(next, next.resultRuns.find(r => r.id === next.activeResultRunId))
  }

  /** 关闭右侧结果：保留位置在目标之前的、运行中和固定的。 */
  function removeRightResultRuns(tabId: string, fromRunId: string) {
    const tab = tabs.value.find(t => t.id === tabId)
    if (!tab) return
    const idx = tab.resultRuns.findIndex(r => r.id === fromRunId)
    if (idx < 0) return
    const remaining = tab.resultRuns.filter((r, i) => i <= idx || r.status === 'running' || r.pinned)
    if (remaining.length === tab.resultRuns.length) return
    const activeStillThere = remaining.some(r => r.id === tab.activeResultRunId)
    replaceTab(tab.id, {
      resultRuns: remaining,
      activeResultRunId: activeStillThere ? tab.activeResultRunId : fromRunId
    })
    if (!activeStillThere) {
      const next = tabs.value.find(t => t.id === tabId)
      if (next) applyProjection(next, next.resultRuns.find(r => r.id === fromRunId))
    }
  }

  /** 固定/取消固定：固定的结果不参与 LRU 淘汰。 */
  function toggleResultRunPinned(tabId: string, runId: string): boolean {
    const tab = tabs.value.find(t => t.id === tabId)
    if (!tab) return false
    const run = tab.resultRuns.find(r => r.id === runId)
    if (!run) return false
    replaceTab(tab.id, {
      resultRuns: tab.resultRuns.map(r => (r.id === runId ? { ...r, pinned: !r.pinned } : r))
    })
    return !run.pinned
  }

  /** 标记运行忙碌（导出/编辑中），忙碌期间不参与 LRU 淘汰。 */
  function setResultRunBusy(tabId: string, runId: string, busy: boolean) {
    const tab = tabs.value.find(t => t.id === tabId)
    if (!tab) return
    if (!tab.resultRuns.some(r => r.id === runId)) return
    replaceTab(tab.id, {
      resultRuns: tab.resultRuns.map(r => (r.id === runId ? { ...r, busy } : r))
    })
  }

  /** 多语句结果集切换：只动当前运行内部的下标，不新建运行。 */
  function setActiveResultSetIndex(tabId: string, index: number) {
    const tab = tabs.value.find(t => t.id === tabId)
    if (!tab) return
    const runId = tab.activeResultRunId
    if (runId) {
      replaceTab(tab.id, {
        resultRuns: tab.resultRuns.map(r => (r.id === runId ? { ...r, activeResultSetIndex: index } : r))
      })
    }
    const next = tabs.value.find(t => t.id === tabId)
    if (!next) return
    const sets = next.resultSets
    if (index < 0 || index >= sets.length) return
    replaceTab(tab.id, {
      resultState: sets[index],
      activeResultSetIndex: index,
      resultPage: 1,
      resultSearch: '',
      resultSort: null
    })
  }

  function activeResultRun(tabId?: string): QueryResultRun | null {
    const tab = tabId ? tabs.value.find(t => t.id === tabId) : activeTab.value
    if (!tab) return null
    return tab.resultRuns.find(r => r.id === tab.activeResultRunId) ?? null
  }

  function setTabRunning(id: string, running: boolean) {
    const tab = tabs.value.find(t => t.id === id)
    if (tab) tab.running = running
  }

  function setTabLastExecution(id: string, exec: LastExecution | null) {
    const tab = tabs.value.find(t => t.id === id)
    if (tab) tab.lastExecution = exec
  }

  function updateTabConnection(id: string, connectionId: number | null, database: string) {
    const tab = tabs.value.find(t => t.id === id)
    if (tab) {
      tab.connectionId = connectionId
      tab.database = database
    }
  }

  function saveViewState(id: string, viewStateJson: string) {
    const tab = tabs.value.find(t => t.id === id)
    if (tab) tab.viewStateJson = viewStateJson
  }

  function markTabSaved(id: string) {
    const tab = tabs.value.find(t => t.id === id)
    if (tab) tab.savedSql = tab.sql
  }

  function isTabDirty(id: string): boolean {
    const tab = tabs.value.find(t => t.id === id)
    return tab ? tab.sql !== tab.savedSql : false
  }

  function updateTabResultUi(id: string, patch: Partial<Pick<SqlTabState, 'dataViewMode' | 'activeResultTab' | 'resultSearch' | 'resultPage' | 'resultPageSize' | 'resultSort' | 'showDataTab' | 'showTableListTab' | 'activeResultSetIndex'>>) {
    const idx = tabs.value.findIndex(t => t.id === id)
    if (idx >= 0) {
      tabs.value[idx] = { ...tabs.value[idx], ...patch }
    }
  }

  // -- Persistence --
  function toPersisted(tab: SqlTabState): PersistedTab {
    return {
      id: tab.id,
      title: tab.title,
      mode: tab.mode,
      sql: tab.sql,
      savedSql: tab.savedSql,
      connectionId: tab.connectionId,
      database: tab.database,
      schemaName: tab.schemaName,
      viewStateJson: tab.viewStateJson,
      metaInfo: tab.metaInfo,
      objectInfo: tab.objectInfo,
      designerInfo: tab.designerInfo,
      redisToolInfo: tab.redisToolInfo,
      kafkaInfo: tab.kafkaInfo,
      vectorInfo: tab.vectorInfo,
      createdAt: tab.createdAt
    }
  }

  function persistToLocalStorage() {
    try {
      // 先尝试完整持久化
      const state: PersistedState = {
        version: 3,
        tabs: tabs.value.map(toPersisted),
        activeTabId: activeTabId.value
      }
      const ok = storageSet(STORAGE_KEY, state, { silent: true })
      if (ok) return

      // 降级策略 1：去掉 viewStateJson（通常最大）后重试
      const trimmedTabs = tabs.value.map(t => ({
        ...toPersisted(t),
        viewStateJson: null
      }))
      const state1: PersistedState = { version: 3, tabs: trimmedTabs, activeTabId: activeTabId.value }
      const ok1 = storageSet(STORAGE_KEY, state1, { silent: true })
      if (ok1) return

      // 降级策略 2：只保留最近 5 个非运行中 tab + 去掉 viewStateJson
      // 必须强制包含 active tab，否则重启后当前上下文丢失
      const activeTab = tabs.value.find(t => t.id === activeTabId.value)
      const recentTabs = [...tabs.value]
        .filter(t => !t.running && t.id !== activeTabId.value)
        .sort((a, b) => b.createdAt - a.createdAt)
        .slice(0, 4)
      if (activeTab) recentTabs.unshift(activeTab)
      const state2: PersistedState = {
        version: 3,
        tabs: recentTabs.map(t => ({ ...toPersisted(t), viewStateJson: null })),
        activeTabId: activeTabId.value
      }
      const ok2 = storageSet(STORAGE_KEY, state2, { silent: true })
      if (ok2) return

      // 降级策略 3：只保留当前 active tab
      const activeTabForFallback = tabs.value.find(t => t.id === activeTabId.value)
      if (activeTabForFallback) {
        const state3: PersistedState = {
          version: 3,
          tabs: [{ ...toPersisted(activeTabForFallback), viewStateJson: null }],
          activeTabId: activeTabId.value
        }
        storageSet(STORAGE_KEY, state3, { silent: true })
      }
    } catch {
      // 最终兜底：静默忽略
    }
  }

  function loadFromLocalStorage() {
    try {
      const state = storageGet<PersistedState>(STORAGE_KEY)
      if (!state) return
      // Accept v1 (legacy), v2, and v3 (current); newer/older versions are dropped.
      if (state.version !== 1 && state.version !== 2 && state.version !== 3) return
      if (!Array.isArray(state.tabs)) return

      let seq = 0
      for (const pt of state.tabs) {
        const tab: SqlTabState = {
          ...defaultTab(),
          id: pt.id,
          title: pt.title,
          mode: pt.mode,
          sql: pt.sql,
          savedSql: pt.savedSql ?? pt.sql,
          connectionId: pt.connectionId,
          database: pt.database,
          schemaName: pt.schemaName,
          modelUri: `inmemory://${pt.id}`,
          viewStateJson: pt.viewStateJson ?? null,
          metaInfo: pt.metaInfo,
          objectInfo: pt.objectInfo,
          designerInfo: pt.designerInfo,
          redisToolInfo: pt.redisToolInfo,
          kafkaInfo: pt.kafkaInfo,
          vectorInfo: pt.vectorInfo,
          createdAt: pt.createdAt
        }
        tabs.value.push(tab)
        // Extract seq number from title like "SQL 3"
        const m = pt.title.match(/SQL\s+(\d+)/)
        if (m) seq = Math.max(seq, Number(m[1]))
      }
      _tabSeq = seq + 1
      activeTabId.value = state.activeTabId && tabs.value.some(t => t.id === state.activeTabId)
        ? state.activeTabId
        : tabs.value[0]?.id ?? null
    } catch {
      // Corrupted data; ignore
    }
  }

  function clearPersistedState() {
    storageRemove(STORAGE_KEY)
  }

  // Auto-persist on changes (debounced via watch)
  watch([tabs, activeTabId], () => persistToLocalStorage(), { deep: true })

  // Load on init
  loadFromLocalStorage()

  // Ensure at least one tab exists
  if (tabs.value.length === 0) {
    createTab()
  }

  return {
    tabs,
    activeTabId,
    activeTab,
    hasDirtyTabs,
    createTab,
    removeTab,
    removeOtherTabs,
    removeRightTabs,
    removeAllTabs,
    switchTab,
    renameTab,
    updateTabSql,
    updateTabResult,
    setTabRunning,
    setTabLastExecution,
    updateTabConnection,
    saveViewState,
    markTabSaved,
    isTabDirty,
    updateTabResultUi,
    maxResultRuns,
    setMaxResultRuns,
    beginResultRun,
    finishResultRun,
    setActiveResultRun,
    removeResultRun,
    removeOtherResultRuns,
    removeRightResultRuns,
    toggleResultRunPinned,
    setResultRunBusy,
    setActiveResultSetIndex,
    activeResultRun,
    persistToLocalStorage,
    loadFromLocalStorage,
    clearPersistedState,
    emptyResult
  }
})
