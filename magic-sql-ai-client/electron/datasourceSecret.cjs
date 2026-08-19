'use strict'

const crypto = require('crypto')
const fs = require('fs')
const path = require('path')

const SECRET_FILE_NAME = 'datasource-secret'
const EXISTING_DATABASE_FILES = ['magic-sql-ai.mv.db', 'magic-sql-ai.h2.db']

function readSecretFile(secretFile, fsImpl) {
  const secret = fsImpl.readFileSync(secretFile, 'utf8').trim()
  if (!secret) {
    const error = new Error(`Data source secret file is empty: ${secretFile}`)
    error.code = 'DATASOURCE_SECRET_FILE_INVALID'
    throw error
  }
  return secret
}

function persistSecret(secretFile, secret, fsImpl) {
  fsImpl.mkdirSync(path.dirname(secretFile), { recursive: true })
  try {
    fsImpl.writeFileSync(secretFile, `${secret}\n`, { encoding: 'utf8', flag: 'wx', mode: 0o600 })
    try { fsImpl.chmodSync(secretFile, 0o600) } catch (error) { /* Windows ACLs are managed by the user profile. */ }
    return secret
  } catch (error) {
    if (error?.code !== 'EEXIST') throw error
    return readSecretFile(secretFile, fsImpl)
  }
}

function hasExistingDataSourceDatabase(dataDir, fsImpl) {
  return EXISTING_DATABASE_FILES.some((fileName) => fsImpl.existsSync(path.join(dataDir, fileName)))
}

function resolveDataSourceSecret({
  env = process.env,
  userDataDir,
  dataDir,
  fsImpl = fs,
  randomBytes = crypto.randomBytes,
}) {
  const secretFile = path.join(userDataDir, 'runtime', SECRET_FILE_NAME)
  const configuredSecret = typeof env.MAGIC_SQL_AI_DATASOURCE_SECRET === 'string'
    ? env.MAGIC_SQL_AI_DATASOURCE_SECRET.trim()
    : ''

  if (fsImpl.existsSync(secretFile)) {
    const persistedSecret = readSecretFile(secretFile, fsImpl)
    if (configuredSecret && configuredSecret !== persistedSecret) {
      const error = new Error(
        `MAGIC_SQL_AI_DATASOURCE_SECRET does not match the persisted Electron secret at ${secretFile}. ` +
        'Use the persisted secret or remove the local database and secret file together before rotating it.',
      )
      error.code = 'DATASOURCE_SECRET_MISMATCH'
      throw error
    }
    return { secret: persistedSecret, secretFile, source: configuredSecret ? 'environment+file' : 'file' }
  }

  if (configuredSecret) {
    const persistedSecret = persistSecret(secretFile, configuredSecret, fsImpl)
    if (persistedSecret !== configuredSecret) {
      const error = new Error(`A different data source secret was persisted concurrently at ${secretFile}.`)
      error.code = 'DATASOURCE_SECRET_MISMATCH'
      throw error
    }
    return { secret: configuredSecret, secretFile, source: 'environment-migrated' }
  }

  if (hasExistingDataSourceDatabase(dataDir, fsImpl)) {
    const error = new Error(
      'An existing local metadata database was found, but no persisted Electron data source secret exists. ' +
      'Set MAGIC_SQL_AI_DATASOURCE_SECRET to the secret previously used by this database for one launch; ' +
      'Electron will persist it under the private userData runtime directory. A new random secret was not generated.',
    )
    error.code = 'DATASOURCE_SECRET_MIGRATION_REQUIRED'
    throw error
  }

  const generatedSecret = randomBytes(32).toString('base64url')
  const persistedSecret = persistSecret(secretFile, generatedSecret, fsImpl)
  return { secret: persistedSecret, secretFile, source: persistedSecret === generatedSecret ? 'generated' : 'file' }
}

module.exports = {
  EXISTING_DATABASE_FILES,
  SECRET_FILE_NAME,
  hasExistingDataSourceDatabase,
  resolveDataSourceSecret,
}
