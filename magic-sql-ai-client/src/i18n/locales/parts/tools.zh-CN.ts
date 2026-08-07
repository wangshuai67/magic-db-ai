export default {
  tools: {
    // ===== 工具状态 =====
    statusLive: '已上线',
    statusDev: '未发布',
    cardAriaOpen: '打开{name}，{status}',

    // ===== 工具分类 =====
    categories: {
      data: '数据工具',
      structure: '结构工具',
      ops: '运维工具',
      aibi: 'AI & BI',
      xinchuang: '信创专区'
    },

    // ===== 工具项（与 catalog.ts 中的 id 对应）=====
    items: {
      'data-sync': {
        name: '数据同步',
        desc: '跨数据源表结构同步与脚本生成'
      },
      'data-compare': {
        name: '数据对比',
        desc: '源与目标表行级数据差异比对'
      },
      'data-transfer': {
        name: '数据传输',
        desc: '同类数据库之间的批量数据传输与表复制'
      },
      'data-migration': {
        name: '数据迁移',
        desc: '异构数据库结构与数据迁移，含类型映射提示'
      },
      'big-data-export': {
        name: '大数据导出',
        desc: '百万级表/SQL 导出，支持分片 Excel 与 zip 压缩包'
      },
      'export-tasks': {
        name: '导出任务',
        desc: '查看后台导出进度并下载导出结果'
      },
      'data-import': {
        name: '数据导入',
        desc: 'CSV / JSON / SQL 文件导入向导'
      },
      'data-generator': {
        name: '数据生成器',
        desc: '按规则批量生成测试数据'
      },
      'backup-restore': {
        name: '数据备份与恢复',
        desc: '数据库备份、恢复与快照管理'
      },
      'schema-compare': {
        name: '结构对比',
        desc: '两个数据库的表结构差异对比'
      },
      'schema-change-history': {
        name: '结构变更追踪',
        desc: '按数据源、数据库和时间范围查看成功执行的 DDL 变更'
      },
      'er-diagram': {
        name: 'ER 图',
        desc: '数据库实体关系可视化与导出'
      },
      'ddl-export': {
        name: 'DDL 导出',
        desc: '导出数据库 Schema DDL 脚本'
      },
      'er-modeling': {
        name: 'ER 建模',
        desc: '可视化 ER 建模与正向/逆向工程'
      },
      'data-dictionary': {
        name: '数据字典',
        desc: '自动生成数据库文档，支持 HTML/Markdown 导出'
      },
      'batch-sql': {
        name: 'SQL 脚本执行器',
        desc: '按顺序批量执行多个 .sql 文件，支持事务与错误策略'
      },
      'server-monitor': {
        name: '服务器监控',
        desc: '数据库服务器性能与状态监控'
      },
      'scheduler': {
        name: '调度与自动化',
        desc: '定时任务调度与自动化脚本'
      },
      'user-perm': {
        name: '用户权限管理',
        desc: '数据库用户与权限配置'
      },
      'query-builder': {
        name: '可视化查询构建器',
        desc: '拖拽式构建 SQL 查询'
      },
      'sql-snippets': {
        name: 'SQL 代码片段',
        desc: '常用 SQL 片段管理与复用'
      },
      'bi-dashboard': {
        name: 'BI 仪表盘',
        desc: '可视化数据分析看板'
      },
      'exec-plan': {
        name: '可视化执行计划',
        desc: 'SQL 执行计划可视化分析'
      },
      'ai-sync-strategy': {
        name: 'AI 推荐同步策略',
        desc: '按同步场景生成范围、冲突处理、校验与回滚建议'
      },
      'ai-compare-diff': {
        name: 'AI 解释差异原因',
        desc: '根据差异描述分析可能成因和排查路径'
      },
      'ai-generator-rules': {
        name: 'AI 推断生成规则',
        desc: '打开数据生成器，按目标表结构推断测试数据规则'
      },
      'ask-data': {
        name: 'AI 问数',
        desc: '对话式问数：多轮追问、自动图表与 SQL 自动修复'
      },
      'migration-assessment': {
        name: '迁移兼容性评估',
        desc: '扫描源库对象,分析目标库兼容性风险与工作量'
      },
      'migration-wizard': {
        name: '迁移执行向导',
        desc: '分步执行结构+数据迁移，支持断点续传与序列转换'
      },
      'migration-validation': {
        name: '迁移一致性校验',
        desc: '批量校验源和目标表的行数与数据一致性，支持抽样加速'
      },
      'sql-compat-rewrite': {
        name: 'SQL兼容性改写',
        desc: 'Oracle/MySQL/SQL Server等语法自动改写，AI辅助处理复杂逻辑'
      }
    },

    // ===== ToolsPage.vue 中的其他文本 =====
    connectionSelector: {
      title: '选择数据源'
    },

    // DDL 导出对话框
    ddlExport: {
      title: 'DDL 导出',
      dataSource: '数据源',
      database: '数据库',
      includeIndexes: '包含索引',
      includeForeignKeys: '包含外键',
      includeViews: '包含视图',
      includeProcedures: '包含存储过程/触发器',
      cancel: '取消',
      export: '导出 SQL 文件'
    },

    // SQL 脚本执行器对话框
    batchSql: {
      title: 'SQL 脚本执行器',
      noFilesSelected: '未选择文件',
      filesCount: '个文件',
      totalStatements: '条 SQL，支持 zip 内脚本解压后按下方顺序执行',
      selectFiles: '选择 .sql / .zip 文件',
      sortByName: '按文件名排序',
      clear: '清空',
      emptyHint: '请选择一个或多个 .sql / .zip 文件，可通过上移/下移调整执行顺序',
      statements: '条 SQL',
      moveUp: '上移',
      moveDown: '下移',
      delete: '删除',
      executionStrategy: '执行策略',
      strategyFile: '按文件事务',
      strategyAll: '整体事务',
      strategyStatement: '按语句执行',
      errorStrategy: '错误策略',
      stopOnError: '遇错停止',
      continueOnError: '遇错继续',
      success: '成功',
      failed: '失败',
      close: '关闭',
      execute: '执行脚本'
    },

    // AI 工具对话框
    aiTool: {
      close: '关闭',
      generate: '生成建议',
      resultTitle: 'AI 建议'
    },

    // 工具对话框标题
    dialogTitles: {
      schemaCompare: '结构对比',
      backupRestore: '数据备份与恢复',
      serverMonitor: '服务器监控',
      dataDictionary: '数据字典',
      sqlSnippets: 'SQL 代码片段',
      execPlan: '可视化执行计划',
      dataGenerator: '数据生成器',
      bigDataExport: '大数据导出',
      exportTasks: '导出任务',
      toolRecords: '工具使用记录',
      migrationAssessment: '迁移兼容性评估',
      sqlCompatRewrite: 'SQL兼容性改写',
      migrationWizard: '迁移执行向导',
      migrationValidation: '迁移一致性校验',
      biDashboard: 'BI 仪表盘'
    }
  }
}
