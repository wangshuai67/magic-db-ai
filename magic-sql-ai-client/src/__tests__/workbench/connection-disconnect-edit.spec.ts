import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, reactive, ref } from 'vue'
import { ElMessage } from 'element-plus'
import WorkbenchView from '../../views/WorkbenchView.vue'

// 回归覆盖两处修复：
// 1) 树右键"断开连接"：只 removeConnectionState + 折叠/重置节点，不再 refreshTree
//    （旧行为会调 dsStore.refreshConnection 与 evictMetadataCache 导致立即重连）。
// 2) 关系型/Redis/Kafka 三类 conn 节点右键菜单新增"编辑连接…"项，
//    action 为 open-connection-management，点击后 router.push 到 /connections?connectionId=N。

const hoisted = vi.hoisted(() => ({
  routerPushMock: vi.fn(),
  removeConnectionStateMock: vi.fn(),
  refreshConnectionMock: vi.fn(),
  evictMetadataCacheMock: vi.fn(),
  executeSqlMock: vi.fn(),
  getConnectionStateMock: vi.fn(() => ({
    status: 'online',
    tablesMap: {},
    viewsMap: {},
    functionsMap: {},
    proceduresMap: {},
    triggersMap: {}
  })),
  fetchDataSourcesMock: vi.fn().mockResolvedValue([]),
  loadDatabasesForConnectionMock: vi.fn().mockResolvedValue([]),
  loadTablesForDatabaseMock: vi.fn().mockResolvedValue([]),
  createEditorMock: vi.fn(),
  addCommandMock: vi.fn(),
  addActionMock: vi.fn(),
  setBrowserContextMock: vi.fn()
}))

// 三类连接：关系型(MySQL)、Redis、Kafka，外加 Oracle（触发器启用/禁用能力仅 Oracle 系开放）
const dataSourceList = reactive<any[]>([
  { id: 1, name: 'pg-main', dbType: 'MYSQL', host: 'db.internal', port: 3306 },
  { id: 2, name: 'cache-redis', dbType: 'REDIS', host: 'redis.internal', port: 6379 },
  { id: 3, name: 'events-kafka', dbType: 'KAFKA', host: 'kafka.internal', port: 9092 },
  { id: 4, name: 'oracle-hr', dbType: 'ORACLE', host: 'ora.internal', port: 1521 }
])

// 模拟 el-tree 内部 store.nodesMap：断开逻辑会定位 conn-<id> 节点做折叠/重置
const treeNodesMap: Record<string, any> = {}

// 额外注入的树节点（如触发器等 dbObject 节点）：navTreeData 只含 conn 级节点，
// 懒加载的子节点在真实树里由 load 回调填充，测试中经此数组注入并由 ElTreeStub 一并渲染。
const extraTreeNodes: any[] = []

function resetTreeNodesMap() {
  for (const key of Object.keys(treeNodesMap)) delete treeNodesMap[key]
  extraTreeNodes.length = 0
  for (const id of [1, 2, 3, 4]) {
    treeNodesMap[`conn-${id}`] = {
      loaded: true,
      loading: true,
      childNodes: [{ id: `db-${id}-placeholder` }],
      collapse: vi.fn(),
      expand: vi.fn(),
      data: {}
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
  createdAt: Date.now()
})

const workbenchStore = reactive({
  running: false,
  activeConnection: { id: 1, name: 'pg-main', dbType: 'MYSQL' },
  activeDatabase: 'demo',
  activeSchema: 'public',
  lastExecution: null,
  activateExecutionContext: vi.fn(),
  syncExecutionContext: vi.fn(),
  syncFromTabStore: vi.fn(),
  setBrowserContext: hoisted.setBrowserContextMock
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
    addCommand: hoisted.addCommandMock,
    addAction: hoisted.addActionMock,
    createDecorationsCollection: vi.fn(() => ({ set: vi.fn(), clear: vi.fn() })),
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
  useRoute: () => ({ path: '/workspace', query: {} }),
  useRouter: () => ({ push: hoisted.routerPushMock, replace: vi.fn() })
}))

vi.mock('monaco-editor', () => ({
  KeyMod: { CtrlCmd: 2048, Shift: 1024, Alt: 512 },
  KeyCode: {
    Enter: 3, KeyS: 49, KeyF: 36, KeyD: 33, KeyK: 41,
    KeyE: 35, KeyO: 45, KeyR: 48, F5: 63, Slash: 85, Space: 10
  },
  Range: vi.fn(function (startLineNumber, startColumn, endLineNumber, endColumn) {
    return { startLineNumber, startColumn, endLineNumber, endColumn }
  }),
  MarkerSeverity: { Hint: 1, Info: 2, Warning: 4, Error: 8 },
  editor: {
    create: hoisted.createEditorMock,
    setTheme: vi.fn(),
    setModelMarkers: vi.fn(),
    InjectedTextCursorStops: { None: 3 }
  },
  languages: {
    registerCompletionItemProvider: vi.fn(() => ({ dispose: vi.fn() })),
    registerInlineCompletionsProvider: vi.fn(() => ({ dispose: vi.fn() })),
    CompletionItemKind: { Keyword: 1, Function: 2, Field: 3, Snippet: 4 },
    CompletionItemInsertTextRule: { InsertAsSnippet: 4 }
  },
  Uri: { parse: (value: string) => value }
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
    exportSession: vi.fn(() => '{}')
  })
}))

vi.mock('../../composables/useAiInlineCompletion', () => ({
  inlineCompletionEnabled: ref(true),
  registerAiInlineCompletionProvider: vi.fn(() => ({ dispose: vi.fn() })),
  setInlineCompletionEnabled: vi.fn()
}))

vi.mock('../../api/ai', () => ({
  generateSql: vi.fn(),
  generateSqlStream: vi.fn(),
  explainSqlStream: vi.fn(),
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
    saveViewState: vi.fn(),
    // WorkbenchView 里 watch(ui.maxResultRuns) 是 immediate 的，mock 缺这个方法
    // 会在 setup 阶段直接抛错，导致整份 spec 全红
    setMaxResultRuns: vi.fn()
  })
}))

vi.mock('../../stores/shortcuts', () => ({
  useShortcutStore: () => ({
    definitions: [
      { id: 'sql.runCurrent', label: '运行当前语句' },
      { id: 'sql.runAll', label: '运行全部' },
      { id: 'sql.runAllF5', label: '运行全部 (F5)' },
      { id: 'sql.runInNewResultTab', label: '在新结果标签执行' },
      { id: 'sql.save', label: '保存' },
      { id: 'sql.format', label: '格式化' },
      { id: 'sql.duplicateLine', label: '复制当前行' },
      { id: 'ai.inlineGenerate', label: 'AI 生成 SQL' },
    ],
    effectiveBindings: {},
    getBinding: vi.fn((id: string) => {
      const bindings: Record<string, any> = {
        'sql.runCurrent': { ctrlKey: true, shiftKey: false, altKey: false, key: 'Enter' },
        'sql.runAll': { ctrlKey: true, shiftKey: true, altKey: false, key: 'Enter' },
        'sql.runAllF5': { ctrlKey: false, shiftKey: false, altKey: false, key: 'F5' }
      }
      return bindings[id] ?? { ctrlKey: false, shiftKey: false, altKey: false, key: '' }
    }),
    bindingLabel: vi.fn((binding: any) => binding?.key ? `Ctrl+${binding.key}` : '')
  })
}))

vi.mock('../../stores/datasource', () => ({
  useDataSourceStore: () => ({
    dataSourceList,
    dataSources: dataSourceList,
    getConnectionState: hoisted.getConnectionStateMock,
    loadDatabasesForConnection: hoisted.loadDatabasesForConnectionMock,
    loadTablesForDatabase: hoisted.loadTablesForDatabaseMock,
    loadStrategyForConnection: vi.fn().mockResolvedValue('DATABASE_ONLY'),
    loadSchemasForDatabase: vi.fn().mockResolvedValue(undefined),
    list: vi.fn().mockResolvedValue([]),
    fetchConnections: vi.fn().mockResolvedValue([]),
    fetchDataSources: hoisted.fetchDataSourcesMock,
    removeConnectionState: hoisted.removeConnectionStateMock,
    refreshConnection: hoisted.refreshConnectionMock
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
    connections: dataSourceList,
    favorites: new Set<number>(),
    recent: [] as number[],
    load: vi.fn().mockResolvedValue(undefined)
  })
}))

vi.mock('../../utils/sqlModelManager', () => ({
  getOrCreateModel: vi.fn(() => ({})),
  disposeModel: vi.fn(),
  disposeAllModels: vi.fn()
}))

vi.mock('../../api/sql', () => ({
  executeSql: hoisted.executeSqlMock,
  // 工作台通过 useResultTotalCount 引用这两个导出；工厂 mock 会整体替换模块，
  // 缺一个导出就会在 setup 阶段直接抛错。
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
  evictMetadataCache: hoisted.evictMetadataCacheMock
}))

vi.mock('../../api/nosql', () => ({
  mongoExecute: vi.fn(),
  redisGetKeyDetail: vi.fn(),
  redisExecute: vi.fn(),
  redisScanKeys: vi.fn()
}))

// 类型判断保持与真实实现一致（Redis 连接节点必须走进 Redis 菜单分支），
// 仅加载类函数替换为空实现。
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
    REDIS_SCAN_BATCH: 100
  }
})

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
    dataSourceName: 'pg-main',
    databaseName: 'demo',
    dbType: 'MYSQL',
    editorSql: 'select 1',
    summary: 'MYSQL / demo'
  }))
}))

const Passthrough = defineComponent({
  name: 'Passthrough',
  setup(_, { slots }) {
    return () => h('div', slots.default?.())
  }
})

// 关键 stub：渲染 data 中的每个树节点（走组件真实插槽模板，从而可用 contextmenu 驱动），
// 并暴露 store.nodesMap 供断开逻辑定位 conn-<id> 节点。
const ElTreeStub = defineComponent({
  name: 'ElTree',
  props: { data: { type: Array, default: () => [] } },
  setup(props, { slots, expose }) {
    expose({
      store: { nodesMap: treeNodesMap },
      filter: vi.fn()
    })
    return () => h('div', { class: 'el-tree-stub' },
      [...(props.data as any[]), ...extraTreeNodes].map(node =>
        h('div', { class: 'el-tree-node-stub', 'data-node-key': node.id }, [
          slots.default?.({ data: node, node: { data: node } })
        ])
      )
    )
  }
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
              onClick: (event: MouseEvent) => emit('click', event)
            }, slots.default?.())
          }
        }),
        ElTooltip: Passthrough,
        ElDropdown: Passthrough,
        ElDropdownMenu: Passthrough,
        ElDropdownItem: Passthrough,
        ElIcon: Passthrough,
        ElTabs: Passthrough,
        ElTabPane: Passthrough,
        ElDialog: true,
        ElInput: true,
        ElSelect: true,
        ElOption: true,
        ElTree: ElTreeStub,
        ElTable: true,
        ElTableColumn: true,
        ElPagination: true,
        ElScrollbar: Passthrough,
        AiUnifiedPanel: true,
        AiPromptBar: true,
        AiQuickResponseCard: true,
        OutputPanel: true,
        ImportWizard: true,
        DataSyncDialog: true,
        DataCompareDialog: true,
        DataTransferDialog: true,
        ErDiagram: true,
        SnippetInsertDialog: true,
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

async function openTreeNodeContextMenu(wrapper: VueWrapper, nodeLabel: string) {
  const row = wrapper.findAll('.tree-row').find(r => r.find('.tree-label').text() === nodeLabel)
  expect(row, `应渲染出节点 ${nodeLabel} 的树行`).toBeTruthy()
  await row!.trigger('contextmenu', { clientX: 10, clientY: 10 })
  await nextTick()
  await nextTick()
  const menu = document.body.querySelector('.wb-context-menu')
  expect(menu, '右键后应弹出上下文菜单').toBeTruthy()
  return menu as HTMLElement
}

function findCtxItem(label: string): HTMLElement | null {
  const labels = Array.from(document.body.querySelectorAll('.wb-context-menu .ctx-item-label'))
  const hit = labels.find(el => el.textContent?.trim() === label)
  return (hit?.closest('.ctx-item') as HTMLElement) ?? null
}

async function clickCtxItem(label: string) {
  const item = findCtxItem(label)
  expect(item, `上下文菜单中应存在「${label}」项`).toBeTruthy()
  item!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  await flushPromises()
  await nextTick()
}

describe('WorkbenchView 连接节点右键菜单（断开连接 / 编辑连接）', () => {
  let elMessageSuccessSpy: ReturnType<typeof vi.spyOn>
  let elMessageErrorSpy: ReturnType<typeof vi.spyOn>
  let elMessageWarningSpy: ReturnType<typeof vi.spyOn>
  const wrappers: VueWrapper[] = []

  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    sessionStorage.clear()
    resetTreeNodesMap()
    hoisted.createEditorMock.mockImplementation(() => makeEditor())
    hoisted.executeSqlMock.mockResolvedValue({ success: true })
    elMessageSuccessSpy = vi.spyOn(ElMessage, 'success').mockImplementation(() => ({ close: vi.fn() } as any))
    elMessageErrorSpy = vi.spyOn(ElMessage, 'error').mockImplementation(() => ({ close: vi.fn() } as any))
    elMessageWarningSpy = vi.spyOn(ElMessage, 'warning').mockImplementation(() => ({ close: vi.fn() } as any))
  })

  afterEach(() => {
    while (wrappers.length) wrappers.pop()!.unmount()
    elMessageSuccessSpy.mockRestore()
    elMessageErrorSpy.mockRestore()
    elMessageWarningSpy.mockRestore()
  })

  function mountTracked() {
    const wrapper = mountWorkbench()
    wrappers.push(wrapper)
    return wrapper
  }

  it('断开连接：只移除连接状态并折叠节点，不触发重连与元数据缓存驱逐', async () => {
    const wrapper = mountTracked()
    await nextTick()
    await nextTick()

    await openTreeNodeContextMenu(wrapper, 'pg-main')
    // 菜单里应同时存在修复新增的"编辑连接…"与原有"断开连接"
    expect(findCtxItem('编辑连接…')).toBeTruthy()
    expect(findCtxItem('断开连接')).toBeTruthy()

    await clickCtxItem('断开连接')

    // 修复后行为：移除连接状态
    expect(hoisted.removeConnectionStateMock).toHaveBeenCalledTimes(1)
    expect(hoisted.removeConnectionStateMock).toHaveBeenCalledWith(1)

    // 回归断言（修复前的旧行为）：不得触发立即重连与元数据缓存驱逐
    expect(hoisted.refreshConnectionMock).not.toHaveBeenCalled()
    expect(hoisted.evictMetadataCacheMock).not.toHaveBeenCalled()

    // conn 节点被折叠且加载状态被重置（下次展开按需懒重连）
    const connNode = treeNodesMap['conn-1']
    expect(connNode.collapse).toHaveBeenCalledTimes(1)
    expect(connNode.loaded).toBe(false)
    expect(connNode.loading).toBe(false)
    expect(connNode.childNodes).toEqual([])

    // 成功提示
    expect(elMessageSuccessSpy).toHaveBeenCalledWith('已断开连接')
  })

  it('关系型连接节点的右键菜单包含「编辑连接…」，点击跳转连接管理并携带 connectionId', async () => {
    const wrapper = mountTracked()
    await nextTick()
    await nextTick()

    await openTreeNodeContextMenu(wrapper, 'pg-main')
    await clickCtxItem('编辑连接…')

    expect(hoisted.routerPushMock).toHaveBeenCalledWith({
      path: '/connections',
      query: { connectionId: '1' }
    })
    // 编辑动作不得误伤连接状态
    expect(hoisted.removeConnectionStateMock).not.toHaveBeenCalled()
  })

  it('Redis 连接节点的右键菜单包含「编辑连接…」，点击跳转并携带 connectionId', async () => {
    const wrapper = mountTracked()
    await nextTick()
    await nextTick()

    await openTreeNodeContextMenu(wrapper, 'cache-redis')
    await clickCtxItem('编辑连接…')

    expect(hoisted.routerPushMock).toHaveBeenCalledWith({
      path: '/connections',
      query: { connectionId: '2' }
    })
  })

  it('Kafka 连接节点的右键菜单包含「编辑连接…」，点击跳转并携带 connectionId', async () => {
    const wrapper = mountTracked()
    await nextTick()
    await nextTick()

    await openTreeNodeContextMenu(wrapper, 'events-kafka')
    await clickCtxItem('编辑连接…')

    expect(hoisted.routerPushMock).toHaveBeenCalledWith({
      path: '/connections',
      query: { connectionId: '3' }
    })
  })

  // 修复回归：这两项原来共用 action: 'open-connection-management'，都带 connectionId，
  // 于是「打开连接管理…」落地后被 ConnectionsView.openConnectionFromQuery 直接弹出编辑弹窗，
  // 和「编辑连接…」行为完全一样，用户看不到连接列表。
  it('「打开连接管理…」不带 connectionId，与「编辑连接…」行为区分开', async () => {
    const wrapper = mountTracked()
    await nextTick()
    await nextTick()

    await openTreeNodeContextMenu(wrapper, 'pg-main')
    expect(findCtxItem('打开连接管理…'), '菜单应存在「打开连接管理…」').toBeTruthy()
    await clickCtxItem('打开连接管理…')

    expect(hoisted.routerPushMock).toHaveBeenCalledTimes(1)
    expect(hoisted.routerPushMock).toHaveBeenCalledWith({ path: '/connections' })
    // 关键断言：不能带 connectionId，否则连接中心会自动弹编辑弹窗
    const pushArg = hoisted.routerPushMock.mock.calls[0][0] as any
    expect(pushArg.query?.connectionId, '「打开连接管理…」不应携带 connectionId').toBeUndefined()
  })

  it('同一菜单里「编辑连接…」与「打开连接管理…」必须是两个不同的 action', async () => {
    const wrapper = mountTracked()
    await nextTick()
    await nextTick()

    await openTreeNodeContextMenu(wrapper, 'pg-main')

    await clickCtxItem('编辑连接…')
    const editPush = hoisted.routerPushMock.mock.calls.at(-1)?.[0] as any
    expect(editPush).toEqual({ path: '/connections', query: { connectionId: '1' } })

    await openTreeNodeContextMenu(wrapper, 'pg-main')
    await clickCtxItem('打开连接管理…')
    const listPush = hoisted.routerPushMock.mock.calls.at(-1)?.[0] as any
    expect(listPush).toEqual({ path: '/connections' })

    expect(listPush, '两项若再次合并成同一 action，此断言会失败').not.toEqual(editPush)
  })
})


// 触发器"启用/禁用"修复回归：
// - 能力矩阵 trigger.toggle 仅 Oracle 系（ORACLE/DM/OCEANBASEORACLE）为 true，
//   菜单经 filterObjectMenu 按该能力过滤（MySQL 节点不得出现两项）；
// - Oracle 触发器执行 ALTER TRIGGER <quoted> ENABLE|DISABLE;（quoteIdentifier 大写+双引号），
//   成功 toast "触发器已启用/已禁用"，失败 toast 走 e?.message 兜底 "触发器启用/禁用失败"。
describe('WorkbenchView 触发器右键菜单（启用 / 禁用）', () => {
  const oracleTriggerNode = {
    id: 'trigger-4-HR-trg_orders_aiu',
    name: 'trg_orders_aiu',
    nodeKind: 'dbObject',
    objectKind: 'trigger',
    connId: 4,
    dbType: 'ORACLE',
    dbName: 'HR',
    schemaName: 'HR',
    isLeaf: true
  }
  const mysqlTriggerNode = {
    id: 'trigger-1-demo-trg_shop_bi',
    name: 'trg_shop_bi',
    nodeKind: 'dbObject',
    objectKind: 'trigger',
    connId: 1,
    dbType: 'MYSQL',
    dbName: 'demo',
    isLeaf: true
  }

  let elMessageSuccessSpy: ReturnType<typeof vi.spyOn>
  let elMessageErrorSpy: ReturnType<typeof vi.spyOn>
  const wrappers: VueWrapper[] = []

  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    sessionStorage.clear()
    resetTreeNodesMap()
    hoisted.createEditorMock.mockImplementation(() => makeEditor())
    hoisted.executeSqlMock.mockResolvedValue({ success: true })
    elMessageSuccessSpy = vi.spyOn(ElMessage, 'success').mockImplementation(() => ({ close: vi.fn() } as any))
    elMessageErrorSpy = vi.spyOn(ElMessage, 'error').mockImplementation(() => ({ close: vi.fn() } as any))
  })

  afterEach(() => {
    while (wrappers.length) wrappers.pop()!.unmount()
    elMessageSuccessSpy.mockRestore()
    elMessageErrorSpy.mockRestore()
  })

  function mountWithTrigger(node: any) {
    extraTreeNodes.push(node)
    const wrapper = mountWorkbench()
    wrappers.push(wrapper)
    return wrapper
  }

  it('Oracle 触发器菜单包含「启用触发器」「禁用触发器」，点击禁用执行 ALTER TRIGGER ... DISABLE', async () => {
    const wrapper = mountWithTrigger(oracleTriggerNode)
    await nextTick()
    await nextTick()

    await openTreeNodeContextMenu(wrapper, 'trg_orders_aiu')
    expect(findCtxItem('启用触发器'), 'Oracle 菜单应包含「启用触发器」').toBeTruthy()
    expect(findCtxItem('禁用触发器'), 'Oracle 菜单应包含「禁用触发器」').toBeTruthy()

    await clickCtxItem('禁用触发器')

    // quoteIdentifier('trg_orders_aiu', 'ORACLE') → 大写 + 双引号
    expect(hoisted.executeSqlMock).toHaveBeenCalledTimes(1)
    expect(hoisted.executeSqlMock).toHaveBeenCalledWith({
      dataSourceId: 4,
      databaseName: 'HR',
      schemaName: 'HR',
      sql: 'ALTER TRIGGER "TRG_ORDERS_AIU" DISABLE;'
    })
    expect(elMessageSuccessSpy).toHaveBeenCalledWith('触发器已禁用')
    expect(elMessageErrorSpy).not.toHaveBeenCalled()
  })

  it('Oracle 触发器点击「启用触发器」执行 ALTER TRIGGER ... ENABLE 并提示已启用', async () => {
    const wrapper = mountWithTrigger(oracleTriggerNode)
    await nextTick()
    await nextTick()

    await openTreeNodeContextMenu(wrapper, 'trg_orders_aiu')
    await clickCtxItem('启用触发器')

    expect(hoisted.executeSqlMock).toHaveBeenCalledTimes(1)
    expect(hoisted.executeSqlMock).toHaveBeenCalledWith({
      dataSourceId: 4,
      databaseName: 'HR',
      schemaName: 'HR',
      sql: 'ALTER TRIGGER "TRG_ORDERS_AIU" ENABLE;'
    })
    expect(elMessageSuccessSpy).toHaveBeenCalledWith('触发器已启用')
    expect(elMessageErrorSpy).not.toHaveBeenCalled()
  })

  it('MySQL 触发器菜单按能力过滤，不含「启用触发器」「禁用触发器」', async () => {
    const wrapper = mountWithTrigger(mysqlTriggerNode)
    await nextTick()
    await nextTick()

    await openTreeNodeContextMenu(wrapper, 'trg_shop_bi')
    // 对照项：菜单确实打开了（无能力映射的"复制名"始终保留）
    expect(findCtxItem('复制名'), 'MySQL 触发器菜单应包含「复制名」（证明菜单已渲染）').toBeTruthy()
    expect(findCtxItem('启用触发器'), 'MySQL 不支持 toggle，菜单应过滤掉「启用触发器」').toBeNull()
    expect(findCtxItem('禁用触发器'), 'MySQL 不支持 toggle，菜单应过滤掉「禁用触发器」').toBeNull()
  })

  it('禁用语句执行失败时提示「触发器禁用失败」（e.message 缺失时走兜底文案）', async () => {
    hoisted.executeSqlMock.mockRejectedValue({})
    const wrapper = mountWithTrigger(oracleTriggerNode)
    await nextTick()
    await nextTick()

    await openTreeNodeContextMenu(wrapper, 'trg_orders_aiu')
    await clickCtxItem('禁用触发器')

    expect(hoisted.executeSqlMock).toHaveBeenCalledTimes(1)
    expect(elMessageErrorSpy).toHaveBeenCalledWith('触发器禁用失败')
    expect(elMessageSuccessSpy).not.toHaveBeenCalled()
  })

  it('启用语句执行失败时提示「触发器启用失败」（e.message 缺失时走兜底文案）', async () => {
    hoisted.executeSqlMock.mockRejectedValue({})
    const wrapper = mountWithTrigger(oracleTriggerNode)
    await nextTick()
    await nextTick()

    await openTreeNodeContextMenu(wrapper, 'trg_orders_aiu')
    await clickCtxItem('启用触发器')

    expect(hoisted.executeSqlMock).toHaveBeenCalledTimes(1)
    expect(elMessageErrorSpy).toHaveBeenCalledWith('触发器启用失败')
    expect(elMessageSuccessSpy).not.toHaveBeenCalled()
  })
})
