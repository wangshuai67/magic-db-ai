import type { AiContextSnapshot, ColumnStats, ContextMode } from '../types/ai-context'
import { trimAiContextSnapshot, type TrimAiContextOptions } from './ai-context-trim'

export interface ResultSetColumnInput {
  name?: string
  field?: string
  prop?: string
  key?: string
  dataType?: string
  type?: string
}

export interface BuildResultSetAiContextInput {
  columns: ResultSetColumnInput[]
  currentSql?: string
  tableName?: string
  currentPageRows?: Record<string, unknown>[]
  rowCount?: number
  dbType?: string
  databaseName?: string
  schemaName?: string
  dataSourceId?: number
  contextMode?: ContextMode
}

export interface BuildResultSetAiContextOptions extends TrimAiContextOptions {
  inferColumnTypes?: boolean
}

export function buildResultSetAiContext(
  input: BuildResultSetAiContextInput,
  options: BuildResultSetAiContextOptions = {}
): AiContextSnapshot {
  const columns = normalizeResultColumns(input.columns, input.currentPageRows, options.inferColumnTypes)
  const rowCount = input.rowCount ?? input.currentPageRows?.length ?? 0

  return trimAiContextSnapshot(
    {
      dataSourceId: input.dataSourceId,
      databaseName: input.databaseName,
      schemaName: input.schemaName,
      dbType: input.dbType,
      executedSql: input.currentSql,
      rowCount,
      columns,
      sampleRows: input.currentPageRows,
      tableName: input.tableName,
      contextMode: input.contextMode ?? options.contextMode ?? 'FULL'
    },
    options
  )
}

export function normalizeResultColumns(
  columns: ResultSetColumnInput[] = [],
  rows: Record<string, unknown>[] = [],
  inferColumnTypes = true
): ColumnStats[] {
  const knownColumns = columns
    .map((column): ColumnStats | undefined => {
      const name = column.name ?? column.field ?? column.prop ?? column.key
      if (!name) {
        return undefined
      }
      return {
        name,
        dataType: column.dataType ?? column.type ?? inferDataType(name, rows, inferColumnTypes)
      }
    })
    .filter((column): column is ColumnStats => column !== undefined)

  if (knownColumns.length > 0) {
    return knownColumns
  }

  const firstRow = rows[0]
  if (!firstRow) {
    return []
  }

  return Object.keys(firstRow).map(name => ({
    name,
    dataType: inferDataType(name, rows, inferColumnTypes)
  }))
}

function inferDataType(
  columnName: string,
  rows: Record<string, unknown>[],
  enabled: boolean
): string | undefined {
  if (!enabled) {
    return undefined
  }

  const value = rows.find(row => row[columnName] !== null && row[columnName] !== undefined)?.[columnName]
  if (value === undefined || value === null) {
    return undefined
  }
  if (value instanceof Date) {
    return 'datetime'
  }
  if (Array.isArray(value)) {
    return 'array'
  }
  return typeof value
}
