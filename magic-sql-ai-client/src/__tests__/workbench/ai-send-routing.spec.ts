import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { defineComponent, h, nextTick, reactive, ref } from 'vue'
import { useAiAgentRun } from '../../composables/useAiAgentRun'
import WorkbenchView from '../../views/WorkbenchView.vue'
import AiChatMain from '../../components/workbench/AiChatMain.vue'
import type { AiAgentEventEnvelope } from '../../lib/ai/aiAgentTypes'
import type { AiChatSubmitIntent } from '../../lib/ai/aiChatComposer'

const hoisted = vi.hoisted(() => {
  const decorationCollectionSetMock = vi.fn()
  const decorationCollectionClearMock = vi.fn()
  return {
    agentRunStream: vi.fn(),
    cancelAgentRun: vi.fn(),
    generateSqlStreamMock: vi.fn(),
    explainSqlStreamMock: vi.fn(),
    optimizeSqlMock: vi.fn(),
    requestGet: vi.fn(() => Promise.resolve({})),
    requestPost: vi.fn(() => Promise.resolve({})),
    requestPut: vi.fn(() => Promise.resolve({})),
    requestDelete: vi.fn(async (url: string) => {
      const response = await fetch(`/api${url}`, { method: 'DELETE' })
      const payload = await response.json()
      return payload?.data ?? payload
    }),
    aiSyncCurrentSessionMock: vi.fn(),
    aiEnsureCurrentSessionMock: vi.fn(() => ({ id: 'sess-1' })),
    aiNewSessionMock: vi.fn(() => ({ id: 'new-session' })),
    aiLoadSessionMock: vi.fn(),
    getTablesMock: vi.fn(),
    getSchemaHintMock: vi.fn(),
    executeSqlMock: vi.fn(),
    createTabMock: vi.fn(),
    updateTabResultMock: vi.fn(),
    aiDeleteSessionMock: vi.fn(),
    aiExportSessionMock: vi.fn(() => '{}'),
    registerAiInlineCompletionProviderMock: vi.fn(() => ({ dispose: vi.fn() })),
    setInlineCompletionEnabledMock: vi.fn(),
    createEditorMock: vi.fn(),
    addCommandMock: vi.fn(),
    addActionMock: vi.fn(),
    registerCommandMock: vi.fn((_id: string, _handler: (...args: any[]) => void) => ({ dispose: vi.fn() })),
    slashSuggestDisposeMock: vi.fn(),
    createDecorationsCollectionMock: vi.fn(() => ({
      set: decorationCollectionSetMock,
      clear: decorationCollectionClearMock
    })),
    decorationCollectionSetMock,
    decorationCollectionClearMock
  }
})

// cancelAgentRun 的契约测试必须打到 fetch 边界，同时断言 method + URL，
// 防止只验证 request.delete 包装层后又静默回归 POST /cancel。
vi.mock('../../utils/request', () => ({
  default: {
    get: hoisted.requestGet,
    post: hoisted.requestPost,
    put: hoisted.requestPut,
    delete: hoisted.requestDelete
  }
}))

vi.mock('../../api/ai', () => ({
  agentRunStream: hoisted.agentRunStream,
  cancelAgentRun: hoisted.cancelAgentRun,
  generateSql: vi.fn(),
  generateSqlStream: hoisted.generateSqlStreamMock,
  explainSqlStream: hoisted.explainSqlStreamMock,
  fixSql: vi.fn(),
  optimizeSql: hoisted.optimizeSqlMock,
  designTable: vi.fn(),
  executeWithSnapshot: vi.fn()
}))

/* ===== WorkbenchView 挂载 harness（与 workbench-ai.spec.ts 同一套 mock） ===== */

const aiSessionMessages = ref<any[]>([])
const aiSessions = ref<any[]>([])
const currentAiSessionId = ref<string | null>(null)

const activeTab = reactive<any>({
  id: 'tab-1',
  title: 'SQL 1',
  mode: 'query',
  sql: 'select * from users',
  savedSql: 'select * from users',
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
  createdAt: Date.now()
})
const workbenchTabs = ref<any[]>([activeTab])
const activeWorkbenchTabId = ref(activeTab.id)

const workbenchStore = reactive({
  running: false,
  activeConnection: { id: 1, name: 'local', dbType: 'MYSQL' },
  activeDatabase: 'demo',
  activeSchema: 'public',
  lastExecution: null,
  activateExecutionContext: vi.fn(),
  syncExecutionContext: vi.fn(),
  syncFromTabStore: vi.fn(),
  clearExecution: vi.fn(),
  setRunningLog: vi.fn(),
  recordExecution: vi.fn()
})

let mountedEditor: any = null

function makeModel(uri: string, content: string) {
  return {
    uri: { toString: () => uri },
    getValue: vi.fn(() => content),
    getValueInRange: vi.fn(() => content),
    getOffsetAt: vi.fn(() => 0),
    getLineMaxColumn: vi.fn(() => Math.max(1, content.length + 1)),
    getVersionId: vi.fn(() => 1),
    isDisposed: vi.fn(() => false)
  }
}

function makeEditor() {
  let currentValue = activeTab.sql
  let currentModel: any = makeModel(activeTab.modelUri, currentValue)
  return {
    getValue: vi.fn(() => currentValue),
    setValue: vi.fn((value: string) => {
      currentValue = value
      const tab = workbenchTabs.value.find(item => item.id === activeWorkbenchTabId.value)
      if (tab) tab.sql = value
    }),
    executeEdits: vi.fn((_source: string, edits: Array<{ text: string }>) => {
      currentValue += edits.map(edit => edit.text).join('')
      const tab = workbenchTabs.value.find(item => item.id === activeWorkbenchTabId.value)
      if (tab) tab.sql = currentValue
    }),
    focus: vi.fn(),
    setModel: vi.fn((model: any) => {
      currentModel = model
      currentValue = model?.getValue?.() || ''
    }),
    restoreViewState: vi.fn(),
    onDidChangeModelContent: vi.fn(() => ({ dispose: vi.fn() })),
    onDidChangeModel: vi.fn(() => ({ dispose: vi.fn() })),
    onDidChangeCursorSelection: vi.fn(() => ({ dispose: vi.fn() })),
    onDidType: vi.fn(() => ({ dispose: hoisted.slashSuggestDisposeMock })),
    addCommand: hoisted.addCommandMock,
    addAction: hoisted.addActionMock,
    createDecorationsCollection: hoisted.createDecorationsCollectionMock,
    addContentWidget: vi.fn(),
    layoutContentWidget: vi.fn(),
    removeContentWidget: vi.fn(),
    updateOptions: vi.fn(),
    getModel: vi.fn(() => currentModel),
    getSelection: vi.fn(() => ({
      startLineNumber: 1,
      startColumn: 1,
      endLineNumber: 1,
      endColumn: 1,
      isEmpty: () => true
    })),
    getPosition: vi.fn(() => ({ lineNumber: 1, column: 1 })),
    getLayoutInfo: vi.fn(() => ({ width: 800, height: 400 })),
    revealLineInCenter: vi.fn(),
    layout: vi.fn(),
    saveViewState: vi.fn(() => ({})),
    dispose: vi.fn()
  }
}

vi.mock('vue-router', () => ({
  useRoute: () => ({ query: {} }),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() })
}))

vi.mock('monaco-editor', () => ({
  KeyMod: { CtrlCmd: 2048, Shift: 1024, Alt: 512 },
  KeyCode: {
    Enter: 3,
    KeyS: 49,
    KeyF: 36,
    KeyD: 33,
    KeyK: 41,
    KeyE: 35,
    KeyO: 45,
    KeyR: 48,
    F5: 63,
    Slash: 85,
    Space: 10
  },
  Range: vi.fn(function (startLineNumber: number, startColumn: number, endLineNumber: number, endColumn: number) {
    return { startLineNumber, startColumn, endLineNumber, endColumn }
  }),
  MarkerSeverity: { Hint: 1, Info: 2, Warning: 4, Error: 8 },
  editor: {
    create: hoisted.createEditorMock,
    defineTheme: vi.fn(),
    setTheme: vi.fn(),
    setModelLanguage: vi.fn(),
    setModelMarkers: vi.fn(),
    registerCommand: hoisted.registerCommandMock,
    InjectedTextCursorStops: { None: 3 }
  },
  languages: {
    registerCompletionItemProvider: vi.fn(() => ({ dispose: vi.fn() })),
    registerInlineCompletionsProvider: vi.fn(() => ({ dispose: vi.fn() })),
    CompletionItemKind: { Keyword: 1, Function: 2, Field: 3, Snippet: 4 },
    CompletionItemInsertTextRule: { InsertAsSnippet: 4 }
  },
  Uri: {
    parse: (value: string) => value
  }
}))

vi.mock('../../composables/useAiSession', () => ({
  useAiSession: () => ({
    sessions: aiSessions,
    currentSessionId: currentAiSessionId,
    messages: aiSessionMessages,
    newSession: hoisted.aiNewSessionMock,
    loadSession: hoisted.aiLoadSessionMock,
    deleteSession: hoisted.aiDeleteSessionMock,
    ensureCurrentSession: hoisted.aiEnsureCurrentSessionMock,
    syncCurrentSession: hoisted.aiSyncCurrentSessionMock,
    exportSession: hoisted.aiExportSessionMock
  })
}))

vi.mock('../../composables/useAiInlineCompletion', () => ({
  inlineCompletionEnabled: ref(true),
  registerAiInlineCompletionProvider: hoisted.registerAiInlineCompletionProviderMock,
  setInlineCompletionEnabled: hoisted.setInlineCompletionEnabledMock
}))

vi.mock('../../stores/workbench', () => ({
  useWorkbenchStore: () => workbenchStore
}))

vi.mock('../../stores/databaseCapabilities', () => ({
  useDatabaseCapabilitiesStore: () => ({
    hasSnapshot: false,
    supports: vi.fn(() => true),
    unsupportedReason: vi.fn(() => null)
  })
}))

vi.mock('../../stores/tabs', () => ({
  useTabStore: () => ({
    get tabs() { return workbenchTabs.value },
    get activeTabId() { return activeWorkbenchTabId.value },
    set activeTabId(id: string) { activeWorkbenchTabId.value = id },
    get activeTab() {
      return workbenchTabs.value.find(tab => tab.id === activeWorkbenchTabId.value) || null
    },
    hasDirtyTabs: false,
    createTab: hoisted.createTabMock,
    switchTab: vi.fn((id: string) => { activeWorkbenchTabId.value = id }),
    updateTabSql: vi.fn((id: string, sql: string) => {
      const tab = workbenchTabs.value.find(item => item.id === id)
      if (tab) tab.sql = sql
    }),
    updateTabResult: hoisted.updateTabResultMock,
    updateTabResultUi: vi.fn(),
    setMaxResultRuns: vi.fn(),
    // 这些用例不测结果标签，beginResultRun 返回 undefined 表示没建归档，视图按 run?.id 兜底
    beginResultRun: vi.fn(),
    finishResultRun: vi.fn(),
    updateTabConnection: vi.fn(),
    setTabRunning: vi.fn(),
    setTabLastExecution: vi.fn(),
    markTabSaved: vi.fn(),
    persistToLocalStorage: vi.fn(),
    isTabDirty: vi.fn(() => false),
    removeTab: vi.fn(),
    removeOtherTabs: vi.fn(),
    removeRightTabs: vi.fn(),
    removeAllTabs: vi.fn(),
    saveViewState: vi.fn()
  })
}))

const shortcutBindings = reactive<Record<string, any>>({
  'sql.runCurrent': { ctrlKey: true, shiftKey: false, altKey: false, key: 'Enter' }
})

vi.mock('../../stores/shortcuts', () => ({
  useShortcutStore: () => ({
    definitions: [{ id: 'sql.runCurrent', label: 'sql.runCurrent' }],
    get effectiveBindings() { return shortcutBindings },
    getBinding: vi.fn((id: string) => {
      return shortcutBindings[id] ?? { ctrlKey: false, shiftKey: false, altKey: false, key: '' }
    }),
    setBinding: vi.fn((id: string, binding: any) => { shortcutBindings[id] = binding }),
    bindingLabel: vi.fn((binding: any) => binding?.key ? `Ctrl+${binding.key}` : '')
  })
}))

vi.mock('../../stores/datasource', () => ({
  useDataSourceStore: () => ({
    dataSourceList: [{ id: 1, name: 'local', dbType: 'MYSQL' }],
    dataSources: [{ id: 1, name: 'local', dbType: 'MYSQL' }],
    getConnectionState: vi.fn(() => ({
      status: 'online',
      tablesMap: {},
      viewsMap: {},
      functionsMap: {},
      proceduresMap: {},
      triggersMap: {}
    })),
    loadDatabasesForConnection: vi.fn().mockResolvedValue([]),
    loadTablesForDatabase: vi.fn().mockResolvedValue([]),
    list: vi.fn().mockResolvedValue([]),
    fetchConnections: vi.fn().mockResolvedValue([]),
    fetchDataSources: vi.fn().mockResolvedValue([])
  })
}))

vi.mock('../../stores/ui', () => ({
  useUiStore: () => reactive({
    theme: 'light',
    fontSize: 13,
    aiDefaultProvider: 'gpt-4.1',
    aiStreaming: true,
    aiShowCost: true,
    aiTemperature: 0.3
  })
}))

vi.mock('../../stores/session', () => ({
  useSessionStore: () => ({})
}))

vi.mock('../../stores/connections', () => ({
  useConnectionsStore: () => ({
    connections: [{ id: 1, name: 'local', dbType: 'MYSQL' }],
    favorites: new Set<number>(),
    recent: [1],
    load: vi.fn().mockResolvedValue(undefined)
  })
}))

vi.mock('../../utils/sqlModelManager', () => ({
  getOrCreateModel: vi.fn((uri: string, content: string) => makeModel(uri, content)),
  disposeModel: vi.fn(),
  disposeAllModels: vi.fn()
}))

vi.mock('../../api/sql', () => ({
  executeSql: hoisted.executeSqlMock,
  executeSelect: hoisted.executeSqlMock,
  countSqlRows: vi.fn().mockResolvedValue({
    success: true, totalRows: 0, totalState: 'exact', status: 'success'
  }),
  cancelSqlExecution: vi.fn().mockResolvedValue({ status: 'cancelled', found: true })
}))

vi.mock('../../api/metadata', () => ({
  getTableDetail: vi.fn(),
  getTables: hoisted.getTablesMock,
  exportDatabaseDdl: vi.fn(),
  getSchemaHint: hoisted.getSchemaHintMock,
  getSchemaContextForSql: vi.fn().mockResolvedValue({ tables: [], columns: {}, columnDetails: {} }),
  getPackageMembers: vi.fn().mockResolvedValue([]),
  createDatabase: vi.fn(),
  renameObject: vi.fn(),
  evictMetadataCache: vi.fn()
}))

vi.mock('../../api/nosql', () => ({
  mongoExecute: vi.fn(),
  redisGetKeyDetail: vi.fn(),
  redisExecute: vi.fn(),
  redisScanKeys: vi.fn()
}))

vi.mock('../../composables/useWorkbenchNoSqlTree', () => ({
  isNoSqlDbType: vi.fn(() => false),
  isRedisDbType: vi.fn(() => false),
  isMongoDbType: vi.fn(() => false),
  loadMongoConnectionNode: vi.fn(),
  loadMongoDatabaseNode: vi.fn(),
  loadMongoChildNode: vi.fn(),
  loadRedisConnectionNode: vi.fn(),
  loadRedisDatabaseNode: vi.fn(),
  loadRedisChildNode: vi.fn(),
  REDIS_TYPE_FOLDERS: [],
  REDIS_SCAN_BATCH: 100
}))

vi.mock('../../api/saved-queries', () => ({
  listSavedQueries: vi.fn().mockResolvedValue([]),
  createSavedQuery: vi.fn(),
  updateSavedQuery: vi.fn(),
  deleteSavedQuery: vi.fn()
}))

vi.mock('../../api/plugins', () => ({
  listInstalledPluginTools: vi.fn().mockResolvedValue([])
}))

vi.mock('../../utils/resultExport', () => ({
  useResultExport: () => ({
    exportCsv: vi.fn(),
    exportExcel: vi.fn(),
    exportJson: vi.fn()
  })
}))

vi.mock('../../utils/sqlAnalysis', () => ({
  splitStatements: vi.fn((sql: string) => [sql]),
  analyzeBatch: vi.fn((sql: string) => ({
    highest: 'none',
    items: [{ sql, risk: { level: 'none' } }]
  })),
  confirmDangerousSql: vi.fn().mockResolvedValue(true)
}))

vi.mock('../../utils/sqlFormatter', () => ({
  smartFormatSql: (sql: string) => sql
}))

vi.mock('../../utils/dmlGenerator', () => ({
  quoteId: vi.fn((value: string) => value),
  generateUpdateSqlsFromChanges: vi.fn(() => []),
  generateInsertSql: vi.fn(() => ''),
  generateDeleteSql: vi.fn(() => ''),
  injectVirtualPk: vi.fn((rows: any[]) => rows)
}))

vi.mock('../../utils/sqlLanguageHelper', () => ({
  sqlLanguageForDbType: vi.fn(() => 'mysql')
}))

vi.mock('../../composables/useVirtualKeySettings', () => ({
  getVirtualKey: vi.fn(),
  saveVirtualKey: vi.fn()
}))

vi.mock('../../types/ai-context', () => ({
  buildAiContextSnapshot: vi.fn(() => ({
    dataSourceId: 1,
    dataSourceName: 'local',
    databaseName: 'demo',
    dbType: 'MYSQL',
    editorSql: 'select * from users',
    summary: 'MYSQL / demo'
  }))
}))

const Passthrough = defineComponent({
  name: 'Passthrough',
  setup(_, { slots }) {
    return () => h('div', slots.default?.())
  }
})

const ElTreeStub = defineComponent({
  name: 'ElTree',
  setup(_, { expose }) {
    expose({ filter: vi.fn() })
    return () => h('div')
  }
})

const AiUnifiedPanelStub = defineComponent({
  name: 'AiUnifiedPanel',
  props: ['collapsed', 'messages', 'prompt', 'generating'],
  emits: [
    'toggle', 'close', 'new-session', 'load-session', 'delete-session', 'update:prompt',
    'send', 'response-action', 'stop', 'quick-action'
  ],
  setup(props, { emit }) {
    return () => h('section', { class: 'ai-unified-panel-stub' }, [
      h('div', { class: 'panel-generating' }, String(props.generating)),
      h('textarea', {
        class: 'panel-prompt',
        value: props.prompt,
        onInput: (event: Event) => emit('update:prompt', (event.target as HTMLTextAreaElement).value)
      })
    ])
  }
})

const AiPromptBarStub = defineComponent({
  name: 'AiPromptBar',
  props: ['visible', 'mode', 'context'],
  emits: ['close'],
  setup(props) {
    return () => h('section', {
      class: 'ai-prompt-bar-stub',
      'data-visible': String(props.visible)
    })
  }
})

const mountedWorkbenchWrappers: Array<{ unmount: () => void }> = []

function mountWorkbench() {
  const wrapper = mount(WorkbenchView, {
    global: {
      stubs: {
        DIcon: defineComponent({ name: 'DIcon', setup: () => () => h('span', { class: 'd-icon-stub' }) }),
        ElButton: Passthrough,
        ElTooltip: Passthrough,
        ElDropdown: Passthrough,
        ElDropdownMenu: Passthrough,
        ElDropdownItem: Passthrough,
        ElIcon: Passthrough,
        ElTabs: Passthrough,
        ElTabPane: Passthrough,
        ElDialog: Passthrough,
        ElInput: true,
        ElSelect: true,
        ElOption: true,
        ElTree: ElTreeStub,
        ElTable: true,
        ElTableColumn: true,
        ElPagination: true,
        ElScrollbar: Passthrough,
        AiUnifiedPanel: AiUnifiedPanelStub,
        AiPromptBar: AiPromptBarStub,
        AiQuickResponseCard: true,
        OutputPanel: true,
        ImportWizard: true,
        DataSyncDialog: true,
        DataCompareDialog: true,
        DataTransferDialog: true,
        ErDiagram: true,
        SnippetInsertDialog: true,
        SnippetCreateDialog: true,
        DataTab: true,
        MetaTab: true,
        DdlTab: true,
        DesignerTab: true,
        MonacoSqlEditor: true,
        ServerMonitor: true,
        BackupRestore: true,
        DataDictionary: true,
        ErModeling: true,
        DataGenerator: true,
        DialogFullscreenHeader: true,
        ArrowDown: true,
        ArrowUp: true,
        CircleCloseFilled: true,
        Clock: true,
        Coin: true,
        Collection: true,
        Connection: true,
        CopyDocument: true,
        Delete: true,
        Document: true,
        DocumentChecked: true,
        Edit: true,
        EditPen: true,
        Folder: true,
        Grid: true,
        List: true,
        Plus: true,
        Refresh: true,
        Search: true,
        SetUp: true,
        View: true,
        WarningFilled: true
      }
    },
    attachTo: document.body
  })
  mountedWorkbenchWrappers.push(wrapper)
  return wrapper
}

/** aiSend 里有 await（schema context 等），微任务 + 宏任务都排干再断言 */
async function flush() {
  await nextTick()
  await new Promise(resolve => setTimeout(resolve, 0))
  await nextTick()
}

async function sendFromPanel(wrapper: ReturnType<typeof mountWorkbench>, prompt: string, intent: AiChatSubmitIntent) {
  await wrapper.find('.panel-prompt').setValue(prompt)
  wrapper.findComponent(AiUnifiedPanelStub).vm.$emit('send', intent)
  await flush()
}

async function completeDraftSql(wrapper: ReturnType<typeof mountWorkbench>, sql: string) {
  await sendFromPanel(wrapper, '生成查询 SQL', { answerMode: 'draft', action: 'generate' })
  const callbacks = hoisted.generateSqlStreamMock.mock.calls[0][1]
  callbacks.onComplete({ sql, rawResponse: '查询草稿' })
  await flush()
  return aiSessionMessages.value[1]
}

function emitSqlResponseAction(
  wrapper: ReturnType<typeof mountWorkbench>,
  message: any,
  id: 'insert-sql' | 'append-sql' | 'replace-sql' | 'open-sql-tab' | 'execute-sql'
) {
  wrapper.findComponent(AiUnifiedPanelStub).vm.$emit('response-action', {
    id,
    messageIndex: 1,
    runId: message.response.runId,
    blockId: 'generated-sql',
    sql: message.response.blocks.find((block: any) => block.type === 'sql')?.sql
  })
}

/* ===== 捕获 agentRunStream 回调，让测试自己驱动事件流（同 ai-agent-run.spec.ts） ===== */

interface Harness {
  emit: (event: string, data?: Record<string, unknown>, overrides?: Partial<AiAgentEventEnvelope>) => void
  close: () => void
  aborted: () => boolean
}

function harness(runId = 'run-1'): Harness {
  const calls = hoisted.agentRunStream.mock.calls
  const cb = calls[calls.length - 1][1]
  const ctrl = hoisted.agentRunStream.mock.results[hoisted.agentRunStream.mock.results.length - 1]
    .value as AbortController
  let seq = 0
  return {
    emit(event, data = {}, overrides = {}) {
      seq += 1
      cb.onEvent({ eventId: seq, event, runId, data, ...overrides })
    },
    close: () => cb.onClose?.(),
    aborted: () => ctrl.signal.aborted
  }
}

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  vi.clearAllMocks()
  hoisted.agentRunStream.mockImplementation(() => new AbortController())
  hoisted.cancelAgentRun.mockResolvedValue({ runId: 'run-1', accepted: true, status: 'CANCELLING' })
  hoisted.generateSqlStreamMock.mockImplementation(() => ({ abort: vi.fn() }))
  hoisted.explainSqlStreamMock.mockImplementation(() => ({ abort: vi.fn() }))
  hoisted.optimizeSqlMock.mockResolvedValue({
    originalSql: 'select * from users',
    optimizedSql: 'SELECT id FROM users',
    indexSuggestions: '建议 users(id) 索引',
    explanation: '减少无用列',
    rawResponse: ''
  })
  hoisted.aiEnsureCurrentSessionMock.mockReturnValue({ id: 'sess-1' })
  hoisted.getTablesMock.mockResolvedValue([])
  hoisted.getSchemaHintMock.mockResolvedValue({ tables: [], columns: {}, columnDetails: {} })
  hoisted.executeSqlMock.mockResolvedValue({ success: true, sqlType: 'QUERY', columns: ['id'], data: [{ id: 1 }], rowCount: 1 })
  aiSessionMessages.value = []
  aiSessions.value = []
  currentAiSessionId.value = null
  activeTab.title = 'SQL 1'
  activeTab.sql = 'select * from users'
  activeTab.savedSql = 'select * from users'
  activeTab.mode = 'query'
  activeTab.connectionId = 1
  activeTab.database = 'demo'
  activeTab.schemaName = 'public'
  activeTab.modelUri = 'inmemory://tab-1'
  activeTab.running = false
  activeTab.lastExecution = null
  activeTab.resultState = { breadcrumb: '', kind: 'grid', columns: [], rows: [] }
  activeTab.resultSets = []
  activeTab.executionMessages = []
  activeTab.showDataTab = false
  activeTab.showTableListTab = false
  workbenchTabs.value = [activeTab]
  activeWorkbenchTabId.value = activeTab.id
  workbenchStore.running = false
  workbenchStore.activeConnection = { id: 1, name: 'local', dbType: 'MYSQL' }
  workbenchStore.activeDatabase = 'demo'
  workbenchStore.activeSchema = 'public'
  workbenchStore.lastExecution = null
  hoisted.createTabMock.mockImplementation((options: Record<string, unknown>) => {
    const tab = reactive<any>({
      ...activeTab,
      ...options,
      id: 'tab-ai',
      modelUri: 'inmemory://tab-ai',
      resultState: { breadcrumb: '', kind: 'grid', columns: [], rows: [] },
      resultSets: [],
      executionMessages: []
    })
    workbenchTabs.value.push(tab)
    activeWorkbenchTabId.value = tab.id
    return tab
  })
  mountedEditor = makeEditor()
  hoisted.createEditorMock.mockImplementation(() => mountedEditor)
})

afterEach(() => {
  for (const wrapper of mountedWorkbenchWrappers.splice(0)) wrapper.unmount()
  vi.restoreAllMocks()
})

describe('cancelAgentRun 契约', () => {
  it('取消走 DELETE /api/ai/agent/runs/{runId}，并解包后端 Result', async () => {
    const data = { runId: 'run-1', accepted: true, status: 'CANCELLING' }
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ code: 200, message: 'success', data }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      })
    )
    // 本文件把 ../../api/ai 整体 mock 掉了，这里取真实实现验证 HTTP 契约
    const api = await vi.importActual<typeof import('../../api/ai')>('../../api/ai')
    const res = await api.cancelAgentRun('run-1')
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock).toHaveBeenCalledWith('/api/ai/agent/runs/run-1', { method: 'DELETE' })
    expect(res).toEqual(data)
  })

  it('runId 含特殊字符时 fetch URL 的路径段必须编码', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({
        code: 200,
        data: { runId: 'r/1', accepted: true, status: 'CANCELLING' }
      }), { status: 200 })
    )
    const api = await vi.importActual<typeof import('../../api/ai')>('../../api/ai')
    await api.cancelAgentRun('r/1')
    expect(fetchMock).toHaveBeenCalledWith('/api/ai/agent/runs/r%2F1', { method: 'DELETE' })
  })
})

describe('useAiAgentRun 迟到的取消响应', () => {
  it('cancel A 后立刻 startRun B：A 的 NOT_RUNNING 响应不得把 B 判 cancelled、不得掐断 B 的连接', async () => {
    let resolveCancel!: (value: { runId: string; accepted: boolean; status: string }) => void
    hoisted.cancelAgentRun.mockImplementation(
      () => new Promise(resolve => { resolveCancel = resolve })
    )
    const run = useAiAgentRun()
    run.startRun({ prompt: 'a' })
    const first = harness('run-1')
    first.emit('run.created', { maxTurns: 8 })

    const p = run.cancelRun()
    expect(hoisted.cancelAgentRun).toHaveBeenCalledWith('run-1')

    // 用户不等取消结果，立刻发起新 run B
    run.startRun({ prompt: 'b' })
    const second = harness('run-2')
    second.emit('run.created', { maxTurns: 8 })
    expect(run.status.value).toBe('running')

    // A 的取消响应才姗姗来迟：后端说 NOT_RUNNING
    resolveCancel({ runId: 'run-1', accepted: false, status: 'NOT_RUNNING' })
    await p

    expect(run.status.value).toBe('running')
    expect(run.runId.value).toBe('run-2')
    expect(second.aborted()).toBe(false)
  })

  it('cancel A 后立刻 startRun B：A 的取消请求失败也不得污染 B', async () => {
    let rejectCancel!: (reason: Error) => void
    hoisted.cancelAgentRun.mockImplementation(
      () => new Promise((_resolve, reject) => { rejectCancel = reject })
    )
    const run = useAiAgentRun()
    run.startRun({ prompt: 'a' })
    harness('run-1').emit('run.created', { maxTurns: 8 })

    const p = run.cancelRun()
    run.startRun({ prompt: 'b' })
    const second = harness('run-2')
    second.emit('run.created', { maxTurns: 8 })

    rejectCancel(new Error('network down'))
    await p

    expect(run.status.value).toBe('running')
    expect(second.aborted()).toBe(false)
  })

  it('同 run 的 NOT_RUNNING 响应不伪造 cancelled，保留 transport 等待真实终态', async () => {
    hoisted.cancelAgentRun.mockResolvedValue({ runId: 'run-1', accepted: false, status: 'NOT_RUNNING' })
    const run = useAiAgentRun()
    run.startRun({ prompt: 'x' })
    const h = harness('run-1')
    h.emit('run.created', { maxTurns: 8 })
    await run.cancelRun()
    expect(run.status.value).toBe('running')
    expect(h.aborted()).toBe(false)
    h.emit('run.failed', { errorCode: 'RUN_TIMEOUT', errorMessage: '真实终态' })
    expect(run.status.value).toBe('failed')
    expect(run.error.value).toBe('真实终态')
  })
})

/* ===== AiChatMain onSend noop 守卫 ===== */

const ComposerStub = defineComponent({
  name: 'AiChatComposer',
  props: ['prompt', 'answerMode', 'generating'],
  emits: ['update:prompt', 'update:answerMode', 'send', 'stop'],
  setup: () => () => h('div', { class: 'composer-stub' })
})

function mountChatMain(prompt: string) {
  return mount(AiChatMain, {
    props: {
      messages: [],
      contextSummary: { primary: 'demo', secondary: '' },
      prompt,
      generating: false,
      currentSessionId: 'sess-1'
    },
    global: { stubs: { AiChatComposer: ComposerStub, ElTooltip: Passthrough, ElIcon: Passthrough, ElInput: true } }
  })
}

describe('AiChatMain 发送守卫', () => {
  it('空 /agent 即使选了专项动作（Agent·查询数据）也不许发送空 run', async () => {
    const wrapper = mountChatMain('/agent')
    wrapper.findComponent(ComposerStub).vm.$emit('send', { answerMode: 'agent', action: 'query' })
    await nextTick()
    expect(wrapper.emitted('send')).toBeUndefined()
  })

  it('纯空白输入的上下文专项动作允许发送', async () => {
    const wrapper = mountChatMain('   ')
    wrapper.findComponent(ComposerStub).vm.$emit('send', { answerMode: 'agent', action: 'executeAndExplain' })
    await nextTick()
    expect(wrapper.emitted('send')?.[0]).toEqual([{ answerMode: 'agent', action: 'executeAndExplain' }])
  })

  it('非空 /agent 正文在 Auto 模式下也按 Agent 发出', async () => {
    const wrapper = mountChatMain('/agent 统计今天订单')
    wrapper.findComponent(ComposerStub).vm.$emit('send', { answerMode: 'auto', action: 'general' })
    await nextTick()
    expect(wrapper.emitted('send')?.[0]).toEqual([{ answerMode: 'agent', action: 'general' }])
  })

  it('Draft 普通输入正常放行', async () => {
    const wrapper = mountChatMain('有哪些表')
    wrapper.findComponent(ComposerStub).vm.$emit('send', { answerMode: 'draft', action: 'general' })
    await nextTick()
    expect(wrapper.emitted('send')?.[0]).toEqual([{ answerMode: 'draft', action: 'general' }])
  })
})

/* ===== 宿主路由：WorkbenchView.aiSend → agentRunStream / 生成链路 / explain 链路 ===== */

describe('发送路由（宿主 WorkbenchView）', () => {
  it.each([
    ['general', '通用问答'],
    ['query', '查询数据'],
    ['exploreSchema', '查看表结构'],
    ['executeAndExplain', '执行并解释']
  ] as const)('Agent·%s（%s）启动 Agent run', async (action, _label) => {
    const wrapper = mountWorkbench()
    await flush()
    await sendFromPanel(wrapper, '统计今天订单', { answerMode: 'agent', action })
    expect(hoisted.agentRunStream).toHaveBeenCalledTimes(1)
    expect(hoisted.agentRunStream.mock.calls[0][0]).toEqual(
      expect.objectContaining({ prompt: '统计今天订单', conversationId: 'sess-1' })
    )
    expect(hoisted.generateSqlStreamMock).not.toHaveBeenCalled()
    expect(hoisted.explainSqlStreamMock).not.toHaveBeenCalled()
  })

  it('Agent 请求在发送瞬间冻结 SQL、结果、错误、对象与作用域上下文', async () => {
    activeTab.resultState = {
      breadcrumb: '',
      kind: 'grid',
      columns: [{ key: 'id', title: 'id' }],
      rows: [{ id: 9n }],
      totalRows: 28,
      tableName: 'users'
    }
    activeTab.executionMessages = [{ success: false, message: 'column missing' }]
    const wrapper = mountWorkbench()
    await flush()
    await sendFromPanel(wrapper, '分析当前结果', { answerMode: 'agent', action: 'general' })

    activeTab.sql = 'select * from changed_later'
    activeTab.database = 'changed'
    activeTab.schemaName = 'later'
    const request = hoisted.agentRunStream.mock.calls[0][0]
    expect(request.context).toEqual(expect.objectContaining({
      dataSourceId: 1,
      databaseName: 'demo',
      schemaName: 'public',
      workbenchTabId: 'tab-1',
      currentSql: 'select * from users',
      errorSummary: 'column missing',
      selectedObject: 'demo.public.users'
    }))
    expect(request.context.resultSummary).toContain('"rowCount":28')
    expect(request.context.resultSummary).toContain('"id":"9"')
  })

  it('Agent 请求保留发送时显式空 Schema，不回退活动 Schema', async () => {
    const wrapper = mountWorkbench()
    await flush()
    activeTab.schemaName = ''
    workbenchStore.activeSchema = 'stale_schema'
    await sendFromPanel(wrapper, '分析当前 SQL', { answerMode: 'agent', action: 'general' })
    workbenchStore.activeSchema = 'changed_later'

    expect(hoisted.agentRunStream.mock.calls[0][0].context.schemaName).toBe('')
  })

  it('模拟 vehicle 数据直接生成 INSERT 草稿，不启动 Agent 或自动执行', async () => {
    hoisted.getSchemaHintMock.mockResolvedValue({
      tables: ['vehicle'],
      columns: { vehicle: ['id bigint auto_increment', 'name varchar(255)', 'price decimal(10,2)'] },
      columnDetails: { vehicle: ['id bigint auto_increment', 'name varchar(255)', 'price decimal(10,2)'] }
    })
    const wrapper = mountWorkbench()
    await flush()
    await sendFromPanel(wrapper, 'vehicle 里面模拟一些数据', { answerMode: 'auto', action: 'general' })
    await flush()

    expect(hoisted.agentRunStream).not.toHaveBeenCalled()
    expect(hoisted.generateSqlStreamMock).not.toHaveBeenCalled()
    expect(hoisted.executeSqlMock).not.toHaveBeenCalled()
    expect(aiSessionMessages.value[1].sql).toMatch(/^INSERT INTO vehicle/)
    expect(aiSessionMessages.value[1].response).toEqual(expect.objectContaining({
      executionPolicy: { mode: 'confirm-write', confirmationRequired: true }
    }))
  })

  it('Agent·生成但不执行回落 SQL-only 生成链路，不启动 Agent run', async () => {
    const wrapper = mountWorkbench()
    await flush()
    await sendFromPanel(wrapper, '生成查询所有用户的 SQL', { answerMode: 'agent', action: 'generateNoExec' })
    expect(hoisted.agentRunStream).not.toHaveBeenCalled()
    expect(hoisted.generateSqlStreamMock).toHaveBeenCalledTimes(1)
  })

  it('Auto 模式输入 /agent xxx 启动 Agent run', async () => {
    const wrapper = mountWorkbench()
    await flush()
    await sendFromPanel(wrapper, '/agent 统计今天订单', { answerMode: 'auto', action: 'general' })
    expect(hoisted.agentRunStream).toHaveBeenCalledTimes(1)
    expect(hoisted.agentRunStream.mock.calls[0][0]).toEqual(
      expect.objectContaining({ prompt: '统计今天订单', conversationId: 'sess-1' })
    )
  })

  it('/agent 写入请求仍由 confirm_write 策略生成审查文档，不启动 Agent', async () => {
    const wrapper = mountWorkbench()
    await flush()
    await sendFromPanel(wrapper, '/agent 删除 users 表中的数据', { answerMode: 'auto', action: 'general' })
    expect(hoisted.agentRunStream).not.toHaveBeenCalled()
    expect(hoisted.generateSqlStreamMock).toHaveBeenCalledTimes(1)

    const callbacks = hoisted.generateSqlStreamMock.mock.calls[0][1]
    callbacks.onComplete({ sql: 'DELETE FROM users WHERE id = 1', rawResponse: '请审查删除条件' })
    await flush()
    expect(aiSessionMessages.value[1].response).toEqual(expect.objectContaining({
      intent: 'review-write',
      executionPolicy: { mode: 'confirm-write', confirmationRequired: true }
    }))
    expect(hoisted.executeSqlMock).not.toHaveBeenCalled()
  })

  it.each([
    '/explain',
    '/explain 说明这段 SQL',
    '/where 请解释应如何限制数据范围',
    '/data 请解释当前查询结果'
  ])('Agent 模式 %s 由 agent_tools 策略启动 Agent run', async (prompt) => {
    const wrapper = mountWorkbench()
    await flush()
    await sendFromPanel(wrapper, prompt, { answerMode: 'agent', action: 'general' })
    expect(hoisted.agentRunStream).toHaveBeenCalledTimes(1)
    expect(hoisted.generateSqlStreamMock).not.toHaveBeenCalled()
    expect(hoisted.explainSqlStreamMock).not.toHaveBeenCalled()
  })

  it('Agent 模式 /index 创建索引请求由 confirm_write 策略走生成审查链路', async () => {
    const wrapper = mountWorkbench()
    await flush()
    await sendFromPanel(wrapper, '/index 请解释应创建哪些索引', { answerMode: 'agent', action: 'general' })
    expect(hoisted.agentRunStream).not.toHaveBeenCalled()
    expect(hoisted.generateSqlStreamMock).toHaveBeenCalledTimes(1)

    const callbacks = hoisted.generateSqlStreamMock.mock.calls[0][1]
    callbacks.onComplete({ sql: 'CREATE INDEX idx_users_name ON users(name)', rawResponse: '索引建议' })
    await flush()
    expect(aiSessionMessages.value[1].response.executionPolicy).toEqual({
      mode: 'confirm-write',
      confirmationRequired: true
    })
  })

  it('Draft·explain 菜单正文保持 explain 专项路由', async () => {
    const wrapper = mountWorkbench()
    await flush()
    await sendFromPanel(wrapper, '说明这段 SQL', { answerMode: 'draft', action: 'explain' })
    expect(hoisted.agentRunStream).not.toHaveBeenCalled()
    expect(hoisted.explainSqlStreamMock).toHaveBeenCalledTimes(1)
    expect(hoisted.generateSqlStreamMock).not.toHaveBeenCalled()
  })

  it.each([
    ['/optimize 请解释为什么执行慢', { answerMode: 'agent', action: 'general' }],
    ['解释为什么执行慢', { answerMode: 'draft', action: 'optimize' }]
  ] as const)('%s 必须调用 optimizeSql 专项 API，不进入 Agent 或通用生成流', async (prompt, intent) => {
    const wrapper = mountWorkbench()
    await flush()
    await sendFromPanel(wrapper, prompt, intent)

    expect(hoisted.optimizeSqlMock).toHaveBeenCalledWith(expect.objectContaining({
      sql: 'select * from users',
      dbType: 'MYSQL'
    }))
    expect(hoisted.agentRunStream).not.toHaveBeenCalled()
    expect(hoisted.generateSqlStreamMock).not.toHaveBeenCalled()
    expect(hoisted.explainSqlStreamMock).not.toHaveBeenCalled()
    expect(aiSessionMessages.value[1].response.blocks).toEqual(expect.arrayContaining([
      expect.objectContaining({ type: 'narrative', markdown: expect.stringContaining('减少无用列') }),
      expect.objectContaining({ type: 'sql', sql: 'SELECT id FROM users', readOnly: true })
    ]))
  })

  it('Draft 数据问题由 draft_only 策略走生成链路', async () => {
    const wrapper = mountWorkbench()
    await flush()
    await sendFromPanel(wrapper, '统计今天订单', { answerMode: 'draft', action: 'general' })
    expect(hoisted.generateSqlStreamMock).toHaveBeenCalledTimes(1)
    expect(hoisted.agentRunStream).not.toHaveBeenCalled()
  })

  it('Query 模式的 SQL 生成动作由 agent_tools 策略启动 Agent run', async () => {
    const wrapper = mountWorkbench()
    await flush()
    await sendFromPanel(wrapper, '生成查询所有用户的 SQL', { answerMode: 'query', action: 'generate' })
    expect(hoisted.agentRunStream).toHaveBeenCalledTimes(1)
    expect(hoisted.generateSqlStreamMock).not.toHaveBeenCalled()
  })

  it('知识问答由 answer_only 策略启动 Agent run', async () => {
    const wrapper = mountWorkbench()
    await flush()
    await sendFromPanel(wrapper, '解释什么是索引', { answerMode: 'auto', action: 'general' })
    expect(hoisted.agentRunStream).toHaveBeenCalledTimes(1)
    expect(hoisted.generateSqlStreamMock).not.toHaveBeenCalled()
  })

  it('Agent 写入请求仍由 confirm_write 策略走生成审查链路', async () => {
    const wrapper = mountWorkbench()
    await flush()
    await sendFromPanel(wrapper, '删除 users 表中的数据', { answerMode: 'agent', action: 'general' })
    expect(hoisted.agentRunStream).not.toHaveBeenCalled()
    expect(hoisted.generateSqlStreamMock).toHaveBeenCalledTimes(1)
  })

  it('生成中重复发送被拦截，不会启动第二个 run', async () => {
    const wrapper = mountWorkbench()
    await flush()
    await sendFromPanel(wrapper, '统计今天订单', { answerMode: 'agent', action: 'general' })
    expect(hoisted.agentRunStream).toHaveBeenCalledTimes(1)
    // run 未终结（不发任何终止事件），aiGenerating 仍为 true
    await sendFromPanel(wrapper, '再统计一次', { answerMode: 'agent', action: 'general' })
    expect(hoisted.agentRunStream).toHaveBeenCalledTimes(1)
  })

  it('Auto 元数据问句直接读取真实表列表并生成 object-list，不调用模型或 Agent', async () => {
    hoisted.getTablesMock.mockResolvedValue(['users', 'orders'])
    const wrapper = mountWorkbench()
    await flush()
    await sendFromPanel(wrapper, '有哪些表', { answerMode: 'auto', action: 'general' })

    expect(hoisted.getTablesMock).toHaveBeenCalledWith(1, 'demo', 'public')
    expect(hoisted.agentRunStream).not.toHaveBeenCalled()
    expect(hoisted.generateSqlStreamMock).not.toHaveBeenCalled()
    const response = aiSessionMessages.value[1].response
    expect(response.runId).toMatch(/^workbench-ai-/)
    expect(aiSessionMessages.value[1].runId).toBe(response.runId)
    expect(response.intent).toBe('inspect-objects')
    expect(response.blocks).toEqual([
      expect.objectContaining({
        type: 'object-list',
        total: 2,
        items: [
          expect.objectContaining({ name: 'users', objectType: 'table', database: 'demo', schema: 'public' }),
          expect.objectContaining({ name: 'orders', objectType: 'table', database: 'demo', schema: 'public' })
        ]
      })
    ])
  })

  it.each(['有哪些视图', '有哪些数据库', '有哪些 schema'])('%s 不误走表列表 fast path', async (prompt) => {
    const wrapper = mountWorkbench()
    await flush()
    await sendFromPanel(wrapper, prompt, { answerMode: 'auto', action: 'general' })
    expect(hoisted.agentRunStream).toHaveBeenCalledTimes(1)
    expect(hoisted.getTablesMock).not.toHaveBeenCalled()
  })

  it.each([
    ['连接', () => { activeTab.connectionId = 0 }, '当前没有可用连接'],
    ['数据库', () => {
      const current = workbenchTabs.value.find(tab => tab.id === activeWorkbenchTabId.value)
      if (current) current.database = ''
      workbenchStore.activeDatabase = ''
    }, '未选择数据库']
  ] as const)('列出表缺少%s时返回 clarification，不请求元数据', async (_label, removeContext, expectedContext) => {
    const wrapper = mountWorkbench()
    await flush()
    await wrapper.find('.panel-prompt').setValue('有哪些表')
    removeContext()
    if (_label === '数据库') {
      expect(workbenchTabs.value.find(tab => tab.id === activeWorkbenchTabId.value)?.database).toBe('')
    }
    wrapper.findComponent(AiUnifiedPanelStub).vm.$emit('send', { answerMode: 'auto', action: 'general' })
    await flush()

    expect(hoisted.getTablesMock).not.toHaveBeenCalled()
    expect(hoisted.agentRunStream).not.toHaveBeenCalled()
    const response = aiSessionMessages.value[1].response
    expect(response.intent).toBe('clarify')
    expect(response.blocks[0]).toEqual(expect.objectContaining({
      type: 'clarification',
      context: expect.stringContaining(expectedContext),
      originalPrompt: '有哪些表',
      allowFreeText: false
    }))
  })

  it('选择 clarification 连接选项后重放原问题，而不是把选项值当成问题', async () => {
    const wrapper = mountWorkbench()
    await flush()
    activeTab.connectionId = 0
    await nextTick()
    await sendFromPanel(wrapper, '有哪些表', { answerMode: 'auto', action: 'general' })
    const clarification = aiSessionMessages.value[1].response.blocks[0]
    expect(clarification.options).toEqual(expect.arrayContaining([
      expect.objectContaining({ value: 'connection:1', label: 'local' })
    ]))

    wrapper.findComponent(AiUnifiedPanelStub).vm.$emit('response-action', {
      id: 'submit-clarification',
      messageIndex: 1,
      runId: aiSessionMessages.value[1].response.runId,
      blockId: clarification.id,
      value: 'connection:1'
    })
    await flush()

    expect(aiSessionMessages.value[2]).toEqual(expect.objectContaining({ role: 'user', text: '有哪些表' }))
    expect(aiSessionMessages.value.some(message => message.role === 'user' && message.text === 'connection:1')).toBe(false)
  })

  it('metadata 加载失败生成 diagnosis，重试在同一消息原地替换为 object-list', async () => {
    hoisted.getTablesMock.mockRejectedValueOnce(new Error('permission denied'))
    const wrapper = mountWorkbench()
    await flush()
    await sendFromPanel(wrapper, '有哪些表', { answerMode: 'auto', action: 'general' })
    expect(aiSessionMessages.value).toHaveLength(2)
    expect(aiSessionMessages.value[1].response.blocks[0]).toEqual(expect.objectContaining({
      id: 'metadata-diagnosis',
      type: 'diagnosis',
      cause: 'permission denied'
    }))

    hoisted.getTablesMock.mockResolvedValueOnce(['users'])
    wrapper.findComponent(AiUnifiedPanelStub).vm.$emit('response-action', {
      id: 'retry',
      messageIndex: 1,
      runId: aiSessionMessages.value[1].response.runId,
      blockId: 'metadata-diagnosis'
    })
    await flush()

    expect(aiSessionMessages.value).toHaveLength(2)
    expect(aiSessionMessages.value[1].response.blocks[0]).toEqual(expect.objectContaining({
      id: 'metadata-tables',
      type: 'object-list',
      items: [expect.objectContaining({ name: 'users' })]
    }))
  })

  it('写入意图只生成 confirm-write 审查文档，从不直接执行 SQL', async () => {
    const wrapper = mountWorkbench()
    await flush()
    await sendFromPanel(wrapper, '删除 users 表中的数据', { answerMode: 'auto', action: 'general' })
    const callbacks = hoisted.generateSqlStreamMock.mock.calls[0][1]
    callbacks.onComplete({
      sql: 'DELETE FROM users WHERE id = 1',
      rawResponse: '请审查删除条件'
    })
    await flush()

    const response = aiSessionMessages.value[1].response
    expect(response.intent).toBe('review-write')
    expect(response.executionPolicy).toEqual({ mode: 'confirm-write', confirmationRequired: true })
    expect(response.blocks.map((block: any) => block.type)).toEqual(['narrative', 'sql', 'write-review'])
    expect(response.blocks.find((block: any) => block.type === 'sql')).toEqual(
      expect.objectContaining({ sql: 'DELETE FROM users WHERE id = 1', readOnly: false })
    )
    expect(hoisted.executeSqlMock).not.toHaveBeenCalled()
  })

  it('Draft 路由实际返回 DDL 时升级为 confirm-write 审查文档', async () => {
    const wrapper = mountWorkbench()
    await flush()
    await sendFromPanel(wrapper, '给我一个表定义示例', { answerMode: 'draft', action: 'general' })
    const callbacks = hoisted.generateSqlStreamMock.mock.calls[0][1]
    callbacks.onComplete({ sql: 'CREATE TABLE audit_log (id BIGINT)', rawResponse: '表定义草稿' })
    await flush()

    const response = aiSessionMessages.value[1].response
    expect(response.intent).toBe('review-write')
    expect(response.executionPolicy).toEqual({ mode: 'confirm-write', confirmationRequired: true })
    expect(response.blocks).toEqual(expect.arrayContaining([
      expect.objectContaining({ type: 'sql', statementType: 'ddl', readOnly: false }),
      expect.objectContaining({ type: 'write-review', operation: 'ddl' })
    ]))
  })

  it('只读 execute-sql 使用响应冻结上下文，执行中切页也只回写执行目标标签', async () => {
    let resolveExecution!: (value: Record<string, unknown>) => void
    hoisted.executeSqlMock.mockImplementation(() => new Promise(resolve => { resolveExecution = resolve }))
    const wrapper = mountWorkbench()
    await flush()
    const responseMessage = await completeDraftSql(wrapper, 'SELECT 1 AS id')
    const tabB = reactive<any>({
      ...activeTab,
      id: 'tab-b',
      title: 'SQL B',
      connectionId: 2,
      database: 'other',
      schemaName: 'private',
      modelUri: 'inmemory://tab-b'
    })
    workbenchTabs.value.push(tabB)
    activeWorkbenchTabId.value = tabB.id
    await flush()

    wrapper.findComponent(AiUnifiedPanelStub).vm.$emit('response-action', {
      id: 'execute-sql',
      messageIndex: 1,
      runId: responseMessage.response.runId,
      blockId: 'generated-sql',
      sql: 'SELECT 1 AS id'
    })
    await flush()

    expect(hoisted.createTabMock).toHaveBeenCalledWith(expect.objectContaining({
      mode: 'query',
      title: 'AI 查询',
      sql: 'SELECT 1 AS id',
      connectionId: 1,
      database: 'demo',
      schemaName: 'public'
    }))
    expect(hoisted.executeSqlMock).toHaveBeenCalledWith(
      expect.objectContaining({
        dataSourceId: 1,
        databaseName: 'demo',
        schemaName: 'public',
        sql: 'SELECT 1 AS id'
      }),
      expect.any(AbortSignal)
    )

    activeWorkbenchTabId.value = tabB.id
    resolveExecution({ success: true, sqlType: 'QUERY', columns: ['id'], data: [{ id: 1 }], rowCount: 1 })
    await flush()
    // 按调用参数逐个断言，不锁 updateTabResult 的参数个数：
    // 尾部还有结果集 / 归档 runId 等可选参数，写死个数会让「不该回写 tab-b」变成永真的假绿
    const aiCall = hoisted.updateTabResultMock.mock.calls.find(c => c[0] === 'tab-ai')
    expect(aiCall, '结果必须回写执行目标标签 tab-ai').toBeTruthy()
    expect(aiCall?.[1]).toMatchObject({ kind: 'grid', rows: [{ id: 1 }] })
    expect(aiCall?.[2], '单结果集不传 resultSets').toBeUndefined()
    expect(hoisted.updateTabResultMock.mock.calls.some(c => c[0] === 'tab-b'), '执行中切页不该把结果写到 tab-b').toBe(false)
  })

  it.each([
    'WITH changed AS (DELETE FROM users RETURNING *) SELECT * FROM changed',
    'EXPLAIN ANALYZE DELETE FROM users',
    'SELECT * INTO users_backup FROM users',
    "SELECT * FROM users INTO OUTFILE '/tmp/users.csv'",
    "SELECT * FROM users INTO DUMPFILE '/tmp/users.bin'",
    'SELECT * FROM users FOR UPDATE',
    "SELECT GET_LOCK('users', 10)",
    "SELECT nextval('users_seq')",
    'SELECT pg_terminate_backend(42)',
    'SELECT pg_cancel_backend(42)',
    'SELECT pg_sleep(1)',
    "SELECT set_config('search_path', 'public', false)",
    'SELECT SLEEP(1)',
    'SELECT BENCHMARK(1000, SHA1(1))',
    'SELECT 1 /*!50000 INTO OUTFILE \'/tmp/users.csv\' */',
    'SELECT 1 /*M!100100 FOR UPDATE */',
    'SELECT 1; DELETE FROM users'
  ])('execute-sql 保守拒绝非严格只读语句：%s', async (sql) => {
    const wrapper = mountWorkbench()
    await flush()
    const message = await completeDraftSql(wrapper, sql)
    emitSqlResponseAction(wrapper, message, 'execute-sql')
    await flush()
    expect(hoisted.createTabMock).not.toHaveBeenCalled()
    expect(hoisted.executeSqlMock).not.toHaveBeenCalled()
  })

  it('响应动作只能引用响应内真实 SQL block，任意 action.sql fail closed', async () => {
    const wrapper = mountWorkbench()
    await flush()
    const message = await completeDraftSql(wrapper, 'SELECT 1')
    wrapper.findComponent(AiUnifiedPanelStub).vm.$emit('response-action', {
      id: 'execute-sql',
      messageIndex: 1,
      runId: message.response.runId,
      blockId: 'missing-block',
      sql: 'SELECT 2'
    })
    await flush()
    expect(hoisted.createTabMock).not.toHaveBeenCalled()
    expect(hoisted.executeSqlMock).not.toHaveBeenCalled()
  })

  it('历史响应缺少冻结运行上下文时动作 fail closed', async () => {
    const wrapper = mountWorkbench()
    await flush()
    aiSessionMessages.value = [{
      role: 'ai',
      text: '历史草稿',
      ts: 1,
      runId: 'history-run',
      response: {
        version: 1,
        role: 'ai',
        intent: 'compose-sql',
        executionPolicy: { mode: 'read-only' },
        blocks: [{ id: 'history-sql', type: 'sql', sql: 'SELECT 1', readOnly: true }],
        runId: 'history-run',
        partial: false
      }
    }]
    await nextTick()
    wrapper.findComponent(AiUnifiedPanelStub).vm.$emit('response-action', {
      id: 'execute-sql',
      messageIndex: 0,
      runId: 'history-run',
      blockId: 'history-sql',
      sql: 'SELECT 1'
    })
    await flush()
    expect(hoisted.createTabMock).not.toHaveBeenCalled()
    expect(hoisted.executeSqlMock).not.toHaveBeenCalled()
  })

  it('历史响应从持久化 scope 恢复新查询页动作上下文', async () => {
    const wrapper = mountWorkbench()
    await flush()
    aiSessionMessages.value = [{
      role: 'ai',
      text: '历史草稿',
      ts: 1,
      runId: 'history-scoped',
      response: {
        version: 1,
        role: 'ai',
        intent: 'compose-sql',
        executionPolicy: { mode: 'read-only' },
        blocks: [{ id: 'history-sql', type: 'sql', sql: 'SELECT 1', readOnly: true }],
        runId: 'history-scoped',
        partial: false,
        scope: {
          connectionId: 9,
          database: 'archive',
          schemaName: '',
          dbType: 'POSTGRESQL',
          workbenchTabId: 'old-tab'
        }
      }
    }]
    await nextTick()
    wrapper.findComponent(AiUnifiedPanelStub).vm.$emit('response-action', {
      id: 'open-sql-tab',
      messageIndex: 0,
      runId: 'history-scoped',
      blockId: 'history-sql'
    })
    await flush()

    expect(hoisted.createTabMock).toHaveBeenCalledWith(expect.objectContaining({
      sql: 'SELECT 1',
      connectionId: 9,
      database: 'archive',
      schemaName: ''
    }))
  })

  it.each(['insert-sql', 'append-sql', 'replace-sql'] as const)(
    '当前标签不是查询编辑器时 %s 不修改任何编辑器内容',
    async (action) => {
      const wrapper = mountWorkbench()
      await flush()
      const message = await completeDraftSql(wrapper, 'SELECT 1')
      mountedEditor.setValue.mockClear()
      mountedEditor.executeEdits.mockClear()
      activeTab.mode = 'data'
      emitSqlResponseAction(wrapper, message, action)
      await flush()
      expect(mountedEditor.setValue).not.toHaveBeenCalled()
      expect(mountedEditor.executeEdits).not.toHaveBeenCalled()
      expect(activeTab.sql).toBe('select * from users')
    }
  )

  it('Monaco 当前 model 与活动标签不一致时不修改隐藏 model', async () => {
    const wrapper = mountWorkbench()
    await flush()
    const message = await completeDraftSql(wrapper, 'SELECT 1')
    mountedEditor.setValue.mockClear()
    mountedEditor.executeEdits.mockClear()
    mountedEditor.getModel.mockReturnValue(makeModel('inmemory://hidden-tab', activeTab.sql))
    emitSqlResponseAction(wrapper, message, 'append-sql')
    await flush()
    expect(mountedEditor.setValue).not.toHaveBeenCalled()
    expect(mountedEditor.executeEdits).not.toHaveBeenCalled()
    expect(activeTab.sql).toBe('select * from users')
  })

  it('Monaco getSelection 返回 null 时 insert-sql 不得假成功或改写标签', async () => {
    const wrapper = mountWorkbench()
    await flush()
    const message = await completeDraftSql(wrapper, 'SELECT 1')
    mountedEditor.executeEdits.mockClear()
    mountedEditor.getSelection.mockReturnValue(null)
    emitSqlResponseAction(wrapper, message, 'insert-sql')
    await flush()
    expect(mountedEditor.executeEdits).not.toHaveBeenCalled()
    expect(activeTab.sql).toBe('select * from users')
  })

  it('停止普通生成会把 partial 收敛为 false 并同步会话', async () => {
    const wrapper = mountWorkbench()
    await flush()
    await sendFromPanel(wrapper, '生成查询 SQL', { answerMode: 'draft', action: 'generate' })
    const callbacks = hoisted.generateSqlStreamMock.mock.calls[0][1]
    callbacks.onToken('半截回答')
    await nextTick()
    expect(aiSessionMessages.value[1].response.partial).toBe(true)
    hoisted.aiSyncCurrentSessionMock.mockClear()

    wrapper.findComponent(AiUnifiedPanelStub).vm.$emit('stop')
    await flush()
    expect(aiSessionMessages.value[1].pending).toBe(false)
    expect(aiSessionMessages.value[1].response.partial).toBe(false)
    expect(wrapper.find('.panel-generating').text()).toBe('false')
    expect(hoisted.aiSyncCurrentSessionMock).toHaveBeenCalled()
  })

  it('旧生成流的迟到回调不得清掉新请求状态', async () => {
    const wrapper = mountWorkbench()
    await flush()
    await sendFromPanel(wrapper, '生成 A', { answerMode: 'draft', action: 'generate' })
    const firstCallbacks = hoisted.generateSqlStreamMock.mock.calls[0][1]
    wrapper.findComponent(AiUnifiedPanelStub).vm.$emit('stop')
    await flush()

    await sendFromPanel(wrapper, '生成 B', { answerMode: 'draft', action: 'generate' })
    const secondCallbacks = hoisted.generateSqlStreamMock.mock.calls[1][1]
    firstCallbacks.onDone()
    firstCallbacks.onError('迟到错误')
    await flush()
    expect(wrapper.find('.panel-generating').text()).toBe('true')
    expect(aiSessionMessages.value[3].pending).toBe(true)
    expect(aiSessionMessages.value[3].text).toBe('')

    secondCallbacks.onComplete({ sql: 'SELECT 2', rawResponse: 'B 完成' })
    await flush()
    expect(wrapper.find('.panel-generating').text()).toBe('false')
  })

  it('旧元数据请求迟到返回不得污染停止后启动的新请求', async () => {
    let resolveTables!: (tables: string[]) => void
    hoisted.getTablesMock.mockImplementation(() => new Promise(resolve => { resolveTables = resolve }))
    const wrapper = mountWorkbench()
    await flush()
    await sendFromPanel(wrapper, '有哪些表', { answerMode: 'auto', action: 'general' })
    wrapper.findComponent(AiUnifiedPanelStub).vm.$emit('stop')
    await flush()

    await sendFromPanel(wrapper, '生成 B', { answerMode: 'draft', action: 'generate' })
    resolveTables(['late_table'])
    await flush()
    expect(wrapper.find('.panel-generating').text()).toBe('true')
    expect(aiSessionMessages.value[3].pending).toBe(true)
    expect(aiSessionMessages.value[1].response).toBeUndefined()
  })

  it('Agent 运行中拒绝新建、加载和删除会话', async () => {
    const wrapper = mountWorkbench()
    await flush()
    await sendFromPanel(wrapper, '统计今天订单', { answerMode: 'agent', action: 'general' })
    const panel = wrapper.findComponent(AiUnifiedPanelStub)
    panel.vm.$emit('new-session')
    panel.vm.$emit('load-session', 'sess-2')
    panel.vm.$emit('delete-session', 'sess-2')
    const riskAction = hoisted.addActionMock.mock.calls
      .map(call => call[0])
      .find(action => action?.id === 'ai.riskCheck')
    await riskAction?.run()
    await flush()
    expect(hoisted.aiNewSessionMock).not.toHaveBeenCalled()
    expect(hoisted.aiLoadSessionMock).not.toHaveBeenCalled()
    expect(hoisted.aiDeleteSessionMock).not.toHaveBeenCalled()
  })

  it('停止 Agent 后终态响应 partial=false 并同步会话', async () => {
    const wrapper = mountWorkbench()
    await flush()
    await sendFromPanel(wrapper, '统计今天订单', { answerMode: 'agent', action: 'general' })
    const h = harness('run-1')
    h.emit('run.created', { maxTurns: 8 })
    await nextTick()
    expect(aiSessionMessages.value[1].response.partial).toBe(true)
    hoisted.aiSyncCurrentSessionMock.mockClear()

    wrapper.findComponent(AiUnifiedPanelStub).vm.$emit('stop')
    await flush()
    expect(hoisted.cancelAgentRun).toHaveBeenCalledWith('run-1')
    h.emit('run.cancelled', { status: 'CANCELLED', errorCode: 'RUN_CANCELLED' })
    await flush()
    expect(aiSessionMessages.value[1].pending).toBe(false)
    expect(aiSessionMessages.value[1].response.partial).toBe(false)
    expect(hoisted.aiSyncCurrentSessionMock).toHaveBeenCalled()
  })

  it('Agent artifact 与最终叙述合并进同一结构化响应并保留到终态', async () => {
    const wrapper = mountWorkbench()
    await flush()
    await sendFromPanel(wrapper, '统计今天订单', { answerMode: 'agent', action: 'general' })
    const h = harness('run-1')
    h.emit('run.created', { maxTurns: 8 })
    h.emit('artifact.completed', {
      toolCallId: 'query-1',
      toolName: 'sql.execute_select',
      artifactType: 'query_result',
      artifact: {
        type: 'query_result',
        columns: ['total'],
        rows: [{ total: 3 }],
        rowCount: 1,
        totalRows: 27,
        executionTimeMs: 12
      }
    })
    h.emit('message.completed', { role: 'assistant', content: '今天共有 3 笔订单。' })
    h.emit('run.completed', { status: 'COMPLETED', turns: 1, toolCalls: 1 })
    await flush()

    const response = aiSessionMessages.value[1].response
    expect(response.runId).toBe('run-1')
    expect(response.partial).toBe(false)
    expect(response.scope).toEqual(expect.objectContaining({
      connectionId: 1,
      database: 'demo',
      schemaName: 'public',
      workbenchTabId: 'tab-1'
    }))
    expect(response.blocks).toEqual([
      expect.objectContaining({ type: 'result', rows: [{ total: 3 }], rowCount: 27, elapsedMs: 12 }),
      expect.objectContaining({ type: 'narrative', markdown: '今天共有 3 笔订单。' })
    ])
  })

  it('Agent table_detail 展示自增、主键、索引与外键信息', async () => {
    const wrapper = mountWorkbench()
    await flush()
    await sendFromPanel(wrapper, '查看 users 表结构', { answerMode: 'agent', action: 'exploreSchema' })
    const h = harness('run-1')
    h.emit('run.created', { maxTurns: 8 })
    h.emit('artifact.completed', {
      toolCallId: 'detail-1',
      artifactType: 'table_detail',
      artifact: {
        type: 'table_detail',
        tableName: 'users',
        columns: [{ name: 'id', type: 'BIGINT', primaryKey: true, autoIncrement: true }],
        primaryKeys: ['id'],
        indexes: [{ indexName: 'uk_users_email', unique: true, columns: ['email'] }],
        foreignKeys: [{ column: 'team_id', referencedTable: 'teams', referencedColumn: 'id' }]
      }
    })
    h.emit('run.completed', { status: 'COMPLETED' })
    await flush()

    const result = aiSessionMessages.value[1].response.blocks[0]
    expect(result.columns).toContainEqual({ key: 'autoIncrement', label: '自增' })
    expect(result.rows[0]).toEqual(expect.objectContaining({ autoIncrement: true }))
    expect(result.summary).toContain('主键: id')
    expect(result.summary).toContain('uk_users_email（唯一）: email')
    expect(result.summary).toContain('team_id → teams.id')
  })

  it('Agent fenced SQL 拆成独立 block，写 SQL 升级策略但保留原始意图', async () => {
    const wrapper = mountWorkbench()
    await flush()
    await sendFromPanel(wrapper, '查询订单并给出维护建议', { answerMode: 'agent', action: 'query' })
    const h = harness('run-1')
    h.emit('run.created', { maxTurns: 8 })
    h.emit('message.completed', {
      role: 'assistant',
      content: '建议先审查。\n```postgresql\nCREATE INDEX idx_orders_created ON orders(created_at);\n```'
    })
    h.emit('run.completed', { status: 'COMPLETED' })
    await flush()

    const response = aiSessionMessages.value[1].response
    expect(response.intent).toBe('analyze-result')
    expect(response.executionPolicy).toEqual({ mode: 'confirm-write', confirmationRequired: true })
    expect(response.blocks).toEqual(expect.arrayContaining([
      expect.objectContaining({ type: 'narrative', markdown: '建议先审查。' }),
      expect.objectContaining({ type: 'sql', statementType: 'ddl', readOnly: false }),
      expect.objectContaining({ type: 'write-review', operation: 'ddl' })
    ]))
  })

  it('卸载后 Agent 迟到回调不再修改消息或同步 storage', async () => {
    const wrapper = mountWorkbench()
    await flush()
    await sendFromPanel(wrapper, '统计今天订单', { answerMode: 'agent', action: 'general' })
    const h = harness('run-1')
    h.emit('run.created', { maxTurns: 8 })
    await flush()
    const before = JSON.stringify(aiSessionMessages.value)

    wrapper.unmount()
    mountedWorkbenchWrappers.splice(mountedWorkbenchWrappers.indexOf(wrapper), 1)
    hoisted.aiSyncCurrentSessionMock.mockClear()
    h.emit('message.completed', { role: 'assistant', content: '迟到回答' })
    h.emit('run.completed', { status: 'COMPLETED' })
    await flush()

    expect(JSON.stringify(aiSessionMessages.value)).toBe(before)
    expect(hoisted.aiSyncCurrentSessionMock).not.toHaveBeenCalled()
  })
})
