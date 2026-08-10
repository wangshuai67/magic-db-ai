import fs from 'fs'
import path from 'path'
import { describe, expect, it } from 'vitest'
// @ts-expect-error CommonJS Electron module has no declaration file
import { WINDOWS_DLL_NOT_FOUND_EXIT_CODE, buildRendererDependencyFailureMessage, inspectWindowsRendererRuntime, isWindowsDllNotFoundExit } from '../../../electron/windowsRendererRuntime.cjs'

const mainSource = fs.readFileSync(path.resolve(__dirname, '../../../electron/main.cjs'), 'utf8')

describe('Windows renderer runtime diagnostics', () => {
  it('classifies the observed Windows DLL-not-found renderer exit', () => {
    expect(WINDOWS_DLL_NOT_FOUND_EXIT_CODE).toBe(-1073741515)
    expect(isWindowsDllNotFoundExit(
      { reason: 'crashed', exitCode: -1073741515 },
      'win32',
    )).toBe(true)
    expect(isWindowsDllNotFoundExit(
      { reason: 'crashed', exitCode: -1073741515 },
      'linux',
    )).toBe(false)
    expect(isWindowsDllNotFoundExit(
      { reason: 'clean-exit', exitCode: -1073741515 },
      'win32',
    )).toBe(false)
  })

  it('detects unsupported Windows versions and missing system or packaged dependencies', () => {
    const existing = new Set([
      path.join('C:/Windows', 'System32', 'MF.dll'),
      path.join('C:/Windows', 'System32', 'MFReadWrite.dll'),
      path.join('C:/MagicDB', 'd3dcompiler_47.dll'),
      path.join('C:/MagicDB', 'libGLESv2.dll'),
    ])
    const status = inspectWindowsRendererRuntime({
      platform: 'win32',
      release: '6.1.7601',
      systemRoot: 'C:/Windows',
      execPath: 'C:/MagicDB/MagicDB Studio.exe',
      isPackaged: true,
      existsSync: (candidate: string) => existing.has(candidate),
    })

    expect(status.ok).toBe(false)
    expect(status.unsupportedOs).toBe(true)
    expect(status.missingSystemDlls).toEqual(['MFPlat.dll'])
    expect(status.missingPackagedFiles).toEqual(['libEGL.dll'])
  })

  it('reports a healthy modern Windows runtime when all required files exist', () => {
    const status = inspectWindowsRendererRuntime({
      platform: 'win32',
      release: '10.0.26100',
      systemRoot: 'C:/Windows',
      execPath: 'C:/MagicDB/MagicDB Studio.exe',
      isPackaged: true,
      existsSync: () => true,
    })

    expect(status.ok).toBe(true)
    expect(status.unsupportedOs).toBe(false)
    expect(status.missingSystemDlls).toEqual([])
    expect(status.missingPackagedFiles).toEqual([])
  })

  it('uses a valid C:\\Windows fallback when system-root environment variables are absent', () => {
    const originalSystemRoot = process.env.SystemRoot
    const originalWindir = process.env.windir
    delete process.env.SystemRoot
    delete process.env.windir

    try {
      const status = inspectWindowsRendererRuntime({
        platform: 'win32',
        release: '10.0.26100',
        execPath: 'C:/MagicDB/MagicDB Studio.exe',
        existsSync: () => true,
      })

      expect(status.system32Dir).toBe(path.join('C:\\Windows', 'System32'))
    } finally {
      if (originalSystemRoot === undefined) delete process.env.SystemRoot
      else process.env.SystemRoot = originalSystemRoot
      if (originalWindir === undefined) delete process.env.windir
      else process.env.windir = originalWindir
    }
  })

  it('builds actionable native-dialog guidance and routes the status before reloading', () => {
    const message = buildRendererDependencyFailureMessage({
      ok: false,
      release: '10.0.19045',
      unsupportedOs: false,
      missingSystemDlls: ['MFPlat.dll'],
      missingPackagedFiles: ['libEGL.dll'],
    }, { logDir: 'C:/Users/user/.magic-sql-ai/logs' })

    expect(message).toContain('0xC0000135')
    expect(message).toContain('MFPlat.dll')
    expect(message).toContain('Windows N/KN')
    expect(message).toContain('libEGL.dll')
    expect(message).toContain('.magic-sql-ai/logs')

    const recoveryStart = mainSource.indexOf('recover: async (details) => {')
    const recoveryEnd = mainSource.indexOf('fallback: async', recoveryStart)
    const recoveryBlock = mainSource.slice(recoveryStart, recoveryEnd)
    expect(recoveryBlock.indexOf('isWindowsDllNotFoundExit(details)')).toBeGreaterThanOrEqual(0)
    expect(recoveryBlock.indexOf('isWindowsDllNotFoundExit(details)')).toBeLessThan(
      recoveryBlock.indexOf('loadMainWindowContent()'),
    )
  })
})
