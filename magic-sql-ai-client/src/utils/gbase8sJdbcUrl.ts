const SERVER_NAME_KEYS = new Set(['INFORMIXSERVER', 'GBASEDBTSERVER'])

export function normalizeGBase8sParams(rawParams: string): string {
  let raw = rawParams.trim()
  if (raw && !raw.includes('=')) raw = `INFORMIXSERVER=${raw}`

  const params = raw
    .replace(/&/g, ';')
    .split(';')
    .map(item => item.trim())
    .filter(Boolean)

  const hasServerName = params.some(item => {
    const separator = item.indexOf('=')
    const key = (separator >= 0 ? item.slice(0, separator) : item).trim().toUpperCase()
    return SERVER_NAME_KEYS.has(key)
  })
  if (!hasServerName) params.unshift('INFORMIXSERVER=myserver')

  return `${params.join(';')};`
}

export function buildGBase8sJdbcUrl(
  host: string,
  port: number,
  database: string,
  rawParams: string
): string {
  const base = `jdbc:gbasedbt-sqli://${host}:${port}`
  const db = database.trim()
  if (!db) return base
  return `${base}/${db}:${normalizeGBase8sParams(rawParams)}`
}
