import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import type { LastExecution } from './workbench'
import type {
  ExecutionMessage,
  QueryResultRun,
  ResultRunUiState,
  SqlRunStatus,
  WorkbenchBrowserResult
} from '../types/workbench'
import { storageGet, storageSet, storageRemove } from '../utils/storage'
import {
  DEFAULT_MAX_RESULT_RUNS,
  MAX_RESULT_RUNS_MAX,
  MAX_RESULT_RUNS_MIN,
  buildSqlPreview,
  createResultRun,
  nextResultRunSequence,
  pickAdjacentResultRunId,
  projectResultRun,
  selectEvictableResultRunIds
} from '../utils/workbench/resultRuns'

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
  /** 数据库类型；旧版持久化 tab 缺省时按 Qdrant 处理 */
  dbType?: string
  /** 向量维度；null 表示未知（空集合 / 版本差异），UI 不显示维度徽标 */
  dimension?: number | null
}

export type SqlTabMode = 'query' | 'script' | 'data' | 'meta' | 'ddl' | 'designer' | 'redis' | 'redisTool' | 'kafka' | 'vector'

export type { ExecutionMessage }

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
  savedQueryId?: number
  localSqlRootPath?: string
  localSqlRelativePath?: string

  // Monaco model reference (not persisted)
  modelUri: string

  // Editor view state JSON (cursor, scroll, folds)
  viewStateJson: string | null

  // Execution state (per tab)
  running: boolean
  lastExecution: LastExecution | null

  // Result state (per tab)
  // 扁平字段仍是唯一渲染源；`resultRuns` 只是归档层，切换标签时投影回这四个字段。
  resultState: WorkbenchBrowserResult
  resultSets: WorkbenchBrowserResult[]
  activeResultSetIndex: number
  executionMessages: ExecutionMessage[]

  // 结果运行归档（只在内存，不持久化）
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
  savedQueryId?: number
  localSqlRootPath?: string
  localSqlRelativePath?: string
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
  recentTabIds?: string[]
}

/** 一次执行结束时回填的补丁 */
export interface FinishResultRunPatch {
  status: SqlRunStatus
  result?: WorkbenchBrowserResult
  resultSets?: WorkbenchBrowserResult[]
  executionMessages?: ExecutionMessage[]
  error?: string
  elapsedMs?: number
  rowCount?: number
  finishedAt?: number
  /** 后端这次执行的标识；和归档里的不一致就说明是迟到的旧响应 */
  executionId?: string
  /** 失败 / 取消时保留上一次的结果，避免结果区被清空 */
  preservePayload?: boolean
}

/* ------------------------------------------------------------------ */
/*  Defaults                                                           */
/* ------------------------------------------------------------------ */

const STORAGE_KEY = 'workbench.tabs'
const MAX_TABS = 20

function emptyResult(): WorkbenchBrowserResult {
  return { breadcrumb: '', kind: 'grid', columns: [], rows: [] }
}

type CreateTabOpts = Partial<Pick<SqlTabState, 'sql' | 'mode' | 'connectionId' | 'database' | 'schemaName' | 'savedQueryId' | 'localSqlRootPath' | 'localSqlRelativePath' | 'title' | 'metaInfo' | 'objectInfo' | 'designerInfo' | 'redisToolInfo' | 'kafkaInfo' | 'vectorInfo'>>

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
    savedQueryId: overrides?.savedQueryId,
    localSqlRootPath: overrides?.localSqlRootPath,
    localSqlRelativePath: overrides?.localSqlRelativePath,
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
  /** 最近使用优先，Ctrl+Tab 预览期间允许暂时不以 active 开头。 */
  const recentTabIds = ref<string[]>([])
  /** 每个 SQL 标签保留的结果运行数上限，由设置页写入 */
  const maxResultRuns = ref(DEFAULT_MAX_RESULT_RUNS)
  let _tabSeq = 1
  let suppressActiveTouch = false

  // -- Computed --
  const activeTab = computed(() => tabs.value.find(t => t.id === activeTabId.value) ?? null)
  const hasDirtyTabs = computed(() => tabs.value.some(t => t.sql !== t.savedSql))

  function normalizeRecentTabIds(ids: string[], preferredId?: string | null): string[] {
    const validIds = new Set(tabs.value.map(t => t.id))
    const normalized: string[] = []
    const append = (id: string | null | undefined) => {
      if (id && validIds.has(id) && !normalized.includes(id)) normalized.push(id)
    }
    append(preferredId)
    ids.forEach(append)
    ;[...tabs.value]
      .sort((a, b) => b.createdAt - a.createdAt)
      .forEach(tab => append(tab.id))
    return normalized
  }

  function touchRecentTab(id: string) {
    if (!tabs.value.some(t => t.id === id)) return
    recentTabIds.value = normalizeRecentTabIds([id, ...recentTabIds.value], id)
  }

  function commitRecentTab(id = activeTabId.value) {
    if (id) touchRecentTab(id)
  }

  function cleanRecentTabIds(preferredId?: string | null) {
    recentTabIds.value = normalizeRecentTabIds(recentTabIds.value, preferredId)
  }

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
    touchRecentTab(tab.id)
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
        createTab()
      } else {
        // Select nearest tab
        const nextIdx = Math.min(idx, tabs.value.length - 1)
        activeTabId.value = tabs.value[nextIdx].id
        cleanRecentTabIds(activeTabId.value)
      }
    } else {
      cleanRecentTabIds()
    }
    return activeTabId.value
  }

  function removeOtherTabs(keepId: string) {
    tabs.value = tabs.value.filter(t => t.id === keepId || t.running)
    if (!tabs.value.some(t => t.id === activeTabId.value)) {
      activeTabId.value = keepId
      cleanRecentTabIds(activeTabId.value)
    } else {
      cleanRecentTabIds()
    }
  }

  function removeRightTabs(fromId: string) {
    const idx = tabs.value.findIndex(t => t.id === fromId)
    if (idx < 0) return
    tabs.value = tabs.value.filter((t, i) => i <= idx || t.running)
    if (!tabs.value.some(t => t.id === activeTabId.value)) {
      activeTabId.value = tabs.value[tabs.value.length - 1]?.id ?? null
      cleanRecentTabIds(activeTabId.value)
    } else {
      cleanRecentTabIds()
    }
  }

  function removeAllTabs() {
    tabs.value = tabs.value.filter(t => t.running)
    if (tabs.value.length === 0) {
      createTab()
    } else if (!tabs.value.some(t => t.id === activeTabId.value)) {
      activeTabId.value = tabs.value[0].id
      cleanRecentTabIds(activeTabId.value)
    } else {
      cleanRecentTabIds()
    }
  }

  function switchTab(id: string, options?: { touchRecent?: boolean }) {
    if (!tabs.value.some(t => t.id === id)) return
    suppressActiveTouch = options?.touchRecent === false
    activeTabId.value = id
    suppressActiveTouch = false
    if (options?.touchRecent !== false) touchRecentTab(id)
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

  /**
   * 写入一次执行的结果。
   *
   * `runId` 省略时保持旧行为：刷新扁平字段，并同步写回当前活动归档。
   * 传了 `runId` 时只更新目标归档；只有目标仍是活动运行才投影到扁平字段，
   * 否则后台跑完的响应会盖掉用户已经切回去看的那份结果。
   */
  function updateTabResult(
    id: string,
    result: WorkbenchBrowserResult,
    resultSets?: WorkbenchBrowserResult[],
    executionMessages?: ExecutionMessage[],
    runId?: string
  ) {
    const idx = tabs.value.findIndex(t => t.id === id)
    if (idx < 0) return
    const tab = tabs.value[idx]
    const targetId = runId ?? tab.activeResultRunId
    const runIdx = targetId ? tab.resultRuns.findIndex(r => r.id === targetId) : -1

    const nextRuns = runIdx >= 0
      ? tab.resultRuns.map((run, i) => i === runIdx
        ? {
            ...run,
            result,
            resultSets: resultSets ?? [],
            activeResultSetIndex: resultSets ? 0 : run.activeResultSetIndex,
            executionMessages: executionMessages ?? run.executionMessages
          }
        : run)
      : tab.resultRuns

    // 目标不是前台运行：只动归档
    if (runIdx >= 0 && tab.resultRuns[runIdx].id !== tab.activeResultRunId) {
      tabs.value[idx] = { ...tab, resultRuns: nextRuns }
      return
    }

    tabs.value[idx] = {
      ...tab,
      resultRuns: nextRuns,
      resultState: result,
      resultSets: resultSets ?? [],
      activeResultSetIndex: resultSets ? 0 : tab.activeResultSetIndex,
      executionMessages: executionMessages ?? tab.executionMessages
    }
  }

  /**
   * 多语句结果集切换：切换后重置当前结果的分页、搜索和排序。
   * 多语句结果留在同一个结果运行内部，不新建标签。
   */
  function setActiveResultSetIndex(tabId: string, index: number) {
    const idx = tabs.value.findIndex(t => t.id === tabId)
    if (idx < 0) return
    const tab = tabs.value[idx]
    if (index < 0 || index >= tab.resultSets.length) return
    tabs.value[idx] = {
      ...tab,
      resultRuns: tab.resultRuns.map(run => run.id === tab.activeResultRunId
        ? { ...run, activeResultSetIndex: index, result: tab.resultSets[index] }
        : run),
      resultState: tab.resultSets[index],
      activeResultSetIndex: index,
      resultPage: 1,
      resultSearch: '',
      resultSort: null
    }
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

  function setSavedQueryId(tabId: string, savedQueryId: number | undefined) {
    const tab = tabs.value.find(t => t.id === tabId)
    if (tab) tab.savedQueryId = savedQueryId
  }

  function isTabDirty(id: string): boolean {
    const tab = tabs.value.find(t => t.id === id)
    return tab ? tab.sql !== tab.savedSql : false
  }

  function updateTabResultUi(id: string, patch: Partial<Pick<SqlTabState, 'dataViewMode' | 'activeResultTab' | 'resultSearch' | 'resultPage' | 'resultPageSize' | 'resultSort' | 'showDataTab' | 'showTableListTab' | 'activeResultSetIndex'>>) {
    const idx = tabs.value.findIndex(t => t.id === id)
    if (idx < 0) return
    const tab = { ...tabs.value[idx], ...patch }
    // 分页 / 搜索 / 排序等视图状态同步进活动归档，切回来才能回到原来的位置
    tabs.value[idx] = tab.activeResultRunId
      ? {
          ...tab,
          resultRuns: tab.resultRuns.map(run => run.id === tab.activeResultRunId
            ? { ...run, ui: captureRunUi(tab) }
            : run)
        }
      : tab
  }

  /* ---------------------------------------------------------------- */
  /*  结果运行归档（多结果标签）                                        */
  /* ---------------------------------------------------------------- */

  const activeResultRun = computed<QueryResultRun | null>(() => {
    const tab = activeTab.value
    if (!tab?.activeResultRunId) return null
    return tab.resultRuns.find(r => r.id === tab.activeResultRunId) ?? null
  })

  function setMaxResultRuns(value: number) {
    const next = Math.min(MAX_RESULT_RUNS_MAX, Math.max(MAX_RESULT_RUNS_MIN, Math.floor(Number(value)) || DEFAULT_MAX_RESULT_RUNS))
    maxResultRuns.value = next
    // 上限调小后立刻按 LRU 收敛，受保护的运行仍然留下
    tabs.value.forEach((tab, idx) => {
      const drop = selectEvictableResultRunIds(tab.resultRuns, next, { activeRunId: tab.activeResultRunId })
      if (drop.length === 0) return
      tabs.value[idx] = { ...tab, resultRuns: tab.resultRuns.filter(r => !drop.includes(r.id)) }
    })
  }

  /** 把当前扁平的视图状态抄一份给归档 */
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

  /**
   * 开始一次执行。
   * 默认在当前结果标签原地重跑（id / 序号 / 标题都不变）；
   * `newTab: true` 才新开一个结果标签并保留旧运行的数据。
   */
  function beginResultRun(
    tabId: string,
    opts: { sql: string; executionId?: string; database?: string; newTab?: boolean; startedAt?: number }
  ): QueryResultRun | null {
    const idx = tabs.value.findIndex(t => t.id === tabId)
    if (idx < 0) return null
    const tab = tabs.value[idx]
    const startedAt = opts.startedAt ?? Date.now()
    const current = tab.activeResultRunId ? tab.resultRuns.find(r => r.id === tab.activeResultRunId) : undefined

    // 原地重跑：只重置执行相关字段，保留已有结果供失败/取消时继续展示
    if (!opts.newTab && current) {
      const refreshed: QueryResultRun = {
        ...current,
        sql: opts.sql,
        sqlPreview: buildSqlPreview(opts.sql),
        database: opts.database ?? current.database,
        executionId: opts.executionId,
        startedAt,
        finishedAt: undefined,
        status: 'running',
        elapsedMs: undefined,
        rowCount: undefined,
        error: undefined
      }
      tabs.value[idx] = {
        ...tab,
        resultRuns: tab.resultRuns.map(r => (r.id === refreshed.id ? refreshed : r))
      }
      return refreshed
    }

    const created = createResultRun({
      id: `result-run-${startedAt}-${Math.random().toString(16).slice(2, 6)}`,
      sequence: nextResultRunSequence(tab.resultRuns),
      sql: opts.sql,
      database: opts.database ?? tab.database,
      executionId: opts.executionId,
      startedAt
    })
    // 新标签先接管前台，再按上限淘汰旧的（活动 / 运行中 / 固定 / 忙碌都不动）
    // 让位前先把旧运行的视图状态存走，切回去才能回到原来的分页与搜索
    const handedOver = tab.activeResultRunId
      ? tab.resultRuns.map(r => (r.id === tab.activeResultRunId ? { ...r, ui: captureRunUi(tab) } : r))
      : tab.resultRuns
    const withNew = [...handedOver, created]
    const drop = selectEvictableResultRunIds(withNew, maxResultRuns.value, { activeRunId: created.id })
    tabs.value[idx] = {
      ...tab,
      resultRuns: withNew.filter(r => !drop.includes(r.id)),
      activeResultRunId: created.id,
      // 新结果从第一页干净开始，否则会带着上一个运行的第 N 页与搜索词
      resultPage: 1,
      resultSearch: '',
      resultSort: null
    }
    return created
  }

  /**
   * 结束一次执行。
   * 返回 `false` 表示这条响应已经作废（运行被关掉，或 executionId 已经不是当前那一次）。
   */
  function finishResultRun(tabId: string, runId: string, patch: FinishResultRunPatch): boolean {
    const idx = tabs.value.findIndex(t => t.id === tabId)
    if (idx < 0) return false
    const tab = tabs.value[idx]
    const runIdx = tab.resultRuns.findIndex(r => r.id === runId)
    if (runIdx < 0) return false
    const run = tab.resultRuns[runIdx]
    // 迟到的旧响应：executionId 已经被后续执行换掉
    if (patch.executionId !== undefined && run.executionId !== undefined && patch.executionId !== run.executionId) {
      return false
    }

    const hasNewPayload = patch.result !== undefined || patch.resultSets !== undefined
    const keepPayload = !hasNewPayload && patch.preservePayload === true
    const nextSets = hasNewPayload ? (patch.resultSets ?? []) : (keepPayload ? run.resultSets : [])
    const nextResult = hasNewPayload
      ? (patch.result ?? patch.resultSets?.[0])
      : (keepPayload ? run.result : undefined)
    const finishedAt = patch.finishedAt ?? Date.now()

    const finished: QueryResultRun = {
      ...run,
      status: patch.status,
      finishedAt,
      elapsedMs: patch.elapsedMs ?? Math.max(0, finishedAt - run.startedAt),
      rowCount: patch.rowCount ?? (nextResult?.rows?.length ?? run.rowCount),
      result: nextResult,
      resultSets: nextSets,
      activeResultSetIndex: hasNewPayload ? 0 : run.activeResultSetIndex,
      executionMessages: patch.executionMessages ?? run.executionMessages,
      error: patch.status === 'success' ? undefined : patch.error
    }
    const nextRuns = tab.resultRuns.map((r, i) => (i === runIdx ? finished : r))

    // 后台完成的运行不许动前台正在看的结果
    if (finished.id !== tab.activeResultRunId) {
      tabs.value[idx] = { ...tab, resultRuns: nextRuns }
      return true
    }

    const projection = projectResultRun(finished, emptyResult)
    tabs.value[idx] = { ...tab, resultRuns: nextRuns, ...projection }
    return true
  }

  /** 切换结果标签：先存走当前的视图状态，再投影目标运行 */
  function setActiveResultRun(tabId: string, runId: string): boolean {
    const idx = tabs.value.findIndex(t => t.id === tabId)
    if (idx < 0) return false
    const tab = tabs.value[idx]
    const target = tab.resultRuns.find(r => r.id === runId)
    if (!target) return false

    const runs = tab.resultRuns.map(run => (run.id === tab.activeResultRunId ? { ...run, ui: captureRunUi(tab) } : run))
    const projection = projectResultRun(target, emptyResult)
    const ui = target.ui
    tabs.value[idx] = {
      ...tab,
      resultRuns: runs,
      activeResultRunId: runId,
      ...projection,
      resultPage: ui?.resultPage ?? 1,
      resultPageSize: ui?.resultPageSize ?? tab.resultPageSize,
      resultSearch: ui?.resultSearch ?? '',
      resultSort: ui?.resultSort ?? null,
      activeResultTab: ui?.activeResultTab ?? tab.activeResultTab,
      dataViewMode: ui?.dataViewMode ?? tab.dataViewMode,
      showDataTab: ui?.showDataTab ?? tab.showDataTab,
      showTableListTab: ui?.showTableListTab ?? tab.showTableListTab
    }
    return true
  }

  /** 关闭一个结果标签；运行中的拒绝关闭，返回 `false` */
  function removeResultRun(tabId: string, runId: string): boolean {
    const idx = tabs.value.findIndex(t => t.id === tabId)
    if (idx < 0) return false
    const tab = tabs.value[idx]
    const runIdx = tab.resultRuns.findIndex(r => r.id === runId)
    if (runIdx < 0) return false
    if (tab.resultRuns[runIdx].status === 'running') return false

    const rest = tab.resultRuns.filter(r => r.id !== runId)
    if (tab.activeResultRunId !== runId) {
      tabs.value[idx] = { ...tab, resultRuns: rest }
      return true
    }

    // 关掉的是前台：原位置被后一个补上，末尾则回落到前一个
    const nextId = pickAdjacentResultRunId(rest, runIdx)
    const next = nextId ? rest.find(r => r.id === nextId) : undefined
    const projection = projectResultRun(next ?? null, emptyResult)
    tabs.value[idx] = {
      ...tab,
      resultRuns: rest,
      activeResultRunId: nextId ?? undefined,
      ...projection,
      resultPage: next?.ui?.resultPage ?? 1,
      resultSearch: next?.ui?.resultSearch ?? '',
      resultSort: next?.ui?.resultSort ?? null
    }
    return true
  }

  /** 关闭其他：保留锚点、固定的和运行中的 */
  function removeOtherResultRuns(tabId: string, keepId: string) {
    const idx = tabs.value.findIndex(t => t.id === tabId)
    if (idx < 0) return
    const tab = tabs.value[idx]
    if (!tab.resultRuns.some(r => r.id === keepId)) return
    const rest = tab.resultRuns.filter(r => r.id === keepId || r.pinned || r.status === 'running')
    applyResultRunSurvivors(idx, tab, rest, keepId)
  }

  /** 关闭右侧：保留锚点及其左侧，固定的和运行中的也留下 */
  function removeRightResultRuns(tabId: string, fromId: string) {
    const idx = tabs.value.findIndex(t => t.id === tabId)
    if (idx < 0) return
    const tab = tabs.value[idx]
    const anchor = tab.resultRuns.findIndex(r => r.id === fromId)
    if (anchor < 0) return
    const rest = tab.resultRuns.filter((r, i) => i <= anchor || r.pinned || r.status === 'running')
    applyResultRunSurvivors(idx, tab, rest, fromId)
  }

  /** 批量关闭后的收尾：前台被关掉就落到锚点上 */
  function applyResultRunSurvivors(idx: number, tab: SqlTabState, rest: QueryResultRun[], anchorId: string) {
    const activeSurvived = rest.some(r => r.id === tab.activeResultRunId)
    if (activeSurvived) {
      tabs.value[idx] = { ...tab, resultRuns: rest }
      return
    }
    const next = rest.find(r => r.id === anchorId) ?? rest[rest.length - 1]
    const projection = projectResultRun(next ?? null, emptyResult)
    tabs.value[idx] = {
      ...tab,
      resultRuns: rest,
      activeResultRunId: next?.id,
      ...projection,
      resultPage: next?.ui?.resultPage ?? 1,
      resultSearch: next?.ui?.resultSearch ?? '',
      resultSort: next?.ui?.resultSort ?? null
    }
  }

  function toggleResultRunPinned(tabId: string, runId: string) {
    const idx = tabs.value.findIndex(t => t.id === tabId)
    if (idx < 0) return
    const tab = tabs.value[idx]
    if (!tab.resultRuns.some(r => r.id === runId)) return
    tabs.value[idx] = {
      ...tab,
      resultRuns: tab.resultRuns.map(r => (r.id === runId ? { ...r, pinned: !r.pinned } : r))
    }
  }

  /** 导出 / 提交编辑期间置忙，防止 LRU 把正在用的结果淘汰掉 */
  function setResultRunBusy(tabId: string, runId: string, busy: boolean) {
    const idx = tabs.value.findIndex(t => t.id === tabId)
    if (idx < 0) return
    const tab = tabs.value[idx]
    if (!tab.resultRuns.some(r => r.id === runId)) return
    tabs.value[idx] = {
      ...tab,
      resultRuns: tab.resultRuns.map(r => (r.id === runId ? { ...r, busy } : r))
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
      savedQueryId: tab.savedQueryId,
      localSqlRootPath: tab.localSqlRootPath,
      localSqlRelativePath: tab.localSqlRelativePath,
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

  function persistedRecentIds(persistedTabs: PersistedTab[]): string[] {
    const keptIds = new Set(persistedTabs.map(tab => tab.id))
    return recentTabIds.value.filter(id => keptIds.has(id))
  }

  function persistToLocalStorage() {
    try {
      // 先尝试完整持久化
      const persistedTabs = tabs.value.map(toPersisted)
      const state: PersistedState = {
        version: 4,
        tabs: persistedTabs,
        activeTabId: activeTabId.value,
        recentTabIds: persistedRecentIds(persistedTabs)
      }
      const ok = storageSet(STORAGE_KEY, state, { silent: true })
      if (ok) return

      // 降级策略 1：去掉 viewStateJson（通常最大）后重试
      const trimmedTabs = tabs.value.map(t => ({
        ...toPersisted(t),
        viewStateJson: null
      }))
      const state1: PersistedState = {
        version: 4,
        tabs: trimmedTabs,
        activeTabId: activeTabId.value,
        recentTabIds: persistedRecentIds(trimmedTabs)
      }
      const ok1 = storageSet(STORAGE_KEY, state1, { silent: true })
      if (ok1) return

      // 降级策略 2：按 MRU 只保留 active + 最近 4 个非运行中 tab。
      const activeTab = tabs.value.find(t => t.id === activeTabId.value)
      const recentTabs = recentTabIds.value
        .map(id => tabs.value.find(tab => tab.id === id))
        .filter((tab): tab is SqlTabState => !!tab && !tab.running && tab.id !== activeTabId.value)
        .slice(0, 4)
      if (activeTab) recentTabs.unshift(activeTab)
      const fallbackTabs = recentTabs.map(t => ({ ...toPersisted(t), viewStateJson: null }))
      const state2: PersistedState = {
        version: 4,
        tabs: fallbackTabs,
        activeTabId: activeTabId.value,
        recentTabIds: persistedRecentIds(fallbackTabs)
      }
      const ok2 = storageSet(STORAGE_KEY, state2, { silent: true })
      if (ok2) return

      // 降级策略 3：只保留当前 active tab
      const activeTabForFallback = tabs.value.find(t => t.id === activeTabId.value)
      if (activeTabForFallback) {
        const activeOnly = [{ ...toPersisted(activeTabForFallback), viewStateJson: null }]
        const state3: PersistedState = {
          version: 4,
          tabs: activeOnly,
          activeTabId: activeTabId.value,
          recentTabIds: [activeTabForFallback.id]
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
      // Accept v1-v3 legacy caches and v4 with persisted MRU.
      if (![1, 2, 3, 4].includes(state.version)) return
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
          savedQueryId: pt.savedQueryId,
          localSqlRootPath: pt.localSqlRootPath,
          localSqlRelativePath: pt.localSqlRelativePath,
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
      const migratedIds = state.version === 4 && Array.isArray(state.recentTabIds)
        ? state.recentTabIds
        : [...tabs.value].sort((a, b) => b.createdAt - a.createdAt).map(tab => tab.id)
      recentTabIds.value = normalizeRecentTabIds(migratedIds, activeTabId.value)
    } catch {
      // Corrupted data; ignore
    }
  }

  function clearPersistedState() {
    storageRemove(STORAGE_KEY)
  }

  // 兼容既有直接 activeTabId 赋值；预览切换由 switchTab 显式抑制 touch。
  watch(activeTabId, id => {
    if (id && !suppressActiveTouch) touchRecentTab(id)
  }, { flush: 'sync' })

  // Auto-persist on changes (debounced via watch)
  watch([tabs, activeTabId, recentTabIds], () => persistToLocalStorage(), { deep: true })

  // Load on init
  loadFromLocalStorage()

  // Ensure at least one tab exists
  if (tabs.value.length === 0) {
    createTab()
  }

  return {
    tabs,
    activeTabId,
    recentTabIds,
    activeTab,
    hasDirtyTabs,
    createTab,
    removeTab,
    removeOtherTabs,
    removeRightTabs,
    removeAllTabs,
    switchTab,
    commitRecentTab,
    renameTab,
    updateTabSql,
    updateTabResult,
    setTabRunning,
    setTabLastExecution,
    updateTabConnection,
    saveViewState,
    markTabSaved,
    setSavedQueryId,
    isTabDirty,
    updateTabResultUi,
    setActiveResultSetIndex,
    maxResultRuns,
    activeResultRun,
    setMaxResultRuns,
    beginResultRun,
    finishResultRun,
    setActiveResultRun,
    removeResultRun,
    removeOtherResultRuns,
    removeRightResultRuns,
    toggleResultRunPinned,
    setResultRunBusy,
    persistToLocalStorage,
    loadFromLocalStorage,
    clearPersistedState,
    emptyResult
  }
})
