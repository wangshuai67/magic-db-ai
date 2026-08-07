export default {
  tools: {
    // ===== Tool Status =====
    statusLive: 'Live',
    statusDev: 'Dev',
    cardAriaOpen: 'Open {name}, {status}',

    // ===== Tool Categories =====
    categories: {
      data: 'Data Tools',
      structure: 'Structure Tools',
      ops: 'Operations Tools',
      aibi: 'AI & BI',
      xinchuang: 'Migration Zone'
    },

    // ===== Tool Items (mapped to catalog.ts ids) =====
    items: {
      'data-sync': {
        name: 'Data Sync',
        desc: 'Cross-datasource table structure sync and script generation'
      },
      'data-compare': {
        name: 'Data Compare',
        desc: 'Row-level data difference comparison between source and target tables'
      },
      'data-transfer': {
        name: 'Data Transfer',
        desc: 'Bulk data transfer and table copy between similar databases'
      },
      'data-migration': {
        name: 'Data Migration',
        desc: 'Heterogeneous database structure and data migration with type mapping hints'
      },
      'big-data-export': {
        name: 'Big Data Export',
        desc: 'Million-row table/SQL export with sharded Excel and zip compression'
      },
      'export-tasks': {
        name: 'Export Tasks',
        desc: 'View background export progress and download results'
      },
      'data-import': {
        name: 'Data Import',
        desc: 'CSV / JSON / SQL file import wizard'
      },
      'data-generator': {
        name: 'Data Generator',
        desc: 'Batch generate test data by rules'
      },
      'backup-restore': {
        name: 'Backup & Restore',
        desc: 'Database backup, restore, and snapshot management'
      },
      'schema-compare': {
        name: 'Schema Compare',
        desc: 'Table structure difference comparison between two databases'
      },
      'schema-change-history': {
        name: 'Schema Change History',
        desc: 'View successfully executed DDL changes by datasource, database, and time range'
      },
      'er-diagram': {
        name: 'ER Diagram',
        desc: 'Database entity relationship visualization and export'
      },
      'ddl-export': {
        name: 'DDL Export',
        desc: 'Export database schema DDL scripts'
      },
      'er-modeling': {
        name: 'ER Modeling',
        desc: 'Visual ER modeling with forward/reverse engineering'
      },
      'data-dictionary': {
        name: 'Data Dictionary',
        desc: 'Auto-generate database documentation with HTML/Markdown export'
      },
      'batch-sql': {
        name: 'SQL Script Runner',
        desc: 'Batch execute multiple .sql files in order with transaction and error strategy'
      },
      'server-monitor': {
        name: 'Server Monitor',
        desc: 'Database server performance and status monitoring'
      },
      'scheduler': {
        name: 'Scheduler & Automation',
        desc: 'Scheduled task scheduling and automation scripts'
      },
      'user-perm': {
        name: 'User & Permission',
        desc: 'Database user and permission configuration'
      },
      'query-builder': {
        name: 'Visual Query Builder',
        desc: 'Drag-and-drop SQL query builder'
      },
      'sql-snippets': {
        name: 'SQL Snippets',
        desc: 'Common SQL snippet management and reuse'
      },
      'bi-dashboard': {
        name: 'BI Dashboard',
        desc: 'Visual data analysis dashboard'
      },
      'exec-plan': {
        name: 'Execution Plan',
        desc: 'SQL execution plan visualization and analysis'
      },
      'ai-sync-strategy': {
        name: 'AI Sync Strategy',
        desc: 'Generate scope, conflict handling, validation, and rollback recommendations by sync scenario'
      },
      'ai-compare-diff': {
        name: 'AI Explain Differences',
        desc: 'Analyze possible causes and troubleshooting paths based on difference descriptions'
      },
      'ai-generator-rules': {
        name: 'AI Infer Generation Rules',
        desc: 'Open data generator and infer test data rules based on target table structure'
      },
      'ask-data': {
        name: 'AI Ask Data',
        desc: 'Conversational data query: multi-turn follow-ups, auto charts, and SQL auto-repair'
      },
      'migration-assessment': {
        name: 'Migration Assessment',
        desc: 'Scan source objects and analyze target compatibility risks and workload'
      },
      'migration-wizard': {
        name: 'Migration Wizard',
        desc: 'Step-by-step structure+data migration with resume support and sequence conversion'
      },
      'migration-validation': {
        name: 'Migration Validation',
        desc: 'Batch validate row counts and data consistency between source and target with sampling acceleration'
      },
      'sql-compat-rewrite': {
        name: 'SQL Compatibility Rewrite',
        desc: 'Auto-rewrite Oracle/MySQL/SQL Server syntax with AI-assisted complex logic handling'
      }
    },

    // ===== Other ToolsPage.vue texts =====
    connectionSelector: {
      title: 'Select Data Source'
    },

    // DDL Export Dialog
    ddlExport: {
      title: 'DDL Export',
      dataSource: 'Data Source',
      database: 'Database',
      includeIndexes: 'Include Indexes',
      includeForeignKeys: 'Include Foreign Keys',
      includeViews: 'Include Views',
      includeProcedures: 'Include Stored Procedures/Triggers',
      cancel: 'Cancel',
      export: 'Export SQL File'
    },

    // Batch SQL Dialog
    batchSql: {
      title: 'SQL Script Runner',
      noFilesSelected: 'No files selected',
      filesCount: 'files',
      totalStatements: 'SQL statements, supports unzipping scripts from zip and executing in order below',
      selectFiles: 'Select .sql / .zip files',
      sortByName: 'Sort by filename',
      clear: 'Clear',
      emptyHint: 'Please select one or more .sql / .zip files, use up/down to adjust execution order',
      statements: 'SQL statements',
      moveUp: 'Move Up',
      moveDown: 'Move Down',
      delete: 'Delete',
      executionStrategy: 'Execution Strategy',
      strategyFile: 'Transaction per file',
      strategyAll: 'All in one transaction',
      strategyStatement: 'Execute per statement',
      errorStrategy: 'Error Strategy',
      stopOnError: 'Stop on error',
      continueOnError: 'Continue on error',
      success: 'Success',
      failed: 'Failed',
      close: 'Close',
      execute: 'Execute Script'
    },

    // AI Tool Dialog
    aiTool: {
      close: 'Close',
      generate: 'Generate Recommendations',
      resultTitle: 'AI Recommendations'
    },

    // Tool Dialog Titles
    dialogTitles: {
      schemaCompare: 'Schema Compare',
      backupRestore: 'Backup & Restore',
      serverMonitor: 'Server Monitor',
      dataDictionary: 'Data Dictionary',
      sqlSnippets: 'SQL Snippets',
      execPlan: 'Execution Plan',
      dataGenerator: 'Data Generator',
      bigDataExport: 'Big Data Export',
      exportTasks: 'Export Tasks',
      toolRecords: 'Tool Usage Records',
      migrationAssessment: 'Migration Assessment',
      sqlCompatRewrite: 'SQL Compatibility Rewrite',
      migrationWizard: 'Migration Wizard',
      migrationValidation: 'Migration Validation',
      biDashboard: 'BI Dashboard'
    }
  }
}
