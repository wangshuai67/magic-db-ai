import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  LOCAL_SQL_OPEN_MAX_BYTES,
  LOCAL_SQL_PREVIEW_MAX_BYTES,
  LOCAL_SQL_ROOTS_STORAGE_KEY,
  formatFileSize,
  isLocalSqlFilesSupported,
  loadLocalSqlRoots,
  persistLocalSqlRoots,
  readLocalSqlForOpen,
  readLocalSqlPreview,
  restoreLocalSqlRoots,
  scanLocalSqlRoot,
  selectLocalSqlDirectory,
  writeLocalSqlFile,
} from '../localSqlFiles'

function stubElectronApi(api: Record<string, unknown>) {
  Object.defineProperty(window, 'electronAPI', { configurable: true, value: api })
}

describe('localSqlFiles', () => {
  beforeEach(() => localStorage.clear())
  afterEach(() => {
    delete (window as unknown as { electronAPI?: unknown }).electronAPI
    vi.restoreAllMocks()
  })

  it('reports explicit unsupported results in a normal Web runtime', async () => {
    expect(isLocalSqlFilesSupported()).toBe(false)
    await expect(selectLocalSqlDirectory()).resolves.toMatchObject({ success: false, unsupported: true })
    await expect(readLocalSqlPreview('C:/sql', 'a.sql')).resolves.toMatchObject({
      success: false,
      unsupported: true,
      error: expect.stringContaining('unsupported'),
    })
    await expect(writeLocalSqlFile('C:/sql', 'a.sql', 'select 1')).resolves.toMatchObject({
      success: false,
      unsupported: true,
    })
  })

  it('passes exact preview and full-open limits to Electron', async () => {
    const readSqlFile = vi.fn().mockResolvedValue({ success: true, content: 'select 1', truncated: false })
    stubElectronApi({
      selectSqlDirectory: vi.fn(),
      scanSqlDirectory: vi.fn(),
      readSqlFile,
      writeSqlFile: vi.fn(),
    })

    expect(isLocalSqlFilesSupported()).toBe(true)
    await readLocalSqlPreview('C:/sql', 'reports/a.sql')
    await readLocalSqlForOpen('C:/sql', 'reports/a.sql')

    expect(readSqlFile).toHaveBeenNthCalledWith(1, 'C:/sql', 'reports/a.sql', LOCAL_SQL_PREVIEW_MAX_BYTES)
    expect(readSqlFile).toHaveBeenNthCalledWith(2, 'C:/sql', 'reports/a.sql', LOCAL_SQL_OPEN_MAX_BYTES)
    expect(LOCAL_SQL_PREVIEW_MAX_BYTES).toBe(20 * 1024)
    expect(LOCAL_SQL_OPEN_MAX_BYTES).toBe(64 * 1024 * 1024)
  })

  it('wraps select, scan, and write success responses without inventing data', async () => {
    const tree = [{ name: 'a.sql', relativePath: 'a.sql', kind: 'file' as const, size: 12, mtimeMs: 10 }]
    stubElectronApi({
      selectSqlDirectory: vi.fn().mockResolvedValue({ success: true, canceled: false, rootPath: 'C:/sql', name: 'sql' }),
      scanSqlDirectory: vi.fn().mockResolvedValue({ success: true, tree }),
      readSqlFile: vi.fn(),
      writeSqlFile: vi.fn().mockResolvedValue({ success: true, size: 20, mtimeMs: 30 }),
    })

    await expect(selectLocalSqlDirectory()).resolves.toMatchObject({ rootPath: 'C:/sql', name: 'sql' })
    await expect(scanLocalSqlRoot('C:/sql', 'sql')).resolves.toEqual({ rootPath: 'C:/sql', name: 'sql', entries: tree })
    await expect(writeLocalSqlFile('C:/sql', 'a.sql', 'select 2')).resolves.toEqual({ success: true, size: 20, mtimeMs: 30 })
  })

  it('persists multiple roots and keeps a failed root during restore', async () => {
    persistLocalSqlRoots([
      { rootPath: 'C:/sql-one', name: 'one', entries: [] },
      { rootPath: 'D:/sql-two', name: 'two', entries: [] },
    ])
    expect(JSON.parse(localStorage.getItem(LOCAL_SQL_ROOTS_STORAGE_KEY)!)).toEqual([
      { rootPath: 'C:/sql-one', name: 'one' },
      { rootPath: 'D:/sql-two', name: 'two' },
    ])
    expect(loadLocalSqlRoots()).toHaveLength(2)

    const scanSqlDirectory = vi.fn()
      .mockResolvedValueOnce({ success: false, error: 'directory missing' })
      .mockResolvedValueOnce({ success: true, tree: [] })
    stubElectronApi({ scanSqlDirectory })

    const roots = await restoreLocalSqlRoots()
    expect(roots).toEqual([
      { rootPath: 'C:/sql-one', name: 'one', entries: [], error: 'directory missing' },
      { rootPath: 'D:/sql-two', name: 'two', entries: [] },
    ])
  })

  it('formats file sizes for secondary metadata', () => {
    expect(formatFileSize(undefined)).toBe('—')
    expect(formatFileSize(0)).toBe('0 B')
    expect(formatFileSize(1023)).toBe('1023 B')
    expect(formatFileSize(1536)).toBe('1.5 KB')
    expect(formatFileSize(2 * 1024 * 1024)).toBe('2 MB')
    expect(formatFileSize(1.5 * 1024 * 1024 * 1024)).toBe('1.5 GB')
  })
})
