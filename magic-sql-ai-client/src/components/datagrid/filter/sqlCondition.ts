export type GridFilterDialect = 'mysql' | 'postgresql' | 'oracle' | 'sqlserver' | 'ansi' | 'backtick'
export type GridFilterOperator = 'like' | 'not-like' | 'is-null' | 'is-not-null'

const GRID_FILTER_OPERATORS = new Set<GridFilterOperator>(['like', 'not-like', 'is-null', 'is-not-null'])

export interface GridFilterBinding {
  name: string
  placeholder: string
  value: string
}

export interface GridFilterCondition {
  dialect: GridFilterDialect
  operator: GridFilterOperator
  columnName: string
  quotedColumn: string
  fragment: string
  bindings: GridFilterBinding[]
  /** Human-readable only. Execute fragment + bindings instead of this preview. */
  previewSql: string
}

export interface BuildGridFilterConditionInput {
  dialect: GridFilterDialect | string
  columnName: string
  operator: GridFilterOperator
  value?: unknown
  parameterIndex?: number
}

const DIALECT_ALIASES: Record<string, GridFilterDialect> = {
  mysql: 'mysql',
  mariadb: 'mysql',
  tidb: 'mysql',
  oceanbase: 'mysql',
  doris: 'mysql',
  starrocks: 'mysql',
  selectdb: 'mysql',
  goldendb: 'mysql',
  tdsql: 'mysql',
  polardb: 'mysql',
  greatsql: 'mysql',
  manticore: 'mysql',
  manticoresearch: 'mysql',
  postgresql: 'postgresql',
  postgres: 'postgresql',
  pg: 'postgresql',
  cloudberry: 'postgresql',
  apachecloudberry: 'postgresql',
  kwdb: 'postgresql',
  questdb: 'postgresql',
  oracle: 'oracle',
  oracle12c: 'oracle',
  sqlserver: 'sqlserver',
  mssql: 'sqlserver',
  microsoftsqlserver: 'sqlserver',
  ansi: 'ansi',
  trino: 'ansi',
  backtick: 'backtick',
  iotdb: 'backtick',
  apacheiotdb: 'backtick',
  spark: 'backtick',
  apachespark: 'backtick',
}

function normalizedDialectName(value: string): string {
  return value.trim().toLowerCase().replace(/[\s_-]+/g, '')
}

export function resolveGridFilterDialect(value: GridFilterDialect | string): GridFilterDialect {
  const dialect = DIALECT_ALIASES[normalizedDialectName(value)]
  if (!dialect) throw new Error(`Unsupported grid filter dialect: ${value}`)
  return dialect
}

export function quoteGridFilterIdentifier(identifier: string, dialectInput: GridFilterDialect | string): string {
  if (!identifier || identifier.includes('\0')) throw new Error('Grid filter column name must be a non-empty identifier')
  const dialect = resolveGridFilterDialect(dialectInput)
  if (dialect === 'mysql' || dialect === 'backtick') return `\`${identifier.replace(/`/g, '``')}\``
  if (dialect === 'sqlserver') return `[${identifier.replace(/]/g, ']]')}]`
  return `"${identifier.replace(/"/g, '""')}"`
}

export function escapeGridFilterLikeValue(value: unknown): string {
  return String(value).replace(/!/g, '!!').replace(/%/g, '!%').replace(/_/g, '!_')
}

function parameterPlaceholder(dialect: GridFilterDialect, index: number): string {
  if (dialect === 'postgresql') return `$${index}`
  if (dialect === 'oracle') return `:grid_filter_${index}`
  if (dialect === 'sqlserver') return `@grid_filter_${index}`
  return '?'
}

function quotePreviewString(value: string): string {
  return `'${value.replace(/'/g, "''")}'`
}

export function buildGridFilterCondition(input: BuildGridFilterConditionInput): GridFilterCondition {
  if (!GRID_FILTER_OPERATORS.has(input.operator)) {
    throw new Error(`Unsupported grid filter operator: ${String(input.operator)}`)
  }
  const dialect = resolveGridFilterDialect(input.dialect)
  const quotedColumn = quoteGridFilterIdentifier(input.columnName, dialect)
  const parameterIndex = input.parameterIndex ?? 1
  if (!Number.isInteger(parameterIndex) || parameterIndex < 1) {
    throw new Error('Grid filter parameterIndex must be a positive integer')
  }

  if (input.operator === 'is-null' || input.operator === 'is-not-null') {
    const keyword = input.operator === 'is-null' ? 'IS NULL' : 'IS NOT NULL'
    const fragment = `${quotedColumn} ${keyword}`
    return {
      dialect,
      operator: input.operator,
      columnName: input.columnName,
      quotedColumn,
      fragment,
      bindings: [],
      previewSql: fragment,
    }
  }

  if (input.value === null || input.value === undefined) {
    throw new Error(`${input.operator.toUpperCase()} requires a non-null value`)
  }

  const placeholder = parameterPlaceholder(dialect, parameterIndex)
  const bindingName = `grid_filter_${parameterIndex}`
  const pattern = `%${escapeGridFilterLikeValue(input.value)}%`
  const keyword = input.operator === 'not-like' ? 'NOT LIKE' : 'LIKE'
  const fragment = `${quotedColumn} ${keyword} ${placeholder} ESCAPE '!'`
  return {
    dialect,
    operator: input.operator,
    columnName: input.columnName,
    quotedColumn,
    fragment,
    bindings: [{ name: bindingName, placeholder, value: pattern }],
    previewSql: `${quotedColumn} ${keyword} ${quotePreviewString(pattern)} ESCAPE '!'`,
  }
}
