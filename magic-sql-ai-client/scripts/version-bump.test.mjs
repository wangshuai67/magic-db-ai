import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { bumpVersion, nextDateVersion, updateLockfileVersions } from './version-bump.mjs'

const releaseDate = new Date(2026, 7, 11, 12)

test('nextDateVersion starts at 01 on a new day', () => {
  assert.deepEqual(nextDateVersion('2026.8.1001', releaseDate), {
    version: '2026.8.1101',
    year: 2026,
    month: 8,
    day: 11,
    serial: 1,
  })
})

test('nextDateVersion increments a release from the same day', () => {
  assert.equal(nextDateVersion('2026.8.1101', releaseDate).version, '2026.8.1102')
})

test('nextDateVersion accepts an explicit serial', () => {
  assert.equal(nextDateVersion('2026.8.1001', releaseDate, 7).version, '2026.8.1107')
})

test('updateLockfileVersions repairs a missing top-level separator and updates both lockfile versions', () => {
  const source = `{
  "name": "magic-sql-ai-client",
  "version": "2026.8.401"
  "lockfileVersion": 3,
  "packages": {
    "": {
      "name": "magic-sql-ai-client",
      "version": "2026.8.401",
      "dependencies": { "vue": "^3.4.27" }
    }
  }
}
`
  const updated = updateLockfileVersions(source, '2026.8.1101')
  const parsed = JSON.parse(updated)
  assert.equal(parsed.version, '2026.8.1101')
  assert.equal(parsed.packages[''].version, '2026.8.1101')
  assert.equal(parsed.packages[''].dependencies.vue, '^3.4.27')
})

test('bumpVersion keeps package.json and package-lock.json in sync', () => {
  const root = mkdtempSync(join(tmpdir(), 'magicdb-version-bump-'))
  const packagePath = join(root, 'package.json')
  const lockfilePath = join(root, 'package-lock.json')
  try {
    writeFileSync(packagePath, '{\n  "name": "fixture",\n  "version": "2026.8.1001"\n}\n')
    writeFileSync(lockfilePath, '{\n  "name": "fixture",\n  "version": "2026.8.401",\n  "lockfileVersion": 3,\n  "packages": {\n    "": {\n      "name": "fixture",\n      "version": "2026.8.401"\n    }\n  }\n}\n')

    const result = bumpVersion({ now: releaseDate, packagePath, lockfilePath })
    const pkg = JSON.parse(readFileSync(packagePath, 'utf-8'))
    const lock = JSON.parse(readFileSync(lockfilePath, 'utf-8'))
    assert.equal(result.version, '2026.8.1101')
    assert.equal(pkg.version, result.version)
    assert.equal(lock.version, result.version)
    assert.equal(lock.packages[''].version, result.version)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
