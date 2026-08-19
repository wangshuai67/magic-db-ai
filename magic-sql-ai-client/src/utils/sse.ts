import { resolveApiBaseUrl } from './request'

/**
 * Build a full SSE URL by reusing the same base-URL resolution as the axios
 * instance (request.ts).  This avoids duplicating the Electron / backendPort
 * logic.  Query parameters with `undefined` values are dropped; all keys and
 * values are percent-encoded.
 */
export function buildSseUrl(
  path: string,
  params: Record<string, string | number | undefined>
): string {
  const base = resolveApiBaseUrl()
  const normalizedPath = path.startsWith('/') ? path : `/${path}`
  const parts: string[] = []
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null) continue
    parts.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`)
  }
  const query = parts.length > 0 ? `?${parts.join('&')}` : ''
  return `${base}${normalizedPath}${query}`
}

/**
 * Create a native EventSource pointing at the given backend SSE path.
 * Reuses resolveApiBaseUrl so Electron (?backendPort= / file:) and browser
 * environments behave identically to the axios wrapper.
 */
export function createSse(
  path: string,
  params: Record<string, string | number | undefined>
): EventSource {
  return new EventSource(buildSseUrl(path, params))
}
