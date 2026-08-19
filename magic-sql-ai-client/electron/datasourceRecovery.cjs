'use strict'

const fs = require('fs')
const path = require('path')

const DATASOURCE_DATABASE_FILES = ['magic-sql-ai.mv.db', 'magic-sql-ai.h2.db']
const DATASOURCE_COMPANION_FILES = ['magic-sql-ai.lock.db', 'magic-sql-ai.trace.db', 'magic-sql-ai.temp.db']
const DATASOURCE_SCHEMA_FILES = ['.schema-init-v2.done']
const DATASOURCE_RECOVERY_FILES = [
  ...DATASOURCE_DATABASE_FILES,
  ...DATASOURCE_COMPANION_FILES,
  ...DATASOURCE_SCHEMA_FILES,
]
const RECOVERY_MANIFEST_FILE = 'recovery-manifest.json'

function createRecoveryError(code, message, cause) {
  const error = new Error(message)
  error.code = code
  if (cause) error.cause = cause
  return error
}

function normalizeAbsoluteDirectory(directory, label) {
  if (typeof directory !== 'string' || !directory.trim()) {
    throw createRecoveryError('DATASOURCE_RECOVERY_INVALID_PATH', `${label} is required.`)
  }
  if (!path.isAbsolute(directory)) {
    throw createRecoveryError('DATASOURCE_RECOVERY_INVALID_PATH', `${label} must be an absolute path: ${directory}`)
  }
  return path.resolve(directory)
}

function assertPathInside(rootDirectory, candidatePath, label = 'path') {
  const root = path.resolve(rootDirectory)
  const candidate = path.resolve(candidatePath)
  const relative = path.relative(root, candidate)
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) {
    throw createRecoveryError(
      'DATASOURCE_RECOVERY_PATH_OUTSIDE_BOUNDARY',
      `${label} must be a child of ${root}: ${candidate}`,
    )
  }
  return candidate
}

function formatTimestamp(value) {
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) {
    throw createRecoveryError('DATASOURCE_RECOVERY_INVALID_TIMESTAMP', 'Recovery timestamp is invalid.')
  }
  return date.toISOString().replace(/[:.]/g, '-').replace('T', '_').replace('Z', '')
}

function planDataSourceRecovery({
  dataDir,
  userDataDir,
  fsImpl = fs,
  now = () => new Date(),
}) {
  const normalizedDataDir = normalizeAbsoluteDirectory(dataDir, 'dataDir')
  const normalizedUserDataDir = normalizeAbsoluteDirectory(userDataDir, 'userDataDir')
  const nowValue = now()
  const createdAt = nowValue instanceof Date ? new Date(nowValue.getTime()) : new Date(nowValue)
  if (Number.isNaN(createdAt.getTime())) {
    throw createRecoveryError('DATASOURCE_RECOVERY_INVALID_TIMESTAMP', 'Recovery timestamp is invalid.')
  }
  const recoveryRoot = assertPathInside(
    normalizedUserDataDir,
    path.join(normalizedUserDataDir, 'recovery-backups'),
    'recovery root',
  )
  const backupDir = assertPathInside(
    recoveryRoot,
    path.join(recoveryRoot, `datasource-reset-${formatTimestamp(createdAt)}`),
    'recovery backup directory',
  )

  if (fsImpl.existsSync(backupDir)) {
    throw createRecoveryError(
      'DATASOURCE_RECOVERY_BACKUP_EXISTS',
      `Recovery backup directory already exists: ${backupDir}`,
    )
  }

  const files = DATASOURCE_RECOVERY_FILES
    .map((fileName) => ({
      fileName,
      sourcePath: assertPathInside(normalizedDataDir, path.join(normalizedDataDir, fileName), 'data source file'),
      destinationPath: assertPathInside(backupDir, path.join(backupDir, fileName), 'backup file'),
    }))
    .filter(({ sourcePath }) => fsImpl.existsSync(sourcePath))

  if (files.length === 0) {
    throw createRecoveryError(
      'DATASOURCE_RECOVERY_NOTHING_TO_BACK_UP',
      `No supported MagicDB metadata database files were found in ${normalizedDataDir}.`,
    )
  }

  return {
    createdAt: createdAt.toISOString(),
    dataDir: normalizedDataDir,
    userDataDir: normalizedUserDataDir,
    recoveryRoot,
    backupDir,
    manifestPath: assertPathInside(backupDir, path.join(backupDir, RECOVERY_MANIFEST_FILE), 'recovery manifest'),
    files,
  }
}

function relocateFile(sourcePath, destinationPath, fsImpl = fs) {
  if (fsImpl.existsSync(destinationPath)) {
    throw createRecoveryError('DATASOURCE_RECOVERY_DESTINATION_EXISTS', `Recovery destination already exists: ${destinationPath}`)
  }

  try {
    fsImpl.renameSync(sourcePath, destinationPath)
    return { method: 'rename' }
  } catch (error) {
    if (error?.code !== 'EXDEV') throw error
  }

  let copied = false
  try {
    fsImpl.copyFileSync(sourcePath, destinationPath, fs.constants.COPYFILE_EXCL)
    copied = true
    if (typeof fsImpl.statSync === 'function') {
      const sourceSize = fsImpl.statSync(sourcePath).size
      const destinationSize = fsImpl.statSync(destinationPath).size
      if (sourceSize !== destinationSize) {
        throw createRecoveryError(
          'DATASOURCE_RECOVERY_COPY_VERIFY_FAILED',
          `Cross-volume copy size mismatch for ${sourcePath}.`,
        )
      }
    }
    fsImpl.unlinkSync(sourcePath)
    return { method: 'copy-unlink' }
  } catch (error) {
    if (copied || (error?.code !== 'EEXIST' && fsImpl.existsSync(destinationPath))) {
      try { fsImpl.unlinkSync(destinationPath) } catch { /* Preserve the source and original relocation error. */ }
    }
    throw error
  }
}

function rollbackMovedFiles(movedFiles, fsImpl) {
  const rollbackErrors = []
  for (const file of [...movedFiles].reverse()) {
    try {
      if (fsImpl.existsSync(file.destinationPath)) {
        relocateFile(file.destinationPath, file.sourcePath, fsImpl)
      }
    } catch (error) {
      rollbackErrors.push({ fileName: file.fileName, message: error && error.message ? error.message : String(error) })
    }
  }
  return rollbackErrors
}

function backupAndResetDataSource(options) {
  const fsImpl = options.fsImpl || fs
  const plan = planDataSourceRecovery({ ...options, fsImpl })
  const movedFiles = []

  try {
    fsImpl.mkdirSync(plan.backupDir, { recursive: true })
    for (const file of plan.files) {
      relocateFile(file.sourcePath, file.destinationPath, fsImpl)
      movedFiles.push(file)
    }

    const manifest = {
      version: 1,
      operation: 'backup-and-reset-local-datasource-metadata',
      createdAt: plan.createdAt,
      sourceDataDir: plan.dataDir,
      backupDir: plan.backupDir,
      files: plan.files.map(({ fileName }) => fileName),
      note: 'Only the whitelisted MagicDB H2 metadata files and schema marker were moved. This manifest contains paths and filenames only.',
    }
    fsImpl.writeFileSync(plan.manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, { encoding: 'utf8', flag: 'wx' })

    return {
      success: true,
      backupDir: plan.backupDir,
      manifestPath: plan.manifestPath,
      movedFiles: plan.files.map(({ fileName }) => fileName),
    }
  } catch (error) {
    const rollbackErrors = rollbackMovedFiles(movedFiles, fsImpl)
    if (rollbackErrors.length === 0) {
      try { fsImpl.rmSync(plan.backupDir, { recursive: true, force: true }) } catch { /* Preserve the original recovery error. */ }
    }

    if (rollbackErrors.length > 0) {
      const rollbackError = createRecoveryError(
        'DATASOURCE_RECOVERY_ROLLBACK_FAILED',
        `Failed to back up local metadata and could not fully roll back: ${rollbackErrors.map((item) => item.fileName).join(', ')}`,
        error,
      )
      rollbackError.rollbackErrors = rollbackErrors
      throw rollbackError
    }
    throw createRecoveryError(
      'DATASOURCE_RECOVERY_FAILED',
      `Failed to back up and reset local metadata: ${error && error.message ? error.message : String(error)}`,
      error,
    )
  }
}

module.exports = {
  DATASOURCE_COMPANION_FILES,
  DATASOURCE_DATABASE_FILES,
  DATASOURCE_RECOVERY_FILES,
  DATASOURCE_SCHEMA_FILES,
  RECOVERY_MANIFEST_FILE,
  assertPathInside,
  backupAndResetDataSource,
  planDataSourceRecovery,
  relocateFile,
}
