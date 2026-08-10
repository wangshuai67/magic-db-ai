import { describe, expect, it } from 'vitest'
// @ts-expect-error CommonJS module has no declaration file
import { buildBackendDirectoryEnv, resolveRuntimePaths } from '../../electron/runtimePaths.cjs'
import path from 'node:path'

describe('Electron runtime directory resolution', () => {
  const homeDir = path.join(process.cwd(), '.runtime-path-test-home')
  const privateRoot = path.join(process.cwd(), '.runtime-path-test-private')

  it('uses private runtime directory layout when only MAGIC_DB_PRIVATE_ROOT is set', () => {
    const paths = resolveRuntimePaths({
      env: { MAGIC_DB_PRIVATE_ROOT: privateRoot },
      homeDir,
    })

    expect(paths.userDataDir).toBe(path.join(privateRoot, 'runtime', 'electron-home'))
    expect(paths.backendWorkDir).toBe(path.join(privateRoot, 'runtime', 'electron-home', 'backend'))
    expect(paths.dataDir).toBe(path.join(privateRoot, 'runtime', 'server-data'))
    expect(paths.logDir).toBe(path.join(privateRoot, 'runtime', 'logs'))
    expect(paths.backupDir).toBe(path.join(privateRoot, 'runtime', 'backups'))
    expect(paths.exportDir).toBe(path.join(privateRoot, 'runtime', 'exports'))
    expect(paths.driverDir).toBe(path.join(privateRoot, 'runtime', 'drivers'))
  })

  it('gives every dedicated variable precedence over the private root', () => {
    const env = {
      MAGIC_DB_PRIVATE_ROOT: privateRoot,
      MAGIC_SQL_AI_HOME: path.join(process.cwd(), '.explicit-home'),
      MAGIC_SQL_AI_DATA_DIR: path.join(process.cwd(), '.explicit-data'),
      MAGIC_SQL_AI_LOG_DIR: path.join(process.cwd(), '.explicit-logs'),
      MAGIC_SQL_AI_BACKUP_DIR: path.join(process.cwd(), '.explicit-backups'),
      MAGIC_SQL_AI_EXPORT_DIR: path.join(process.cwd(), '.explicit-exports'),
      MAGIC_SQL_AI_DRIVER_DIR: path.join(process.cwd(), '.explicit-drivers'),
    }

    const paths = resolveRuntimePaths({ env, homeDir })

    expect(paths.userDataDir).toBe(path.resolve(env.MAGIC_SQL_AI_HOME))
    expect(paths.dataDir).toBe(path.resolve(env.MAGIC_SQL_AI_DATA_DIR))
    expect(paths.logDir).toBe(path.resolve(env.MAGIC_SQL_AI_LOG_DIR))
    expect(paths.backupDir).toBe(path.resolve(env.MAGIC_SQL_AI_BACKUP_DIR))
    expect(paths.exportDir).toBe(path.resolve(env.MAGIC_SQL_AI_EXPORT_DIR))
    expect(paths.driverDir).toBe(path.resolve(env.MAGIC_SQL_AI_DRIVER_DIR))
  })

  it('keeps ordinary-user defaults outside the source tree', () => {
    const paths = resolveRuntimePaths({ env: {}, homeDir })

    expect(paths.userDataDir).toBe(path.join(homeDir, '.magic-sql-ai'))
    expect(paths.backendWorkDir).toBe(path.join(homeDir, '.magic-sql-ai', 'backend'))
    expect(paths.dataDir).toBe(path.join(paths.backendWorkDir, 'data'))
    expect(paths.backupDir).toBe(path.join(paths.backendWorkDir, 'backups'))
    expect(paths.exportDir).toBe(path.join(paths.backendWorkDir, 'data', 'exports'))
    expect(paths.logDir).toBe(path.join(paths.userDataDir, 'logs'))
    expect(paths.dataDir).not.toContain('magic-sql-ai-server')
  })

  it('passes resolved directories to the spawned backend', () => {
    const paths = resolveRuntimePaths({ env: { MAGIC_DB_PRIVATE_ROOT: privateRoot }, homeDir })

    expect(buildBackendDirectoryEnv(paths)).toEqual({
      MAGIC_SQL_AI_HOME: paths.userDataDir,
      MAGIC_SQL_AI_DATA_DIR: paths.dataDir,
      MAGIC_SQL_AI_LOG_DIR: paths.logDir,
      MAGIC_SQL_AI_BACKUP_DIR: paths.backupDir,
      MAGIC_SQL_AI_EXPORT_DIR: paths.exportDir,
      MAGIC_SQL_AI_DRIVER_DIR: paths.driverDir,
    })
  })
})
