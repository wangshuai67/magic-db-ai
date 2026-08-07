import request from '../utils/request'

export interface MigrationAssessmentRequest {
  sourceConnectionId: number
  sourceDatabase: string
  targetDbType: string
  /** 目标库版本，如 '4.2' / 'V8R6' / '8.1'；为空则不做版本相关判定 */
  targetVersion?: string
  /** 源库版本覆盖值，为空时后端自动探测 */
  sourceVersion?: string
}

export interface TypeIssue {
  sourceType: string
  targetType: string
  risk: string
  warning: string
  affectedCount: number
  affectedTableCount?: number
  affectedColumns?: string[]
  truncated?: boolean
}

export interface ObjectIssue {
  objectType: string
  objectName: string
  risk: string
  reason: string
  recommendation: string
  category?: string
}

export interface Recommendation {
  priority: string
  title: string
  detail: string
  relatedItems?: string[]
  targetSection?: string
}

export interface MigrationAssessmentMeta {
  sourceName: string
  sourceDbType: string
  sourceDatabase: string
  sourceVersion?: string
  targetDbType: string
  targetVersion?: string
  assessedAt: string
  tableCount: number
  columnCount: number
}

export interface MigrationAssessmentReport {
  overallRisk: string
  estimatedEffort: string
  totalObjects: number
  typeIssues: TypeIssue[]
  objectIssues: ObjectIssue[]
  recommendations: Recommendation[]
  meta?: MigrationAssessmentMeta
  partial?: boolean
  scanWarnings?: string[]
}

export function assessMigration(req: MigrationAssessmentRequest) {
  return request.post<MigrationAssessmentReport>('/migration/assess', req)
}

// ── 兼容性改写 API ─────────────────────────────────────────────────

export interface SqlRewriteRequest {
  sourceSql: string
  sourceDbType: string
  targetDbType: string
  /** 对象类型: PROCEDURE / FUNCTION / TRIGGER / VIEW / QUERY */
  objectType?: string
  /** 目标数据库版本，如 "4.2" / "V8R6" / "8.1"，影响可用语法（如 OFFSET/FETCH、IDENTITY） */
  targetVersion?: string
  /** 是否在规则改写后调用 AI 处理规则未覆盖的部分（默认 false，保证响应速度） */
  useAi?: boolean
  /** AI 提供商（useAi=true 时生效，为空用默认） */
  modelProvider?: string
}

export interface CompatibilityIssue {
  description: string
  originalSyntax: string
  rewrittenSyntax: string
  confidence: string
}

export interface SqlRewriteResult {
  rewrittenSql: string
  explanation: string
  issues: CompatibilityIssue[]
  requiresManualReview: boolean
}

export function rewriteSql(req: SqlRewriteRequest) {
  return request.post<SqlRewriteResult>('/migration/rewrite', req)
}

// ── 迁移执行 API ─────────────────────────────────────────────────────────

export interface MigrationExecuteRequest {
  sourceConnectionId: number
  sourceDatabase: string
  sourceSchema?: string
  targetConnectionId: number
  targetDatabase: string
  targetSchema?: string
  targetVersion?: string
  tables: string[]
  migrateStructure?: boolean
  migrateData?: boolean
  migrateIndexes?: boolean
  migrateForeignKeys?: boolean
  batchSize?: number
  resumeFromTable?: string
  resumeFromOffset?: number
  sequenceStrategy?: 'SKIP' | 'AUTO' | 'MANUAL'
  sequenceMappings?: Record<string, string>
  conflictStrategy?: 'FAIL' | 'SKIP' | 'REPLACE'
}

export interface FailedTable {
  tableName: string
  reason: string
  phase: string
}

export interface MigrationExecuteResult {
  phase: string
  totalTables: number
  completedTables: number
  currentTable?: string
  currentTableTotalRows?: number
  currentTableMigratedRows?: number
  overallProgress: number
  successTables: string[]
  failedTables: FailedTable[]
  resumeTable?: string
  resumeOffset?: number
  logs: string[]
}

export function executeMigration(req: MigrationExecuteRequest) {
  return request.post<MigrationExecuteResult>('/migration/execute', req)
}

// ── 迁移一致性校验 API ──────────────────────────────────────────────────

export interface MigrationValidationRequest {
  sourceConnectionId: number
  sourceDatabase: string
  sourceSchema?: string
  targetConnectionId: number
  targetDatabase: string
  targetSchema?: string
  tables: string[]
  primaryKeyColumns?: string[]
  ignoreColumnOrder?: boolean
  samplingRate?: number
}

export interface TableValidationResult {
  tableName: string
  consistent: boolean
  sourceRowCount: number
  targetRowCount: number
  rowCountDiff: number
  diffSummary?: string
  sampleInconsistentRows?: number
}

export interface MigrationValidationResult {
  totalTables: number
  consistentTables: number
  inconsistentTables: number
  tableResults: TableValidationResult[]
}

export function validateMigration(req: MigrationValidationRequest) {
  return request.post<MigrationValidationResult>('/migration/validate', req)
}
