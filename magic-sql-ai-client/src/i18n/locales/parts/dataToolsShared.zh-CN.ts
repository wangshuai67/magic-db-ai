export default {
  dataToolsShared: {
    toolNames: {
      dataSync: '数据同步',
      dataCompare: '数据对比',
      dataTransfer: '数据传输',
      dataMigration: '数据迁移',
      dataImport: '数据导入',
      dataGenerator: '数据生成器'
    },
    connectionSelectorTitle: '选择数据源 — {name}',
    currentDataSource: '当前数据源',
    relationalToolUnsupported: '{label} 不支持关系型数据库工具，请使用对应的 NoSQL/Kafka 专用能力。',
    cardAriaOpen: '打开{name}，{status}',
    hostTitles: {
      dataGenerator: '数据生成器',
      bigDataExport: '大数据导出',
      exportTasks: '导出任务',
      usageRecords: '工具使用记录'
    },
    workbench: {
      sendToDataSync: '发送到结构同步',
      dataSyncMenu: '数据同步…',
      dataTransferMenu: '数据传输…',
      dataCompareMenu: '数据对比…',
      importDataMenu: '导入数据…'
    },
    usageRecords: {
      toolType: '工具类型',
      status: '状态',
      success: '成功',
      failed: '失败',
      refresh: '刷新记录',
      clear: '清空记录',
      tool: '工具',
      database: '数据库',
      target: '目标',
      duration: '耗时',
      time: '时间',
      result: '结果',
      delete: '删除',
      deleteConfirmMessage: '确定删除此记录？',
      deleteConfirmTitle: '删除确认',
      deleted: '已删除',
      clearConfirmMessage: '确定清空所有记录？此操作不可恢复。',
      clearConfirmTitle: '清空确认',
      cleared: '已清空',
      summary: {
        differences: '差异 {count} 项',
        matched: '匹配 {count}',
        mismatched: '不匹配 {count}',
        successTables: '成功 {count} 表',
        failedTables: '失败 {count} 表',
        rows: '{count} 行',
        rowsInserted: '插入 {count} 行',
        successFailed: '成功 {success}, 失败 {failed}',
        tables: '{count} 表',
        characters: '{count} 字符'
      }
    }
  }
}
