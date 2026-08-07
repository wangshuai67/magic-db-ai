import request from '../utils/request'

export interface ColumnMappingDTO {
  sourceColumn: string
  targetColumn: string
  sourceType: string
  targetType?: string
}

export interface TableTransferConfigDTO {
  sourceTableName: string
  targetTableName: string
  columnMappings?: ColumnMappingDTO[]
  createTargetTable?: boolean
}

export interface DataTransferParams {
  sourceDataSourceId: number
  sourceDatabaseName: string
  sourceSchemaName?: string
  targetDataSourceId: number
  targetDatabaseName: string
  targetSchemaName?: string
  tables: TableTransferConfigDTO[]
  transferStructure?: boolean
  transferData?: boolean
  batchSize?: number
  stopOnError?: boolean
}

export interface ColumnMappingPreview {
  sourceColumn: string
  targetColumn: string
  sourceType: string
  targetType: string
  warning?: string
}

export interface TableTransferPreview {
  sourceTableName: string
  targetTableName: string
  existsInTarget: boolean
  columnMappings: ColumnMappingPreview[]
  warnings: string[]
}

export interface DataTransferPreview {
  tables: TableTransferPreview[]
}

export interface MigrationPrecheckIssue {
  level: 'INFO' | 'WARN' | 'MANUAL' | 'BLOCKED'
  code: string
  message: string
}

export interface MigrationColumnPrecheck {
  sourceColumn: string
  targetColumn: string
  sourceType: string
  targetType: string
  status: 'OK' | 'WARN' | 'MANUAL' | 'BLOCKED'
  message?: string
}

export interface MigrationTablePrecheck {
  sourceTableName: string
  targetTableName: string
  existsInTarget: boolean
  status: 'OK' | 'WARN' | 'MANUAL' | 'BLOCKED'
  columnMappings: MigrationColumnPrecheck[]
}

export interface DataMigrationPrecheck {
  sourceDbType: string
  targetDbType: string
  status: 'OK' | 'WARN' | 'MANUAL' | 'BLOCKED'
  supported: boolean
  blocked: boolean
  summary: string
  totalTables: number
  totalColumns: number
  okCount: number
  warnCount: number
  manualCount: number
  blockedCount: number
  issues: MigrationPrecheckIssue[]
  tables: MigrationTablePrecheck[]
}

export interface TableTransferResult {
  tableName: string
  structureCreated: boolean
  rowsTransferred: number
  success: boolean
  error?: string
  durationMs: number
}

export interface DataTransferResult {
  taskId: string
  totalTables: number
  successTables: number
  failedTables: number
  totalRowsTransferred: number
  totalDurationMs: number
  tableResults: TableTransferResult[]
}

export interface DataTransferProgress {
  taskId: string
  currentTable: string
  completedTables: number
  totalTables: number
  currentTableRowsTransferred: number
  status: string
  message?: string
}

export function previewTransfer(params: DataTransferParams) {
  return request.post<DataTransferPreview>('/data-transfer/preview', params)
}

export function precheckMigration(params: DataTransferParams) {
  return request.post<DataMigrationPrecheck>('/data-transfer/migration-precheck', params)
}

export function executeTransfer(params: DataTransferParams) {
  return request.post<DataTransferResult>('/data-transfer/execute', params)
}

// silent=true 用于进度轮询：单次失败不弹全局通知，由轮询逻辑本地忽略
export function getTransferProgress(taskId: string, opts?: { silent?: boolean }) {
  return request.get<DataTransferProgress>(`/data-transfer/progress/${taskId}`, {
    ...(opts?.silent ? { errorMode: 'silent' } : {}),
  } as any)
}
