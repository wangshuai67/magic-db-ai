import type { DatabaseConfig } from './databases'
import { getDatabaseByType } from './databases'

export const FOUR_DB_ENGINES = ['MySQL', 'PostgreSQL', 'SQLServer', 'Oracle'] as const
export type FourDbEngine = typeof FOUR_DB_ENGINES[number]

export interface FourDbDialect {
  engine: FourDbEngine
  schemaName?: string
  upperMetadataColumns: boolean
  executionDatabaseName: (config: DatabaseConfig) => string
  quoteIdentifier: (name: string) => string
  qualifyTable: (name: string) => string
  createTableSql: (name: string) => string
  insertRowsSql: (name: string) => string[]
  dropTableSql: (name: string) => string
  baseSelectSql: (name: string) => string
  residueSql: (name: string) => string
}

function doubleQuote(name: string): string {
  return `"${name.replace(/"/g, '""')}"`
}

function bracketQuote(name: string): string {
  return `[${name.replace(/]/g, ']]')}]`
}

function mysqlQuote(name: string): string {
  return `\`${name.replace(/`/g, '``')}\``
}

const COMMON_ROWS = [
  [1, '中文测试', '第一条'],
  [2, 'special!50%_value', null],
  [3, 'path\\segment', '反斜杠'],
  [4, "O'Reilly", '单引号'],
] as const

function valueSql(value: string | null, unicodePrefix = ''): string {
  if (value == null) return 'NULL'
  return `${unicodePrefix}'${value.replace(/'/g, "''")}'`
}

function mysqlValueSql(value: string | null): string {
  return valueSql(value == null ? value : value.replace(/\\/g, '\\\\'))
}

export const FOUR_DB_DIALECTS: Record<FourDbEngine, FourDbDialect> = {
  MySQL: {
    engine: 'MySQL',
    upperMetadataColumns: false,
    executionDatabaseName: config => config.databaseName,
    quoteIdentifier: mysqlQuote,
    qualifyTable: mysqlQuote,
    createTableSql: name => `CREATE TABLE ${mysqlQuote(name)} (id BIGINT PRIMARY KEY, name VARCHAR(120), note VARCHAR(120))`,
    insertRowsSql: name => [
      `INSERT INTO ${mysqlQuote(name)} (id, name, note) VALUES ${COMMON_ROWS.map(row => `(${row[0]}, ${mysqlValueSql(row[1])}, ${mysqlValueSql(row[2])})`).join(', ')}`,
    ],
    dropTableSql: name => `DROP TABLE IF EXISTS ${mysqlQuote(name)}`,
    baseSelectSql: name => `SELECT id, name, note FROM ${mysqlQuote(name)}`,
    residueSql: name => `SELECT COUNT(*) AS c FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = ${valueSql(name)}`,
  },
  PostgreSQL: {
    engine: 'PostgreSQL',
    schemaName: 'public',
    upperMetadataColumns: false,
    executionDatabaseName: config => config.databaseName,
    quoteIdentifier: doubleQuote,
    qualifyTable: name => `${doubleQuote('public')}.${doubleQuote(name)}`,
    createTableSql: name => `CREATE TABLE ${doubleQuote('public')}.${doubleQuote(name)} (id BIGINT PRIMARY KEY, name VARCHAR(120), note VARCHAR(120))`,
    insertRowsSql: name => [
      `INSERT INTO ${doubleQuote('public')}.${doubleQuote(name)} (id, name, note) VALUES ${COMMON_ROWS.map(row => `(${row[0]}, ${valueSql(row[1])}, ${valueSql(row[2])})`).join(', ')}`,
    ],
    dropTableSql: name => `DROP TABLE IF EXISTS ${doubleQuote('public')}.${doubleQuote(name)}`,
    baseSelectSql: name => `SELECT id, name, note FROM ${doubleQuote('public')}.${doubleQuote(name)}`,
    residueSql: name => `SELECT COUNT(*) AS c FROM information_schema.tables WHERE table_schema = 'public' AND table_name = ${valueSql(name)}`,
  },
  SQLServer: {
    engine: 'SQLServer',
    schemaName: 'dbo',
    upperMetadataColumns: false,
    executionDatabaseName: config => config.databaseName,
    quoteIdentifier: bracketQuote,
    qualifyTable: name => `${bracketQuote('dbo')}.${bracketQuote(name)}`,
    createTableSql: name => `CREATE TABLE ${bracketQuote('dbo')}.${bracketQuote(name)} (id BIGINT PRIMARY KEY, name NVARCHAR(120), note NVARCHAR(120))`,
    insertRowsSql: name => [
      `INSERT INTO ${bracketQuote('dbo')}.${bracketQuote(name)} (id, name, note) VALUES ${COMMON_ROWS.map(row => `(${row[0]}, ${valueSql(row[1], 'N')}, ${valueSql(row[2], 'N')})`).join(', ')}`,
    ],
    dropTableSql: name => `IF OBJECT_ID(N${valueSql(`dbo.${name}`)}, N'U') IS NOT NULL DROP TABLE ${bracketQuote('dbo')}.${bracketQuote(name)}`,
    baseSelectSql: name => `SELECT id, name, note FROM ${bracketQuote('dbo')}.${bracketQuote(name)}`,
    residueSql: name => `SELECT COUNT(*) AS c FROM sys.tables t JOIN sys.schemas s ON s.schema_id=t.schema_id WHERE s.name=N'dbo' AND t.name=N${valueSql(name)}`,
  },
  Oracle: {
    engine: 'Oracle',
    upperMetadataColumns: true,
    executionDatabaseName: config => config.username || config.databaseName,
    quoteIdentifier: name => doubleQuote(name.toUpperCase()),
    qualifyTable: name => doubleQuote(name.toUpperCase()),
    createTableSql: name => `CREATE TABLE ${doubleQuote(name.toUpperCase())} (id NUMBER(19) PRIMARY KEY, name VARCHAR2(120), note VARCHAR2(120))`,
    insertRowsSql: name => COMMON_ROWS.map(row =>
      `INSERT INTO ${doubleQuote(name.toUpperCase())} (id, name, note) VALUES (${row[0]}, ${valueSql(row[1])}, ${valueSql(row[2])})`),
    dropTableSql: name => `DROP TABLE ${doubleQuote(name.toUpperCase())} PURGE`,
    baseSelectSql: name => `SELECT id, name, note FROM ${doubleQuote(name.toUpperCase())}`,
    residueSql: name => `SELECT COUNT(*) AS c FROM user_tables WHERE table_name = ${valueSql(name.toUpperCase())}`,
  },
}

export function selectedFourDbEngines(environment: NodeJS.ProcessEnv = process.env): FourDbEngine[] {
  const only = environment.E2E_FOUR_DB_ONLY?.trim()
  if (!only) return [...FOUR_DB_ENGINES]
  const requested = only.split(',').map(value => value.trim()).filter(Boolean)
  const selected = FOUR_DB_ENGINES.filter(engine => requested.some(value => value.toLowerCase() === engine.toLowerCase()))
  if (selected.length !== requested.length) {
    const unknown = requested.filter(value => !FOUR_DB_ENGINES.some(engine => engine.toLowerCase() === value.toLowerCase()))
    throw new Error(`E2E_FOUR_DB_ONLY contains unsupported databases: ${unknown.join(', ')}`)
  }
  return selected
}

export function requireFourDbConfigs(
  environment: NodeJS.ProcessEnv = process.env,
): Array<{ engine: FourDbEngine; config: DatabaseConfig; dialect: FourDbDialect }> {
  return selectedFourDbEngines(environment).map(engine => {
    const config = getDatabaseByType(engine)
    if (!config) {
      throw new Error(
        `Four-database gate BLOCKED: ${engine} has no active TEST_DB_* configuration; `
        + 'BLOCKED is not PASS and the suite must not be skipped.',
      )
    }
    return { engine, config, dialect: FOUR_DB_DIALECTS[engine] }
  })
}

export function fourDbTableName(engine: FourDbEngine, runId: string): string {
  const normalized = `e2e_fourdb_${engine}_${runId}`.replace(/[^a-zA-Z0-9_]/g, '_')
  return engine === 'Oracle' ? normalized.slice(0, 30).toUpperCase() : normalized.toLowerCase()
}

export function fourDbResultColumns(dialect: FourDbDialect): string[] {
  const columns = ['id', 'name', 'note']
  return dialect.upperMetadataColumns ? columns.map(column => column.toUpperCase()) : columns
}
