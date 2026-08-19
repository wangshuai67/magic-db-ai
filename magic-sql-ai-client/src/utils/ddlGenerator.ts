/**
 * DDL 语句生成工具
 * 根据设计器状态生成 CREATE TABLE / ALTER TABLE 语句
 */

import type { ColumnVO, IndexVO, ForeignKeyVO } from '../api/metadata'
import { getDbCategory } from './dbColumnTypes'

// ─── Interfaces ───────────────────────────────────────────────

export interface DesignerColumn {
  id: string
  columnName: string
  dataType: string
  columnSize: number | null
  decimalDigits: number | null
  nullable: boolean
  defaultValue: string | null
  columnComment: string
  primaryKey: boolean
  autoIncrement: boolean
  _status: 'new' | 'modified' | 'unchanged' | 'deleted'
  _origColumnName?: string
  _required?: boolean
}

export interface DesignerIndex {
  id: string
  indexName: string
  unique: boolean
  columnNames: string[]
  _status: 'new' | 'modified' | 'unchanged' | 'deleted'
  _origIndexName?: string
}

export interface DesignerForeignKey {
  id: string
  constraintName: string
  columnName: string
  referencedTableName: string
  /** 跨 schema 引用时显式指定；缺省时沿用被改表所在的 schema。 */
  referencedSchemaName?: string
  referencedColumnName: string
  onDelete: string
  onUpdate: string
  _status: 'new' | 'modified' | 'unchanged' | 'deleted'
  _origConstraintName?: string
}

export interface DesignerCheckConstraint {
  id: string
  constraintName: string
  checkClause: string
  _status: 'new' | 'modified' | 'unchanged' | 'deleted'
  _origConstraintName?: string
}

export interface DesignerTableOptions {
  engine?: string
  charset?: string
  collation?: string
  tablespace?: string
  fillfactor?: string
}

// ─── DB Family Helpers ────────────────────────────────────────

// Use normalized names (no spaces, underscores, hyphens) for consistency
const PG_FAMILY = [
  'POSTGRESQL', 'POSTGRES', 'PGSQL', 'GREENPLUM', 'OPENGAUSS', 'GAUSSDB', 'KINGBASE',
  'KINGBASEES', 'SUNDB', 'COCKROACHDB', 'REDSHIFT', 'DUCKDB', 'CLOUDBERRY',
  'APACHECLOUDBERRY', 'KWDB', 'YUGABYTEDB', 'ALLOYDB', 'HIGHGO', 'VASTBASE',
  'TIMESCALEDB', 'EDB', 'NEON', 'SUPABASE', 'RISINGWAVE', 'MATERIALIZE', 'CRATEDB',
  'AURORAPOSTGRESQL',
]
const DOUBLE_QUOTE_FAMILY = [
  ...PG_FAMILY,
  'ORACLE', 'DM', 'DAMENG', 'GBASE8S', 'INFORMIX', 'OCEANBASEORACLE', 'XUGUDB', 'XUGU',
  'DB2', 'H2', 'BIGQUERY', 'SQLITE', 'QUESTDB', 'TRINO',
  'SNOWFLAKE', 'SAPHANA', 'FIREBIRD', 'VERTICA', 'TERADATA', 'EXASOL',
  'ORACLEAUTONOMOUS', 'STARBURST', 'SCYLLADB',
]
const UPPER_CASE_DB = new Set([
  'ORACLE', 'DM', 'DAMENG', 'DB2', 'H2', 'OCEANBASEORACLE', 'XUGUDB', 'XUGU',
  'SNOWFLAKE', 'SAPHANA', 'FIREBIRD', 'TERADATA', 'EXASOL',
  'ORACLEAUTONOMOUS',
])
const MYSQL_FAMILY = [
  'MYSQL', 'MARIADB', 'OCEANBASE', 'TIDB', 'STARROCKS',
  'GOLDENDB', 'TDSQL', 'POLARDB', 'GREATSQL', 'SINGLESTORE',
  'PERCONA', 'MATRIXONE', 'GREPTIMEDB', 'AURORAMYSQL',
]
const ORACLE_FAMILY = ['ORACLE', 'OCEANBASEORACLE', 'DM', 'DAMENG', 'ORACLEAUTONOMOUS']
const READ_ONLY_DESIGNER_DDL_TYPES = new Set([
  'SELECTDB', 'KWDB', 'IOTDB', 'APACHEIOTDB', 'QUESTDB',
  'MANTICORE', 'MANTICORESEARCH', 'TRINO', 'SPARK', 'APACHESPARK',
  // Mirrors the backend capability manifest: no DDL until a live instance verifies it.
  'SNOWFLAKE', 'SAPHANA', 'FIREBIRD', 'SYBASE',
  'VERTICA', 'TERADATA', 'EXASOL', 'HIGHGO', 'VASTBASE',
  // Protocol-compatible aliases without a live handshake yet — same conservative contract.
  'TIMESCALEDB', 'EDB', 'NEON', 'SUPABASE', 'RISINGWAVE', 'MATERIALIZE', 'CRATEDB',
  'AURORAPOSTGRESQL', 'PERCONA', 'MATRIXONE', 'GREPTIMEDB', 'AURORAMYSQL',
  'AZURESQL', 'AZURESYNAPSE', 'BABELFISH', 'ORACLEAUTONOMOUS',
  'SCYLLADB', 'KYUUBI', 'STARBURST', 'BYCONITY',
])
const DEDICATED_DDL_REQUIRED_TYPES = new Set(['DORIS'])

function normalizedDbType(dbType: string): string {
  return dbType.toUpperCase().replace(/[\s_-]/g, '')
}

function assertDdlGenerationSupported(dbType: string): void {
  const type = normalizedDbType(dbType)
  if (READ_ONLY_DESIGNER_DDL_TYPES.has(type)) {
    throw new Error(`${type} designer DDL is disabled by the read-only capability contract`)
  }
  if (DEDICATED_DDL_REQUIRED_TYPES.has(type)) {
    throw new Error(`${type} DDL generation requires a dedicated dialect adapter`)
  }
}

export function isMySQLFamily(dbType: string): boolean {
  return MYSQL_FAMILY.includes(normalizedDbType(dbType))
}

export function isPGFamily(dbType: string): boolean {
  return PG_FAMILY.includes(dbType.toUpperCase().replace(/[\s_-]/g, ''))
}

export function isOracleFamily(dbType: string): boolean {
  return ORACLE_FAMILY.includes(dbType.toUpperCase().replace(/[\s_-]/g, ''))
}

function isSQLServer(dbType: string): boolean {
  const upper = dbType.toUpperCase().replace(/[\s_-]/g, '')
  return ['SQLSERVER', 'MSSQL', 'AZURESQL', 'AZURESYNAPSE', 'BABELFISH'].includes(upper)
}

/**
 * SQL Server 的默认值以匿名/命名约束实现,不能像其它方言那样直接 ALTER COLUMN 覆盖。
 * 改列默认值前必须先动态查出并 DROP 现有的 default constraint。
 */
function sqlServerDropDefaultConstraintSql(tableName: string, columnName: string): string {
  return [
    'DECLARE @df_name NVARCHAR(200);',
    'SELECT @df_name = dc.name FROM sys.default_constraints dc',
    '  JOIN sys.columns c ON c.object_id = dc.parent_object_id AND c.column_id = dc.parent_column_id',
    `  WHERE dc.parent_object_id = OBJECT_ID('${tableName.replace(/'/g, "''")}') AND c.name = '${columnName.replace(/'/g, "''")}';`,
    `IF @df_name IS NOT NULL EXEC('ALTER TABLE ${q(tableName, 'SQLSERVER')} DROP CONSTRAINT ' + @df_name);`,
  ].join('\n')
}

function isSQLite(dbType: string): boolean {
  return dbType.toUpperCase().replace(/[\s_-]/g, '') === 'SQLITE'
}

function supportsCommentOn(dbType: string): boolean {
  const upper = dbType.toUpperCase().replace(/[\s_-]/g, '')
  // SQLite preserves neither table nor column comments in schema metadata and rejects COMMENT ON.
  return !isSQLite(upper) && (isPGFamily(upper) || DOUBLE_QUOTE_FAMILY.includes(upper))
}

export function inferDbTypeFromUrl(url?: string): string | null {
  if (!url) return null
  const lower = url.toLowerCase()
  if (lower.includes('iotdb')) return 'IOTDB'
  if (lower.includes('kaiwudb')) return 'KWDB'
  if (lower.includes('trino')) return 'TRINO'
  if (lower.includes('postgresql')) return 'POSTGRESQL'
  if (lower.includes('mysql')) return 'MYSQL'
  if (lower.includes('mariadb')) return 'MARIADB'
  if (lower.includes('oracle')) return 'ORACLE'
  if (lower.includes('sqlserver')) return 'SQLSERVER'
  if (lower.includes('sqlite')) return 'SQLITE'
  if (lower.includes('h2')) return 'H2'
  if (lower.includes('clickhouse')) return 'CLICKHOUSE'
  if (lower.includes('dm:')) return 'DM'
  if (lower.includes('kingbase')) return 'KINGBASE'
  if (lower.includes('opengauss')) return 'OPENGAUSS'
  if (lower.includes('gaussdb')) return 'GAUSSDB'
  if (lower.includes('oceanbase')) return 'OCEANBASE'
  if (lower.includes('db2')) return 'DB2'
  if (lower.includes('informix')) return 'INFORMIX'
  if (lower.includes('xugu')) return 'XUGUDB'
  if (lower.includes('gbase-s')) return 'GBASE8S'
  if (lower.includes('gbase')) return 'GBASE'
  if (lower.includes('trino') || lower.includes('presto')) return 'TRINO'
  if (lower.includes('doris')) return 'DORIS'
  if (lower.includes('starrocks')) return 'STARROCKS'
  if (lower.includes('mongodb')) return 'MONGODB'
  if (lower.includes('tdengine')) return 'TDENGINE'
  if (lower.includes('redis')) return 'REDIS'
  if (lower.includes('duckdb')) return 'DUCKDB'
  if (lower.includes('odps')) return 'MAXCOMPUTE'
  if (lower.includes('phoenix')) return 'HBASE'
  return null
}

export function q(name: string, dbType: string): string {
  // Normalize dbType: uppercase and remove spaces, underscores, hyphens
  const upper = dbType.toUpperCase().replace(/[\s_-]/g, '')
  // Sybase ASE is T-SQL over jTDS, so it shares SQL Server's bracket quoting.
  if (['SQLSERVER', 'MSSQL', 'SYBASE', 'AZURESQL', 'AZURESYNAPSE', 'BABELFISH'].includes(upper)) {
    return `[${name.replace(/]/g, ']]')}]`
  }
  if (DOUBLE_QUOTE_FAMILY.includes(upper)) {
    const n = UPPER_CASE_DB.has(upper) ? name.toUpperCase() : name
    return `"${n.replace(/"/g, '""')}"`
  }
  return '`' + name.replace(/`/g, '``') + '`'
}

/**
 * schema 限定的表引用。
 *
 * SQLServer 后端只切库不切 schema，Oracle 的对象天然按 schema 寻址，
 * 未限定的 DDL 只会落到登录账号的默认 schema（dbo / 登录同名 schema），
 * 于是"在 sales 下改表"实际改到了 dbo，或直接报对象不存在。
 * schemaName 为空时行为与 q(tableName) 完全一致，不影响 MySQL 系。
 */
export function tref(tableName: string, dbType: string, schemaName?: string): string {
  const table = q(tableName, dbType)
  if (!schemaName) return table
  return `${q(schemaName, dbType)}.${table}`
}

/**
 * 外键的被引用表引用。父表默认和子表同 schema —— 建表语句限定了 schema，
 * REFERENCES 却不限定的话，SQL Server 会按连接用户的默认 schema（dbo）去找父表，
 * 结果要么报「引用的表不存在」，要么静默指向 dbo 里的同名表。
 */
function fkTargetRef(fk: DesignerForeignKey, dbType: string, schemaName?: string): string {
  return tref(fk.referencedTableName, dbType, fk.referencedSchemaName || schemaName)
}

// ─── Column / Type Helpers ────────────────────────────────────

function colTypeSql(col: DesignerColumn, dbType: string): string {
  const upper = dbType.toUpperCase()
  let t = col.dataType
  const cat = getDbCategory(upper)
  if (col.columnSize != null && cat.hasSize(t)) {
    if (col.decimalDigits != null && cat.hasPrecision(t)) {
      t += `(${col.columnSize},${col.decimalDigits})`
    } else {
      t += `(${col.columnSize})`
    }
  }
  return t
}

const DEFAULT_EXPR_KEYWORDS =
  /^(CURRENT_TIMESTAMP|CURRENT_DATE|CURRENT_TIME|LOCALTIMESTAMP|LOCALTIME|NOW|TODAY|UUID|TRUE|FALSE|NULL)$/i
const NUMERIC_TYPE_RE =
  /^(INT|INTEGER|BIGINT|TINYINT|SMALLINT|MEDIUMINT|SERIAL|BIGSERIAL|SMALLSERIAL|FLOAT|DOUBLE|REAL|DECIMAL|NUMERIC|MONEY|SMALLMONEY|NUMBER|BIT|BOOLEAN|BOOL|YEAR)$/i

/**
 * 格式化列默认值片段（不含 `DEFAULT` 关键字）。
 * - 函数调用表达式（NOW()、UUID()）或已知关键字（CURRENT_TIMESTAMP、TRUE…）→ 原样输出
 * - 数值类型列上的纯数字字面量 → 原样输出（如 INT 列 DEFAULT 0）
 * - 其它情况（如 VARCHAR 列上的 333）→ 单引号字符串字面量，避免生成非法的 `DEFAULT 333`
 * 返回 null 表示无需 DEFAULT 子句（空值 / NULL）。
 */
function formatDefaultValue(col: DesignerColumn): string | null {
  const raw = col.defaultValue
  if (raw == null) return null
  const v = raw.trim()
  if (v === '' || v.toUpperCase() === 'NULL') return null
  if (/[A-Za-z_]\w*\s*\(/.test(v)) return v
  if (DEFAULT_EXPR_KEYWORDS.test(v)) return v
  if (/^-?\d+(\.\d+)?$/.test(v) && NUMERIC_TYPE_RE.test(col.dataType)) return v
  return `'${v.replace(/'/g, "''")}'`
}

function colDefSql(col: DesignerColumn, dbType: string): string {
  const upper = dbType.toUpperCase()
  const parts = [`${q(col.columnName, dbType)} ${colTypeSql(col, dbType)}`]
  let notNullPending = false

  if (col.autoIncrement) {
    if (isMySQLFamily(upper)) {
      parts.push('NOT NULL AUTO_INCREMENT')
    } else if (isSQLite(upper) && col.dataType.toUpperCase() === 'INTEGER' && col.primaryKey) {
      // SQLite INTEGER PRIMARY KEY AUTOINCREMENT must be inline; NOT NULL is implied.
      parts.length = 1
      parts[0] = `${q(col.columnName, dbType)} INTEGER PRIMARY KEY AUTOINCREMENT`
    } else {
      parts.push('NOT NULL')
      if (isPGFamily(upper)) {
        if (col.dataType === 'BIGSERIAL' || col.dataType === 'SERIAL' || col.dataType === 'SMALLSERIAL') {
          // SERIAL types already imply NOT NULL + auto-increment
        }
      }
    }
  } else if (!col.nullable) {
    notNullPending = true
  }

  const dv = formatDefaultValue(col)
  // Oracle 系要求 DEFAULT 写在 NOT NULL 之前：`col VARCHAR2(10) NOT NULL DEFAULT 'x'`
  // 直接报 ORA-00907「缺失右括号」。其它方言两种顺序都接受，所以只对 Oracle 系调换，
  // 保持 MySQL/PG/SQLServer 生成结果逐字节不变。
  if (notNullPending && isOracleFamily(upper)) {
    if (dv !== null) parts.push(`DEFAULT ${dv}`)
    parts.push('NOT NULL')
  } else {
    if (notNullPending) parts.push('NOT NULL')
    if (dv !== null) parts.push(`DEFAULT ${dv}`)
  }

  if (col.columnComment && isMySQLFamily(upper)) {
    parts.push(`COMMENT '${col.columnComment.replace(/'/g, "''")}'`)
  }

  return parts.join(' ')
}

// ─── FK DDL ───────────────────────────────────────────────────

function fkRuleName(rule: string): string {
  const m: Record<string, string> = { '0': 'CASCADE', '1': 'RESTRICT', '2': 'SET NULL', '3': 'NO ACTION', '4': 'SET DEFAULT' }
  return m[rule] || rule || 'NO ACTION'
}

/**
 * 外键的引用动作子句。
 *
 * Oracle 系只认 `ON DELETE CASCADE` 和 `ON DELETE SET NULL`，且完全没有 `ON UPDATE`
 * 语法（NO ACTION 是隐含默认值，写出来就是语法错）。原先无条件拼
 * `ON DELETE NO ACTION ON UPDATE NO ACTION`，导致 Oracle 上凡是带外键的建表 /
 * 改表 DDL 一律执行失败。
 */
function fkActionsSql(fk: DesignerForeignKey, dbType: string): string {
  const onDelete = fkRuleName(fk.onDelete)
  if (isOracleFamily(dbType)) {
    return onDelete === 'CASCADE' || onDelete === 'SET NULL' ? ` ON DELETE ${onDelete}` : ''
  }
  return ` ON DELETE ${onDelete} ON UPDATE ${fkRuleName(fk.onUpdate)}`
}

function generateAddFkSql(tableName: string, fk: DesignerForeignKey, dbType: string, schemaName?: string): string {
  const name = fk.constraintName || `fk_${tableName}_${fk.columnName}`
  return `ALTER TABLE ${tref(tableName, dbType, schemaName)} ADD CONSTRAINT ${q(name, dbType)} FOREIGN KEY (${q(fk.columnName, dbType)}) REFERENCES ${fkTargetRef(fk, dbType, schemaName)}(${q(fk.referencedColumnName, dbType)})${fkActionsSql(fk, dbType)};`
}

/** Generate a standalone foreign-key statement for multi-phase DDL workflows. */
export function generateAddForeignKeySql(tableName: string, fk: DesignerForeignKey, dbType: string, schemaName?: string): string {
  return generateAddFkSql(tableName, fk, dbType, schemaName)
}

function generateDropFkSql(tableName: string, fk: DesignerForeignKey, dbType: string, schemaName?: string): string {
  const name = fk._origConstraintName || fk.constraintName
  if (isPGFamily(dbType)) {
    return `ALTER TABLE ${tref(tableName, dbType, schemaName)} DROP CONSTRAINT ${q(name, dbType)};`
  }
  return `ALTER TABLE ${tref(tableName, dbType, schemaName)} DROP FOREIGN KEY ${q(name, dbType)};`
}

// ─── CHECK Constraint DDL ─────────────────────────────────────

function generateAddCheckSql(tableName: string, chk: DesignerCheckConstraint, dbType: string, schemaName?: string): string {
  const name = chk.constraintName || `chk_${tableName}`
  return `ALTER TABLE ${tref(tableName, dbType, schemaName)} ADD CONSTRAINT ${q(name, dbType)} CHECK (${chk.checkClause});`
}

function generateDropCheckSql(tableName: string, chk: DesignerCheckConstraint, dbType: string, schemaName?: string): string {
  const name = chk._origConstraintName || chk.constraintName
  return `ALTER TABLE ${tref(tableName, dbType, schemaName)} DROP CONSTRAINT ${q(name, dbType)};`
}

// ─── Table Options DDL ────────────────────────────────────────

function tableOptionsSql(tableName: string, opts: DesignerTableOptions, dbType: string, schemaName?: string): string {
  const upper = dbType.toUpperCase()
  const stmts: string[] = []
  if (isMySQLFamily(upper)) {
    const parts: string[] = []
    if (opts.engine) parts.push(`ENGINE=${opts.engine}`)
    if (opts.charset) parts.push(`DEFAULT CHARSET=${opts.charset}`)
    if (opts.collation) parts.push(`COLLATE=${opts.collation}`)
    if (parts.length) stmts.push(`ALTER TABLE ${tref(tableName, dbType, schemaName)} ${parts.join(' ')};`)
  }
  if (isPGFamily(upper) && opts.tablespace) {
    stmts.push(`ALTER TABLE ${tref(tableName, dbType, schemaName)} SET TABLESPACE ${q(opts.tablespace, dbType)};`)
  }
  return stmts.join('\n')
}

function changedTableOptionsSql(
  tableName: string,
  opts: DesignerTableOptions,
  oldOpts: DesignerTableOptions,
  dbType: string,
  schemaName?: string
): string {
  const upper = dbType.toUpperCase()
  const stmts: string[] = []
  if (isMySQLFamily(upper)) {
    const parts: string[] = []
    if ((opts.engine || '') !== (oldOpts.engine || '') && opts.engine) {
      parts.push(`ENGINE=${opts.engine}`)
    }
    if ((opts.charset || '') !== (oldOpts.charset || '') && opts.charset) {
      parts.push(`DEFAULT CHARSET=${opts.charset}`)
    }
    if ((opts.collation || '') !== (oldOpts.collation || '') && opts.collation) {
      parts.push(`COLLATE=${opts.collation}`)
    }
    if (parts.length) stmts.push(`ALTER TABLE ${tref(tableName, dbType, schemaName)} ${parts.join(' ')};`)
  }
  if (isPGFamily(upper) && (opts.tablespace || '') !== (oldOpts.tablespace || '') && opts.tablespace) {
    stmts.push(`ALTER TABLE ${tref(tableName, dbType, schemaName)} SET TABLESPACE ${q(opts.tablespace, dbType)};`)
  }
  return stmts.join('\n')
}

// ─── CREATE TABLE ─────────────────────────────────────────────

export function generateCreateTableSql(
  tableName: string,
  tableComment: string,
  columns: DesignerColumn[],
  indices: DesignerIndex[],
  dbType: string,
  foreignKeys?: DesignerForeignKey[],
  checkConstraints?: DesignerCheckConstraint[],
  tableOptions?: DesignerTableOptions,
  schemaName?: string
): string {
  assertDdlGenerationSupported(dbType)
  const upper = dbType.toUpperCase()
  const lines: string[] = []

  const pkCols = columns.filter(c => c.primaryKey && c._status !== 'deleted')
  const activeCols = columns.filter(c => c._status !== 'deleted')
  // SQLite: a single INTEGER PRIMARY KEY AUTOINCREMENT column already embeds the primary key.
  const sqliteInlinePk = isSQLite(upper) && pkCols.length === 1 && pkCols[0].autoIncrement && pkCols[0].dataType.toUpperCase() === 'INTEGER'

  for (const col of activeCols) {
    lines.push(`  ${colDefSql(col, dbType)}`)
  }

  if (pkCols.length > 0 && !sqliteInlinePk) {
    lines.push(`  PRIMARY KEY (${pkCols.map(c => q(c.columnName, dbType)).join(', ')})`)
  }

  // SQLite: foreign keys and CHECK constraints must be embedded in CREATE TABLE.
  if (isSQLite(upper)) {
    for (const fk of (foreignKeys || [])) {
      if (fk._status === 'deleted') continue
      const name = fk.constraintName || `fk_${tableName}_${fk.columnName}`
      lines.push(`  CONSTRAINT ${q(name, dbType)} FOREIGN KEY (${q(fk.columnName, dbType)}) REFERENCES ${fkTargetRef(fk, dbType, schemaName)}(${q(fk.referencedColumnName, dbType)})${fkActionsSql(fk, dbType)}`)
    }
    for (const chk of (checkConstraints || [])) {
      if (chk._status === 'deleted') continue
      const name = chk.constraintName || `chk_${tableName}`
      lines.push(`  CONSTRAINT ${q(name, dbType)} CHECK (${chk.checkClause})`)
    }
  }

  let sql = `CREATE TABLE ${tref(tableName, dbType, schemaName)} (\n${lines.join(',\n')}\n)`

  // MySQL table options on CREATE
  if (isMySQLFamily(upper) && tableOptions) {
    const parts: string[] = []
    if (tableOptions.engine) parts.push(`ENGINE=${tableOptions.engine}`)
    if (tableOptions.charset) parts.push(`DEFAULT CHARSET=${tableOptions.charset}`)
    if (tableOptions.collation) parts.push(`COLLATE=${tableOptions.collation}`)
    if (parts.length) sql += ' ' + parts.join(' ')
  }

  if (tableComment && isMySQLFamily(upper)) {
    sql += ` COMMENT='${tableComment.replace(/'/g, "''")}'`
  }

  sql += ';\n'

  // Indexes
  for (const idx of indices) {
    if (idx._status === 'deleted') continue
    sql += generateIndexSql(tableName, idx, dbType, schemaName)
  }

  // Foreign Keys (as ALTER TABLE after CREATE; SQLite embeds them above)
  if (!isSQLite(upper)) {
    for (const fk of (foreignKeys || [])) {
      if (fk._status === 'deleted') continue
      sql += '\n' + generateAddFkSql(tableName, fk, dbType, schemaName) + '\n'
    }
  }

  // CHECK Constraints (SQLite embeds them above)
  if (!isSQLite(upper)) {
    for (const chk of (checkConstraints || [])) {
      if (chk._status === 'deleted') continue
      sql += '\n' + generateAddCheckSql(tableName, chk, dbType, schemaName) + '\n'
    }
  }

  if (tableComment && supportsCommentOn(upper)) {
    sql += `\nCOMMENT ON TABLE ${tref(tableName, dbType, schemaName)} IS '${tableComment.replace(/'/g, "''")}';\n`
  }

  for (const col of activeCols) {
    if (col.columnComment && supportsCommentOn(upper)) {
      sql += `COMMENT ON COLUMN ${tref(tableName, dbType, schemaName)}.${q(col.columnName, dbType)} IS '${col.columnComment.replace(/'/g, "''")}';\n`
    }
  }

  // PG tablespace on CREATE
  if (isPGFamily(upper) && tableOptions?.tablespace) {
    sql += `\nALTER TABLE ${tref(tableName, dbType, schemaName)} SET TABLESPACE ${q(tableOptions.tablespace, dbType)};\n`
  }

  return sql
}

function generateIndexSql(tableName: string, idx: DesignerIndex, dbType: string, schemaName?: string): string {
  const unique = idx.unique ? 'UNIQUE ' : ''
  const cols = idx.columnNames.map(c => q(c, dbType)).join(', ')
  return `\nCREATE ${unique}INDEX ${q(idx.indexName, dbType)} ON ${tref(tableName, dbType, schemaName)} (${cols});\n`
}

// ─── SQLite ALTER TABLE helpers ───────────────────────────────

function needsSQLiteRebuild(
  columns: DesignerColumn[],
  oldColumns: ColumnVO[],
  foreignKeys: DesignerForeignKey[],
  checkConstraints: DesignerCheckConstraint[]
): boolean {
  for (const col of columns) {
    if (col._status !== 'modified') continue
    const oldCol = oldColumns.find(c => c.columnName === (col._origColumnName || col.columnName))
    // Pure renames are handled by SQLite's native RENAME COLUMN; other attribute changes need rebuild.
    // SQLite does not support column size/precision, so ignore JDBC metadata quirks like 2000000000/0.
    const actuallyChanged =
      !oldCol ||
      oldCol.dataType !== col.dataType ||
      oldCol.nullable !== col.nullable ||
      (oldCol.defaultValue || null) !== (col.defaultValue || null) ||
      (oldCol.columnComment || '') !== (col.columnComment || '') ||
      oldCol.primaryKey !== col.primaryKey ||
      oldCol.autoIncrement !== col.autoIncrement
    if (actuallyChanged) return true
  }
  if (foreignKeys.some(fk => fk._status !== 'unchanged')) return true
  if (checkConstraints.some(chk => chk._status !== 'unchanged')) return true
  return false
}

function generateSQLiteAlterTableSql(
  tableName: string,
  columns: DesignerColumn[],
  indices: DesignerIndex[],
  foreignKeys: DesignerForeignKey[],
  checkConstraints: DesignerCheckConstraint[],
  oldColumns: ColumnVO[]
): string {
  const stmts: string[] = []
  const qn = (name: string) => q(name, 'SQLITE')

  if (needsSQLiteRebuild(columns, oldColumns, foreignKeys, checkConstraints)) {
    const activeCols = columns.filter(c => c._status !== 'deleted')
    const activeFks = foreignKeys.filter(f => f._status !== 'deleted')
    const activeChks = checkConstraints.filter(c => c._status !== 'deleted')
    const tempName = `${tableName}_new_${Date.now()}`

    // Create the new table with the target schema (foreign keys and checks embedded).
    stmts.push(generateCreateTableSql(tempName, '', activeCols, [], 'SQLITE', activeFks, activeChks))

    // Migrate data from the old table for columns that existed before and are still kept.
    const keptCols = activeCols.filter(c => {
      if (c._status === 'new') return false
      return oldColumns.some(oc => oc.columnName === (c._origColumnName || c.columnName))
    })
    if (keptCols.length > 0) {
      const destCols = keptCols.map(c => qn(c.columnName)).join(', ')
      const srcCols = keptCols.map(c => qn(c._origColumnName || c.columnName)).join(', ')
      stmts.push(`INSERT INTO ${qn(tempName)} (${destCols}) SELECT ${srcCols} FROM ${qn(tableName)};`)
    }

    stmts.push(`DROP TABLE ${qn(tableName)};`)
    stmts.push(`ALTER TABLE ${qn(tempName)} RENAME TO ${qn(tableName)};`)

    // DROP TABLE removes SQLite indexes with the old table, so recreate every kept index.
    for (const idx of indices) {
      if (idx._status === 'deleted') continue
      stmts.push(generateIndexSql(tableName, idx, 'SQLITE').trim())
    }
  } else {
    // Column-only changes that SQLite supports natively.
    for (const col of columns) {
      if (col._status === 'deleted') {
        stmts.push(`ALTER TABLE ${qn(tableName)} DROP COLUMN ${qn(col._origColumnName || col.columnName)};`)
        continue
      }
      if (col._status === 'new') {
        stmts.push(`ALTER TABLE ${qn(tableName)} ADD COLUMN ${colDefSql(col, 'SQLITE')};`)
        continue
      }
      if (col._status === 'modified') {
        const columnRenamed = !!col._origColumnName && col._origColumnName !== col.columnName
        if (columnRenamed) {
          stmts.push(`ALTER TABLE ${qn(tableName)} RENAME COLUMN ${qn(col._origColumnName!)} TO ${qn(col.columnName)};`)
        }
      }
    }

    // Index changes.
    for (const idx of indices) {
      if (idx._status === 'deleted') {
        stmts.push(`DROP INDEX IF EXISTS ${qn(idx._origIndexName || idx.indexName)};`)
        continue
      }
      if (idx._status === 'new') {
        stmts.push(generateIndexSql(tableName, idx, 'SQLITE').trim())
        continue
      }
      if (idx._status === 'modified') {
        if (idx._origIndexName) {
          stmts.push(`DROP INDEX IF EXISTS ${qn(idx._origIndexName)};`)
        }
        stmts.push(generateIndexSql(tableName, idx, 'SQLITE').trim())
      }
    }
  }

  return stmts.join('\n')
}

// ─── ALTER TABLE ──────────────────────────────────────────────

export function generateAlterTableSql(
  tableName: string,
  tableComment: string,
  oldTableComment: string,
  columns: DesignerColumn[],
  indices: DesignerIndex[],
  dbType: string,
  oldColumns: ColumnVO[],
  _oldIndices: IndexVO[],
  foreignKeys?: DesignerForeignKey[],
  checkConstraints?: DesignerCheckConstraint[],
  tableOptions?: DesignerTableOptions,
  oldTableOptions?: DesignerTableOptions,
  schemaName?: string
): string {
  assertDdlGenerationSupported(dbType)
  const upper = dbType.toUpperCase()
  const stmts: string[] = []

  if (isSQLite(upper)) {
    return generateSQLiteAlterTableSql(tableName, columns, indices, foreignKeys || [], checkConstraints || [], oldColumns)
  }

  // Table comment change
  if (tableComment !== oldTableComment) {
    if (isMySQLFamily(upper)) {
      stmts.push(`ALTER TABLE ${tref(tableName, dbType, schemaName)} COMMENT='${tableComment.replace(/'/g, "''")}';`)
    } else if (supportsCommentOn(upper)) {
      stmts.push(`COMMENT ON TABLE ${tref(tableName, dbType, schemaName)} IS '${tableComment.replace(/'/g, "''")}';`)
    }
  }

  // Column changes
  for (const col of columns) {
    if (col._status === 'deleted') {
      stmts.push(`ALTER TABLE ${tref(tableName, dbType, schemaName)} DROP COLUMN ${q(col._origColumnName || col.columnName, dbType)};`)
      continue
    }
    if (col._status === 'new') {
      // 用 colDefSql 一次性生成完整列定义（含 NOT NULL / DEFAULT / COMMENT），
      // 避免拆成 ADD COLUMN + MODIFY COLUMN 两条语句——后者会用仅含类型+注释的
      // 定义覆盖掉刚设置的 DEFAULT / NOT NULL 等属性。
      // SQL Server / Oracle 系语法为 ALTER TABLE ... ADD <col>，不含 COLUMN 关键字。
      const addKeyword = (isSQLServer(upper) || isOracleFamily(upper)) ? 'ADD' : 'ADD COLUMN'
      stmts.push(`ALTER TABLE ${tref(tableName, dbType, schemaName)} ${addKeyword} ${colDefSql(col, dbType)};`)
      if (col.columnComment && !isMySQLFamily(upper) && supportsCommentOn(upper)) {
        stmts.push(`COMMENT ON COLUMN ${tref(tableName, dbType, schemaName)}.${q(col.columnName, dbType)} IS '${col.columnComment.replace(/'/g, "''")}';`)
      }
      continue
    }
    if (col._status === 'modified') {
      const oldCol = oldColumns.find(c => c.columnName === (col._origColumnName || col.columnName))
      // 过滤没有实际字段变化的列（避免误触发生成多余 ALTER）
      const actuallyChanged =
        (col._origColumnName && col._origColumnName !== col.columnName) ||
        !oldCol ||
        oldCol.dataType !== col.dataType ||
        oldCol.columnSize !== col.columnSize ||
        oldCol.decimalDigits !== col.decimalDigits ||
        oldCol.nullable !== col.nullable ||
        (oldCol.defaultValue || null) !== (col.defaultValue || null) ||
        oldCol.columnComment !== col.columnComment ||
        oldCol.primaryKey !== col.primaryKey ||
        oldCol.autoIncrement !== col.autoIncrement
      if (!actuallyChanged) continue
      const columnRenamed = !!col._origColumnName && col._origColumnName !== col.columnName
      if (isMySQLFamily(upper)) {
        if (columnRenamed) {
          stmts.push(`ALTER TABLE ${tref(tableName, dbType, schemaName)} CHANGE COLUMN ${q(col._origColumnName!, dbType)} ${colDefSql(col, dbType)};`)
        } else {
          stmts.push(`ALTER TABLE ${tref(tableName, dbType, schemaName)} MODIFY COLUMN ${colDefSql(col, dbType)};`)
        }
      } else if (isOracleFamily(upper)) {
        // Oracle 用 RENAME COLUMN 改名，用 MODIFY (col type [DEFAULT x] [NOT] NULL) 一次性改类型/默认值/非空。
        if (columnRenamed) {
          stmts.push(`ALTER TABLE ${tref(tableName, dbType, schemaName)} RENAME COLUMN ${q(col._origColumnName!, dbType)} TO ${q(col.columnName, dbType)};`)
        }
        const dv = formatDefaultValue(col)
        const modifyParts = [colTypeSql(col, dbType)]
        if (dv !== null) {
          modifyParts.push(`DEFAULT ${dv}`)
        } else if (oldCol?.defaultValue) {
          modifyParts.push('DEFAULT NULL')
        }
        modifyParts.push(col.nullable ? 'NULL' : 'NOT NULL')
        stmts.push(`ALTER TABLE ${tref(tableName, dbType, schemaName)} MODIFY (${q(col.columnName, dbType)} ${modifyParts.join(' ')});`)
      } else if (isSQLServer(upper)) {
        // SQL Server 用 sp_rename 改名；类型/非空必须合并进一条 ALTER COLUMN；默认值是约束，
        // 不能直接 SET/DROP DEFAULT，需要先动态找到并删除旧约束，再 ADD CONSTRAINT 新默认值。
        if (columnRenamed) {
          stmts.push(`EXEC sp_rename '${tableName.replace(/'/g, "''")}.${col._origColumnName!.replace(/'/g, "''")}', '${col.columnName.replace(/'/g, "''")}', 'COLUMN';`)
        }
        stmts.push(`ALTER TABLE ${tref(tableName, dbType, schemaName)} ALTER COLUMN ${q(col.columnName, dbType)} ${colTypeSql(col, dbType)} ${col.nullable ? 'NULL' : 'NOT NULL'};`)
        const dv = formatDefaultValue(col)
        if (dv !== null || oldCol?.defaultValue) {
          stmts.push(sqlServerDropDefaultConstraintSql(tableName, col.columnName))
        }
        if (dv !== null) {
          const cname = `DF_${tableName}_${col.columnName}`
          stmts.push(`ALTER TABLE ${tref(tableName, dbType, schemaName)} ADD CONSTRAINT ${q(cname, dbType)} DEFAULT ${dv} FOR ${q(col.columnName, dbType)};`)
        }
      } else {
        if (columnRenamed) {
          stmts.push(`ALTER TABLE ${tref(tableName, dbType, schemaName)} RENAME COLUMN ${q(col._origColumnName!, dbType)} TO ${q(col.columnName, dbType)};`)
        }
        stmts.push(`ALTER TABLE ${tref(tableName, dbType, schemaName)} ALTER COLUMN ${q(col.columnName, dbType)} TYPE ${colTypeSql(col, dbType)};`)
        if (col.nullable) {
          stmts.push(`ALTER TABLE ${tref(tableName, dbType, schemaName)} ALTER COLUMN ${q(col.columnName, dbType)} DROP NOT NULL;`)
        } else {
          stmts.push(`ALTER TABLE ${tref(tableName, dbType, schemaName)} ALTER COLUMN ${q(col.columnName, dbType)} SET NOT NULL;`)
        }
        const dv = formatDefaultValue(col)
        if (dv !== null) {
          stmts.push(`ALTER TABLE ${tref(tableName, dbType, schemaName)} ALTER COLUMN ${q(col.columnName, dbType)} SET DEFAULT ${dv};`)
        } else if (oldCol?.defaultValue) {
          stmts.push(`ALTER TABLE ${tref(tableName, dbType, schemaName)} ALTER COLUMN ${q(col.columnName, dbType)} DROP DEFAULT;`)
        }
      }
      if (supportsCommentOn(upper) && oldCol?.columnComment !== col.columnComment) {
        stmts.push(`COMMENT ON COLUMN ${tref(tableName, dbType, schemaName)}.${q(col.columnName, dbType)} IS '${col.columnComment.replace(/'/g, "''")}';`)
      }
    }
  }

  // Index changes
  for (const idx of indices) {
    if (idx._status === 'deleted') {
      stmts.push(`DROP INDEX ${q(idx._origIndexName || idx.indexName, dbType)};`)
      continue
    }
    if (idx._status === 'new') {
      stmts.push(generateIndexSql(tableName, idx, dbType, schemaName).trim())
      continue
    }
    if (idx._status === 'modified') {
      if (idx._origIndexName) {
        stmts.push(`DROP INDEX ${q(idx._origIndexName, dbType)};`)
      }
      stmts.push(generateIndexSql(tableName, idx, dbType, schemaName).trim())
    }
  }

  // Foreign Key changes
  for (const fk of (foreignKeys || [])) {
    if (fk._status === 'deleted') {
      stmts.push(generateDropFkSql(tableName, fk, dbType, schemaName))
      continue
    }
    if (fk._status === 'new') {
      stmts.push(generateAddFkSql(tableName, fk, dbType, schemaName))
      continue
    }
    if (fk._status === 'modified') {
      // DROP old, ADD new
      if (fk._origConstraintName) {
        stmts.push(generateDropFkSql(tableName, { ...fk, constraintName: fk._origConstraintName } as DesignerForeignKey, dbType, schemaName))
      }
      stmts.push(generateAddFkSql(tableName, fk, dbType, schemaName))
    }
  }

  // CHECK Constraint changes
  for (const chk of (checkConstraints || [])) {
    if (chk._status === 'deleted') {
      stmts.push(generateDropCheckSql(tableName, chk, dbType, schemaName))
      continue
    }
    if (chk._status === 'new') {
      stmts.push(generateAddCheckSql(tableName, chk, dbType, schemaName))
      continue
    }
    if (chk._status === 'modified') {
      if (chk._origConstraintName) {
        stmts.push(generateDropCheckSql(tableName, { ...chk, constraintName: chk._origConstraintName } as DesignerCheckConstraint, dbType, schemaName))
      }
      stmts.push(generateAddCheckSql(tableName, chk, dbType, schemaName))
    }
  }

  // Table options changes
  if (tableOptions && oldTableOptions) {
    const optsDiff = changedTableOptionsSql(tableName, tableOptions, oldTableOptions, dbType, schemaName)
    if (optsDiff) stmts.push(optsDiff)
  } else if (tableOptions) {
    const optsSql = tableOptionsSql(tableName, tableOptions, dbType, schemaName)
    if (optsSql) stmts.push(optsSql)
  }

  return stmts.join('\n')
}

// ─── DROP TABLE ───────────────────────────────────────────────

export function generateDropTableSql(tableName: string, dbType: string, schemaName?: string): string {
  return `DROP TABLE IF EXISTS ${tref(tableName, dbType, schemaName)};`
}

// ─── DROP TRIGGER ─────────────────────────────────────────────

export function generateDropTriggerSql(triggerName: string, tableName: string, dbType: string, schemaName?: string): string {
  if (isPGFamily(dbType)) {
    return `DROP TRIGGER ${q(triggerName, dbType)} ON ${tref(tableName, dbType, schemaName)};`
  }
  return `DROP TRIGGER ${q(triggerName, dbType)};`
}

// ─── ID Generators ────────────────────────────────────────────

let _colId = 0
export function newColumnId() { return `col-${++_colId}` }
let _idxId = 0
export function newIndexId() { return `idx-${++_idxId}` }
let _fkId = 0
export function newFkId() { return `fk-${++_fkId}` }
let _chkId = 0
export function newChkId() { return `chk-${++_chkId}` }

// ─── Factory Functions ────────────────────────────────────────

export function createEmptyColumn(dbType?: string): DesignerColumn {
  const upper = dbType?.toUpperCase().replace(/[\s_-]/g, '') ?? ''
  const defaultType = upper === 'CLICKHOUSE'
    ? 'String'
    : ['BIGQUERY', 'IOTDB', 'APACHEIOTDB', 'QUESTDB', 'MANTICORE', 'MANTICORESEARCH', 'SPARK', 'APACHESPARK'].includes(upper)
      ? 'STRING'
      : isOracleFamily(upper)
        ? 'VARCHAR2'
        : 'VARCHAR'
  return {
    id: newColumnId(),
    columnName: '',
    dataType: defaultType,
    columnSize: defaultType === 'VARCHAR' || defaultType === 'VARCHAR2' ? 255 : null,
    decimalDigits: null,
    nullable: true,
    defaultValue: null,
    columnComment: '',
    primaryKey: false,
    autoIncrement: false,
    _status: 'new',
    _required: false,
  }
}

export function createEmptyIndex(): DesignerIndex {
  return {
    id: newIndexId(),
    indexName: '',
    unique: false,
    columnNames: [''],
    _status: 'new',
  }
}

export function createEmptyForeignKey(): DesignerForeignKey {
  return {
    id: newFkId(),
    constraintName: '',
    columnName: '',
    referencedTableName: '',
    referencedColumnName: '',
    onDelete: 'NO ACTION',
    onUpdate: 'NO ACTION',
    _status: 'new',
  }
}

export function createEmptyCheckConstraint(): DesignerCheckConstraint {
  return {
    id: newChkId(),
    constraintName: '',
    checkClause: '',
    _status: 'new',
  }
}

// ─── VO → Designer Converters ─────────────────────────────────

export function columnVO2Designer(col: ColumnVO): DesignerColumn {
  return {
    id: newColumnId(),
    columnName: col.columnName,
    dataType: col.dataType,
    columnSize: col.columnSize,
    decimalDigits: col.decimalDigits ?? null,
    nullable: col.nullable,
    defaultValue: col.defaultValue || null,
    columnComment: col.columnComment || '',
    primaryKey: col.primaryKey,
    autoIncrement: col.autoIncrement,
    _status: 'unchanged',
    _origColumnName: col.columnName,
    _required: !col.nullable,
  }
}

export function indexVO2Designer(idx: IndexVO): DesignerIndex {
  return {
    id: newIndexId(),
    indexName: idx.indexName,
    unique: idx.unique,
    columnNames: [...idx.columnNames],
    _status: 'unchanged',
  }
}

export function foreignKeyVO2Designer(fk: ForeignKeyVO): DesignerForeignKey {
  const ruleMap: Record<number, string> = { 0: 'CASCADE', 1: 'RESTRICT', 2: 'SET NULL', 3: 'NO ACTION', 4: 'SET DEFAULT' }
  return {
    id: newFkId(),
    constraintName: fk.constraintName,
    columnName: fk.columnName,
    referencedTableName: fk.referencedTableName,
    referencedColumnName: fk.referencedColumnName,
    onDelete: ruleMap[fk.deleteRule ?? 3] || 'NO ACTION',
    onUpdate: ruleMap[fk.updateRule ?? 3] || 'NO ACTION',
    _status: 'unchanged',
    _origConstraintName: fk.constraintName,
  }
}
