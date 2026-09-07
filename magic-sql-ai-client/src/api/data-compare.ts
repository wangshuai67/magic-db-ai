import request from '../utils/request'
import type { SyncScriptResult, SyncExecuteResult } from './sync'

export interface DataCompareParams {
  sourceDataSourceId: number
  sourceDatabaseName?: string
  sourceSchemaName?: string
  targetDataSourceId: number
  targetDatabaseName?: string
  targetSchemaName?: string
  tableName: string
  batchSize?: number
  maxRows?: number
  useAllColumnsAsKey?: boolean
}

export interface DataCompareRowsParams {
  sourceDataSourceId: number
  sourceDatabaseName?: string
  sourceSchemaName?: string
  targetDataSourceId: number
  targetDatabaseName?: string
  targetSchemaName?: string
  tableName: string
  keyColumns: string[]
  keys: Record<string, any>[]
  compareColumns?: string[]
}

export interface RowDiffSummary {
  addedRows: number
  deletedRows: number
  modifiedRows: number
  unchangedRows: number
}

export interface RowDiff {
  diffType: 'ADDED' | 'DELETED' | 'MODIFIED'
  pkValues: Record<string, any>
  rowData?: Record<string, any>
  sourceValues?: Record<string, any>
  targetValues?: Record<string, any>
  diffColumns?: string[]
}

export interface DataCompareResult {
  sourceDbType: string
  targetDbType: string
  tableName: string
  hasPrimaryKey: boolean
  primaryKeyColumns: string[]
  sourceColumns: string[]
  targetColumns: string[]
  sourceRowCount: number
  targetRowCount: number
  summary: RowDiffSummary
  diffs: RowDiff[]
  truncated: boolean
}

export interface DataCompareScriptParams {
  sourceDataSourceId: number
  sourceDatabaseName?: string
  sourceSchemaName?: string
  targetDataSourceId: number
  targetDatabaseName?: string
  targetSchemaName?: string
  tableName: string
  selectedDiffs: {
    diffType: string
    pkValues: Record<string, any>
    sourceValues?: Record<string, any>
  }[]
}

export function compareData(params: DataCompareParams) {
  return request.post<DataCompareResult>('/data-compare/compare', params)
}

export function compareRows(params: DataCompareRowsParams) {
  return request.post<DataCompareResult>('/data-compare/compare-rows', params)
}

export interface MultiTableCompareParams extends Omit<DataCompareParams, 'tableName'> {
  tableName?: string
  tableNames?: string[]
}

export interface TableCompareResult {
  tableName: string
  result: DataCompareResult
  error?: string
}

export interface MultiTableCompareResult {
  results: TableCompareResult[]
}

export function compareMultipleTables(params: MultiTableCompareParams) {
  return request.post<MultiTableCompareResult>('/data-compare/compare-batch', params)
}

export interface CompareProgress {
  taskId: string
  tableName: string
  processedRows: number
  totalRows: number
  status: string
  message?: string
}

export function getCompareProgress(taskId: string) {
  return request.get<CompareProgress>(`/data-compare/progress/${taskId}`)
}

export function generateDataSyncScripts(params: DataCompareScriptParams) {
  return request.post<SyncScriptResult>('/data-compare/scripts', params)
}

export function executeDataSyncScripts(params: {
  targetDataSourceId: number
  targetDatabaseName?: string
  targetSchemaName?: string
  scripts: string[]
}) {
  return request.post<SyncExecuteResult>('/data-compare/execute', params)
}
