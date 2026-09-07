'use strict'

const crypto = require('crypto')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { execFile } = require('child_process')
const { redact, SENSITIVE_KEYS, MAX_REDACT_CHARS } = require('./redact.cjs')

const SENSITIVE_PROPERTY_NAME = new RegExp('^(?:' + SENSITIVE_KEYS + ')$', 'i')

const CHROMIUM_LOG_FILE = 'chromium.log'
const CRASH_EVIDENCE_FILE = 'crash-evidence.log'
const SYSTEM_DIAGNOSTICS_FILE = 'system-diagnostics.json'
const WINDOWS_NATIVE_DIAGNOSTICS_FILE = 'windows-native-diagnostics.txt'
const MAX_EXISTING_CHROMIUM_LOG_BYTES = 10 * 1024 * 1024
const MAX_CRASH_EVIDENCE_BYTES = 10 * 1024 * 1024
const MAX_HASH_BYTES = 32 * 1024 * 1024
const MAX_COMMAND_OUTPUT_BYTES = 1024 * 1024
const COMMAND_TIMEOUT_MS = 5000
const DEDUP_WINDOW_MS = 5000
const MAX_WER_REPORT_BYTES = 128 * 1024
const MAX_WER_REPORTS = 10

const WINDOWS_SYSTEM_DLLS = [
  'MF.dll',
  'MFPlat.dll',
  'MFReadWrite.dll',
  'vcruntime140.dll',
  'vcruntime140_1.dll',
  'msvcp140.dll',
  'ucrtbase.dll',
]

const PACKAGED_RUNTIME_FILES = [
  'd3dcompiler_47.dll',
  'ffmpeg.dll',
  'libEGL.dll',
  'libGLESv2.dll',
  'vk_swiftshader.dll',
  'vk_swiftshader_icd.json',
  'vulkan-1.dll',
  'chrome_100_percent.pak',
  'chrome_200_percent.pak',
  'resources.pak',
  'icudtl.dat',
  'snapshot_blob.bin',
  'v8_context_snapshot.bin',
]

function serializeError(error) {
  if (!error) return null
  return {
    name: error.name,
    message: error.message || String(error),
    code: error.code,
    errno: error.errno,
    syscall: error.syscall,
    path: error.path,
    stack: error.stack,
  }
}

function jsonStringify(value, spacing = 2, { redactStrings = false } = {}) {
  const seen = new WeakSet()
  return JSON.stringify(value, (_key, item) => {
    if (redactStrings && _key && SENSITIVE_PROPERTY_NAME.test(_key) && item != null) return '***'
    if (typeof item === 'bigint') return item.toString()
    if (typeof item === 'string' && redactStrings) {
      if (item.length <= MAX_REDACT_CHARS) return redact(item)
      return item.split(/(?<=\n)/).map((line) => redact(line)).join('')
    }
    if (item && typeof item === 'object') {
      if (seen.has(item)) return '[Circular]'
      seen.add(item)
    }
    return item
  }, spacing)
}

function diagnosticStringify(value, spacing = 2) {
  return jsonStringify(value, spacing, { redactStrings: true })
}

function safeCall(fn) {
  try {
    return fn()
  } catch (error) {
    return { error: serializeError(error) }
  }
}

async function withTimeout(promise, timeoutMs, label) {
  let timer
  try {
    return await Promise.race([
      Promise.resolve(promise),
      new Promise((resolve) => {
        timer = setTimeout(() => resolve({ error: `${label} timed out after ${timeoutMs}ms` }), timeoutMs)
      }),
    ])
  } catch (error) {
    return { error: serializeError(error) }
  } finally {
    if (timer) clearTimeout(timer)
  }
}

function hashFile(filePath, size, fsImpl = fs) {
  if (size > MAX_HASH_BYTES) return { skipped: `file exceeds ${MAX_HASH_BYTES} bytes` }
  try {
    return { sha256: crypto.createHash('sha256').update(fsImpl.readFileSync(filePath)).digest('hex') }
  } catch (error) {
    return { error: serializeError(error) }
  }
}

function inspectFile(filePath, { fsImpl = fs, hash = true } = {}) {
  try {
    const stat = fsImpl.statSync(filePath)
    const result = {
      path: filePath,
      exists: true,
      type: stat.isDirectory() ? 'directory' : 'file',
      size: stat.size,
      modifiedAt: stat.mtime ? stat.mtime.toISOString() : null,
      createdAt: stat.birthtime ? stat.birthtime.toISOString() : null,
      mode: stat.mode,
    }
    if (hash && stat.isFile()) Object.assign(result, hashFile(filePath, stat.size, fsImpl))
    return result
  } catch (error) {
    return {
      path: filePath,
      exists: false,
      error: error && error.code === 'ENOENT' ? undefined : serializeError(error),
    }
  }
}

function listDirectory(directoryPath, { fsImpl = fs, maxEntries = 250 } = {}) {
  try {
    return fsImpl.readdirSync(directoryPath, { withFileTypes: true })
      .slice(0, maxEntries)
      .map((entry) => {
        const filePath = path.join(directoryPath, entry.name)
        const info = inspectFile(filePath, { fsImpl, hash: false })
        return { name: entry.name, type: entry.isDirectory() ? 'directory' : 'file', size: info.size, modifiedAt: info.modifiedAt }
      })
  } catch (error) {
    return { error: serializeError(error) }
  }
}

function listFilesRecursive(rootPath, { fsImpl = fs, maxEntries = 100, maxDepth = 3 } = {}) {
  const result = []
  function walk(currentPath, depth) {
    if (depth > maxDepth || result.length >= maxEntries) return
    let entries
    try {
      entries = fsImpl.readdirSync(currentPath, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (result.length >= maxEntries) break
      const filePath = path.join(currentPath, entry.name)
      if (entry.isDirectory()) walk(filePath, depth + 1)
      else result.push(inspectFile(filePath, { fsImpl, hash: false }))
    }
  }
  walk(rootPath, 0)
  return result
}

function readTextTail(filePath, { fsImpl = fs, maxBytes = MAX_WER_REPORT_BYTES } = {}) {
  let fd
  try {
    const size = fsImpl.statSync(filePath).size
    const start = Math.max(0, size - maxBytes)
    const length = size - start
    fd = fsImpl.openSync(filePath, 'r')
    const buffer = Buffer.alloc(length)
    fsImpl.readSync(fd, buffer, 0, length, start)
    return { text: buffer.toString('utf8'), truncatedFrom: start > 0 ? size : null }
  } catch (error) {
    return { error: serializeError(error) }
  } finally {
    if (fd !== undefined) { try { fsImpl.closeSync(fd) } catch { /* ignore */ } }
  }
}

function collectRecentWerReports(rootPaths, { fsImpl = fs, maxReports = MAX_WER_REPORTS } = {}) {
  const candidates = rootPaths
    .flatMap((rootPath) => listFilesRecursive(rootPath, { fsImpl, maxEntries: 250, maxDepth: 5 }))
    .filter((item) => item && item.exists && /\.wer$/i.test(item.path))
    .sort((left, right) => String(right.modifiedAt || '').localeCompare(String(left.modifiedAt || '')))
    .slice(0, maxReports)

  return candidates.map((item) => ({
    ...item,
    report: readTextTail(item.path, { fsImpl }),
  }))
}

function rotateChromiumLog(logPath, { fsImpl = fs } = {}) {
  const backupPath = `${logPath}.1`
  try {
    if (!fsImpl.existsSync(logPath)) return
    const stat = fsImpl.statSync(logPath)
    if (stat.size <= 0) return
    try { fsImpl.rmSync(backupPath, { force: true }) } catch { /* ignore */ }
    fsImpl.renameSync(logPath, backupPath)
    if (stat.size > MAX_EXISTING_CHROMIUM_LOG_BYTES) {
      // The backup is intentionally retained even when large: the previous startup
      // may contain the only native loader error. Diagnostic bundles take only its tail.
    }
  } catch {
    // Native logging must never block application startup.
  }
}

function configureNativeDiagnostics({ app, crashReporter, logDir, fsImpl = fs, log = () => {}, platform = process.platform } = {}) {
  const chromiumLogPath = path.join(logDir, CHROMIUM_LOG_FILE)
  const crashDumpsPath = path.join(logDir, 'crash-dumps')
  const result = {
    chromiumLogPath,
    chromiumLogBackupPath: `${chromiumLogPath}.1`,
    crashDumpsPath,
    chromiumLoggingEnabled: false,
    crashReporterStarted: false,
    errors: [],
  }

  try { fsImpl.mkdirSync(logDir, { recursive: true }) } catch (error) { result.errors.push(serializeError(error)) }
  rotateChromiumLog(chromiumLogPath, { fsImpl })

  // Chromium on Windows passes its log handle to child processes as
  // `--enable-logging=handle --log-file=<number>`. Electron 30 can reopen that
  // number as a relative path, leaving an empty numeric file in the app cwd.
  // Main/backend logs, Crashpad and WER evidence remain available on Windows.
  if (platform !== 'win32') {
    try {
      app.commandLine.appendSwitch('enable-logging', 'file')
      app.commandLine.appendSwitch('log-file', chromiumLogPath)
      app.commandLine.appendSwitch('log-level', '0')
      result.chromiumLoggingEnabled = true
    } catch (error) {
      result.errors.push(serializeError(error))
    }
  }

  try {
    fsImpl.mkdirSync(crashDumpsPath, { recursive: true })
    app.setPath('crashDumps', crashDumpsPath)
    crashReporter.start({
      companyName: 'MagicDB',
      productName: 'MagicDB Studio',
      submitURL: '',
      uploadToServer: false,
      compress: false,
      ignoreSystemCrashHandler: false,
      rateLimit: false,
      globalExtra: {
        appVersion: String(safeCall(() => app.getVersion()) || 'unknown'),
        platform: String(process.platform),
        arch: String(process.arch),
      },
    })
    result.crashReporterStarted = true
  } catch (error) {
    result.errors.push(serializeError(error))
  }

  log(`[Diagnostics] Chromium log: ${chromiumLogPath}`)
  log(`[Diagnostics] Crash dumps: ${crashDumpsPath}; crashReporterStarted=${result.crashReporterStarted}`)
  return result
}

function decodeCommandOutput(value) {
  if (!value) return ''
  const buffer = Buffer.isBuffer(value) ? value : Buffer.from(String(value))
  const sampleLength = Math.min(buffer.length, 200)
  let nullBytes = 0
  for (let i = 0; i < sampleLength; i += 1) if (buffer[i] === 0) nullBytes += 1
  const text = nullBytes > sampleLength / 5 ? buffer.toString('utf16le') : buffer.toString('utf8')
  return text.replace(/^\uFEFF/, '').slice(0, MAX_COMMAND_OUTPUT_BYTES)
}

function runCommand(executable, args, { execFileImpl = execFile, timeoutMs = COMMAND_TIMEOUT_MS } = {}) {
  return new Promise((resolve) => {
    execFileImpl(executable, args, {
      windowsHide: true,
      timeout: timeoutMs,
      maxBuffer: MAX_COMMAND_OUTPUT_BYTES,
      encoding: 'buffer',
    }, (error, stdout, stderr) => {
      resolve({
        executable,
        args,
        ok: !error,
        error: serializeError(error),
        stdout: decodeCommandOutput(stdout),
        stderr: decodeCommandOutput(stderr),
      })
    })
  })
}

function buildDefaultFileTargets({ execPath, resourcesPath, systemRoot }) {
  const installDir = path.dirname(execPath)
  const targets = [
    { label: 'electronExecutable', path: execPath, hash: false },
    { label: 'appAsar', path: path.join(resourcesPath, 'app.asar'), hash: false },
    { label: 'backendClasspathIndex', path: path.join(resourcesPath, 'backend', 'runtime', 'BOOT-INF', 'classpath.idx'), hash: false },
    { label: 'bundledJava', path: path.join(resourcesPath, 'jre', 'bin', 'java.exe'), hash: false },
  ]
  for (const name of PACKAGED_RUNTIME_FILES) targets.push({ label: `install:${name}`, path: path.join(installDir, name), hash: true })
  if (systemRoot) {
    for (const name of WINDOWS_SYSTEM_DLLS) targets.push({ label: `system32:${name}`, path: path.join(systemRoot, 'System32', name), hash: true })
  }
  return targets
}

function collectSelectedEnvironment(env = process.env) {
  const selectedKeys = [
    'SystemRoot', 'windir', 'TEMP', 'TMP', 'LOCALAPPDATA', 'ProgramData', 'ProgramFiles', 'ProgramFiles(x86)',
    'PROCESSOR_ARCHITECTURE', 'PROCESSOR_ARCHITEW6432', 'PROCESSOR_IDENTIFIER', 'NUMBER_OF_PROCESSORS', 'SESSIONNAME',
    'ELECTRON_ENABLE_LOGGING', 'ELECTRON_LOG_FILE', 'NODE_OPTIONS', '__COMPAT_LAYER',
  ]
  const selected = {}
  for (const key of selectedKeys) selected[key] = env[key] ?? null
  const pathEntries = String(env.Path || env.PATH || '').split(path.delimiter).filter(Boolean)
  selected.pathEntryCount = pathEntries.length
  selected.pathHasSystem32 = pathEntries.some((entry) => /\\system32\/?$/i.test(entry))
  selected.pathHasInstallDir = pathEntries.some((entry) => entry.toLowerCase() === path.dirname(process.execPath).toLowerCase())
  return selected
}

async function buildSnapshot({ app, crashReporter, nativeConfig, reason, details, webContents, extra = {}, fsImpl = fs, includeFileHashes = true } = {}) {
  const systemRoot = process.env.SystemRoot || process.env.windir || (process.platform === 'win32' ? 'C:\\Windows' : null)
  const installDir = path.dirname(process.execPath)
  const resourcesPath = process.resourcesPath || ''
  const fileTargets = buildDefaultFileTargets({ execPath: process.execPath, resourcesPath, systemRoot })
  const fileChecks = {}
  for (const target of fileTargets) fileChecks[target.label] = inspectFile(target.path, { fsImpl, hash: includeFileHashes && target.hash })

  const webContentsState = webContents ? {
    id: safeCall(() => webContents.id),
    url: safeCall(() => webContents.getURL()),
    title: safeCall(() => webContents.getTitle()),
    osProcessId: safeCall(() => webContents.getOSProcessId()),
    isDestroyed: safeCall(() => webContents.isDestroyed()),
    isLoading: safeCall(() => webContents.isLoading()),
    isLoadingMainFrame: safeCall(() => webContents.isLoadingMainFrame()),
    processMemoryInfo: await withTimeout(safeCall(() => webContents.getProcessMemoryInfo()), 1500, 'webContents.getProcessMemoryInfo'),
  } : null

  const gpuInfoType = reason === 'app-ready' ? 'basic' : 'complete'
  const gpuInfo = await withTimeout(safeCall(() => app.getGPUInfo(gpuInfoType)), 3000, `app.getGPUInfo(${gpuInfoType})`)
  const crashDumpsPath = nativeConfig && nativeConfig.crashDumpsPath
  return {
    capturedAt: new Date().toISOString(),
    reason,
    details,
    extra,
    process: {
      pid: process.pid,
      ppid: process.ppid,
      argv: process.argv,
      execArgv: process.execArgv,
      execPath: process.execPath,
      cwd: process.cwd(),
      uptimeSeconds: process.uptime(),
      versions: process.versions,
      memoryUsage: process.memoryUsage(),
      resourceUsage: safeCall(() => process.resourceUsage()),
      environment: collectSelectedEnvironment(),
    },
    os: {
      platform: os.platform(),
      type: os.type(),
      release: os.release(),
      version: typeof os.version === 'function' ? os.version() : null,
      arch: os.arch(),
      hostname: os.hostname(),
      uptimeSeconds: os.uptime(),
      totalMemory: os.totalmem(),
      freeMemory: os.freemem(),
      cpuCount: os.cpus().length,
      cpus: os.cpus().map((cpu) => ({ model: cpu.model, speed: cpu.speed })),
    },
    app: {
      name: safeCall(() => app.getName()),
      version: safeCall(() => app.getVersion()),
      locale: safeCall(() => app.getLocale()),
      systemLocale: safeCall(() => app.getSystemLocale()),
      preferredSystemLanguages: safeCall(() => app.getPreferredSystemLanguages()),
      appPath: safeCall(() => app.getAppPath()),
      isPackaged: app.isPackaged,
      appMetrics: safeCall(() => app.getAppMetrics()),
      gpuFeatureStatus: safeCall(() => app.getGPUFeatureStatus()),
      gpuInfoType,
      gpuInfo,
    },
    webContents: webContentsState,
    nativeConfig,
    crashReporter: {
      lastCrashReport: safeCall(() => crashReporter.getLastCrashReport()),
      uploadedReports: safeCall(() => crashReporter.getUploadedReports()),
      crashDumpFiles: crashDumpsPath ? listFilesRecursive(crashDumpsPath, { fsImpl }) : [],
    },
    fileChecks,
    directoryInventory: {
      installDir,
      installFiles: listDirectory(installDir, { fsImpl }),
      resourcesPath,
      resourceFiles: resourcesPath ? listDirectory(resourcesPath, { fsImpl }) : [],
      windowsErrorReporting: process.platform === 'win32' ? {
        userArchive: listFilesRecursive(path.join(process.env.LOCALAPPDATA || '', 'Microsoft', 'Windows', 'WER'), { fsImpl, maxEntries: 150, maxDepth: 4 }),
        machineArchive: listFilesRecursive(path.join(process.env.ProgramData || 'C:\\ProgramData', 'Microsoft', 'Windows', 'WER'), { fsImpl, maxEntries: 150, maxDepth: 4 }),
        recentReportContents: collectRecentWerReports([
          path.join(process.env.LOCALAPPDATA || '', 'Microsoft', 'Windows', 'WER'),
          path.join(process.env.ProgramData || 'C:\\ProgramData', 'Microsoft', 'Windows', 'WER'),
        ], { fsImpl }),
      } : null,
    },
  }
}

async function collectWindowsNativeEvidence({ execFileImpl = execFile, delayMs = 750, setTimer = setTimeout, platform = process.platform } = {}) {
  if (platform !== 'win32') return { skipped: 'not Windows' }
  if (delayMs > 0) await new Promise((resolve) => setTimer(resolve, delayMs))
  const systemRoot = process.env.SystemRoot || process.env.windir || 'C:\\Windows'
  const wevtutilPath = path.join(systemRoot, 'System32', 'wevtutil.exe')
  const powershellPath = path.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  const applicationEventQuery = '*[System[(EventID=1000 or EventID=1001 or EventID=1002 or EventID=33 or EventID=26) and TimeCreated[timediff(@SystemTime) <= 900000]]]'
  const systemEventQuery = '*[System[(EventID=4101 or EventID=2004) and TimeCreated[timediff(@SystemTime) <= 900000]]]'
  const defenderEventQuery = '*[System[(EventID=1116 or EventID=1117 or EventID=1121 or EventID=1122) and TimeCreated[timediff(@SystemTime) <= 1800000]]]'
  const nativePolicyEventQuery = '*[System[TimeCreated[timediff(@SystemTime) <= 900000]]]'
  const inventoryScript = [
    '[Console]::OutputEncoding=[Text.Encoding]::UTF8',
    "$p=Get-ItemProperty 'HKLM:\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion'",
    "$vc=@(Get-ItemProperty 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*','HKLM:\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*' -ErrorAction SilentlyContinue|Where-Object {$_.DisplayName -match 'Microsoft Visual C\\+\\+.*Redistributable'}|Select-Object DisplayName,DisplayVersion,Publisher,InstallDate)",
    "$gpu=@(try { Get-CimInstance Win32_VideoController -ErrorAction Stop|Select-Object Name,DriverVersion,DriverDate,Status,PNPDeviceID } catch { [pscustomobject]@{Error=$_.Exception.Message} })",
    '[pscustomobject]@{Windows=[pscustomobject]@{ProductName=$p.ProductName;EditionID=$p.EditionID;CompositionEditionID=$p.CompositionEditionID;DisplayVersion=$p.DisplayVersion;ReleaseId=$p.ReleaseId;CurrentBuild=$p.CurrentBuild;CurrentBuildNumber=$p.CurrentBuildNumber;UBR=$p.UBR;InstallationType=$p.InstallationType;ProductId=$p.ProductId};VisualCppRedistributables=$vc;VideoControllers=$gpu}|ConvertTo-Json -Depth 5 -Compress',
  ].join(';')

  const [applicationEvents, systemEvents, defenderEvents, codeIntegrityEvents, appLockerEvents, windowsInventory] = await Promise.all([
    runCommand(wevtutilPath, ['qe', 'Application', `/q:${applicationEventQuery}`, '/f:text', '/rd:true', '/c:40', '/uni:true'], { execFileImpl }),
    runCommand(wevtutilPath, ['qe', 'System', `/q:${systemEventQuery}`, '/f:text', '/rd:true', '/c:20', '/uni:true'], { execFileImpl }),
    runCommand(wevtutilPath, ['qe', 'Microsoft-Windows-Windows Defender/Operational', `/q:${defenderEventQuery}`, '/f:text', '/rd:true', '/c:20', '/uni:true'], { execFileImpl }),
    runCommand(wevtutilPath, ['qe', 'Microsoft-Windows-CodeIntegrity/Operational', `/q:${nativePolicyEventQuery}`, '/f:text', '/rd:true', '/c:40', '/uni:true'], { execFileImpl }),
    runCommand(wevtutilPath, ['qe', 'Microsoft-Windows-AppLocker/EXE and DLL', `/q:${nativePolicyEventQuery}`, '/f:text', '/rd:true', '/c:40', '/uni:true'], { execFileImpl }),
    runCommand(powershellPath, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', inventoryScript], { execFileImpl }),
  ])
  return {
    capturedAt: new Date().toISOString(),
    applicationEventWindowMinutes: 15,
    defenderEventWindowMinutes: 30,
    nativePolicyEventWindowMinutes: 15,
    applicationEvents,
    systemEvents,
    defenderEvents,
    codeIntegrityEvents,
    appLockerEvents,
    windowsInventory,
  }
}

function createNativeDiagnosticRecorder({
  app,
  crashReporter,
  nativeConfig,
  logDir,
  fsImpl = fs,
  execFileImpl = execFile,
  now = () => Date.now(),
  setTimer = setTimeout,
  log = () => {},
} = {}) {
  const crashEvidencePath = path.join(logDir, CRASH_EVIDENCE_FILE)
  const systemDiagnosticsPath = path.join(logDir, SYSTEM_DIAGNOSTICS_FILE)
  const windowsNativeDiagnosticsPath = path.join(logDir, WINDOWS_NATIVE_DIAGNOSTICS_FILE)
  const inFlight = new Map()
  const recent = new Map()

  function appendEvidence(value) {
    try {
      if (fsImpl.existsSync(crashEvidencePath) && fsImpl.statSync(crashEvidencePath).size >= MAX_CRASH_EVIDENCE_BYTES) {
        const backupPath = `${crashEvidencePath}.1`
        try { fsImpl.rmSync(backupPath, { force: true }) } catch { /* ignore */ }
        fsImpl.renameSync(crashEvidencePath, backupPath)
      }
      fsImpl.appendFileSync(crashEvidencePath, `${diagnosticStringify(value)}\n`, 'utf8')
    } catch (error) {
      log(`[Diagnostics] Failed to append crash evidence: ${error.message}`)
    }
  }

  async function record(reason, { details = null, webContents = null, extra = {}, includeWindowsEvidence = false } = {}) {
    const key = `${reason}|${details && details.type || ''}|${details && details.reason || ''}|${details && details.exitCode || ''}`
    const current = now()
    const previous = recent.get(key)
    if (previous && current - previous.at < DEDUP_WINDOW_MS) {
      previous.count += 1
      appendEvidence({ capturedAt: new Date(current).toISOString(), reason: 'duplicate-suppressed', originalKey: key, repeatCount: previous.count })
      return previous.promise
    }

    const promise = Promise.resolve().then(async () => {
      const snapshot = await buildSnapshot({ app, crashReporter, nativeConfig, reason, details, webContents, extra, fsImpl, includeFileHashes: reason.includes('process-gone') })
      try { fsImpl.writeFileSync(systemDiagnosticsPath, diagnosticStringify(snapshot), 'utf8') } catch (error) { log(`[Diagnostics] Failed to write system snapshot: ${error.message}`) }
      appendEvidence(snapshot)

      if (includeWindowsEvidence && process.platform === 'win32') {
        const nativeEvidence = await collectWindowsNativeEvidence({ execFileImpl, setTimer })
        try { fsImpl.writeFileSync(windowsNativeDiagnosticsPath, diagnosticStringify(nativeEvidence), 'utf8') } catch (error) { log(`[Diagnostics] Failed to write Windows evidence: ${error.message}`) }
        appendEvidence({ reason: `${reason}:windows-native`, ...nativeEvidence })
      }
      return snapshot
    }).catch((error) => {
      const failure = { capturedAt: new Date().toISOString(), reason: `${reason}:collector-failed`, error: serializeError(error) }
      appendEvidence(failure)
      return failure
    }).finally(() => inFlight.delete(key))

    recent.set(key, { at: current, count: 0, promise })
    inFlight.set(key, promise)
    return promise
  }

  return {
    record,
    paths: { crashEvidencePath, systemDiagnosticsPath, windowsNativeDiagnosticsPath },
  }
}

module.exports = {
  CHROMIUM_LOG_FILE,
  CRASH_EVIDENCE_FILE,
  SYSTEM_DIAGNOSTICS_FILE,
  WINDOWS_NATIVE_DIAGNOSTICS_FILE,
  WINDOWS_SYSTEM_DLLS,
  PACKAGED_RUNTIME_FILES,
  configureNativeDiagnostics,
  createNativeDiagnosticRecorder,
  collectWindowsNativeEvidence,
  collectRecentWerReports,
  inspectFile,
  jsonStringify,
  runCommand,
}
