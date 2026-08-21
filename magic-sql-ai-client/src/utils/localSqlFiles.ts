import { storageGet, storageSet } from './storage'

export const LOCAL_SQL_ROOTS_STORAGE_KEY = 'workbench.localSqlRoots'
export const LOCAL_SQL_PREVIEW_MAX_BYTES = 20 * 1024
export const LOCAL_SQL_OPEN_MAX_BYTES = 64 * 1024 * 1024

export interface LocalSqlEntry {
  name: string
  relativePath: string
  kind: 'directory' | 'file'
  children?: LocalSqlEntry[]
  size?: number
  mtimeMs?: number
}

export interface LocalSqlRoot {
  rootPath: string
  name: string
  entries: LocalSqlEntry[]
  loading?: boolean
  error?: string
}

export interface LocalSqlReadResult {
  success: boolean
  content?: string
  size?: number
  mtimeMs?: number
  truncated?: boolean
  error?: string
  unsupported?: boolean
}

export interface LocalSqlWriteResult {
  success: boolean
  size?: number
  mtimeMs?: number
  error?: string
  unsupported?: boolean
}

export interface LocalSqlDirectoryResult {
  success: boolean
  canceled?: boolean
  rootPath?: string | null
  name?: string
  error?: string
  unsupported?: boolean
}

interface LocalSqlElectronApi {
  selectSqlDirectory?: () => Promise<LocalSqlDirectoryResult>
  scanSqlDirectory?: (rootPath: string) => Promise<{ success: boolean; tree?: LocalSqlEntry[]; error?: string }>
  readSqlFile?: (rootPath: string, relativePath: string, maxBytes: number) => Promise<LocalSqlReadResult>
  writeSqlFile?: (rootPath: string, relativePath: string, content: string) => Promise<LocalSqlWriteResult>
}

function electronApi(): LocalSqlElectronApi | null {
  if (typeof window === 'undefined') return null
  return (window as unknown as { electronAPI?: LocalSqlElectronApi }).electronAPI ?? null
}

function unsupported<T extends object>(): T & { success: false; unsupported: true; error: string } {
  return {
    success: false,
    unsupported: true,
    error: 'unsupported: local SQL directories require the Electron desktop app',
  } as T & { success: false; unsupported: true; error: string }
}

export function isLocalSqlFilesSupported(): boolean {
  const api = electronApi()
  return Boolean(
    api?.selectSqlDirectory &&
    api.scanSqlDirectory &&
    api.readSqlFile &&
    api.writeSqlFile
  )
}

export function loadLocalSqlRoots(): LocalSqlRoot[] {
  const stored = storageGet<Array<{ rootPath?: unknown; name?: unknown }>>(LOCAL_SQL_ROOTS_STORAGE_KEY)
  if (!Array.isArray(stored)) return []
  const seen = new Set<string>()
  return stored.flatMap(item => {
    const rootPath = typeof item?.rootPath === 'string' ? item.rootPath.trim() : ''
    if (!rootPath || seen.has(rootPath)) return []
    seen.add(rootPath)
    return [{
      rootPath,
      name: typeof item.name === 'string' && item.name.trim() ? item.name.trim() : rootPath,
      entries: [],
    }]
  })
}

export function persistLocalSqlRoots(roots: LocalSqlRoot[]): boolean {
  return storageSet(
    LOCAL_SQL_ROOTS_STORAGE_KEY,
    roots.map(({ rootPath, name }) => ({ rootPath, name })),
    { silent: true }
  )
}

export async function selectLocalSqlDirectory(): Promise<LocalSqlDirectoryResult> {
  const api = electronApi()
  if (!api?.selectSqlDirectory) return unsupported<LocalSqlDirectoryResult>()
  try {
    return await api.selectSqlDirectory()
  } catch (error) {
    return { success: false, error: errorMessage(error) }
  }
}

export async function scanLocalSqlRoot(rootPath: string, name?: string): Promise<LocalSqlRoot> {
  const root: LocalSqlRoot = { rootPath, name: name || rootPath, entries: [] }
  const api = electronApi()
  if (!api?.scanSqlDirectory) {
    root.error = unsupported<object>().error
    return root
  }
  try {
    const result = await api.scanSqlDirectory(rootPath)
    if (!result.success) {
      root.error = result.error || 'Failed to scan SQL directory'
      return root
    }
    root.entries = Array.isArray(result.tree) ? result.tree : []
    return root
  } catch (error) {
    root.error = errorMessage(error)
    return root
  }
}

export async function restoreLocalSqlRoots(): Promise<LocalSqlRoot[]> {
  return Promise.all(loadLocalSqlRoots().map(root => scanLocalSqlRoot(root.rootPath, root.name)))
}

export async function readLocalSqlPreview(rootPath: string, relativePath: string): Promise<LocalSqlReadResult> {
  return readLocalSqlFile(rootPath, relativePath, LOCAL_SQL_PREVIEW_MAX_BYTES)
}

export async function readLocalSqlForOpen(rootPath: string, relativePath: string): Promise<LocalSqlReadResult> {
  return readLocalSqlFile(rootPath, relativePath, LOCAL_SQL_OPEN_MAX_BYTES)
}

async function readLocalSqlFile(rootPath: string, relativePath: string, maxBytes: number): Promise<LocalSqlReadResult> {
  const api = electronApi()
  if (!api?.readSqlFile) return unsupported<LocalSqlReadResult>()
  try {
    return await api.readSqlFile(rootPath, relativePath, maxBytes)
  } catch (error) {
    return { success: false, error: errorMessage(error) }
  }
}

export async function writeLocalSqlFile(
  rootPath: string,
  relativePath: string,
  content: string
): Promise<LocalSqlWriteResult> {
  const api = electronApi()
  if (!api?.writeSqlFile) return unsupported<LocalSqlWriteResult>()
  try {
    return await api.writeSqlFile(rootPath, relativePath, content)
  } catch (error) {
    return { success: false, error: errorMessage(error) }
  }
}

export function formatFileSize(bytes?: number): string {
  if (!Number.isFinite(bytes) || Number(bytes) < 0) return '—'
  const value = Number(bytes)
  if (value < 1024) return `${value} B`
  if (value < 1024 * 1024) return `${formatUnit(value / 1024)} KB`
  if (value < 1024 * 1024 * 1024) return `${formatUnit(value / (1024 * 1024))} MB`
  return `${formatUnit(value / (1024 * 1024 * 1024))} GB`
}

function formatUnit(value: number): string {
  return value >= 10 ? value.toFixed(0) : value.toFixed(1).replace(/\.0$/, '')
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
