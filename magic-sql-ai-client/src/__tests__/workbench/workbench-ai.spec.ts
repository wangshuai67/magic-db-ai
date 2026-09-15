import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, reactive, ref } from 'vue'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import WorkbenchView from '../../views/WorkbenchView.vue'

const hoisted = vi.hoisted(() => {
  const decorationCollectionSetMock = vi.fn()
  const decorationCollectionClearMock = vi.fn()
  return {
    aiSyncCurrentSessionMock: vi.fn(),
    aiNewSessionMock: vi.fn(() => ({ id: 'new-session' })),
    aiLoadSessionMock: vi.fn(),
    aiDeleteSessionMock: vi.fn(),
    aiExportSessionMock: vi.fn(() => '{}'),
    generateSqlStreamMock: vi.fn(),
    explainSqlStreamMock: vi.fn(),
    optimizeSqlMock: vi.fn(),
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

const aiSessionMessages = ref<any[]>([])
const aiSessions = ref<any[]>([])
const currentAiSessionId = ref<string | null>(null)
let editorContentChangeListener: (() => void) | undefined
let editorModelChangeListener: (() => void) | undefined
let mockedEditorSql = ''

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
    getValue: vi.fn(() => mockedEditorSql),
    setValue: vi.fn((value: string) => { mockedEditorSql = value; activeTab.sql = value }),
    focus: vi.fn(),
    setModel: vi.fn(),
    restoreViewState: vi.fn(),
    onDidChangeModelContent: vi.fn((listener: () => void) => { editorContentChangeListener = listener; return { dispose: vi.fn() } }),
    onDidChangeModel: vi.fn((listener: () => void) => { editorModelChangeListener = listener; return { dispose: vi.fn() } }),
    onDidChangeCursorSelection: vi.fn(() => ({ dispose: vi.fn() })),
    onKeyDown: vi.fn(() => ({ dispose: vi.fn() })),
    // `/` 唤起 AI 的注册点；dispose 被单独暴露出来，用于验证改键不会误伤它
    onDidType: vi.fn(() => ({ dispose: hoisted.slashSuggestDisposeMock })),
    addCommand: hoisted.addCommandMock,
    addAction: hoisted.addActionMock,
    createDecorationsCollection: hoisted.createDecorationsCollectionMock,
    addContentWidget: vi.fn(),
    layoutContentWidget: vi.fn(),
    removeContentWidget: vi.fn(),
    updateOptions: vi.fn(),
    getModel: vi.fn(() => ({
      getValue: vi.fn(() => mockedEditorSql),
      getValueInRange: vi.fn(() => mockedEditorSql),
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
    F8: 66,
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
    newSession: hoisted.aiNewSessionMock,
    loadSession: hoisted.aiLoadSessionMock,
    deleteSession: hoisted.aiDeleteSessionMock,
    syncCurrentSession: hoisted.aiSyncCurrentSessionMock,
    exportSession: hoisted.aiExportSessionMock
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
    optimizeSql: hoisted.optimizeSqlMock,
    designTable: vi.fn(),
    rewriteSql: vi.fn(),
    riskCheckSql: vi.fn(),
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

// 可变的快捷键 mock：改键路径（watch effectiveBindings → registerMonacoShortcuts）
// 需要真的能变，否则测不到「改键会不会误伤 / 唤起 AI」这类回归。
const shortcutBindings = reactive<Record<string, any>>({
  'sql.runCurrent': { ctrlKey: true, shiftKey: false, altKey: false, key: 'Enter' },
  'sql.runAll': { ctrlKey: true, shiftKey: true, altKey: false, key: 'Enter' },
  'sql.runAllF5': { ctrlKey: false, shiftKey: false, altKey: false, key: 'F5' },
  'sql.save': { ctrlKey: true, shiftKey: false, altKey: false, key: 'S' },
  'sql.format': { ctrlKey: true, shiftKey: true, altKey: false, key: 'F' },
  'sql.duplicateLine': { ctrlKey: true, shiftKey: false, altKey: false, key: 'D' },
  'ai.inlineGenerate': { ctrlKey: true, shiftKey: false, altKey: false, key: 'K' }
})
const shortcutDefinitions = Object.keys(shortcutBindings).map(id => ({ id, label: id }))
const defaultShortcutBindings = JSON.parse(JSON.stringify(shortcutBindings))
// 与下面 vi.mock('monaco-editor') 里的值保持一致，供断言拼键位用
const KeyMod = { CtrlCmd: 2048, Shift: 1024, Alt: 512 }
const KeyCode = { Enter: 3, KeyS: 49, KeyF: 36, KeyD: 33, KeyK: 41, F5: 63, F8: 66 }

vi.mock('../../stores/shortcuts', () => ({
  useShortcutStore: () => ({
    definitions: shortcutDefinitions,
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
  getOrCreateModel: vi.fn(() => ({})),
  disposeModel: vi.fn(),
  disposeAllModels: vi.fn()
}))

vi.mock('../../api/sql', () => ({
  executeSql: vi.fn(),
  // 工作台经 useResultTotalCount 引用这两个导出，工厂 mock 必须补齐。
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
  buildAiContextSnapshot: vi.fn(() => contextSnapshot)
}))

const contextSnapshot = {
  dataSourceId: 1,
  dataSourceName: 'local',
  databaseName: 'demo',
  dbType: 'MYSQL',
  editorSql: 'select * from users',
  summary: 'MYSQL / demo'
}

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
  props: ['collapsed', 'messages', 'prompt', 'generating', 'contextSummary', 'currentSql'],
  emits: ['toggle', 'close', 'update:prompt', 'send', 'stop', 'quick-action'],
  setup(props, { emit }) {
    return () => h('section', { class: 'ai-unified-panel-stub' }, [
      h('div', { class: 'panel-collapsed' }, String(props.collapsed)),
      h('div', { class: 'panel-generating' }, String(props.generating)),
      h('pre', { class: 'panel-messages' }, JSON.stringify(props.messages)),
      h('div', { class: 'panel-context-summary' }, JSON.stringify((props as any).contextSummary)),
      h('div', { class: 'panel-current-sql' }, String((props as any).currentSql || '')),
      h('button', { class: 'panel-toggle', onClick: () => emit('toggle') }, 'toggle'),
      h('button', { class: 'panel-send', onClick: () => emit('send') }, 'send'),
      h('button', { class: 'panel-stop', onClick: () => emit('stop') }, 'stop'),
      h('button', { class: 'panel-quick-explain', onClick: () => emit('quick-action', 'explain') }, 'explain'),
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
  setup(props, { emit }) {
    return () => h('section', {
      class: 'ai-prompt-bar-stub',
      'data-visible': String(props.visible),
      'data-mode': String(props.mode)
    }, [
      h('button', { class: 'prompt-close', onClick: () => emit('close') }, 'close')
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
        ElDropdownItem: defineComponent({
          name: 'ElDropdownItem',
          props: ['command'],
          setup(props, { slots }) {
            return () => h('button', { class: 'dropdown-item-stub', 'data-command': props.command }, slots.default?.())
          }
        }),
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
        AiPromptBar: AiPromptBarStub,
        AiQuickResponseCard: true,
        OutputPanel: true,
        ImportWizard: true,
        DataSyncDialog: true,
        DataCompareDialog: true,
        DataTransferDialog: true,
        ErDiagram: true,
        SnippetInsertDialog: true,
        SnippetCreateDialog: defineComponent({
          name: 'SnippetCreateDialog',
          props: {
            visible: Boolean,
            initialContent: { type: String, default: '' }
          },
          setup(props) {
            return () => h('div', {
              class: 'snippet-create-dialog-stub',
              'data-visible': String(props.visible),
              'data-initial-content': props.initialContent
            })
          }
        }),
        DataTab: true,
        MetaTab: true,
        DdlTab: true,
        DesignerTab: true,
        MonacoSqlEditor: defineComponent({
          name: 'MonacoSqlEditor',
          props: ['modelValue'],
          setup(props) {
            return () => h('pre', { class: 'monaco-sql-editor-stub' }, String(props.modelValue || ''))
          }
        }),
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

describe('Output panel collapsed control', () => {
  it('keeps the expand button visible with a usable click target when collapsed', () => {
    const source = readFileSync(resolve(__dirname, '../../views/WorkbenchView.vue'), 'utf-8')
    expect(source).toContain('.pane-resizer-row.is-collapsed .pane-resizer-toggle')
    expect(source).toMatch(/\.pane-resizer-row\.is-collapsed \.pane-resizer-toggle \{\s*opacity: 1;/)
    expect(source).toMatch(/\.pane-resizer-row\.is-collapsed \{[\s\S]*?height: 4px;[\s\S]*?flex: 0 0 4px;/)
  })

  it('routes collapse clicks to a real button without starting a separator drag', () => {
    const source = readFileSync(resolve(__dirname, '../../views/WorkbenchView.vue'), 'utf-8')
    expect(source).toMatch(/<button[\s\S]*?class="pane-resizer-toggle"[\s\S]*?@mousedown\.stop[\s\S]*?@click\.stop="toggleOutputPanel"/)
    expect(source).toContain('pointer-events: auto;')
    expect(source).toMatch(/\.pane-resizer-toggle \{[\s\S]*?position: absolute;[\s\S]*?width: 30px;[\s\S]*?height: 12px;/)
    expect(source).not.toContain('@click="toggleOutputPanel"')
  })
})

describe('Output panel resize behavior', () => {
  it('does not bubble a completed separator drag into the collapse toggle', () => {
    const source = readFileSync(resolve(__dirname, '../../views/WorkbenchView.vue'), 'utf-8')
    expect(source).toContain("@mousedown.stop=\"startResize('editor', $event)\"")
    expect(source).toMatch(/class="pane-resizer pane-resizer-horizontal"[\s\S]*?@click\.stop/)
  })
})

describe('SQL editor suggestion behavior', () => {
  it('keeps Enter available for newline instead of unconditionally accepting a suggestion', () => {
    const source = readFileSync(resolve(__dirname, '../../views/WorkbenchView.vue'), 'utf-8')
    expect(source).toContain("acceptSuggestionOnEnter: 'smart'")
    expect(source).not.toContain("acceptSuggestionOnEnter: 'on'")
    // Completion provider (incl. triggerCharacters) moved to utils/workbench/sqlCompletion.ts in Phase 1c.
    const completion = readFileSync(resolve(__dirname, '../../utils/workbench/sqlCompletion.ts'), 'utf-8')
    expect(completion).toContain("triggerCharacters: ['.', '`', '\"', '/']")
    expect(completion).not.toContain("triggerCharacters: ['.', ' ', '\\n', '\\t'")
  })
})

describe('WorkbenchView AI integration', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    sessionStorage.clear()
    // 改键类用例会改动 shortcutBindings，逐例复位
    for (const [id, binding] of Object.entries(defaultShortcutBindings)) {
      shortcutBindings[id] = { ...(binding as any) }
    }
    aiSessionMessages.value = []
    aiSessions.value = []
    currentAiSessionId.value = null
    activeTab.sql = 'select * from users'
    activeTab.savedSql = 'select * from users'
    mockedEditorSql = 'select * from users'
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
    editorContentChangeListener = undefined
    editorModelChangeListener = undefined
    hoisted.createEditorMock.mockImplementation(() => makeEditor())
  })

  it('renders AI entry buttons and opens the prompt bar from the toolbar', async () => {
    const wrapper = mountWorkbench()
    await nextTick()
    await nextTick()

    expect(wrapper.find('.sql-action-ai').exists()).toBe(true)
    expect(wrapper.find('.sql-action-ai-design').exists()).toBe(true)
    expect(wrapper.find('.sql-ai-more').exists()).toBe(true)
    expect(wrapper.find('.ai-prompt-bar-stub').attributes('data-visible')).toBe('false')

    await wrapper.find('.sql-action-ai').trigger('click')
    await nextTick()

    expect(wrapper.find('.ai-prompt-bar-stub').attributes('data-visible')).toBe('true')
    expect(wrapper.find('.ai-prompt-bar-stub').attributes('data-mode')).toBe('generate-sql')
  })

  it('registers AI shortcut commands and Monaco AI actions for the SQL editor', async () => {
    mountWorkbench()
    await nextTick()
    await nextTick()

    expect(hoisted.registerAiInlineCompletionProviderMock).toHaveBeenCalledOnce()
    // `/` 补全菜单靠 completionItem.command.id 回调，这些 id 必须真的注册为 command。
    // 曾经用 editor.addCommand(key, handler, 'ai.xxx') —— 第三个参数是 when 子句，
    // 不是 command id，于是菜单里的解释/优化点了没反应。
    const registeredCommandIds = hoisted.registerCommandMock.mock.calls.map(c => c[0])
    expect(registeredCommandIds).toContain('ai.inlineGenerate')
    expect(registeredCommandIds).toContain('ai.explainFromEditor')
    expect(registeredCommandIds).toContain('ai.optimizeFromEditor')
    for (const call of hoisted.registerCommandMock.mock.calls) {
      expect(typeof call[1]).toBe('function')
    }
    expect(hoisted.addActionMock).toHaveBeenCalledWith(expect.objectContaining({
      id: 'ai.explainSql',
      keybindings: [expect.any(Number)],
      run: expect.any(Function)
    }))
    // ai.generateSql 只留右键菜单入口，Ctrl+K 由 shortcutStore 那条
    // 'shortcut:ai.inlineGenerate' action 绑定，避免覆盖用户改过的键
    expect(hoisted.addActionMock).toHaveBeenCalledWith(expect.objectContaining({
      id: 'ai.generateSql',
      run: expect.any(Function)
    }))
    const generateSqlAction = hoisted.addActionMock.mock.calls
      .map(c => c[0])
      .find((d: any) => d?.id === 'ai.generateSql')
    expect(generateSqlAction.keybindings).toBeUndefined()
    expect(hoisted.addActionMock).toHaveBeenCalledWith(expect.objectContaining({
      id: 'shortcut:ai.inlineGenerate',
      keybindings: [KeyMod.CtrlCmd | KeyCode.KeyK],
      run: expect.any(Function)
    }))
    // Ctrl+Enter 的 editor keydown 防线不能挤掉其余执行入口。
    expect(hoisted.addActionMock).toHaveBeenCalledWith(expect.objectContaining({
      id: 'shortcut:sql.runAll',
      keybindings: [KeyMod.CtrlCmd | KeyMod.Shift | KeyCode.Enter],
      run: expect.any(Function)
    }))
    expect(hoisted.addActionMock).toHaveBeenCalledWith(expect.objectContaining({
      id: 'shortcut:sql.runAllF5',
      keybindings: [KeyCode.F5],
      run: expect.any(Function)
    }))
  })

  it('initializes through addAction when a compatible editor does not expose onKeyDown', async () => {
    const compatibleEditor = makeEditor()
    delete (compatibleEditor as any).onKeyDown
    hoisted.createEditorMock.mockReturnValue(compatibleEditor)

    const wrapper = mountWorkbench()
    await flushPromises()
    await nextTick()

    expect(wrapper.exists()).toBe(true)
    expect(hoisted.addActionMock).toHaveBeenCalledWith(expect.objectContaining({
      id: 'shortcut:sql.runCurrent',
      keybindings: [KeyMod.CtrlCmd | KeyCode.Enter],
      run: expect.any(Function)
    }))
  })

  it('registers a configured Shift+F8 run-current shortcut with the matching Monaco key', async () => {
    shortcutBindings['sql.runCurrent'] = { ctrlKey: false, shiftKey: true, altKey: false, key: 'F8' }

    mountWorkbench()
    await flushPromises()
    await nextTick()

    expect(hoisted.addActionMock).toHaveBeenCalledWith(expect.objectContaining({
      id: 'shortcut:sql.runCurrent',
      keybindings: [KeyMod.Shift | KeyCode.F8],
      run: expect.any(Function)
    }))
  })

  it('keeps the / slash-suggest and selection toolbar alive when a shortcut is rebound', async () => {
    // registerMonacoShortcuts() 以前会清空整个 monacoDisposables，把 'ai.slashSuggest'
    // 和 'ai.miniToolbarSelection' 一起 dispose 却不重建 —— 任何改键都会静默废掉
    // `/` 唤起 AI 和选中 SQL 的迷你工具栏。
    mountWorkbench()
    await nextTick()
    await nextTick()

    expect(hoisted.slashSuggestDisposeMock).not.toHaveBeenCalled()

    shortcutBindings['sql.save'] = { ctrlKey: true, shiftKey: true, altKey: false, key: 'S' }
    await nextTick()
    await nextTick()

    expect(hoisted.slashSuggestDisposeMock).not.toHaveBeenCalled()
    // 同时确认改键这条路真的跑了（否则上面的断言是空的）
    const reboundSave = hoisted.addActionMock.mock.calls
      .map(c => c[0])
      .filter((d: any) => d?.id === 'shortcut:sql.save')
    expect(reboundSave.length).toBeGreaterThan(1)
    expect(reboundSave.at(-1).keybindings)
      .toEqual([KeyMod.CtrlCmd | KeyMod.Shift | KeyCode.KeyS])
  })

  it('maps a rebound lowercase letter to a real Monaco KeyCode', async () => {
    // KeyboardEvent.key 不按 Shift 时给 'k'。以前 bindingToMonacoKey 的表只有大写 key，
    // 查表落空后只剩 Ctrl 修饰位，绑定形同废掉，而设置页 bindingLabel 照旧显示 "Ctrl+K"。
    mountWorkbench()
    await nextTick()
    await nextTick()
    hoisted.addActionMock.mockClear()

    shortcutBindings['sql.duplicateLine'] = { ctrlKey: true, shiftKey: false, altKey: false, key: 'k' }
    await nextTick()
    await nextTick()

    const rebound = hoisted.addActionMock.mock.calls
      .map(c => c[0])
      .find((d: any) => d?.id === 'shortcut:sql.duplicateLine')
    expect(rebound).toBeTruthy()
    expect(rebound.keybindings).toEqual([KeyMod.CtrlCmd | KeyCode.KeyK])
  })

  it('opens the snippet creation dialog with the exact selected SQL', async () => {
    const selectedSql = '  SELECT id, name\nFROM users\nWHERE status = 1;\n'
    const editor = makeEditor()
    editor.getSelection.mockReturnValue({ isEmpty: () => false } as any)
    editor.getModel.mockReturnValue({
      getValue: vi.fn(() => activeTab.sql),
      getValueInRange: vi.fn(() => selectedSql),
      getOffsetAt: vi.fn(() => 0),
      getLineMaxColumn: vi.fn(() => 20),
      getVersionId: vi.fn(() => 1)
    })
    hoisted.createEditorMock.mockReturnValue(editor)

    const wrapper = mountWorkbench()
    await nextTick()
    await nextTick()

    const action = hoisted.addActionMock.mock.calls
      .map(([descriptor]) => descriptor)
      .find(descriptor => descriptor.id === 'snippet.saveSelection')

    expect(action).toEqual(expect.objectContaining({
      label: '保存为代码片段...',
      precondition: 'editorHasSelection',
      run: expect.any(Function)
    }))

    await action.run()
    await nextTick()

    const dialog = wrapper.get('.snippet-create-dialog-stub')
    expect(dialog.attributes('data-visible')).toBe('true')
    expect(dialog.attributes('data-initial-content')).toBe(selectedSql)
  })

  it('shows a slash AI hint when the SQL editor is empty', async () => {
    activeTab.sql = ''
    const wrapper = mountWorkbench()
    await nextTick()
    await nextTick()

    const hint = wrapper.find('.sql-editor-empty-hint')
    expect(hint.exists()).toBe(true)
    // 两个入口都要提示：只写 `/` 时用户根本不知道 Ctrl+K 也能使用 AI
    expect(hint.text()).toBe('按/或Ctrl+K使用 AI')
    expect(hint.findAll('kbd').map(key => key.text())).toEqual(['/', 'Ctrl+K'])
  })

  it('lets the SQL editor fill the stack while there is no output content', async () => {
    localStorage.setItem('workbench.outputPanelCollapsed', 'false')

    const wrapper = mountWorkbench()
    await nextTick()
    await nextTick()

    expect(wrapper.find('.sql-stack').classes()).toContain('output-collapsed')
    expect(wrapper.find('.pane-resizer-row').isVisible()).toBe(false)
    expect(wrapper.find('output-panel-stub').exists()).toBe(false)
  })

  it('shows the output panel normally when the active tab has results', async () => {
    localStorage.setItem('workbench.outputPanelCollapsed', 'false')
    activeTab.lastExecution = {
      elapsedMs: 12,
      rowCount: 1,
      success: true,
      finishedAt: Date.now()
    }
    activeTab.resultState = {
      breadcrumb: '查询结果',
      kind: 'grid',
      columns: [{ prop: 'id', label: 'id' }],
      rows: [{ id: 1 }]
    }
    activeTab.showDataTab = true

    const wrapper = mountWorkbench()
    await nextTick()
    await nextTick()

    expect(wrapper.find('.sql-stack').classes()).not.toContain('output-collapsed')
    expect(wrapper.find('.pane-resizer-row').isVisible()).toBe(true)
    expect(wrapper.find('output-panel-stub').exists()).toBe(true)
  })

  it('streams tokens into AI messages and aborts the active generation from the panel', async () => {
    const abortMock = vi.fn()
    let callbacks: any
    hoisted.generateSqlStreamMock.mockImplementation((_params, cb) => {
      callbacks = cb
      return { abort: abortMock }
    })

    const wrapper = mountWorkbench()
    await nextTick()
    await wrapper.find('.panel-prompt').setValue('write a SQL query for active users')
    await wrapper.find('.panel-send').trigger('click')
    await nextTick()

    callbacks.onToken('select ')
    callbacks.onToken('* from users')
    await nextTick()

    expect(hoisted.generateSqlStreamMock).toHaveBeenCalledOnce()
    expect(aiSessionMessages.value).toEqual(expect.arrayContaining([
      expect.objectContaining({ role: 'user', text: 'write a SQL query for active users' }),
      expect.objectContaining({ role: 'ai', text: 'select * from users', pending: true })
    ]))

    await wrapper.find('.panel-stop').trigger('click')
    await nextTick()

    expect(abortMock).toHaveBeenCalledOnce()
    expect(aiSessionMessages.value.at(-1)).toEqual(expect.objectContaining({
      role: 'ai',
      text: 'select * from users',
      pending: false
    }))
  })


  it('routes SQL risk and rewrite actions through structured APIs and closes quick loading', () => {
    const source = readFileSync(resolve(__dirname, '../../views/WorkbenchView.vue'), 'utf8')
    expect(source).toContain("import { generateSql, generateSqlStream, explainSqlStream, fixSql, optimizeSql, designTable, executeWithSnapshot, rewriteSql, riskCheckSql, generateNextQuery } from '../api/ai'")
    // 下一步 SQL 的 UI 接线：handler 存在并绑定到结果面板
    expect(source).toContain('async function handleGenerateNextQueryFromOutput')
    expect(source).toContain(':result-ai-next-query-handler="handleGenerateNextQueryFromOutput"')
    expect(source).toContain('async function handleRewriteSqlQuick(sql: string)')
    expect(source).toContain("rewriteType: 'FORMAT'")
    expect(source).toContain('async function handleRiskCheckSqlQuick(sql: string)')
    expect(source).toContain('风险等级：${result.riskLevel}')
    expect(source).toContain('aiQuickResponseLoading.value = false')
    expect(source).toMatch(/case 'rewrite':[\s\S]*?if \(kind === 'sql'\)[\s\S]*?handleRewriteSqlQuick\(sql\)/)
    expect(source).toMatch(/case 'risk':[\s\S]*?if \(kind === 'sql'\)[\s\S]*?handleRiskCheckSqlQuick\(sql\)/)
  })

  it('refreshes AI context when unexecuted editor SQL changes and clears it again', async () => {
    const wrapper = mountWorkbench()
    await nextTick()
    await nextTick()
    expect(wrapper.find('.panel-current-sql').text()).toContain('select * from users')

    mockedEditorSql = 'SELECT id FROM users WHERE active = 1'
    editorContentChangeListener?.()
    await nextTick()
    expect(wrapper.find('.panel-current-sql').text()).toContain('SELECT id FROM users WHERE active = 1')
    expect(wrapper.find('.panel-context-summary').text()).toContain('已附加当前 SQL')
    expect(activeTab.lastExecution).toBeNull()

    mockedEditorSql = ''
    editorContentChangeListener?.()
    await nextTick()
    expect(wrapper.find('.panel-current-sql').text()).toBe('')
    expect(wrapper.find('.panel-context-summary').text()).toContain('无编辑器上下文')
  })

  it('switches AI current SQL when the editor model changes tabs', async () => {
    const wrapper = mountWorkbench()
    await nextTick()
    activeTab.sql = 'SELECT 1'
    mockedEditorSql = 'SELECT 1'
    editorModelChangeListener?.()
    await nextTick()
    expect(wrapper.find('.panel-current-sql').text()).toContain('SELECT 1')
  })

  it('keeps both SQL panels populated and makes long optimize output scrollable', async () => {
    hoisted.optimizeSqlMock.mockResolvedValue({
      originalSql: '',
      optimizedSql: '',
      indexSuggestions: 'CREATE INDEX idx_users_status ON users(status);\n'.repeat(20),
      explanation: '扫描行数过多，需要缩小过滤范围。\n'.repeat(30),
      rawResponse: '```sql\nSELECT id, name FROM users WHERE status = 1 ORDER BY id DESC\n```'
    })

    mountWorkbench()
    await nextTick()
    await nextTick()

    const optimizeAction = hoisted.addActionMock.mock.calls
      .map(([action]) => action)
      .find(action => action.id === 'ai.optimizeSql')
    expect(optimizeAction).toBeTruthy()

    await optimizeAction.run()
    await nextTick()

    expect(hoisted.optimizeSqlMock).toHaveBeenCalledWith({
      sql: 'select * from users',
      dbType: 'MYSQL',
      schemaContext: expect.any(String),
      // 快捷「优化」必须与 AI 面板同口径转发用户选择的默认 Provider
      modelProvider: 'gpt-4.1'
    })

    const source = readFileSync(resolve(__dirname, '../../views/WorkbenchView.vue'), 'utf8')
    expect(source).toContain("const originalSql = res.originalSql?.trim() || sql.trim()")
    expect(source).toContain("const optimizedSql = res.optimizedSql?.trim() || extractSqlFromAiText(res.rawResponse)")
    expect(source).toContain('originalSql: smartFormatSql(originalSql)')
    expect(source).toContain("optimizedSql: optimizedSql ? smartFormatSql(optimizedSql) : ''")
    expect(source).toContain('max-height: calc(84vh - 150px)')
    expect(source).toContain('.ai-optimize-reason-content')
    expect(source).toContain("import { renderSafeMarkdown } from '../utils/safeMarkdown'")
    expect(source).toContain('v-html="aiOptimizeExplanationHtml"')
    expect(source).toContain("renderSafeMarkdown(aiOptimizeResult.value?.explanation || '')")
    expect(source).toContain('font-size: 12px')
    expect(source).toContain('.ai-optimize-reason-content :deep(h1)')
    expect(source).toContain('.ai-optimize-reason-content :deep(ul)')
    expect(source).toContain('.ai-optimize-reason-content :deep(pre)')
    expect(source).toContain('.ai-optimize-reason-content :deep(table)')
    expect(source).not.toContain('<pre class="ai-optimize-reason-content">')
    expect(source).toContain('overflow: auto')
    expect(source).toContain('height: 160px')
    expect(source).toContain('<div class="ai-optimize-label">' + '优化说明' + '</div>')
    expect(source).not.toContain('<div class="ai-optimize-label">????</div>')
    expect(source).toContain("copyOptimizeSql(aiOptimizeResult.originalSql, '原始 SQL')")
    expect(source).toContain("copyOptimizeSql(aiOptimizeResult.optimizedSql, '优化后 SQL')")
    expect(source).toContain('在新 SQL 窗口打开')
    expect(source).toContain('应用优化到当前 SQL 窗口')
    expect(source).toContain("ElMessage.success('已应用优化到当前 SQL 窗口')")
    expect(source).toContain("ElMessage.error('当前 SQL 窗口不可用，请在新 SQL 窗口打开')")
    expect(source).toMatch(/function openOptimizedSqlInNewWindow\(\)[\s\S]*?tabStore\.createTab\(\{[\s\S]*?title: 'AI 优化 SQL'[\s\S]*?sql: optimizedSql/)
    // createTab 只切 activeTabId，不换 Monaco model；必须 syncEditorToActiveTab，
    // 否则新「AI 优化 SQL」tab 激活了编辑器却还显示旧内容（与「新建视图」同类 bug）
    expect(source).toMatch(/function openOptimizedSqlInNewWindow\(\)[\s\S]*?syncEditorToActiveTab\(\)/)
    expect(source).toContain("ElMessage.success('优化后 SQL 已在新 SQL 窗口打开')")
    expect(source).toContain("ElMessage.error(`${label}复制失败，请手动选择复制`)")
  })

  it('keeps the selected SQL floating toolbar disabled by default and toggles it from AI More', () => {
    const source = readFileSync(resolve(__dirname, '../../views/WorkbenchView.vue'), 'utf8')
    expect(source).toContain("const AI_SELECTION_TOOLBAR_STORAGE_KEY = 'workbench.aiSelectionToolbarEnabled'")
    expect(source).toContain("ref(localStorage.getItem(AI_SELECTION_TOOLBAR_STORAGE_KEY) === 'true')")
    expect(source).toContain("command=\"toggle-selection-toolbar\"")
    // i18n 迁移后使用 translateOr('workbench.aiToggleSelectionToolbarOn/Off', '...')
    expect(source).toContain("aiSelectionToolbarEnabled ? translateOr('workbench.aiToggleSelectionToolbarOn'")
    expect(source).toContain("translateOr('workbench.aiToggleSelectionToolbarOff'")
    expect(source).toContain('if (aiSelectionToolbarEnabled.value && selectedText.trim().length > 10)')
    expect(source).toContain("case 'toggle-selection-toolbar':")
    expect(source).toContain('localStorage.setItem(AI_SELECTION_TOOLBAR_STORAGE_KEY, String(aiSelectionToolbarEnabled.value))')
    expect(source).toContain('if (!aiSelectionToolbarEnabled.value) hideAiMiniToolbar()')
    expect(source).toContain("ElMessage.success(aiSelectionToolbarEnabled.value ? '已开启选中 SQL 悬浮工具栏' : '已关闭选中 SQL 悬浮工具栏')")
  })
  it('routes AI More SQL optimization through the same structured optimize dialog', () => {
    const source = readFileSync(resolve(__dirname, '../../views/WorkbenchView.vue'), 'utf8')
    expect(source).toMatch(/case 'optimize':\s*if \(kind === 'sql'\) \{\s*await handleOptimizeSql\(currentSqlForAiAction\(\)\)/)
    expect(source).not.toContain('/optimize ' + '请分析并优化这段 SQL')
    expect(source).toContain('/optimize ' + '请分析并优化这段 Redis 命令')
    expect(source).toContain('/optimize ' + '请分析并优化这段 MongoDB 脚本')
  })

  it('keeps AI shortcut and streaming wiring visible in source for regression review', () => {
    const source = readFileSync(resolve(__dirname, '../../views/WorkbenchView.vue'), 'utf8')

    // Ctrl+K 走 shortcutStore + addAction，不再是 editor.addCommand
    // （addCommand 返回 commandId 字符串而非 IDisposable，改键时无法回收）
    expect(source).toContain("'ai.inlineGenerate': () => openAiPromptBar()")
    expect(source).toContain('monaco.editor.registerCommand?.(id, () => handler())')
    expect(source).not.toContain('sqlEditor.addCommand(')
    expect(source).toContain("id: 'ai.explainSql'")
    expect(source).toContain("id: 'ai.generateSql'")
    expect(source).toContain('sqlEditorIsEmpty')
    expect(source).toContain('sql-editor-empty-hint')
    expect(source).toContain('hasOutputPanelContent')
    expect(source).toContain('outputPanelEffectiveCollapsed')
    expect(source).toContain('currentAiStreamCtrl?.abort()')
    expect(source).toContain('if (settled || !isCurrentAiGeneration(generationToken)) return')
    expect(source).toContain('aiMsg.text += chunk')
  })
})
