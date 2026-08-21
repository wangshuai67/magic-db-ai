'use strict'

const fs = require('fs/promises')
const path = require('path')
const { constants: bufferConstants } = require('buffer')

const MAX_SCAN_DEPTH = 10
const SKIPPED_DIRECTORIES = new Set([
  '.git',
  'node_modules',
  'target',
  'build',
  'dist',
  '.idea',
  '.vscode',
])
const nameCollator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

function isSqlFileName(name) {
  return typeof name === 'string' && path.extname(name).toLowerCase() === '.sql'
}

function normalizeRelativePath(relativePath) {
  return relativePath.split(/[\\/]+/).join('/')
}

function isPathInside(rootPath, targetPath) {
  const relative = path.relative(rootPath, targetPath)
  return relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative))
}

function resolveSqlFilePath(rootPath, relativePath) {
  if (typeof rootPath !== 'string' || rootPath.trim() === '') {
    throw new TypeError('rootPath must be a non-empty string')
  }
  if (typeof relativePath !== 'string' || relativePath.trim() === '' || relativePath.includes('\0')) {
    throw new TypeError('relativePath must be a non-empty string')
  }
  if (path.isAbsolute(relativePath) || path.posix.isAbsolute(relativePath) || path.win32.isAbsolute(relativePath)) {
    throw new Error('relativePath must not be absolute')
  }

  const segments = relativePath.split(/[\\/]+/)
  if (segments.includes('..')) throw new Error('relativePath must not contain parent traversal')
  if (!isSqlFileName(segments[segments.length - 1])) throw new Error('Only .sql files are allowed')

  const resolvedRoot = path.resolve(rootPath)
  const resolvedPath = path.resolve(resolvedRoot, ...segments)
  if (!isPathInside(resolvedRoot, resolvedPath)) throw new Error('SQL file path is outside rootPath')
  return resolvedPath
}

async function resolveRootDirectory(rootPath) {
  if (typeof rootPath !== 'string' || rootPath.trim() === '') {
    throw new TypeError('rootPath must be a non-empty string')
  }

  const resolvedRoot = path.resolve(rootPath)
  const info = await fs.lstat(resolvedRoot)
  if (info.isSymbolicLink() || !info.isDirectory()) throw new Error('rootPath must be a directory')
  return {
    resolvedRoot,
    realRoot: await fs.realpath(resolvedRoot),
  }
}

function compareTreeNodes(left, right) {
  if (left.kind !== right.kind) return left.kind === 'directory' ? -1 : 1
  return nameCollator.compare(left.name, right.name) || left.name.localeCompare(right.name)
}

async function scanSqlDirectory(rootPath) {
  const { resolvedRoot } = await resolveRootDirectory(rootPath)

  async function scanDirectory(directoryPath, relativeDirectory, depth) {
    const entries = await fs.readdir(directoryPath, { withFileTypes: true })
    const nodes = []

    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue

      const entryRelativePath = relativeDirectory
        ? `${relativeDirectory}/${entry.name}`
        : entry.name
      const entryPath = path.join(directoryPath, entry.name)

      if (entry.isDirectory()) {
        if (depth >= MAX_SCAN_DEPTH || SKIPPED_DIRECTORIES.has(entry.name.toLowerCase())) continue
        const children = await scanDirectory(entryPath, entryRelativePath, depth + 1)
        if (children.length > 0) {
          nodes.push({
            name: entry.name,
            relativePath: normalizeRelativePath(entryRelativePath),
            kind: 'directory',
            children,
          })
        }
        continue
      }

      if (!entry.isFile() || !isSqlFileName(entry.name)) continue
      const info = await fs.stat(entryPath)
      nodes.push({
        name: entry.name,
        relativePath: normalizeRelativePath(entryRelativePath),
        kind: 'file',
        size: info.size,
        mtimeMs: info.mtimeMs,
      })
    }

    return nodes.sort(compareTreeNodes)
  }

  return scanDirectory(resolvedRoot, '', 0)
}

function validateMaxBytes(maxBytes) {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 0 || maxBytes > bufferConstants.MAX_LENGTH) {
    throw new RangeError(`maxBytes must be an integer between 0 and ${bufferConstants.MAX_LENGTH}`)
  }
}

async function readSqlFile(rootPath, relativePath, maxBytes) {
  validateMaxBytes(maxBytes)
  const { resolvedRoot, realRoot } = await resolveRootDirectory(rootPath)
  const filePath = resolveSqlFilePath(resolvedRoot, relativePath)
  const info = await fs.lstat(filePath)
  if (info.isSymbolicLink() || !info.isFile()) throw new Error('SQL file path must reference a regular file')

  const realFilePath = await fs.realpath(filePath)
  if (!isPathInside(realRoot, realFilePath)) throw new Error('SQL file path is outside rootPath')

  const readLength = Math.min(info.size, maxBytes)
  const buffer = Buffer.alloc(readLength)
  let bytesRead = 0
  if (readLength > 0) {
    const handle = await fs.open(filePath, 'r')
    try {
      const result = await handle.read(buffer, 0, readLength, 0)
      bytesRead = result.bytesRead
    } finally {
      await handle.close()
    }
  }

  let content = buffer.subarray(0, bytesRead).toString('utf8')
  if (content.charCodeAt(0) === 0xFEFF) content = content.slice(1)
  return {
    content,
    size: info.size,
    mtimeMs: info.mtimeMs,
    truncated: info.size > bytesRead,
  }
}

async function writeSqlFile(rootPath, relativePath, content) {
  if (typeof content !== 'string') throw new TypeError('content must be a string')

  const { resolvedRoot, realRoot } = await resolveRootDirectory(rootPath)
  const filePath = resolveSqlFilePath(resolvedRoot, relativePath)
  const parentRealPath = await fs.realpath(path.dirname(filePath))
  if (!isPathInside(realRoot, parentRealPath)) throw new Error('SQL file path is outside rootPath')

  try {
    const existing = await fs.lstat(filePath)
    if (existing.isSymbolicLink() || !existing.isFile()) {
      throw new Error('SQL file path must reference a regular file')
    }
    const realFilePath = await fs.realpath(filePath)
    if (!isPathInside(realRoot, realFilePath)) throw new Error('SQL file path is outside rootPath')
  } catch (error) {
    if (!error || error.code !== 'ENOENT') throw error
  }

  await fs.writeFile(filePath, content, 'utf8')
  const info = await fs.stat(filePath)
  return { size: info.size, mtimeMs: info.mtimeMs }
}

module.exports = {
  MAX_SCAN_DEPTH,
  resolveSqlFilePath,
  scanSqlDirectory,
  readSqlFile,
  writeSqlFile,
}
