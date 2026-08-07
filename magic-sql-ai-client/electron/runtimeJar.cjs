'use strict'

const fs = require('fs')
const path = require('path')

const EOCD_SIGNATURE = Buffer.from([0x50, 0x4b, 0x05, 0x06])
const MAX_EOCD_SEARCH_BYTES = 65_557

function assertJarCentralDirectory(jarPath) {
  const size = fs.statSync(jarPath).size
  const tailSize = Math.min(size, MAX_EOCD_SEARCH_BYTES)
  const fd = fs.openSync(jarPath, 'r')
  try {
    const tail = Buffer.allocUnsafe(tailSize)
    fs.readSync(fd, tail, 0, tailSize, size - tailSize)
    const eocdInTail = tail.lastIndexOf(EOCD_SIGNATURE)
    if (eocdInTail < 0 || eocdInTail + 22 > tail.length) {
      throw new Error(`Backend JAR central directory is missing: ${jarPath}`)
    }

    const eocdOffset = size - tailSize + eocdInTail
    const entryCount = tail.readUInt16LE(eocdInTail + 10)
    const centralSize = tail.readUInt32LE(eocdInTail + 12)
    const centralOffset = tail.readUInt32LE(eocdInTail + 16)
    if (entryCount === 0 || centralOffset + centralSize !== eocdOffset) {
      throw new Error(`Backend JAR central directory is inconsistent: ${jarPath}`)
    }
  } finally {
    fs.closeSync(fd)
  }
}

function stageDevelopmentJar(sourceJarPath, runtimeDir) {
  if (!sourceJarPath || !runtimeDir) {
    throw new Error('sourceJarPath and runtimeDir are required')
  }

  const before = fs.statSync(sourceJarPath)
  fs.mkdirSync(runtimeDir, { recursive: true })
  const stagedJarPath = path.join(runtimeDir, 'app.jar')
  const temporaryPath = path.join(runtimeDir, `app.${process.pid}.${Date.now()}.tmp`)

  try {
    fs.copyFileSync(sourceJarPath, temporaryPath)
    const after = fs.statSync(sourceJarPath)
    const staged = fs.statSync(temporaryPath)
    if (before.size !== after.size || before.mtimeMs !== after.mtimeMs || staged.size !== after.size) {
      throw new Error('Backend JAR changed while it was being staged; wait for the backend build to finish and retry')
    }
    assertJarCentralDirectory(temporaryPath)

    // Replacing an in-use file fails on Windows instead of corrupting the running JVM.
    fs.rmSync(stagedJarPath, { force: true })
    fs.renameSync(temporaryPath, stagedJarPath)
    return stagedJarPath
  } catch (error) {
    fs.rmSync(temporaryPath, { force: true })
    throw error
  }
}

module.exports = { stageDevelopmentJar, assertJarCentralDirectory }
