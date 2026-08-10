import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { useTabStore } from './tabs'

export type ConnStatus = 'online' | 'warning' | 'offline' | 'unknown'
export type Environment = 'TEST' | 'SIT' | 'DEV' | 'UAT' | 'STAGING' | 'PROD'

export interface ActiveConnection {
  id: number
  name: string
  dbType: string
  host?: string
  status: ConnStatus
  environment?: Environment
}

export interface WorkbenchContext {
  connectionId: number
  connectionName: string
  dbType: string
  host?: string
  status?: ConnStatus
  environment?: Environment
  database: string
  schemaName?: string
  objectName?: string
  objectKind?: string
  source?: 'tree' | 'tab' | 'manual'
}

export interface LastExecution {
  elapsedMs: number
  rowCount: number
  success: boolean
  finishedAt: number
  sqlPreview?: string
  error?: string
}

type ContextTabStore = {
  activeTab: {
    id: string
    mode: string
    connectionId: number | null
    database: string
    schemaName?: string
  } | null
  updateTabConnection: (id: string, connectionId: number | null, database: string) => void
}

export interface RunningLogItem {
  sql: string
  sqlPreview: string
  startedAt: number
  connectionName?: string
  database?: string
}

export const useWorkbenchStore = defineStore('workbench', () => {
  // -- Per-tab derived state (bridged from TabStore) --
  const activeConnection = ref<ActiveConnection | null>(null)
  const activeDatabase = ref('')
  const activeSchema = ref('')
  const browserContext = ref<WorkbenchContext | null>(null)
  const lastExecution = ref<LastExecution | null>(null)
  const running = ref(false)

  // -- Running log (for console tab, not persisted) --
  const currentRunningLog = ref<RunningLogItem | null>(null)
  const executionContext = computed<WorkbenchContext | null>(() => {
    if (!activeConnection.value) return null
    return {
      connectionId: activeConnection.value.id,
      connectionName: activeConnection.value.name,
      dbType: activeConnection.value.dbType,
      host: activeConnection.value.host,
      status: activeConnection.value.status,
      environment: activeConnection.value.environment,
      database: activeDatabase.value,
      schemaName: activeSchema.value || undefined,
      source: 'tab'
    }
  })

  // -- Setters (kept for backward compatibility, delegate to TabStore) --

  function setActiveConnection(conn: ActiveConnection | null) {
    activeConnection.value = conn
  }
  function setActiveDatabase(name: string) {
    activeDatabase.value = name
  }
  function setActiveSchema(name: string) {
    activeSchema.value = name
  }
  function setBrowserContext(ctx: WorkbenchContext | null) {
    browserContext.value = ctx
  }
  function syncExecutionContext(conn: ActiveConnection | null, database = '', schemaName?: string) {
    activeConnection.value = conn
    activeDatabase.value = database || ''
    activeSchema.value = schemaName || ''
  }
  function activateExecutionContext(tabStore: ContextTabStore, conn: ActiveConnection | null, database = '', schemaName?: string) {
    const tab = tabStore.activeTab
    if (!tab || (tab.mode !== 'query' && tab.mode !== 'script')) return false
    // conn 为 null 说明连接查找失败。此时写入新库会造出"旧连接 + 新库"的混合上下文
    //（AI 面板库名变了、连接名没变、请求仍打到旧库），宁可拒绝也不能写坏状态。
    if (!conn) return false
    tabStore.updateTabConnection(tab.id, conn.id, database)
    tab.schemaName = schemaName || undefined
    syncExecutionContext(conn, database, schemaName)
    return true
  }
  function setRunning(v: boolean) {
    running.value = v
  }
  function recordExecution(data: LastExecution) {
    lastExecution.value = data
  }
  function clearExecution() {
    lastExecution.value = null
  }
  function setRunningLog(item: RunningLogItem | null) {
    currentRunningLog.value = item
  }

  // -- Sync from TabStore (called by WorkbenchView watcher) --
  function syncFromTabStore() {
    const tabStore = useTabStore()
    const tab = tabStore.activeTab
    if (tab) {
      running.value = tab.running
      lastExecution.value = tab.lastExecution
      activeDatabase.value = tab.database
      // schema 必须一起同步：只同步 database 会让上一个 tab 的 schema 残留，
      // PG/SQLServer/Oracle 下会拼出 "旧schema"."新表" 这类必错引用
      activeSchema.value = tab.schemaName || ''
    } else {
      running.value = false
      lastExecution.value = null
      activeDatabase.value = ''
      activeSchema.value = ''
    }
  }

  return {
    activeConnection,
    activeDatabase,
    activeSchema,
    browserContext,
    executionContext,
    lastExecution,
    running,
    currentRunningLog,
    setActiveConnection,
    setActiveDatabase,
    setActiveSchema,
    setBrowserContext,
    syncExecutionContext,
    activateExecutionContext,
    setRunning,
    recordExecution,
    clearExecution,
    setRunningLog,
    syncFromTabStore
  }
})
