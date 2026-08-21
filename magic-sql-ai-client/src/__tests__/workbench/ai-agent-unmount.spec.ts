import { mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, reactive, ref } from 'vue'
import WorkbenchView from '../../views/WorkbenchView.vue'

const hoisted = vi.hoisted(() => {
  return {
    generateSqlStreamMock: vi.fn(),
    explainSqlStreamMock: vi.fn(),
    agentCancelRunMock: vi.fn(),
    agentStartRunMock: vi.fn(),
    createEditorMock: vi.fn(),
    addCommandMock: vi.fn(),
    addActionMock: vi.fn(),
    registerCommandMock: vi.fn((_id: string, _handler: (...args: any[]) => void) => ({ dispose: vi.fn() })),
    registerAiInlineCompletionProviderMock: vi.fn(() => ({ dispose: vi.fn() })),
    setInlineCompletionEnabledMock: vi.fn(),
    createDecorationsCollectionMock: vi.fn(() => ({ set: vi.fn(), clear: vi.fn() }))
  }
})

// useAiAgentRun 用可控假实现：卸载清理的断言目标是「run 进行中会调 cancelRun」，
// 不需要真走后端流
const agentIsRunning = ref(false)
const agentStatus = ref('idle')
const agentTurn = ref(0)
const agentMaxTurns = ref(0)
const agentStats = ref<any>({})
const agentError = ref('')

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

const workbenchStore = reactive({
  running: false,
  activeConnection: { id: 1, name: 'local', dbType: 'MYSQL' },
  activeDatabase: 'demo',
  activeSchema: 'public',
  lastExecution: null,
  activateExecutionContext: vi.fn(),
  syncExecutionContext: vi.fn()
})

function makeEditor() {
  return {
    getValue: vi.fn(() => activeTab.sql),
    setValue: vi.fn((value: string) => { activeTab.sql = value }),
    focus: vi.fn(),
    setModel: vi.fn(),
    restoreViewState: vi.fn(),
    onDidChangeModelContent: vi.fn(() => ({ dispose: vi.fn() })),
    onDidChangeModel: vi.fn(() => ({ dispose: vi.fn() })),
    onDidChangeCursorSelection: vi.fn(() => ({ dispose: vi.fn() })),
    onDidType: vi.fn(() => ({ dispose: vi.fn() })),
    addCommand: hoisted.addCommandMock,
    addAction: hoisted.addActionMock,
    createDecorationsCollection: hoisted.createDecorationsCollectionMock,
    addContentWidget: vi.fn(),
    layoutContentWidget: vi.fn(),
    removeContentWidget: vi.fn(),
    updateOptions: vi.fn(),
    getModel: vi.fn(() => ({
      getValue: vi.fn(() => activeTab.sql),
      getValueInRange: vi.fn(() => activeTab.sql),
      getOffsetAt: vi.fn(() => 0),
      getLineMaxColumn: vi.fn(() => 20),
      getVersionId: vi.fn(() => 1)
    })),
    getSelection: vi.fn(() => ({ isEmpty: () => true })),
    getPosition: vi.fn(() => ({ lineNumber: 1, column: 1 })),
    getLayoutInfo: vi.fn(() => ({ width: 800, height: 400 })),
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
  Range: vi.fn(function (startLineNumber, startColumn, endLineNumber, endColumn) {
    return {
      startLineNumber,
      startColumn,
      endLineNumber,
      endColumn
    }
  }),
  MarkerSeverity: { Hint: 1, Info: 2, Warning: 4, Error: 8 },
  editor: {
    create: hoisted.createEditorMock,
    setTheme: vi.fn(),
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
    ensureCurrentSession: vi.fn(() => ({ id: 'new-session' })),
    newSession: vi.fn(() => ({ id: 'new-session' })),
    loadSession: vi.fn(),
    deleteSession: vi.fn(),
    syncCurrentSession: vi.fn(),
    exportSession: vi.fn(() => '{}')
  })
}))

vi.mock('../../composables/useAiAgentRun', () => ({
  useAiAgentRun: () => ({
    status: agentStatus,
    turn: agentTurn,
    maxTurns: agentMaxTurns,
    stats: agentStats,
    error: agentError,
    isRunning: agentIsRunning,
    startRun: hoisted.agentStartRunMock,
    cancelRun: hoisted.agentCancelRunMock,
    resetRun: vi.fn()
  })
}))

vi.mock('../../composables/useAiInlineCompletion', () => ({
  inlineCompletionEnabled: ref(true),
  registerAiInlineCompletionProvider: hoisted.registerAiInlineCompletionProviderMock,
  setInlineCompletionEnabled: hoisted.setInlineCompletionEnabledMock
}))

vi.mock('../../api/ai', () => ({
  generateSql: vi.fn(),
  generateSqlStream: hoisted.generateSqlStreamMock,
  explainSqlStream: hoisted.explainSqlStreamMock,
  fixSql: vi.fn(),
  optimizeSql: vi.fn(),
  designTable: vi.fn(),
  executeWithSnapshot: vi.fn()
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
    tabs: [activeTab],
    activeTabId: activeTab.id,
    activeTab,
    hasDirtyTabs: false,
    createTab: vi.fn(() => activeTab),
    switchTab: vi.fn(),
    updateTabSql: vi.fn((_id: string, sql: string) => { activeTab.sql = sql }),
    updateTabResult: vi.fn(),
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

vi.mock('../../stores/shortcuts', () => ({
  useShortcutStore: () => ({
    definitions: [],
    effectiveBindings: {},
    getBinding: vi.fn(() => ({ ctrlKey: false, shiftKey: false, altKey: false, key: '' })),
    setBinding: vi.fn(),
    bindingLabel: vi.fn(() => '')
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
  getOrCreateModel: vi.fn(() => ({})),
  disposeModel: vi.fn(),
  disposeAllModels: vi.fn()
}))

vi.mock('../../api/sql', () => ({
  executeSql: vi.fn(),
  countSqlRows: vi.fn().mockResolvedValue({
    success: true, totalRows: 0, totalState: 'exact', status: 'success'
  }),
  cancelSqlExecution: vi.fn().mockResolvedValue({ status: 'cancelled', found: true })
}))

vi.mock('../../api/metadata', () => ({
  getTableDetail: vi.fn(),
  getTables: vi.fn().mockResolvedValue([]),
  exportDatabaseDdl: vi.fn(),
  getSchemaHint: vi.fn().mockResolvedValue({ tables: [], columns: {}, columnDetails: {} }),
  getSchemaContextForSql: vi.fn().mockResolvedValue({ tables: [], columns: {}, columnDetails: {} }),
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
  analyzeBatch: vi.fn(() => ({ dangerous: false })),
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

const ElementButton = defineComponent({
  name: 'ElButton',
  props: ['disabled'],
  emits: ['click'],
  setup(props, { slots, emit }) {
    return () => h('button', {
      class: 'el-button-stub',
      disabled: props.disabled,
      onClick: (event: MouseEvent) => emit('click', event)
    }, slots.default?.())
  }
})

const AiUnifiedPanelStub = defineComponent({
  name: 'AiUnifiedPanel',
  props: ['collapsed', 'messages', 'prompt', 'generating'],
  emits: ['toggle', 'close', 'update:prompt', 'send', 'stop', 'quick-action'],
  setup(props, { emit }) {
    return () => h('section', { class: 'ai-unified-panel-stub' }, [
      h('div', { class: 'panel-generating' }, String(props.generating)),
      h('button', { class: 'panel-send', onClick: () => emit('send') }, 'send'),
      h('button', { class: 'panel-stop', onClick: () => emit('stop') }, 'stop'),
      h('textarea', {
        class: 'panel-prompt',
        value: props.prompt,
        onInput: (event: Event) => emit('update:prompt', (event.target as HTMLTextAreaElement).value)
      })
    ])
  }
})

function mountWorkbench() {
  return mount(WorkbenchView, {
    global: {
      stubs: {
        DIcon: defineComponent({ name: 'DIcon', setup: () => () => h('span', { class: 'd-icon-stub' }) }),
        ElButton: ElementButton,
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
        ElTree: true,
        ElTable: true,
        ElTableColumn: true,
        ElPagination: true,
        ElScrollbar: Passthrough,
        AiUnifiedPanel: AiUnifiedPanelStub,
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
}

describe('WorkbenchView AI 卸载清理', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    sessionStorage.clear()
    aiSessionMessages.value = []
    aiSessions.value = []
    currentAiSessionId.value = null
    agentIsRunning.value = false
    agentStatus.value = 'idle'
    activeTab.sql = 'select * from users'
    activeTab.mode = 'query'
    activeTab.running = false
    activeTab.lastExecution = null
    activeTab.resultState = { breadcrumb: '', kind: 'grid', columns: [], rows: [] }
    activeTab.resultSets = []
    activeTab.executionMessages = []
    activeTab.showDataTab = false
    activeTab.showTableListTab = false
    workbenchStore.running = false
    workbenchStore.lastExecution = null
    hoisted.createEditorMock.mockImplementation(() => makeEditor())
  })

  it('cancels the in-flight agent run when the workbench unmounts', async () => {
    // 复现：/agent run 进行中离开工作台，后端 run 继续消耗 provider 配额。
    // 期望：卸载时走 agentRun.cancelRun()（后端 cancel，本地 abort 不够）。
    const wrapper = mountWorkbench()
    await nextTick()
    await nextTick()

    agentIsRunning.value = true
    agentStatus.value = 'running'

    wrapper.unmount()

    expect(hoisted.agentCancelRunMock).toHaveBeenCalledOnce()
  })

  it('aborts the legacy AI stream when the workbench unmounts mid-generation', async () => {
    // 复现：旧链路 generateSqlStream 生成中离开工作台，流不被 abort。
    const abortMock = vi.fn()
    hoisted.generateSqlStreamMock.mockImplementation((_params, _cb) => {
      return { abort: abortMock }
    })

    const wrapper = mountWorkbench()
    await nextTick()
    await nextTick()

    await wrapper.find('.panel-prompt').setValue('write a SQL query for active users')
    await wrapper.find('.panel-send').trigger('click')
    await nextTick()

    expect(hoisted.generateSqlStreamMock).toHaveBeenCalledOnce()
    expect(abortMock).not.toHaveBeenCalled()

    wrapper.unmount()

    expect(abortMock).toHaveBeenCalledOnce()
  })
})
