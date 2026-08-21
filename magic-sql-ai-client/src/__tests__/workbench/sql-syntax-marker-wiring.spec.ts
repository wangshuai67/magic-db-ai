/**
 * SQL 语法标记接线回归（`WorkbenchView.runSqlSyntaxCheck`）。
 *
 * `sqlValidator.ts` 自己有两份纯函数单测（sql-validator*.spec.ts），`sql-syntax/`
 * 下还有五层方言回归。都没覆盖的是**中间那层接线**：解析结果怎么落到编辑器上。
 * 这层全是「静默失效」型的坑——坏掉之后解析器照样返回正确错误、单测照样全绿，
 * 只有用户看不见（或看见不该看见的）红波浪线：
 *
 *  1. 设置开关关掉后，必须把已画的 marker 清掉，而不是留在屏幕上；
 *  2. Oracle / SQL Server 这类没有 grammar 的方言必须清空并且不加载解析器；
 *  3. 解析是 async 的，解析期间用户接着打字或切了标签页，回来时不能把旧结果
 *     画到新内容 / 新 model 上（这个陈旧守卫是最容易被"简化"掉的一行）；
 *  4. 输入要防抖，否则每个按键都触发一次 ANTLR 解析；
 *  5. 卸载时定时器和 marker 都要清。
 *
 * 断言目标是 `monaco.editor.setModelMarkers` 的真实调用序列（owner + marker 数组），
 * 解析器用真的 dt-sql-parser，不 mock —— 这样"哪些 SQL 该报错"和"报错该怎么落地"
 * 是同一条链路上验证的。
 */

import { mount } from '@vue/test-utils'
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, reactive, ref } from 'vue'
import * as monacoNs from 'monaco-editor'
import WorkbenchView from '../../views/WorkbenchView.vue'
import { SQL_SYNTAX_MARKER_OWNER } from '../../utils/workbench/sqlValidator'

/** 首次加载某方言的 ANTLR 语法（~3.5MB + ATN 反序列化）可能超过默认 5s。 */
const PARSER_TIMEOUT = 30000

const hoisted = vi.hoisted(() => ({
  createEditorMock: vi.fn(),
  setModelMarkersMock: vi.fn(),
  registerCommandMock: vi.fn(() => ({ dispose: vi.fn() })),
}))

/* ===== 可控编辑器：model 必须是稳定对象 ===== */

/**
 * 稳定的 model 替身。
 *
 * `getModel()` 每次返回新对象的话，`runSqlSyntaxCheck` 里那句
 * `sqlEditor?.getModel() !== model` 会永远成立，陈旧守卫恒真、marker 永远画不上去,
 * 于是「不该画」的用例假绿、「该画」的用例真红。所以这里整份 spec 共用一个实例。
 */
class FakeModel {
  value = ''
  versionId = 1
  getValue() { return this.value }
  getVersionId() { return this.versionId }
  getValueInRange() { return this.value }
  getOffsetAt() { return 0 }
  getLineMaxColumn() { return 200 }
  getLineContent() { return this.value.split('\n')[0] ?? '' }
  getLineCount() { return this.value.split('\n').length }
}

const model = new FakeModel()
/** `getModel()` 实际返回的东西。换成别的对象即模拟切换标签页。 */
let currentModel: unknown = model

/** 编辑器事件监听器：mount 之后由测试手动触发，不依赖真实 DOM 输入。 */
const listeners: {
  contentChange: Array<() => void>
  modelChange: Array<() => void>
} = { contentChange: [], modelChange: [] }

function makeEditor() {
  return {
    getValue: vi.fn(() => model.value),
    setValue: vi.fn((v: string) => { model.value = v }),
    focus: vi.fn(),
    setModel: vi.fn(),
    restoreViewState: vi.fn(),
    saveViewState: vi.fn(() => ({})),
    onDidChangeModelContent: vi.fn((fn: () => void) => {
      listeners.contentChange.push(fn)
      return { dispose: vi.fn() }
    }),
    onDidChangeModel: vi.fn((fn: () => void) => {
      listeners.modelChange.push(fn)
      return { dispose: vi.fn() }
    }),
    onDidChangeCursorSelection: vi.fn(() => ({ dispose: vi.fn() })),
    onDidType: vi.fn(() => ({ dispose: vi.fn() })),
    addCommand: vi.fn(),
    addAction: vi.fn(),
    createDecorationsCollection: vi.fn(() => ({ set: vi.fn(), clear: vi.fn() })),
    addContentWidget: vi.fn(),
    layoutContentWidget: vi.fn(),
    removeContentWidget: vi.fn(),
    updateOptions: vi.fn(),
    executeEdits: vi.fn(),
    getModel: vi.fn(() => currentModel),
    getSelection: vi.fn(() => ({ isEmpty: () => true })),
    getPosition: vi.fn(() => ({ lineNumber: 1, column: 1 })),
    getLayoutInfo: vi.fn(() => ({ width: 800, height: 400 })),
    layout: vi.fn(),
    dispose: vi.fn(),
  }
}

/* ===== store / 依赖 mock（与 ai-agent-unmount.spec.ts 同一套骨架） ===== */

const activeTab = reactive<any>({
  id: 'tab-1', title: 'SQL 1', mode: 'query', sql: '', savedSql: '',
  connectionId: 1, database: 'demo', schemaName: 'public',
  modelUri: 'inmemory://tab-1', viewStateJson: null, running: false, lastExecution: null,
  resultState: { breadcrumb: '', kind: 'grid', columns: [], rows: [] },
  resultSets: [], activeResultSetIndex: 0, executionMessages: [],
  dataViewMode: 'grid', activeResultTab: 'data', resultSearch: '',
  resultPage: 1, resultPageSize: 100, resultSort: null,
  showDataTab: false, showTableListTab: false, createdAt: Date.now(),
})

/** 连接的 dbType 决定方言路由，逐用例改写。 */
const dataSourceList = reactive<any[]>([{ id: 1, name: 'local', dbType: 'MYSQL' }])

/** `ui.sqlSyntaxCheck` 是被 watch 的开关，必须 reactive 才能测「关掉后清空」。 */
const uiStore = reactive({
  theme: 'light', fontSize: 13, sqlSyntaxCheck: true,
  aiDefaultProvider: 'gpt-4.1', aiStreaming: true, aiShowCost: true, aiTemperature: 0.3,
})

vi.mock('vue-router', () => ({
  useRoute: () => ({ query: {} }),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}))

vi.mock('monaco-editor', () => ({
  KeyMod: { CtrlCmd: 2048, Shift: 1024, Alt: 512 },
  KeyCode: {
    Enter: 3, KeyS: 49, KeyF: 36, KeyD: 33, KeyK: 41,
    KeyE: 35, KeyO: 45, KeyR: 48, F5: 63, Slash: 85, Space: 10,
  },
  Range: vi.fn(function (this: any, a: number, b: number, c: number, d: number) {
    return { startLineNumber: a, startColumn: b, endLineNumber: c, endColumn: d }
  }),
  MarkerSeverity: { Hint: 1, Info: 2, Warning: 4, Error: 8 },
  editor: {
    create: hoisted.createEditorMock,
    setTheme: vi.fn(),
    setModelMarkers: hoisted.setModelMarkersMock,
    registerCommand: hoisted.registerCommandMock,
    defineTheme: vi.fn(),
    InjectedTextCursorStops: { None: 3 },
  },
  languages: {
    registerCompletionItemProvider: vi.fn(() => ({ dispose: vi.fn() })),
    registerInlineCompletionsProvider: vi.fn(() => ({ dispose: vi.fn() })),
    setMonarchTokensProvider: vi.fn(() => ({ dispose: vi.fn() })),
    setLanguageConfiguration: vi.fn(() => ({ dispose: vi.fn() })),
    CompletionItemKind: { Keyword: 1, Function: 2, Field: 3, Snippet: 4 },
    CompletionItemInsertTextRule: { InsertAsSnippet: 4 },
  },
  Uri: { parse: (v: string) => v },
}))

/**
 * 真实 sqlValidator + 调用计数。
 *
 * 防抖要挡住的是「每个按键跑一次 ANTLR 解析」，而这件事在 marker 层面**看不出来**：
 * 陈旧守卫会把中间几轮的结果全丢掉，最终 setModelMarkers 仍然只调一次。
 * 所以必须直接数 validateSql 的调用次数，否则「删掉防抖」这个回归是抓不到的
 * （实测：只断言 marker 次数时，删掉 300ms 防抖整份 spec 依然全绿）。
 * 这里只是包一层计数，解析行为还是真的。
 */
const validateSqlCalls: string[] = []
/**
 * 「解析进行中」的注入点。
 *
 * 陈旧守卫要测的是「解析开始之后、结果回来之前」发生了变化，这个窗口必须精确命中：
 * 在 fire 事件之后立刻改动，改的是**防抖窗口**而不是解析窗口——那时 runSqlSyntaxCheck
 * 还没开始，它会直接读到新状态、走正常路径画上去，守卫压根没参与。
 * 所以这里让替身在真正开始解析时回调，测试在回调里制造扰动。
 */
let onValidateStart: ((sql: string) => void) | null = null
vi.mock('../../utils/workbench/sqlValidator', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../utils/workbench/sqlValidator')>()
  return {
    ...actual,
    validateSql: vi.fn(async (sql: string, dbType?: string) => {
      validateSqlCalls.push(sql)
      onValidateStart?.(sql)
      return actual.validateSql(sql, dbType)
    }),
  }
})

vi.mock('../../stores/workbench', () => ({
  useWorkbenchStore: () => reactive({
    running: false,
    activeConnection: { id: 1, name: 'local', dbType: 'MYSQL' },
    activeDatabase: 'demo', activeSchema: 'public', lastExecution: null,
    activateExecutionContext: vi.fn(), syncExecutionContext: vi.fn(),
  }),
}))

vi.mock('../../stores/databaseCapabilities', () => ({
  useDatabaseCapabilitiesStore: () => ({
    hasSnapshot: false,
    supports: vi.fn(() => true),
    unsupportedReason: vi.fn(() => null),
  }),
}))

vi.mock('../../stores/tabs', () => ({
  useTabStore: () => ({
    tabs: [activeTab], activeTabId: activeTab.id, activeTab, hasDirtyTabs: false,
    createTab: vi.fn(() => activeTab), switchTab: vi.fn(),
    updateTabSql: vi.fn((_id: string, sql: string) => { activeTab.sql = sql }),
    updateTabResult: vi.fn(), updateTabResultUi: vi.fn(), updateTabConnection: vi.fn(),
    setMaxResultRuns: vi.fn(),
    // 这些用例不测结果标签，beginResultRun 返回 undefined 表示没建归档，视图按 run?.id 兜底
    beginResultRun: vi.fn(),
    finishResultRun: vi.fn(),
    setTabRunning: vi.fn(), setTabLastExecution: vi.fn(), markTabSaved: vi.fn(),
    persistToLocalStorage: vi.fn(), isTabDirty: vi.fn(() => false),
    removeTab: vi.fn(), removeOtherTabs: vi.fn(), removeRightTabs: vi.fn(),
    removeAllTabs: vi.fn(), saveViewState: vi.fn(),
  }),
}))

vi.mock('../../stores/shortcuts', () => ({
  useShortcutStore: () => ({
    definitions: [], effectiveBindings: {},
    getBinding: vi.fn(() => ({ ctrlKey: false, shiftKey: false, altKey: false, key: '' })),
    setBinding: vi.fn(), bindingLabel: vi.fn(() => ''),
  }),
}))

vi.mock('../../stores/datasource', () => ({
  useDataSourceStore: () => ({
    dataSourceList, dataSources: dataSourceList,
    getConnectionState: vi.fn(() => ({
      status: 'online', tablesMap: {}, viewsMap: {},
      functionsMap: {}, proceduresMap: {}, triggersMap: {},
    })),
    loadDatabasesForConnection: vi.fn().mockResolvedValue([]),
    loadTablesForDatabase: vi.fn().mockResolvedValue([]),
    // PG/Oracle 这类需要 schema 选择器的方言，会在 immediate watcher 里被调用；
    // 缺了会变成 unhandled rejection（测试仍然"通过"，但污染整份 spec）
    loadStrategyForConnection: vi.fn().mockResolvedValue('CATALOG_ONLY'),
    loadSchemasForConnection: vi.fn().mockResolvedValue([]),
    list: vi.fn().mockResolvedValue([]),
    fetchConnections: vi.fn().mockResolvedValue([]),
    fetchDataSources: vi.fn().mockResolvedValue([]),
  }),
}))

vi.mock('../../stores/ui', () => ({ useUiStore: () => uiStore }))
vi.mock('../../stores/session', () => ({ useSessionStore: () => ({}) }))
vi.mock('../../stores/connections', () => ({
  useConnectionsStore: () => ({
    connections: dataSourceList, favorites: new Set<number>(), recent: [1],
    load: vi.fn().mockResolvedValue(undefined),
  }),
}))

vi.mock('../../utils/sqlModelManager', () => ({
  // 返回同一个稳定 model：陈旧守卫比的是对象身份
  getOrCreateModel: vi.fn(() => model),
  disposeModel: vi.fn(), disposeAllModels: vi.fn(),
}))

vi.mock('../../composables/useAiInlineCompletion', () => ({
  registerAiInlineCompletionProvider: vi.fn(() => ({ dispose: vi.fn() })),
  setInlineCompletionEnabled: vi.fn(),
  isInlineCompletionEnabled: vi.fn(() => false),
  getInlineCompletions: vi.fn().mockResolvedValue([]),
  // WorkbenchView 直接把这个 ref 赋给 aiInlineEnabled，缺了会在 setup 阶段抛错
  inlineCompletionEnabled: ref(false),
}))

vi.mock('../../api/ai', () => ({
  generateSqlStream: vi.fn(), explainSqlStream: vi.fn(),
  generateSql: vi.fn(), explainSql: vi.fn(), optimizeSql: vi.fn(),
  rewriteSql: vi.fn(), riskCheckSql: vi.fn(), designTable: vi.fn(),
  fixSql: vi.fn(), analyzeResult: vi.fn(), generateNextQuery: vi.fn(),
  agentStartRun: vi.fn(), agentCancelRun: vi.fn(),
  getAiProviders: vi.fn().mockResolvedValue([]),
  inferGeneratorRules: vi.fn(), explainPlan: vi.fn(), generateIndex: vi.fn(),
}))

vi.mock('../../api/sql', () => ({
  executeSql: vi.fn(),
  countSqlRows: vi.fn().mockResolvedValue({ success: true, totalRows: 0, totalState: 'exact', status: 'success' }),
  cancelSqlExecution: vi.fn().mockResolvedValue({ status: 'cancelled', found: true }),
}))

vi.mock('../../api/metadata', () => ({
  getTableDetail: vi.fn(), getTables: vi.fn().mockResolvedValue([]),
  exportDatabaseDdl: vi.fn(),
  getSchemaHint: vi.fn().mockResolvedValue({ tables: [], columns: {}, columnDetails: {} }),
  getSchemaContextForSql: vi.fn().mockResolvedValue({ tables: [], columns: {}, columnDetails: {} }),
  createDatabase: vi.fn(), renameObject: vi.fn(), evictMetadataCache: vi.fn(),
}))

vi.mock('../../api/nosql', () => ({
  mongoExecute: vi.fn(), redisGetKeyDetail: vi.fn(), redisExecute: vi.fn(), redisScanKeys: vi.fn(),
}))

vi.mock('../../composables/useWorkbenchNoSqlTree', () => ({
  isNoSqlDbType: vi.fn(() => false), isRedisDbType: vi.fn(() => false), isMongoDbType: vi.fn(() => false),
  loadMongoConnectionNode: vi.fn(), loadMongoDatabaseNode: vi.fn(), loadMongoChildNode: vi.fn(),
  loadRedisConnectionNode: vi.fn(), loadRedisDatabaseNode: vi.fn(), loadRedisChildNode: vi.fn(),
  REDIS_TYPE_FOLDERS: [], REDIS_SCAN_BATCH: 100,
}))

vi.mock('../../api/saved-queries', () => ({
  listSavedQueries: vi.fn().mockResolvedValue([]),
  createSavedQuery: vi.fn(), updateSavedQuery: vi.fn(), deleteSavedQuery: vi.fn(),
}))

vi.mock('../../api/plugins', () => ({ listInstalledPluginTools: vi.fn().mockResolvedValue([]) }))

vi.mock('../../utils/resultExport', () => ({
  useResultExport: () => ({ exportCsv: vi.fn(), exportExcel: vi.fn(), exportJson: vi.fn() }),
}))

vi.mock('../../utils/sqlAnalysis', () => ({
  splitStatements: vi.fn((sql: string) => [sql]),
  analyzeBatch: vi.fn(() => ({ dangerous: false })),
  confirmDangerousSql: vi.fn().mockResolvedValue(true),
}))

vi.mock('../../utils/sqlFormatter', () => ({ smartFormatSql: (sql: string) => sql }))

vi.mock('../../utils/dmlGenerator', () => ({
  quoteId: vi.fn((v: string) => v), generateUpdateSqlsFromChanges: vi.fn(() => []),
  generateInsertSql: vi.fn(() => ''), generateDeleteSql: vi.fn(() => ''),
  injectVirtualPk: vi.fn((rows: any[]) => rows),
}))

vi.mock('../../utils/sqlLanguageHelper', () => ({ sqlLanguageForDbType: vi.fn(() => 'mysql') }))
vi.mock('../../composables/useVirtualKeySettings', () => ({ getVirtualKey: vi.fn(), saveVirtualKey: vi.fn() }))

vi.mock('../../types/ai-context', () => ({
  buildAiContextSnapshot: vi.fn(() => ({
    dataSourceId: 1, dataSourceName: 'local', databaseName: 'demo',
    dbType: 'MYSQL', editorSql: '', summary: 'MYSQL / demo',
  })),
}))

/* ===== 挂载 ===== */

const Passthrough = defineComponent({
  name: 'Passthrough',
  setup: (_, { slots }) => () => h('div', slots.default?.()),
})

function mountWorkbench() {
  return mount(WorkbenchView, {
    global: {
      stubs: {
        DIcon: defineComponent({ name: 'DIcon', setup: () => () => h('span') }),
        ElButton: true, ElTooltip: Passthrough, ElDropdown: Passthrough,
        ElDropdownMenu: Passthrough, ElDropdownItem: Passthrough, ElIcon: Passthrough,
        ElTabs: Passthrough, ElTabPane: Passthrough, ElDialog: Passthrough,
        ElScrollbar: Passthrough, ElInput: true, ElSelect: true, ElOption: true,
        ElTree: true, ElTable: true, ElTableColumn: true, ElPagination: true,
        ElSwitch: true, ElCheckbox: true, ElRadioGroup: true, ElRadio: true,
        AiUnifiedPanel: true, AiPromptBar: true, AiQuickResponseCard: true,
        OutputPanel: true, ImportWizard: true, DataSyncDialog: true,
        DataCompareDialog: true, DataTransferDialog: true, ErDiagram: true,
        SnippetInsertDialog: true, SnippetCreateDialog: true,
        DataTab: true, MetaTab: true, DdlTab: true, DesignerTab: true,
        MonacoSqlEditor: true, ServerMonitor: true, BackupRestore: true,
        DataDictionary: true, ErModeling: true, DataGenerator: true,
        DialogFullscreenHeader: true,
      },
    },
    attachTo: document.body,
  })
}

/* ===== 断言辅助 ===== */

/** 只看语法 marker 的调用，忽略其他 owner（真实代码只用一个 owner，这是防回归）。 */
function syntaxMarkerCalls() {
  return hoisted.setModelMarkersMock.mock.calls.filter(c => c[1] === SQL_SYNTAX_MARKER_OWNER)
}

/** 最后一次画上去的 marker 数组；从未调用过返回 null（和「画了空数组」区分）。 */
function lastMarkers(): any[] | null {
  const calls = syntaxMarkerCalls()
  return calls.length ? (calls[calls.length - 1][2] as any[]) : null
}

/**
 * 改写编辑器内容并推进防抖，等解析落地。
 *
 * 真实链路是 onDidChangeModelContent → scheduleSqlSyntaxCheck（300ms 防抖）→
 * async validateSql。这里用真定时器 + 真解析器，只把等待封装起来。
 */
async function typeSql(sql: string) {
  model.value = sql
  model.versionId += 1
  for (const fn of listeners.contentChange) fn()
  await waitForMarkers()
}

/** 等到防抖触发且解析结果落地（首次加载语法要等 ANTLR）。 */
async function waitForMarkers(fromCount = syntaxMarkerCalls().length) {
  await vi.waitFor(() => {
    expect(syntaxMarkerCalls().length).toBeGreaterThan(fromCount)
  }, { timeout: PARSER_TIMEOUT, interval: 20 })
  await nextTick()
}

describe('SQL 语法标记接线（WorkbenchView → Monaco marker）', () => {
  let wrapper: ReturnType<typeof mountWorkbench> | null = null

  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    hoisted.createEditorMock.mockImplementation(() => makeEditor())
    listeners.contentChange = []
    listeners.modelChange = []
    model.value = ''
    model.versionId = 1
    currentModel = model
    onValidateStart = null
    validateSqlCalls.length = 0
    dataSourceList.splice(0, dataSourceList.length, { id: 1, name: 'local', dbType: 'MYSQL' })
    uiStore.sqlSyntaxCheck = true
    activeTab.connectionId = 1
    activeTab.sql = ''
  })

  afterEach(async () => {
    wrapper?.unmount()
    wrapper = null
    // 卸载后再等过一个防抖窗口，把可能残留的定时器放掉。
    // 正常代码里 disposeSqlEditor 已经清了定时器，这里是空等；
    // 一旦那处清理被删掉，残留定时器会落进**下一个**用例里画出多余 marker，
    // 让一个和它无关的用例变红。真正该抓这件事的是「卸载」那条用例，
    // 所以这里把污染拦在用例边界上，不让失败跑错地方。
    await new Promise(r => setTimeout(r, 400))
  })

  /** 挂载并把编辑器接线跑起来（initSqlEditor 在 nextTick 里）。 */
  async function setup() {
    wrapper = mountWorkbench()
    await nextTick()
    await nextTick()
    // 编辑器必须真的建起来了，否则后面所有断言都是在测空气
    expect(hoisted.createEditorMock).toHaveBeenCalled()
    expect(listeners.contentChange.length).toBeGreaterThan(0)
    // 挂载时 initSqlEditor 会立刻跑一轮初始校验（空 SQL）。必须**等它落地**再清计数：
    // 首次加载 ANTLR 语法要几百毫秒，直接清掉的话这一轮会在用例中途才 resolve，
    // 凭空多出一次 marker 调用，让「不该画」类断言随机变红（而且原因和标题无关）。
    await vi.waitFor(() => {
      expect(hoisted.setModelMarkersMock.mock.calls.length).toBeGreaterThan(0)
    }, { timeout: PARSER_TIMEOUT, interval: 20 })
    await nextTick()
    hoisted.setModelMarkersMock.mockClear()
    validateSqlCalls.length = 0
  }

  it('MySQL 语法错误会画出带位置的 marker', async () => {
    await setup()
    await typeSql('SELECT * FORM;')

    const markers = lastMarkers()
    expect(markers, '语法错误应该画出 marker').not.toBeNull()
    expect(markers!.length).toBeGreaterThan(0)
    const m = markers![0]
    // 位置必须是 1 起的真实坐标，不能是 0 / undefined：Monaco 对 0 列的 marker
    // 不画波浪线，用户就什么都看不到，而单测只看数量的话仍然是绿的
    expect(m.startLineNumber).toBeGreaterThanOrEqual(1)
    expect(m.startColumn).toBeGreaterThanOrEqual(1)
    expect(m.endColumn).toBeGreaterThan(m.startColumn - 1)
    expect(m.severity).toBe(monacoNs.MarkerSeverity.Error)
    expect(String(m.message).length).toBeGreaterThan(0)
    // owner 必须是我们自己的，否则会连别人的 marker 一起清掉
    expect(syntaxMarkerCalls().at(-1)![1]).toBe(SQL_SYNTAX_MARKER_OWNER)
    // 画到的是当前 model，不是别的对象
    expect(syntaxMarkerCalls().at(-1)![0]).toBe(model)
  }, PARSER_TIMEOUT)

  it('合法 MySQL 会把 marker 清成空数组（而不是不调用）', async () => {
    await setup()
    await typeSql('SELECT * FROM users WHERE id = 1;')
    expect(lastMarkers()).toEqual([])
  }, PARSER_TIMEOUT)

  it('改对之后上一轮的 marker 会被覆盖清掉', async () => {
    await setup()
    await typeSql('SELECT * FORM;')
    expect(lastMarkers()!.length).toBeGreaterThan(0)

    await typeSql('SELECT * FROM users;')
    expect(lastMarkers()).toEqual([])
  }, PARSER_TIMEOUT)

  /**
   * 方言路由的判别式：PG 的 `::` 强制转换。
   * mysql 语法报 `':' is not valid at this position`，pg 语法干净通过。
   * （不要用 `ANY(ARRAY[...])`：两套 bundled grammar 都不认，两边都报错，
   *   拿它做判别式的话无论路由对不对都是同样结果。）
   */
  const PG_ONLY_SQL = 'SELECT id::text FROM t;'

  it('PostgreSQL 连接走 pg 语法，PG 独有写法不报错', async () => {
    dataSourceList[0].dbType = 'POSTGRESQL'
    await setup()
    await typeSql(PG_ONLY_SQL)
    expect(lastMarkers()).toEqual([])
  }, PARSER_TIMEOUT)

  it('同一段 PG 写法在 MySQL 连接下会报错（证明路由按连接生效）', async () => {
    dataSourceList[0].dbType = 'MYSQL'
    await setup()
    await typeSql(PG_ONLY_SQL)
    // 与上一条构成对照：同样的 SQL，只因连接 dbType 不同而结果相反。
    // 少了这条，「PG 不报错」也可能只是因为解析器根本没跑。
    expect(lastMarkers()!.length).toBeGreaterThan(0)
  }, PARSER_TIMEOUT)

  /**
   * 不支持的方言不会出现误报红线。
   *
   * 注意这条**不能**证明「没加载解析器」：`validateSql` 自己对 Oracle 也返回 []，
   * 所以就算 WorkbenchView 里那道 `dialectForDbType` 短路被删掉，可见结果一样是空
   * marker，这条依旧绿。那道短路的价值是别去 import ~3.5MB 的 ANTLR 语法（性能），
   * 从挂载组件这一侧观察不到，不在这份 spec 的能力范围内。
   * 这条守住的是用户可见的部分：Oracle/SQL Server 上永远不冒红波浪线。
   */
  it('不支持的方言（Oracle）不会画出任何 marker', async () => {
    dataSourceList[0].dbType = 'ORACLE'
    await setup()

    model.value = 'SELECT FROM WHERE 完全不是 SQL'
    model.versionId += 1
    for (const fn of listeners.contentChange) fn()
    await vi.waitFor(() => {
      expect(syntaxMarkerCalls().length).toBeGreaterThan(0)
    }, { timeout: 3000, interval: 20 })
    expect(syntaxMarkerCalls().every(c => (c[2] as any[]).length === 0)).toBe(true)
  })

  it('关掉设置开关会立刻清掉已画的 marker', async () => {
    await setup()
    await typeSql('SELECT * FORM;')
    expect(lastMarkers()!.length).toBeGreaterThan(0)

    const before = syntaxMarkerCalls().length
    uiStore.sqlSyntaxCheck = false
    await nextTick()
    await vi.waitFor(() => {
      expect(syntaxMarkerCalls().length).toBeGreaterThan(before)
    }, { timeout: 3000, interval: 20 })
    expect(lastMarkers(), '关掉开关后必须清空，不能把红线留在屏幕上').toEqual([])
  }, PARSER_TIMEOUT)

  it('开关关闭时继续编辑不会再解析出 marker', async () => {
    uiStore.sqlSyntaxCheck = false
    await setup()

    model.value = 'SELECT * FORM;'
    model.versionId += 1
    for (const fn of listeners.contentChange) fn()
    await vi.waitFor(() => {
      expect(syntaxMarkerCalls().length).toBeGreaterThan(0)
    }, { timeout: 3000, interval: 20 })
    // 只会有清空调用，永远不会出现非空 marker
    expect(syntaxMarkerCalls().every(c => (c[2] as any[]).length === 0)).toBe(true)
  })

  /**
   * 连续输入只跑一次解析。
   *
   * 这条断言的是 **validateSql 的调用次数**，不是 marker 次数。原因值得写下来：
   * 陈旧守卫（versionId 比对）会把连打 6 下产生的前 5 轮结果全丢掉，所以
   * 「画了几次」在有无防抖两种实现下都等于 1 —— 只数 marker 的话，把 300ms 防抖
   * 整段删掉这条依然是绿的（实测过）。防抖真正省下来的是 6 次 ANTLR 解析，
   * 那个开销只在解析器入口可见。
   */
  it('连续输入只触发一次解析（防抖）', async () => {
    await setup()
    // 6 次连续变更，间隔远小于 300ms 防抖窗口
    for (let i = 0; i < 6; i++) {
      model.value = 'SELECT * FORM'.slice(0, 8 + i)
      model.versionId += 1
      for (const fn of listeners.contentChange) fn()
    }
    await waitForMarkers()
    // 等防抖窗口彻底过去，确认没有拖后腿的第二轮
    await new Promise(r => setTimeout(r, 500))
    expect(
      validateSqlCalls.length,
      '连续输入必须被防抖成一次解析，否则每个按键都跑一次 ANTLR',
    ).toBe(1)
    // 跑的那一次必须是最后的内容，不能是防抖窗口里某个中间态
    expect(validateSqlCalls[0]).toBe(model.value)
    expect(syntaxMarkerCalls().length).toBe(1)
  }, PARSER_TIMEOUT)

  it('解析期间内容又变了：陈旧结果不会画到新内容上', async () => {
    await setup()
    // 扰动必须发生在**解析中**：解析一开始就把版本推进，模拟「等解析的这段时间
    // 里用户又打了字」。守卫拿 versionAtStart 和回来时的版本比，必须丢弃这一轮。
    onValidateStart = () => { model.versionId += 1 }

    model.value = 'SELECT * FORM;'
    model.versionId += 1
    for (const fn of listeners.contentChange) fn()

    await new Promise(r => setTimeout(r, 1500))
    expect(validateSqlCalls.length, '解析必须真的跑过，否则这条什么也没测').toBe(1)
    expect(
      syntaxMarkerCalls().length,
      '版本已变的这一轮解析结果必须被丢弃，不能画到已经改过的内容上',
    ).toBe(0)
  }, PARSER_TIMEOUT)

  it('解析期间切换标签页：这一轮结果整体作废', async () => {
    await setup()
    const otherModel = new FakeModel()
    otherModel.value = 'SELECT 1;'

    // 换 model 必须发生在**解析中**。放在 fire 之后立刻换是无效测法：那时还在 300ms
    // 防抖窗口里，runSqlSyntaxCheck 尚未开始，它会直接读到新 model 并正常画上去，
    // 守卫根本没参与——守卫被删掉这条照样绿。
    onValidateStart = () => { currentModel = otherModel }

    model.value = 'SELECT * FORM;'
    model.versionId += 1
    // 以触发时刻为基线，只统计这一轮新增的调用。用绝对条数的话，
    // 上一个用例遗漏的防抖定时器落进来就会让这里红，红的原因还和标题无关。
    const before = syntaxMarkerCalls().length
    for (const fn of listeners.contentChange) fn()

    await new Promise(r => setTimeout(r, 1500))
    expect(validateSqlCalls.length, '解析必须真的跑过，否则这条什么也没测').toBe(1)
    // 断言「这一轮一次都没画」，而不是「没画到 otherModel 上」：
    // 代码画的目标是闭包里捕获的旧 model，本来就永远不会是 otherModel，
    // 那个断言在守卫被删掉时依然成立，是个假绿。守卫真正保证的是这一轮整体作废——
    // 否则旧 model 会留着一份对不上当前编辑器状态的 marker，切回来就是幽灵红线。
    expect(
      syntaxMarkerCalls().length - before,
      '切换 model 后这一轮解析结果必须整体丢弃，不能再往旧 model 上画',
    ).toBe(0)
  }, PARSER_TIMEOUT)

  it('切换标签页（onDidChangeModel）会对新 model 重新校验', async () => {
    await setup()
    const before = syntaxMarkerCalls().length
    expect(listeners.modelChange.length).toBeGreaterThan(0)
    for (const fn of listeners.modelChange) fn()
    // 切 model 不触发 content 事件，必须由 onDidChangeModel 兜住，
    // 否则新标签页永远不校验（或者残留上一个标签页的红线）
    await vi.waitFor(() => {
      expect(syntaxMarkerCalls().length).toBeGreaterThan(before)
    }, { timeout: PARSER_TIMEOUT, interval: 20 })
  }, PARSER_TIMEOUT)

  it('卸载时清掉 marker，且挂起的防抖不会在卸载后再画', async () => {
    await setup()
    model.value = 'SELECT * FORM;'
    model.versionId += 1
    for (const fn of listeners.contentChange) fn()

    // 防抖还没触发就卸载
    wrapper!.unmount()
    wrapper = null
    const afterUnmount = syntaxMarkerCalls().length

    await new Promise(r => setTimeout(r, 800))
    expect(
      syntaxMarkerCalls().length,
      '卸载后挂起的防抖定时器必须被清掉，不能再往已销毁的 model 上画',
    ).toBe(afterUnmount)
    // 卸载本身要清一次
    expect(lastMarkers()).toEqual([])
  })
})
