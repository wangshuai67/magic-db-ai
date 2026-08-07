export default {
  sqlHistory: {
    pageTitle: 'SQL Execution History',
    pageSubtitle: 'Review SQL executions across all data sources within a time range',
    viewDdlChanges: 'View DDL Changes',
    totalRecords: '{total} records',
    successCountTag: '{count} succeeded',
    failCountTag: '{count} failed',
    // ===== Filters =====
    searchPlaceholder: 'Search SQL text...',
    status: 'Status',
    filterAll: 'All',
    statusSuccess: 'Success',
    statusFail: 'Failed',
    dataSource: 'Data Source',
    allDataSources: 'All Data Sources',
    startTimePlaceholder: 'Start time',
    endTimePlaceholder: 'End time',
    dateRangeSeparator: 'to',
    search: 'Search',
    reset: 'Reset',
    // ===== Toolbar =====
    autoRefresh: 'Auto Refresh',
    tableView: 'Table View',
    cardView: 'Card View',
    export: 'Export',
    exportCsv: 'Export CSV',
    exportJson: 'Export JSON',
    exportExcel: 'Export Excel',
    // ===== Table columns =====
    colExecuteTime: 'Executed At',
    colDataSource: 'Data Source',
    colDatabase: 'Database',
    colSqlContent: 'SQL',
    colDuration: 'Duration',
    colRowCount: 'Rows',
    colStatus: 'Status',
    colError: 'Error',
    colActions: 'Actions',
    actionCopySql: 'Copy SQL',
    actionOpenInWorkbench: 'Open in Workbench',
    // ===== Empty state / card view =====
    emptyDescription: 'No execution history yet',
    rowCountUnit: '{count} rows',
    // ===== Detail dialog =====
    detailTitle: 'SQL Details',
    detailReturnedRows: 'Rows Returned',
    // ===== Export =====
    exportNoData: 'No data to export',
    exportedCsv: 'Exported CSV ({count} records)',
    exportedJson: 'Exported JSON ({count} records)',
    exportedExcel: 'Exported Excel ({count} records)',
    // ===== Messages =====
    copied: 'Copied to clipboard',
    copyFailed: 'Copy failed',
    loadDataSourceFailed: 'Failed to load data source list',
    queryFailed: 'Failed to query execution history'
  }
}
