import { describe, expect, it, vi } from 'vitest'

vi.mock('monaco-editor', () => ({
  languages: {
    CompletionItemKind: { Snippet: 27 },
    CompletionItemInsertTextRule: { InsertAsSnippet: 4 },
  },
}))

import { buildGridFilterCondition } from '../components/datagrid/filter/sqlCondition'
import { createSqlDialectAdapter } from '../sql/semantic/dialect'
import { getColumnTypeOptions, getDefaultPrimaryKeyType } from '../utils/dbColumnTypes'
import { getDbObjectCapabilities } from '../utils/dbObjectCapabilities'
import {
  getSchemaStrategy,
  needsDatabaseSelector,
  needsSchemaSelector,
  qualifiedNameParts,
} from '../utils/dbSchemaStrategy'
import {
  getStandardDbType,
  isMySQLFamily as isNormalizedMySQLFamily,
  isPostgreSQLFamily as isNormalizedPostgreSQLFamily,
  usesDoubleQuotes,
} from '../utils/dbTypeNormalizer'
import {
  createEmptyColumn,
  generateAlterTableSql,
  generateCreateTableSql,
  inferDbTypeFromUrl,
  isMySQLFamily,
  isPGFamily,
  q,
} from '../utils/ddlGenerator'
import { sqlLanguageForDbType } from '../utils/sqlLanguageHelper'
import { getSqlDataTypes, resolveSqlDialect } from '../utils/workbench/sqlDialect'
import { resolveSplitDialect, splitSqlScript } from '../utils/workbench/sqlScriptSplitter'
import { getSqlSnippets } from '../utils/workbench/sqlSnippets'

const P1_TYPES = [
  'IOTDB',
  'CLOUDBERRY',
  'SELECTDB',
  'KWDB',
  'GOLDENDB',
  'TDSQL',
  'POLARDB',
  'GREATSQL',
  'QUESTDB',
  'MANTICORE',
  'TRINO',
  'SPARK',
] as const

const MYSQL_MANIFEST_PEERS = ['GOLDENDB', 'TDSQL', 'POLARDB', 'GREATSQL'] as const
const READ_ONLY_P1_TYPES = [
  'SELECTDB', 'KWDB', 'IOTDB', 'QUESTDB', 'MANTICORE', 'TRINO', 'SPARK',
] as const

describe('Apache IoTDB + P1 database frontend matrix', () => {
  it('covers all 12 database types in the test contract', () => {
    expect(P1_TYPES).toHaveLength(12)
    expect(new Set(P1_TYPES).size).toBe(12)
  })

  it.each([
    ['IOTDB', 'SCHEMA_ONLY', false, true],
    ['CLOUDBERRY', 'CATALOG_THEN_SCHEMA', true, true],
    ['SELECTDB', 'CATALOG_ONLY', true, false],
    ['KWDB', 'CATALOG_THEN_SCHEMA', true, true],
    ['GOLDENDB', 'CATALOG_ONLY', true, false],
    ['TDSQL', 'CATALOG_ONLY', true, false],
    ['POLARDB', 'CATALOG_ONLY', true, false],
    ['GREATSQL', 'CATALOG_ONLY', true, false],
    ['QUESTDB', 'CATALOG_THEN_SCHEMA', true, true],
    ['MANTICORE', 'FLAT', false, false],
    ['TRINO', 'CATALOG_THEN_SCHEMA', true, true],
    ['SPARK', 'CATALOG_ONLY', true, false],
  ] as const)('maps %s hierarchy intentionally', (dbType, strategy, databaseSelector, schemaSelector) => {
    expect(getSchemaStrategy(dbType)).toBe(strategy)
    expect(needsDatabaseSelector(dbType)).toBe(databaseSelector)
    expect(needsSchemaSelector(dbType)).toBe(schemaSelector)
  })

  it('accepts display-name aliases for hierarchy and normalization', () => {
    expect(getSchemaStrategy('Apache IoTDB')).toBe('SCHEMA_ONLY')
    expect(getSchemaStrategy('Apache Cloudberry')).toBe('CATALOG_THEN_SCHEMA')
    expect(getSchemaStrategy('Manticore Search')).toBe('FLAT')
    expect(getSchemaStrategy('Apache Spark')).toBe('CATALOG_ONLY')
    expect(getStandardDbType('Apache IoTDB')).toBe('IOTDB')
    expect(getStandardDbType('Apache Cloudberry')).toBe('CLOUDBERRY')
    expect(getStandardDbType('Manticore Search')).toBe('MANTICORE')
    expect(getStandardDbType('Apache Spark')).toBe('SPARK')
  })

  it('merges the IoTDB database path with relative devices without duplicating full paths', () => {
    expect(qualifiedNameParts('root.factory.line1.device1', 'IOTDB', 'root.factory')).toEqual([
      'root', 'factory', 'line1', 'device1',
    ])
    expect(qualifiedNameParts('line1.device1', 'Apache IoTDB', 'root.factory')).toEqual([
      'root', 'factory', 'line1', 'device1',
    ])
    expect(qualifiedNameParts('root.factory', 'IOTDB', 'root.factory')).toEqual(['root', 'factory'])
  })

  it('limits QuestDB qdb/public qualification to schema.table', () => {
    expect(qualifiedNameParts('trades', 'QUESTDB', 'qdb', 'public')).toEqual(['public', 'trades'])
    expect(qualifiedNameParts('trades', 'QUESTDB', 'qdb')).toEqual(['trades'])
  })

  it('mirrors the backend manifest capability families', () => {
    expect(getDbObjectCapabilities('CLOUDBERRY')).toEqual(getDbObjectCapabilities('GREENPLUM'))
    expect(getDbObjectCapabilities('Apache Cloudberry')).toEqual(getDbObjectCapabilities('GREENPLUM'))
    for (const dbType of MYSQL_MANIFEST_PEERS) {
      expect(getDbObjectCapabilities(dbType), dbType).toEqual(getDbObjectCapabilities('MYSQL'))
    }
  })

  it('keeps only the manifest read-only P1 databases conservative', () => {
    for (const dbType of [...READ_ONLY_P1_TYPES, 'DORIS']) {
      const capabilities = getDbObjectCapabilities(dbType)
      expect(capabilities.folders.functions, `${dbType} functions`).toBe(false)
      expect(capabilities.folders.procedures, `${dbType} procedures`).toBe(false)
      expect(capabilities.folders.packages, `${dbType} packages`).toBe(false)
      expect(capabilities.folders.triggers, `${dbType} triggers`).toBe(false)
      expect(capabilities.actions.table.openData, `${dbType} openData`).toBe(true)
      expect(capabilities.actions.table.generateSelect, `${dbType} generateSelect`).toBe(true)
      expect(capabilities.actions.table.create, `${dbType} create`).not.toBe(true)
      expect(capabilities.actions.table.generateInsert, `${dbType} insert`).not.toBe(true)
      expect(capabilities.actions.table.generateUpdate, `${dbType} update`).not.toBe(true)
      expect(capabilities.actions.table.rename, `${dbType} rename`).not.toBe(true)
      expect(capabilities.actions.table.drop, `${dbType} drop`).not.toBe(true)
    }

    expect(getDbObjectCapabilities('SELECTDB').folders.views).toBe(true)
    expect(getDbObjectCapabilities('SELECTDB').actions.view.openData).toBe(true)
    expect(getDbObjectCapabilities('SELECTDB').actions.view.create).not.toBe(true)
    expect(getDbObjectCapabilities('IOTDB').folders.views).toBe(false)
    expect(getDbObjectCapabilities('MANTICORE').folders.views).toBe(false)
  })

  it('keeps protocol inheritance separate from executable DDL support', () => {
    for (const type of ['SELECTDB', ...MYSQL_MANIFEST_PEERS]) {
      expect(isNormalizedMySQLFamily(type), type).toBe(true)
    }
    for (const type of MYSQL_MANIFEST_PEERS) {
      expect(isMySQLFamily(type), type).toBe(true)
    }
    for (const type of ['CLOUDBERRY', 'KWDB']) {
      expect(isNormalizedPostgreSQLFamily(type), type).toBe(true)
      expect(isPGFamily(type), type).toBe(true)
    }

    expect(isMySQLFamily('SELECTDB')).toBe(false)
    expect(isMySQLFamily('DORIS')).toBe(false)
    expect(isNormalizedPostgreSQLFamily('QUESTDB')).toBe(false)
    expect(isPGFamily('QUESTDB')).toBe(false)
    expect(isNormalizedMySQLFamily('MANTICORE')).toBe(false)
    expect(isMySQLFamily('MANTICORE')).toBe(false)
    expect(usesDoubleQuotes('QUESTDB')).toBe(true)
    expect(usesDoubleQuotes('TRINO')).toBe(true)
  })

  it.each([
    ['IOTDB', '`name`'],
    ['CLOUDBERRY', '"name"'],
    ['SELECTDB', '`name`'],
    ['KWDB', '"name"'],
    ['GOLDENDB', '`name`'],
    ['TDSQL', '`name`'],
    ['POLARDB', '`name`'],
    ['GREATSQL', '`name`'],
    ['QUESTDB', '"name"'],
    ['MANTICORE', '`name`'],
    ['TRINO', '"name"'],
    ['SPARK', '`name`'],
  ] as const)('quotes %s identifiers as %s', (dbType, expected) => {
    expect(q('name', dbType)).toBe(expected)
  })

  it('recognizes only unambiguous P1 JDBC subprotocols in DDL helpers', () => {
    expect(inferDbTypeFromUrl('jdbc:iotdb://localhost:6667')).toBe('IOTDB')
    expect(inferDbTypeFromUrl('jdbc:kaiwudb://localhost:26257/defaultdb')).toBe('KWDB')
    expect(inferDbTypeFromUrl('jdbc:trino://localhost:8080/hive')).toBe('TRINO')
    expect(inferDbTypeFromUrl('jdbc:mysql://localhost:9030/default')).toBe('MYSQL')
    expect(inferDbTypeFromUrl('jdbc:postgresql://localhost:8812/qdb')).toBe('POSTGRESQL')
  })

  it.each(READ_ONLY_P1_TYPES)('rejects %s designer DDL under the read-only contract', dbType => {
    const column = { ...createEmptyColumn(dbType), columnName: 'id' }
    expect(() => generateCreateTableSql('t', '', [column], [], dbType, [], [], {
      engine: 'InnoDB', charset: 'utf8mb4',
    })).toThrow(/read-only capability contract/i)
    expect(() => generateAlterTableSql('t', '', '', [], [], dbType, [], []))
      .toThrow(/read-only capability contract/i)
  })

  it('rejects Doris designer DDL until a dedicated adapter exists', () => {
    expect(() => generateCreateTableSql('t', '', [], [], 'DORIS'))
      .toThrow(/dedicated dialect adapter/i)
    expect(() => generateAlterTableSql('t', '', '', [], [], 'DORIS', [], []))
      .toThrow(/dedicated dialect adapter/i)
  })

  it.each(MYSQL_MANIFEST_PEERS)('generates %s designer DDL with the explicit MySQL adapter', dbType => {
    const column = { ...createEmptyColumn(dbType), columnName: 'id' }
    const sql = generateCreateTableSql('t', '', [column], [], dbType, [], [], {
      engine: 'InnoDB', charset: 'utf8mb4',
    })
    expect(sql).toContain('CREATE TABLE `t`')
    expect(sql).toContain('ENGINE=InnoDB DEFAULT CHARSET=utf8mb4')
  })

  it('generates Cloudberry designer DDL with the same adapter strategy as Greenplum', () => {
    const column = { ...createEmptyColumn('CLOUDBERRY'), columnName: 'id' }
    expect(generateCreateTableSql('t', '', [column], [], 'CLOUDBERRY'))
      .toBe(generateCreateTableSql('t', '', [column], [], 'GREENPLUM'))
  })

  it('provides dialect-specific type choices and valid empty-column defaults', () => {
    expect(getColumnTypeOptions('Apache IoTDB')).toEqual(expect.arrayContaining(['INT64', 'TEXT', 'TIMESTAMP']))
    expect(getColumnTypeOptions('Apache Cloudberry')).toContain('JSONB')
    expect(getColumnTypeOptions('SELECTDB')).toContain('BIGINT')
    expect(getColumnTypeOptions('KWDB')).toContain('JSONB')
    expect(getColumnTypeOptions('QuestDB')).toEqual(expect.arrayContaining(['LONG', 'SYMBOL', 'TIMESTAMP']))
    expect(getColumnTypeOptions('Manticore Search')).toEqual(expect.arrayContaining([
      'TEXT', 'INT', 'BIT', 'FLOAT_VECTOR', 'MULTI', 'MULTI64',
    ]))
    expect(getColumnTypeOptions('TRINO')).toContain('ROW')
    expect(getColumnTypeOptions('Apache Spark')).toEqual(expect.arrayContaining([
      'BYTE', 'SHORT', 'LONG', 'TIME', 'TIMESTAMP_LTZ', 'TIMESTAMP_NTZ',
      'GEOMETRY', 'GEOGRAPHY', 'INTERVAL YEAR TO MONTH', 'INTERVAL DAY TO SECOND',
      'ARRAY', 'MAP', 'STRUCT',
    ]))
    expect(getColumnTypeOptions('Apache Spark')).not.toContain('UNIONTYPE')

    for (const dbType of P1_TYPES) {
      expect(getColumnTypeOptions(dbType), dbType).toContain(createEmptyColumn(dbType).dataType)
    }
    expect(getDefaultPrimaryKeyType('Apache IoTDB')).toBe('INT64')
    expect(getDefaultPrimaryKeyType('QUESTDB')).toBe('LONG')
  })

  it('separates semantic identifier quoting from full syntax inheritance', () => {
    const expected = [
      ['IOTDB', 'generic', '`name`'],
      ['CLOUDBERRY', 'postgresql', '"name"'],
      ['SELECTDB', 'mysql', '`name`'],
      ['KWDB', 'postgresql', '"name"'],
      ['GOLDENDB', 'mysql', '`name`'],
      ['TDSQL', 'mysql', '`name`'],
      ['POLARDB', 'mysql', '`name`'],
      ['GREATSQL', 'mysql', '`name`'],
      ['QUESTDB', 'generic', '"name"'],
      ['MANTICORE', 'generic', '`name`'],
      ['TRINO', 'generic', '"name"'],
      ['SPARK', 'generic', '`name`'],
    ] as const

    for (const [dbType, id, quoted] of expected) {
      const adapter = createSqlDialectAdapter(dbType)
      expect(adapter.id, dbType).toBe(id)
      expect(adapter.quoteIdentifier('name'), dbType).toBe(quoted)
    }
  })

  it('maps completion without giving QuestDB or Manticore a full wire-protocol dialect', () => {
    for (const type of ['SELECTDB', 'GOLDENDB', 'TDSQL', 'POLARDB', 'GREATSQL']) {
      expect(resolveSqlDialect(type), type).toBe('mysql')
    }
    expect(resolveSqlDialect('CLOUDBERRY')).toBe('postgresql')
    expect(resolveSqlDialect('Apache Cloudberry')).toBe('postgresql')
    expect(resolveSqlDialect('KWDB')).toBe('postgresql')
    expect(resolveSqlDialect('QUESTDB')).toBe('generic')
    expect(resolveSqlDialect('MANTICORE')).toBe('generic')
    expect(resolveSqlDialect('TRINO')).toBe('generic')
    expect(resolveSqlDialect('SPARK')).toBe('generic')

    expect(getSqlDataTypes('IOTDB')).toContain('INT64')
    expect(getSqlDataTypes('QUESTDB')).toContain('SYMBOL')
    expect(getSqlDataTypes('MANTICORE')).toContain('STRING')
  })

  it('keeps snippets aligned with the manifest capability families', () => {
    const keys = (dbType: string) => getSqlSnippets(dbType).map(snippet => snippet.key).sort()
    const writeKeys = [
      'create-table', 'create-index', 'create-view', 'alter-add-column',
      'insert-values', 'insert-select', 'update-set', 'delete-where',
      'my-upsert', 'pg-upsert', 'pg-on-conflict-nothing', 'pg-returning',
    ]

    expect(keys('CLOUDBERRY')).toEqual(keys('GREENPLUM'))
    for (const dbType of MYSQL_MANIFEST_PEERS) {
      expect(keys(dbType), dbType).toEqual(keys('MYSQL'))
      expect(keys(dbType), dbType).toContain('create-table')
      expect(keys(dbType), dbType).toContain('my-upsert')
    }

    expect(keys('SELECTDB')).toEqual(keys('DORIS'))
    expect(keys('SELECTDB')).toContain('my-show-tables')
    expect(keys('SELECTDB')).not.toContain('my-show-triggers')
    expect(keys('SELECTDB')).not.toContain('my-show-procedure-status')
    expect(keys('SELECTDB')).not.toContain('my-explain')
    expect(keys('MANTICORE')).toContain('select-from')
    expect(keys('MANTICORE').some(key => key.startsWith('my-'))).toBe(false)

    for (const dbType of [...READ_ONLY_P1_TYPES, 'DORIS']) {
      expect(keys(dbType).filter(key => writeKeys.includes(key)), dbType).toEqual([])
    }
  })

  it('keeps splitter lexical compatibility separate from write and DDL capability', () => {
    const mysqlLexicalContract = {
      mysqlFamily: true, delimiterDirectives: true, backslashEscapes: true,
      hashComments: true, backtickIdentifiers: true,
    }
    expect(resolveSplitDialect('MYSQL')).toMatchObject(mysqlLexicalContract)
    for (const dbType of MYSQL_MANIFEST_PEERS) {
      expect(resolveSplitDialect(dbType), dbType).toMatchObject(mysqlLexicalContract)
      const result = splitSqlScript(dbType, 'DELIMITER $$\nSELECT 1$$\nDELIMITER ;')
      expect(result.directives.map(directive => directive.delimiter), dbType).toEqual(['$$', ';'])
      expect(result.statements.map(statement => statement.text), dbType).toEqual(['SELECT 1'])
    }

    expect(resolveSplitDialect('SELECTDB')).toMatchObject({
      mysqlFamily: true, delimiterDirectives: false, stripDelimiterDirectives: true,
      backslashEscapes: true, hashComments: false, backtickIdentifiers: true,
    })
    expect(resolveSplitDialect('DORIS')).toMatchObject({
      mysqlFamily: true, delimiterDirectives: false, backslashEscapes: false,
      hashComments: false, backtickIdentifiers: true,
    })
    expect(resolveSplitDialect('CLOUDBERRY')).toMatchObject({ postgresFamily: true })
    expect(resolveSplitDialect('KWDB')).toMatchObject({ postgresFamily: true })
    expect(resolveSplitDialect('QUESTDB')).toMatchObject({ postgresFamily: false, backtickIdentifiers: false })
    expect(resolveSplitDialect('MANTICORE')).toMatchObject({
      mysqlFamily: false, delimiterDirectives: false, stripDelimiterDirectives: true,
      backslashEscapes: true, hashComments: false, backtickIdentifiers: true,
    })
    expect(resolveSplitDialect('TRINO')).toMatchObject({ mysqlFamily: false, postgresFamily: false })
    expect(resolveSplitDialect('IOTDB')).toMatchObject({ mysqlFamily: false, backtickIdentifiers: true })
    expect(resolveSplitDialect('Apache Spark')).toMatchObject({ mysqlFamily: false, backtickIdentifiers: true })

    for (const dbType of ['IOTDB', 'SELECTDB', 'DORIS', 'MANTICORE', 'SPARK']) {
      expect(splitSqlScript(dbType, 'SELECT `a;b` FROM t; SELECT 2;').statements.map(statement => statement.text))
        .toEqual(['SELECT `a;b` FROM t', 'SELECT 2'])
    }

    for (const dbType of ['SELECTDB', 'MANTICORE']) {
      const sql = 'DELIMITER $$\n  SELECT 1; SELECT 2;\nDELIMITER ;\nSELECT 3;'
      const result = splitSqlScript(dbType, sql)
      expect(result.directives.map(directive => directive.delimiter), dbType).toEqual(['$$', ';'])
      expect(result.statements.map(statement => statement.text), dbType)
        .toEqual(['SELECT 1', 'SELECT 2', 'SELECT 3'])
      expect(result.statements.map(statement => [statement.start, statement.end]), dbType)
        .toEqual([
          [sql.indexOf('SELECT 1'), sql.indexOf('SELECT 1') + 'SELECT 1'.length],
          [sql.indexOf('SELECT 2'), sql.indexOf('SELECT 2') + 'SELECT 2'.length],
          [sql.indexOf('SELECT 3'), sql.indexOf('SELECT 3') + 'SELECT 3'.length],
        ])
      for (const statement of result.statements) {
        expect(sql.slice(statement.start, statement.end), dbType).toBe(statement.text)
      }
    }

    const dorisScript = 'DELIMITER $$\nSELECT 1; SELECT 2;'
    const doris = splitSqlScript('DORIS', dorisScript)
    expect(doris.directives).toEqual([])
    expect(doris.statements.map(statement => statement.text))
      .toEqual(['DELIMITER $$\nSELECT 1', 'SELECT 2'])

    for (const dbType of ['SELECTDB', 'MANTICORE']) {
      expect(splitSqlScript(dbType, "SELECT 'it\\'s;ok'; SELECT 2;").statements.map(statement => statement.text))
        .toEqual(["SELECT 'it\\'s;ok'", 'SELECT 2'])
    }
  })

  it.each([
    ['IOTDB', 'backtick', '`name`', '?'],
    ['CLOUDBERRY', 'postgresql', '"name"', '$2'],
    ['SELECTDB', 'mysql', '`name`', '?'],
    ['KWDB', 'postgresql', '"name"', '$2'],
    ['GOLDENDB', 'mysql', '`name`', '?'],
    ['TDSQL', 'mysql', '`name`', '?'],
    ['POLARDB', 'mysql', '`name`', '?'],
    ['GREATSQL', 'mysql', '`name`', '?'],
    ['QUESTDB', 'postgresql', '"name"', '$2'],
    ['MANTICORE', 'mysql', '`name`', '?'],
    ['TRINO', 'ansi', '"name"', '?'],
    ['SPARK', 'backtick', '`name`', '?'],
  ] as const)('builds %s grid predicates through %s', (dbType, dialect, quoted, placeholder) => {
    const condition = buildGridFilterCondition({
      dialect: dbType,
      columnName: 'name',
      operator: 'like',
      value: 'x',
      parameterIndex: 2,
    })
    expect(condition.dialect).toBe(dialect)
    expect(condition.quotedColumn).toBe(quoted)
    expect(condition.bindings[0].placeholder).toBe(placeholder)
  })

  it.each([
    ['Apache IoTDB', 'sql'],
    ['Apache Cloudberry', 'postgresql'],
    ['SelectDB', 'mysql'],
    ['KWDB', 'postgresql'],
    ['GoldenDB', 'mysql'],
    ['TDSQL', 'mysql'],
    ['PolarDB', 'mysql'],
    ['GreatSQL', 'mysql'],
    ['QuestDB', 'sql'],
    ['Manticore Search', 'sql'],
    ['Trino', 'trino'],
    ['Apache Spark', 'spark'],
  ] as const)('uses %s formatter language for %s', (dbType, language) => {
    expect(sqlLanguageForDbType(dbType)).toBe(language)
  })
})
