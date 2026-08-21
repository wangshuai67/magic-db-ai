/**
 * SQL 工作台主界面（views/WorkbenchView.vue）国际化配置。
 */
export default {
  workbench: {
    // ===== 左侧导航栏 =====
    navTitle: '我的连接',
    navNewConnection: '新建连接',
    navImportConnection: '导入连接',
    navRefreshConnection: '刷新连接',
    navSearchPlaceholder: '搜索对象…',

    // ===== 导入菜单 =====
    importFromUrl: '从 JDBC URL 导入',
    importNavicat: '导入 Navicat 连接（.ncx）',
    importDBeaver: '导入 DBeaver 连接（.dbp）',
    importDataGrip: '导入 DataGrip 连接（复制文本）',
    importJson: '导入连接配置（JSON）',

    // ===== Tab 右键菜单 =====
    tabCtxRename: '重命名',
    tabCtxClose: '关闭',
    tabCtxCloseOthers: '关闭其他',
    tabCtxCloseRight: '关闭右侧',
    tabCtxCloseAll: '关闭全部',
    tabSwitcherAll: '全部标签',
    tabSwitcherSearch: '搜索标题、模式或上下文',
    tabSwitcherEmpty: '没有匹配的标签',
    tabSwitcherCurrent: '当前',
    tabSwitcherDirty: '未保存',
    tabSwitcherRunning: '运行中',
    tabSwitcherClose: '关闭标签',
    tabModeQuery: 'SQL',
    tabModeScript: '脚本',
    tabModeData: '表数据',
    tabModeMeta: '结构',
    tabModeDesigner: '表设计',

    // ===== SQL 工具栏 - 连接选择 =====
    selectConnection: '选择连接',
    selectSchema: '选择 Schema',

    // ===== SQL 工具栏 - 执行按钮 =====
    runCurrentTitle: '执行当前语句',
    runCurrentBtn: '运行',
    runAllTitle: '执行全部语句',
    runAllBtn: '运行全部',
    runInNewResultTab: '在新结果标签执行',
    runInNewResultTabSub: '保留当前结果，把本次执行放到新的结果标签',
    stopExecution: '停止',
    stopExecutionTitle: '中断执行',
    stopExecutionSub: '终止当前任务',
    stopping: '正在取消',
    stoppingTitle: '正在取消',
    stoppingSub: '已向数据库发出取消请求',
    stopDisabledTitle: '停止',
    stopDisabledSub: '无运行中的任务',

    // ===== SQL 工具栏 - 编辑按钮 =====
    save: '保存',
    saveScript: '保存脚本',
    formatSql: '格式化 SQL',
    format: '格式化',
    insertSnippet: '插入代码段',
    batchExecute: '批量执行 .sql 文件',

    // ===== SQL 文件面板 =====
    sqlFilesTitle: 'SQL 文件',
    sqlFilesNew: '新建查询',
    sqlFilesRefresh: '刷新',
    sqlFilesRefreshAll: '全部刷新',
    sqlFilesRefreshRoot: '刷新目录',
    sqlFilesClose: '关闭',
    sqlFilesSearch: '搜索已保存 SQL、本地文件或路径',
    sqlFilesMore: '更多操作',
    sqlFilesRename: '重命名',
    sqlFilesDelete: '删除',
    sqlFilesAddLocalRoot: '添加本地目录',
    sqlFilesRemoveRoot: '移除目录',
    sqlFilesSavedGroup: '已保存 SQL',
    sqlFilesSavedEmpty: '暂无已保存 SQL',
    sqlFilesLocalEmpty: '目录中暂无 SQL 文件',
    sqlFilesPreview: '预览',
    sqlFilesPreviewLoading: '正在加载预览…',
    sqlFilesPreviewTruncated: '文件较大，仅显示前 20 KB。',
    sqlFilesOpenInEditor: '在 SQL 窗口打开',
    sqlFilesUnsupported: '本地目录仅在桌面版中可用',
    sqlFilesOpenFailed: '打开本地 SQL 文件失败',
    sqlFilesSaveFailed: '保存本地 SQL 文件失败',
    sqlFilesTooLarge: '文件超过 64 MiB，无法在 SQL 窗口中完整打开',
    sqlFilesEmpty: '暂无 SQL 文件',
    sqlFilesNoResults: '未找到匹配的 SQL 文件',

    // ===== SQL 工具栏 - AI 按钮 =====
    aiGenerateTitle: 'AI 生成 SQL',
    aiGenerateSub: '用自然语言描述需求，AI 生成可执行的 SQL',
    aiGenerateBtn: 'AI 生成',
    aiDesignTableTitle: 'AI 设计表',
    aiDesignTableSub: '用自然语言描述，AI生成CREATE TABLE',
    aiDesignTableBtn: 'AI 设计表',
    aiMore: 'AI 更多',
    aiExplain: 'AI 解释',
    aiOptimize: 'AI 优化',
    aiRewrite: 'AI 改写',
    aiExplainSql: 'AI 解释 SQL',
    aiOptimizeSql: 'AI 优化 SQL',
    aiRewriteSql: 'AI 改写 SQL',
    aiRiskCheck: 'AI 风险检查',
    aiToggleSelectionToolbar: '选中 SQL 悬浮工具栏',
    aiToggleSelectionToolbarOn: '关闭选中 SQL 悬浮工具栏',
    aiToggleSelectionToolbarOff: '开启选中 SQL 悬浮工具栏',
    aiToggleInline: '内联补全',
    aiToggleInlineOn: '关闭内联补全',
    aiToggleInlineOff: '开启内联补全',
    aiSelectionToolbarEnabled: '已开启选中 SQL 悬浮工具栏',
    aiSelectionToolbarDisabled: '已关闭选中 SQL 悬浮工具栏',
    aiInlineEnabled: '已开启 AI 内联补全',
    aiInlineDisabled: '已关闭 AI 内联补全',

    // ===== 批量执行对话框 =====
    batchExecTitle: '批量执行 SQL 文件',
    batchExecClose: '关闭',

    // ===== AI 相关对话框 =====
    aiFixDialogClose: '关闭',
    aiOptimizeDialogClose: '关闭',
    aiDesignDialogTitle: 'AI 设计表',
    aiDesignDialogClose: '关闭',

    // ===== 上下文菜单 =====
    ctxSaveAsSnippet: '保存为代码片段...',

    // ===== 提示消息 =====
    msgExecutingTabCannotClose: '执行中的结果标签不能关闭，请先停止执行',
    msgNoConnection: '未选择连接',
    msgSaveFailed: '保存失败',
    msgSaveSuccess: '已保存',
    msgAiDesignFailed: 'AI 设计表请求失败',
    msgNoSavedQuery: '未找到已保存的查询内容',

    // ===== 编辑器工具栏文本（动态计算）=====
    newTabLabel: 'AI 生成',
    dbPlaceholder: '选择数据库',

    // ===== 树节点 =====
    sqlBadge: 'SQL'
  }
}
