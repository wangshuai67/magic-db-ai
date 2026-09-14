/**
 * 工作台对象树右键菜单全量回归。
 *
 * 覆盖 WorkbenchView 的 ctxMenuItems（菜单构造）与 runCtx（动作分发）两条链路：
 * 对每种节点类型（conn / database / schema / folder / table / view / function /
 * procedure / package / trigger / query / meta / Redis / Kafka）验证
 *   1) 菜单项按能力矩阵正确出现或被过滤；
 *   2) 点击后真正落到预期副作用（executeSql 语句、createTab 载荷、
 *      router 跳转、剪贴板内容、对话框可见性、API 入参）。
 *
 * 与 connection-disconnect-edit.spec.ts 共用同一套挂载 harness，
 * 但那份只覆盖「断开连接 / 编辑连接 / 触发器启停」，本份补齐其余全部菜单项。
 */
import { readFileSync } from 'node:fs'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, reactive, ref } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import WorkbenchView from '../../views/WorkbenchView.vue'

const hoisted = vi.hoisted(() => ({
  routerPushMock: vi.fn(),
  removeConnectionStateMock: vi.fn(),
  refreshConnectionMock: vi.fn(),
  evictMetadataCacheMock: vi.fn(),
  executeSqlMock: vi.fn(),
  // 走 runSql 的 SELECT 会命中只读分页接口，不是 executeSql
  executeSelectMock: vi.fn(),
  createDatabaseMock: vi.fn(),
  renameObjectMock: vi.fn(),
  getTriggerTableMock: vi.fn(),
  getTableDetailMock: vi.fn(),
  getTablesMock: vi.fn(),
  exportDatabaseDdlMock: vi.fn(),
  redisExecuteMock: vi.fn(),
  mongoExecuteMock: vi.fn(),
  kafkaCreateTopicMock: vi.fn(),
  kafkaDeleteTopicMock: vi.fn(),
  kafkaSendMessageMock: vi.fn(),
  requestToolLaunchMock: vi.fn(),
  deleteSavedQueryMock: vi.fn(),
  createSavedQueryMock: vi.fn(),
  updateSavedQueryMock: vi.fn(),
  listSavedQueriesMock: vi.fn(),
  restoreLocalSqlRootsMock: vi.fn().mockResolvedValue([]),
  scanLocalSqlRootMock: vi.fn(),
  selectLocalSqlDirectoryMock: vi.fn(),
  readLocalSqlPreviewMock: vi.fn(),
  readLocalSqlForOpenMock: vi.fn(),
  writeLocalSqlFileMock: vi.fn(),
  persistLocalSqlRootsMock: vi.fn(),
  clipboardWriteMock: vi.fn(),
  exportCsvMock: vi.fn(),
  /** useResultExport 收到的 ref，断言导出器实际看到的列/行 */
  exportRefs: {} as { resultState?: any, filteredRows?: any, dbType?: any },
  updateTabResultUiMock: vi.fn(),
  exportJsonMock: vi.fn(),
  exportExcelMock: vi.fn(),
  exportInsertMock: vi.fn(),
  createTabMock: vi.fn(),
  switchTabMock: vi.fn(),
  updateTabSqlMock: vi.fn(),
  markTabSavedMock: vi.fn(),
  setSavedQueryIdMock: vi.fn(),
  persistToLocalStorageMock: vi.fn(),
  createEditorMock: vi.fn(),
  editorKeyDownHandler: null as ((event: any) => void) | null,
  updateKeyChildrenMock: vi.fn(),
  setBrowserContextMock: vi.fn(),
  loadDatabasesForConnectionMock: vi.fn().mockResolvedValue([]),
  loadTablesForDatabaseMock: vi.fn().mockResolvedValue([]),
  loadStrategyForConnectionMock: vi.fn().mockResolvedValue('CATALOG_ONLY'),
  loadSchemasForDatabaseMock: vi.fn().mockResolvedValue([]),
  databaseCapabilitiesStore: {
    hasSnapshot: false,
    supports: vi.fn((_dbType?: string, _feature?: string) => true),
    unsupportedReason: vi.fn((_dbType?: string, _feature?: string) => null),
  },
}))

const dataSourceList = reactive<any[]>([
  { id: 1, name: 'mysql-main', dbType: 'MYSQL', host: 'db.internal', port: 3306 },
  { id: 2, name: 'cache-redis', dbType: 'REDIS', host: 'redis.internal', port: 6379 },
  { id: 3, name: 'events-kafka', dbType: 'KAFKA', host: 'kafka.internal', port: 9092, properties: JSON.stringify({ bootstrapServers: 'kafka.internal:9092' }) },
  { id: 4, name: 'oracle-hr', dbType: 'ORACLE', host: 'ora.internal', port: 1521 },
  { id: 5, name: 'mongo-app', dbType: 'MONGODB', host: 'mongo.internal', port: 27017 },
  { id: 6, name: 'pg-analytics', dbType: 'POSTGRESQL', host: 'pg.internal', port: 5432 },
  { id: 7, name: 'mssql-sales', dbType: 'SQLSERVER', host: 'mssql.internal', port: 1433 },
  { id: 8, name: 'iotdb-factory', dbType: 'Apache IoTDB', host: 'iotdb.internal', port: 6667 },
])

const treeNodesMap: Record<string, any> = {}
const extraTreeNodes: any[] = []
/** createTab 收到的载荷，按调用顺序记录，供断言 tab 创建行为 */
const createdTabs: any[] = []

function resetTreeNodesMap() {
  for (const key of Object.keys(treeNodesMap)) delete treeNodesMap[key]
  extraTreeNodes.length = 0
  createdTabs.length = 0
  for (const id of [1, 2, 3, 4, 5, 6, 7, 8]) {
    treeNodesMap[`conn-${id}`] = {
      loaded: true,
      loading: true,
      childNodes: [{ id: `db-${id}-placeholder` }],
      collapse: vi.fn(),
      expand: vi.fn(),
      data: {},
    }
  }
}

const activeTab = reactive<any>({
  id: 'tab-1',
  title: 'SQL 1',
  mode: 'query',
  sql: 'select 1',
  savedSql: 'select 1',
  connectionId: 1,
  database: 'demo',
  schemaName: 'public',
  modelUri: 'inmemory://tab-1',
  viewStateJson: null,
  running: false,
  lastExecution: null,
  resultState: { breadcrumb: '', kind: 'grid', columns: [], rows: [] },
  resultSets: [],
  activeResultSetIndex: 0,
  executionMessages: [],
  dataViewMode: 'grid',
  activeResultTab: 'data',
  resultSearch: '',
  resultPage: 1,
  resultPageSize: 100,
  resultSort: null,
  showDataTab: false,
  showTableListTab: false,
  createdAt: Date.now(),
})

/**
 * tabStore.tabs：默认只有 activeTab。用例想验「已有同名 tab 时复用而不是重建」
 * （data / meta / redis / kafka 分支都有这条判定）时，往里 push 目标 tab。
 */
const openTabs = reactive<any[]>([activeTab])
let treeRefreshBinding = { ctrlKey: false, shiftKey: false, altKey: true, key: 'F5' }

/**
 * 把 activeTab 换成目标 tab（createTab / switchTab 共用）。
 * 只保留目标 tab 自带的键，其余补成新 tab 的初始态，避免上一个 tab 的结果串到新 tab 上。
 */
function activateTab(target: any) {
  for (const key of Object.keys(activeTab)) {
    if (!(key in target)) delete (activeTab as any)[key]
  }
  Object.assign(activeTab, {
    resultState: { breadcrumb: '', kind: 'grid', columns: [], rows: [] },
    resultSets: [],
    activeResultSetIndex: 0,
    executionMessages: [],
    dataViewMode: 'grid',
    activeResultTab: 'data',
    running: false,
    ...target,
  })
}

const workbenchStore = reactive({
  running: false,
  activeConnection: { id: 1, name: 'mysql-main', dbType: 'MYSQL' },
  activeDatabase: 'demo',
  activeSchema: undefined as string | undefined,
  lastExecution: null,
  currentRunningLog: null,
  browserContext: null,
  // 真实 store 在切换成功时返回 true；use-db / set-active 据此决定弹成功还是警告
  activateExecutionContext: vi.fn(() => true),
  syncExecutionContext: vi.fn(),
  syncFromTabStore: vi.fn(),
  setBrowserContext: hoisted.setBrowserContextMock,
  // runRedisCommand / runMongoCommand 等真实执行链路会用到
  clearExecution: vi.fn(),
  setRunningLog: vi.fn(),
  recordExecution: vi.fn(),
})

/** 编辑器内容，insertToEditor 经 executeEdits 追加，供 gen-select/insert/update 断言 */
let editorText = 'select 1'

function makeEditor() {
  return {
    getValue: vi.fn(() => editorText),
    setValue: vi.fn((value: string) => { editorText = value }),
    // insertToEditor 非替换模式走 executeEdits：把插入文本落到 editorText
    executeEdits: vi.fn((_src: string, edits: any[]) => {
      for (const edit of edits) editorText = String(edit.text ?? '')
      return true
    }),
    focus: vi.fn(),
    // 切 tab / syncEditorToActiveTab 走 setModel，编辑器内容随之变成该 model 的文本，
    // 不模拟这一步就看不到「模板真的写进编辑器」这件事
    setModel: vi.fn((model: any) => {
      if (model && typeof model.__sql === 'string') editorText = model.__sql
    }),
    restoreViewState: vi.fn(),
    revealLineInCenter: vi.fn(),
    onDidChangeModelContent: vi.fn(() => ({ dispose: vi.fn() })),
    onDidChangeModel: vi.fn(() => ({ dispose: vi.fn() })),
    onDidChangeCursorSelection: vi.fn(() => ({ dispose: vi.fn() })),
    onKeyDown: vi.fn((handler: (event: any) => void) => {
      hoisted.editorKeyDownHandler = handler
      return { dispose: vi.fn() }
    }),
    addCommand: vi.fn(),
    addAction: vi.fn(),
    createDecorationsCollection: vi.fn(() => ({ set: vi.fn(), clear: vi.fn() })),
    addContentWidget: vi.fn(),
    layoutContentWidget: vi.fn(),
    removeContentWidget: vi.fn(),
    updateOptions: vi.fn(),
    getModel: vi.fn(() => ({
      getValue: vi.fn(() => editorText),
      getValueInRange: vi.fn(() => editorText),
      getOffsetAt: vi.fn(() => 0),
      getLineMaxColumn: vi.fn(() => 20),
      getVersionId: vi.fn(() => 1),
    })),
    getSelection: vi.fn(() => ({ isEmpty: () => true, startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 1 })),
    getPosition: vi.fn(() => ({ lineNumber: 1, column: 1 })),
    getLayoutInfo: vi.fn(() => ({ width: 800, height: 400 })),
    layout: vi.fn(),
    saveViewState: vi.fn(() => ({})),
    dispose: vi.fn(),
  }
}

vi.mock('vue-router', () => ({
  useRoute: () => ({ path: '/workspace', query: {} }),
  useRouter: () => ({ push: hoisted.routerPushMock, replace: vi.fn() }),
}))

vi.mock('monaco-editor', () => ({
  KeyMod: { CtrlCmd: 2048, Shift: 1024, Alt: 512 },
  KeyCode: {
    Enter: 3, KeyS: 49, KeyF: 36, KeyD: 33, KeyK: 41,
    KeyE: 35, KeyO: 45, KeyR: 48, F5: 63, Slash: 85, Space: 10,
  },
  Range: vi.fn(function (startLineNumber: number, startColumn: number, endLineNumber: number, endColumn: number) {
    return { startLineNumber, startColumn, endLineNumber, endColumn }
  }),
  MarkerSeverity: { Hint: 1, Info: 2, Warning: 4, Error: 8 },
  editor: {
    create: hoisted.createEditorMock,
    setTheme: vi.fn(),
    defineTheme: vi.fn(),
    setModelMarkers: vi.fn(),
    // openRedisConsole / openRedisCommandResult 会把模型语言切成 plaintext
    setModelLanguage: vi.fn(),
    InjectedTextCursorStops: { None: 3 },
  },
  languages: {
    registerCompletionItemProvider: vi.fn(() => ({ dispose: vi.fn() })),
    registerInlineCompletionsProvider: vi.fn(() => ({ dispose: vi.fn() })),
    CompletionItemKind: { Keyword: 1, Function: 2, Field: 3, Snippet: 4 },
    CompletionItemInsertTextRule: { InsertAsSnippet: 4 },
  },
  Uri: { parse: (value: string) => value },
}))

vi.mock('../../composables/useAiSession', () => ({
  useAiSession: () => ({
    sessions: ref([]),
    currentSessionId: ref<string | null>(null),
    messages: ref<any[]>([]),
    newSession: vi.fn(() => ({ id: 'new-session' })),
    loadSession: vi.fn(),
    deleteSession: vi.fn(),
    syncCurrentSession: vi.fn(),
    exportSession: vi.fn(() => '{}'),
  }),
}))

vi.mock('../../composables/useAiInlineCompletion', () => ({
  inlineCompletionEnabled: ref(true),
  registerAiInlineCompletionProvider: vi.fn(() => ({ dispose: vi.fn() })),
  setInlineCompletionEnabled: vi.fn(),
}))

vi.mock('../../api/ai', () => ({
  generateSql: vi.fn(),
  generateSqlStream: vi.fn(),
  explainSqlStream: vi.fn(),
  fixSql: vi.fn(),
  optimizeSql: vi.fn(),
  designTable: vi.fn(),
  executeWithSnapshot: vi.fn(),
}))

vi.mock('../../stores/workbench', () => ({ useWorkbenchStore: () => workbenchStore }))

vi.mock('../../stores/databaseCapabilities', () => ({
  useDatabaseCapabilitiesStore: () => hoisted.databaseCapabilitiesStore,
}))

vi.mock('../../stores/tabs', () => ({
  useTabStore: () => ({
    tabs: openTabs,
    // switchTab 之后 activeTab.id 会变，activeTabId 必须跟着变（runSql 用它定位 tab）
    get activeTabId() { return activeTab.id },
    activeTab,
    hasDirtyTabs: false,
    // 返回带唯一 id / modelUri 的新对象，并记录载荷供断言
    createTab: hoisted.createTabMock,
    switchTab: hoisted.switchTabMock,
    updateTabSql: hoisted.updateTabSqlMock,
    // 必须真的落到 activeTab.resultState：filteredResultRows / 复制为 CSV 等都从这里派生
    updateTabResult: vi.fn((_id: string, result: any, sets?: any[]) => {
      activeTab.resultState = result
      activeTab.resultSets = sets ?? [result]
    }),
    updateTabResultUi: hoisted.updateTabResultUiMock,
    updateTabConnection: vi.fn(),
    setTabRunning: vi.fn(),
    setMaxResultRuns: vi.fn(),
    // 这些用例不测结果标签，beginResultRun 返回 undefined 表示没建归档，视图按 run?.id 兜底
    beginResultRun: vi.fn(),
    finishResultRun: vi.fn(),
    setTabLastExecution: vi.fn(),
    setActiveResultSetIndex: vi.fn(),
    renameTab: vi.fn(),
    markTabSaved: hoisted.markTabSavedMock,
    setSavedQueryId: hoisted.setSavedQueryIdMock,
    persistToLocalStorage: hoisted.persistToLocalStorageMock,
    isTabDirty: vi.fn((tabId: string) => tabId === activeTab.id && activeTab.sql !== activeTab.savedSql),
    removeTab: vi.fn(),
    removeOtherTabs: vi.fn(),
    removeRightTabs: vi.fn(),
    removeAllTabs: vi.fn(),
    saveViewState: vi.fn(),
  }),
}))

vi.mock('../../stores/shortcuts', () => ({
  useShortcutStore: () => ({
    effectiveBindings: {},
    // initSqlEditor 里 addAction 会读 definitions.find(...)，缺这个字段会抛未捕获错误
    definitions: [],
    getBinding: vi.fn((id: string) => {
      const bindings: Record<string, any> = {
        'sql.runCurrent': { ctrlKey: true, shiftKey: false, altKey: false, key: 'Enter' },
        'sql.runAll': { ctrlKey: true, shiftKey: true, altKey: false, key: 'Enter' },
        'sql.runAllF5': { ctrlKey: false, shiftKey: false, altKey: false, key: 'F5' },
        'workbench.refreshTree': treeRefreshBinding,
      }
      return bindings[id] ?? { ctrlKey: false, shiftKey: false, altKey: false, key: '' }
    }),
    eventToBinding: (event: KeyboardEvent) => ({ key: event.key, ctrlKey: event.ctrlKey || event.metaKey, shiftKey: event.shiftKey, altKey: event.altKey }),
    bindingLabel: vi.fn((binding: any) => (binding?.key ? `Ctrl+${binding.key}` : '')),
  }),
}))

vi.mock('../../stores/datasource', () => ({
  useDataSourceStore: () => ({
    dataSourceList,
    dataSources: dataSourceList,
    getConnectionState: vi.fn(() => ({
      status: 'online',
      tablesMap: { demo: ['orders', 'users'], 'analytics/public': ['public_orders'], 'analytics/audit': ['audit_events', 'audit_users'] },
      viewsMap: {
        demo: ['v_orders', 'v_customers'],
        'analytics/public': ['v_orders', 'v_daily_revenue'],
      },
      objectsMap: {},
      functionsMap: {},
      proceduresMap: {},
      triggersMap: {},
    })),
    buildObjectsKey: vi.fn((database: string, schema: string | undefined, kind: string) =>
      `${database}/${schema || ''}/${kind}`
    ),
    loadDatabasesForConnection: hoisted.loadDatabasesForConnectionMock,
    loadTablesForDatabase: hoisted.loadTablesForDatabaseMock,
    // 切到 PostgreSQL / Oracle 这类需要 schema 的连接时，WorkbenchView 的 immediate watch
    // 会走这两个方法（WorkbenchView.vue:2345-2346），缺了会抛未捕获的 rejection
    loadStrategyForConnection: hoisted.loadStrategyForConnectionMock,
    loadSchemasForDatabase: hoisted.loadSchemasForDatabaseMock,
    list: vi.fn().mockResolvedValue([]),
    fetchConnections: vi.fn().mockResolvedValue([]),
    fetchDataSources: vi.fn().mockResolvedValue([]),
    removeConnectionState: hoisted.removeConnectionStateMock,
    refreshConnection: hoisted.refreshConnectionMock,
  }),
}))

vi.mock('../../stores/ui', () => ({
  useUiStore: () => reactive({
    theme: 'light',
    fontSize: 13,
    aiDefaultProvider: 'gpt-4.1',
    aiStreaming: true,
    aiShowCost: true,
    aiTemperature: 0.3,
  }),
}))

vi.mock('../../stores/session', () => ({ useSessionStore: () => ({}) }))

vi.mock('../../stores/connections', () => ({
  useConnectionsStore: () => ({
    connections: dataSourceList,
    favorites: new Set<number>(),
    recent: [] as number[],
    load: vi.fn().mockResolvedValue(undefined),
  }),
}))

vi.mock('../../utils/sqlModelManager', () => ({
  // model 上带 __sql，配合 editor.setModel 让「切到新 tab」能反映到 editorText
  getOrCreateModel: vi.fn((_uri: string, sql = '') => ({ __sql: sql })),
  disposeModel: vi.fn(),
  disposeAllModels: vi.fn(),
}))

vi.mock('../../api/sql', () => ({
  executeSql: hoisted.executeSqlMock,
  executeSelect: hoisted.executeSelectMock,
  queryResultPage: vi.fn(),
  countResultRows: vi.fn(),
  countSqlRows: vi.fn().mockResolvedValue({
    success: true, totalRows: 0, totalState: 'exact', status: 'success',
  }),
  cancelSqlExecution: vi.fn().mockResolvedValue({ status: 'cancelled', found: true }),
}))

vi.mock('../../api/metadata', () => ({
  getTableDetail: hoisted.getTableDetailMock,
  getTables: hoisted.getTablesMock,
  getViews: vi.fn().mockResolvedValue([]),
  getTriggers: vi.fn().mockResolvedValue([]),
  getDbObjects: vi.fn().mockResolvedValue([]),
  exportDatabaseDdl: hoisted.exportDatabaseDdlMock,
  getSchemaHint: vi.fn().mockResolvedValue({ tables: [], columns: {}, columnDetails: {} }),
  getSchemaContextForSql: vi.fn().mockResolvedValue({ tables: [], columns: {}, columnDetails: {} }),
  getPackageMembers: vi.fn().mockResolvedValue([]),
  createDatabase: hoisted.createDatabaseMock,
  renameObject: hoisted.renameObjectMock,
  evictMetadataCache: hoisted.evictMetadataCacheMock,
  getTriggerTable: hoisted.getTriggerTableMock,
}))

vi.mock('../../api/nosql', () => ({
  mongoExecute: hoisted.mongoExecuteMock,
  redisGetKeyDetail: vi.fn(),
  redisExecute: hoisted.redisExecuteMock,
  redisScanKeys: vi.fn().mockResolvedValue({ keys: [], cursor: '0' }),
}))

vi.mock('../../modules/kafka/api', () => ({
  kafkaCreateTopic: hoisted.kafkaCreateTopicMock,
  kafkaDeleteTopic: hoisted.kafkaDeleteTopicMock,
  kafkaSendMessage: hoisted.kafkaSendMessageMock,
}))

vi.mock('../../tool-center/events', () => ({
  TOOL_LAUNCH_EVENT: 'magicdb:launch-tool',
  requestToolLaunch: hoisted.requestToolLaunchMock,
}))

// 类型判断保持真实语义（Redis/Mongo/Kafka 节点必须走进各自菜单分支），仅加载类函数置空
vi.mock('../../composables/useWorkbenchNoSqlTree', () => {
  const upper = (t?: string) => String(t || '').trim().toUpperCase().replace(/[\s_-]+/g, '')
  return {
    isNoSqlDbType: (t?: string) => ['REDIS', 'MONGODB', 'MONGO'].includes(upper(t)),
    isRedisDbType: (t?: string) => upper(t) === 'REDIS',
    isMongoDbType: (t?: string) => ['MONGODB', 'MONGO'].includes(upper(t)),
    loadMongoConnectionNode: vi.fn(),
    loadMongoDatabaseNode: vi.fn(),
    loadMongoChildNode: vi.fn(),
    loadRedisConnectionNode: vi.fn(),
    loadRedisDatabaseNode: vi.fn(),
    loadRedisChildNode: vi.fn(),
    REDIS_TYPE_FOLDERS: [],
    REDIS_SCAN_BATCH: 100,
  }
})

vi.mock('../../modules/kafka/useKafkaTree', () => {
  const upper = (t?: string) => String(t || '').trim().toUpperCase().replace(/[\s_-]+/g, '')
  return {
    isKafkaDbType: (t?: string) => upper(t) === 'KAFKA',
    loadKafkaChildNode: vi.fn(),
    loadKafkaConnectionNode: vi.fn(),
  }
})

vi.mock('../../api/saved-queries', () => ({
  listSavedQueries: hoisted.listSavedQueriesMock,
  createSavedQuery: hoisted.createSavedQueryMock,
  updateSavedQuery: hoisted.updateSavedQueryMock,
  deleteSavedQuery: hoisted.deleteSavedQueryMock,
}))

vi.mock('../../utils/localSqlFiles', () => ({
  persistLocalSqlRoots: hoisted.persistLocalSqlRootsMock,
  readLocalSqlForOpen: hoisted.readLocalSqlForOpenMock,
  readLocalSqlPreview: hoisted.readLocalSqlPreviewMock,
  restoreLocalSqlRoots: hoisted.restoreLocalSqlRootsMock,
  scanLocalSqlRoot: hoisted.scanLocalSqlRootMock,
  selectLocalSqlDirectory: hoisted.selectLocalSqlDirectoryMock,
  writeLocalSqlFile: hoisted.writeLocalSqlFileMock,
}))

vi.mock('../../api/plugins', () => ({
  listInstalledPluginTools: vi.fn().mockResolvedValue([]),
}))

vi.mock('../../utils/resultExport', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../utils/resultExport')>()
  return {
    ...actual,
    // 记下真实传进来的 resultState / filteredRows ref，用于断言「导出器看到的数据」
    useResultExport: (resultState: any, filteredRows: any, dbType: any) => {
      hoisted.exportRefs.resultState = resultState
      hoisted.exportRefs.filteredRows = filteredRows
      hoisted.exportRefs.dbType = dbType
      // build* 用真实 builder：复制为 CSV/JSON/INSERT SQL 的剪贴板文本要做内容级断言，
      // mock 掉等于没测；落盘的 export* 仍 stub，避免触发文件保存。
      const real = actual.useResultExport(resultState, filteredRows, dbType)
      return {
        ...real,
        exportCsv: hoisted.exportCsvMock,
        exportJson: hoisted.exportJsonMock,
        exportExcel: hoisted.exportExcelMock,
        exportXls: hoisted.exportExcelMock,
        exportInsert: hoisted.exportInsertMock,
        // buildUpdateForRow 依赖 dmlGenerator.generateUpdateSqlForRow，
        // 本文件把 dmlGenerator mock 掉了（缺该导出），保持 stub
        buildUpdateForRow: vi.fn(() => 'UPDATE t SET a=1 WHERE id=1;'),
      }
    },
  }
})

vi.mock('../../utils/sqlAnalysis', () => ({
  splitStatements: vi.fn((sql: string) => [sql]),
  analyzeBatch: vi.fn(() => ({ dangerous: false })),
  confirmDangerousSql: vi.fn().mockResolvedValue(true),
}))

vi.mock('../../utils/sqlFormatter', () => ({ smartFormatSql: (sql: string) => sql }))

vi.mock('../../utils/dmlGenerator', () => ({
  quoteId: vi.fn((value: string) => value),
  generateUpdateSqlsFromChanges: vi.fn(() => []),
  generateInsertSql: vi.fn(() => ''),
  generateDeleteSql: vi.fn(() => ''),
  injectVirtualPk: vi.fn((rows: any[]) => rows),
}))

vi.mock('../../utils/sqlLanguageHelper', () => ({ sqlLanguageForDbType: vi.fn(() => 'mysql') }))

vi.mock('../../composables/useVirtualKeySettings', () => ({
  getVirtualKey: vi.fn(),
  saveVirtualKey: vi.fn(),
}))

vi.mock('../../types/ai-context', () => ({
  buildAiContextSnapshot: vi.fn(() => ({
    dataSourceId: 1,
    dataSourceName: 'mysql-main',
    databaseName: 'demo',
    dbType: 'MYSQL',
    editorSql: 'select 1',
    summary: 'MYSQL / demo',
  })),
}))

const Passthrough = defineComponent({
  name: 'Passthrough',
  setup(_, { slots }) {
    return () => h('div', slots.default?.())
  },
})

const TabPaneStub = defineComponent({
  name: 'ElTabPane',
  setup(_, { slots }) {
    return () => h('div', [slots.label?.(), slots.default?.()])
  },
})

// 打开时才渲染默认插槽：工具类弹窗（服务器监控 / 备份 / 数据字典 / 数据生成器）
// 没有 title，只能靠内部组件是否被渲染来判断 visible 状态
const DialogStub = defineComponent({
  name: 'ElDialog',
  props: { modelValue: { type: Boolean, default: false }, title: { type: String, default: '' } },
  setup(props, { slots }) {
    return () => h('div', {
      class: 'el-dialog-stub',
      'data-open': props.modelValue ? 'true' : 'false',
      'data-title': props.title,
    }, props.modelValue ? slots.default?.() : [])
  },
})

// 渲染 data 里每个节点并走组件真实插槽模板，从而能用 contextmenu 事件驱动真实菜单
const ElTreeStub = defineComponent({
  name: 'ElTree',
  props: { data: { type: Array, default: () => [] } },
  setup(props, { slots, expose }) {
    expose({
      store: { nodesMap: treeNodesMap },
      filter: vi.fn(),
      getCurrentNode: () => extraTreeNodes[0],
      updateKeyChildren: hoisted.updateKeyChildrenMock,
    })
    return () => h('div', { class: 'el-tree-stub' },
      [...(props.data as any[]), ...extraTreeNodes].map(node =>
        h('div', { class: 'el-tree-node-stub', 'data-node-key': node.id }, [
          slots.default?.({ data: node, node: { data: node } }),
        ])))
  },
})

function mountWorkbench() {
  return mount(WorkbenchView, {
    global: {
      stubs: {
        DIcon: defineComponent({ name: 'DIcon', setup: () => () => h('span', { class: 'd-icon-stub' }) }),
        DbIcon: defineComponent({ name: 'DbIcon', props: ['dbType', 'size'], setup: () => () => h('i', { class: 'db-icon-stub' }) }),
        ElButton: defineComponent({
          name: 'ElButton',
          props: ['disabled'],
          emits: ['click'],
          setup(props, { slots, emit }) {
            return () => h('button', {
              class: 'el-button-stub',
              disabled: props.disabled,
              onClick: (event: MouseEvent) => emit('click', event),
            }, slots.default?.())
          },
        }),
        ElTooltip: Passthrough,
        ElDropdown: Passthrough,
        ElDropdownMenu: Passthrough,
        ElDropdownItem: Passthrough,
        ElIcon: Passthrough,
        ElTabs: Passthrough,
        ElTabPane: TabPaneStub,
        ElScrollbar: Passthrough,
        ElTree: ElTreeStub,
        ElDialog: DialogStub,
        ElDrawer: DialogStub,
        ElForm: Passthrough,
        ElFormItem: Passthrough,
        ElInputNumber: true,
        ElSwitch: true,
        ElCheckbox: true,
        ElRadioGroup: Passthrough,
        ElRadioButton: true,
        ElProgress: true,
        ElTag: Passthrough,
        ElPopover: Passthrough,
        ElSegmented: true,
        ElBadge: Passthrough,
        ElEmpty: true,
        ElSkeleton: true,
        ElAlert: true,
        ElTree2: true,
        ElInput: true,
        ElSelect: true,
        ElOption: true,
        ElTable: true,
        ElTableColumn: true,
        ElPagination: true,
        AiUnifiedPanel: true,
        SavedQueriesPanel: true,
        SqlFilePreviewDialog: true,
        AiPromptBar: true,
        AiQuickResponseCard: true,
        OutputPanel: true,
        ImportWizard: true,
        DataSyncDialog: true,
        DataCompareDialog: true,
        DataTransferDialog: true,
        ErDiagram: true,
        SnippetInsertDialog: true,
        SnippetCreateDialog: true,
        RoutineExecutionDialog: true,
        CellValueViewer: true,
        DataTab: true,
        MetaTab: true,
        DdlTab: true,
        DesignerTab: true,
        RedisKeyTab: true,
        RedisToolTab: true,
        KafkaClusterTab: true,
        KafkaTopicTab: true,
        KafkaConsumerGroupTab: true,
        Loading: true,
        MonacoSqlEditor: true,
        ServerMonitor: true,
        BackupRestore: true,
        DataDictionary: true,
        ErModeling: true,
        DataGenerator: true,
        DialogFullscreenHeader: true,
      },
    },
    attachTo: document.body,
  })
}

/* ========================= 测试辅助 ========================= */

async function openMenu(wrapper: VueWrapper, nodeLabel: string) {
  const row = wrapper.findAll('.tree-row').find(r => r.find('.tree-label').text() === nodeLabel)
  expect(row, `应渲染出节点「${nodeLabel}」的树行`).toBeTruthy()
  await row!.trigger('contextmenu', { clientX: 10, clientY: 10 })
  await nextTick()
  await nextTick()
  expect(document.body.querySelector('.wb-context-menu'), '右键后应弹出上下文菜单').toBeTruthy()
}

/** 顶层菜单项标签（不含子菜单项） */
function topLevelLabels(): string[] {
  const menu = document.body.querySelector('.wb-context-menu')
  if (!menu) return []
  return Array.from(menu.children)
    .filter(el => el.classList.contains('ctx-item'))
    .map(el => el.querySelector(':scope > .ctx-item-label')?.textContent?.trim() || '')
    .filter(Boolean)
}

/** 全部菜单项标签（含内联渲染的子菜单项） */
function allLabels(): string[] {
  return Array.from(document.body.querySelectorAll('.wb-context-menu .ctx-item-label'))
    .map(el => el.textContent?.trim() || '')
    .filter(Boolean)
}

function findItem(label: string): HTMLElement | null {
  const labels = Array.from(document.body.querySelectorAll('.wb-context-menu .ctx-item-label'))
  const hit = labels.find(el => el.textContent?.trim() === label)
  return (hit?.closest('.ctx-item') as HTMLElement) ?? null
}

async function clickItem(label: string) {
  const item = findItem(label)
  expect(item, `菜单中应存在「${label}」项`).toBeTruthy()
  item!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  await flushPromises()
  await nextTick()
  await flushPromises()
}

/** 右键指定节点并点击某菜单项 */
async function pick(wrapper: VueWrapper, nodeLabel: string, itemLabel: string) {
  await openMenu(wrapper, nodeLabel)
  await clickItem(itemLabel)
}

/**
 * 点编辑器工具栏上真实的「执行」按钮（`.sql-action-btn.sql-ico-run`，见 WorkbenchView 模板）。
 * WorkbenchView 没有 defineExpose，内部函数取不到；走按钮才是用户真实入口。
 * runFromEditor 不 await runSql，所以要多刷一轮微任务才能等到结果回填。
 */
async function clickRunButton(wrapper: VueWrapper) {
  const btn = wrapper.findAll('button').find(b => {
    const cls = b.element.getAttribute('class') || ''
    return cls.includes('sql-action-btn') && cls.includes('sql-ico-run') && !cls.includes('sql-ico-run-all')
  })
  expect(btn, '编辑器工具栏应有「执行」按钮').toBeTruthy()
  await btn!.trigger('click')
  await flushPromises()
  await nextTick()
  await flushPromises()
}

async function clickSaveButton(wrapper: VueWrapper) {
  const btn = wrapper.findAll('button').find(b =>
    (b.element.getAttribute('class') || '').includes('sql-ico-save')
  )
  expect(btn, '编辑器工具栏应有「保存」按钮').toBeTruthy()
  await btn!.trigger('click')
  await flushPromises()
  await nextTick()
}

/**
 * 从被 stub 的子组件往父组件抛事件。
 * 弹窗内部逻辑（参数收集、SQL 生成）不在本文件范围内，但「弹窗抛出 SQL 之后
 * WorkbenchView 怎么处理」属于右键流程的一部分，必须走完。
 */
async function emitFromStub(wrapper: VueWrapper, name: string, event: string, ...args: any[]) {
  const comp = wrapper.findComponent({ name })
  expect(comp.exists(), `应渲染出组件 ${name}`).toBe(true)
  comp.vm.$emit(event, ...args)
  await flushPromises()
  await nextTick()
  await flushPromises()
}

/** 读被 stub 组件收到的 prop（stub 只把字符串型 prop 落成 DOM 属性，对象型读不到） */
function stubProp(wrapper: VueWrapper, name: string, prop: string) {
  const comp = wrapper.findComponent({ name })
  return comp.exists() ? comp.props(prop as any) : undefined
}

/** 用 v-model:visible 的对话框组件（ErDiagram / DataSyncDialog / …）是否打开 */
function dialogVisible(wrapper: VueWrapper, name: string): boolean {
  return stubProp(wrapper, name, 'visible') === true
}

/** DialogStub 只在打开时渲染默认插槽：靠内部组件是否被渲染判断无 title 的工具弹窗 */
function toolDialogOpen(wrapper: VueWrapper, innerName: string): boolean {
  return wrapper.findComponent({ name: innerName }).exists()
}

/** 有 title 的 el-dialog（如「导出 Schema DDL」）直接读 DialogStub 落到 DOM 的 data-open */
function titledDialogOpen(title: string): boolean {
  const el = document.body.querySelector(`.el-dialog-stub[data-title="${title}"]`)
  return el?.getAttribute('data-open') === 'true'
}

/* ========================= 节点夹具 ========================= */

const nodes = {
  mysqlDatabase: {
    id: 'db-1-demo', name: 'demo', nodeKind: 'database', connId: 1, dbType: 'MYSQL', dbName: 'demo',
  },
  pgSchema: {
    id: 'schema-6-app-public', name: 'public', nodeKind: 'schema', connId: 6, dbType: 'POSTGRESQL',
    dbName: 'app', schemaName: 'public',
  },
  /**
   * 方言参数化用的 database 节点。关系型 `case 'database'` 里没有 dbType 分支
   * （只有 Redis / 非 Redis 两条），所以这些夹具不是为了验菜单标签差异，而是验
   * 处理器把 database / schema 槽位填对：
   *   - MySQL   = CATALOG_ONLY        → database 节点即最终作用域，schema 恒为 undefined
   *   - PG/MSSQL= CATALOG_THEN_SCHEMA → database 节点是**中间层**，schemaName 为空，
   *                                     不能把库名塞进 schema 槽（真实 bug 触发点）
   *   - Oracle  = SCHEMA_ONLY         → database 节点其实是 schema，但前端仍按 database
   *                                     节点处理，库名走 databaseName 槽由后端回落
   */
  pgDatabase: {
    id: 'db-6-analytics', name: 'analytics', nodeKind: 'database', connId: 6,
    dbType: 'POSTGRESQL', dbName: 'analytics',
  },
  oracleDatabase: {
    id: 'db-4-HR', name: 'HR', nodeKind: 'database', connId: 4, dbType: 'ORACLE', dbName: 'HR',
  },
  sqlServerDatabase: {
    id: 'db-7-sales', name: 'sales', nodeKind: 'database', connId: 7,
    dbType: 'SQLSERVER', dbName: 'sales',
  },
  sqlServerSchema: {
    id: 'schema-7-sales-dbo', name: 'dbo', nodeKind: 'schema', connId: 7, dbType: 'SQLSERVER',
    dbName: 'sales', schemaName: 'dbo',
  },
  oracleSchema: {
    id: 'schema-4-HR-HR', name: 'HR', nodeKind: 'schema', connId: 4, dbType: 'ORACLE',
    dbName: 'HR', schemaName: 'HR',
  },
  tablesFolder: {
    id: 'folder-1-demo-tables', name: '表', nodeKind: 'folder', folderKind: 'tables',
    connId: 1, dbType: 'MYSQL', dbName: 'demo',
  },
  viewsFolder: {
    id: 'folder-1-demo-views', name: '视图', nodeKind: 'folder', folderKind: 'views',
    connId: 1, dbType: 'MYSQL', dbName: 'demo',
  },
  functionsFolder: {
    id: 'folder-1-demo-functions', name: '函数', nodeKind: 'folder', folderKind: 'functions',
    connId: 1, dbType: 'MYSQL', dbName: 'demo',
  },
  proceduresFolder: {
    id: 'folder-1-demo-procedures', name: '存储过程', nodeKind: 'folder', folderKind: 'procedures',
    connId: 1, dbType: 'MYSQL', dbName: 'demo',
  },
  triggersFolder: {
    id: 'folder-1-demo-triggers', name: '触发器', nodeKind: 'folder', folderKind: 'triggers',
    connId: 1, dbType: 'MYSQL', dbName: 'demo',
  },
  queriesFolder: {
    id: 'folder-1-demo-queries', name: '查询', nodeKind: 'folder', folderKind: 'queries',
    connId: 1, dbType: 'MYSQL', dbName: 'demo',
  },
  clickhouseFunctionsFolder: {
    id: 'folder-8-ch-functions', name: '函数', nodeKind: 'folder', folderKind: 'functions',
    connId: 1, dbType: 'CLICKHOUSE', dbName: 'ch',
  },
  favoritesFolder: { id: 'favorites', name: '收藏', nodeKind: 'folder' },
  recentFolder: { id: 'recent', name: '最近', nodeKind: 'folder' },
  mysqlTable: {
    id: 'table-1-demo-orders', name: 'orders', nodeKind: 'table', connId: 1, dbType: 'MYSQL',
    dbName: 'demo', tableKey: 'orders', isLeaf: true,
  },
  iotdbDevice: {
    id: 'table-88-root-factory-line1-device1', name: 'line1.device1', nodeKind: 'table',
    connId: 88, dbType: 'Apache IoTDB', dbName: 'root.factory', tableKey: 'line1.device1', isLeaf: true,
  },
  mysqlView: {
    id: 'view-1-demo-v_orders', name: 'v_orders', nodeKind: 'dbObject', objectKind: 'view',
    connId: 1, dbType: 'MYSQL', dbName: 'demo', isLeaf: true,
  },
  mysqlFunction: {
    id: 'fn-1-demo-calc', name: 'calc_total', nodeKind: 'dbObject', objectKind: 'function',
    connId: 1, dbType: 'MYSQL', dbName: 'demo', isLeaf: true,
  },
  mysqlProcedure: {
    id: 'sp-1-demo-sync', name: 'sp_sync', nodeKind: 'dbObject', objectKind: 'procedure',
    connId: 1, dbType: 'MYSQL', dbName: 'demo', isLeaf: true,
  },
  mysqlTrigger: {
    id: 'trg-1-demo-bi', name: 'trg_orders_bi', nodeKind: 'dbObject', objectKind: 'trigger',
    connId: 1, dbType: 'MYSQL', dbName: 'demo', isLeaf: true,
  },
  pgTable: {
    // CATALOG_THEN_SCHEMA：节点同时带 dbName 与 schemaName，库必须是 analytics 而不是 public
    id: 'tbl-6-analytics-public-orders', name: 'orders', nodeKind: 'table',
    connId: 6, dbType: 'POSTGRESQL', dbName: 'analytics', schemaName: 'public',
    tableKey: 'orders', isLeaf: true,
  },
  // CATALOG_THEN_SCHEMA 的 dbObject 叶子节点：同时带 dbName 与 schemaName。
  // 这些 fixture 存在的意义是钉住「库名槽 = dbName，SQL 限定名 = schemaName」，
  // 二者不得互串（见 utils/dbSchemaStrategy.ts 的 qualifiedNameParts 契约）。
  pgView: {
    id: 'view-6-analytics-public-v_orders', name: 'v_orders', nodeKind: 'dbObject',
    objectKind: 'view', connId: 6, dbType: 'POSTGRESQL',
    dbName: 'analytics', schemaName: 'public', isLeaf: true,
  },
  pgFunction: {
    id: 'fn-6-analytics-public-calc', name: 'calc_total', nodeKind: 'dbObject',
    objectKind: 'function', connId: 6, dbType: 'POSTGRESQL',
    dbName: 'analytics', schemaName: 'public', isLeaf: true,
  },
  pgProcedure: {
    id: 'sp-6-analytics-public-sync', name: 'sp_sync', nodeKind: 'dbObject',
    objectKind: 'procedure', connId: 6, dbType: 'POSTGRESQL',
    dbName: 'analytics', schemaName: 'public', isLeaf: true,
  },
  pgTrigger: {
    id: 'trg-6-analytics-public-bi', name: 'trg_orders_bi', nodeKind: 'dbObject',
    objectKind: 'trigger', connId: 6, dbType: 'POSTGRESQL',
    dbName: 'analytics', schemaName: 'public', isLeaf: true,
  },
  sqlServerTable: {
    id: 'tbl-7-sales-dbo-orders', name: 'orders', nodeKind: 'table',
    connId: 7, dbType: 'SQLSERVER', dbName: 'sales', schemaName: 'dbo',
    tableKey: 'orders', isLeaf: true,
  },
  sqlServerView: {
    id: 'view-7-sales-dbo-v_sales', name: 'v_sales', nodeKind: 'dbObject',
    objectKind: 'view', connId: 7, dbType: 'SQLSERVER',
    dbName: 'sales', schemaName: 'dbo', isLeaf: true,
  },
  sqlServerFunction: {
    id: 'fn-7-sales-dbo-calc', name: 'calc_total', nodeKind: 'dbObject',
    objectKind: 'function', connId: 7, dbType: 'SQLSERVER',
    dbName: 'sales', schemaName: 'dbo', isLeaf: true,
  },
  sqlServerProcedure: {
    id: 'sp-7-sales-dbo-sync', name: 'sp_sync', nodeKind: 'dbObject',
    objectKind: 'procedure', connId: 7, dbType: 'SQLSERVER',
    dbName: 'sales', schemaName: 'dbo', isLeaf: true,
  },
  sqlServerTrigger: {
    id: 'trg-7-sales-dbo-bi', name: 'trg_sales_bi', nodeKind: 'dbObject',
    objectKind: 'trigger', connId: 7, dbType: 'SQLSERVER',
    dbName: 'sales', schemaName: 'dbo', isLeaf: true,
  },
  oraclePackage: {
    id: 'pkg-4-HR-ORDER_PKG-spec', name: '包规范', nodeKind: 'dbObject', objectKind: 'package',
    connId: 4, dbType: 'ORACLE', dbName: 'HR', schemaName: 'HR',
    objectInfo: { name: 'ORDER_PKG', objectType: 'package' }, isLeaf: true,
  },
  packageGroup: {
    id: 'pkggroup-4-HR-ORDER_PKG', name: 'ORDER_PKG', nodeKind: 'packageGroup',
    connId: 4, dbType: 'ORACLE', dbName: 'HR', schemaName: 'HR',
  },
  savedQuery: {
    id: 'query-1-demo-11', name: '日报查询', nodeKind: 'dbObject', objectKind: 'query',
    connId: 1, dbType: 'MYSQL', dbName: 'demo', isLeaf: true,
    queryId: '11', querySql: 'select count(*) from orders', queryUpdatedAt: '2026-07-30 10:00:00',
  },
  metaNode: {
    id: 'meta-1-demo-orders-col-id', name: 'id', nodeKind: 'meta', connId: 1, dbType: 'MYSQL',
    dbName: 'demo', parentTableKey: 'orders', isLeaf: true,
  },
  redisDb: {
    id: 'redis-2-db0', name: 'DB 0', nodeKind: 'database', connId: 2, dbType: 'REDIS', dbName: '0',
  },
  redisTypeFolder: {
    id: 'redis-2-db0-string', name: 'String', nodeKind: 'folder', connId: 2, dbType: 'REDIS', dbName: '0',
  },
  redisKey: {
    // 真实 Key 节点由 loadRedisChildNode 构造，name 和 tableKey 都是 key 本身
    // （useWorkbenchNoSqlTree.ts:243-253）；缺 tableKey 会让「打开 Key」落进兜底分支
    id: 'redis-2-db0-key-user:1', name: 'user:1', nodeKind: 'dbObject', objectKind: 'key',
    connId: 2, dbType: 'REDIS', dbName: '0', tableKey: 'user:1', isLeaf: true,
  },
  mongoDatabase: {
    id: 'db-5-app', name: 'app', nodeKind: 'database', connId: 5, dbType: 'MONGODB', dbName: 'app',
  },
  mongoCollection: {
    id: 'coll-5-app-users', name: 'users', nodeKind: 'table', connId: 5, dbType: 'MONGODB',
    dbName: 'app', tableKey: 'users', isLeaf: true,
  },
  kafkaTopicsFolder: {
    id: 'kafka-3-topics', name: 'Topics', nodeKind: 'folder', kafkaKind: 'topics',
    connId: 3, dbType: 'KAFKA',
  },
  kafkaTopic: {
    id: 'kafka-3-topic-orders', name: 'orders.v1', nodeKind: 'dbObject', objectKind: 'kafkaTopic',
    connId: 3, dbType: 'KAFKA', tableKey: 'orders.v1', isLeaf: true,
  },
  kafkaGroup: {
    id: 'kafka-3-group-g1', name: 'consumer-g1', nodeKind: 'dbObject', objectKind: 'kafkaConsumerGroup',
    connId: 3, dbType: 'KAFKA', tableKey: 'consumer-g1', isLeaf: true,
  },
}

/** 把节点塞进树，随后可用 openMenu(wrapper, node.name) 右键它 */
function seed(...list: any[]) {
  extraTreeNodes.push(...list)
}

let wrapper: VueWrapper | null = null

function disposeWorkbench(target: VueWrapper | null = wrapper) {
  target?.unmount()
  if (wrapper === target) wrapper = null
  document.body.innerHTML = ''
}

/** 先把节点塞进树再挂载，然后等 onMounted 的异步初始化跑完 */
async function boot(...nodesToSeed: any[]): Promise<VueWrapper> {
  seed(...nodesToSeed)
  wrapper = mountWorkbench() as unknown as VueWrapper
  await flushPromises()
  await nextTick()
  return wrapper
}

beforeEach(() => {
  vi.clearAllMocks()
  resetTreeNodesMap()
  editorText = 'select 1'
  treeRefreshBinding = { ctrlKey: false, shiftKey: false, altKey: true, key: 'F5' }
  // openInWorkbench 会往 sessionStorage 写 pendingSql，必须逐例清空
  sessionStorage.clear()
  delete activeTab.savedQueryId
  delete activeTab.localSqlRootPath
  delete activeTab.localSqlRelativePath
  hoisted.restoreLocalSqlRootsMock.mockResolvedValue([])
  hoisted.readLocalSqlForOpenMock.mockResolvedValue({ success: true, content: 'select local', truncated: false })
  hoisted.writeLocalSqlFileMock.mockResolvedValue({ success: true, size: 12, mtimeMs: 10 })
  hoisted.scanLocalSqlRootMock.mockImplementation(async (rootPath: string, name: string) => ({ rootPath, name, entries: [] }))
  Object.assign(activeTab, {
    id: 'tab-1', title: 'SQL 1', mode: 'query', sql: 'select 1', savedSql: 'select 1',
    connectionId: 1, database: 'demo', schemaName: 'public', modelUri: 'inmemory://tab-1',
    resultState: { breadcrumb: '', kind: 'grid', columns: [], rows: [] }, resultSets: [],
  })
  hoisted.databaseCapabilitiesStore.hasSnapshot = false
  hoisted.databaseCapabilitiesStore.supports.mockReset().mockReturnValue(true)
  hoisted.databaseCapabilitiesStore.unsupportedReason.mockReset().mockReturnValue(null)
  openTabs.splice(0, openTabs.length, activeTab)
  // activeSchema 是 toolContextSchemaName 的兜底源，用例会故意写脏它来验作用域不串味，
  // 不逐例复位会漏到后面的用例里
  workbenchStore.activeSchema = undefined

  hoisted.createEditorMock.mockImplementation(() => makeEditor())
  hoisted.updateTabSqlMock.mockImplementation((tabId: string, sql: string) => {
    const target = tabId === activeTab.id ? activeTab : openTabs.find(t => t.id === tabId)
    if (target) target.sql = sql
  })
  hoisted.markTabSavedMock.mockImplementation((tabId: string) => {
    const target = tabId === activeTab.id ? activeTab : openTabs.find(t => t.id === tabId)
    if (target) target.savedSql = target.sql
  })
  hoisted.setSavedQueryIdMock.mockImplementation((tabId: string, savedQueryId: number | undefined) => {
    const target = tabId === activeTab.id ? activeTab : openTabs.find(t => t.id === tabId)
    if (target) target.savedQueryId = savedQueryId
  })
  let seq = 0
  hoisted.createTabMock.mockImplementation((payload: any) => {
    seq += 1
    const tab = { id: `new-tab-${seq}`, modelUri: `inmemory://new-tab-${seq}`, sql: '', ...payload }
    createdTabs.push(tab)
    // 真实 TabStore.createTab 末尾就是 activeTabId.value = tab.id（stores/tabs.ts:241），
    // 不跟着切活动 tab 就验不到 openSavedQueryNode 这类「createTab 后直接 sync 编辑器」的路径
    activateTab(tab)
    return tab
  })
  // switchTab 要真的把 activeTab 换成目标 tab：syncEditorToActiveTab / selectedConn /
  // selectedWorkbenchDb 全部从 activeTab 读，不换就验不到「新建后编辑器里有模板」这类行为
  hoisted.switchTabMock.mockImplementation((tabId: string) => {
    const target = openTabs.find(t => t.id === tabId) ?? createdTabs.find(t => t.id === tabId)
    if (target) activateTab(target)
  })
  hoisted.executeSqlMock.mockResolvedValue({
    success: true, sqlType: 'QUERY', columns: ['id'], data: [{ id: 1 }],
    rowCount: 1, totalRows: 1, executionTime: 3,
  })
  hoisted.executeSelectMock.mockResolvedValue({
    success: true, sqlType: 'QUERY', status: 'success', columns: ['id'], data: [{ id: 1 }],
    rowCount: 1, totalRows: 1, executionTime: 3,
  })
  hoisted.getTableDetailMock.mockResolvedValue({
    columns: [
      { columnName: 'id', dataType: 'int', primaryKey: true },
      { columnName: 'amount', dataType: 'decimal' },
    ],
    indexes: [],
    foreignKeys: [],
  })
  hoisted.getTablesMock.mockResolvedValue(['orders', 'users'])
  hoisted.exportDatabaseDdlMock.mockResolvedValue('CREATE TABLE `orders` (`id` int);')
  hoisted.createDatabaseMock.mockResolvedValue({ success: true })
  hoisted.renameObjectMock.mockResolvedValue({ success: true })
  hoisted.getTriggerTableMock.mockResolvedValue('orders')
  hoisted.redisExecuteMock.mockResolvedValue({ success: true, result: 'OK' })
  hoisted.mongoExecuteMock.mockResolvedValue({ success: true, documents: [] })
  hoisted.kafkaCreateTopicMock.mockResolvedValue({ success: true })
  hoisted.kafkaDeleteTopicMock.mockResolvedValue({ success: true })
  hoisted.kafkaSendMessageMock.mockResolvedValue({ partition: 0, offset: 12 })
  hoisted.listSavedQueriesMock.mockResolvedValue([
    { id: 11, name: '日报查询', sql: 'select count(*) from orders', connectionId: 1, database: 'demo', schemaName: undefined, updatedAt: '2026-07-30 10:00:00' },
  ])
  hoisted.deleteSavedQueryMock.mockResolvedValue({ success: true })
  hoisted.createSavedQueryMock.mockResolvedValue({ id: 12 })
  hoisted.updateSavedQueryMock.mockResolvedValue({ success: true })

  Object.assign(activeTab, {
    mode: 'query', connectionId: 1, database: 'demo', schemaName: 'public', sql: 'select 1',
  })

  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText: hoisted.clipboardWriteMock.mockResolvedValue(undefined) },
  })

  vi.spyOn(ElMessage, 'success').mockImplementation(() => ({}) as any)
  vi.spyOn(ElMessage, 'warning').mockImplementation(() => ({}) as any)
  vi.spyOn(ElMessage, 'error').mockImplementation(() => ({}) as any)
  vi.spyOn(ElMessage, 'info').mockImplementation(() => ({}) as any)
})

afterEach(() => {
  disposeWorkbench()
  vi.restoreAllMocks()
})

describe('conn 节点 · 关系型（MySQL）', () => {
  it('菜单项齐全：活动连接 / 刷新 / 复制主机 / 新建库 / 监控 5 项 / 连接管理 / 备份 / 断开', async () => {
    const w = await boot()
    await openMenu(w, 'mysql-main')
    const labels = topLevelLabels()
    expect(labels).toEqual([
      '设为活动连接', '刷新', '复制主机', '新建数据库…',
      '打开服务器监控…', '快速刷新服务器状态', '查看活动进程', '查看慢查询', '查看服务器变量',
      '编辑连接…', '打开连接管理…', '刷新连接状态', '备份与恢复…', '断开连接',
      // appendContextTools 追加的工具中心入口
      '更多工具与插件',
    ])
  })

  it('设为活动连接 → 写执行上下文', async () => {
    const w = await boot()
    await pick(w, 'mysql-main', '设为活动连接')
    expect(workbenchStore.activateExecutionContext).toHaveBeenCalledWith(
      expect.anything(), expect.objectContaining({ id: 1 }), '', undefined,
    )
    expect(ElMessage.success).toHaveBeenCalledWith('已设为活动连接')
  })

  it('刷新 → 清后端元数据缓存', async () => {
    const w = await boot()
    await pick(w, 'mysql-main', '刷新')
    expect(hoisted.evictMetadataCacheMock).toHaveBeenCalledWith(1)
  })

  it('复制主机 → 剪贴板写入连接 host', async () => {
    const w = await boot()
    await pick(w, 'mysql-main', '复制主机')
    expect(hoisted.clipboardWriteMock).toHaveBeenCalledWith('db.internal')
  })

  it('新建数据库… → prompt 输入名后调 createDatabase 并刷新树', async () => {
    vi.spyOn(ElMessageBox, 'prompt').mockResolvedValue({ value: ' shop ', action: 'confirm' } as any)
    const w = await boot()
    await pick(w, 'mysql-main', '新建数据库…')
    expect(hoisted.createDatabaseMock).toHaveBeenCalledWith({ dataSourceId: 1, databaseName: 'shop' })
    expect(ElMessage.success).toHaveBeenCalledWith('数据库 "shop" 创建成功')
    expect(hoisted.evictMetadataCacheMock).toHaveBeenCalledWith(1)
  })

  it('新建数据库… 取消时不调接口也不报错', async () => {
    vi.spyOn(ElMessageBox, 'prompt').mockRejectedValue('cancel')
    const w = await boot()
    await pick(w, 'mysql-main', '新建数据库…')
    expect(hoisted.createDatabaseMock).not.toHaveBeenCalled()
    expect(ElMessage.error).not.toHaveBeenCalled()
  })

  it.each([
    ['打开服务器监控…'],
    ['快速刷新服务器状态'],
    ['查看活动进程'],
    ['查看慢查询'],
    ['查看服务器变量'],
  ])('%s → 打开服务器监控弹窗', async (label) => {
    const w = await boot()
    await pick(w, 'mysql-main', label)
    expect(w.find('server-monitor-stub').exists()).toBe(true)
  })

  it('五个监控入口分别传入不同 initial-action', async () => {
    const expected: Array<[string, string]> = [
      ['打开服务器监控…', 'open'],
      ['快速刷新服务器状态', 'status'],
      ['查看活动进程', 'process'],
      ['查看慢查询', 'slow'],
      ['查看服务器变量', 'variables'],
    ]
    for (const [label, action] of expected) {
      const w = await boot()
      await pick(w, 'mysql-main', label)
      expect(stubProp(w, 'ServerMonitor', 'initialAction'), label).toBe(action)
      disposeWorkbench(w)
      resetTreeNodesMap()
    }
  })

  it('备份与恢复… → 打开备份弹窗', async () => {
    const w = await boot()
    await pick(w, 'mysql-main', '备份与恢复…')
    expect(w.find('backup-restore-stub').exists()).toBe(true)
  })

  // 原断言写的是「带 connectionId」，那正是被修掉的 bug：带上以后
  // ConnectionsView.openConnectionFromQuery 会直接弹编辑弹窗，
  // 和「编辑连接…」完全同效，用户点不到连接列表。
  it('打开连接管理… → 路由跳 /connections 且不带 connectionId', async () => {
    const w = await boot()
    await pick(w, 'mysql-main', '打开连接管理…')
    expect(hoisted.routerPushMock).toHaveBeenCalledWith({ path: '/connections' })
  })

  it('编辑连接… → 路由跳 /connections 并带 connectionId（直接打开该连接的编辑弹窗）', async () => {
    const w = await boot()
    await pick(w, 'mysql-main', '编辑连接…')
    expect(hoisted.routerPushMock).toHaveBeenCalledWith({
      path: '/connections', query: { connectionId: '1' },
    })
  })

  it('刷新连接状态 → 走刷新树逻辑', async () => {
    const w = await boot()
    await pick(w, 'mysql-main', '刷新连接状态')
    expect(hoisted.evictMetadataCacheMock).toHaveBeenCalledWith(1)
  })
})

describe('conn 节点 · Redis', () => {
  it('走 Redis 专用菜单，不出现「新建数据库…」', async () => {
    const w = await boot()
    await openMenu(w, 'cache-redis')
    const labels = topLevelLabels()
    expect(labels).toEqual([
      '设为活动连接', '打开 Redis 命令窗口',
      'Redis 监控概览', 'Redis 详细信息', '内存信息', '客户端列表', '慢日志',
      '刷新数据库', '复制主机', '编辑连接…', '断开连接',
      '更多工具与插件',
    ])
    expect(labels).not.toContain('新建数据库…')
  })

  it('打开 Redis 命令窗口 → 建 query tab 并写入 SCAN 模板', async () => {
    const w = await boot()
    await pick(w, 'cache-redis', '打开 Redis 命令窗口')
    const tab = createdTabs.at(-1)
    expect(tab).toMatchObject({ mode: 'query', connectionId: 2, database: '0', title: 'Redis cache-redis' })
    expect(tab.sql).toContain('SCAN 0 MATCH * COUNT 100')
  })

  it.each([
    ['Redis 监控概览', 'monitor'],
    ['Redis 详细信息', 'info'],
    ['内存信息', 'memory'],
  ])('%s → 建 redisTool tab（kind=%s）', async (label, kind) => {
    const w = await boot()
    await pick(w, 'cache-redis', label)
    const tab = createdTabs.at(-1)
    expect(tab).toMatchObject({ mode: 'redisTool', connectionId: 2 })
    expect(tab.redisToolInfo).toMatchObject({ kind })
  })

  it('客户端列表 → 建 tab 写入 CLIENT LIST', async () => {
    const w = await boot()
    await pick(w, 'cache-redis', '客户端列表')
    expect(createdTabs.at(-1)).toMatchObject({ sql: 'CLIENT LIST', title: 'Redis 客户端列表' })
  })

  it('慢日志 → 建 tab 写入 SLOWLOG 20', async () => {
    const w = await boot()
    await pick(w, 'cache-redis', '慢日志')
    expect(createdTabs.at(-1)).toMatchObject({ sql: 'SLOWLOG 20', title: 'Redis 慢日志' })
  })
})

describe('conn 节点 · Kafka', () => {
  it('走 Kafka 专用菜单', async () => {
    const w = await boot()
    await openMenu(w, 'events-kafka')
    expect(topLevelLabels()).toEqual([
      '设置为活动连接', '打开 Cluster', '刷新 Kafka', '复制 Bootstrap', '编辑连接…', '断开连接',
    ])
  })

  it('打开 Cluster → 建 kafka tab（kind=cluster）', async () => {
    const w = await boot()
    await pick(w, 'events-kafka', '打开 Cluster')
    expect(createdTabs.at(-1)).toMatchObject({ mode: 'kafka', connectionId: 3, title: 'Kafka Cluster' })
    expect(createdTabs.at(-1).kafkaInfo).toMatchObject({ kind: 'cluster' })
  })

  it('复制 Bootstrap → 从 properties 里取 bootstrapServers', async () => {
    const w = await boot()
    await pick(w, 'events-kafka', '复制 Bootstrap')
    expect(hoisted.clipboardWriteMock).toHaveBeenCalledWith('kafka.internal:9092')
  })
})

describe('database 节点', () => {
  it('菜单项齐全：切库 / SQL 窗口 / 刷新 / 复制库名 / ER / Schema-DDL / 三个数据工具 / 字典 / 生成器 / 建模 / 备份', async () => {
    const w = await boot(nodes.mysqlDatabase)
    await openMenu(w, 'demo')
    expect(topLevelLabels()).toEqual([
      '切换为当前数据库', '打开 SQL 窗口', '刷新', '复制库名',
      'ER 图', '快速导出 Schema', 'Schema / DDL',
      '数据同步…', '数据传输…', '数据对比…',
      '数据字典', '批量数据生成…', '查看数据生成任务', 'ER 建模…', '备份与恢复…',
      '更多工具与插件',
    ])
    // Schema / DDL 子菜单 7 项内联渲染
    expect(allLabels()).toEqual(expect.arrayContaining([
      '高级 DDL 导出…', '复制全部 DDL', '仅导出表', '导出表和索引', '导出完整对象',
      '发送到 SQL 编辑器', '发送到结构同步',
    ]))
  })

  it('切换为当前数据库 → 写执行上下文 + 成功提示', async () => {
    const w = await boot(nodes.mysqlDatabase)
    await pick(w, 'demo', '切换为当前数据库')
    expect(workbenchStore.activateExecutionContext).toHaveBeenCalledWith(
      expect.anything(), expect.objectContaining({ id: 1 }), 'demo', undefined,
    )
    expect(ElMessage.success).toHaveBeenCalledWith('已切换当前库/Schema：demo')
  })

  it('切换为当前数据库被拒绝（非 SQL 编辑器标签页）→ 警告而非假成功', async () => {
    ;(workbenchStore.activateExecutionContext as any).mockReturnValueOnce(false)
    const w = await boot(nodes.mysqlDatabase)
    await pick(w, 'demo', '切换为当前数据库')
    expect(ElMessage.warning).toHaveBeenCalledWith('当前标签页不是 SQL 编辑器，未切换库/Schema')
    expect(ElMessage.success).not.toHaveBeenCalledWith('已切换当前库/Schema：demo')
  })

  it('打开 SQL 窗口 → 建空 query tab（database=demo，无 schema）', async () => {
    const w = await boot(nodes.mysqlDatabase)
    await pick(w, 'demo', '打开 SQL 窗口')
    expect(createdTabs.at(-1)).toMatchObject({
      mode: 'query', connectionId: 1, database: 'demo', schemaName: undefined, sql: '', title: 'demo',
    })
    expect(hoisted.switchTabMock).toHaveBeenCalledWith(createdTabs.at(-1).id)
  })

  it('复制库名 → 剪贴板写库名', async () => {
    const w = await boot(nodes.mysqlDatabase)
    await pick(w, 'demo', '复制库名')
    expect(hoisted.clipboardWriteMock).toHaveBeenCalledWith('demo')
  })

  it('ER 图 → 拉表列表并打开 ErDiagram', async () => {
    const w = await boot(nodes.mysqlDatabase)
    await pick(w, 'demo', 'ER 图')
    expect(hoisted.getTablesMock).toHaveBeenCalledWith(1, 'demo', undefined)
    expect(dialogVisible(w, 'ErDiagram')).toBe(true)
    expect(stubProp(w, 'ErDiagram', 'tables')).toEqual(['orders', 'users'])
  })

  it('ER 图：空库时只提示，不打开弹窗', async () => {
    hoisted.getTablesMock.mockResolvedValue([])
    const w = await boot(nodes.mysqlDatabase)
    await pick(w, 'demo', 'ER 图')
    expect(ElMessage.info).toHaveBeenCalledWith('该数据库/Schema 没有表')
    expect(dialogVisible(w, 'ErDiagram')).toBe(false)
  })

  it('快速导出 Schema → 带索引+外键、不带视图/存储过程', async () => {
    const w = await boot(nodes.mysqlDatabase)
    await pick(w, 'demo', '快速导出 Schema')
    expect(hoisted.exportDatabaseDdlMock).toHaveBeenCalledWith(1, 'demo', undefined, true, true, false, false)
  })

  it('仅导出表 → 关掉索引', async () => {
    const w = await boot(nodes.mysqlDatabase)
    await pick(w, 'demo', '仅导出表')
    expect(hoisted.exportDatabaseDdlMock).toHaveBeenCalledWith(1, 'demo', undefined, false, true, false, false)
  })

  it('导出完整对象 → 四个开关全开', async () => {
    const w = await boot(nodes.mysqlDatabase)
    await pick(w, 'demo', '导出完整对象')
    expect(hoisted.exportDatabaseDdlMock).toHaveBeenCalledWith(1, 'demo', undefined, true, true, true, true)
  })

  it('复制全部 DDL → 剪贴板拿到后端 DDL 文本', async () => {
    const w = await boot(nodes.mysqlDatabase)
    await pick(w, 'demo', '复制全部 DDL')
    expect(hoisted.clipboardWriteMock).toHaveBeenCalledWith('CREATE TABLE `orders` (`id` int);')
  })

  it('发送到 SQL 编辑器 → 建 tab，sql 为 DDL，标题带 Schema DDL', async () => {
    const w = await boot(nodes.mysqlDatabase)
    await pick(w, 'demo', '发送到 SQL 编辑器')
    expect(createdTabs.at(-1)).toMatchObject({
      mode: 'query', connectionId: 1, database: 'demo',
      sql: 'CREATE TABLE `orders` (`id` int);', title: 'demo Schema DDL',
    })
    expect(ElMessage.success).toHaveBeenCalledWith('完整 DDL 已发送到 SQL 编辑器')
  })

  it('高级 DDL 导出… → 打开「导出 Schema DDL」弹窗，不直接调接口', async () => {
    const w = await boot(nodes.mysqlDatabase)
    await pick(w, 'demo', '高级 DDL 导出…')
    expect(titledDialogOpen('导出 Schema DDL')).toBe(true)
    expect(hoisted.exportDatabaseDdlMock).not.toHaveBeenCalled()
  })

  it('DDL 导出失败 → 报错不抛异常', async () => {
    hoisted.exportDatabaseDdlMock.mockRejectedValue(new Error('后端连接超时'))
    const w = await boot(nodes.mysqlDatabase)
    await pick(w, 'demo', '快速导出 Schema')
    expect(ElMessage.error).toHaveBeenCalledWith('后端连接超时')
  })

  it('后端返回空 DDL → 提示未返回可导出内容', async () => {
    hoisted.exportDatabaseDdlMock.mockResolvedValue('   ')
    const w = await boot(nodes.mysqlDatabase)
    await pick(w, 'demo', '快速导出 Schema')
    expect(ElMessage.error).toHaveBeenCalledWith('后端未返回可导出的 DDL')
  })

  it('数据同步 / 数据传输 / 数据对比 → 各自弹窗打开', async () => {
    for (const [label, comp] of [
      ['数据同步…', 'DataSyncDialog'],
      ['数据传输…', 'DataTransferDialog'],
      ['数据对比…', 'DataCompareDialog'],
    ] as const) {
      const w = await boot(nodes.mysqlDatabase)
      await pick(w, 'demo', label)
      expect(dialogVisible(w, comp), label).toBe(true)
      disposeWorkbench(w)
    }
  })

  it('发送到结构同步 → 复用 data-sync 弹窗', async () => {
    const w = await boot(nodes.mysqlDatabase)
    await pick(w, 'demo', '发送到结构同步')
    expect(dialogVisible(w, 'DataSyncDialog')).toBe(true)
  })

  it('数据字典四个入口 → 传入不同 initial-action', async () => {
    for (const [label, action] of [
      ['打开数据字典…', 'open'],
      ['快速导出 HTML', 'export-html'],
      ['快速导出 Markdown', 'export-markdown'],
      ['复制数据字典…', 'copy'],
    ] as const) {
      const w = await boot(nodes.mysqlDatabase)
      await pick(w, 'demo', label)
      expect(toolDialogOpen(w, 'DataDictionary'), label).toBe(true)
      expect(stubProp(w, 'DataDictionary', 'initialAction'), label).toBe(action)
      disposeWorkbench(w)
    }
  })

  it('批量数据生成 / 查看生成任务 → 同一弹窗不同 initial-action', async () => {
    for (const [label, action] of [
      ['批量数据生成…', 'open'],
      ['查看数据生成任务', 'tasks'],
    ] as const) {
      const w = await boot(nodes.mysqlDatabase)
      await pick(w, 'demo', label)
      expect(toolDialogOpen(w, 'DataGenerator'), label).toBe(true)
      expect(stubProp(w, 'DataGenerator', 'initialAction'), label).toBe(action)
      disposeWorkbench(w)
    }
  })

  it('ER 建模… → 预拉表列表后打开建模器', async () => {
    const w = await boot(nodes.mysqlDatabase)
    await pick(w, 'demo', 'ER 建模…')
    expect(hoisted.getTablesMock).toHaveBeenCalledWith(1, 'demo', undefined)
    expect(dialogVisible(w, 'ErModeling')).toBe(true)
    expect(stubProp(w, 'ErModeling', 'tables')).toEqual(['orders', 'users'])
  })

  it('备份与恢复… → 打开备份弹窗', async () => {
    const w = await boot(nodes.mysqlDatabase)
    await pick(w, 'demo', '备份与恢复…')
    expect(toolDialogOpen(w, 'BackupRestore')).toBe(true)
  })

  it('刷新 → 清元数据缓存', async () => {
    const w = await boot(nodes.mysqlDatabase)
    await pick(w, 'demo', '刷新')
    expect(hoisted.evictMetadataCacheMock).toHaveBeenCalledWith(1)
  })
})

describe('schema 节点', () => {
  it('菜单与 database 同构，但首项是「切换为当前 Schema」', async () => {
    const w = await boot(nodes.pgSchema)
    await openMenu(w, 'public')
    const labels = topLevelLabels()
    expect(labels[0]).toBe('切换为当前 Schema')
    expect(labels[3]).toBe('复制 Schema 名')
    expect(labels).toContain('Schema / DDL')
    expect(labels.at(-1)).toBe('更多工具与插件')
  })

  it('切换为当前 Schema → 同时写入 database 与 schema', async () => {
    const w = await boot(nodes.pgSchema)
    await pick(w, 'public', '切换为当前 Schema')
    expect(workbenchStore.activateExecutionContext).toHaveBeenCalledWith(
      expect.anything(), expect.objectContaining({ id: 6 }), 'app', 'public',
    )
  })

  it('打开 SQL 窗口 → tab 带上 schemaName', async () => {
    const w = await boot(nodes.pgSchema)
    await pick(w, 'public', '打开 SQL 窗口')
    expect(createdTabs.at(-1)).toMatchObject({
      mode: 'query', connectionId: 6, database: 'app', schemaName: 'public', sql: '', title: 'public',
    })
  })

  it('导出 DDL → 库名取 dbName，schema 取 schemaName', async () => {
    const w = await boot(nodes.pgSchema)
    await pick(w, 'public', '快速导出 Schema')
    expect(hoisted.exportDatabaseDdlMock).toHaveBeenCalledWith(6, 'app', 'public', true, true, false, false)
  })

  it('发送到 SQL 编辑器 → 标题用 schema 名', async () => {
    const w = await boot(nodes.pgSchema)
    await pick(w, 'public', '发送到 SQL 编辑器')
    expect(createdTabs.at(-1)).toMatchObject({ title: 'public Schema DDL', schemaName: 'public' })
  })

  it('ER 图 → 按 (库, schema) 拉表', async () => {
    const w = await boot(nodes.pgSchema)
    await pick(w, 'public', 'ER 图')
    expect(hoisted.getTablesMock).toHaveBeenCalledWith(6, 'app', 'public')
  })
})

/* ============ database / schema 节点：四主流方言参数化 ============ */

/**
 * 关系型 `case 'database'` / `case 'schema'` 里没有 dbType 分支，所以这里断言的不是
 * 菜单标签差异，而是**处理器入参**：库名 / schema 名分别落到哪个槽位。
 * 这正是 CATALOG_THEN_SCHEMA（PG / SQL Server）容易出错的地方 —— 那类节点的
 * database 层是中间层，schemaName 为空，任何 `schemaName ?? dbName` 的取值顺序
 * 都会把库名错当成 schema。
 */
const dialectDatabaseCases = [
  {
    dialect: 'MySQL (CATALOG_ONLY)',
    node: nodes.mysqlDatabase,
    connId: 1,
    label: 'demo',
    /** 后端期望的 databaseName 槽 */
    database: 'demo',
    /** 后端期望的 schemaName 槽：CATALOG_ONLY 恒为 undefined */
    schema: undefined,
  },
  {
    dialect: 'PostgreSQL (CATALOG_THEN_SCHEMA，database 中间层)',
    node: nodes.pgDatabase,
    connId: 6,
    label: 'analytics',
    database: 'analytics',
    schema: undefined,
  },
  {
    dialect: 'SQL Server (CATALOG_THEN_SCHEMA，database 中间层)',
    node: nodes.sqlServerDatabase,
    connId: 7,
    label: 'sales',
    database: 'sales',
    schema: undefined,
  },
  {
    dialect: 'Oracle (SCHEMA_ONLY，库层即 schema)',
    node: nodes.oracleDatabase,
    connId: 4,
    label: 'HR',
    database: 'HR',
    schema: undefined,
  },
] as const

describe.each(dialectDatabaseCases)(
  'database 节点方言参数化 — $dialect',
  ({ node, connId, label, database, schema }) => {
    it('菜单顶层 16 项与 MySQL 完全同构（关系型不按方言裁剪）', async () => {
      const w = await boot(node)
      await openMenu(w, label)
      expect(topLevelLabels()).toEqual([
        '切换为当前数据库', '打开 SQL 窗口', '刷新', '复制库名',
        'ER 图', '快速导出 Schema', 'Schema / DDL',
        '数据同步…', '数据传输…', '数据对比…',
        '数据字典', '批量数据生成…', '查看数据生成任务', 'ER 建模…', '备份与恢复…',
        '更多工具与插件',
      ])
    })

    it('切换为当前数据库 → 库名进 database 槽，schema 槽为空', async () => {
      const w = await boot(node)
      await pick(w, label, '切换为当前数据库')
      expect(workbenchStore.activateExecutionContext).toHaveBeenCalledWith(
        expect.anything(), expect.objectContaining({ id: connId }), database, schema,
      )
    })

    it('复制库名 → 复制的是库名而不是 schema 名', async () => {
      const w = await boot(node)
      await pick(w, label, '复制库名')
      expect(hoisted.clipboardWriteMock).toHaveBeenCalledWith(database)
    })

    it('打开 SQL 窗口 → tab 的 database 是库名，schemaName 为 undefined', async () => {
      const w = await boot(node)
      await pick(w, label, '打开 SQL 窗口')
      expect(createdTabs.at(-1)).toMatchObject({
        mode: 'query', connectionId: connId, database, schemaName: undefined, sql: '', title: label,
      })
    })

    it('快速导出 Schema → exportDatabaseDdl 的 (库, schema) 槽位正确', async () => {
      const w = await boot(node)
      await pick(w, label, '快速导出 Schema')
      expect(hoisted.exportDatabaseDdlMock).toHaveBeenCalledWith(
        connId, database, schema, true, true, false, false,
      )
    })

    it('导出完整对象 → 四开关全开且库名不被 schema 顶替', async () => {
      const w = await boot(node)
      await pick(w, label, '导出完整对象')
      expect(hoisted.exportDatabaseDdlMock).toHaveBeenCalledWith(
        connId, database, schema, true, true, true, true,
      )
    })

    it('ER 图 → getTables(connId, 库, schema) 槽位正确', async () => {
      const w = await boot(node)
      await pick(w, label, 'ER 图')
      expect(hoisted.getTablesMock).toHaveBeenCalledWith(connId, database, schema)
      expect(dialogVisible(w, 'ErDiagram')).toBe(true)
    })

    it('ER 建模… → getTables(connId, 库, schema) 槽位正确', async () => {
      const w = await boot(node)
      await pick(w, label, 'ER 建模…')
      expect(hoisted.getTablesMock).toHaveBeenCalledWith(connId, database, schema)
      expect(dialogVisible(w, 'ErModeling')).toBe(true)
    })

    it('发送到 SQL 编辑器 → tab 上下文与标题都用库名', async () => {
      const w = await boot(node)
      await pick(w, label, '发送到 SQL 编辑器')
      expect(createdTabs.at(-1)).toMatchObject({
        connectionId: connId, database, title: `${label} Schema DDL`,
      })
    })

    it('数据同步 / 数据对比 → 弹窗拿到的节点是该库节点', async () => {
      for (const [item, comp, prop] of [
        ['数据同步…', 'DataSyncDialog', 'node'],
        ['数据对比…', 'DataCompareDialog', 'node'],
      ] as const) {
        const w = await boot(node)
        await pick(w, label, item)
        expect(dialogVisible(w, comp), item).toBe(true)
        const passed = stubProp(w, comp, prop) as any
        if (passed) {
          expect(passed.dbName ?? passed.name, `${item} 的库名槽`).toBe(database)
          expect(passed.schemaName, `${item} 的 schema 槽`).toBe(schema)
        }
        disposeWorkbench(w)
      }
    })

    /**
     * 数据传输… / ER 建模… 与数据同步、数据对比不同：模板绑的不是节点本身，而是
     * `toolContextDatabase` / `toolContextSchemaName` 两个 computed。schema 那个曾经写成
     * `toolContextNode?.schemaName ?? (wb.activeSchema || undefined)` —— database 节点的
     * schemaName 恒为 undefined（库级作用域 = 全部 schema 的并集），必然落到 activeSchema
     * 兜底，而 activeSchema 可能是**别的库**留下的。这两个用例把 activeSchema 写成与该库
     * 无关的值，断言库级入口不会把它带进作用域。
     */
    it.each([
      ['数据传输…', 'DataTransferDialog'],
      ['ER 建模…', 'ErModeling'],
    ] as const)('%s → 不继承其他库残留的 activeSchema', async (item, comp) => {
      workbenchStore.activeSchema = 'stale_schema_from_other_db'
      const w = await boot(node)
      await pick(w, label, item)
      expect(dialogVisible(w, comp)).toBe(true)
      expect(stubProp(w, comp, 'database')).toBe(database)
      expect(
        stubProp(w, comp, 'schemaName'),
        `${item} 的库级作用域不应带上别的库的 schema`,
      ).toBe(schema)
    })

    it('数据字典 → 快速导出 HTML 落到 export-html，且浏览上下文是该库', async () => {
      const w = await boot(node)
      await pick(w, label, '快速导出 HTML')
      expect(toolDialogOpen(w, 'DataDictionary')).toBe(true)
      expect(stubProp(w, 'DataDictionary', 'initialAction')).toBe('export-html')
      expect(hoisted.setBrowserContextMock).toHaveBeenCalledWith(expect.objectContaining({
        connectionId: connId, database, schemaName: schema,
      }))
    })

    it('批量数据生成 → 弹窗打开且浏览上下文的库/schema 槽正确', async () => {
      const w = await boot(node)
      await pick(w, label, '批量数据生成…')
      expect(toolDialogOpen(w, 'DataGenerator')).toBe(true)
      expect(hoisted.setBrowserContextMock).toHaveBeenCalledWith(expect.objectContaining({
        connectionId: connId, database, schemaName: schema, objectKind: 'database',
      }))
    })

    it('刷新 → 清该连接的元数据缓存', async () => {
      const w = await boot(node)
      await pick(w, label, '刷新')
      expect(hoisted.evictMetadataCacheMock).toHaveBeenCalledWith(connId)
    })

    it('更多工具与插件 → 子项落到 launch-tool 并带上该库上下文', async () => {
      const w = await boot(node)
      await openMenu(w, label)
      const more = findItem('更多工具与插件')
      expect(more, '应有「更多工具与插件」项').toBeTruthy()
      const subLabels = Array.from(more!.querySelectorAll('.ctx-submenu .ctx-item-label'))
        .map(el => el.textContent?.trim() || '')
        .filter(Boolean)
      expect(subLabels.length, '数据库作用域应至少挂出一个 live 工具').toBeGreaterThan(0)
      await clickItem(subLabels[0])
      expect(hoisted.requestToolLaunchMock).toHaveBeenCalled()
      expect(hoisted.setBrowserContextMock).toHaveBeenCalledWith(expect.objectContaining({
        connectionId: connId, database, schemaName: schema,
      }))
    })
  },
)

const dialectSchemaCases = [
  {
    dialect: 'PostgreSQL',
    node: nodes.pgSchema,
    connId: 6,
    label: 'public',
    database: 'app',
    schema: 'public',
  },
  {
    dialect: 'SQL Server',
    node: nodes.sqlServerSchema,
    connId: 7,
    label: 'dbo',
    database: 'sales',
    schema: 'dbo',
  },
  {
    dialect: 'Oracle',
    node: nodes.oracleSchema,
    connId: 4,
    label: 'HR',
    database: 'HR',
    schema: 'HR',
  },
] as const

describe.each(dialectSchemaCases)(
  'schema 节点方言参数化 — $dialect',
  ({ node, connId, label, database, schema }) => {
    it('首项是「切换为当前 Schema」，第 4 项是「复制 Schema 名」', async () => {
      const w = await boot(node)
      await openMenu(w, label)
      const labels = topLevelLabels()
      expect(labels[0]).toBe('切换为当前 Schema')
      expect(labels[3]).toBe('复制 Schema 名')
      expect(labels.at(-1)).toBe('更多工具与插件')
    })

    it('切换为当前 Schema → database 与 schema 两个槽都写对', async () => {
      const w = await boot(node)
      await pick(w, label, '切换为当前 Schema')
      expect(workbenchStore.activateExecutionContext).toHaveBeenCalledWith(
        expect.anything(), expect.objectContaining({ id: connId }), database, schema,
      )
    })

    it('快速导出 Schema → 库名取 dbName，schema 取 schemaName（不互串）', async () => {
      const w = await boot(node)
      await pick(w, label, '快速导出 Schema')
      expect(hoisted.exportDatabaseDdlMock).toHaveBeenCalledWith(
        connId, database, schema, true, true, false, false,
      )
    })

    it('ER 建模… → getTables(connId, 库, schema) 两槽都填', async () => {
      const w = await boot(node)
      await pick(w, label, 'ER 建模…')
      expect(hoisted.getTablesMock).toHaveBeenCalledWith(connId, database, schema)
    })

    it('打开 SQL 窗口 → tab 同时带 database 与 schemaName', async () => {
      const w = await boot(node)
      await pick(w, label, '打开 SQL 窗口')
      expect(createdTabs.at(-1)).toMatchObject({
        mode: 'query', connectionId: connId, database, schemaName: schema, title: label,
      })
    })

    it('数据字典快速导出 Markdown → 浏览上下文带上 schema', async () => {
      const w = await boot(node)
      await pick(w, label, '快速导出 Markdown')
      expect(stubProp(w, 'DataDictionary', 'initialAction')).toBe('export-markdown')
      expect(hoisted.setBrowserContextMock).toHaveBeenCalledWith(expect.objectContaining({
        connectionId: connId, database, schemaName: schema,
      }))
    })
  },
)

describe('SQL 编辑器 Ctrl+Enter', () => {
  it('在编辑器 keydown 阶段阻止 Monaco 插入新行并真实执行当前语句', async () => {
    await boot()
    const handler = hoisted.editorKeyDownHandler
    expect(handler).toEqual(expect.any(Function))
    const event = {
      keyCode: 3,
      ctrlKey: true,
      shiftKey: false,
      altKey: false,
      preventDefault: vi.fn(),
      stopPropagation: vi.fn(),
    }

    handler!(event)
    await flushPromises()
    await nextTick()
    await flushPromises()

    expect(event.preventDefault).toHaveBeenCalledOnce()
    expect(event.stopPropagation).toHaveBeenCalledOnce()
    expect(hoisted.executeSelectMock).toHaveBeenCalledWith(
      expect.objectContaining({
        dataSourceId: 1,
        databaseName: 'demo',
        sql: 'select 1',
        offset: 0,
      }),
      expect.anything(),
    )
  })
})

describe('编辑器标签提示', () => {
  it('展示连接、database 与 schema，能区分同名对象标签', async () => {
    const w = await boot()
    const label = w.get('.editor-tab-label')

    expect(label.attributes('title')).toBe('SQL 查询 · MYSQL@mysql-main · demo · Schema public')
  })
})

describe('folder 节点', () => {
  it('各目录只有「新建 X…」+「刷新」两项，标签按 folderKind 取中文名', async () => {
    const cases = [
      [nodes.tablesFolder, '表', '新建 表…'],
      [nodes.viewsFolder, '视图', '新建 视图…'],
      [nodes.functionsFolder, '函数', '新建 函数…'],
      [nodes.proceduresFolder, '存储过程', '新建 存储过程…'],
      [nodes.triggersFolder, '触发器', '新建 触发器…'],
      [nodes.queriesFolder, '查询', '新建 查询…'],
    ] as const
    for (const [node, label, expectedFirst] of cases) {
      const w = await boot(node)
      await openMenu(w, label)
      expect(topLevelLabels(), label).toEqual([expectedFirst, '刷新'])
      disposeWorkbench(w)
    }
  })

  it('左键视图目录展示该 schema 的真实对象行，不被表清单覆盖', async () => {
    const pgViewsFolder = {
      id: 'folder-6-analytics-public-views', name: '视图', nodeKind: 'folder', folderKind: 'views',
      connId: 6, dbType: 'POSTGRESQL', dbName: 'analytics', schemaName: 'public',
    }
    const w = await boot(pgViewsFolder)
    const row = w.findAll('.tree-row').find(item => item.find('.tree-label').text() === '视图')
    expect(row).toBeTruthy()

    await row!.trigger('click')
    await nextTick()

    expect(activeTab.resultState).toMatchObject({
      breadcrumb: '对象浏览 · public · 视图',
      subtitle: '共 2 个视图',
      rows: [
        { name: 'v_orders', type: '视图' },
        { name: 'v_daily_revenue', type: '视图' },
      ],
    })
    expect(activeTab.resultState.rows).not.toEqual(expect.arrayContaining([
      expect.objectContaining({ tableName: 'orders' }),
    ]))
    expect(hoisted.updateTabResultUiMock).toHaveBeenCalledWith(
      activeTab.id,
      { showDataTab: false, showTableListTab: true },
    )
  })

  it('加载更多节点忽略右键菜单，但左键仍追加下一批表', async () => {
    const loadMoreNode = {
      id: 'loadmore-1-demo-1', name: '加载更多…', nodeKind: 'loadMore',
      connId: 1, dbType: 'MYSQL', dbName: 'demo', isLeaf: true,
    }
    treeNodesMap['fold-tables-1-demo'] = {
      loaded: true,
      data: {
        id: 'fold-tables-1-demo', name: '表', nodeKind: 'folder', folderKind: 'tables',
        connId: 1, dbType: 'MYSQL', dbName: 'demo',
        allTables: ['orders', 'invoices'], tableBatchSize: 1,
      },
      childNodes: [
        { data: { id: 'table-1-demo-orders', name: 'orders', nodeKind: 'table' } },
        { data: loadMoreNode },
      ],
    }
    const w = await boot(loadMoreNode)
    const row = w.findAll('.tree-row').find(item => item.find('.tree-label').text() === '加载更多…')
    expect(row).toBeTruthy()

    await row!.trigger('contextmenu', { clientX: 10, clientY: 10 })
    await nextTick()
    expect(document.body.querySelector('.wb-context-menu')).toBeNull()

    await row!.trigger('click')
    await nextTick()
    expect(hoisted.updateKeyChildrenMock).toHaveBeenCalledWith(
      'fold-tables-1-demo',
      expect.arrayContaining([expect.objectContaining({ name: 'invoices', nodeKind: 'table' })]),
    )
  })

  it('新建 表… → 开建表设计器 tab', async () => {
    const w = await boot(nodes.tablesFolder)
    await pick(w, '表', '新建 表…')
    expect(createdTabs.at(-1)).toMatchObject({
      mode: 'designer', connectionId: 1, database: 'demo', title: '新建表',
    })
    expect(createdTabs.at(-1).designerInfo).toMatchObject({ designerMode: 'create', tableName: undefined })
  })

  it('新建 视图… → 建 query tab，写入 MySQL 反引号 CREATE VIEW 模板并同步进编辑器', async () => {
    const w = await boot(nodes.viewsFolder)
    await pick(w, '视图', '新建 视图…')
    const sql = 'CREATE VIEW `new_view` AS\nSELECT * FROM `table_name`;\n'
    expect(createdTabs.at(-1)).toMatchObject({
      mode: 'query', connectionId: 1, database: 'demo', title: '新建视图', sql,
    })
    expect(hoisted.switchTabMock).toHaveBeenCalledWith(createdTabs.at(-1)!.id)
    // syncEditorToActiveTab 之后模板真的在编辑器里，用户能直接改再执行
    expect(editorText).toBe(sql)
  })

  it('新建 查询… → 建空 query tab', async () => {
    const w = await boot(nodes.queriesFolder)
    await pick(w, '查询', '新建 查询…')
    expect(createdTabs.at(-1)).toMatchObject({
      mode: 'query', connectionId: 1, database: 'demo', sql: '', title: '新建查询',
    })
  })

  it.each([
    ['函数', '新建函数', 'DELIMITER $$\nCREATE FUNCTION `new_function`() RETURNS INT\nBEGIN\n  RETURN 1;\nEND$$\nDELIMITER ;\n'],
    ['存储过程', '新建存储过程', 'DELIMITER $$\nCREATE PROCEDURE `new_procedure`()\nBEGIN\n  -- 在此处添加逻辑\nEND$$\nDELIMITER ;\n'],
    ['触发器', '新建触发器', 'DELIMITER $$\nCREATE TRIGGER `new_trigger`\n  BEFORE INSERT ON `table_name`\n  FOR EACH ROW\nBEGIN\n  -- 在此处添加逻辑\nEND$$\nDELIMITER ;\n'],
  ])('新建 %s… → 当场建 tab（title=%s）并把模板写进编辑器', async (label, title, sql) => {
    const nodeByLabel: Record<string, any> = {
      函数: nodes.functionsFolder,
      存储过程: nodes.proceduresFolder,
      触发器: nodes.triggersFolder,
    }
    const w = await boot(nodeByLabel[label])
    await pick(w, label, `新建 ${label}…`)
    await flushPromises()
    // 直接建 tab，不再靠 sessionStorage + router.push（后者在 /workspace 内是空跳转）
    expect(createdTabs.at(-1)).toMatchObject({
      mode: 'query', connectionId: 1, database: 'demo', title, sql,
    })
    expect(hoisted.switchTabMock).toHaveBeenCalledWith(createdTabs.at(-1)!.id)
    // syncEditorToActiveTab 之后模板真的在编辑器里，用户能直接改再执行
    expect(editorText).toBe(sql)
    expect(sessionStorage.getItem('workbench.pendingSql')).toBeNull()
    expect(hoisted.routerPushMock).not.toHaveBeenCalledWith('/workspace')
  })

  it('PostgreSQL 函数目录 → 模板换成 plpgsql 方言，tab 的库/schema 跟着节点走', async () => {
    const w = await boot({
      id: 'functions-4-pg', name: '函数', nodeKind: 'folder', folderKind: 'functions',
      connId: 6, dbType: 'POSTGRESQL', dbName: 'analytics', schemaName: 'public',
    })
    await pick(w, '函数', '新建 函数…')
    await flushPromises()
    expect(createdTabs.at(-1)).toMatchObject({
      connectionId: 6, database: 'analytics', schemaName: 'public', title: '新建函数',
      sql: 'CREATE FUNCTION "new_function"() RETURNS INT AS $$\nBEGIN\n  RETURN 1;\nEND;\n$$ LANGUAGE plpgsql;\n',
    })
  })

  it('ClickHouse 函数目录 → 「新建 函数…」置灰且点击无效', async () => {
    const w = await boot(nodes.clickhouseFunctionsFolder)
    await openMenu(w, '函数')
    const item = findItem('新建 函数…')
    expect(item!.classList.contains('is-disabled')).toBe(true)
    const tabsBefore = createdTabs.length
    await clickItem('新建 函数…')
    expect(createdTabs.length).toBe(tabsBefore)
    expect(sessionStorage.getItem('workbench.pendingSql')).toBeNull()
  })

  it('收藏 / 最近 虚拟分组 → 只有「刷新」', async () => {
    for (const [node, label] of [[nodes.favoritesFolder, '收藏'], [nodes.recentFolder, '最近']] as const) {
      const w = await boot(node)
      await openMenu(w, label)
      expect(topLevelLabels(), label).toEqual(['刷新'])
      disposeWorkbench(w)
    }
  })

  it('Redis 类型目录 → 刷新（带目录名）+ 复制类型名', async () => {
    const w = await boot(nodes.redisTypeFolder)
    await openMenu(w, 'String')
    expect(topLevelLabels()).toEqual(['刷新 String', '复制类型名'])
    await clickItem('复制类型名')
    expect(hoisted.clipboardWriteMock).toHaveBeenCalledWith('String')
  })
})

describe('table 节点 · IoTDB 与受限 P1 方言', () => {
  it('IoTDB 用节点方言和 database 拼完整路径，不依赖连接列表', async () => {
    const w = await boot(nodes.iotdbDevice)
    await openMenu(w, 'line1.device1')
    expect(topLevelLabels()).toEqual([
      '打开数据', '打开 SQL 查询', '生成 SELECT',
      '导出数据', '复制为', '数据对比…', '复制表名', '删除表',
    ])
    expect(allLabels()).toEqual(expect.arrayContaining([
      '快速导出 CSV', '快速导出 JSON', '加载到结果面板', 'CSV', 'JSON',
    ]))
    for (const forbidden of ['设计表', '生成 INSERT', '生成 UPDATE', '查看 DDL', '重命名', '导入数据…', 'INSERT SQL', '生成测试数据', 'ER 图…', '更多工具与插件']) {
      expect(allLabels(), forbidden).not.toContain(forbidden)
    }

    await clickItem('生成 SELECT')
    expect(createdTabs.at(-1)).toMatchObject({
      mode: 'query', connectionId: 88, title: 'line1.device1',
      sql: 'SELECT *\nFROM root.factory.line1.device1;',
    })

    await pick(w, 'line1.device1', '打开数据')
    expect(createdTabs.at(-1)).toMatchObject({
      mode: 'data', connectionId: 88, database: 'root.factory', title: 'root.factory.line1.device1',
    })

    const confirm = vi.spyOn(ElMessageBox, 'confirm').mockResolvedValue('confirm' as any)
    await pick(w, 'line1.device1', '删除表')
    expect(confirm).toHaveBeenCalledWith(
      '确定要删除设备 "root.factory.line1.device1" 下的全部时序吗？此操作不可恢复。',
      '删除设备下全部时序',
      { confirmButtonText: '删除', cancelButtonText: '取消', type: 'warning' },
    )
    expect(hoisted.executeSqlMock).toHaveBeenCalledWith({
      dataSourceId: 88,
      databaseName: 'root.factory',
      schemaName: undefined,
      sql: 'DELETE TIMESERIES root.factory.line1.device1.*',
    })
  })

  it('IoTDB 删除缺少 database 时在确认和执行前阻断', async () => {
    const node = {
      id: 'table-89-orphan-device', name: 'orphan.device', nodeKind: 'table',
      connId: 89, dbType: 'Apache IoTDB', dbName: '', tableKey: 'orphan.device', isLeaf: true,
    }
    const confirm = vi.spyOn(ElMessageBox, 'confirm').mockResolvedValue('confirm' as any)
    const w = await boot(node)
    await pick(w, 'orphan.device', '删除表')

    expect(confirm).not.toHaveBeenCalled()
    expect(hoisted.executeSqlMock).not.toHaveBeenCalled()
    expect(ElMessage.warning).toHaveBeenCalledWith('节点缺少数据库上下文，已阻止删除')
  })

  it.each([
    ['SelectDB', 'selectdb_orders'],
    ['KWDB', 'kwdb_metrics'],
    ['Manticore Search', 'products'],
    ['QuestDB', 'trades'],
    ['Trino', 'events'],
    ['Apache Spark', 'facts'],
  ])('%s 只开放已验证的只读对象动作', async (dbType, name) => {
    const node = {
      id: `table-p1-${name}`, name, nodeKind: 'table', connId: 80,
      dbType, dbName: 'demo', tableKey: name, isLeaf: true,
    }
    const w = await boot(node)
    await openMenu(w, name)
    expect(topLevelLabels()).toEqual([
      '打开数据', '打开 SQL 查询', '生成 SELECT',
      '导出数据', '复制为', '数据对比…', '复制表名',
    ])
    expect(allLabels()).not.toContain('删除表')
    expect(allLabels()).not.toContain('更多工具与插件')
    disposeWorkbench(w)
  })

  it.each([
    ['Cloudberry', 'cloudberry_orders'],
    ['GoldenDB', 'goldendb_orders'],
    ['TDSQL', 'tdsql_orders'],
    ['PolarDB', 'polardb_orders'],
    ['GreatSQL', 'greatsql_orders'],
  ])('%s 保持后端已开放的关系型写动作', async (dbType, name) => {
    const node = {
      id: `table-writable-${name}`, name, nodeKind: 'table', connId: 80,
      dbType, dbName: 'demo', schemaName: dbType === 'Cloudberry' ? 'public' : undefined,
      tableKey: name, isLeaf: true,
    }
    const w = await boot(node)
    await openMenu(w, name)
    expect(allLabels()).toEqual(expect.arrayContaining(['设计表', '生成 INSERT', '生成 UPDATE', '删除表']))
    disposeWorkbench(w)
  })
})

describe('table 节点 · 关系型（MySQL）', () => {
  it('顶层菜单齐全，且导出/复制为/字典/测试数据是子菜单', async () => {
    const w = await boot(nodes.mysqlTable)
    await openMenu(w, 'orders')
    expect(topLevelLabels()).toEqual([
      '打开数据', '打开 SQL 查询', '设计表',
      '生成 SELECT', '生成 INSERT', '生成 UPDATE', '查看 DDL',
      '重命名', '导入数据…', '导出数据', '复制为', '数据对比…', '数据字典', '复制表名',
      '生成测试数据', 'ER 图…',
      '删除表',
      '更多工具与插件',
    ])
    expect(allLabels()).toEqual(expect.arrayContaining([
      '快速导出 CSV', '快速导出 JSON', '导出 XLSX', '导出 INSERT SQL', '高级导出…', '加载到结果面板',
      'CSV', 'JSON', 'INSERT SQL',
      '查看表数据字典…', '导出当前表 HTML', '导出当前表 Markdown', '复制字段说明…',
      '快速生成 10 行', '快速生成 100 行', '使用上次规则生成', '打开高级数据生成器…',
    ]))
  })

  it('生成 SELECT → 编辑器插入带库名限定的 SELECT（同连接原地插入，不建新 tab）', async () => {
    const w = await boot(nodes.mysqlTable)
    const before = createdTabs.length
    await pick(w, 'orders', '生成 SELECT')
    expect(editorText).toContain('SELECT *\nFROM `demo`.`orders`;')
    expect(createdTabs).toHaveLength(before)
  })

  it('生成 INSERT → 按 getTableDetail 的列生成占位符', async () => {
    const w = await boot(nodes.mysqlTable)
    await pick(w, 'orders', '生成 INSERT')
    expect(hoisted.getTableDetailMock).toHaveBeenCalledWith(1, 'orders', 'demo', undefined)
    expect(editorText).toContain('INSERT INTO `demo`.`orders` (id, amount)\nVALUES (?, ?);')
  })

  it('生成 UPDATE → 首列当主键放 WHERE，其余列进 SET', async () => {
    const w = await boot(nodes.mysqlTable)
    await pick(w, 'orders', '生成 UPDATE')
    expect(editorText).toContain('UPDATE `demo`.`orders`\nSET\n  `amount` = ?\nWHERE `id` = ?;')
  })

  it('取不到列信息时 → 生成注释而不是残缺 SQL', async () => {
    hoisted.getTableDetailMock.mockResolvedValue({ columns: [], indexes: [], foreignKeys: [] })
    const w = await boot(nodes.mysqlTable)
    await pick(w, 'orders', '生成 INSERT')
    expect(editorText).toContain('-- 无法获取表 orders 的列信息')
  })

  it('打开 SQL 查询 → 新 tab 预填 SELECT', async () => {
    const w = await boot(nodes.mysqlTable)
    await pick(w, 'orders', '打开 SQL 查询')
    expect(createdTabs.at(-1)).toMatchObject({
      mode: 'query', connectionId: 1, database: 'demo', title: 'orders',
      sql: 'SELECT *\nFROM `demo`.`orders`;',
    })
  })

  it('设计表 → 开 alter 模式设计器 tab', async () => {
    const w = await boot(nodes.mysqlTable)
    await pick(w, 'orders', '设计表')
    expect(createdTabs.at(-1)).toMatchObject({ mode: 'designer', title: '设计 orders' })
    expect(createdTabs.at(-1).designerInfo).toMatchObject({ designerMode: 'alter', tableName: 'orders' })
  })

  it('服务端禁用变更 DDL 时仍保留查看 DDL，并隐藏重命名与删除', async () => {
    hoisted.databaseCapabilitiesStore.hasSnapshot = true
    hoisted.databaseCapabilitiesStore.supports.mockImplementation((_dbType?: string, feature?: string) => feature !== 'ddl')
    const w = await boot(nodes.mysqlTable)
    await openMenu(w, 'orders')

    expect(allLabels()).toContain('查看 DDL')
    expect(allLabels()).not.toContain('重命名')
    expect(allLabels()).not.toContain('删除表')

    await clickItem('查看 DDL')
    expect(createdTabs.at(-1)).toMatchObject({ mode: 'ddl', title: '表 orders', connectionId: 1 })
    expect(createdTabs.at(-1).objectInfo).toMatchObject({ objectKind: 'table', objectName: 'orders', dbName: 'demo' })
  })

  it('打开数据 → 建 data 模式 tab 交给 DataTab 取数，同时刷新状态栏浏览上下文', async () => {
    const w = await boot(nodes.mysqlTable)
    const before = createdTabs.filter(t => t.mode === 'query').length
    await pick(w, 'orders', '打开数据')
    // 表节点走 onTreeNodeClick：开 data tab，不是往编辑器插 SELECT 再执行
    expect(createdTabs.filter(t => t.mode === 'query').length).toBe(before)
    expect(createdTabs.at(-1)).toMatchObject({
      mode: 'data', connectionId: 1, database: 'demo', title: 'orders',
    })
    // data tab 自己发请求，右键这一步不该直接打接口
    expect(hoisted.executeSelectMock).not.toHaveBeenCalled()
    expect(hoisted.executeSqlMock).not.toHaveBeenCalled()
    const ctx = hoisted.setBrowserContextMock.mock.calls.at(-1)?.[0]
    expect(ctx).toMatchObject({
      connectionId: 1, connectionName: 'mysql-main', dbType: 'MYSQL',
      database: 'demo', objectName: 'orders', objectKind: 'table', source: 'tree',
    })
  })

  it('打开数据 → 同表再点一次复用已有 data tab，不重复建', async () => {
    const w = await boot(nodes.mysqlTable)
    await pick(w, 'orders', '打开数据')
    const firstTab = createdTabs.at(-1)!
    const countAfterFirst = createdTabs.length
    // 复用判定读 tabStore.tabs，把新建的 data tab 挂进去模拟真实 store
    openTabs.push(firstTab)
    await pick(w, 'orders', '打开数据')
    expect(createdTabs).toHaveLength(countAfterFirst)
    expect(hoisted.switchTabMock).toHaveBeenCalledWith(firstTab.id)
  })

  it('复制表名 → 剪贴板写表名', async () => {
    const w = await boot(nodes.mysqlTable)
    await pick(w, 'orders', '复制表名')
    expect(hoisted.clipboardWriteMock).toHaveBeenCalledWith('orders')
  })

  it('重命名 → prompt 后调 renameObject 并刷新树', async () => {
    vi.spyOn(ElMessageBox, 'prompt').mockResolvedValue({ value: 'orders_v2' } as any)
    const w = await boot(nodes.mysqlTable)
    await pick(w, 'orders', '重命名')
    expect(hoisted.renameObjectMock).toHaveBeenCalledWith({
      dataSourceId: 1, databaseName: 'demo', schemaName: undefined,
      objectType: 'table', oldName: 'orders', newName: 'orders_v2',
    })
    expect(ElMessage.success).toHaveBeenCalledWith('已重命名为：orders_v2')
    expect(hoisted.evictMetadataCacheMock).toHaveBeenCalledWith(1)
  })

  it('重命名取消 → 不调接口', async () => {
    vi.spyOn(ElMessageBox, 'prompt').mockRejectedValue('cancel')
    const w = await boot(nodes.mysqlTable)
    await pick(w, 'orders', '重命名')
    expect(hoisted.renameObjectMock).not.toHaveBeenCalled()
  })

  it('导入数据… → 预取列信息并打开导入向导', async () => {
    const w = await boot(nodes.mysqlTable)
    await pick(w, 'orders', '导入数据…')
    expect(hoisted.getTableDetailMock).toHaveBeenCalledWith(1, 'orders', 'demo', undefined)
    expect(dialogVisible(w, 'ImportWizard')).toBe(true)
    expect(stubProp(w, 'ImportWizard', 'tableColumns')).toEqual(['id', 'amount'])
    expect(stubProp(w, 'ImportWizard', 'dbType')).toBe('MYSQL')
  })

  it.each([
    ['快速导出 CSV', 'exportCsvMock'],
    ['快速导出 JSON', 'exportJsonMock'],
    ['导出 XLSX', 'exportExcelMock'],
    ['导出 INSERT SQL', 'exportInsertMock'],
  ] as const)('%s → 先查数据再走对应导出器', async (label, mockKey) => {
    const w = await boot(nodes.mysqlTable)
    await pick(w, 'orders', label)
    expect(hoisted.executeSqlMock).toHaveBeenCalledWith(expect.objectContaining({
      dataSourceId: 1, databaseName: 'demo', sql: 'SELECT *\nFROM `demo`.`orders`;',
    }))
    expect((hoisted as any)[mockKey]).toHaveBeenCalled()
  })

  it('快速导出 CSV → 导出器看到的是查回来的真实列和行，而不是空结果', async () => {
    hoisted.executeSqlMock.mockResolvedValue({
      success: true, sqlType: 'QUERY',
      columns: ['id', 'amount', 'status'],
      data: [
        { id: 1, amount: 99.5, status: 'PAID' },
        { id: 2, amount: 0, status: null },
      ],
      rowCount: 2, totalRows: 2, executionTime: 4,
    })
    const w = await boot(nodes.mysqlTable)
    await pick(w, 'orders', '快速导出 CSV')

    // 1) 结果确实落进当前 tab
    const state = activeTab.resultState
    expect(state.kind).toBe('grid')
    expect(state.breadcrumb).toBe('demo · orders')
    expect(state.subtitle).toBe('共 2 行')
    expect(state.totalRows).toBe(2)
    expect(state.readOnly).toBe(true)
    // MySQL 是 CATALOG_ONLY：限定段就是 [库, 表]
    expect(state.exportQualifiedName).toEqual(['demo', 'orders'])
    // 2) 列按返回顺序映射成表格列定义
    expect(state.columns.map((c: any) => c.prop)).toEqual(['id', 'amount', 'status'])
    expect(state.columns.map((c: any) => c.label)).toEqual(['id', 'amount', 'status'])
    // 3) 行数据保真：0 和 null 不能被吞掉或转成空串
    expect(state.rows).toHaveLength(2)
    expect(state.rows[0]).toMatchObject({ id: 1, amount: 99.5, status: 'PAID' })
    expect(state.rows[1]).toMatchObject({ id: 2, amount: 0, status: null })
    // 4) 导出器拿到的就是这份数据
    expect(hoisted.exportCsvMock).toHaveBeenCalled()
    expect(hoisted.exportRefs.filteredRows.value).toHaveLength(2)
    expect(hoisted.exportRefs.filteredRows.value[0]).toMatchObject({ id: 1, amount: 99.5 })
    expect(hoisted.exportRefs.resultState.value.columns.map((c: any) => c.prop))
      .toEqual(['id', 'amount', 'status'])
  })

  it('加载到结果面板 → 数据进结果区且切到数据页签，不落文件', async () => {
    const w = await boot(nodes.mysqlTable)
    await pick(w, 'orders', '加载到结果面板')
    expect(hoisted.executeSqlMock).toHaveBeenCalled()
    expect(hoisted.exportCsvMock).not.toHaveBeenCalled()
    expect(ElMessage.success).toHaveBeenCalledWith('已加载表数据，可在结果面板继续筛选和导出')
    // 结果真的可用：grid + 有列有行 + 数据页签可见
    expect(activeTab.resultState).toMatchObject({ kind: 'grid', viewType: 'data', tableName: 'orders' })
    expect(activeTab.resultState.rows).toHaveLength(1)
    expect(activeTab.resultState.columns.map((c: any) => c.prop)).toEqual(['id'])
    expect(hoisted.updateTabResultUiMock).toHaveBeenCalledWith(
      activeTab.id, expect.objectContaining({ showDataTab: true }),
    )
  })

  it('Oracle 表导出 → 限定名用 schema + 双引号，SQL 也按 Oracle 方言拼', async () => {
    const w = await boot({
      id: 'table-4-EMP', name: 'EMP', nodeKind: 'table', tableKey: 'EMP',
      connId: 4, dbType: 'ORACLE', dbName: 'HR', schemaName: 'HR', isLeaf: true,
    })
    await pick(w, 'EMP', '加载到结果面板')
    expect(hoisted.executeSqlMock).toHaveBeenCalledWith(expect.objectContaining({
      dataSourceId: 4, databaseName: 'HR', schemaName: 'HR',
      sql: 'SELECT *\nFROM "HR"."EMP";',
    }))
    // Oracle 是 SCHEMA_ONLY：限定段取 schema 而不是库
    expect(activeTab.resultState.exportQualifiedName).toEqual(['HR', 'EMP'])
    expect(activeTab.resultState.breadcrumb).toBe('HR · EMP')
  })

  it('高级导出… → 先固定目标表上下文，再转工具中心且不查数据', async () => {
    const w = await boot(nodes.mysqlTable)
    await pick(w, 'orders', '高级导出…')
    expect(hoisted.setBrowserContextMock).toHaveBeenCalledWith(expect.objectContaining({
      connectionId: 1,
      database: 'demo',
      schemaName: undefined,
      objectName: 'orders',
      objectKind: 'table',
      source: 'tree',
    }))
    expect(hoisted.requestToolLaunchMock).toHaveBeenCalledWith('big-data-export')
    expect(hoisted.executeSqlMock).not.toHaveBeenCalled()
  })

  it('结果被截断 → 保留原目标上下文后自动转高级导出，不生成半份文件', async () => {
    hoisted.executeSqlMock.mockResolvedValue({
      success: true, sqlType: 'QUERY', columns: ['id'], data: [{ id: 1 }],
      rowCount: 1, totalRows: 5000, truncated: true,
    })
    const w = await boot(nodes.mysqlTable)
    await pick(w, 'orders', '快速导出 CSV')
    expect(hoisted.setBrowserContextMock).toHaveBeenCalledWith(expect.objectContaining({
      connectionId: 1,
      database: 'demo',
      objectName: 'orders',
      objectKind: 'table',
    }))
    expect(hoisted.requestToolLaunchMock).toHaveBeenCalledWith('big-data-export')
    expect(hoisted.exportCsvMock).not.toHaveBeenCalled()
    expect(ElMessage.warning).toHaveBeenCalledWith(expect.stringContaining('已自动转到高级导出'))
  })

  it('查询失败 → 报错且不导出', async () => {
    hoisted.executeSqlMock.mockResolvedValue({ success: false, message: '表不存在' })
    const w = await boot(nodes.mysqlTable)
    await pick(w, 'orders', '快速导出 CSV')
    expect(ElMessage.error).toHaveBeenCalledWith('表不存在')
    expect(hoisted.exportCsvMock).not.toHaveBeenCalled()
  })

  // 期望文本是真实 builder（useResultExport 的 buildCsv/buildJson/buildInsertSql）
  // 对默认查询结果（columns=['id'], data=[{id:1}]）的逐字节输出：
  // buildCsv 带 BOM，runCtx 复制前剥掉；JSON 缩进 2；INSERT 按 MySQL 反引号限定。
  it.each([
    ['CSV', 'id\n1'],
    ['JSON', '[\n  {\n    "id": 1\n  }\n]'],
    ['INSERT SQL', 'INSERT INTO `demo`.`orders` (`id`) VALUES (1);'],
  ] as const)('复制为 %s → 剪贴板拿到真实 builder 生成的文本', async (label, text) => {
    const w = await boot(nodes.mysqlTable)
    await pick(w, 'orders', label)
    expect(hoisted.clipboardWriteMock).toHaveBeenCalledWith(text)
  })

  it('复制为 CSV → null/0/空串与转义在链路层端到端保真（不经 mock builder）', async () => {
    hoisted.executeSqlMock.mockResolvedValue({
      success: true, sqlType: 'QUERY',
      columns: ['id', 'amount', 'status', 'note'],
      data: [
        { id: 1, amount: 0, status: null, note: '含,逗号' },
        { id: 2, amount: 99.5, status: 'PAID', note: '他说"你好"\n换行' },
      ],
      rowCount: 2, totalRows: 2, executionTime: 4,
    })
    const w = await boot(nodes.mysqlTable)
    await pick(w, 'orders', 'CSV')
    expect(hoisted.clipboardWriteMock).toHaveBeenCalledWith(
      'id,amount,status,note\n' +
      '1,0,\\N,"含,逗号"\n' +
      '2,99.5,PAID,"他说""你好""\n换行"'
    )
  })

  it('复制为 INSERT SQL → 字符串单引号转义与 NULL 字面量端到端保真', async () => {
    hoisted.executeSqlMock.mockResolvedValue({
      success: true, sqlType: 'QUERY',
      columns: ['id', 'note'],
      data: [
        { id: 1, note: "o'clock" },
        { id: 2, note: null },
      ],
      rowCount: 2, totalRows: 2, executionTime: 4,
    })
    const w = await boot(nodes.mysqlTable)
    await pick(w, 'orders', 'INSERT SQL')
    expect(hoisted.clipboardWriteMock).toHaveBeenCalledWith(
      "INSERT INTO `demo`.`orders` (`id`, `note`) VALUES (1, 'o''clock');\n" +
      'INSERT INTO `demo`.`orders` (`id`, `note`) VALUES (2, NULL);'
    )
  })

  it('复制为 JSON → null 与 0 端到端保真', async () => {
    hoisted.executeSqlMock.mockResolvedValue({
      success: true, sqlType: 'QUERY',
      columns: ['id', 'status'],
      data: [{ id: 0, status: null }],
      rowCount: 1, totalRows: 1, executionTime: 4,
    })
    const w = await boot(nodes.mysqlTable)
    await pick(w, 'orders', 'JSON')
    expect(hoisted.clipboardWriteMock).toHaveBeenCalledWith(
      '[\n  {\n    "id": 0,\n    "status": null\n  }\n]'
    )
  })

  it('数据字典四个入口（表级）→ 传入不同 initial-action', async () => {
    for (const [label, action] of [
      ['查看表数据字典…', 'open'],
      ['导出当前表 HTML', 'export-html'],
      ['导出当前表 Markdown', 'export-markdown'],
      ['复制字段说明…', 'copy'],
    ] as const) {
      const w = await boot(nodes.mysqlTable)
      await pick(w, 'orders', label)
      expect(toolDialogOpen(w, 'DataDictionary'), label).toBe(true)
      expect(stubProp(w, 'DataDictionary', 'initialAction'), label).toBe(action)
      disposeWorkbench(w)
    }
  })

  it('生成测试数据四个入口 → 同一弹窗不同 initial-action', async () => {
    for (const [label, action] of [
      ['快速生成 10 行', 'quick-10'],
      ['快速生成 100 行', 'quick-100'],
      ['使用上次规则生成', 'last-rules'],
      ['打开高级数据生成器…', 'open'],
    ] as const) {
      const w = await boot(nodes.mysqlTable)
      await pick(w, 'orders', label)
      expect(toolDialogOpen(w, 'DataGenerator'), label).toBe(true)
      expect(stubProp(w, 'DataGenerator', 'initialAction'), label).toBe(action)
      disposeWorkbench(w)
    }
  })

  it('ER 图… → 按表所在库拉表列表', async () => {
    const w = await boot(nodes.mysqlTable)
    await pick(w, 'orders', 'ER 图…')
    expect(hoisted.getTablesMock).toHaveBeenCalledWith(1, 'demo', undefined)
    expect(dialogVisible(w, 'ErDiagram')).toBe(true)
  })

  it('数据对比… → 打开对比弹窗并传入右键表名', async () => {
    const w = await boot(nodes.mysqlTable)
    await pick(w, 'orders', '数据对比…')
    expect(dialogVisible(w, 'DataCompareDialog')).toBe(true)
    expect(stubProp(w, 'DataCompareDialog', 'initialTableName')).toBe('orders')
  })

  it('删除表 → 二次确认后执行 DROP TABLE IF EXISTS', async () => {
    vi.spyOn(ElMessageBox, 'confirm').mockResolvedValue('confirm' as any)
    const w = await boot(nodes.mysqlTable)
    await pick(w, 'orders', '删除表')
    // MySQL 表节点没有 schema，generator 保持原来的裸表名 SQL，由 databaseName 指定库
    expect(hoisted.executeSqlMock).toHaveBeenCalledWith({
      dataSourceId: 1, databaseName: 'demo', schemaName: undefined,
      sql: 'DROP TABLE IF EXISTS `orders`;',
    })
    expect(ElMessage.success).toHaveBeenCalledWith('表 orders 已删除')
  })

  it('删除表取消 → 不执行任何 SQL', async () => {
    vi.spyOn(ElMessageBox, 'confirm').mockRejectedValue('cancel')
    const w = await boot(nodes.mysqlTable)
    await pick(w, 'orders', '删除表')
    expect(hoisted.executeSqlMock).not.toHaveBeenCalled()
  })
})

describe('table 节点 · PostgreSQL（CATALOG_THEN_SCHEMA）', () => {
  // 回归：runCtx 曾按 `schemaName ?? dbName` 取库，PG 表节点的 tab 库被错置成 public，
  // 工具栏「库」下拉显示 schema 名（与右侧 schema 下拉重复），执行上下文也跑偏。
  it('打开 SQL 查询 → tab 的库取 dbName，schema 取 schemaName，SQL 只限定 schema', async () => {
    const w = await boot(nodes.pgTable)
    await pick(w, 'orders', '打开 SQL 查询')
    expect(createdTabs.at(-1)).toMatchObject({
      mode: 'query', connectionId: 6, database: 'analytics', schemaName: 'public',
      title: 'orders', sql: 'SELECT *\nFROM "public"."orders";',
    })
  })

  it('设计表 → 同名不同 schema 不复用，完整表身份一致时才复用', async () => {
    openTabs.push({
      id: 'designer-audit-orders', mode: 'designer', connectionId: 6,
      database: 'analytics', schemaName: 'audit', title: '设计 orders',
      designerInfo: { designerMode: 'alter', tableName: 'orders' },
    })
    const w = await boot(nodes.pgTable)

    await pick(w, 'orders', '设计表')
    const publicDesigner = createdTabs.at(-1)!
    expect(publicDesigner).toMatchObject({
      mode: 'designer', connectionId: 6, database: 'analytics', schemaName: 'public',
      designerInfo: { designerMode: 'alter', tableName: 'orders' },
    })

    const createdCount = createdTabs.length
    await pick(w, 'orders', '设计表')
    expect(createdTabs).toHaveLength(createdCount)
    expect(hoisted.switchTabMock).toHaveBeenCalledWith(publicDesigner.id)
  })

  it('重命名 → renameObject 的 databaseName 是库名而不是 schema 名', async () => {
    vi.spyOn(ElMessageBox, 'prompt').mockResolvedValue({ value: 'orders_v2' } as any)
    const w = await boot(nodes.pgTable)
    await pick(w, 'orders', '重命名')
    expect(hoisted.renameObjectMock).toHaveBeenCalledWith({
      dataSourceId: 6, databaseName: 'analytics', schemaName: 'public',
      objectType: 'table', oldName: 'orders', newName: 'orders_v2',
    })
  })

  it('删除表 → 特殊标识符显式限定目标 schema，不命中 source/public 同名表', async () => {
    vi.spyOn(ElMessageBox, 'confirm').mockResolvedValue('confirm' as any)
    const targetTable = {
      ...nodes.pgTable,
      id: 'tbl-6-analytics-target-special',
      name: 'same "Table"',
      tableKey: 'same "Table"',
      schemaName: 'target "Schema"',
    }
    const w = await boot(targetTable)
    await pick(w, 'same "Table"', '删除表')

    const expectedSql = 'DROP TABLE IF EXISTS "target ""Schema"""."same ""Table""";'
    expect(ElMessageBox.confirm).toHaveBeenCalledWith(
      `确定要执行以下删除语句吗？此操作不可恢复。\n\n${expectedSql}`,
      '删除表',
      expect.any(Object),
    )
    expect(hoisted.executeSqlMock).toHaveBeenCalledWith({
      dataSourceId: 6,
      databaseName: 'analytics',
      schemaName: 'target "Schema"',
      sql: expectedSql,
    })
    expect(hoisted.executeSqlMock.mock.calls[0][0].sql).not.toContain('"source schema".')
    expect(hoisted.executeSqlMock.mock.calls[0][0].sql).not.toContain('"public".')
  })
})

/**
 * CATALOG_THEN_SCHEMA（PG 系 / SQL Server）下的 dbObject 叶子节点。
 *
 * 此前 dbObject（视图/函数/存储过程/触发器）只有 MySQL（CATALOG_ONLY）与 Oracle
 * （SCHEMA_ONLY）覆盖，两端策略都只需要一个名字槽，所以「库名槽误取 schema」这类
 * bug 在这两种方言下永远验不出来 —— pgTable 那两条用例逮到的就是同一个 bug。
 * 这里把两个槽位同时非空的方言钉住：
 *   - SQL 限定名只带 schema（`"public"."v"` / `[dbo].[v]`），带库名 PG 会报
 *     relation does not exist、SQL Server 会报 Invalid object name；
 *   - 而接口参数 databaseName 必须是库名（analytics / sales），它决定连哪个连接池。
 * 两者反过来都是线上故障，且互为镜像 —— 只断言一侧不够。
 */
describe('dbObject 节点 · CATALOG_THEN_SCHEMA（PostgreSQL）', () => {
  it('视图菜单与 MySQL 同构（PG 支持对象 DDL，不裁剪「查看 DDL」）', async () => {
    const w = await boot(nodes.pgView)
    await openMenu(w, 'v_orders')
    expect(topLevelLabels()).toEqual([
      '打开数据', '打开 SQL 查询', '查看 DDL', '生成 SELECT',
      '导出数据', '复制为', '复制名',
      '重命名', '删除视图',
      '更多工具与插件',
    ])
  })

  it('视图 打开 SQL 查询 → tab 库取 analytics，SQL 只限定 public', async () => {
    const w = await boot(nodes.pgView)
    await pick(w, 'v_orders', '打开 SQL 查询')
    expect(createdTabs.at(-1)).toMatchObject({
      mode: 'query', connectionId: 6, database: 'analytics', schemaName: 'public',
      title: 'v_orders', sql: 'SELECT *\nFROM "public"."v_orders";',
    })
  })

  it('视图 生成 SELECT → 限定名是 schema 而不是库名', async () => {
    const w = await boot(nodes.pgView)
    await pick(w, 'v_orders', '生成 SELECT')
    expect(editorText).toContain('SELECT *\nFROM "public"."v_orders";')
    // 库名一旦漏进限定名就是 PG 的 relation "analytics.v_orders" does not exist
    expect(editorText).not.toContain('"analytics"."v_orders"')
  })

  it('视图 打开数据 → 跨连接时新建绑定完整对象身份的 tab 执行', async () => {
    const w = await boot(nodes.pgView)
    await pick(w, 'v_orders', '打开数据')
    await flushPromises()
    // 活动 tab 是 MySQL（connId 1 / demo）。若原地跑，这段 PG 方言 SQL 会被发到 MySQL 上。
    // 新 tab 标题含 schema，避免 public/audit 下同名视图互相复用。
    expect(createdTabs.at(-1)).toMatchObject({
      mode: 'query', connectionId: 6, database: 'analytics', schemaName: 'public',
      title: 'public.v_orders', sql: 'SELECT *\nFROM "public"."v_orders";',
    })
    expect(hoisted.executeSelectMock).toHaveBeenCalledWith(
      expect.objectContaining({
        dataSourceId: 6,
        databaseName: 'analytics',
        schemaName: 'public',
        sql: expect.stringContaining('FROM "public"."v_orders"'),
      }),
      expect.anything(),
    )
  })

  it('视图 打开数据 → 同连接同库也复用绑定 schema 的专用 tab，不污染当前 SQL tab', async () => {
    const existingViewTab = {
      id: 'view-query-public', modelUri: 'inmemory://view-query-public', mode: 'query',
      connectionId: 6, database: 'analytics', schemaName: 'public',
      title: 'public.v_orders', sql: 'SELECT old_sql', savedSql: 'SELECT old_sql',
    }
    Object.assign(activeTab, {
      connectionId: 6, database: 'analytics', schemaName: 'public',
      title: '用户查询', sql: 'SELECT keep_me', savedSql: 'SELECT keep_me',
    })
    openTabs.push(existingViewTab)
    const w = await boot(nodes.pgView)
    const before = createdTabs.length

    await pick(w, 'v_orders', '打开数据')
    await flushPromises()

    expect(createdTabs).toHaveLength(before)
    expect(hoisted.switchTabMock).toHaveBeenCalledWith('view-query-public')
    expect(activeTab).toMatchObject({
      id: 'view-query-public', connectionId: 6, database: 'analytics', schemaName: 'public',
      title: 'public.v_orders', sql: 'SELECT *\nFROM "public"."v_orders";',
    })
    expect(hoisted.executeSelectMock).toHaveBeenCalledWith(
      expect.objectContaining({ dataSourceId: 6, databaseName: 'analytics', schemaName: 'public' }),
      expect.anything(),
    )
  })

  it('视图 高级导出 → 把 database/schema/view 身份写入工具启动上下文', async () => {
    const w = await boot(nodes.pgView)
    await pick(w, 'v_orders', '高级导出…')

    expect(hoisted.setBrowserContextMock).toHaveBeenCalledWith(expect.objectContaining({
      connectionId: 6,
      database: 'analytics',
      schemaName: 'public',
      objectName: 'v_orders',
      objectKind: 'view',
      source: 'tree',
    }))
    expect(hoisted.requestToolLaunchMock).toHaveBeenCalledWith('big-data-export')
  })

  it('视图 查看 DDL → 同名不同 schema 不复用，完整身份一致时才复用', async () => {
    openTabs.push({
      id: 'ddl-audit-view', mode: 'ddl', connectionId: 6, database: 'analytics', schemaName: 'audit',
      title: '视图 v_orders', objectInfo: { objectKind: 'view', objectName: 'v_orders' },
    })
    const w = await boot(nodes.pgView)

    await pick(w, 'v_orders', '查看 DDL')
    const publicDdlTab = createdTabs.at(-1)!
    expect(publicDdlTab).toMatchObject({
      mode: 'ddl', connectionId: 6, database: 'analytics', schemaName: 'public',
      objectInfo: { objectKind: 'view', objectName: 'v_orders' },
    })

    const createdCount = createdTabs.length
    await pick(w, 'v_orders', '查看 DDL')
    expect(createdTabs).toHaveLength(createdCount)
    expect(hoisted.switchTabMock).toHaveBeenCalledWith(publicDdlTab.id)
  })

  it('视图 查看 DDL → ddl tab 的 database/schemaName 两槽分别落位', async () => {
    const w = await boot(nodes.pgView)
    await pick(w, 'v_orders', '查看 DDL')
    expect(createdTabs.at(-1)).toMatchObject({
      mode: 'ddl', title: '视图 v_orders', database: 'analytics', schemaName: 'public',
    })
    expect(createdTabs.at(-1).objectInfo).toMatchObject({
      objectKind: 'view', objectName: 'v_orders', dbName: 'analytics', schemaName: 'public',
    })
  })

  it('视图 重命名 → renameObject 的 databaseName 是 analytics 而不是 public', async () => {
    vi.spyOn(ElMessageBox, 'prompt').mockResolvedValue({ value: 'v_orders_v2' } as any)
    const w = await boot(nodes.pgView)
    await pick(w, 'v_orders', '重命名')
    expect(hoisted.renameObjectMock).toHaveBeenCalledWith({
      dataSourceId: 6, databaseName: 'analytics', schemaName: 'public',
      objectType: 'view', oldName: 'v_orders', newName: 'v_orders_v2',
    })
  })

  it('删除视图 → DROP VIEW 限定 schema，databaseName 走参数', async () => {
    vi.spyOn(ElMessageBox, 'confirm').mockResolvedValue('confirm' as any)
    const w = await boot(nodes.pgView)
    await pick(w, 'v_orders', '删除视图')
    expect(hoisted.executeSqlMock).toHaveBeenCalledWith({
      dataSourceId: 6, databaseName: 'analytics', schemaName: 'public',
      sql: 'DROP VIEW IF EXISTS "public"."v_orders";',
    })
  })

  it('函数菜单齐全，调用对话框拿到库名与 schema 两槽', async () => {
    const w = await boot(nodes.pgFunction)
    await openMenu(w, 'calc_total')
    expect(topLevelLabels()).toEqual([
      '查看 DDL', '调用', '复制名', '删除函数',
      '更多工具与插件',
    ])
    await clickItem('调用')
    expect(stubProp(w, 'RoutineExecutionDialog', 'dataSourceId')).toBe(6)
    expect(stubProp(w, 'RoutineExecutionDialog', 'dbType')).toBe('POSTGRESQL')
    expect(stubProp(w, 'RoutineExecutionDialog', 'databaseName')).toBe('analytics')
    expect(stubProp(w, 'RoutineExecutionDialog', 'schemaName')).toBe('public')
    expect(stubProp(w, 'RoutineExecutionDialog', 'objectKind')).toBe('function')
  })

  it('删除函数 → DROP FUNCTION 限定 schema', async () => {
    vi.spyOn(ElMessageBox, 'confirm').mockResolvedValue('confirm' as any)
    const w = await boot(nodes.pgFunction)
    await pick(w, 'calc_total', '删除函数')
    expect(hoisted.executeSqlMock).toHaveBeenCalledWith({
      dataSourceId: 6, databaseName: 'analytics', schemaName: 'public',
      sql: 'DROP FUNCTION IF EXISTS "public"."calc_total";',
    })
  })

  it('删除存储过程 → DROP PROCEDURE 限定 schema', async () => {
    vi.spyOn(ElMessageBox, 'confirm').mockResolvedValue('confirm' as any)
    const w = await boot(nodes.pgProcedure)
    await pick(w, 'sp_sync', '删除存储过程')
    expect(hoisted.executeSqlMock).toHaveBeenCalledWith({
      dataSourceId: 6, databaseName: 'analytics', schemaName: 'public',
      sql: 'DROP PROCEDURE IF EXISTS "public"."sp_sync";',
    })
  })

  it('PG 触发器不显示启用/禁用（语法需表名，元数据给不出 trigger→table 映射）', async () => {
    const w = await boot(nodes.pgTrigger)
    await openMenu(w, 'trg_orders_bi')
    expect(topLevelLabels()).toEqual([
      '查看 DDL', '复制名', '删除触发器',
      '更多工具与插件',
    ])
  })

  it('删除触发器 → 先查父表，DROP TRIGGER 带 ON 子句且两槽落位', async () => {
    vi.spyOn(ElMessageBox, 'confirm').mockResolvedValue('confirm' as any)
    hoisted.getTriggerTableMock.mockResolvedValue('orders')
    const w = await boot(nodes.pgTrigger)
    await pick(w, 'trg_orders_bi', '删除触发器')
    // PG 的语法是 `DROP TRIGGER name ON table`，缺 ON 子句是语法错误。
    // 触发器列表接口只给名字，所属表在删除前按需查一次。
    expect(hoisted.getTriggerTableMock).toHaveBeenCalledWith(6, 'trg_orders_bi', 'analytics', 'public')
    // 触发器名不带 schema，schema 由 ON 后的表名承载。真库实测 `"public"."trg" ON ...`
    // 会报 syntax error at or near "."（位置落在触发器名里的点上）。
    expect(hoisted.executeSqlMock).toHaveBeenCalledWith(expect.objectContaining({
      dataSourceId: 6, databaseName: 'analytics', schemaName: 'public',
      sql: 'DROP TRIGGER IF EXISTS "trg_orders_bi" ON "public"."orders";',
    }))
  })

  it('删除触发器 → 查不到父表就不发那条必然报错的 SQL', async () => {
    vi.spyOn(ElMessageBox, 'confirm').mockResolvedValue('confirm' as any)
    hoisted.getTriggerTableMock.mockResolvedValue(null)
    const w = await boot(nodes.pgTrigger)
    await pick(w, 'trg_orders_bi', '删除触发器')
    expect(hoisted.executeSqlMock).not.toHaveBeenCalled()
    expect(ElMessage.error).toHaveBeenCalledWith(expect.stringContaining('无法确定触发器'))
  })
})

describe('dbObject 节点 · CATALOG_THEN_SCHEMA（SQL Server）', () => {
  it('表 打开 SQL 查询 → tab 库取 sales，SQL 用方括号限定 dbo', async () => {
    const w = await boot(nodes.sqlServerTable)
    await pick(w, 'orders', '打开 SQL 查询')
    expect(createdTabs.at(-1)).toMatchObject({
      mode: 'query', connectionId: 7, database: 'sales', schemaName: 'dbo',
      title: 'orders', sql: 'SELECT *\nFROM [dbo].[orders];',
    })
  })

  it('表 重命名 → renameObject 的 databaseName 是 sales 而不是 dbo', async () => {
    vi.spyOn(ElMessageBox, 'prompt').mockResolvedValue({ value: 'orders_v2' } as any)
    const w = await boot(nodes.sqlServerTable)
    await pick(w, 'orders', '重命名')
    expect(hoisted.renameObjectMock).toHaveBeenCalledWith({
      dataSourceId: 7, databaseName: 'sales', schemaName: 'dbo',
      objectType: 'table', oldName: 'orders', newName: 'orders_v2',
    })
  })

  it('视图菜单裁掉「查看 DDL」（SQL Server 走 withoutObjectDdl）', async () => {
    const w = await boot(nodes.sqlServerView)
    await openMenu(w, 'v_sales')
    expect(topLevelLabels()).toEqual([
      '打开数据', '打开 SQL 查询', '生成 SELECT',
      '导出数据', '复制为', '复制名',
      '重命名', '删除视图',
      '更多工具与插件',
    ])
    // 不支持的动作是整项移除而不是置灰，子菜单里也不该漏出来
    expect(allLabels()).not.toContain('查看 DDL')
  })

  it('视图 生成 SELECT → [dbo].[v_sales]，库名不进限定名', async () => {
    const w = await boot(nodes.sqlServerView)
    await pick(w, 'v_sales', '生成 SELECT')
    expect(editorText).toContain('SELECT *\nFROM [dbo].[v_sales];')
    // 库名漏进限定名就是 SQL Server 的 Invalid object name 'sales.v_sales'
    expect(editorText).not.toContain('[sales].[v_sales]')
  })

  it('删除视图 → DROP VIEW 限定 dbo，databaseName 走参数', async () => {
    vi.spyOn(ElMessageBox, 'confirm').mockResolvedValue('confirm' as any)
    const w = await boot(nodes.sqlServerView)
    await pick(w, 'v_sales', '删除视图')
    expect(hoisted.executeSqlMock).toHaveBeenCalledWith({
      dataSourceId: 7, databaseName: 'sales', schemaName: 'dbo',
      sql: 'DROP VIEW IF EXISTS [dbo].[v_sales];',
    })
  })

  it('函数菜单裁掉「查看 DDL」，只剩调用 / 复制名 / 删除', async () => {
    const w = await boot(nodes.sqlServerFunction)
    await openMenu(w, 'calc_total')
    expect(topLevelLabels()).toEqual([
      '调用', '复制名', '删除函数',
      '更多工具与插件',
    ])
  })

  it('函数 调用 → 对话框 databaseName=sales、schemaName=dbo', async () => {
    const w = await boot(nodes.sqlServerFunction)
    await pick(w, 'calc_total', '调用')
    expect(stubProp(w, 'RoutineExecutionDialog', 'dataSourceId')).toBe(7)
    expect(stubProp(w, 'RoutineExecutionDialog', 'dbType')).toBe('SQLSERVER')
    expect(stubProp(w, 'RoutineExecutionDialog', 'databaseName')).toBe('sales')
    expect(stubProp(w, 'RoutineExecutionDialog', 'schemaName')).toBe('dbo')
  })

  it('删除存储过程 → DROP PROCEDURE 限定 dbo', async () => {
    vi.spyOn(ElMessageBox, 'confirm').mockResolvedValue('confirm' as any)
    const w = await boot(nodes.sqlServerProcedure)
    await pick(w, 'sp_sync', '删除存储过程')
    expect(hoisted.executeSqlMock).toHaveBeenCalledWith({
      dataSourceId: 7, databaseName: 'sales', schemaName: 'dbo',
      sql: 'DROP PROCEDURE IF EXISTS [dbo].[sp_sync];',
    })
  })

  it('触发器菜单：无 DDL、无启用/禁用，只剩复制名 / 删除', async () => {
    const w = await boot(nodes.sqlServerTrigger)
    await openMenu(w, 'trg_sales_bi')
    expect(topLevelLabels()).toEqual([
      '复制名', '删除触发器',
      '更多工具与插件',
    ])
  })

  it('删除触发器 → SQL Server 语法不带 ON，不多查一次父表', async () => {
    vi.spyOn(ElMessageBox, 'confirm').mockResolvedValue('confirm' as any)
    const w = await boot(nodes.sqlServerTrigger)
    await pick(w, 'trg_sales_bi', '删除触发器')
    // ON <table> 是 PG 系独有的要求；SQL Server 只需要 schema 限定的触发器名，
    // 多带 ON 反而是语法错误，也不该为此多打一次元数据请求。
    expect(hoisted.getTriggerTableMock).not.toHaveBeenCalled()
    expect(hoisted.executeSqlMock).toHaveBeenCalledWith(expect.objectContaining({
      dataSourceId: 7, databaseName: 'sales', schemaName: 'dbo',
      sql: 'DROP TRIGGER IF EXISTS [dbo].[trg_sales_bi];',
    }))
  })
})

/**
 * 生成 SELECT / INSERT / UPDATE 的四方言标识符引用差异。
 * MySQL（反引号 + 库名限定）已在「table 节点 · 关系型（MySQL）」覆盖，
 * 这里补齐 PG / SQLServer / Oracle：
 *   - PG        = CATALOG_THEN_SCHEMA → 限定段取 schema，双引号，标识符保留原大小写
 *   - SQLServer = CATALOG_THEN_SCHEMA → 限定段取 schema，方括号
 *   - Oracle    = SCHEMA_ONLY         → 限定段取 schema，双引号且标识符大写
 * 注意 buildInsert 的列清单不引用（与 MySQL 用例一致），buildUpdate 的 SET/WHERE 列引用。
 */
describe('table 节点 · 生成 SQL 四方言', () => {
  const genCases = [
    {
      dialect: 'PostgreSQL',
      node: nodes.pgTable,
      connId: 6, table: 'orders', dbName: 'analytics', schemaName: 'public',
      selectSql: 'SELECT *\nFROM "public"."orders";',
      insertSql: 'INSERT INTO "public"."orders" (id, amount)\nVALUES (?, ?);',
      updateSql: 'UPDATE "public"."orders"\nSET\n  "amount" = ?\nWHERE "id" = ?;',
    },
    {
      dialect: 'SQLServer',
      node: {
        id: 'tbl-7-sales-dbo-ORDERS', name: 'ORDERS', nodeKind: 'table',
        connId: 7, dbType: 'SQLSERVER', dbName: 'sales', schemaName: 'dbo',
        tableKey: 'ORDERS', isLeaf: true,
      },
      connId: 7, table: 'ORDERS', dbName: 'sales', schemaName: 'dbo',
      selectSql: 'SELECT *\nFROM [dbo].[ORDERS];',
      insertSql: 'INSERT INTO [dbo].[ORDERS] (id, amount)\nVALUES (?, ?);',
      updateSql: 'UPDATE [dbo].[ORDERS]\nSET\n  [amount] = ?\nWHERE [id] = ?;',
    },
    {
      dialect: 'Oracle',
      node: {
        id: 'tbl-4-HR-EMP', name: 'EMP', nodeKind: 'table',
        connId: 4, dbType: 'ORACLE', dbName: 'HR', schemaName: 'HR',
        tableKey: 'EMP', isLeaf: true,
      },
      connId: 4, table: 'EMP', dbName: 'HR', schemaName: 'HR',
      selectSql: 'SELECT *\nFROM "HR"."EMP";',
      insertSql: 'INSERT INTO "HR"."EMP" (id, amount)\nVALUES (?, ?);',
      // Oracle 的 quoteIdentifier 会把标识符大写（_upperCaseDb）
      updateSql: 'UPDATE "HR"."EMP"\nSET\n  "AMOUNT" = ?\nWHERE "ID" = ?;',
    },
  ] as const

  describe.each(genCases)('$dialect', ({ node, connId, table, dbName, schemaName, selectSql, insertSql, updateSql }) => {
    it('生成 SELECT → 落到绑定节点连接的新 query tab，不插进当前连接的编辑器', async () => {
      const w = await boot(node)
      await pick(w, table, '生成 SELECT')
      expect(editorText).toContain(selectSql)
      // 活动 tab 默认绑 mysql-main：跨连接生成必须新建绑定节点上下文的 tab，
      // 否则方言 SQL 会被发到错误连接执行（与 mongo 脚本落进 Oracle tab 同类）
      expect(createdTabs.at(-1)).toMatchObject({ mode: 'query', connectionId: connId, database: dbName, schemaName })
      expect(activeTab.id).toBe(createdTabs.at(-1)!.id)
    })

    it('生成 INSERT → 占位符语句按方言引用（库/schema 槽位正确），落到绑定节点连接的新 tab', async () => {
      const w = await boot(node)
      await pick(w, table, '生成 INSERT')
      // 已知缺口（见报告）：buildInsert 的连接 id 取 selectedConn/活动 tab，
      // 而不是右键节点的 connId——多连接树下可能查错数据源，这里只锁定库/schema 槽
      expect(hoisted.getTableDetailMock).toHaveBeenCalledWith(expect.any(Number), table, dbName, schemaName)
      expect(editorText).toContain(insertSql)
      expect(createdTabs.at(-1)).toMatchObject({ mode: 'query', connectionId: connId, database: dbName, schemaName })
    })

    it('生成 UPDATE → SET/WHERE 列按方言引用，落到绑定节点连接的新 tab', async () => {
      const w = await boot(node)
      await pick(w, table, '生成 UPDATE')
      expect(editorText).toContain(updateSql)
      expect(createdTabs.at(-1)).toMatchObject({ mode: 'query', connectionId: connId, database: dbName, schemaName })
    })
  })
})

describe('dbObject 节点 · 视图', () => {
  it('顶层菜单齐全：打开数据 / SQL 查询 / DDL / SELECT / 导出 / 复制为 / 重命名 / 删除', async () => {
    const w = await boot(nodes.mysqlView)
    await openMenu(w, 'v_orders')
    expect(topLevelLabels()).toEqual([
      '打开数据', '打开 SQL 查询', '查看 DDL', '生成 SELECT',
      '导出数据', '复制为', '复制名',
      '重命名', '删除视图',
      '更多工具与插件',
    ])
  })

  it('打开数据 → 插入 SELECT、执行、结果按查回来的列和行落回当前 tab', async () => {
    hoisted.executeSelectMock.mockResolvedValue({
      success: true, sqlType: 'QUERY', status: 'success',
      columns: ['order_id', 'total'],
      data: [{ order_id: 1001, total: 88.8 }, { order_id: 1002, total: null }],
      rowCount: 2, totalRows: 2, executionTime: 6,
    })
    const w = await boot(nodes.mysqlView)
    await pick(w, 'v_orders', '打开数据')
    // runFromEditor 里 runSql 没被 await（WorkbenchView.vue:8631），要多冲一轮微任务
    await flushPromises()
    expect(editorText).toContain('SELECT *\nFROM `demo`.`v_orders`;')
    // SELECT 走只读分页接口 executeSelect，不是通用 executeSql
    expect(hoisted.executeSelectMock).toHaveBeenCalledWith(
      expect.objectContaining({
        dataSourceId: 1,
        databaseName: 'demo',
        sql: expect.stringContaining('FROM `demo`.`v_orders`'),
        offset: 0,
      }),
      expect.anything(),
    )
    expect(hoisted.executeSqlMock).not.toHaveBeenCalled()
    // 数据真的回填到当前 tab：列名、行数、单元格值都对得上
    const state = activeTab.resultState
    expect(state.kind).toBe('grid')
    expect(state.columns.map((c: any) => c.prop)).toEqual(['order_id', 'total'])
    expect(state.rows).toHaveLength(2)
    expect(state.rows[0]).toMatchObject({ order_id: 1001, total: 88.8 })
    expect(state.rows[1]).toMatchObject({ order_id: 1002, total: null })
    expect(state.totalRows).toBe(2)
  })

  it('打开数据 → 执行报错时把错误信息落到结果区，不留下假成功数据', async () => {
    hoisted.executeSelectMock.mockResolvedValue({
      success: false, status: 'error', message: "Table 'demo.v_orders' doesn't exist",
      columns: [], data: [], rowCount: 0, executionTime: 2,
    })
    const w = await boot(nodes.mysqlView)
    await pick(w, 'v_orders', '打开数据')
    await flushPromises()
    expect(hoisted.executeSelectMock).toHaveBeenCalled()
    // 结果区切成 code 视图显示原始报错，不留残余行
    expect(activeTab.resultState.kind).toBe('code')
    expect(activeTab.resultState.rows ?? []).toHaveLength(0)
    expect(activeTab.resultState.code).toContain("doesn't exist")
    expect(ElMessage.error).toHaveBeenCalledWith("Table 'demo.v_orders' doesn't exist")
  })

  it('打开 SQL 查询 → 新 query tab 预填 SELECT', async () => {
    const w = await boot(nodes.mysqlView)
    await pick(w, 'v_orders', '打开 SQL 查询')
    expect(createdTabs.at(-1)).toMatchObject({
      mode: 'query', connectionId: 1, title: 'v_orders',
      sql: 'SELECT *\nFROM `demo`.`v_orders`;',
    })
  })

  it('查看 DDL → ddl tab 标题带「视图」前缀', async () => {
    const w = await boot(nodes.mysqlView)
    await pick(w, 'v_orders', '查看 DDL')
    expect(createdTabs.at(-1)).toMatchObject({ mode: 'ddl', title: '视图 v_orders' })
    expect(createdTabs.at(-1).objectInfo).toMatchObject({ objectKind: 'view', objectName: 'v_orders', dbName: 'demo' })
  })

  it('生成 SELECT → 把带库限定的 SELECT 追加进编辑器（不自动执行）', async () => {
    const w = await boot(nodes.mysqlView)
    await pick(w, 'v_orders', '生成 SELECT')
    // 视图叶子节点没有 tableKey，靠 runCtx 里对 dbObject 的 name 回落取到对象名
    expect(editorText).toContain('SELECT *\nFROM `demo`.`v_orders`;')
    // gen-* 只做插入，不触发执行
    expect(hoisted.executeSqlMock).not.toHaveBeenCalled()
    expect(hoisted.executeSelectMock).not.toHaveBeenCalled()
  })

  it('生成 SELECT → Oracle 视图用双引号 + schema 限定', async () => {
    const w = await boot({
      id: 'views-4-0', name: 'V_EMP', nodeKind: 'dbObject', objectKind: 'view',
      connId: 4, dbType: 'ORACLE', dbName: 'HR', schemaName: 'HR', isLeaf: true,
    })
    await pick(w, 'V_EMP', '生成 SELECT')
    expect(editorText).toContain('SELECT *\nFROM "HR"."V_EMP";')
  })

  it.each([
    ['快速导出 CSV', 'exportCsvMock'],
    ['快速导出 JSON', 'exportJsonMock'],
    ['导出 XLSX', 'exportExcelMock'],
    ['导出 INSERT SQL', 'exportInsertMock'],
  ] as const)('%s → 查视图数据后走对应导出器', async (label, mockKey) => {
    const w = await boot(nodes.mysqlView)
    await pick(w, 'v_orders', label)
    expect(hoisted.executeSqlMock).toHaveBeenCalledWith(expect.objectContaining({
      dataSourceId: 1, sql: 'SELECT *\nFROM `demo`.`v_orders`;',
    }))
    expect((hoisted as any)[mockKey]).toHaveBeenCalled()
  })

  it('复制为 CSV → 剪贴板拿到真实 builder 生成的文本（BOM 已剥）', async () => {
    const w = await boot(nodes.mysqlView)
    await pick(w, 'v_orders', 'CSV')
    expect(hoisted.clipboardWriteMock).toHaveBeenCalledWith('id\n1')
  })

  it('复制名 → 剪贴板写视图名', async () => {
    const w = await boot(nodes.mysqlView)
    await pick(w, 'v_orders', '复制名')
    expect(hoisted.clipboardWriteMock).toHaveBeenCalledWith('v_orders')
  })

  it('重命名 → renameObject 的 objectType 是 view', async () => {
    vi.spyOn(ElMessageBox, 'prompt').mockResolvedValue({ value: 'v_orders_v2' } as any)
    const w = await boot(nodes.mysqlView)
    await pick(w, 'v_orders', '重命名')
    expect(hoisted.renameObjectMock).toHaveBeenCalledWith(expect.objectContaining({
      objectType: 'view', oldName: 'v_orders', newName: 'v_orders_v2',
    }))
  })

  it('删除视图 → 二次确认文案正确、执行 DROP VIEW、成功后刷新树并清元数据缓存', async () => {
    const confirmSpy = vi.spyOn(ElMessageBox, 'confirm').mockResolvedValue('confirm' as any)
    const w = await boot(nodes.mysqlView)
    await pick(w, 'v_orders', '删除视图')
    // 1) 先弹确认，文案带对象类型和名字
    expect(confirmSpy).toHaveBeenCalledWith(
      '确定要删除视图 "v_orders" 吗？', '删除视图',
      expect.objectContaining({ confirmButtonText: '删除', type: 'warning' }),
    )
    // 2) 再执行 DROP
    expect(hoisted.executeSqlMock).toHaveBeenCalledWith({
      dataSourceId: 1, databaseName: 'demo', schemaName: undefined,
      sql: 'DROP VIEW IF EXISTS `demo`.`v_orders`;',
    })
    expect(ElMessage.success).toHaveBeenCalledWith('视图 v_orders 已删除')
    // 3) 收尾：树刷新会清后端 Caffeine 缓存，否则删掉的视图还在列表里
    await flushPromises()
    expect(hoisted.evictMetadataCacheMock).toHaveBeenCalledWith(1)
  })

  it('删除视图取消 → 不执行任何 SQL，也不刷新树', async () => {
    vi.spyOn(ElMessageBox, 'confirm').mockRejectedValue('cancel')
    const w = await boot(nodes.mysqlView)
    hoisted.evictMetadataCacheMock.mockClear()
    await pick(w, 'v_orders', '删除视图')
    expect(hoisted.executeSqlMock).not.toHaveBeenCalled()
    expect(hoisted.evictMetadataCacheMock).not.toHaveBeenCalled()
    expect(ElMessage.success).not.toHaveBeenCalled()
  })

  it('删除视图失败 → 报后端原因，不谎报成功也不刷新树', async () => {
    vi.spyOn(ElMessageBox, 'confirm').mockResolvedValue('confirm' as any)
    hoisted.executeSqlMock.mockRejectedValue(new Error('视图被其他对象引用'))
    const w = await boot(nodes.mysqlView)
    hoisted.evictMetadataCacheMock.mockClear()
    await pick(w, 'v_orders', '删除视图')
    expect(ElMessage.error).toHaveBeenCalledWith('视图被其他对象引用')
    expect(ElMessage.success).not.toHaveBeenCalled()
    expect(hoisted.evictMetadataCacheMock).not.toHaveBeenCalled()
  })
})

describe('dbObject 节点 · 函数 / 存储过程', () => {
  it('函数菜单：DDL / 调用 / 复制名 / 删除函数', async () => {
    const w = await boot(nodes.mysqlFunction)
    await openMenu(w, 'calc_total')
    expect(topLevelLabels()).toEqual([
      '查看 DDL', '调用', '复制名', '删除函数',
      '更多工具与插件',
    ])
  })

  it('存储过程菜单：动作同函数，但文案是「执行」和「删除存储过程」', async () => {
    const w = await boot(nodes.mysqlProcedure)
    await openMenu(w, 'sp_sync')
    expect(topLevelLabels()).toEqual([
      '查看 DDL', '执行', '复制名', '删除存储过程',
      '更多工具与插件',
    ])
  })

  it('函数 查看 DDL → ddl tab 标题「函数 calc_total」', async () => {
    const w = await boot(nodes.mysqlFunction)
    await pick(w, 'calc_total', '查看 DDL')
    expect(createdTabs.at(-1)).toMatchObject({ mode: 'ddl', title: '函数 calc_total' })
    expect(createdTabs.at(-1).objectInfo).toMatchObject({ objectKind: 'function', objectName: 'calc_total' })
  })

  it('存储过程 查看 DDL → ddl tab 标题「存储过程 sp_sync」', async () => {
    const w = await boot(nodes.mysqlProcedure)
    await pick(w, 'sp_sync', '查看 DDL')
    expect(createdTabs.at(-1)).toMatchObject({ mode: 'ddl', title: '存储过程 sp_sync' })
  })

  it('调用 → 打开调用对话框，入参指向该函数', async () => {
    const w = await boot(nodes.mysqlFunction)
    await pick(w, 'calc_total', '调用')
    // 该对话框用的是 v-model（modelValue），入参是打平的 props 不是 context 对象
    expect(stubProp(w, 'RoutineExecutionDialog', 'modelValue')).toBe(true)
    expect(stubProp(w, 'RoutineExecutionDialog', 'dataSourceId')).toBe(1)
    expect(stubProp(w, 'RoutineExecutionDialog', 'dbType')).toBe('MYSQL')
    expect(stubProp(w, 'RoutineExecutionDialog', 'databaseName')).toBe('demo')
    expect(stubProp(w, 'RoutineExecutionDialog', 'routineName')).toBe('calc_total')
    expect(stubProp(w, 'RoutineExecutionDialog', 'objectKind')).toBe('function')
  })

  it('执行 → 同一个对话框，objectKind=procedure', async () => {
    const w = await boot(nodes.mysqlProcedure)
    await pick(w, 'sp_sync', '执行')
    expect(stubProp(w, 'RoutineExecutionDialog', 'modelValue')).toBe(true)
    expect(stubProp(w, 'RoutineExecutionDialog', 'routineName')).toBe('sp_sync')
    expect(stubProp(w, 'RoutineExecutionDialog', 'objectKind')).toBe('procedure')
  })

  it('调用 → 对话框点「执行」：先落到调用 tab，再按 SELECT 语句真执行并回填结果', async () => {
    hoisted.executeSelectMock.mockResolvedValue({
      success: true, sqlType: 'QUERY', status: 'success',
      columns: ['total'], data: [{ total: 1314 }], rowCount: 1, totalRows: 1, executionTime: 8,
    })
    const w = await boot(nodes.mysqlFunction)
    await pick(w, 'calc_total', '调用')
    // 参数收集在 RoutineExecutionDialog 内部，这里模拟它把最终 SQL 抛给 WorkbenchView
    await emitFromStub(w, 'RoutineExecutionDialog', 'execute', 'SELECT `demo`.`calc_total`(10) AS result;')
    await flushPromises()
    // 调用先建独立 tab，标题按函数取「调用 xxx」，历史与结果区行为和手写 SQL 一致
    expect(createdTabs.at(-1)).toMatchObject({
      mode: 'query', connectionId: 1, database: 'demo', title: '调用 calc_total',
      sql: 'SELECT `demo`.`calc_total`(10) AS result;',
    })
    // 函数调用生成 SELECT，和手写只读查询一致走分页接口（第二个参数是取消用的 AbortSignal）
    expect(hoisted.executeSelectMock).toHaveBeenCalledWith(
      expect.objectContaining({
        dataSourceId: 1, databaseName: 'demo', sql: 'SELECT `demo`.`calc_total`(10) AS result;',
      }),
      expect.anything(),
    )
    expect(hoisted.executeSqlMock).not.toHaveBeenCalled()
    expect(activeTab.resultState.columns.map((c: any) => c.prop)).toEqual(['total'])
    expect(activeTab.resultState.rows[0]).toMatchObject({ total: 1314 })
  })

  it('执行 → 存储过程点「执行」，tab 标题用「执行」前缀，结果回填', async () => {
    hoisted.executeSqlMock.mockResolvedValue({
      success: true, sqlType: 'QUERY', status: 'success',
      columns: ['affected'], data: [{ affected: 3 }], rowCount: 1, totalRows: 1, executionTime: 12,
    })
    const w = await boot(nodes.mysqlProcedure)
    await pick(w, 'sp_sync', '执行')
    await emitFromStub(w, 'RoutineExecutionDialog', 'execute', 'CALL `demo`.`sp_sync`(1);')
    await flushPromises()
    expect(createdTabs.at(-1)).toMatchObject({ title: '执行 sp_sync', sql: 'CALL `demo`.`sp_sync`(1);' })
    expect(hoisted.executeSqlMock).toHaveBeenCalledWith(
      expect.objectContaining({ sql: 'CALL `demo`.`sp_sync`(1);' }),
      expect.anything(),
    )
    expect(activeTab.resultState.rows[0]).toMatchObject({ affected: 3 })
  })

  it('调用 → 对话框点「在编辑器打开」：只建 tab 不执行，留给用户改参数', async () => {
    const w = await boot(nodes.mysqlFunction)
    await pick(w, 'calc_total', '调用')
    await emitFromStub(w, 'RoutineExecutionDialog', 'open-in-editor', 'SELECT `demo`.`calc_total`(?) AS result;')
    await flushPromises()
    expect(createdTabs.at(-1)).toMatchObject({
      title: '调用 calc_total', sql: 'SELECT `demo`.`calc_total`(?) AS result;',
    })
    expect(hoisted.executeSqlMock).not.toHaveBeenCalled()
    expect(hoisted.executeSelectMock).not.toHaveBeenCalled()
    expect(ElMessage.info).toHaveBeenCalledWith('已插入调用 SQL，确认参数后可执行')
  })

  it('执行报错 → 结果区显示原始报错', async () => {
    hoisted.executeSqlMock.mockResolvedValue({
      success: false, status: 'error', message: 'PROCEDURE demo.sp_sync does not exist',
      columns: [], data: [], rowCount: 0, executionTime: 1,
    })
    const w = await boot(nodes.mysqlProcedure)
    await pick(w, 'sp_sync', '执行')
    await emitFromStub(w, 'RoutineExecutionDialog', 'execute', 'CALL `demo`.`sp_sync`(1);')
    await flushPromises()
    expect(activeTab.resultState.rows ?? []).toHaveLength(0)
    expect(JSON.stringify(activeTab.resultState)).toContain('does not exist')
  })

  it('复制名 → 剪贴板写函数名', async () => {
    const w = await boot(nodes.mysqlFunction)
    await pick(w, 'calc_total', '复制名')
    expect(hoisted.clipboardWriteMock).toHaveBeenCalledWith('calc_total')
  })

  it('删除函数 → DROP FUNCTION IF EXISTS（带库名限定）', async () => {
    vi.spyOn(ElMessageBox, 'confirm').mockResolvedValue('confirm' as any)
    const w = await boot(nodes.mysqlFunction)
    await pick(w, 'calc_total', '删除函数')
    expect(hoisted.executeSqlMock).toHaveBeenCalledWith(expect.objectContaining({
      sql: 'DROP FUNCTION IF EXISTS `demo`.`calc_total`;',
    }))
    expect(ElMessage.success).toHaveBeenCalledWith('函数 calc_total 已删除')
  })

  it('删除存储过程 → DROP PROCEDURE IF EXISTS', async () => {
    vi.spyOn(ElMessageBox, 'confirm').mockResolvedValue('confirm' as any)
    const w = await boot(nodes.mysqlProcedure)
    await pick(w, 'sp_sync', '删除存储过程')
    expect(hoisted.executeSqlMock).toHaveBeenCalledWith(expect.objectContaining({
      sql: 'DROP PROCEDURE IF EXISTS `demo`.`sp_sync`;',
    }))
    expect(ElMessage.success).toHaveBeenCalledWith('存储过程 sp_sync 已删除')
  })

  it('删除失败 → 弹后端错误信息', async () => {
    vi.spyOn(ElMessageBox, 'confirm').mockResolvedValue('confirm' as any)
    hoisted.executeSqlMock.mockRejectedValue(new Error('权限不足'))
    const w = await boot(nodes.mysqlFunction)
    await pick(w, 'calc_total', '删除函数')
    expect(ElMessage.error).toHaveBeenCalledWith('权限不足')
  })
})

describe('dbObject 节点 · Oracle 程序包', () => {
  it('包规范只开放两项：查看 DDL / 复制名', async () => {
    const w = await boot(nodes.oraclePackage)
    await openMenu(w, '包规范')
    // package 不在 CONTEXT_SCOPE_BY_TARGET 里，所以没有「更多工具与插件」尾项
    expect(topLevelLabels()).toEqual(['查看 DDL', '复制名'])
  })

  it('查看 DDL → 标题用 objectInfo.name 而不是显示名「包规范」', async () => {
    const w = await boot(nodes.oraclePackage)
    await pick(w, '包规范', '查看 DDL')
    expect(createdTabs.at(-1)).toMatchObject({ mode: 'ddl', title: '包规范 ORDER_PKG', connectionId: 4 })
    expect(createdTabs.at(-1).objectInfo).toMatchObject({
      objectKind: 'package', objectName: 'ORDER_PKG', dbName: 'HR', schemaName: 'HR',
    })
  })

  it('复制名 → 复制真实包名 ORDER_PKG，与 DDL 标题口径一致', async () => {
    const w = await boot(nodes.oraclePackage)
    await pick(w, '包规范', '复制名')
    // copy-name 回落 objectInfo.name，否则复制出来是中文显示名「包规范」，粘到 SQL 里必错
    expect(hoisted.clipboardWriteMock).toHaveBeenCalledWith('ORDER_PKG')
  })

  it('普通对象「复制名」仍复制节点名（objectInfo 缺失时不受影响）', async () => {
    const w = await boot(nodes.mysqlView)
    await pick(w, 'v_orders', '复制名')
    expect(hoisted.clipboardWriteMock).toHaveBeenCalledWith('v_orders')
  })
})

describe('dbObject 节点 · 触发器', () => {
  it('MySQL 触发器不显示启用/禁用（能力矩阵只放给 Oracle 系）', async () => {
    const w = await boot(nodes.mysqlTrigger)
    await openMenu(w, 'trg_orders_bi')
    expect(topLevelLabels()).toEqual([
      '查看 DDL', '复制名', '删除触发器',
      '更多工具与插件',
    ])
    expect(topLevelLabels()).not.toContain('启用触发器')
    expect(topLevelLabels()).not.toContain('禁用触发器')
  })

  it('查看 DDL → ddl tab 标题「触发器 trg_orders_bi」', async () => {
    const w = await boot(nodes.mysqlTrigger)
    await pick(w, 'trg_orders_bi', '查看 DDL')
    expect(createdTabs.at(-1)).toMatchObject({ mode: 'ddl', title: '触发器 trg_orders_bi' })
  })

  it('删除触发器 → DROP TRIGGER IF EXISTS', async () => {
    vi.spyOn(ElMessageBox, 'confirm').mockResolvedValue('confirm' as any)
    const w = await boot(nodes.mysqlTrigger)
    await pick(w, 'trg_orders_bi', '删除触发器')
    expect(hoisted.executeSqlMock).toHaveBeenCalledWith(expect.objectContaining({
      sql: 'DROP TRIGGER IF EXISTS `demo`.`trg_orders_bi`;',
    }))
    // MySQL 的 DROP TRIGGER 只要名字，不该为 ON 子句多查一次父表
    expect(hoisted.getTriggerTableMock).not.toHaveBeenCalled()
    expect(ElMessage.success).toHaveBeenCalledWith('触发器 trg_orders_bi 已删除')
  })

  it('Oracle 触发器有启用/禁用，发 ALTER TRIGGER ... ENABLE', async () => {
    const oracleTrigger = {
      id: 'trg-4-HR-TRG_AUDIT', name: 'TRG_AUDIT', nodeKind: 'dbObject', objectKind: 'trigger',
      connId: 4, dbType: 'ORACLE', dbName: 'HR', schemaName: 'HR', isLeaf: true,
    }
    const w = await boot(oracleTrigger)
    await openMenu(w, 'TRG_AUDIT')
    expect(topLevelLabels()).toContain('启用触发器')
    expect(topLevelLabels()).toContain('禁用触发器')
    await clickItem('启用触发器')
    await flushPromises()
    expect(hoisted.executeSqlMock).toHaveBeenCalledWith({
      dataSourceId: 4, databaseName: 'HR', schemaName: 'HR',
      sql: 'ALTER TRIGGER "TRG_AUDIT" ENABLE;',
    })
    expect(ElMessage.success).toHaveBeenCalledWith('触发器已启用')
  })

  it('Oracle 禁用触发器 → ALTER TRIGGER ... DISABLE', async () => {
    const oracleTrigger = {
      id: 'trg-4-HR-TRG_AUDIT', name: 'TRG_AUDIT', nodeKind: 'dbObject', objectKind: 'trigger',
      connId: 4, dbType: 'ORACLE', dbName: 'HR', schemaName: 'HR', isLeaf: true,
    }
    const w = await boot(oracleTrigger)
    await pick(w, 'TRG_AUDIT', '禁用触发器')
    expect(hoisted.executeSqlMock).toHaveBeenCalledWith(expect.objectContaining({
      sql: 'ALTER TRIGGER "TRG_AUDIT" DISABLE;',
    }))
    expect(ElMessage.success).toHaveBeenCalledWith('触发器已禁用')
  })
})

describe('右侧 SQL 文件 Dock 集成', () => {
  it('在 SQL 文件与 AI 之间切换时复用第四列，并在 SQL 显隐后重排编辑器', async () => {
    localStorage.setItem('workbench.aiPanelCollapsed', 'true')
    localStorage.setItem('workbench.aiPanelWidth', '610')
    localStorage.removeItem('workbench.sqlFilesPanelWidth')
    hoisted.listSavedQueriesMock.mockResolvedValueOnce([{
      id: 11,
      name: '日报查询',
      sqlContent: 'select count(*) from orders',
      dataSourceId: 1,
      databaseName: 'demo',
      updateTime: '2026-07-30T10:00:00Z',
    }])
    const boundTab = {
      id: 'bound-query', modelUri: 'inmemory://bound-query', mode: 'query', savedQueryId: 11,
      title: '已改名', sql: 'select dirty draft', savedSql: 'select old',
      connectionId: 1, database: 'demo', schemaName: undefined,
    }
    openTabs.push(boundTab)
    const w = await boot()
    const body = w.get('.body')
    const aiPanel = w.findComponent({ name: 'AiUnifiedPanel' })
    const savedPanel = w.findComponent({ name: 'SavedQueriesPanel' })
    const editor = hoisted.createEditorMock.mock.results[0]?.value
    const rightColumnWidth = () => (body.element as HTMLElement).style.getPropertyValue('--ai-shell-width')

    expect(aiPanel.element.parentElement).toBe(body.element)
    expect(savedPanel.element.parentElement).toBe(body.element)
    expect(aiPanel.classes()).toContain('workbench-right-panel')
    expect(savedPanel.classes()).toContain('workbench-right-panel')
    expect(w.get('.wb-workspace-row').element.contains(savedPanel.element)).toBe(false)
    expect(aiPanel.props('collapsed')).toBe(true)
    expect(aiPanel.props('width')).toBe(610)
    expect(savedPanel.props('visible')).toBe(false)
    expect(savedPanel.props('width')).toBe(360)
    expect(rightColumnWidth()).toBe('0px')

    editor.layout.mockClear()
    aiPanel.vm.$emit('toggle-sql-files')
    await nextTick()
    await nextTick()
    expect(savedPanel.props('visible')).toBe(true)
    expect(savedPanel.props('width')).toBe(360)
    expect(aiPanel.props('collapsed')).toBe(true)
    expect(aiPanel.props('sqlFilesActive')).toBe(true)
    expect(rightColumnWidth()).toBe('360px')
    expect(editor.layout).toHaveBeenCalled()

    aiPanel.vm.$emit('toggle')
    await nextTick()
    expect(savedPanel.props('visible')).toBe(false)
    expect(aiPanel.props('collapsed')).toBe(false)
    expect(rightColumnWidth()).toBe('610px')

    aiPanel.vm.$emit('toggle-sql-files')
    await nextTick()
    expect(savedPanel.props('visible')).toBe(true)
    expect(aiPanel.props('collapsed')).toBe(true)
    expect(rightColumnWidth()).toBe('360px')

    hoisted.createTabMock.mockClear()
    savedPanel.vm.$emit('open-saved-query', (savedPanel.props('queries') as any[])[0])
    await nextTick()
    expect(hoisted.switchTabMock).toHaveBeenCalledWith(boundTab.id)
    expect(hoisted.createTabMock).not.toHaveBeenCalled()
    expect(boundTab.sql).toBe('select dirty draft')

    editor.layout.mockClear()
    savedPanel.vm.$emit('close')
    await nextTick()
    await nextTick()
    expect(savedPanel.props('visible')).toBe(false)
    expect(aiPanel.props('collapsed')).toBe(true)
    expect(rightColumnWidth()).toBe('0px')
    expect(editor.layout).toHaveBeenCalled()
    localStorage.removeItem('workbench.aiPanelWidth')
    localStorage.removeItem('workbench.sqlFilesPanelWidth')
  })

  it('将两个右侧面板固定为 body 的同一 Grid 单元', () => {
    const source = readFileSync('src/views/WorkbenchView.vue', 'utf8').replace(/\r\n/g, '\n')
    const panelSource = readFileSync('src/components/workbench/SavedQueriesPanel.vue', 'utf8').replace(/\r\n/g, '\n')
    const workspaceMarkup = source.match(/<div class="wb-workspace-row">[\s\S]*?<\/main>/)?.[0]
    const rightPanelRule = source.match(/\.workbench-right-panel\s*\{([\s\S]*?)\n\}/)?.[1]

    expect(workspaceMarkup).toContain('class="wb-tab-content"')
    expect(workspaceMarkup).not.toContain('<SavedQueriesPanel')
    expect(source).toMatch(/<\/main>\s*<SavedQueriesPanel\s+class="workbench-right-panel"[\s\S]*?\/>\s*<AiUnifiedPanel\s+class="workbench-right-panel"/)
    expect(rightPanelRule?.trim().split('\n').map(line => line.trim())).toEqual([
      'grid-column: 4;',
      'grid-row: 1;',
      'min-width: 0;',
      'min-height: 0;',
    ])
    expect(panelSource).toContain('position: relative;')
    expect(panelSource).toContain('border-radius: 0;')
    expect(panelSource).toContain('box-shadow: none;')
    expect(panelSource).not.toContain('position: fixed;')
  })

  it('拖动同步第四列与 SQL 文件宽度，且不改变 AI 宽度', async () => {
    localStorage.setItem('workbench.aiPanelCollapsed', 'true')
    localStorage.setItem('workbench.aiPanelWidth', '610')
    localStorage.removeItem('workbench.sqlFilesPanelWidth')
    const w = await boot()
    const body = w.get('.body')
    const aiPanel = w.findComponent({ name: 'AiUnifiedPanel' })
    const savedPanel = w.findComponent({ name: 'SavedQueriesPanel' })
    const rightColumnWidth = () => (body.element as HTMLElement).style.getPropertyValue('--ai-shell-width')

    aiPanel.vm.$emit('toggle-sql-files')
    await nextTick()
    savedPanel.vm.$emit('resize', new MouseEvent('mousedown', { clientX: 500 }))
    window.dispatchEvent(new MouseEvent('mousemove', { clientX: 250 }))
    window.dispatchEvent(new MouseEvent('mouseup'))
    await nextTick()

    expect(savedPanel.props('width')).toBe(560)
    expect(rightColumnWidth()).toBe('560px')
    expect(aiPanel.props('width')).toBe(610)
    expect(localStorage.getItem('workbench.sqlFilesPanelWidth')).toBe('560')
    expect(localStorage.getItem('workbench.aiPanelWidth')).toBe('610')

    savedPanel.vm.$emit('resize', new MouseEvent('mousedown', { clientX: 500 }))
    window.dispatchEvent(new MouseEvent('mousemove', { clientX: 900 }))
    window.dispatchEvent(new MouseEvent('mouseup'))
    await nextTick()

    expect(savedPanel.props('width')).toBe(280)
    expect(rightColumnWidth()).toBe('280px')
    expect(aiPanel.props('width')).toBe(610)
    expect(localStorage.getItem('workbench.sqlFilesPanelWidth')).toBe('280')
    localStorage.removeItem('workbench.aiPanelWidth')
    localStorage.removeItem('workbench.sqlFilesPanelWidth')
  })

  it('reopens a local file by root and relative path without reading over its dirty tab', async () => {
    const root = {
      rootPath: 'C:/team/sql', name: 'team-sql',
      entries: [{ name: 'daily.sql', relativePath: 'reports/daily.sql', kind: 'file', size: 20 }],
    }
    hoisted.restoreLocalSqlRootsMock.mockResolvedValueOnce([root])
    const dirtyLocalTab = {
      id: 'local-dirty', modelUri: 'inmemory://local-dirty', mode: 'query', title: 'daily.sql',
      sql: 'select dirty local', savedSql: 'select old local', connectionId: 1, database: 'demo',
      localSqlRootPath: root.rootPath, localSqlRelativePath: root.entries[0].relativePath,
    }
    openTabs.push(dirtyLocalTab)
    const w = await boot()
    const savedPanel = w.findComponent({ name: 'SavedQueriesPanel' })
    hoisted.createTabMock.mockClear()
    hoisted.readLocalSqlForOpenMock.mockClear()

    savedPanel.vm.$emit('open-local-file', root, root.entries[0])
    await flushPromises()

    expect(hoisted.switchTabMock).toHaveBeenCalledWith(dirtyLocalTab.id)
    expect(hoisted.readLocalSqlForOpenMock).not.toHaveBeenCalled()
    expect(hoisted.createTabMock).not.toHaveBeenCalled()
    expect(dirtyLocalTab.sql).toBe('select dirty local')
    expect(editorText).toBe('select dirty local')
  })
})

describe('dbObject 节点 · 已保存查询', () => {
  it('菜单只有四项：打开 / 重命名 / 删除', async () => {
    const w = await boot(nodes.savedQuery)
    await openMenu(w, '日报查询')
    expect(topLevelLabels()).toEqual(['打开', '重命名', '删除', '更多工具与插件'])
  })

  it('打开 → 建 tab、SQL 进编辑器、切成活动 tab，用户能接着执行', async () => {
    const w = await boot(nodes.savedQuery)
    await pick(w, '日报查询', '打开')
    await flushPromises()
    const tab = createdTabs.at(-1)!
    expect(tab).toMatchObject({
      mode: 'query', connectionId: 1, database: 'demo', savedQueryId: 11,
      title: '日报查询', sql: 'select count(*) from orders',
    })
    // createTab 本身就会把新 tab 设为活动 tab，随后 syncEditorToActiveTab 把 SQL 灌进编辑器；
    // 编辑器里应是这条查询，而不是上一个 tab 的 select 1
    expect(activeTab.id).toBe(tab.id)
    expect(editorText).toBe('select count(*) from orders')
    // 从库里读出来的查询算「已保存」，标脏点不该亮
    expect(hoisted.markTabSavedMock).toHaveBeenCalledWith(tab.id)
  })

  it('重复打开已绑定 tab → 只切换，不覆盖其中未保存的 SQL', async () => {
    const boundTab = {
      id: 'bound-query', modelUri: 'inmemory://bound-query', mode: 'query', savedQueryId: 11,
      title: '已改名', sql: 'select dirty draft', savedSql: 'select old',
      connectionId: 1, database: 'demo', schemaName: undefined,
    }
    openTabs.push(boundTab)
    const w = await boot(nodes.savedQuery)
    hoisted.createTabMock.mockClear()
    hoisted.updateTabSqlMock.mockClear()
    hoisted.markTabSavedMock.mockClear()

    await pick(w, '日报查询', '打开')

    expect(hoisted.switchTabMock).toHaveBeenCalledWith(boundTab.id)
    expect(hoisted.createTabMock).not.toHaveBeenCalled()
    expect(hoisted.updateTabSqlMock).not.toHaveBeenCalled()
    expect(hoisted.markTabSavedMock).not.toHaveBeenCalled()
    expect(boundTab.sql).toBe('select dirty draft')
    expect(editorText).toBe('select dirty draft')
  })

  it('重复打开旧 tab → 补绑定查询 id 后切换，不覆盖 dirty SQL', async () => {
    const legacyTab = {
      id: 'legacy-query', modelUri: 'inmemory://legacy-query', mode: 'query',
      title: '日报查询', sql: 'select legacy dirty', savedSql: 'select old',
      connectionId: 1, database: 'demo', schemaName: undefined,
    }
    openTabs.push(legacyTab)
    const w = await boot(nodes.savedQuery)
    hoisted.updateTabSqlMock.mockClear()
    hoisted.markTabSavedMock.mockClear()

    await pick(w, '日报查询', '打开')

    expect(hoisted.setSavedQueryIdMock).toHaveBeenCalledWith(legacyTab.id, 11)
    expect(hoisted.switchTabMock).toHaveBeenCalledWith(legacyTab.id)
    expect(hoisted.updateTabSqlMock).not.toHaveBeenCalled()
    expect(hoisted.markTabSavedMock).not.toHaveBeenCalled()
    expect(legacyTab.sql).toBe('select legacy dirty')
  })

  it('打开后执行 → SQL 原样提交到只读分页接口，结果落回该 tab', async () => {
    hoisted.executeSelectMock.mockResolvedValue({
      success: true, sqlType: 'QUERY', status: 'success',
      columns: ['cnt'], data: [{ cnt: 42 }], rowCount: 1, totalRows: 1, executionTime: 5,
    })
    const w = await boot(nodes.savedQuery)
    await pick(w, '日报查询', '打开')
    await flushPromises()
    // 走用户真实入口：点工具栏的「执行」按钮
    await clickRunButton(w)
    expect(hoisted.executeSelectMock).toHaveBeenCalledWith(
      expect.objectContaining({ dataSourceId: 1, sql: 'select count(*) from orders' }),
      expect.anything(),
    )
    // 结果真的进了这个 tab：列名和数值都对
    expect(activeTab.resultState.columns.map((c: any) => c.prop ?? c)).toContain('cnt')
    expect(JSON.stringify(activeTab.resultState.rows)).toContain('42')
  })

  it('重命名 → updateSavedQuery(id, {name}) 并优先同步已绑定 tab', async () => {
    const boundTab = {
      id: 'bound-query', modelUri: 'inmemory://bound-query', mode: 'query', savedQueryId: 11,
      title: '旧标题', sql: 'select dirty draft', savedSql: 'select old',
      connectionId: 1, database: 'demo', schemaName: undefined,
    }
    openTabs.push(boundTab)
    vi.spyOn(ElMessageBox, 'prompt').mockResolvedValue({ value: '日报查询V2' } as any)
    const w = await boot(nodes.savedQuery)
    await pick(w, '日报查询', '重命名')
    await flushPromises()
    expect(hoisted.updateSavedQueryMock).toHaveBeenCalledWith(11, { name: '日报查询V2' })
    expect(boundTab.title).toBe('日报查询V2')
    expect(ElMessage.success).toHaveBeenCalledWith('已重命名为：日报查询V2')
  })

  it('重命名撞名 → 直接拒绝，不打接口', async () => {
    hoisted.listSavedQueriesMock.mockResolvedValue([
      { id: 11, name: '日报查询', sql: 'select 1', connectionId: 1, database: 'demo' },
      { id: 12, name: '周报查询', sql: 'select 2', connectionId: 1, database: 'demo' },
    ])
    vi.spyOn(ElMessageBox, 'prompt').mockResolvedValue({ value: '周报查询' } as any)
    const w = await boot(nodes.savedQuery)
    await pick(w, '日报查询', '重命名')
    await flushPromises()
    expect(hoisted.updateSavedQueryMock).not.toHaveBeenCalled()
    expect(ElMessage.warning).toHaveBeenCalledWith('同一库下已存在同名查询')
  })

  it('删除 → 确认后 deleteSavedQuery(id) 并解除已打开 tab 绑定', async () => {
    activeTab.savedQueryId = 11
    vi.spyOn(ElMessageBox, 'confirm').mockResolvedValue('confirm' as any)
    const w = await boot(nodes.savedQuery)
    await pick(w, '日报查询', '删除')
    await flushPromises()
    expect(hoisted.deleteSavedQueryMock).toHaveBeenCalledWith(11)
    expect(hoisted.setSavedQueryIdMock).toHaveBeenCalledWith(activeTab.id, undefined)
    expect(activeTab.savedQueryId).toBeUndefined()
    expect(ElMessage.success).toHaveBeenCalledWith('已删除查询')
  })

  it('删除取消 → 不打删除接口', async () => {
    vi.spyOn(ElMessageBox, 'confirm').mockRejectedValue('cancel')
    const w = await boot(nodes.savedQuery)
    await pick(w, '日报查询', '删除')
    await flushPromises()
    expect(hoisted.deleteSavedQueryMock).not.toHaveBeenCalled()
  })
})

describe('编辑器保存查询', () => {
  it('create 完成前不标记，成功后绑定 id、持久化并提示成功', async () => {
    Object.assign(activeTab, { title: '新查询', sql: 'select 1', savedSql: 'select 1' })
    const w = await boot()
    editorText = 'select 2'
    let resolveCreate!: (value: any) => void
    hoisted.createSavedQueryMock.mockReturnValueOnce(new Promise(resolve => { resolveCreate = resolve }))
    hoisted.markTabSavedMock.mockClear()

    await clickSaveButton(w)

    expect(hoisted.createSavedQueryMock).toHaveBeenCalledWith({
      name: '新查询', sqlContent: 'select 2', dataSourceId: 1,
      databaseName: 'demo', schemaName: 'public',
    })
    expect(hoisted.markTabSavedMock).not.toHaveBeenCalled()

    resolveCreate({ id: 12 })
    await flushPromises()
    await nextTick()

    expect(hoisted.setSavedQueryIdMock).toHaveBeenCalledWith('tab-1', 12)
    expect(hoisted.markTabSavedMock).toHaveBeenCalledWith('tab-1')
    expect(hoisted.persistToLocalStorageMock).toHaveBeenCalled()
    expect(ElMessage.success).toHaveBeenCalledWith('已保存')
  })

  it('已绑定查询按 id 更新名称与 SQL，不按上下文另建', async () => {
    Object.assign(activeTab, {
      title: '日报查询', sql: 'select old', savedSql: 'select old', savedQueryId: 11,
    })
    const w = await boot()
    editorText = 'select updated'

    await clickSaveButton(w)

    expect(hoisted.updateSavedQueryMock).toHaveBeenCalledWith(11, {
      name: '日报查询', sqlContent: 'select updated',
    })
    expect(hoisted.createSavedQueryMock).not.toHaveBeenCalled()
    expect(hoisted.setSavedQueryIdMock).toHaveBeenCalledWith('tab-1', 11)
    expect(hoisted.markTabSavedMock).toHaveBeenCalledWith('tab-1')
    expect(ElMessage.success).toHaveBeenCalledWith('已保存')
  })

  it('创建失败不标记、不持久化、不提示成功并保持 dirty', async () => {
    Object.assign(activeTab, { title: '失败查询', sql: 'select old', savedSql: 'select old' })
    const w = await boot()
    editorText = 'select dirty'
    hoisted.createSavedQueryMock.mockRejectedValueOnce(new Error('network down'))

    await clickSaveButton(w)

    expect(activeTab.sql).toBe('select dirty')
    expect(activeTab.savedSql).toBe('select old')
    expect(hoisted.markTabSavedMock).not.toHaveBeenCalled()
    expect(hoisted.persistToLocalStorageMock).not.toHaveBeenCalled()
    expect(ElMessage.success).not.toHaveBeenCalledWith('已保存')
    expect(ElMessage.error).toHaveBeenCalledWith('保存失败：network down')
  })

  it('本地 tab 最前分流到 writeSqlFile，成功后标记、持久化且不调用 saved_query', async () => {
    Object.assign(activeTab, {
      title: 'daily.sql', sql: 'select old', savedSql: 'select old',
      localSqlRootPath: 'C:/team/sql', localSqlRelativePath: 'reports/daily.sql',
      connectionId: null, database: '',
    })
    const w = await boot()
    editorText = 'select local updated'

    await clickSaveButton(w)

    expect(hoisted.writeLocalSqlFileMock).toHaveBeenCalledWith(
      'C:/team/sql', 'reports/daily.sql', 'select local updated'
    )
    expect(hoisted.createSavedQueryMock).not.toHaveBeenCalled()
    expect(hoisted.updateSavedQueryMock).not.toHaveBeenCalled()
    expect(hoisted.markTabSavedMock).toHaveBeenCalledWith('tab-1')
    expect(hoisted.persistToLocalStorageMock).toHaveBeenCalled()
    expect(activeTab.savedSql).toBe('select local updated')
  })

  it('本地写回失败保持 dirty，且不触发 saved_query 或持久化', async () => {
    Object.assign(activeTab, {
      title: 'daily.sql', sql: 'select old', savedSql: 'select old',
      localSqlRootPath: 'C:/team/sql', localSqlRelativePath: 'reports/daily.sql',
    })
    hoisted.writeLocalSqlFileMock.mockResolvedValueOnce({ success: false, error: 'disk full' })
    const w = await boot()
    editorText = 'select dirty local'

    await clickSaveButton(w)

    expect(activeTab.sql).toBe('select dirty local')
    expect(activeTab.savedSql).toBe('select old')
    expect(hoisted.markTabSavedMock).not.toHaveBeenCalled()
    expect(hoisted.persistToLocalStorageMock).not.toHaveBeenCalled()
    expect(hoisted.createSavedQueryMock).not.toHaveBeenCalled()
    expect(hoisted.updateSavedQueryMock).not.toHaveBeenCalled()
    expect(ElMessage.error).toHaveBeenCalledWith('保存本地 SQL 文件失败：disk full')
  })
})

describe('dbObject 节点 · Redis Key', () => {
  it('菜单只有三项：打开 Key / 复制 Key / 删除 Key', async () => {
    const w = await boot(nodes.redisKey)
    await openMenu(w, 'user:1')
    expect(topLevelLabels()).toEqual(['打开 Key', '复制 Key', '删除 Key'])
  })

  it('打开 Key → 建 redis 模式 tab 且库索引取自 dbName，交给 RedisKeyTab 取值', async () => {
    const w = await boot(nodes.redisKey)
    await pick(w, 'user:1', '打开 Key')
    expect(createdTabs.at(-1)).toMatchObject({
      mode: 'redis', connectionId: 2, database: '0', title: 'user:1',
    })
    // key 详情由 tab 组件自己拉，右键这一步不该直接发命令
    expect(hoisted.redisExecuteMock).not.toHaveBeenCalled()
  })

  it('打开 Key → 同 key 再点一次复用已有 redis tab', async () => {
    const w = await boot(nodes.redisKey)
    await pick(w, 'user:1', '打开 Key')
    const firstTab = createdTabs.at(-1)!
    const count = createdTabs.length
    openTabs.push(firstTab)
    await pick(w, 'user:1', '打开 Key')
    expect(createdTabs).toHaveLength(count)
    expect(hoisted.switchTabMock).toHaveBeenCalledWith(firstTab.id)
  })

  it('复制 Key → 剪贴板写 key 名', async () => {
    const w = await boot(nodes.redisKey)
    await pick(w, 'user:1', '复制 Key')
    expect(hoisted.clipboardWriteMock).toHaveBeenCalledWith('user:1')
  })

  it('删除 Key → 确认后发 DEL 命令并提示', async () => {
    vi.spyOn(ElMessageBox, 'confirm').mockResolvedValue('confirm' as any)
    const w = await boot(nodes.redisKey)
    await pick(w, 'user:1', '删除 Key')
    await flushPromises()
    expect(hoisted.redisExecuteMock).toHaveBeenCalledWith({
      dataSourceId: 2, db: 0, command: 'DEL user:1',
    })
    expect(ElMessage.success).toHaveBeenCalledWith('Key "user:1" 已删除')
  })

  it('删除 Key 取消 → 不发命令', async () => {
    vi.spyOn(ElMessageBox, 'confirm').mockRejectedValue('cancel')
    const w = await boot(nodes.redisKey)
    await pick(w, 'user:1', '删除 Key')
    await flushPromises()
    expect(hoisted.redisExecuteMock).not.toHaveBeenCalled()
  })
})

describe('table 节点 · MongoDB 集合', () => {
  it('菜单是 Mongo 专属五项，没有 SELECT/DDL/导入导出', async () => {
    const w = await boot(nodes.mongoCollection)
    await openMenu(w, 'users')
    expect(topLevelLabels()).toEqual([
      '打开查询', '生成 find()', '生成 countDocuments()', '复制集合名', '删除集合',
      '更多工具与插件',
    ])
  })

  it('生成 find() → 落到绑定 mongo-app/app 的查询 tab，编辑器里是 find 脚本', async () => {
    const w = await boot(nodes.mongoCollection)
    await pick(w, 'users', '生成 find()')
    expect(editorText).toContain('db.users.find({}).limit(20)')
    // 活动 tab 默认是 mysql-main/demo，mongo 语法绝不能插进它的编辑器
    expect(createdTabs[createdTabs.length - 1]).toMatchObject({ mode: 'query', connectionId: 5, database: 'app' })
  })

  it('生成 countDocuments() → 同样落到绑定 mongo-app/app 的查询 tab', async () => {
    const w = await boot(nodes.mongoCollection)
    await pick(w, 'users', '生成 countDocuments()')
    expect(editorText).toContain('db.users.countDocuments({})')
    expect(createdTabs[createdTabs.length - 1]).toMatchObject({ mode: 'query', connectionId: 5, database: 'app' })
  })

  it('生成 find() 后执行 → 走 mongoExecute（不是 JDBC），文档按字段列回填结果区', async () => {
    hoisted.mongoExecuteMock.mockResolvedValue({
      success: true, columns: ['_id', 'name', 'age'],
      data: [
        { _id: '65f0a1', name: 'alice', age: 30 },
        { _id: '65f0a2', name: 'bob', age: null },
      ],
      rowCount: 2, executionTime: 7,
    })
    const w = await boot(nodes.mongoDatabase, nodes.mongoCollection)
    // 先在 Mongo 库上开 SQL 窗口，执行上下文才是 mongo-app/app（runSql 靠 dbType 分流）
    await pick(w, 'app', '打开 SQL 窗口')
    await pick(w, 'users', '生成 find()')
    await clickRunButton(w)
    expect(hoisted.mongoExecuteMock).toHaveBeenCalledWith({
      dataSourceId: 5, database: 'app', script: 'db.users.find({}).limit(20)',
    })
    // Mongo 不该落到关系型执行接口
    expect(hoisted.executeSqlMock).not.toHaveBeenCalled()
    expect(hoisted.executeSelectMock).not.toHaveBeenCalled()
    const state = activeTab.resultState
    expect(state.breadcrumb).toBe('MongoDB · 执行结果')
    expect(state.dataKind).toBe('mongo')
    expect(state.readOnly).toBe(true)
    expect(state.columns.map((c: any) => c.prop)).toEqual(['_id', 'name', 'age'])
    expect(state.rows).toHaveLength(2)
    expect(state.rows[0]).toMatchObject({ _id: '65f0a1', name: 'alice', age: 30 })
    expect(state.rows[1]).toMatchObject({ _id: '65f0a2', name: 'bob', age: null })
  })

  it('生成 countDocuments() 后执行 → 单值结果也照样回填成一行一列', async () => {
    hoisted.mongoExecuteMock.mockResolvedValue({
      success: true, columns: ['count'], data: [{ count: 128 }],
      rowCount: 1, executionTime: 3,
    })
    const w = await boot(nodes.mongoDatabase, nodes.mongoCollection)
    await pick(w, 'app', '打开 SQL 窗口')
    await pick(w, 'users', '生成 countDocuments()')
    await clickRunButton(w)
    expect(hoisted.mongoExecuteMock).toHaveBeenCalledWith({
      dataSourceId: 5, database: 'app', script: 'db.users.countDocuments({})',
    })
    expect(activeTab.resultState.columns.map((c: any) => c.prop)).toEqual(['count'])
    expect(activeTab.resultState.rows[0]).toMatchObject({ count: 128 })
  })

  it('执行报错 → 结果区显示 Mongo 原始报错，不残留上一次的行', async () => {
    hoisted.mongoExecuteMock.mockResolvedValue({
      success: false, message: 'ns not found: app.users', columns: [], data: [], rowCount: 0,
    })
    const w = await boot(nodes.mongoDatabase, nodes.mongoCollection)
    await pick(w, 'app', '打开 SQL 窗口')
    await pick(w, 'users', '生成 find()')
    await clickRunButton(w)
    expect(activeTab.resultState.kind).toBe('code')
    expect(activeTab.resultState.code).toBe('ns not found: app.users')
    expect(activeTab.resultState.rows).toHaveLength(0)
  })

  it('打开查询（活动 tab 已绑定同 mongo 连接同库）→ 原地写入，不建新 tab', async () => {
    const w = await boot(nodes.mongoDatabase, nodes.mongoCollection)
    await pick(w, 'app', '打开 SQL 窗口')
    const before = createdTabs.length
    await pick(w, 'users', '打开查询')
    expect(editorText).toBe('db.users.find({}).limit(20)')
    expect(activeTab.sql).toBe('db.users.find({}).limit(20)')
    expect(createdTabs).toHaveLength(before)
  })

  it('打开查询（活动 tab 是其他连接）→ 新建绑定 mongo-app/app 的查询 tab，不污染原 tab', async () => {
    Object.assign(activeTab, { connectionId: 4, database: 'HR', schemaName: 'HR' })
    const w = await boot(nodes.mongoCollection)
    await pick(w, 'users', '打开查询')
    const mongoTab = createdTabs[createdTabs.length - 1]
    expect(mongoTab).toMatchObject({ mode: 'query', connectionId: 5, database: 'app' })
    expect(activeTab.id).toBe(mongoTab.id)
    expect(editorText).toBe('db.users.find({}).limit(20)')
  })

  it('混合态回归：Oracle tab 上点集合后执行 → 走 mongoExecute，绝不发给 JDBC（ORA-17034 根因）', async () => {
    Object.assign(activeTab, { connectionId: 4, database: 'HR', schemaName: 'HR' })
    const w = await boot(nodes.mongoCollection)
    await pick(w, 'users', '打开查询')
    await clickRunButton(w)
    expect(hoisted.mongoExecuteMock).toHaveBeenCalledWith({
      dataSourceId: 5, database: 'app', script: 'db.users.find({}).limit(20)',
    })
    expect(hoisted.executeSqlMock).not.toHaveBeenCalled()
    expect(hoisted.executeSelectMock).not.toHaveBeenCalled()
  })

  it('复制集合名 → 剪贴板写集合名', async () => {
    const w = await boot(nodes.mongoCollection)
    await pick(w, 'users', '复制集合名')
    expect(hoisted.clipboardWriteMock).toHaveBeenCalledWith('users')
  })

  it('删除集合 → 走 mongoExecute 的 db.users.drop()，不发 SQL', async () => {
    vi.spyOn(ElMessageBox, 'confirm').mockResolvedValue('confirm' as any)
    const w = await boot(nodes.mongoCollection)
    await pick(w, 'users', '删除集合')
    await flushPromises()
    expect(hoisted.mongoExecuteMock).toHaveBeenCalledWith({
      dataSourceId: 5, database: 'app', script: 'db.users.drop()',
    })
    expect(hoisted.executeSqlMock).not.toHaveBeenCalled()
    expect(ElMessage.success).toHaveBeenCalledWith('集合 users 已删除')
  })

  it('删除集合取消 → 什么都不发', async () => {
    vi.spyOn(ElMessageBox, 'confirm').mockRejectedValue('cancel')
    const w = await boot(nodes.mongoCollection)
    await pick(w, 'users', '删除集合')
    await flushPromises()
    expect(hoisted.mongoExecuteMock).not.toHaveBeenCalled()
  })
})

describe('meta / packageGroup 节点', () => {
  it('列节点（meta）只有复制名 + 刷新', async () => {
    const w = await boot(nodes.metaNode)
    await openMenu(w, 'id')
    expect(topLevelLabels()).toEqual(['复制名', '刷新'])
  })

  it('meta 复制名 → 剪贴板写列名', async () => {
    const w = await boot(nodes.metaNode)
    await pick(w, 'id', '复制名')
    expect(hoisted.clipboardWriteMock).toHaveBeenCalledWith('id')
  })

  it('程序包分组节点只有复制程序包名 + 刷新', async () => {
    const w = await boot(nodes.packageGroup)
    await openMenu(w, 'ORDER_PKG')
    expect(topLevelLabels()).toEqual(['复制程序包名', '刷新'])
  })

  it('packageGroup 复制程序包名 → 剪贴板写包名', async () => {
    const w = await boot(nodes.packageGroup)
    await pick(w, 'ORDER_PKG', '复制程序包名')
    expect(hoisted.clipboardWriteMock).toHaveBeenCalledWith('ORDER_PKG')
  })
})

describe('Kafka 节点', () => {
  it('Topics 文件夹：新建 Topic / 刷新（无工具尾项）', async () => {
    const w = await boot(nodes.kafkaTopicsFolder)
    await openMenu(w, 'Topics')
    expect(topLevelLabels()).toEqual(['新建 Topic...', '刷新 Topics'])
  })

  it('新建 Topic → 打开独立创建对话框并传入数据源', async () => {
    const w = await boot(nodes.kafkaTopicsFolder)
    await pick(w, 'Topics', '新建 Topic...')
    await flushPromises()
    const dialog = w.findComponent({ name: 'KafkaCreateTopicDialog' })
    expect(dialog.exists()).toBe(true)
    expect(dialog.props('modelValue')).toBe(true)
    expect(dialog.props('dataSourceId')).toBe(3)
    expect(hoisted.kafkaCreateTopicMock).not.toHaveBeenCalled()
  })

  it('创建成功事件只刷新 Topics 节点，不刷新整个连接', async () => {
    const topicsTreeNode = {
      loaded: true,
      loading: false,
      childNodes: [{ id: 'existing-topic' }],
      expand: vi.fn((done?: () => void) => done?.()),
      data: nodes.kafkaTopicsFolder,
    }
    treeNodesMap['kafka-topics-3'] = topicsTreeNode
    const w = await boot(nodes.kafkaTopicsFolder)
    await pick(w, 'Topics', '新建 Topic...')
    await flushPromises()
    w.findComponent({ name: 'KafkaCreateTopicDialog' }).vm.$emit('success')
    await flushPromises()

    expect(topicsTreeNode.childNodes).toEqual([])
    expect(topicsTreeNode.expand).toHaveBeenCalled()
    expect(hoisted.refreshConnectionMock).not.toHaveBeenCalled()
  })

  it('Topic 节点菜单五项', async () => {
    const w = await boot(nodes.kafkaTopic)
    await openMenu(w, 'orders.v1')
    expect(topLevelLabels()).toEqual([
      '打开 Topic', '发送演示消息', '复制 Topic 名', '刷新 Topic 列表', '删除 Topic...',
    ])
  })

  it('打开 Topic → 建 kafka tab，kafkaInfo.kind=topic', async () => {
    const w = await boot(nodes.kafkaTopic)
    await pick(w, 'orders.v1', '打开 Topic')
    expect(createdTabs.at(-1)).toMatchObject({ mode: 'kafka', connectionId: 3, title: 'orders.v1' })
    expect(createdTabs.at(-1).kafkaInfo).toMatchObject({ kind: 'topic', topicName: 'orders.v1' })
  })

  it('发送演示消息 → 带 JSON 负载发送，回显服务端分区，并顺带打开 Topic tab', async () => {
    // 服务端把消息落到 partition 2，提示里必须回显这个真实分区而不是写死的 0
    hoisted.kafkaSendMessageMock.mockResolvedValue({ partition: 2, offset: 507 })
    const w = await boot(nodes.kafkaTopic)
    await pick(w, 'orders.v1', '发送演示消息')
    await flushPromises()
    expect(hoisted.kafkaSendMessageMock).toHaveBeenCalledWith(expect.objectContaining({
      dataSourceId: 3, topicName: 'orders.v1', key: expect.stringMatching(/^manual-\d+$/),
    }))
    const payload = JSON.parse(hoisted.kafkaSendMessageMock.mock.calls[0][0].value)
    expect(payload).toMatchObject({
      type: 'MANUAL_DEMO_MESSAGE', topic: 'orders.v1', source: 'MagicDB Kafka context menu',
    })
    // sentAt 是可解析的 ISO 时间，不是空串
    expect(Number.isNaN(Date.parse(payload.sentAt))).toBe(false)
    expect(ElMessage.success).toHaveBeenCalledWith('已发送到 orders.v1 / partition 2')
    // 发完直接跳到该 Topic 的消费视图，用户能立刻看到刚发的消息
    expect(createdTabs.at(-1)).toMatchObject({ mode: 'kafka', title: 'orders.v1' })
    expect(createdTabs.at(-1).kafkaInfo).toMatchObject({ kind: 'topic', topicName: 'orders.v1' })
  })

  it('发送演示消息失败 → 报错并且不打开 Topic tab', async () => {
    hoisted.kafkaSendMessageMock.mockRejectedValue(new Error('NOT_LEADER_FOR_PARTITION'))
    const w = await boot(nodes.kafkaTopic)
    const before = createdTabs.length
    await pick(w, 'orders.v1', '发送演示消息')
    await flushPromises()
    expect(ElMessage.error).toHaveBeenCalledWith('NOT_LEADER_FOR_PARTITION')
    expect(ElMessage.success).not.toHaveBeenCalled()
    expect(createdTabs).toHaveLength(before)
  })

  it('删除 Topic → 确认后 kafkaDeleteTopic(connId, topic)', async () => {
    vi.spyOn(ElMessageBox, 'confirm').mockResolvedValue('confirm' as any)
    const w = await boot(nodes.kafkaTopic)
    await pick(w, 'orders.v1', '删除 Topic...')
    await flushPromises()
    expect(hoisted.kafkaDeleteTopicMock).toHaveBeenCalledWith(3, 'orders.v1')
    expect(ElMessage.success).toHaveBeenCalledWith('Topic "orders.v1" 已删除')
  })

  it('删除 Topic 取消 → 不删', async () => {
    vi.spyOn(ElMessageBox, 'confirm').mockRejectedValue('cancel')
    const w = await boot(nodes.kafkaTopic)
    await pick(w, 'orders.v1', '删除 Topic...')
    await flushPromises()
    expect(hoisted.kafkaDeleteTopicMock).not.toHaveBeenCalled()
  })

  it('Consumer Group 节点：打开 Offset / 复制 Group ID / 刷新', async () => {
    const w = await boot(nodes.kafkaGroup)
    await openMenu(w, 'consumer-g1')
    expect(topLevelLabels()).toEqual(['打开 Offset', '复制 Group ID', '刷新 Consumer Groups'])
  })

  it('打开 Offset → kafka tab 的 kind=consumerGroup', async () => {
    const w = await boot(nodes.kafkaGroup)
    await pick(w, 'consumer-g1', '打开 Offset')
    expect(createdTabs.at(-1)).toMatchObject({ mode: 'kafka', title: 'consumer-g1' })
    expect(createdTabs.at(-1).kafkaInfo).toMatchObject({ kind: 'consumerGroup', groupId: 'consumer-g1' })
  })

  it('复制 Group ID → 剪贴板写 group id', async () => {
    const w = await boot(nodes.kafkaGroup)
    await pick(w, 'consumer-g1', '复制 Group ID')
    expect(hoisted.clipboardWriteMock).toHaveBeenCalledWith('consumer-g1')
  })
})

describe('database 节点 · Redis DB', () => {
  it('菜单是 Redis 专属十项，没有 ER 图/DDL/同步（无工具尾项）', async () => {
    const w = await boot(nodes.redisDb)
    await openMenu(w, 'DB 0')
    expect(topLevelLabels()).toEqual([
      '切换为当前 DB', '打开 Redis 命令窗口',
      'DB 详情', 'Keyspace 信息', '客户端列表', '慢日志',
      '刷新 Keys', '复制 DB 名',
    ])
  })

  it('切换为当前 DB → 执行上下文拿到库索引「0」而不是显示名「DB 0」', async () => {
    const w = await boot(nodes.redisDb)
    await pick(w, 'DB 0', '切换为当前 DB')
    // Redis 节点 name 是显示名、dbName 才是库索引（useWorkbenchNoSqlTree.ts:197-206）。
    // 传显示名会让后续 Number('DB 0') → NaN，命令都发到错的库。
    const call = (workbenchStore.activateExecutionContext as any).mock.calls.at(-1)
    expect(call?.[1]).toMatchObject({ id: 2, dbType: 'REDIS' })
    expect(call?.[2]).toBe('0')
    expect(call?.[3]).toBeUndefined()
    // 提示语仍用显示名，用户看到的是「DB 0」
    expect(ElMessage.success).toHaveBeenCalledWith('已切换当前库/Schema：DB 0')
  })

  it('切换为当前 DB → 非 0 号库也取 dbName 里的索引', async () => {
    const w = await boot({
      id: 'db-2-3', name: 'DB 3', nodeKind: 'database',
      connId: 2, dbName: '3', dbType: 'REDIS',
    })
    await pick(w, 'DB 3', '切换为当前 DB')
    expect((workbenchStore.activateExecutionContext as any).mock.calls.at(-1)?.[2]).toBe('3')
  })


  it('打开 Redis 命令窗口 → 建 Redis 命令 tab', async () => {
    const w = await boot(nodes.redisDb)
    await pick(w, 'DB 0', '打开 Redis 命令窗口')
    expect(createdTabs.at(-1)).toMatchObject({ connectionId: 2 })
  })

  it.each([
    ['DB 详情', 'INFO keyspace'],
    ['Keyspace 信息', 'INFO keyspace'],
  ] as const)('%s → 发 Redis 信息类命令', async (label, _command) => {
    const w = await boot(nodes.redisDb)
    await pick(w, 'DB 0', label)
    await flushPromises()
    // 这两项都走 openRedisToolTab，实际命令由 tab 组件内部发，这里只验证开了 tab
    expect(createdTabs.at(-1)).toMatchObject({ connectionId: 2 })
  })

  it.each([
    ['客户端列表', 'CLIENT LIST', 'Redis 客户端列表'],
    ['慢日志', 'SLOWLOG 20', 'Redis 慢日志'],
  ] as const)('%s → 建命令 tab 并直接发 %s', async (label, command, title) => {
    // openRedisCommandResult 会 createTab + switchTab，runRedisCommand 再从新活动 tab
    // 的 connectionId / database 取参，所以 dataSourceId=2、db=0 是走完整流程后的结果
    const w = await boot(nodes.redisDb)
    await pick(w, 'DB 0', label)
    await flushPromises()
    expect(createdTabs.at(-1)).toMatchObject({ connectionId: 2, database: '0', sql: command, title })
    expect(hoisted.redisExecuteMock).toHaveBeenCalledWith({
      dataSourceId: 2, db: 0, command,
    })
  })

  it('复制 DB 名 → 剪贴板写 DB 显示名', async () => {
    const w = await boot(nodes.redisDb)
    await pick(w, 'DB 0', '复制 DB 名')
    expect(hoisted.clipboardWriteMock).toHaveBeenCalledWith('DB 0')
  })
})

describe('Kafka Cluster 节点', () => {
  const clusterFolder = {
    id: 'kafka-3-cluster', name: 'Cluster', nodeKind: 'folder', kafkaKind: 'cluster',
    connId: 3, dbType: 'KAFKA',
  }
  const clusterBroker = {
    id: 'kafka-3-broker-1', name: 'broker-1', nodeKind: 'dbObject', objectKind: 'kafkaCluster',
    connId: 3, dbType: 'KAFKA', isLeaf: true,
  }
  const consumerGroupsFolder = {
    id: 'kafka-3-groups', name: 'Consumer Groups', nodeKind: 'folder', kafkaKind: 'consumerGroups',
    connId: 3, dbType: 'KAFKA',
  }

  it('Cluster 文件夹：打开 Cluster / 刷新 Cluster', async () => {
    const w = await boot(clusterFolder)
    await openMenu(w, 'Cluster')
    expect(topLevelLabels()).toEqual(['打开 Cluster', '刷新 Cluster'])
  })

  it('打开 Cluster → kafka tab 的 kind=cluster，标题固定 Kafka Cluster', async () => {
    const w = await boot(clusterFolder)
    await pick(w, 'Cluster', '打开 Cluster')
    expect(createdTabs.at(-1)).toMatchObject({ mode: 'kafka', connectionId: 3, title: 'Kafka Cluster' })
    expect(createdTabs.at(-1).kafkaInfo).toMatchObject({ kind: 'cluster' })
  })

  it('Broker 节点：打开 Cluster / 复制节点 / 刷新 Cluster', async () => {
    const w = await boot(clusterBroker)
    await openMenu(w, 'broker-1')
    expect(topLevelLabels()).toEqual(['打开 Cluster', '复制节点', '刷新 Cluster'])
  })

  it('复制节点 → 剪贴板写 broker 名', async () => {
    const w = await boot(clusterBroker)
    await pick(w, 'broker-1', '复制节点')
    expect(hoisted.clipboardWriteMock).toHaveBeenCalledWith('broker-1')
  })

  it('Consumer Groups 文件夹只有刷新', async () => {
    const w = await boot(consumerGroupsFolder)
    await openMenu(w, 'Consumer Groups')
    expect(topLevelLabels()).toEqual(['刷新 Consumer Groups'])
  })

  it('未识别的 Kafka 节点走兜底菜单：刷新 / 复制名称', async () => {
    const unknownKafkaNode = {
      id: 'kafka-3-misc', name: '未知节点', nodeKind: 'folder', kafkaKind: 'misc',
      connId: 3, dbType: 'KAFKA',
    }
    const w = await boot(unknownKafkaNode)
    await openMenu(w, '未知节点')
    expect(topLevelLabels()).toEqual(['刷新', '复制名称'])
    await clickItem('复制名称')
    expect(hoisted.clipboardWriteMock).toHaveBeenCalledWith('未知节点')
  })
})

describe('更多工具与插件 → launch-tool', () => {
  it('表节点选一个工具 → 先写浏览上下文再请求打开工具', async () => {
    const w = await boot(nodes.mysqlTable)
    await openMenu(w, 'orders')
    // 子菜单是内联渲染的，取「更多工具与插件」下第一个可点的工具项
    const menu = document.body.querySelector('.wb-context-menu')!
    const toolsItem = Array.from(menu.children).find(
      el => el.querySelector(':scope > .ctx-item-label')?.textContent?.trim() === '更多工具与插件',
    )!
    const firstTool = toolsItem.querySelector('.ctx-submenu .ctx-item') as HTMLElement
    expect(firstTool, '「更多工具与插件」应至少有一个工具项').toBeTruthy()
    firstTool.click()
    await flushPromises()
    expect(hoisted.setBrowserContextMock).toHaveBeenCalledWith(expect.objectContaining({
      connectionId: 1, connectionName: 'mysql-main', dbType: 'MYSQL',
      database: 'demo', objectName: 'orders', objectKind: 'table', source: 'tree',
    }))
    expect(hoisted.requestToolLaunchMock).toHaveBeenCalledWith(expect.any(String))
  })
})


describe('对象树第一批修复', () => {
  it.each([
    ['database', 'archive', 'public', 'columns'],
    ['schema', 'analytics', 'audit', 'columns'],
    ['kind', 'analytics', 'public', 'indexes'],
  ])('meta %s 不同不复用，同一对象重复点击复用', async (_, database, schemaName, metaKey) => {
    const node = { id: 'meta-target', name: '字段', nodeKind: 'meta', connId: 6, dbType: 'POSTGRESQL',
      parentTableKey: 'orders', parentDbName: 'analytics', schemaName: 'public', metaKey: 'columns', isLeaf: true }
    openTabs.push({ id: 'existing-meta', mode: 'meta', title: 'orders · columns', connectionId: 6, database,
      metaInfo: { tableKey: 'orders', dbName: database, schemaName, metaKey } })
    const w = await boot(node)
    const row = w.findAll('.tree-row').find(r => r.text() === '字段')!
    await row.trigger('click')
    expect(createdTabs.at(-1)).toMatchObject({ mode: 'meta', database: 'analytics', schemaName: 'public',
      metaInfo: { tableKey: 'orders', schemaName: 'public', metaKey: 'columns' } })
    const count = createdTabs.length
    await row.trigger('click')
    expect(createdTabs).toHaveLength(count)
  })

  it('兼容仅在 metaInfo 保存 Schema 的已有元数据页签', async () => {
    const node = { id: 'meta-legacy', name: '外键', nodeKind: 'meta', connId: 6, dbType: 'POSTGRESQL',
      parentTableKey: 'orders', parentDbName: 'analytics', schemaName: 'audit', metaKey: 'foreign keys', isLeaf: true }
    openTabs.push({ id: 'legacy-meta', mode: 'meta', title: '自定义标题', connectionId: 6, database: 'analytics',
      metaInfo: { tableKey: 'orders', schemaName: 'audit', metaKey: 'foreign keys' } })
    const w = await boot(node)
    await w.findAll('.tree-row').find(r => r.text() === '外键')!.trigger('click')
    expect(hoisted.createTabMock).not.toHaveBeenCalled()
    expect(hoisted.switchTabMock).toHaveBeenCalledWith('legacy-meta')
  })

  it('两个 Schema 的表目录读取各自表集合和数量', async () => {
    const folders = ['public', 'audit'].map(schemaName => ({ id: 'tables-' + schemaName, name: schemaName + ' 表',
      nodeKind: 'folder', folderKind: 'tables', connId: 6, dbType: 'POSTGRESQL', dbName: 'analytics', schemaName }))
    const w = await boot(...folders)
    await w.findAll('.tree-row').find(r => r.text() === 'public 表')!.trigger('click')
    expect(activeTab.resultState.rows.map((r: any) => r.tableName)).toEqual(['public_orders'])
    expect(activeTab.resultState.subtitle).toBe('共 1 张表')
    await w.findAll('.tree-row').find(r => r.text() === 'audit 表')!.trigger('click')
    expect(activeTab.resultState.rows.map((r: any) => r.tableName)).toEqual(['audit_events', 'audit_users'])
    expect(activeTab.resultState.subtitle).toBe('共 2 张表')
  })

  it.each(['query', 'script'])('Mongo 当前同库非空 %s 草稿保留，包括同一集合', async mode => {
    const w = await boot(nodes.mongoCollection)
    Object.assign(activeTab, { mode, connectionId: 5, database: 'app', sql: 'db.users.find({draft: true})', savedSql: '' })
    editorText = activeTab.sql
    const originalId = activeTab.id
    await w.findAll('.tree-row').find(r => r.text() === 'users')!.trigger('click')
    expect(hoisted.updateTabSqlMock.mock.calls.filter(([id]: any[]) => id === originalId)).toEqual([])
    expect(createdTabs.at(-1)).toMatchObject({ mode: 'query', connectionId: 5, database: 'app', sql: 'db.users.find({}).limit(20)' })
    expect(activeTab.id).not.toBe(originalId)
  })

  it('Mongo 编辑器尚未同步到 store 的内容也不能被替换', async () => {
    const w = await boot(nodes.mongoCollection)
    Object.assign(activeTab, { mode: 'query', connectionId: 5, database: 'app', sql: '' })
    editorText = 'db.users.find({unsynced: true})'
    await pick(w, 'users', '打开查询')
    expect(createdTabs.at(-1)).toMatchObject({ connectionId: 5, database: 'app' })
  })

  it('Mongo 后台同库非空草稿不复用，生成脚本另建页签', async () => {
    const draft = { id: 'mongo-background', mode: 'query', connectionId: 5, database: 'app',
      sql: 'db.users.find({keep: true})', savedSql: '', modelUri: 'inmemory://mongo-background' }
    openTabs.push(draft)
    const w = await boot(nodes.mongoCollection)
    await pick(w, 'users', '生成 find()')
    expect(draft.sql).toBe('db.users.find({keep: true})')
    expect(hoisted.switchTabMock).not.toHaveBeenCalledWith(draft.id)
    expect(hoisted.updateTabSqlMock.mock.calls.filter(([id]: any[]) => id === draft.id)).toEqual([])
    expect(createdTabs.at(-1)).toMatchObject({ connectionId: 5, database: 'app' })
  })

  it.each(['audit', 'audit]team', 'dbo'])('SQL Server 新建模板使用 %s Schema', async schemaName => {
    const kinds = [
      ['functions', '函数', 'new_function', 'FUNCTION'],
      ['procedures', '存储过程', 'new_procedure', 'PROCEDURE'],
      ['triggers', '触发器', 'new_trigger', 'TRIGGER'],
    ]
    const folders = kinds.map(([folderKind, name]) => ({ id: 'sqlserver-' + folderKind, name, folderKind,
      nodeKind: 'folder', connId: 7, dbType: 'SQLSERVER', dbName: 'sales', schemaName }))
    const w = await boot(...folders)
    const quotedSchema = '[' + schemaName.replace(/\]/g, ']]') + ']'
    for (const [, name, objectName, keyword] of kinds) {
      await pick(w, name!, '新建 ' + name + '…')
      const tab = createdTabs.at(-1)
      expect(tab).toMatchObject({ connectionId: 7, database: 'sales', schemaName })
      expect(tab.sql).toContain('CREATE ' + keyword + ' ' + quotedSchema + '.[' + objectName + ']')
      if (keyword === 'TRIGGER') expect(tab.sql).toContain('ON ' + quotedSchema + '.[table_name]')
    }
  })

  it('刷新绑定仅在树内生效，并使用自定义快捷键', async () => {
    treeRefreshBinding = { ctrlKey: true, shiftKey: true, altKey: false, key: 'R' }
    const w = await boot(nodes.pgSchema)
    hoisted.evictMetadataCacheMock.mockClear()
    const outside = new KeyboardEvent('keydown', { key: 'R', ctrlKey: true, shiftKey: true, bubbles: true })
    document.dispatchEvent(outside)
    expect(hoisted.evictMetadataCacheMock).not.toHaveBeenCalled()
    await w.get('.el-tree-stub').trigger('keydown', { key: 'F5' })
    expect(hoisted.evictMetadataCacheMock).not.toHaveBeenCalled()
    await w.get('.el-tree-stub').trigger('keydown', { key: 'R', ctrlKey: true, shiftKey: true })
    expect(hoisted.evictMetadataCacheMock).toHaveBeenCalledWith(6)
    expect(hoisted.executeSqlMock).not.toHaveBeenCalled()
  })
})


describe('搜索和对象概览真实组件回归', () => {
  it('搜索结果按钮打开第 500 张表，清空搜索保留对象树', async () => {
    hoisted.getTablesMock.mockResolvedValue(Array.from({ length: 500 }, (_, i) => 'table_' + i))
    const w = await boot(nodes.mongoCollection)
    const state = (w.vm as any).$?.setupState
    state.treeSearch = 'table_499'
    await new Promise(resolve => setTimeout(resolve, 250))
    await flushPromises()
    const result = w.find('.metadata-search-result')
    expect(result.exists()).toBe(true)
    expect(result.text()).toContain('table_499')
    await result.trigger('click')
    expect(createdTabs.at(-1)).toMatchObject({ mode: 'data', title: 'table_499', database: 'demo' })
    state.treeSearch = ''
    await nextTick()
    expect(w.find('.el-tree-stub').exists()).toBe(true)
  })

  it('表概览只含可靠表名列，长名称提示包含完整上下文', async () => {
    const node = { id: 'audit-tables', name: '表', nodeKind: 'folder', folderKind: 'tables', connId: 6, dbType: 'POSTGRESQL', dbName: 'analytics', schemaName: 'audit' }
    const w = await boot(node)
    const row = w.findAll('.tree-row').find(r => r.text() === '表')!
    expect(row.find('.tree-label').attributes('title')).toContain('analytics')
    expect(row.find('.tree-label').attributes('title')).toContain('audit')
    await row.trigger('click')
    expect(activeTab.resultState.columns.map((c: any) => c.prop)).toEqual(['tableName'])
    expect(activeTab.resultState.rows[0]).toEqual({ tableName: 'audit_events' })
  })
})
