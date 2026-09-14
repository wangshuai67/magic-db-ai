import request from '../utils/request'

export interface SyncCompareParams {
  sourceDataSourceId: number
  sourceDatabaseName?: string
  sourceSchemaName?: string
  targetDataSourceId: number
  targetDatabaseName?: string
  targetSchemaName?: string
  tableNames?: string[]
}

export interface ColumnDiff {
  diffType: 'ADD' | 'DROP' | 'MODIFY'
  columnName: string
  sourceType?: string
  targetType?: string
  sourceNullable?: boolean
  targetNullable?: boolean
  sourceDefault?: string
  targetDefault?: string
}

export interface IndexDiff {
  diffType: 'ADD' | 'DROP' | 'MODIFY'
  indexName: string
  sourceUnique?: boolean
  targetUnique?: boolean
  sourceColumns?: string[]
  targetColumns?: string[]
}

export interface TableDiff {
  diffType: 'ADD' | 'DROP' | 'MODIFY'
  tableName: string
  sourceComment?: string
  targetComment?: string
  columnDiffs?: ColumnDiff[]
  indexDiffs?: IndexDiff[]
}

export interface SyncSummary {
  tablesToAdd: number
  tablesToDrop: number
  tablesToModify: number
  totalColumnChanges: number
  totalIndexChanges: number
}

export interface SyncCompareResult {
  sourceDbType: string
  targetDbType: string
  tableDiffs: TableDiff[]
  summary: SyncSummary
  partial?: boolean
  warnings?: string[]
}

export interface ScriptItem {
  label: string
  sql: string
  type: string
}

export interface SyncScriptResult {
  scripts: ScriptItem[]
  fullScript: string
}

export interface SyncExecuteResult {
  total: number
  success: number
  failed: number
  results: { index: number; sql: string; success: boolean; error?: string; executionTimeMs: number }[]
}

export function compareStructure(params: SyncCompareParams) {
  return request.post<SyncCompareResult>('/sync/compare', params)
}

export function generateSyncScripts(params: SyncCompareParams & { tableNames: string[] }) {
  return request.post<SyncScriptResult>('/sync/scripts', params)
}

export function executeSyncScripts(params: { targetDataSourceId: number; targetDatabaseName?: string; targetSchemaName?: string; scripts: string[] }) {
  return request.post<SyncExecuteResult>('/sync/execute', params)
}
