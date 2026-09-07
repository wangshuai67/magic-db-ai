import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

// @ts-expect-error - Electron main-process helper is CommonJS without declarations.
import { collectRecentWerReports, collectWindowsNativeEvidence, configureNativeDiagnostics, createNativeDiagnosticRecorder, inspectFile, runCommand } from '../../../electron/nativeDiagnostics.cjs'

const dirs: string[] = []
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'native-diag-test-'))
  dirs.push(dir)
  return dir
}

afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true })
})

describe('configureNativeDiagnostics', () => {
  it('enables bounded Chromium logging, rotates the previous log, and starts local crash dumps', () => {
    const dir = tempDir()
    writeFileSync(join(dir, 'chromium.log'), 'previous native failure')
    const appendSwitch = vi.fn()
    const setPath = vi.fn()
    const start = vi.fn()
    const app = {
      commandLine: { appendSwitch },
      setPath,
      getVersion: () => '2026.7.2801',
    }

    const result = configureNativeDiagnostics({ app, crashReporter: { start }, logDir: dir, platform: 'linux' })

    expect(readFileSync(join(dir, 'chromium.log.1'), 'utf8')).toBe('previous native failure')
    expect(appendSwitch).toHaveBeenCalledWith('enable-logging', 'file')
    expect(appendSwitch).toHaveBeenCalledWith('log-file', join(dir, 'chromium.log'))
    expect(appendSwitch).toHaveBeenCalledWith('log-level', '0')
    expect(setPath).toHaveBeenCalledWith('crashDumps', join(dir, 'crash-dumps'))
    expect(start).toHaveBeenCalledWith(expect.objectContaining({
      submitURL: '',
      uploadToServer: false,
      globalExtra: expect.objectContaining({ appVersion: '2026.7.2801' }),
    }))
    expect(result.chromiumLoggingEnabled).toBe(true)
    expect(result.crashReporterStarted).toBe(true)
  })

  it('keeps Windows crash evidence without enabling Chromium handle logging', () => {
    const dir = tempDir()
    const appendSwitch = vi.fn()
    const setPath = vi.fn()
    const start = vi.fn()
    const app = {
      commandLine: { appendSwitch },
      setPath,
      getVersion: () => '2026.8.2101',
    }

    const result = configureNativeDiagnostics({
      app,
      crashReporter: { start },
      logDir: dir,
      platform: 'win32',
    })

    expect(appendSwitch).not.toHaveBeenCalled()
    expect(result.chromiumLoggingEnabled).toBe(false)
    expect(setPath).toHaveBeenCalledWith('crashDumps', join(dir, 'crash-dumps'))
    expect(start).toHaveBeenCalledOnce()
    expect(result.crashReporterStarted).toBe(true)
  })
})

describe('native file and command evidence', () => {
  it('records file metadata and SHA-256 while representing missing files without throwing', () => {
    const dir = tempDir()
    const file = join(dir, 'runtime.dll')
    writeFileSync(file, 'known-runtime-content')

    expect(inspectFile(file)).toMatchObject({
      path: file,
      exists: true,
      type: 'file',
      size: 21,
      sha256: '514b6d3ac753357a78e4036257b4a75952b94a3fe1ccacf78c1621e8b8839e2d',
    })
    expect(inspectFile(join(dir, 'missing.dll'))).toEqual({
      path: join(dir, 'missing.dll'),
      exists: false,
      error: undefined,
    })
  })

  it('captures recent WER report text with a strict per-report tail bound', () => {
    const dir = tempDir()
    const reportDir = join(dir, 'ReportArchive', 'AppCrash_MagicDB')
    mkdirSync(reportDir, { recursive: true })
    const reportPath = join(reportDir, 'Report.wer')
    writeFileSync(reportPath, `HEAD_MARKER\n${'x'.repeat(140 * 1024)}\nTAIL_MARKER`)

    const reports = collectRecentWerReports([dir])

    expect(reports).toHaveLength(1)
    expect(reports[0].path).toBe(reportPath)
    expect(reports[0].report.text).toContain('TAIL_MARKER')
    expect(reports[0].report.text).not.toContain('HEAD_MARKER')
    expect(reports[0].report.truncatedFrom).toBeGreaterThan(128 * 1024)
  })

  it('captures command errors and caps command output instead of rejecting', async () => {
    const oversized = Buffer.alloc(1024 * 1024 + 100, 65)
    const result = await runCommand('probe.exe', ['--all'], {
      execFileImpl: (_file: string, _args: string[], _options: unknown, callback: Function) => {
        const error = Object.assign(new Error('probe failed'), { code: 'EFAIL' })
        callback(error, oversized, Buffer.from('stderr detail'))
      },
    })

    expect(result.ok).toBe(false)
    expect(result.error).toMatchObject({ message: 'probe failed', code: 'EFAIL' })
    expect(result.stdout.length).toBe(1024 * 1024)
    expect(result.stderr).toBe('stderr detail')
  })

  it('collects crash, security-policy, Windows, VC runtime, and GPU probes in parallel', async () => {
    const calls: string[][] = []
    const evidence = await collectWindowsNativeEvidence({
      platform: 'win32',
      delayMs: 0,
      execFileImpl: (_file: string, args: string[], _options: unknown, callback: Function) => {
        calls.push(args)
        const isEventLog = args[0] === 'qe'
        callback(null, isEventLog ? Buffer.from('event evidence', 'utf16le') : Buffer.from('{"Windows":{"EditionID":"ProfessionalN"}}'), Buffer.alloc(0))
      },
    })

    expect(calls).toHaveLength(6)
    expect(calls.some((args) => args.includes('Application'))).toBe(true)
    expect(calls.some((args) => args.includes('System'))).toBe(true)
    expect(calls.some((args) => args.includes('Microsoft-Windows-Windows Defender/Operational'))).toBe(true)
    expect(calls.some((args) => args.includes('Microsoft-Windows-CodeIntegrity/Operational'))).toBe(true)
    expect(calls.some((args) => args.includes('Microsoft-Windows-AppLocker/EXE and DLL'))).toBe(true)
    expect(evidence.applicationEvents.stdout).toBe('event evidence')
    expect(evidence.systemEvents.stdout).toBe('event evidence')
    expect(evidence.defenderEvents.stdout).toBe('event evidence')
    expect(evidence.codeIntegrityEvents.stdout).toBe('event evidence')
    expect(evidence.appLockerEvents.stdout).toBe('event evidence')
    expect(evidence.windowsInventory.stdout).toContain('ProfessionalN')
    expect(calls.at(-1)?.join(' ')).toContain('VisualCppRedistributables')
    expect(calls.at(-1)?.join(' ')).toContain('Win32_VideoController')
  })
})

describe('createNativeDiagnosticRecorder', () => {
  it('writes redacted snapshots, survives dead webContents methods, and suppresses repeated probes', async () => {
    const dir = tempDir()
    let clock = Date.UTC(2026, 6, 28, 8, 0, 0)
    const app = {
      isPackaged: true,
      getName: () => 'MagicDB Studio',
      getVersion: () => '2026.7.2801',
      getLocale: () => 'zh-CN',
      getSystemLocale: () => 'zh-CN',
      getPreferredSystemLanguages: () => ['zh-CN'],
      getAppPath: () => dir,
      getAppMetrics: () => [{ type: 'Browser', pid: process.pid }],
      getGPUFeatureStatus: () => ({ gpu_compositing: 'enabled' }),
      getGPUInfo: vi.fn(async () => ({ gpuDevice: [{ vendorId: 1234 }] })),
    }
    const crashReporter = {
      getLastCrashReport: () => null,
      getUploadedReports: () => [],
    }
    const recorder = createNativeDiagnosticRecorder({
      app,
      crashReporter,
      nativeConfig: { crashDumpsPath: join(dir, 'crash-dumps') },
      logDir: dir,
      now: () => clock,
    })
    writeFileSync(join(dir, 'crash-evidence.log'), Buffer.alloc(10 * 1024 * 1024, 65))
    const webContents = {
      id: 7,
      getURL: () => 'file:///app/index.html',
      getTitle: () => 'MagicDB',
      getOSProcessId: () => 999,
      isDestroyed: () => true,
      isLoading: () => false,
      isLoadingMainFrame: () => false,
      getProcessMemoryInfo: () => { throw new Error('renderer already gone') },
    }

    await recorder.record('app-ready', {
      webContents,
      extra: { password: 'must-not-leak', stage: 'boot' },
    })
    clock += 100
    await recorder.record('app-ready', { webContents })

    const snapshotText = readFileSync(join(dir, 'system-diagnostics.json'), 'utf8')
    const snapshot = JSON.parse(snapshotText)
    expect(snapshot.reason).toBe('app-ready')
    expect(snapshot.extra.password).toBe('***')
    expect(snapshotText).not.toContain('must-not-leak')
    expect(snapshot.webContents.processMemoryInfo.error.message).toBe('renderer already gone')

    expect(readFileSync(join(dir, 'crash-evidence.log.1')).length).toBe(10 * 1024 * 1024)
    const evidence = readFileSync(join(dir, 'crash-evidence.log'), 'utf8')
    expect(evidence).toContain('duplicate-suppressed')
    expect(evidence).toContain('repeatCount')

    clock += 6000
    await recorder.record('window-unresponsive', { webContents })
    const detailedSnapshot = JSON.parse(readFileSync(join(dir, 'system-diagnostics.json'), 'utf8'))
    expect(detailedSnapshot.app.gpuInfoType).toBe('complete')
    expect(app.getGPUInfo).toHaveBeenCalledWith('basic')
    expect(app.getGPUInfo).toHaveBeenCalledWith('complete')
  })
})

describe('renderer lifecycle wiring', () => {
  it('covers preload, DOM, Vue mount, router readiness, native load failures, and process exits', () => {
    const preload = readFileSync(join(process.cwd(), 'electron/preload.cjs'), 'utf8')
    const rendererMain = readFileSync(join(process.cwd(), 'src/main.ts'), 'utf8')
    const electronMain = readFileSync(join(process.cwd(), 'electron/main.cjs'), 'utf8')

    expect(preload).toContain("reportLifecycle('preload-start'")
    expect(preload).toContain("reportLifecycle('preload-dom-content-loaded'")
    expect(preload).toContain("reportLifecycle('preload-window-load'")
    expect(rendererMain).toContain("reportRendererLifecycle('renderer-main-entry'")
    expect(rendererMain).toContain("reportRendererLifecycle('vue-mounted'")
    expect(rendererMain).toContain("reportRendererLifecycle('router-ready'")
    expect(electronMain).toContain("ipcMain.on('diag:renderer-lifecycle'")
    expect(electronMain).toContain("webContents.on('did-fail-load'")
    expect(electronMain).toContain("webContents.on('preload-error'")
    expect(electronMain).toContain("webContents.on('render-process-gone'")
    expect(electronMain).toContain("app.on('child-process-gone'")
    expect(electronMain).toContain("nativeDiagnosticRecorder.record('renderer-process-gone'")

    const createWindowSource = electronMain.slice(
      electronMain.indexOf('function createWindow()'),
      electronMain.indexOf('function getTrayIcon()'),
    )
    expect(createWindowSource.indexOf('attachRendererDiagnostics(mainWindow.webContents)')).toBeGreaterThanOrEqual(0)
    expect(createWindowSource.indexOf('attachRendererDiagnostics(mainWindow.webContents)'))
      .toBeLessThan(createWindowSource.indexOf('loadMainWindowContent()'))
  })
})


