/**
 * SQL Workbench main interface (views/WorkbenchView.vue) internationalization config.
 */
export default {
  workbench: {
    // ===== Left navigation bar =====
    navTitle: 'My Connections',
    navNewConnection: 'New Connection',
    navImportConnection: 'Import Connection',
    navRefreshConnection: 'Refresh Connections',
    navSearchPlaceholder: 'Search objects…',

    // ===== Import menu =====
    importFromUrl: 'Import from JDBC URL',
    importNavicat: 'Import Navicat (.ncx)',
    importDBeaver: 'Import DBeaver (.dbp)',
    importDataGrip: 'Import DataGrip (copy text)',
    importJson: 'Import JSON Config',

    // ===== Tab context menu =====
    tabCtxRename: 'Rename',
    tabCtxClose: 'Close',
    tabCtxCloseOthers: 'Close Others',
    tabCtxCloseRight: 'Close to the Right',
    tabCtxCloseAll: 'Close All',
    tabSwitcherAll: 'All Tabs',
    tabSwitcherSearch: 'Search title, mode, or context',
    tabSwitcherEmpty: 'No matching tabs',
    tabSwitcherCurrent: 'Current',
    tabSwitcherDirty: 'Unsaved',
    tabSwitcherRunning: 'Running',
    tabSwitcherClose: 'Close tab',
    tabModeQuery: 'SQL',
    tabModeScript: 'Script',
    tabModeData: 'Table Data',
    tabModeMeta: 'Structure',
    tabModeDesigner: 'Table Design',

    // ===== SQL toolbar - connection selector =====
    selectConnection: 'Select Connection',
    selectSchema: 'Select Schema',

    // ===== SQL toolbar - execution buttons =====
    runCurrentTitle: 'Execute current statement',
    runCurrentBtn: 'Run',
    runAllTitle: 'Execute all statements',
    runAllBtn: 'Run All',
    runInNewResultTab: 'Run in new result tab',
    runInNewResultTabSub: 'Keep the current result and put this run in a new result tab',
    stopExecution: 'Stop',
    stopExecutionTitle: 'Interrupt execution',
    stopExecutionSub: 'Terminate current task',
    stopping: 'Cancelling',
    stoppingTitle: 'Cancelling',
    stoppingSub: 'Cancel request sent to database',
    stopDisabledTitle: 'Stop',
    stopDisabledSub: 'No running tasks',

    // ===== SQL toolbar - edit buttons =====
    save: 'Save',
    saveScript: 'Save Script',
    formatSql: 'Format SQL',
    format: 'Format',
    insertSnippet: 'Insert Snippet',
    batchExecute: 'Batch Execute .sql Files',

    // ===== SQL files panel =====
    sqlFilesTitle: 'SQL Files',
    sqlFilesNew: 'New Query',
    sqlFilesRefresh: 'Refresh',
    sqlFilesRefreshAll: 'Refresh All',
    sqlFilesRefreshRoot: 'Refresh Directory',
    sqlFilesClose: 'Close',
    sqlFilesSearch: 'Search saved SQL, local files, or paths',
    sqlFilesMore: 'More Actions',
    sqlFilesRename: 'Rename',
    sqlFilesDelete: 'Delete',
    sqlFilesAddLocalRoot: 'Add Local Directory',
    sqlFilesRemoveRoot: 'Remove Directory',
    sqlFilesSavedGroup: 'Saved SQL',
    sqlFilesSavedEmpty: 'No saved SQL yet',
    sqlFilesLocalEmpty: 'No SQL files in this directory',
    sqlFilesPreview: 'Preview',
    sqlFilesPreviewLoading: 'Loading preview…',
    sqlFilesPreviewTruncated: 'Large file: showing the first 20 KB only.',
    sqlFilesOpenInEditor: 'Open in SQL Editor',
    sqlFilesUnsupported: 'Local directories are available in the desktop app only',
    sqlFilesOpenFailed: 'Failed to open local SQL file',
    sqlFilesSaveFailed: 'Failed to save local SQL file',
    sqlFilesTooLarge: 'Files larger than 64 MiB cannot be opened completely in the SQL editor',
    sqlFilesEmpty: 'No SQL files yet',
    sqlFilesNoResults: 'No matching SQL files',

    // ===== SQL toolbar - AI buttons =====
    aiGenerateTitle: 'AI Generate SQL',
    aiGenerateSub: 'Describe requirements in natural language, AI generates executable SQL',
    aiGenerateBtn: 'AI Generate',
    aiDesignTableTitle: 'AI Design Table',
    aiDesignTableSub: 'Describe in natural language, AI generates CREATE TABLE',
    aiDesignTableBtn: 'AI Design Table',
    aiMore: 'AI More',
    aiExplain: 'AI Explain',
    aiOptimize: 'AI Optimize',
    aiRewrite: 'AI Rewrite',
    aiExplainSql: 'AI Explain SQL',
    aiOptimizeSql: 'AI Optimize SQL',
    aiRewriteSql: 'AI Rewrite SQL',
    aiRiskCheck: 'AI Risk Check',
    aiToggleSelectionToolbar: 'Selection SQL Toolbar',
    aiToggleSelectionToolbarOn: 'Disable Selection SQL Toolbar',
    aiToggleSelectionToolbarOff: 'Enable Selection SQL Toolbar',
    aiToggleInline: 'Inline Completion',
    aiToggleInlineOn: 'Disable Inline Completion',
    aiToggleInlineOff: 'Enable Inline Completion',
    aiSelectionToolbarEnabled: 'Selection SQL toolbar enabled',
    aiSelectionToolbarDisabled: 'Selection SQL toolbar disabled',
    aiInlineEnabled: 'AI inline completion enabled',
    aiInlineDisabled: 'AI inline completion disabled',

    // ===== Batch execution dialog =====
    batchExecTitle: 'Batch Execute SQL Files',
    batchExecClose: 'Close',

    // ===== AI-related dialogs =====
    aiFixDialogClose: 'Close',
    aiOptimizeDialogClose: 'Close',
    aiDesignDialogTitle: 'AI Design Table',
    aiDesignDialogClose: 'Close',

    // ===== Context menu =====
    ctxSaveAsSnippet: 'Save as Snippet...',

    // ===== Notification messages =====
    msgExecutingTabCannotClose: 'Cannot close executing result tab, please stop execution first',
    msgNoConnection: 'No connection selected',
    msgSaveFailed: 'Save failed',
    msgSaveSuccess: 'Saved',
    msgAiDesignFailed: 'AI design table request failed',
    msgNoSavedQuery: 'No saved query found',

    // ===== Editor toolbar text (dynamically computed) =====
    newTabLabel: 'AI Generate',
    dbPlaceholder: 'Select Database',

    // ===== Tree nodes =====
    sqlBadge: 'SQL'
  }
}
