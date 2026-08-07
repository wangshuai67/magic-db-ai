import request from '../utils/request'

/**
 * Fetches the complete server-owned database capability manifest.
 *
 * The payload intentionally stays unknown here: callers must normalize it with
 * databaseCapabilities.ts so a malformed or newer server response cannot open
 * unsupported UI features by accident.
 */
export function getDatabaseCapabilities(): Promise<unknown> {
  return request.get<unknown>('/db-types/capabilities')
}

/** Fetches one capability record. The response still requires fail-closed normalization. */
export function getDatabaseCapability(dbType: string): Promise<unknown> {
  const normalizedType = dbType.trim()
  if (!normalizedType) {
    return Promise.reject(new Error('Database type is required.'))
  }
  return request.get<unknown>(`/db-types/capabilities/${encodeURIComponent(normalizedType)}`)
}
