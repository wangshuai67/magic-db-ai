export default {
  sqlHistory: {
    pageTitle: 'SQL 执行历史',
    pageSubtitle: '查看所有数据源在指定时间段内的 SQL 执行记录',
    viewDdlChanges: '查看 DDL 变更',
    totalRecords: '共 {total} 条记录',
    successCountTag: '成功 {count} 条',
    failCountTag: '失败 {count} 条',
    // ===== 筛选区 =====
    searchPlaceholder: '搜索 SQL 内容...',
    status: '状态',
    filterAll: '全部',
    statusSuccess: '成功',
    statusFail: '失败',
    dataSource: '数据源',
    allDataSources: '全部数据源',
    startTimePlaceholder: '开始时间',
    endTimePlaceholder: '结束时间',
    dateRangeSeparator: '至',
    search: '搜索',
    reset: '重置',
    // ===== 工具栏 =====
    autoRefresh: '自动刷新',
    tableView: '表格视图',
    cardView: '卡片视图',
    export: '导出',
    exportCsv: '导出 CSV',
    exportJson: '导出 JSON',
    exportExcel: '导出 Excel',
    // ===== 表格列 =====
    // 注意：e2e/tests/23-detail-buttons-coverage.spec.ts 按 `复制 SQL` / `在工作台打开`
    // 原文定位 tooltip，下面这两项的中文取值不能改。
    colExecuteTime: '执行时间',
    colDataSource: '数据源',
    colDatabase: '数据库',
    colSqlContent: 'SQL 内容',
    colDuration: '耗时',
    colRowCount: '行数',
    colStatus: '状态',
    colError: '错误信息',
    colActions: '操作',
    actionCopySql: '复制 SQL',
    actionOpenInWorkbench: '在工作台打开',
    // ===== 空状态 / 卡片视图 =====
    emptyDescription: '暂无执行历史记录',
    rowCountUnit: '{count} 行',
    // ===== 详情弹窗 =====
    detailTitle: 'SQL 详情',
    detailReturnedRows: '返回行数',
    // ===== 导出 =====
    exportNoData: '没有可导出的数据',
    exportedCsv: '已导出 CSV（{count} 条）',
    exportedJson: '已导出 JSON（{count} 条）',
    exportedExcel: '已导出 Excel（{count} 条）',
    // ===== 提示 =====
    copied: '已复制到剪贴板',
    copyFailed: '复制失败',
    loadDataSourceFailed: '加载数据源列表失败',
    queryFailed: '查询执行历史失败'
  }
}
