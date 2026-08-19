import type { SqlIdentifierPart, SqlSemanticDialectId, TextSpan } from './types'

export interface SqlDialectAdapter {
  id: SqlSemanticDialectId
  identifierQuotes: ReadonlyArray<readonly [string, string]>
  foldUnquotedIdentifier(value: string): string
  normalizeIdentifier(value: string, quoted: boolean): string
  quoteIdentifier(value: string): string
  unquoteIdentifier(value: string): { value: string; quoted: boolean; closed: boolean }
}

const MYSQL_FAMILY = new Set([
  'mysql', 'mariadb', 'tidb', 'oceanbase', 'doris', 'starrocks', 'gbase', 'gbase8a',
  'selectdb', 'goldendb', 'tdsql', 'polardb', 'greatsql', 'singlestore',
])
const POSTGRESQL_FAMILY = new Set([
  'postgresql', 'postgres', 'opengauss', 'gaussdb', 'kingbase', 'kingbase_es',
  'greenplum', 'cockroachdb', 'redshift', 'sundb', 'cloudberry', 'apache_cloudberry', 'kwdb',
  'yugabytedb', 'alloydb', 'highgo', 'vastbase',
])
const BACKTICK_IDENTIFIER_TYPES = new Set([
  ...MYSQL_FAMILY,
  'iotdb', 'apache_iotdb', 'manticore', 'manticore_search', 'spark', 'apache_spark',
])

function normalizeDialectName(value?: string): string {
  return (value || 'generic').trim().toLowerCase().replace(/[\s-]+/g, '_')
}

function normalizedDialect(value?: string): SqlSemanticDialectId {
  const normalized = normalizeDialectName(value)
  if (MYSQL_FAMILY.has(normalized)) return 'mysql'
  if (POSTGRESQL_FAMILY.has(normalized)) return 'postgresql'
  return normalized === 'mysql' || normalized === 'postgresql' ? normalized : 'generic'
}

function unquoteWithPairs(
  input: string,
  pairs: ReadonlyArray<readonly [string, string]>,
): { value: string; quoted: boolean; closed: boolean } {
  for (const [open, close] of pairs) {
    if (!input.startsWith(open)) continue
    const closed = input.length >= open.length + close.length && input.endsWith(close)
    const contentEnd = closed ? input.length - close.length : input.length
    const content = input.slice(open.length, contentEnd)
    return {
      value: content.split(close + close).join(close),
      quoted: true,
      closed,
    }
  }
  return { value: input, quoted: false, closed: true }
}

export function createSqlDialectAdapter(dialect?: string): SqlDialectAdapter {
  const normalized = normalizeDialectName(dialect)
  const id = normalizedDialect(normalized)
  const usesBackticks = BACKTICK_IDENTIFIER_TYPES.has(normalized)
  const identifierQuotes: ReadonlyArray<readonly [string, string]> = usesBackticks
    ? [['`', '`'], ['"', '"']]
    : [['"', '"']]
  const primaryQuote = usesBackticks ? '`' : '"'

  return {
    id,
    identifierQuotes,
    foldUnquotedIdentifier(value) {
      return id === 'postgresql' ? value.toLowerCase() : value.toLowerCase()
    },
    normalizeIdentifier(value, quoted) {
      return quoted ? value : this.foldUnquotedIdentifier(value)
    },
    quoteIdentifier(value) {
      return primaryQuote + value.split(primaryQuote).join(primaryQuote + primaryQuote) + primaryQuote
    },
    unquoteIdentifier(value) {
      return unquoteWithPairs(value, identifierQuotes)
    },
  }
}

export function identifierPartFromText(
  text: string,
  span: TextSpan,
  adapter: SqlDialectAdapter,
): SqlIdentifierPart {
  const unquoted = adapter.unquoteIdentifier(text)
  return {
    text,
    name: unquoted.value,
    normalized: adapter.normalizeIdentifier(unquoted.value, unquoted.quoted),
    quoted: unquoted.quoted,
    span,
  }
}
