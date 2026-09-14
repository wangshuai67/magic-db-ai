/**
 * DML 语句生成工具
 * 根据编辑变更和主键信息，生成 INSERT / UPDATE / DELETE 语句
 */

import { qualifiedNameParts } from './dbSchemaStrategy'
import { postgresBooleanLiteral } from './sqlBooleanDialect'

// Oracle/DB2/DM 等数据库默认将未引号标识符存储为 UPPERCASE
// 使用归一化后的名称（无空格、下划线、连字符）
const UPPER_CASE_DB = new Set(['ORACLE', 'DM', 'DAMENG', 'DB2', 'H2', 'OCEANBASEORACLE', 'XUGUDB', 'XUGU', 'ORACLEAUTONOMOUS'])

export function quoteId(name: string, dbType?: string): string {
  // Normalize dbType: uppercase and remove spaces, underscores, hyphens
  // This ensures "SQL SERVER", "SQL_SERVER", "sql-server" all match "SQLSERVER"
  const upper = (dbType || 'MYSQL').toUpperCase().replace(/[\s_-]/g, '')
  if (['SQLSERVER', 'MSSQL', 'AZURESQL', 'AZURESYNAPSE', 'BABELFISH'].includes(upper)) {
    return '[' + name.replace(/]/g, ']]') + ']'
  }
  if (
    ['POSTGRESQL', 'POSTGRES', 'PGSQL', 'OPENGAUSS', 'GAUSSDB', 'KINGBASE', 'KINGBASEES', 'SUNDB',
     'COCKROACHDB', 'REDSHIFT', 'DUCKDB', 'ORACLE', 'DM', 'DAMENG', 'GBASE8S', 'INFORMIX',
     'OCEANBASEORACLE', 'XUGUDB', 'XUGU', 'DB2', 'H2', 'BIGQUERY',
     'TIMESCALEDB', 'EDB', 'NEON', 'SUPABASE', 'RISINGWAVE', 'MATERIALIZE', 'CRATEDB',
     'AURORAPOSTGRESQL', 'ORACLEAUTONOMOUS', 'STARBURST', 'SCYLLADB'].includes(upper)
  ) {
    const n = UPPER_CASE_DB.has(upper) ? name.toUpperCase() : name
    return '"' + n.replace(/"/g, '""') + '"'
  }
  return '`' + name.replace(/`/g, '``') + '`'
}

/**
 * 生成 schema 限定的表名。
 *
 * 必须显式限定的原因：SQLServer（CATALOG_THEN_SCHEMA）后端只切换库、不切换 schema，
 * 未限定的表名只会落到登录账号的默认 schema，非默认 schema 的表一律报
 * "Invalid object name"。schema 为空时保持原样，不影响 MySQL 这类无 schema 的库。
 */
export function quoteTableRef(tableName: string, dbType?: string, schemaName?: string): string {
  const table = quoteId(tableName, dbType)
  if (!schemaName) return table
  return `${quoteId(schemaName, dbType)}.${table}`
}

/**
 * 按数据库层级策略限定表名（连接/库/schema 差异的唯一权威入口）。
 *
 * 与 quoteTableRef 的区别：本函数同时接收 databaseName，并按策略决定用库还是 schema 限定。
 * 绝不把 databaseName 当 schema 用 —— PG 会报 relation "postgres.xxx" does not exist，
 * SQLServer 会报 Invalid object name 'testdb.xxx'。
 */
export function qualifyTableRef(
  tableName: string,
  dbType?: string,
  databaseName?: string | null,
  schemaName?: string | null
): string {
  return qualifiedNameParts(tableName, dbType, databaseName, schemaName)
    .map(p => quoteId(p, dbType))
    .join('.')
}

/** 对值进行 SQL 转义并包装 */
function sqlValue(v: unknown, dbType?: string): string {
  if (v === null || v === undefined) return 'NULL'
  if (typeof v === 'number') return String(v)
  if (typeof v === 'boolean') return postgresBooleanLiteral(v, dbType) ?? (v ? '1' : '0')
  const s = String(v)
  // 纯数字字符串不加引号，避免数字列类型不匹配（如 INT 列插入 '2' 在某些严格模式下会警告）
  if (/^-?\d+(\.\d+)?$/.test(s)) return s
  const upper = (dbType || 'MYSQL').toUpperCase().replace(/[\s_-]/g, '')
  const escapedBackslashes = ['MYSQL', 'MARIADB', 'TIDB', 'OCEANBASE', 'PERCONA', 'GREATSQL']
    .includes(upper)
    ? s.replace(/\\/g, '\\\\')
    : s
  const unicodePrefix = ['SQLSERVER', 'MSSQL', 'AZURESQL', 'AZURESYNAPSE', 'BABELFISH'].includes(upper)
    ? 'N'
    : ''
  return `${unicodePrefix}'${escapedBackslashes.replace(/'/g, "''")}'`
}

export interface CellChange {
  row: Record<string, unknown>
  colKey: string
  oldValue: unknown
  newValue: unknown
}

export interface RowData {
  [key: string]: unknown
}

/** 清空克隆行中的主键值；列名匹配与 DML 定位保持大小写不敏感。 */
export function clearPrimaryKeyValues(row: RowData, primaryKeyColumns: string[]): RowData {
  const primaryKeys = new Set(primaryKeyColumns.map(column => column.toLowerCase()))
  for (const key of Object.keys(row)) {
    if (primaryKeys.has(key.toLowerCase())) row[key] = null
  }
  return row
}

/** 生成 WHERE 子句中的条件（null 值用 IS NULL） */
function whereCondition(col: string, val: unknown, dbType?: string): string {
  if (val === null || val === undefined) return `${quoteId(col, dbType)} IS NULL`
  return `${quoteId(col, dbType)} = ${sqlValue(val, dbType)}`
}

/** 主键列按精确键优先、唯一的大小写不敏感键兜底；缺失、未定义或歧义时拒绝生成 DML。 */
function primaryKeyValue(row: RowData, column: string): unknown {
  const matches = Object.keys(row).filter(key => key.toLowerCase() === column.toLowerCase())
  const key = Object.prototype.hasOwnProperty.call(row, column)
    ? column
    : matches.length === 1
      ? matches[0]
      : undefined
  if (key === undefined || row[key] === undefined) {
    throw new Error(`结果行缺少可唯一匹配的主键列：${column}`)
  }
  return row[key]
}

function primaryKeyWhereConditions(
  row: RowData,
  primaryKeyColumns: string[],
  dbType?: string
): string[] {
  return primaryKeyColumns.map(column => whereCondition(column, primaryKeyValue(row, column), dbType))
}

/** 根据数据库类型追加单行限制（虚拟主键保护） */
function appendSingleRowLimit(sql: string, dbType?: string): string {
  const upper = (dbType || 'MYSQL').toUpperCase().replace(/[\s_-]/g, '')
  // MySQL / MariaDB / SQLite 支持 LIMIT on UPDATE/DELETE
  if (['MYSQL', 'MARIADB', 'SQLITE', 'H2'].includes(upper)) {
    return sql.replace(/;\s*$/, '') + ' LIMIT 1;'
  }
  // SQL Server: TOP(1) 语法需在表名前
  if (upper === 'SQLSERVER' || upper === 'MSSQL') {
    if (sql.startsWith('UPDATE ')) {
      return sql.replace(/^UPDATE /, 'UPDATE TOP(1) ')
    }
    if (sql.startsWith('DELETE ')) {
      return sql.replace(/^DELETE /, 'DELETE TOP(1) ')
    }
  }
  // PostgreSQL / DuckDB: 使用 ctid（如果存在）
  if (['POSTGRESQL', 'DUCKDB', 'OPENGAUSS', 'GAUSSDB', 'COCKROACHDB'].includes(upper)) {
    // 暂无法简单追加，返回原 SQL（依赖全列匹配）
    return sql
  }
  // Oracle / DB2 / 其他：无法简单追加 LIMIT
  return sql
}

/**
 * 生成 UPDATE 语句
 *
 * WHERE 条件策略：
 * 1. 有主键：用主键列的当前值
 * 2. 无主键：用所有列的原始值（从 changes 中获取 oldValue，未修改列从 row 获取当前值）
 *    + 追加数据库特定的单行限制（LIMIT 1 / TOP(1)）作为虚拟主键保护
 */
export function generateUpdateSql(
  tableName: string,
  row: RowData,
  changes: CellChange[],
  primaryKeyColumns: string[],
  dbType?: string,
  schemaName?: string
): string {
  const setClauses = changes.map(c => `${quoteId(c.colKey, dbType)} = ${sqlValue(row[c.colKey], dbType)}`)

  let whereClauses: string[]
  if (primaryKeyColumns.length > 0) {
    // 有主键：用主键列的当前值
    whereClauses = primaryKeyWhereConditions(row, primaryKeyColumns, dbType)
  } else {
    // 无主键：用所有列的原始值来唯一定位行
    const changedCols = new Set(changes.map(c => c.colKey))
    const oldValueMap = new Map(changes.map(c => [c.colKey, c.oldValue]))
    whereClauses = Object.keys(row)
      .filter(k => !k.startsWith('__'))
      .map(k => whereCondition(k, changedCols.has(k) ? oldValueMap.get(k) : row[k], dbType))
  }

  let sql = `UPDATE ${quoteTableRef(tableName, dbType, schemaName)} SET ${setClauses.join(', ')} WHERE ${whereClauses.join(' AND ')};`

  // 无主键时追加单行限制（虚拟主键保护）
  if (primaryKeyColumns.length === 0) {
    sql = appendSingleRowLimit(sql, dbType)
  }

  return sql
}

/**
 * 生成 INSERT 语句（null 值显式写入 NULL）
 */
export function generateInsertSql(
  tableName: string,
  row: RowData,
  dbType?: string,
  schemaName?: string
): string {
  const cols = Object.keys(row).filter(k => !k.startsWith('__'))
  if (!cols.length) return ''
  const values = cols.map(k => sqlValue(row[k], dbType))
  return `INSERT INTO ${quoteTableRef(tableName, dbType, schemaName)} (${cols.map(c => quoteId(c, dbType)).join(', ')}) VALUES (${values.join(', ')});`
}

/**
 * 将当前行复制为可独立执行的 UPDATE 语句。
 *
 * 有主键时：SET 非主键列，WHERE 使用主键列。
 * 无主键时：SET 全部可见列，WHERE 使用全行匹配，并沿用单行保护。
 */
export function generateUpdateSqlForRow(
  tableName: string,
  row: RowData,
  primaryKeyColumns: string[] = [],
  dbType?: string,
  schemaName?: string
): string {
  const cols = Object.keys(row).filter(k => !k.startsWith('__'))
  if (!cols.length) return ''

  const pkSet = new Set(primaryKeyColumns.map(column => column.toLowerCase()))
  const setCols = primaryKeyColumns.length > 0
    ? cols.filter(column => !pkSet.has(column.toLowerCase()))
    : cols
  if (!setCols.length) return ''

  const setClauses = setCols.map(c => `${quoteId(c, dbType)} = ${sqlValue(row[c], dbType)}`)
  const whereClauses = primaryKeyColumns.length > 0
    ? primaryKeyWhereConditions(row, primaryKeyColumns, dbType)
    : cols.map(c => whereCondition(c, row[c], dbType))

  let sql = `UPDATE ${quoteTableRef(tableName, dbType, schemaName)} SET ${setClauses.join(', ')} WHERE ${whereClauses.join(' AND ')};`
  if (primaryKeyColumns.length === 0) {
    sql = appendSingleRowLimit(sql, dbType)
  }
  return sql
}

/**
 * 生成 DELETE 语句
 */
export function generateDeleteSql(
  tableName: string,
  row: RowData,
  primaryKeyColumns: string[],
  dbType?: string,
  schemaName?: string
): string {
  let whereClauses = primaryKeyColumns.length > 0
    ? primaryKeyWhereConditions(row, primaryKeyColumns, dbType)
    : Object.entries(row)
        .filter(([k]) => !k.startsWith('__'))
        .map(([k, v]) => whereCondition(k, v, dbType))

  let sql = `DELETE FROM ${quoteTableRef(tableName, dbType, schemaName)} WHERE ${whereClauses.join(' AND ')};`

  // 无主键时追加单行限制（虚拟主键保护）
  if (primaryKeyColumns.length === 0) {
    sql = appendSingleRowLimit(sql, dbType)
  }

  return sql
}

/**
 * 将单元格编辑变更按行分组，生成 UPDATE 语句列表
 */
export function generateUpdateSqlsFromChanges(
  tableName: string,
  changes: CellChange[],
  primaryKeyColumns: string[],
  dbType?: string,
  schemaName?: string
): string[] {
  const rowMap = new Map<object, CellChange[]>()
  for (const c of changes) {
    if (!rowMap.has(c.row)) rowMap.set(c.row, [])
    rowMap.get(c.row)!.push(c)
  }

  const sqls: string[] = []
  for (const [rowObj, rowChanges] of rowMap) {
    sqls.push(generateUpdateSql(tableName, rowObj as RowData, rowChanges, primaryKeyColumns, dbType, schemaName))
  }
  return sqls
}

/**
 * 为无主键表的行生成虚拟主键（基于行内容的稳定哈希）
 * 用于前端唯一标识行，避免对象引用变化导致的状态丢失
 */
export function generateVirtualPk(row: RowData): string {
  const keys = Object.keys(row).filter(k => !k.startsWith('__')).sort()
  const parts = keys.map(k => `${k}=${JSON.stringify(row[k])}`)
  const str = parts.join('&')
  let hash = 0
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i)
    hash = ((hash << 5) - hash + c) | 0
  }
  return `__vpk_${Math.abs(hash).toString(36)}_${Math.random().toString(36).slice(2, 6)}`
}

/**
 * 为结果集中的每一行注入虚拟主键（如果该行没有 __vpk）
 */
export function injectVirtualPk(rows: RowData[]): RowData[] {
  for (const row of rows) {
    if (!row.__vpk) {
      row.__vpk = generateVirtualPk(row)
    }
  }
  return rows
}
