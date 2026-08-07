'use strict'

const path = require('path')

function resolveConfiguredDirectory(value) {
  if (typeof value !== 'string' || !value.trim()) return null
  return path.resolve(value.trim())
}

function resolveRuntimePaths({ env = process.env, homeDir }) {
  const privateRoot = resolveConfiguredDirectory(env.MAGIC_DB_PRIVATE_ROOT)
  const privateRuntimeDir = privateRoot ? path.join(privateRoot, 'runtime') : null
  const defaultUserDataDir = path.join(homeDir, '.magic-sql-ai')
  const userDataDir = resolveConfiguredDirectory(env.MAGIC_SQL_AI_HOME)
    || (privateRuntimeDir && path.join(privateRuntimeDir, 'electron-home'))
    || defaultUserDataDir
  const backendWorkDir = path.join(userDataDir, 'backend')

  return {
    userDataDir,
    backendWorkDir,
    dataDir: resolveConfiguredDirectory(env.MAGIC_SQL_AI_DATA_DIR)
      || (privateRuntimeDir && path.join(privateRuntimeDir, 'server-data'))
      || path.join(backendWorkDir, 'data'),
    logDir: resolveConfiguredDirectory(env.MAGIC_SQL_AI_LOG_DIR)
      || (privateRuntimeDir && path.join(privateRuntimeDir, 'logs'))
      || path.join(userDataDir, 'logs'),
    backupDir: resolveConfiguredDirectory(env.MAGIC_SQL_AI_BACKUP_DIR)
      || (privateRuntimeDir && path.join(privateRuntimeDir, 'backups'))
      || path.join(backendWorkDir, 'backups'),
    exportDir: resolveConfiguredDirectory(env.MAGIC_SQL_AI_EXPORT_DIR)
      || (privateRuntimeDir && path.join(privateRuntimeDir, 'exports'))
      || path.join(backendWorkDir, 'data', 'exports'),
    driverDir: resolveConfiguredDirectory(env.MAGIC_SQL_AI_DRIVER_DIR)
      || (privateRuntimeDir && path.join(privateRuntimeDir, 'drivers'))
      || path.join(backendWorkDir, 'drivers'),
  }
}

function buildBackendDirectoryEnv(runtimePaths) {
  return {
    MAGIC_SQL_AI_HOME: runtimePaths.userDataDir,
    MAGIC_SQL_AI_DATA_DIR: runtimePaths.dataDir,
    MAGIC_SQL_AI_LOG_DIR: runtimePaths.logDir,
    MAGIC_SQL_AI_BACKUP_DIR: runtimePaths.backupDir,
    MAGIC_SQL_AI_EXPORT_DIR: runtimePaths.exportDir,
    MAGIC_SQL_AI_DRIVER_DIR: runtimePaths.driverDir,
  }
}

module.exports = {
  resolveRuntimePaths,
  buildBackendDirectoryEnv,
}
