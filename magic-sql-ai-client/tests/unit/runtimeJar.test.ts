import { afterEach, describe, expect, it } from 'vitest'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { strToU8, zipSync } from 'fflate'
// @ts-expect-error CommonJS module has no declaration file
import { assertJarCentralDirectory, stageDevelopmentJar } from '../../electron/runtimeJar.cjs'

const temporaryDirectories: string[] = []

function createTempDirectory(prefix: string) {
  const directory = mkdtempSync(join(tmpdir(), prefix))
  temporaryDirectories.push(directory)
  return directory
}

function validJarBytes(content = 'original') {
  return Buffer.from(zipSync({ 'BOOT-INF/classes/app.txt': strToU8(content) }))
}

afterEach(() => {
  while (temporaryDirectories.length > 0) {
    rmSync(temporaryDirectories.pop()!, { recursive: true, force: true })
  }
})

describe('stageDevelopmentJar', () => {
  it('launches from an isolated copy that is unchanged when Maven replaces the source jar', () => {
    const sourceDir = createTempDirectory('magicdb-source-')
    const runtimeDir = createTempDirectory('magicdb-runtime-')
    const sourceJar = join(sourceDir, 'server-boot.jar')
    const original = validJarBytes('before rebuild')
    writeFileSync(sourceJar, original)

    const stagedJar = stageDevelopmentJar(sourceJar, runtimeDir)
    writeFileSync(sourceJar, validJarBytes('after rebuild'))

    expect(stagedJar).toBe(join(runtimeDir, 'app.jar'))
    expect(readFileSync(stagedJar)).toEqual(original)
    expect(readFileSync(stagedJar)).not.toEqual(readFileSync(sourceJar))
  })

  it('rejects a truncated jar before spawning Java', () => {
    const sourceDir = createTempDirectory('magicdb-source-')
    const runtimeDir = createTempDirectory('magicdb-runtime-')
    const sourceJar = join(sourceDir, 'server-boot.jar')
    writeFileSync(sourceJar, validJarBytes().subarray(0, 20))

    expect(() => stageDevelopmentJar(sourceJar, runtimeDir)).toThrow(/central directory/i)
  })
})

describe('assertJarCentralDirectory', () => {
  it('accepts a complete jar', () => {
    const directory = createTempDirectory('magicdb-jar-')
    const jar = join(directory, 'app.jar')
    writeFileSync(jar, validJarBytes())
    expect(() => assertJarCentralDirectory(jar)).not.toThrow()
  })
})
