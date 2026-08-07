import type { ToolCategory, ToolItem } from './types'

/**
 * i18n key \u6309 id \u673a\u68b0\u63a8\u5bfc\uff0c\u4e0d\u624b\u5199\uff1a
 *   \u5206\u7c7b `data`        -> tools.categories.data
 *   \u5de5\u5177 `data-sync`   -> tools.items.data-sync.name / .desc
 *
 * \u5b57\u9762\u91cf `label` / `name` / `description` \u4fdd\u7559\u4e3a\u515c\u5e95\uff0c\u6e32\u67d3\u5c42\u4f18\u5148\u53d6 key\u3002
 * \u4e24\u8005\u5fc5\u987b\u9010\u5b57\u4e00\u81f4\u2014\u2014`i18n-key-parity.spec.ts` \u4f1a\u5b88\u4f4f\u8fd9\u6761\uff0c
 * \u56e0\u4e3a e2e \u7528 catalog \u7684 name \u53bb\u6bd4\u5bf9\u754c\u9762\u6e32\u67d3\u7ed3\u679c\u3002
 */
const CATEGORIES: readonly ToolCategory[] = [
  { key: 'data', label: '\u6570\u636e\u5de5\u5177' },
  { key: 'structure', label: '\u7ed3\u6784\u5de5\u5177' },
  { key: 'ops', label: '\u8fd0\u7ef4\u5de5\u5177' },
  { key: 'aibi', label: 'AI & BI' },
  { key: 'xinchuang', label: '\u4fe1\u521b\u4e13\u533a' },
]

const CATALOG: readonly ToolItem[] = [
  { id: 'data-sync', name: '\u6570\u636e\u540c\u6b65', description: '\u8de8\u6570\u636e\u6e90\u8868\u7ed3\u6784\u540c\u6b65\u4e0e\u811a\u672c\u751f\u6210', iconName: 'refresh', category: 'data', status: 'live', launchType: 'dialog', dialogKey: 'dataSync' },
  { id: 'data-compare', name: '\u6570\u636e\u5bf9\u6bd4', description: '\u6e90\u4e0e\u76ee\u6807\u8868\u884c\u7ea7\u6570\u636e\u5dee\u5f02\u6bd4\u5bf9', iconName: 'compare', category: 'data', status: 'live', launchType: 'dialog', dialogKey: 'dataCompare' },
  { id: 'data-transfer', name: '\u6570\u636e\u4f20\u8f93', description: '\u540c\u7c7b\u6570\u636e\u5e93\u4e4b\u95f4\u7684\u6279\u91cf\u6570\u636e\u4f20\u8f93\u4e0e\u8868\u590d\u5236', iconName: 'transfer_export', category: 'data', status: 'live', launchType: 'dialog', dialogKey: 'dataTransfer' },
  { id: 'data-migration', name: '\u6570\u636e\u8fc1\u79fb', description: '\u5f02\u6784\u6570\u636e\u5e93\u7ed3\u6784\u4e0e\u6570\u636e\u8fc1\u79fb\uff0c\u542b\u7c7b\u578b\u6620\u5c04\u63d0\u793a', iconName: 'transfer_export', category: 'data', status: 'live', launchType: 'dialog', dialogKey: 'dataMigration' },
  { id: 'big-data-export', name: '\u5927\u6570\u636e\u5bfc\u51fa', description: '\u767e\u4e07\u7ea7\u8868/SQL \u5bfc\u51fa\uff0c\u652f\u6301\u5206\u7247 Excel \u4e0e zip \u538b\u7f29\u5305', iconName: 'export', category: 'data', status: 'live', launchType: 'embedded', embeddedKey: 'bigDataExport' },
  { id: 'export-tasks', name: '\u5bfc\u51fa\u4efb\u52a1', description: '\u67e5\u770b\u540e\u53f0\u5bfc\u51fa\u8fdb\u5ea6\u5e76\u4e0b\u8f7d\u5bfc\u51fa\u7ed3\u679c', iconName: 'export', category: 'data', status: 'live', launchType: 'embedded', embeddedKey: 'exportTasks' },
  { id: 'data-import', name: '\u6570\u636e\u5bfc\u5165', description: 'CSV / JSON / SQL \u6587\u4ef6\u5bfc\u5165\u5411\u5bfc', iconName: 'import', category: 'data', status: 'live', launchType: 'dialog', dialogKey: 'importWizard' },
  { id: 'data-generator', name: '\u6570\u636e\u751f\u6210\u5668', description: '\u6309\u89c4\u5219\u6279\u91cf\u751f\u6210\u6d4b\u8bd5\u6570\u636e', iconName: 'create', category: 'data', status: 'live', launchType: 'embedded', embeddedKey: 'dataGenerator' },
  { id: 'backup-restore', name: '\u6570\u636e\u5907\u4efd\u4e0e\u6062\u590d', description: '\u6570\u636e\u5e93\u5907\u4efd\u3001\u6062\u590d\u4e0e\u5feb\u7167\u7ba1\u7406', iconName: 'save', category: 'data', status: 'live', launchType: 'embedded', embeddedKey: 'backupRestore' },

  { id: 'schema-compare', name: '\u7ed3\u6784\u5bf9\u6bd4', description: '\u4e24\u4e2a\u6570\u636e\u5e93\u7684\u8868\u7ed3\u6784\u5dee\u5f02\u5bf9\u6bd4', iconName: 'details', category: 'structure', status: 'live', launchType: 'embedded', embeddedKey: 'schemaCompare' },
  { id: 'schema-change-history', name: '\u7ed3\u6784\u53d8\u66f4\u8ffd\u8e2a', description: '\u6309\u6570\u636e\u6e90\u3001\u6570\u636e\u5e93\u548c\u65f6\u95f4\u8303\u56f4\u67e5\u770b\u6210\u529f\u6267\u884c\u7684 DDL \u53d8\u66f4', iconName: 'clock_play', category: 'structure', status: 'live', launchType: 'page', route: '/schema-change-history' },
  { id: 'er-diagram', name: 'ER \u56fe', description: '\u6570\u636e\u5e93\u5b9e\u4f53\u5173\u7cfb\u53ef\u89c6\u5316\u4e0e\u5bfc\u51fa', iconName: 'database', category: 'structure', status: 'live', launchType: 'dialog', dialogKey: 'erDiagram' },
  { id: 'ddl-export', name: 'DDL \u5bfc\u51fa', description: '\u5bfc\u51fa\u6570\u636e\u5e93 Schema DDL \u811a\u672c', iconName: 'export', category: 'structure', status: 'live', launchType: 'dialog', dialogKey: 'ddlExport' },
  { id: 'er-modeling', name: 'ER \u5efa\u6a21', description: '\u53ef\u89c6\u5316 ER \u5efa\u6a21\u4e0e\u6b63\u5411/\u9006\u5411\u5de5\u7a0b', iconName: 'connections', category: 'structure', status: 'live', launchType: 'dialog', dialogKey: 'erModeling' },
  { id: 'data-dictionary', name: '\u6570\u636e\u5b57\u5178', description: '\u81ea\u52a8\u751f\u6210\u6570\u636e\u5e93\u6587\u6863\uff0c\u652f\u6301 HTML/Markdown \u5bfc\u51fa', iconName: 'sql', category: 'structure', status: 'live', launchType: 'embedded', embeddedKey: 'dataDictionary' },

  { id: 'batch-sql', name: '\u0053\u0051\u004c \u811a\u672c\u6267\u884c\u5668', description: '\u6309\u987a\u5e8f\u6279\u91cf\u6267\u884c\u591a\u4e2a .sql \u6587\u4ef6\uff0c\u652f\u6301\u4e8b\u52a1\u4e0e\u9519\u8bef\u7b56\u7565', iconName: 'sql_console', category: 'ops', status: 'live', launchType: 'dialog', dialogKey: 'batchSql' },
  { id: 'server-monitor', name: '\u670d\u52a1\u5668\u76d1\u63a7', description: '\u6570\u636e\u5e93\u670d\u52a1\u5668\u6027\u80fd\u4e0e\u72b6\u6001\u76d1\u63a7', iconName: 'clock_play', category: 'ops', status: 'live', launchType: 'embedded', embeddedKey: 'serverMonitor' },
  { id: 'scheduler', name: '\u8c03\u5ea6\u4e0e\u81ea\u52a8\u5316', description: '\u5b9a\u65f6\u4efb\u52a1\u8c03\u5ea6\u4e0e\u81ea\u52a8\u5316\u811a\u672c', iconName: 'clock_play', category: 'ops', status: 'dev', launchType: 'embedded', embeddedKey: 'scheduler', surfaces: ['launcher'] },
  { id: 'user-perm', name: '\u7528\u6237\u6743\u9650\u7ba1\u7406', description: '\u6570\u636e\u5e93\u7528\u6237\u4e0e\u6743\u9650\u914d\u7f6e', iconName: 'security', category: 'ops', status: 'dev', launchType: 'embedded', embeddedKey: 'userPerm', surfaces: ['launcher'] },

  { id: 'query-builder', name: '\u53ef\u89c6\u5316\u67e5\u8be2\u6784\u5efa\u5668', description: '\u62d6\u62fd\u5f0f\u6784\u5efa SQL \u67e5\u8be2', iconName: 'tools', category: 'aibi', status: 'dev', launchType: 'embedded', embeddedKey: 'queryBuilder', surfaces: ['launcher'] },
  { id: 'sql-snippets', name: 'SQL \u4ee3\u7801\u7247\u6bb5', description: '\u5e38\u7528 SQL \u7247\u6bb5\u7ba1\u7406\u4e0e\u590d\u7528', iconName: 'sql', category: 'aibi', status: 'live', launchType: 'embedded', embeddedKey: 'sqlSnippets' },
  { id: 'bi-dashboard', name: 'BI \u4eea\u8868\u76d8', description: '\u53ef\u89c6\u5316\u6570\u636e\u5206\u6790\u770b\u677f', iconName: 'page_data_grid', category: 'aibi', status: 'live', launchType: 'embedded', embeddedKey: 'biDashboard', surfaces: ['launcher'] },
  { id: 'exec-plan', name: '\u53ef\u89c6\u5316\u6267\u884c\u8ba1\u5212', description: 'SQL \u6267\u884c\u8ba1\u5212\u53ef\u89c6\u5316\u5206\u6790', iconName: 'page_explain_plan', category: 'aibi', status: 'live', launchType: 'embedded', embeddedKey: 'execPlan' },
  { id: 'ai-sync-strategy', name: 'AI \u63a8\u8350\u540c\u6b65\u7b56\u7565', description: '\u6309\u540c\u6b65\u573a\u666f\u751f\u6210\u8303\u56f4\u3001\u51b2\u7a81\u5904\u7406\u3001\u6821\u9a8c\u4e0e\u56de\u6eda\u5efa\u8bae', iconName: 'ai_assistant', category: 'aibi', status: 'live', launchType: 'ai', aiAction: 'syncStrategy', surfaces: ['page'] },
  { id: 'ai-compare-diff', name: 'AI \u89e3\u91ca\u5dee\u5f02\u539f\u56e0', description: '\u6839\u636e\u5dee\u5f02\u63cf\u8ff0\u5206\u6790\u53ef\u80fd\u6210\u56e0\u548c\u6392\u67e5\u8def\u5f84', iconName: 'ai_robot', category: 'aibi', status: 'live', launchType: 'ai', aiAction: 'compareDiff', surfaces: ['page'] },
  { id: 'ai-generator-rules', name: 'AI \u63a8\u65ad\u751f\u6210\u89c4\u5219', description: '\u6253\u5f00\u6570\u636e\u751f\u6210\u5668\uff0c\u6309\u76ee\u6807\u8868\u7ed3\u6784\u63a8\u65ad\u6d4b\u8bd5\u6570\u636e\u89c4\u5219', iconName: 'create', category: 'aibi', status: 'live', launchType: 'ai', aiAction: 'generatorRules', surfaces: ['page'] },
  { id: 'ask-data', name: 'AI 问数', description: '对话式问数：多轮追问、自动图表与 SQL 自动修复', iconName: 'ai_assistant', category: 'aibi', status: 'live', launchType: 'page', route: '/ask-data' },
  { id: 'migration-assessment', name: '迁移兼容性评估', description: '扫描源库对象,分析目标库兼容性风险与工作量', iconName: 'details', category: 'xinchuang', status: 'live', launchType: 'embedded', embeddedKey: 'migrationAssessment' },
  { id: 'migration-wizard', name: '迁移执行向导', description: '分步执行结构+数据迁移，支持断点续传与序列转换', iconName: 'transfer_export', category: 'xinchuang', status: 'live', launchType: 'embedded', embeddedKey: 'migrationWizard' },
  { id: 'migration-validation', name: '迁移一致性校验', description: '批量校验源和目标表的行数与数据一致性，支持抽样加速', iconName: 'compare', category: 'xinchuang', status: 'live', launchType: 'embedded', embeddedKey: 'migrationValidation' },
  { id: 'sql-compat-rewrite', name: 'SQL兼容性改写', description: 'Oracle/MySQL/SQL Server等语法自动改写，AI辅助处理复杂逻辑', iconName: 'sql', category: 'xinchuang', status: 'live', launchType: 'embedded', embeddedKey: 'sqlCompatRewrite' },
]

export const TOOL_CATEGORIES: readonly ToolCategory[] = CATEGORIES.map(category => ({
  ...category,
  labelKey: `tools.categories.${category.key}`,
}))

export const TOOL_CATALOG: readonly ToolItem[] = CATALOG.map(tool => ({
  ...tool,
  nameKey: `tools.items.${tool.id}.name`,
  descKey: `tools.items.${tool.id}.desc`,
}))
