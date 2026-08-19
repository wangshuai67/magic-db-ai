import { afterEach, describe, expect, it } from 'vitest'
import {
  constants,
  copyFileSync,
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

// @ts-expect-error CommonJS module has no declaration file
import { assertPathInside, backupAndResetDataSource, planDataSourceRecovery } from '../../electron/datasourceRecovery.cjs'

const tempDirs: string[] = []
const fixedNow = () => new Date('2026-08-12T08:30:45.123Z')

function makeRuntime() {
  const root = mkdtempSync(path.join(tmpdir(), 'magicdb-datasource-recovery-'))
  tempDirs.push(root)
  const dataDir = path.join(root, 'server-data')
  const userDataDir = path.join(root, 'user-data')
  mkdirSync(dataDir, { recursive: true })
  return { root, dataDir, userDataDir }
}

function put(directory: string, fileName: string, content = fileName) {
  const target = path.join(directory, fileName)
  mkdirSync(path.dirname(target), { recursive: true })
  writeFileSync(target, content)
  return target
}

afterEach(() => {
  while (tempDirs.length) rmSync(tempDirs.pop()!, { recursive: true, force: true })
})

describe('Electron data source metadata recovery', () => {
  it('moves only whitelisted H2 metadata and companion files into a timestamped backup', () => {
    const runtime = makeRuntime()
    for (const fileName of [
      'magic-sql-ai.mv.db',
      'magic-sql-ai.lock.db',
      'magic-sql-ai.trace.db',
      'magic-sql-ai.temp.db',
      '.schema-init-v2.done',
    ]) put(runtime.dataDir, fileName)
    put(runtime.dataDir, '.schema-init-v1.done')
    put(runtime.dataDir, '.unrelated-marker')
    put(runtime.dataDir, 'unrelated.mv.db')
    put(runtime.dataDir, 'exports/report.csv')
    let nowCalls = 0
    const now = () => {
      nowCalls += 1
      return fixedNow()
    }

    const result = backupAndResetDataSource({ ...runtime, now })
    expect(nowCalls).toBe(1)

    expect(result.movedFiles).toEqual([
      'magic-sql-ai.mv.db',
      'magic-sql-ai.lock.db',
      'magic-sql-ai.trace.db',
      'magic-sql-ai.temp.db',
      '.schema-init-v2.done',
    ])
    expect(result.backupDir).toBe(path.join(
      runtime.userDataDir,
      'recovery-backups',
      'datasource-reset-2026-08-12_08-30-45-123',
    ))
    for (const fileName of result.movedFiles) {
      expect(existsSync(path.join(runtime.dataDir, fileName))).toBe(false)
      expect(readFileSync(path.join(result.backupDir, fileName), 'utf8')).toBe(fileName)
    }
    expect(readFileSync(path.join(runtime.dataDir, '.schema-init-v1.done'), 'utf8')).toBe('.schema-init-v1.done')
    expect(readFileSync(path.join(runtime.dataDir, '.unrelated-marker'), 'utf8')).toBe('.unrelated-marker')
    expect(readFileSync(path.join(runtime.dataDir, 'unrelated.mv.db'), 'utf8')).toBe('unrelated.mv.db')
    expect(readFileSync(path.join(runtime.dataDir, 'exports/report.csv'), 'utf8')).toBe('exports/report.csv')

    const manifest = JSON.parse(readFileSync(result.manifestPath, 'utf8'))
    expect(manifest.createdAt).toBe('2026-08-12T08:30:45.123Z')
    expect(manifest.files).toEqual(result.movedFiles)
    expect(JSON.stringify(manifest)).not.toMatch(/secret/i)
  })

  it('supports the legacy h2 database filename without moving similarly named files', () => {
    const runtime = makeRuntime()
    put(runtime.dataDir, 'magic-sql-ai.h2.db', 'legacy')
    put(runtime.dataDir, 'magic-sql-ai-extra.lock.db', 'keep')

    const result = backupAndResetDataSource({ ...runtime, now: fixedNow })

    expect(result.movedFiles).toEqual(['magic-sql-ai.h2.db'])
    expect(readFileSync(path.join(result.backupDir, 'magic-sql-ai.h2.db'), 'utf8')).toBe('legacy')
    expect(readFileSync(path.join(runtime.dataDir, 'magic-sql-ai-extra.lock.db'), 'utf8')).toBe('keep')
  })

  it('rejects an empty recovery instead of creating a backup directory', () => {
    const runtime = makeRuntime()
    put(runtime.dataDir, 'exports/report.csv')

    expect(() => backupAndResetDataSource({ ...runtime, now: fixedNow })).toThrowError(
      expect.objectContaining({ code: 'DATASOURCE_RECOVERY_NOTHING_TO_BACK_UP' }),
    )
    expect(existsSync(path.join(runtime.userDataDir, 'recovery-backups'))).toBe(false)
  })

  it('rejects non-absolute directories and paths outside the normalized boundary', () => {
    expect(() => planDataSourceRecovery({
      dataDir: 'relative-data',
      userDataDir: path.resolve(tmpdir(), 'user-data'),
      now: fixedNow,
    })).toThrowError(expect.objectContaining({ code: 'DATASOURCE_RECOVERY_INVALID_PATH' }))

    const root = path.resolve(tmpdir(), 'recovery-root')
    expect(() => assertPathInside(root, path.resolve(root, '..', 'outside.db'))).toThrowError(
      expect.objectContaining({ code: 'DATASOURCE_RECOVERY_PATH_OUTSIDE_BOUNDARY' }),
    )
  })

  it('rolls back already moved files when a later move fails', () => {
    const runtime = makeRuntime()
    put(runtime.dataDir, 'magic-sql-ai.mv.db', 'database')
    put(runtime.dataDir, 'magic-sql-ai.lock.db', 'lock')
    let renameCalls = 0
    const fsImpl = {
      existsSync,
      mkdirSync,
      writeFileSync,
      rmSync,
      renameSync(source: string, destination: string) {
        renameCalls += 1
        if (renameCalls === 2) {
          const error = new Error('injected move failure') as NodeJS.ErrnoException
          error.code = 'EACCES'
          throw error
        }
        renameSync(source, destination)
      },
    }

    expect(() => backupAndResetDataSource({ ...runtime, now: fixedNow, fsImpl })).toThrowError(
      expect.objectContaining({ code: 'DATASOURCE_RECOVERY_FAILED' }),
    )
    expect(readFileSync(path.join(runtime.dataDir, 'magic-sql-ai.mv.db'), 'utf8')).toBe('database')
    expect(readFileSync(path.join(runtime.dataDir, 'magic-sql-ai.lock.db'), 'utf8')).toBe('lock')
    expect(existsSync(path.join(runtime.userDataDir, 'recovery-backups'))).toBe(true)
    expect(readdirSync(path.join(runtime.userDataDir, 'recovery-backups'))).toEqual([])
  })

  it('falls back to exclusive copy, size verification and unlink on EXDEV', () => {
    const runtime = makeRuntime()
    put(runtime.dataDir, 'magic-sql-ai.mv.db', 'cross-volume-database')
    const copyModes: number[] = []
    const fsImpl = {
      existsSync,
      mkdirSync,
      writeFileSync,
      rmSync,
      statSync,
      unlinkSync,
      renameSync() {
        const error = new Error('cross-device link') as NodeJS.ErrnoException
        error.code = 'EXDEV'
        throw error
      },
      copyFileSync(source: string, destination: string, mode: number) {
        copyModes.push(mode)
        copyFileSync(source, destination, mode)
      },
    }

    const result = backupAndResetDataSource({ ...runtime, now: fixedNow, fsImpl })

    expect(copyModes).toEqual([constants.COPYFILE_EXCL])
    expect(existsSync(path.join(runtime.dataDir, 'magic-sql-ai.mv.db'))).toBe(false)
    expect(readFileSync(path.join(result.backupDir, 'magic-sql-ai.mv.db'), 'utf8')).toBe('cross-volume-database')
  })

  it('preserves the source and removes a partial target when cross-volume copy fails', () => {
    const runtime = makeRuntime()
    const source = put(runtime.dataDir, 'magic-sql-ai.mv.db', 'source-remains')
    const fsImpl = {
      existsSync,
      mkdirSync,
      writeFileSync,
      rmSync,
      unlinkSync,
      renameSync() {
        const error = new Error('cross-device link') as NodeJS.ErrnoException
        error.code = 'EXDEV'
        throw error
      },
      copyFileSync(_source: string, destination: string) {
        writeFileSync(destination, 'partial')
        const error = new Error('injected copy failure') as NodeJS.ErrnoException
        error.code = 'EIO'
        throw error
      },
    }

    expect(() => backupAndResetDataSource({ ...runtime, now: fixedNow, fsImpl })).toThrowError(
      expect.objectContaining({ code: 'DATASOURCE_RECOVERY_FAILED' }),
    )
    expect(readFileSync(source, 'utf8')).toBe('source-remains')
    expect(existsSync(path.join(runtime.userDataDir, 'recovery-backups'))).toBe(true)
    expect(readdirSync(path.join(runtime.userDataDir, 'recovery-backups'))).toEqual([])
  })

  it('preserves the source and cleans the copied target when cross-volume source deletion fails', () => {
    const runtime = makeRuntime()
    const source = put(runtime.dataDir, 'magic-sql-ai.mv.db', 'source-remains')
    const fsImpl = {
      existsSync,
      mkdirSync,
      writeFileSync,
      rmSync,
      statSync,
      renameSync() {
        const error = new Error('cross-device link') as NodeJS.ErrnoException
        error.code = 'EXDEV'
        throw error
      },
      copyFileSync,
      unlinkSync(target: string) {
        if (target === source) {
          const error = new Error('injected unlink failure') as NodeJS.ErrnoException
          error.code = 'EACCES'
          throw error
        }
        unlinkSync(target)
      },
    }

    expect(() => backupAndResetDataSource({ ...runtime, now: fixedNow, fsImpl })).toThrowError(
      expect.objectContaining({ code: 'DATASOURCE_RECOVERY_FAILED' }),
    )
    expect(readFileSync(source, 'utf8')).toBe('source-remains')
    expect(existsSync(path.join(runtime.userDataDir, 'recovery-backups'))).toBe(true)
    expect(readdirSync(path.join(runtime.userDataDir, 'recovery-backups'))).toEqual([])
  })

  it('refuses a repeated operation with the same timestamp and preserves the first backup', () => {
    const runtime = makeRuntime()
    put(runtime.dataDir, 'magic-sql-ai.mv.db', 'first')
    const first = backupAndResetDataSource({ ...runtime, now: fixedNow })
    put(runtime.dataDir, 'magic-sql-ai.mv.db', 'second')

    expect(() => backupAndResetDataSource({ ...runtime, now: fixedNow })).toThrowError(
      expect.objectContaining({ code: 'DATASOURCE_RECOVERY_BACKUP_EXISTS' }),
    )
    expect(readFileSync(path.join(first.backupDir, 'magic-sql-ai.mv.db'), 'utf8')).toBe('first')
    expect(readFileSync(path.join(runtime.dataDir, 'magic-sql-ai.mv.db'), 'utf8')).toBe('second')
  })
})
