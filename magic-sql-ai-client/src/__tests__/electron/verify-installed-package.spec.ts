import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { buildUninstallArgs, resolveWindowsPackagePaths, verifyInstalledPackage } from '../../../e2e/scripts/verify-installed-package.mjs'
import { validateBackendResult } from '../../../e2e/scripts/installed-electron-smoke.mjs'

const clientRoot = path.resolve(import.meta.dirname, '..', '..', '..')

describe('transactional installed-package verification', () => {
  it('targets the NSIS installer and an isolated installed executable', () => {
    const runRoot = path.join(clientRoot, '.tmp', 'unit-packaging-smoke')
    const paths = resolveWindowsPackagePaths({
      rootDir: clientRoot,
      version: '2026.8.2101',
      runRoot,
      exists: () => false,
    })

    expect(paths.installerPath).toBe(path.join(
      clientRoot,
      'dist-electron',
      'Magic-DB-AI-Setup-2026.8.2101.exe',
    ))
    expect(paths.executablePath).toBe(path.join(runRoot, 'install', 'MagicDB Studio.exe'))
    expect(paths.profileDir).toBe(path.join(runRoot, 'profile'))
    expect(paths.artifactDir).toBe(path.join(clientRoot, 'logs', 'installed-electron-audit'))
  })

  it('waits for the NSIS uninstaller in place before restoring prior state', () => {
    const installDir = 'E:\\owned install\\MagicDB Studio'
    expect(buildUninstallArgs(installDir)).toEqual(['/S', `_?=${installDir}`])
  })

  it('requires the exact canonical database type count', () => {
    const valid = { status: 200, ok: true, code: 200, typeCount: 98 }
    expect(() => validateBackendResult(valid)).not.toThrow()
    expect(() => validateBackendResult({ ...valid, typeCount: 99 })).toThrow(/expected 98 canonical types/)
  })

  it('keeps the existing installed/unpacked smoke on non-Windows platforms', async () => {
    const result = { authMode: 'already-unlocked' }
    await expect(verifyInstalledPackage({
      platform: 'linux',
      runSmoke: async () => result,
    })).resolves.toBe(result)
  })

  it('refuses to pass without a built NSIS installer', async () => {
    const paths = resolveWindowsPackagePaths({
      rootDir: clientRoot,
      version: 'missing',
      runRoot: path.join(clientRoot, '.tmp', 'missing-packaging-smoke'),
      exists: () => false,
    })

    await expect(verifyInstalledPackage({ platform: 'win32', paths })).rejects.toThrow(
      `NSIS installer not found: ${paths.installerPath}`,
    )
  })
})
