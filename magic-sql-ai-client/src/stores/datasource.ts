import { defineStore } from 'pinia'
import { ref, computed } from 'vue'
import type { BatchImportRequest, DataSource } from '../api/datasource'
import * as datasourceApi from '../api/datasource'
import { getDatabases, getMetadataStrategy, getSchemas, getTables, getViews, getFunctions, getProcedures, getTriggers, getDbObjects } from '../api/metadata'
import { getSchemaStrategy } from '../utils/dbSchemaStrategy'
import type { DbObjectInfo } from '../types/databaseObject'

export interface ConnectionState {
  status: 'online' | 'warning' | 'offline' | 'unknown'
  databases: string[]
  schemasMap: Record<string, string[]>
  /** 每个数据库/Schema 最近一次表加载失败原因；失败不写入 tablesMap，允许重试。 */
  tablesErrors: Record<string, string>
  tablesLoading?: Record<string, boolean>
  tablesMap: Record<string, string[]>
  viewsMap: Record<string, string[]>
  functionsMap: Record<string, string[]>
  proceduresMap: Record<string, string[]>
  triggersMap: Record<string, string[]>
  /** 强类型程序对象缓存，key = `库/schema#objectKind`（与旧 string[] 缓存并存） */
  objectsMap: Record<string, DbObjectInfo[]>
  strategy?: 'CATALOG_ONLY' | 'CATALOG_THEN_SCHEMA' | 'SCHEMA_ONLY' | 'FLAT'
  strategyLoaded: boolean
  databasesLoaded: boolean
  loading: boolean
  /** 最近一次元数据加载失败原因；用于把"树上空空如也"变成可见的错误提示 */
  lastError?: string
}

export const useDataSourceStore = defineStore('datasource', () => {
  // State
  const dataSources = ref<DataSource[]>([])
  const currentDataSource = ref<DataSource | null>(null)
  const loading = ref(false)

  // Per-connection state for the object browser tree
  const connectionStates = ref<Map<number, ConnectionState>>(new Map())

  // 正在飞行的库列表请求，按连接去重。不用 ref：纯粹的并发协调，不需要响应式。
  const databasesInflight = new Map<number, Promise<string[]>>()
  const tablesInflight = new Map<string, Promise<string[]>>()
  const metadataGeneration = new Map<number, number>()

  // Getters
  const dataSourceList = computed(() => dataSources.value)
  const current = computed(() => currentDataSource.value)

  // -- ConnectionState helpers --
  function getConnectionState(connId: number): ConnectionState {
    let state = connectionStates.value.get(connId)
    if (!state) {
      state = { status: 'unknown', databases: [], schemasMap: {}, tablesErrors: {}, tablesLoading: {}, tablesMap: {}, viewsMap: {}, functionsMap: {}, proceduresMap: {}, triggersMap: {}, objectsMap: {}, strategyLoaded: false, databasesLoaded: false, loading: false }
      connectionStates.value.set(connId, state)
    }
    return state
  }

  function setConnectionStatus(connId: number, status: ConnectionState['status']) {
    getConnectionState(connId).status = status
  }

  /** 从 axios / Result 错误里抽出人能看懂的一句话 */
  function describeError(e: unknown): string {
    const anyErr = e as any
    return (
      anyErr?.response?.data?.message ||
      anyErr?.message ||
      String(e || '未知错误')
    )
  }

  /** 取出并清空某个连接的最近错误，供调用方弹一次提示 */
  function takeConnectionError(connId: number): string | undefined {
    const state = getConnectionState(connId)
    const err = state.lastError
    state.lastError = undefined
    return err
  }

  function normalizeDbType(dbType?: string): string {
    return String(dbType || '').trim().toUpperCase().replace(/[\s_-]+/g, '')
  }

  function isNoSqlDataSource(ds?: DataSource): boolean {
    return ['MONGODB', 'MONGODBNATIVE', 'REDIS', 'KAFKA', 'ELASTICSEARCH'].includes(normalizeDbType(ds?.dbType))
  }

  async function loadDatabasesForConnection(connId: number): Promise<string[]> {
    const state = getConnectionState(connId)
    if (state.databasesLoaded) return state.databases
    const dataSource = dataSources.value.find(x => x.id === connId)
    if (!dataSource) return []
    if (isNoSqlDataSource(dataSource)) {
      const fallback = dataSource?.databaseName
      const dbs = fallback ? [fallback] : []
      state.databases = dbs
      state.databasesLoaded = true
      state.status = 'unknown'
      state.loading = false
      return dbs
    }
    const fallback = dataSource?.databaseName
    // 已有请求在飞时必须等同一个 Promise，不能提前返回 state.databases（那时里面只有
    // fallback 这个乐观占位）。el-tree 的懒加载 resolve() 只会调用一次：一旦某个并发调用
    // 拿到占位值，那棵子树就被永久钉死。Oracle 尤其致命——fallback 是 SID（XE），
    // 而库节点应该是 schema 列表（MAGIC_TEST…），SID 永远不在其中，用户只能手动折叠重展开。
    // MySQL 看不出问题只是因为它的 fallback 恰好是真实库名，把同一个竞态掩盖掉了。
    const inflight = databasesInflight.get(connId)
    if (inflight) return await inflight
    state.loading = true
    if (fallback && state.databases.length === 0) {
      state.databases = [fallback]
    }

    const loadFromMetadata = async () => {
      try {
        const list = await getDatabases(connId)
        const dbs = (Array.isArray(list) && list.length ? list : (fallback ? [fallback] : [])).filter(Boolean) as string[]
        state.databases = dbs
        state.databasesLoaded = true
        state.status = 'online'
        state.lastError = undefined
        return dbs
      } catch (e) {
        state.status = 'offline'
        state.databasesLoaded = true
        state.lastError = describeError(e)
        const dbs = fallback ? [fallback] : []
        state.databases = dbs
        return dbs
      } finally {
        state.loading = false
        databasesInflight.delete(connId)
      }
    }

    const task = loadFromMetadata()
    databasesInflight.set(connId, task)

    // ClickHouse 保持原有的「先返回占位、后台补齐」行为：它的库列表查询慢，
    // 阻塞展开会让树卡住。这里不 await，但 inflight 仍已登记，
    // 所以并发调用方会等到真实结果而不是拿到占位值。
    if (fallback && normalizeDbType(dataSource.dbType) === 'CLICKHOUSE') {
      void task
      return state.databases
    }

    return await task
  }

  async function loadStrategyForConnection(connId: number): Promise<ConnectionState['strategy']> {
    const state = getConnectionState(connId)
    if (state.strategyLoaded) return state.strategy
    try {
      const strategy = await getMetadataStrategy(connId)
      state.strategy = strategy
      state.strategyLoaded = true
      return strategy
    } catch (e) {
      // 不要把失败结果钉死成 CATALOG_ONLY：一次网络抖动会让 PG / SQLServer 树整个会话都缺 schema 层。
      // 用本地 dbType 兜底，并保持 strategyLoaded=false 以便下次重试。
      const fallback = getSchemaStrategy(dataSources.value.find(x => x.id === connId)?.dbType)
      state.strategy = fallback
      state.strategyLoaded = false
      state.lastError = describeError(e)
      return fallback
    }
  }

  async function loadSchemasForDatabase(connId: number, dbName: string): Promise<string[]> {
    const state = getConnectionState(connId)
    if (state.schemasMap[dbName]) return state.schemasMap[dbName]
    try {
      const list = await getSchemas(connId, dbName)
      const schemas = Array.isArray(list) ? list : []
      state.schemasMap = { ...state.schemasMap, [dbName]: schemas }
      return schemas
    } catch (e) {
      state.lastError = describeError(e)
      state.status = 'offline'
      state.schemasMap = { ...state.schemasMap, [dbName]: [] }
      return []
    }
  }

  function buildTablesKey(dbName: string, schemaName?: string): string {
    return schemaName ? `${dbName}/${schemaName}` : dbName
  }

  async function loadTablesForDatabase(connId: number, dbName: string, schemaName?: string): Promise<string[]> {
    const state = getConnectionState(connId)
    const key = buildTablesKey(dbName, schemaName)
    const requestKey = `${connId}:${key}`
    if (Object.prototype.hasOwnProperty.call(state.tablesMap, key)) return state.tablesMap[key]
    const existing = tablesInflight.get(requestKey)
    if (existing) return existing
    const generation = metadataGeneration.get(connId) || 0
    state.tablesLoading = { ...state.tablesLoading, [key]: true }
    const task = (async () => {
      try {
        const list = await getTables(connId, dbName, schemaName)
        const tables = Array.isArray(list) ? list : []
        if ((metadataGeneration.get(connId) || 0) === generation) {
          state.tablesMap = { ...state.tablesMap, [key]: tables }
          const errors = { ...state.tablesErrors }
          delete errors[key]
          state.tablesErrors = errors
          state.status = 'online'
        }
        return tables
      } catch (e) {
        const message = describeError(e)
        if ((metadataGeneration.get(connId) || 0) === generation) {
          state.lastError = message
          state.status = 'offline'
          state.tablesErrors = { ...state.tablesErrors, [key]: message }
        }
        return []
      } finally {
        if ((metadataGeneration.get(connId) || 0) === generation) {
          const loading = { ...state.tablesLoading }
          delete loading[key]
          state.tablesLoading = loading
        }
        if ((metadataGeneration.get(connId) || 0) === generation) tablesInflight.delete(requestKey)
      }
    })()
    tablesInflight.set(requestKey, task)
    return task
  }

  async function loadViewsForDatabase(connId: number, dbName: string, schemaName?: string): Promise<string[]> {
    const state = getConnectionState(connId)
    const key = buildTablesKey(dbName, schemaName)
    if (state.viewsMap[key]) return state.viewsMap[key]
    try {
      const list = await getViews(connId, dbName, schemaName)
      const items = Array.isArray(list) ? list : []
      state.viewsMap = { ...state.viewsMap, [key]: items }
      return items
    } catch {
      state.viewsMap = { ...state.viewsMap, [key]: [] }
      return []
    }
  }

  async function loadFunctionsForDatabase(connId: number, dbName: string, schemaName?: string): Promise<string[]> {
    const state = getConnectionState(connId)
    const key = buildTablesKey(dbName, schemaName)
    if (state.functionsMap[key]) return state.functionsMap[key]
    try {
      const list = await getFunctions(connId, dbName, schemaName)
      const items = Array.isArray(list) ? list : []
      state.functionsMap = { ...state.functionsMap, [key]: items }
      return items
    } catch {
      state.functionsMap = { ...state.functionsMap, [key]: [] }
      return []
    }
  }

  async function loadProceduresForDatabase(connId: number, dbName: string, schemaName?: string): Promise<string[]> {
    const state = getConnectionState(connId)
    const key = buildTablesKey(dbName, schemaName)
    if (state.proceduresMap[key]) return state.proceduresMap[key]
    try {
      const list = await getProcedures(connId, dbName, schemaName)
      const items = Array.isArray(list) ? list : []
      state.proceduresMap = { ...state.proceduresMap, [key]: items }
      return items
    } catch {
      state.proceduresMap = { ...state.proceduresMap, [key]: [] }
      return []
    }
  }

  async function loadTriggersForDatabase(connId: number, dbName: string, schemaName?: string): Promise<string[]> {
    const state = getConnectionState(connId)
    const key = buildTablesKey(dbName, schemaName)
    if (state.triggersMap[key]) return state.triggersMap[key]
    try {
      const list = await getTriggers(connId, dbName, schemaName)
      const items = Array.isArray(list) ? list : []
      state.triggersMap = { ...state.triggersMap, [key]: items }
      return items
    } catch {
      state.triggersMap = { ...state.triggersMap, [key]: [] }
      return []
    }
  }

  /** 强类型程序对象缓存 key：库/schema + 对象种类 */
  function buildObjectsKey(dbName: string, schemaName?: string, objectKind?: string): string {
    return `${buildTablesKey(dbName, schemaName)}#${objectKind || 'all'}`
  }

  /**
   * 加载强类型程序对象（procedure / function / package / package_body）。
   * 与旧的 functionsMap / proceduresMap 并存，不替换任何既有加载器。
   * 失败时缓存空列表并返回空列表，不抛出未处理 Promise；调用方可用 refreshConnection 重试。
   */
  async function loadObjectsForDatabase(
    connId: number,
    dbName: string,
    schemaName?: string,
    objectKind?: string,
  ): Promise<DbObjectInfo[]> {
    const state = getConnectionState(connId)
    const key = buildObjectsKey(dbName, schemaName, objectKind)
    if (state.objectsMap[key]) return state.objectsMap[key]
    try {
      const list = await getDbObjects(connId, dbName, schemaName, objectKind)
      const items = Array.isArray(list) ? list : []
      state.objectsMap = { ...state.objectsMap, [key]: items }
      return items
    } catch (e) {
      // 失败不写缓存：保留可重试状态，下一次展开会重新请求
      state.lastError = describeError(e)
      return []
    }
  }

  async function refreshConnection(connId: number) {
    const state = getConnectionState(connId)
    // 丢弃在飞请求的复用资格：刷新的语义就是"不要旧结果"，
    // 否则刷新会拿到刚被清空前那次请求的返回值。
    databasesInflight.delete(connId)
    metadataGeneration.set(connId, (metadataGeneration.get(connId) || 0) + 1)
    for (const requestKey of tablesInflight.keys()) if (requestKey.startsWith(`${connId}:`)) tablesInflight.delete(requestKey)
    state.loading = false
    state.databasesLoaded = false
    state.strategyLoaded = false
    state.databases = []
    state.schemasMap = {}
    state.tablesMap = {}
    state.tablesLoading = {}
    state.tablesErrors = {}
    state.viewsMap = {}
    state.functionsMap = {}
    state.proceduresMap = {}
    state.triggersMap = {}
    state.objectsMap = {}
    await loadDatabasesForConnection(connId)
  }

  function removeConnectionState(connId: number) {
    metadataGeneration.set(connId, (metadataGeneration.get(connId) || 0) + 1)
    databasesInflight.delete(connId)
    for (const requestKey of tablesInflight.keys()) if (requestKey.startsWith(`${connId}:`)) tablesInflight.delete(requestKey)
    connectionStates.value.delete(connId)
  }

  // Actions
  async function fetchDataSources() {
    loading.value = true
    try {
      const res = await datasourceApi.getDataSourceList()
      dataSources.value = res
      return res
    } finally {
      loading.value = false
    }
  }

  function setCurrent(dataSource: DataSource | null) {
    currentDataSource.value = dataSource
  }

  async function create(data: DataSource) {
    const res = await datasourceApi.createDataSource(data)
    await fetchDataSources()
    return res
  }

  async function update(id: number, data: DataSource) {
    const res = await datasourceApi.updateDataSource(id, data)
    await fetchDataSources()
    return res
  }

  async function duplicate(id: number) {
    const res = await datasourceApi.duplicateDataSource(id)
    await fetchDataSources()
    return res
  }

  async function testMany(ids: number[]) {
    return await datasourceApi.batchTestDataSources(ids)
  }

  async function moveMany(ids: number[], folderPath: string | null) {
    const res = await datasourceApi.batchMoveDataSources(ids, folderPath)
    await fetchDataSources()
    return res
  }

  async function removeMany(ids: number[]) {
    const res = await datasourceApi.batchDeleteDataSources(ids)
    const removedIds = new Set(res.items.filter(item => item.success).map(item => item.id))
    if (currentDataSource.value?.id !== undefined && removedIds.has(currentDataSource.value.id)) {
      currentDataSource.value = null
    }
    removedIds.forEach(removeConnectionState)
    await fetchDataSources()
    return res
  }

  async function importBatch(data: BatchImportRequest) {
    const res = await datasourceApi.importBatchConnections(data)
    await fetchDataSources()
    return res
  }

  async function remove(id: number) {
    await datasourceApi.deleteDataSource(id)
    if (currentDataSource.value?.id === id) {
      currentDataSource.value = null
    }
    removeConnectionState(id)
    await fetchDataSources()
  }

  return {
    dataSources,
    currentDataSource,
    loading,
    dataSourceList,
    current,
    connectionStates,
    fetchDataSources,
    setCurrent,
    create,
    update,
    duplicate,
    testMany,
    moveMany,
    removeMany,
    importBatch,
    remove,
    getConnectionState,
    takeConnectionError,
    loadDatabasesForConnection,
    loadSchemasForDatabase,
    loadTablesForDatabase,
    loadViewsForDatabase,
    loadFunctionsForDatabase,
    loadProceduresForDatabase,
    loadTriggersForDatabase,
    loadObjectsForDatabase,
    buildObjectsKey,
    loadStrategyForConnection,
    refreshConnection,
    setConnectionStatus,
    removeConnectionState
  }
})
