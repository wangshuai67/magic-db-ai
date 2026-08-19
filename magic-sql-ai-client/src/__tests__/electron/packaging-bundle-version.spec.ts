import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

describe('macOS bundle verification', () => {
  it('requires the DMG filename to match the current package version exactly', () => {
    const script = readFileSync(
      join(process.cwd(), 'e2e/scripts/verify-packaged-bundle.mjs'),
      'utf8',
    )

    expect(script).toContain('`Magic-DB-AI-${appPackage.version}-${arch}.dmg`')
    expect(script).toContain('dmgs.includes(expected)')
    expect(script).not.toContain('dmgs.find((name) => name.endsWith')
  })
})
