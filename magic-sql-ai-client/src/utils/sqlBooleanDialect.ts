const POSTGRES_FAMILY = new Set([
  'POSTGRESQL', 'POSTGRES', 'PGSQL', 'GREENPLUM', 'OPENGAUSS', 'GAUSSDB',
  'KINGBASE', 'KINGBASEES', 'COCKROACHDB', 'REDSHIFT', 'TIMESCALEDB', 'EDB',
  'NEON', 'SUPABASE', 'AURORAPOSTGRESQL',
])

export function normalizeDatabaseType(dbType?: string | null): string {
  return (dbType || '').toUpperCase().replace(/[\s_-]/g, '')
}

export function isPostgresDialect(dbType?: string | null): boolean {
  return POSTGRES_FAMILY.has(normalizeDatabaseType(dbType))
}

/** PostgreSQL-family boolean keyword; other dialects keep their caller-specific legacy fallback. */
export function postgresBooleanLiteral(value: boolean, dbType?: string | null): 'TRUE' | 'FALSE' | undefined {
  if (!isPostgresDialect(dbType)) return undefined
  return value ? 'TRUE' : 'FALSE'
}

/** Keep PostgreSQL BOOL/BOOLEAN as JS boolean; legacy BOOL/TINYINT paths remain numeric. */
export function parseBooleanCellValue(
  newValue: unknown,
  oldValue: unknown,
  dataType: string,
  dbType?: string | null,
): unknown {
  const normalized = String(newValue).toLowerCase().trim()
  let value: boolean
  if (normalized === 'true' || normalized === '1') value = true
  else if (normalized === 'false' || normalized === '0' || normalized === '' || normalized === 'null') value = false
  else return oldValue

  const type = dataType.toUpperCase().trim()
  return isPostgresDialect(dbType) && (type === 'BOOL' || type === 'BOOLEAN') ? value : (value ? 1 : 0)
}
