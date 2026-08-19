import { afterEach, describe, expect, it } from 'vitest'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

// @ts-expect-error CommonJS module has no declaration file
import { resolveDataSourceSecret } from '../../electron/datasourceSecret.cjs'
// @ts-expect-error CommonJS module has no declaration file
import { resolveRuntimePaths } from '../../electron/runtimePaths.cjs'

const tempDirs: string[] = []

function makeRuntime() {
  const root = mkdtempSync(path.join(tmpdir(), 'magicdb-datasource-secret-'))
  tempDirs.push(root)
  return {
    userDataDir: path.join(root, 'user-data'),
    dataDir: path.join(root, 'server-data'),
  }
}

afterEach(() => {
  while (tempDirs.length) rmSync(tempDirs.pop()!, { recursive: true, force: true })
})

describe('Electron data source secret persistence', () => {
  it('generates a random secret once and reuses the private runtime file', () => {
    const runtime = makeRuntime()
    const generated = resolveDataSourceSecret({
      env: {},
      ...runtime,
      randomBytes: () => Buffer.alloc(32, 7),
    })
    const reused = resolveDataSourceSecret({ env: {}, ...runtime })

    expect(generated.source).toBe('generated')
    expect(generated.secret).toHaveLength(43)
    expect(reused.secret).toBe(generated.secret)
    expect(reused.source).toBe('file')
    expect(readFileSync(generated.secretFile, 'utf8').trim()).toBe(generated.secret)
    expect(generated.secretFile).toBe(path.join(runtime.userDataDir, 'runtime', 'datasource-secret'))
  })

  it('persists under private userData runtime when private development root is configured', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'magicdb-private-root-'))
    tempDirs.push(root)
    const runtimePaths = resolveRuntimePaths({
      env: { MAGIC_DB_PRIVATE_ROOT: root },
      homeDir: path.join(root, 'unused-home'),
    })

    const resolved = resolveDataSourceSecret({
      env: {},
      userDataDir: runtimePaths.userDataDir,
      dataDir: runtimePaths.dataDir,
      randomBytes: () => Buffer.alloc(32, 9),
    })

    expect(resolved.secretFile).toBe(
      path.join(root, 'runtime', 'electron-home', 'runtime', 'datasource-secret'),
    )
    expect(readFileSync(resolved.secretFile, 'utf8').trim()).toBe(resolved.secret)
  })

  it('does not invent a new key over an existing metadata database', () => {
    const runtime = makeRuntime()
    mkdirSync(runtime.dataDir, { recursive: true })
    writeFileSync(path.join(runtime.dataDir, 'magic-sql-ai.mv.db'), 'existing database fixture')

    let failure: Error & { code?: string } | undefined
    try {
      resolveDataSourceSecret({ env: {}, ...runtime })
    } catch (error) {
      failure = error as Error & { code?: string }
    }

    expect(failure).toEqual(expect.objectContaining({ code: 'DATASOURCE_SECRET_MIGRATION_REQUIRED' }))
    expect(failure?.message).toContain('existing local metadata database')
    expect(failure?.message).toContain('no persisted Electron data source secret')
    expect(failure?.message).not.toContain('encrypted data source passwords')
  })

  it('persists an explicitly supplied existing key for one-time migration', () => {
    const runtime = makeRuntime()
    mkdirSync(runtime.dataDir, { recursive: true })
    writeFileSync(path.join(runtime.dataDir, 'magic-sql-ai.mv.db'), 'existing database fixture')

    const migrated = resolveDataSourceSecret({
      env: { MAGIC_SQL_AI_DATASOURCE_SECRET: 'example-existing-private-secret' },
      ...runtime,
    })
    const reused = resolveDataSourceSecret({ env: {}, ...runtime })

    expect(migrated.source).toBe('environment-migrated')
    expect(reused.secret).toBe(migrated.secret)
  })

  it('rejects an environment key that differs from the persisted key', () => {
    const runtime = makeRuntime()
    resolveDataSourceSecret({
      env: { MAGIC_SQL_AI_DATASOURCE_SECRET: 'example-first-private-secret' },
      ...runtime,
    })

    expect(() => resolveDataSourceSecret({
      env: { MAGIC_SQL_AI_DATASOURCE_SECRET: 'example-different-private-secret' },
      ...runtime,
    })).toThrowError(expect.objectContaining({ code: 'DATASOURCE_SECRET_MISMATCH' }))
  })
})
