'use strict'
const { app, BrowserWindow, Menu, shell, Tray, nativeImage, dialog, ipcMain, crashReporter } = require('electron')
const { spawn } = require('child_process')
const path = require('path')
const http = require('http')
const https = require('https')
const net = require('net')
const fs = require('fs')
const os = require('os')
const { Transform } = require('stream')
const { pipeline } = require('stream/promises')
const { buildBackendJvmArgs } = require('./backendJvmArgs.cjs')
const { resolveRuntimePaths, buildBackendDirectoryEnv } = require('./runtimePaths.cjs')
const { resolveDataSourceSecret } = require('./datasourceSecret.cjs')
const { backupAndResetDataSource } = require('./datasourceRecovery.cjs')
const { createStartupGate } = require('./startupGate.cjs')
const { generateStartupToken, matchesStartupToken } = require('./startupToken.cjs')
const { resolveJavaDecision } = require('./javaResolver.cjs')
const { detectJreArch } = require('./jreArch.cjs')
const { findBootJar } = require('./jarLocator.cjs')
const { resolveBackendLaunch } = require('./backendLaunch.cjs')
const { stageDevelopmentJar } = require('./runtimeJar.cjs')
const { createCloseGuard, DEFAULT_QUERY_TIMEOUT_MS } = require('./closeGuard.cjs')
const { registerRendererRecovery } = require('./rendererRecovery.cjs')
const { enableGpuSafeMode, buildGpuSafeModeRelaunchArgs, isGpuChildProcessFailure } = require('./gpuSafeMode.cjs')
const { inspectWindowsRendererRuntime, isWindowsDllNotFoundExit, buildRendererDependencyFailureMessage } = require('./windowsRendererRuntime.cjs')
const { buildAppMenuTemplate } = require('./appMenu.cjs')
const { isReloadShortcut } = require('./reloadShortcuts.cjs')
const { createRendererLogger } = require('./rendererLog.cjs')
const { buildDiagnosticBundle } = require('./diagnosticBundle.cjs')
const { configureNativeDiagnostics, createNativeDiagnosticRecorder } = require('./nativeDiagnostics.cjs')
const {
  mcpEndpointFilePath,
  generateInstanceId,
  buildMcpEndpointRecord,
  writeMcpEndpointAtomic,
  readMcpEndpoint,
  removeMcpEndpointIfOwned,
  publicEndpointView,
} = require('./mcpEndpoint.cjs')
const { connectMcpClient } = require('./mcpConnectRunner.cjs')
const { prepareMcpConnectInput, previewMcpConnect } = require('./mcpConnectIpc.cjs')
const { scanSqlDirectory, readSqlFile, writeSqlFile } = require('./localSqlFiles.cjs')

// 私有根目录启用时把 Electron 配置与后端运行数据统一外置；未配置时保持 ~/.magic-sql-ai。
const runtimePaths = resolveRuntimePaths({ env: process.env, homeDir: os.homedir() })
const { userDataDir, logDir } = runtimePaths
app.setPath('userData', userDataDir)
if (process.platform === 'win32') {
  app.setAppUserModelId('com.magicsqlai.app')
}
try { fs.mkdirSync(logDir, { recursive: true }) } catch (e) { /* ignore */ }
const mainLogPath = path.join(logDir, 'electron-main.log')
const mainLogBackupPath = path.join(logDir, 'electron-main.log.1')
const MAIN_LOG_MAX_BYTES = 10 * 1024 * 1024
const originalConsole = {
  log: console.log.bind(console),
  warn: console.warn.bind(console),
  error: console.error.bind(console),
}
let consolePassthroughEnabled = !app.isPackaged

function formatLogArg(arg) {
  if (arg instanceof Error) return arg.stack || arg.message
  if (typeof arg === 'string') return arg
  try {
    return JSON.stringify(arg)
  } catch {
    return String(arg)
  }
}

function rotateMainLogIfNeeded(incomingBytes) {
  try {
    const currentBytes = fs.existsSync(mainLogPath) ? fs.statSync(mainLogPath).size : 0
    if (currentBytes + incomingBytes <= MAIN_LOG_MAX_BYTES) return
    try { fs.rmSync(mainLogBackupPath, { force: true }) } catch { /* ignore */ }
    try { fs.renameSync(mainLogPath, mainLogBackupPath) } catch { /* ignore */ }
  } catch {
    // Rotation failures must never prevent logging or app startup.
  }
}

function appendMainLog(level, args) {
  try {
    const line = `[${new Date().toISOString()}] [${level}] ${args.map(formatLogArg).join(' ')}\n`
    rotateMainLogIfNeeded(Buffer.byteLength(line, 'utf8'))
    fs.appendFileSync(mainLogPath, line, 'utf8')
  } catch {
    // Logging must never prevent app startup.
  }
}

function isBrokenPipeError(err) {
  return err && (err.code === 'EPIPE' || err.errno === -4047)
}

function handleConsoleStreamError(err) {
  if (isBrokenPipeError(err)) {
    consolePassthroughEnabled = false
    appendMainLog('WARN', ['[Main] Console pipe closed; file logging remains active'])
    return
  }
  appendMainLog('ERROR', ['[Main] Console stream error:', err])
}

function writeOriginalConsole(level, args) {
  if (!consolePassthroughEnabled) return
  try {
    originalConsole[level](...args)
  } catch (err) {
    if (isBrokenPipeError(err)) {
      consolePassthroughEnabled = false
      appendMainLog('WARN', ['[Main] Console pipe closed; file logging remains active'])
      return
    }
    appendMainLog('ERROR', ['[Main] Console write failed:', err])
  }
}

function installMainLogger() {
  if (console.__magicDbLoggerInstalled) return
  console.__magicDbLoggerInstalled = true

  process.stdout?.on?.('error', handleConsoleStreamError)
  process.stderr?.on?.('error', handleConsoleStreamError)

  ;['log', 'warn', 'error'].forEach((level) => {
    console[level] = (...args) => {
      appendMainLog(level.toUpperCase(), args)
      writeOriginalConsole(level, args)
    }
  })

  process.on('uncaughtException', (err) => {
    appendMainLog('ERROR', ['[Main] Uncaught exception:', err])
  })
  process.on('unhandledRejection', (reason) => {
    appendMainLog('ERROR', ['[Main] Unhandled rejection:', reason])
  })
}

installMainLogger()
const nativeDiagnosticConfig = configureNativeDiagnostics({ app, crashReporter, logDir, log: console.log })
const nativeDiagnosticRecorder = createNativeDiagnosticRecorder({
  app,
  crashReporter,
  nativeConfig: nativeDiagnosticConfig,
  logDir,
  log: console.warn,
})
const gpuSafeModeEnabled = enableGpuSafeMode(app, { argv: process.argv, log: console.warn })

function describeMainProcessError(error) {
  if (error instanceof Error) {
    return { name: error.name, message: error.message, stack: error.stack, code: error.code }
  }
  return { message: String(error) }
}

process.on('uncaughtExceptionMonitor', (error, origin) => {
  void nativeDiagnosticRecorder.record('main-uncaught-exception', {
    details: { origin, error: describeMainProcessError(error) },
    includeWindowsEvidence: process.platform === 'win32',
  })
})
process.on('unhandledRejection', (reason) => {
  void nativeDiagnosticRecorder.record('main-unhandled-rejection', {
    details: { error: describeMainProcessError(reason) },
  })
})

// 渲染进程日志落盘到独立文件。生产版 devTools 已关闭（webPreferences.devTools = isDev），
// 若不落盘，渲染侧的报错与未捕获异常对用户和支持人员完全不可见——
// 这是历史上白屏类反馈无法定位的直接原因。独立文件是为了不与启动诊断抢轮转窗口。
const rendererLogger = createRendererLogger({ logDir })

const runtimeSettingsPath = path.join(userDataDir, 'runtime-settings.json')
const DEFAULT_RUNTIME_SETTINGS = {
  backendMaxHeapMode: 'auto',
  backendMaxHeapMb: null,
}
const BACKEND_HEAP_PRESETS_MB = [1024, 2048, 4096, 6144, 8192]

// 只看 app.isPackaged：用户环境若恰好存在 NODE_ENV=development，
// 打包版会错误退化到 dev 分支（找系统 java、定位源码目录的 jar），报错信息极具迷惑性。
const isDev = !app.isPackaged
const BACKEND_PORT = parseInt(process.env.BACKEND_PORT || '18080', 10)
const BACKEND_STARTUP_TIMEOUT = 60000
const BACKEND_POLL_INTERVAL = 500

let mainWindow = null
let splashWindow = null
let tray = null
let javaProcess = null
let backendPort = BACKEND_PORT
let backendReady = false
let isQuitting = false
let quitStarted = false
let gpuSafeModeRelaunchStarted = false
let activeRuntimeSettings = null
let activeStartupToken = null
// MCP stdio bridge 的发现文件状态。instanceId 每次进程启动生成一次，用于确保
// 退出清理只删自己写的那份（应用重启时新旧进程有重叠窗口，无条件删除会把
// 新实例的 endpoint 删掉，bridge 随后只能报 waiting_for_app）。
const mcpInstanceId = generateInstanceId()
let mcpEndpointWritten = false
let mcpEndpointOwnerPid = null
let mcpEndpointStartedAt = null
let mcpEndpointLastError = ''
const closeGuard = createCloseGuard()
let startupGate = null
let startupStartedAt = null
let lastStartupState = null
let pendingStartupFailureAction = null
let pendingStartupFailureError = null
let startupRecoveryInProgress = false
const activeFileDownloads = new Map()

// ========== 端口工具 ==========

// ========== Runtime settings ==========

function getSystemMemoryInfo() {
  const totalMemoryMb = Math.floor(os.totalmem() / 1024 / 1024)
  return {
    totalMemoryMb,
    defaultJvmMaxHeapMb: Math.floor(totalMemoryMb * 0.25),
    maxRecommendedHeapMb: Math.max(512, Math.min(32768, Math.floor(totalMemoryMb * 0.75))),
    presetsMb: BACKEND_HEAP_PRESETS_MB,
  }
}

function normalizeHeapMb(value) {
  const n = Number(value)
  const { maxRecommendedHeapMb } = getSystemMemoryInfo()
  if (!Number.isFinite(n)) return null
  const mb = Math.round(n)
  if (mb < 512 || mb > maxRecommendedHeapMb) return null
  return mb
}

function normalizeRuntimeSettings(input = {}) {
  const raw = input && typeof input === 'object' ? input : {}
  const mode = raw.backendMaxHeapMode
  if (mode === 'preset') {
    const mb = normalizeHeapMb(raw.backendMaxHeapMb)
    if (mb && BACKEND_HEAP_PRESETS_MB.includes(mb)) {
      return { backendMaxHeapMode: 'preset', backendMaxHeapMb: mb }
    }
  }
  if (mode === 'custom') {
    const mb = normalizeHeapMb(raw.backendMaxHeapMb)
    if (mb) return { backendMaxHeapMode: 'custom', backendMaxHeapMb: mb }
  }
  return { ...DEFAULT_RUNTIME_SETTINGS }
}

function readRuntimeSettings() {
  try {
    if (!fs.existsSync(runtimeSettingsPath)) return { ...DEFAULT_RUNTIME_SETTINGS }
    return normalizeRuntimeSettings(JSON.parse(fs.readFileSync(runtimeSettingsPath, 'utf8')))
  } catch (e) {
    console.warn('[Runtime] Failed to read runtime settings:', e.message)
    return { ...DEFAULT_RUNTIME_SETTINGS }
  }
}

function saveRuntimeSettings(settings) {
  const normalized = normalizeRuntimeSettings(settings)
  fs.mkdirSync(userDataDir, { recursive: true })
  fs.writeFileSync(runtimeSettingsPath, JSON.stringify(normalized, null, 2), 'utf8')
  return normalized
}

function getBackendJvmArgs(projectDir, runtimeSettings) {
  return buildBackendJvmArgs(projectDir, runtimeSettings)
}

function findAvailablePort(startPort) {
  return new Promise((resolve, reject) => {
    const server = net.createServer()
    server.listen(startPort, '127.0.0.1', () => {
      const port = server.address().port
      server.close(() => resolve(port))
    })
    server.on('error', () => {
      if (startPort < 65535) resolve(findAvailablePort(startPort + 1))
      else reject(new Error('No available port'))
    })
  })
}

function pollBackendReady(port, expectedToken) {
  return new Promise((resolve, reject) => {
    const start = Date.now()
    function check() {
      if (isQuitting) return reject(new Error('App quitting'))
      isBackendCompatible(port, expectedToken).then((compatible) => {
        if (compatible) return resolve(true)
        if (Date.now() - start > BACKEND_STARTUP_TIMEOUT) {
          return reject(new Error(`Backend startup timeout (${BACKEND_STARTUP_TIMEOUT}ms)`))
        }
        setTimeout(check, BACKEND_POLL_INTERVAL)
      }).catch(() => {
        if (Date.now() - start > BACKEND_STARTUP_TIMEOUT) {
          return reject(new Error(`Backend startup timeout (${BACKEND_STARTUP_TIMEOUT}ms)`))
        }
        setTimeout(check, BACKEND_POLL_INTERVAL)
      })
    }
    check()
  })
}

function requestBackendShutdown(port, startupToken, timeout = 1500) {
  return new Promise((resolve) => {
    if (!port || !startupToken) return resolve(false)

    let settled = false
    const finish = (result) => {
      if (settled) return
      settled = true
      resolve(result)
    }

    const req = http.request(`http://127.0.0.1:${port}/api/system/shutdown`, {
      method: 'POST',
      headers: { 'X-Magic-Startup-Token': startupToken },
    }, (res) => {
      res.resume()
      res.on('end', () => finish(res.statusCode >= 200 && res.statusCode < 300))
    })
    req.on('error', () => finish(false))
    req.setTimeout(timeout, () => {
      req.destroy()
      finish(false)
    })
    req.end()
  })
}

function waitForProcessExit(child, timeout = 2500) {
  return new Promise((resolve) => {
    if (!child || child.exitCode !== null) return resolve(true)

    let settled = false
    const finish = (exited) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      child.removeListener('exit', onExit)
      resolve(exited)
    }
    const onExit = () => finish(true)
    const timer = setTimeout(() => finish(false), timeout)
    child.once('exit', onExit)
  })
}

function getJson(port, pathName, timeout = 2000) {
  return new Promise((resolve) => {
    const req = http.get(`http://127.0.0.1:${port}${pathName}`, (res) => {
      let raw = ''
      res.setEncoding('utf8')
      res.on('data', (chunk) => { raw += chunk })
      res.on('end', () => {
        try {
          resolve(JSON.parse(raw))
        } catch {
          resolve(null)
        }
      })
    })
    req.on('error', () => resolve(null))
    req.setTimeout(timeout, () => {
      req.destroy()
      resolve(null)
    })
  })
}

async function isBackendCompatible(port, expectedToken) {
  const dbTypes = await getJson(port, '/api/db-types')
  if (!dbTypes || dbTypes.code !== 200) return false
  const authStatus = await getJson(port, '/api/users/bootstrap')
  const shapeOk = Boolean(
    authStatus &&
    authStatus.code === 200 &&
    authStatus.data &&
    typeof authStatus.data.initialized === 'boolean'
  )
  if (!shapeOk) return false
  if (!expectedToken) return true

  // 接口结构兼容不代表就是本次启动的子进程：端口探测释放到 Java 真正 bind 之间
  // 存在竞争窗口，必须用启动令牌确认响应来自本次 spawn 的实例。
  const instance = await getJson(port, '/api/system/instance')
  const tokenOk = matchesStartupToken(instance && instance.data, expectedToken)
  if (!tokenOk) {
    console.warn(`[Backend] Health check reached port ${port} but startup token mismatch (other process?)`)
  }
  return tokenOk
}

// ========== Java 进程管理 ==========

function getJavaExecutableName() {
  return process.platform === 'win32' ? 'java.exe' : 'java'
}

function findJavaInDirectory(rootDir, exeName, depth = 0) {
  if (!rootDir || depth > 3 || !fs.existsSync(rootDir)) return null

  const directPath = path.join(rootDir, 'bin', exeName)
  if (fs.existsSync(directPath)) return directPath

  let entries = []
  try {
    entries = fs.readdirSync(rootDir, { withFileTypes: true })
  } catch {
    return null
  }

  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    const found = findJavaInDirectory(path.join(rootDir, entry.name), exeName, depth + 1)
    if (found) return found
  }

  return null
}

function getBundledJreDir() {
  if (isDev) return null
  return path.join(process.resourcesPath, 'jre')
}

function getExpectedBundledJavaPath() {
  const jreDir = getBundledJreDir()
  return jreDir ? path.join(jreDir, 'bin', getJavaExecutableName()) : null
}

function getBundledJavaPath() {
  const jreDir = getBundledJreDir()
  if (!jreDir) return null
  return findJavaInDirectory(jreDir, getJavaExecutableName())
}

// 打包模式内嵌 JRE 缺失时抛出的类型化错误：携带诊断路径，供上层展示可恢复错误页
// （打开安装目录 / 打开日志 / 退出），而不是静默回退系统 java 掩盖打包缺陷。
class BundledJavaMissingError extends Error {
  constructor(detail) {
    super('Bundled Java runtime not found; refusing to start backend with system Java in packaged mode')
    this.name = 'BundledJavaMissingError'
    this.code = 'BUNDLED_JAVA_MISSING'
    this.jreDir = detail && detail.jreDir
    this.expectedJavaPath = detail && detail.expectedJavaPath
  }
}

// 内嵌 JRE 架构与本机不符时抛出：spawn 这样的 java 只会得到 errno -86
// ("Unknown system error -86")，预检阶段拦下来才能给出可读的修复指引。
class BundledJavaArchMismatchError extends Error {
  constructor(detail) {
    super(`Bundled Java runtime architecture (${detail && detail.bundledJavaArch}) does not match this machine (${detail && detail.processArch})`)
    this.name = 'BundledJavaArchMismatchError'
    this.code = 'BUNDLED_JAVA_ARCH_MISMATCH'
    this.jreDir = detail && detail.jreDir
    this.expectedJavaPath = detail && detail.expectedJavaPath
    this.bundledJavaArch = detail && detail.bundledJavaArch
    this.processArch = detail && detail.processArch
  }
}

// 内嵌 JRE 架构探测结果缓存：每次启动只嗅探一次（读 release 或 Mach-O 头）。
let cachedBundledJavaArch
function getBundledJavaArch() {
  if (cachedBundledJavaArch !== undefined) return cachedBundledJavaArch
  const jreDir = getBundledJreDir()
  cachedBundledJavaArch = jreDir ? detectJreArch(jreDir) : null
  return cachedBundledJavaArch
}

// 计算 Java 解析决策（纯决策委托给 javaResolver，文件存在性与架构在此侧探测后传入）。
function getJavaDecision() {
  return resolveJavaDecision({
    isDev,
    bundledJavaPath: getBundledJavaPath(),
    expectedBundledJavaPath: getExpectedBundledJavaPath(),
    bundledJreDir: getBundledJreDir(),
    bundledJavaArch: isDev ? null : getBundledJavaArch(),
    processArch: process.arch,
  })
}

// 返回可用的 java 路径；打包模式内嵌缺失/架构错配时抛类型化错误（绝不回退系统 java）。
function getJavaPath() {
  const decision = getJavaDecision()
  if (decision.source === 'missing') {
    console.error(`[Backend] Bundled Java not found under ${decision.error.jreDir}; refusing to fall back to system Java (packaged mode)`)
    throw new BundledJavaMissingError(decision.error)
  }
  if (decision.source === 'arch-mismatch') {
    console.error(`[Backend] Bundled Java arch ${decision.error.bundledJavaArch} != process arch ${decision.error.processArch}; refusing to spawn (would fail with errno -86 / EBADARCH)`)
    throw new BundledJavaArchMismatchError(decision.error)
  }
  return decision.javaPath
}

function getJarPath() {
  if (isDev) {
    // 开发模式用文件发现定位 boot jar，不拼死版本号；0/多候选时抛错（见 jarLocator）。
    const targetDir = path.join(__dirname, '..', '..', 'magic-sql-ai-server', 'target')
    return findBootJar(targetDir)
  }
  return path.join(process.resourcesPath, 'backend', 'app.jar')
}

// 安装版后端解包目录（resources/backend/runtime）。摊平 classpath 启动比 -jar 快约 2.4s，
// 依据与铁律见 backendLaunch.cjs 文件头。开发模式不解包，仍走 -jar。
function getBackendRuntimeDir() {
  if (isDev) return null
  return path.join(process.resourcesPath, 'backend', 'runtime')
}

// @argfile 写在后端工作目录下：路径稳定、随卸载清理，且不需要写入 resources（安装目录可能只读）。
function getBackendArgfilePath() {
  return path.join(runtimePaths.backendWorkDir, 'backend-classpath.args')
}

function getBackendWorkingDirectory() {
  fs.mkdirSync(runtimePaths.backendWorkDir, { recursive: true })
  return runtimePaths.backendWorkDir
}

function getStartupDiagnostics() {
  // 诊断信息用于日志与错误页，绝不能因内嵌 Java 缺失而抛出——改用决策对象安全取值。
  const javaDecision = getJavaDecision()
  const javaPath = javaDecision.javaPath
  // jar 定位在开发模式可能因产物缺失/多候选抛错；诊断信息不得因此中断，降级为错误说明。
  let jarPath = null
  let jarPathError = null
  try {
    jarPath = getJarPath()
  } catch (e) {
    jarPathError = e.message
  }
  const backendWorkDir = getBackendWorkingDirectory()
  const expectedJavaPath = getExpectedBundledJavaPath()
  const windowsRendererRuntime = inspectWindowsRendererRuntime({ isPackaged: app.isPackaged })

  return {
    appVersion: app.getVersion(),
    isPackaged: app.isPackaged,
    isDev,
    platform: process.platform,
    arch: process.arch,
    osRelease: os.release(),
    osVersion: typeof os.version === 'function' ? os.version() : null,
    windowsRendererRuntime,
    nativeDiagnostics: {
      ...nativeDiagnosticConfig,
      ...nativeDiagnosticRecorder.paths,
    },
    commandLine: process.argv,
    pid: process.pid,
    execPath: process.execPath,
    resourcesPath: process.resourcesPath,
    appPath: app.getAppPath(),
    cwd: process.cwd(),
    userDataDir,
    logDir,
    mainLogPath,
    backendPort: BACKEND_PORT,
    currentBackendPort: backendPort,
    backendWorkDir,
    backendWorkDirExists: fs.existsSync(backendWorkDir),
    javaSource: javaDecision.source,
    javaPath,
    javaPathExists: javaPath === 'java' ? 'system PATH lookup' : (javaPath ? fs.existsSync(javaPath) : false),
    bundledJavaArch: isDev ? null : getBundledJavaArch(),
    expectedBundledJavaPath: expectedJavaPath,
    expectedBundledJavaPathExists: expectedJavaPath ? fs.existsSync(expectedJavaPath) : null,
    jarPath,
    jarPathError,
    jarPathExists: jarPath ? fs.existsSync(jarPath) : false,
    runtimeSettingsPath,
    runtimeSettingsPathExists: fs.existsSync(runtimeSettingsPath),
    node: process.versions.node,
    electron: process.versions.electron,
    chrome: process.versions.chrome,
  }
}

function logStartupDiagnostics(stage) {
  console.log(`[Main] ${stage} diagnostics: ${JSON.stringify(getStartupDiagnostics(), null, 2)}`)
}

function emitStartupState(stage, message, detail = '', status = 'running', errorCode = '') {
  const elapsedMs = startupStartedAt ? Date.now() - startupStartedAt : 0
  lastStartupState = {
    stage,
    message,
    detail,
    status,
    errorCode,
    elapsedMs,
    logDir,
    mainLogPath,
    backendBootLogPath: path.join(logDir, 'backend-boot.log'),
    installDir: getInstallDir(),
    backendPort,
  }
  console.log(`[Startup] ${stage} ${status} (+${elapsedMs}ms): ${message}`)
  if (splashWindow && !splashWindow.isDestroyed()) {
    try { splashWindow.webContents.send('startup:state', lastStartupState) } catch { /* ignore */ }
  }
}

function emitStartupError(error) {
  const failedStage = lastStartupState && lastStartupState.stage ? lastStartupState.stage : 'unknown'
  const errorCode = error && error.code ? error.code : ''
  const message = errorCode === 'DATASOURCE_SECRET_MIGRATION_REQUIRED'
    ? '旧的本地配置需要恢复后才能继续启动'
    : (error && error.message ? error.message : String(error))
  const detail = [`失败阶段: ${failedStage}`, '', formatBackendStartError(error)].join('\n')
  emitStartupState(failedStage, message, detail, 'error', errorCode)
}

function resolveStartupFailureAction(action) {
  if (!pendingStartupFailureAction) return false
  const resolve = pendingStartupFailureAction
  pendingStartupFailureAction = null
  pendingStartupFailureError = null
  resolve(action)
  return true
}

function requestBackendStartFailureAction(error) {
  if (splashWindow && !splashWindow.isDestroyed()) {
    splashWindow.show()
    splashWindow.focus()
    pendingStartupFailureError = error
    return new Promise((resolve) => { pendingStartupFailureAction = resolve })
  }
  return showBackendStartFailureDialog(error)
}

// 安装目录（打包模式为可执行文件所在目录；开发模式回退到客户端项目根）。
function getInstallDir() {
  if (isDev) return path.join(__dirname, '..')
  try {
    return path.dirname(app.getPath('exe'))
  } catch {
    return process.resourcesPath
  }
}

const ARCH_LABELS = { x64: 'Intel (x64)', arm64: 'Apple Silicon (arm64)' }
function describeArch(arch) {
  if (!arch) return '未知'
  return ARCH_LABELS[arch] || arch
}

function formatBackendStartError(error) {
  const message = error && error.message ? error.message : String(error)
  const errorCode = error && error.code ? error.code : ''
  if (errorCode === 'DATASOURCE_SECRET_MIGRATION_REQUIRED') {
    return [
      '无法读取现有本地数据源配置。',
      '',
      '检测到旧的本地元数据库文件，但没有找到对应的持久化密钥。为避免用随机密钥破坏旧配置，启动已停止。',
      '普通用户可选择“备份并重置本地配置”：程序会先备份旧元数据库，再创建新的本地连接与设置配置。',
      '如果需要保留旧配置并且仍有原密钥，请先退出应用，设置 MAGIC_SQL_AI_DATASOURCE_SECRET 后重新启动。',
      '',
      `备份根目录: ${path.join(userDataDir, 'recovery-backups')}`,
      `启动调试日志: ${mainLogPath}`,
    ].join('\n')
  }

  const isJavaMissing = errorCode === 'BUNDLED_JAVA_MISSING'
  const isArchMismatch = errorCode === 'BUNDLED_JAVA_ARCH_MISMATCH'
  const lines = [
    '无法启动 MagicDB Studio 后端服务:',
    message,
    '',
    `安装目录: ${getInstallDir()}`,
    `启动调试日志: ${mainLogPath}`,
    `后端启动日志: ${path.join(logDir, 'backend-boot.log')}`,
  ]

  if (!isDev) {
    const bundledJreDir = (error && error.jreDir) || getBundledJreDir()
    const expectedJavaPath = (error && error.expectedJavaPath) || getExpectedBundledJavaPath()
    lines.push(
      '',
      `内置 Java 目录: ${bundledJreDir}`,
      `预期 java 路径: ${expectedJavaPath}`,
      `当前是否存在: ${expectedJavaPath && fs.existsSync(expectedJavaPath) ? '是' : '否'}`
    )
    if (isJavaMissing) {
      lines.push(
        '',
        '安装包内置的 Java 运行时缺失或损坏，已停止启动后端，以避免使用不兼容的系统 Java 掩盖打包问题。'
      )
    }
    if (isArchMismatch) {
      lines.push(
        '',
        `内置 Java 架构: ${describeArch(error.bundledJavaArch)}`,
        `本机架构: ${describeArch(error.processArch)}`,
        '',
        '这个安装包内置的 Java 运行时不是本机架构，无法运行。请下载与本机匹配的安装包：',
        `  Apple Silicon (M 系列) → arm64 版本`,
        `  Intel → x64 版本`
      )
    } else {
      lines.push(
        '',
        '请卸载旧版本后重新安装最新安装包；如果仍然缺失，请检查杀毒软件隔离记录。'
      )
    }
  } else {
    lines.push('', '请确认系统 PATH 中已安装 Java 17 或更高版本。')
  }

  return lines.join('\n')
}

function hasPendingDataSourceRecovery() {
  return Boolean(
    pendingStartupFailureAction
    && pendingStartupFailureError?.code === 'DATASOURCE_SECRET_MIGRATION_REQUIRED'
  )
}

async function confirmAndRecoverDataSource({ requirePendingFailure = false } = {}) {
  const backupRoot = path.join(userDataDir, 'recovery-backups')
  const confirmation = await dialog.showMessageBox({
    type: 'warning',
    title: '备份并重置本地配置',
    message: '确定要备份并重置本地连接与设置配置吗？',
    detail: [
      '此操作会把旧的 MagicDB H2 元数据库文件移动到备份目录，然后使用新的本地元数据库启动。',
      '数据源连接、工作台设置等本地元数据将重置；业务数据库、导出文件、驱动、日志和其他备份不会被修改。',
      '',
      `旧元数据库备份位置: ${backupRoot}`,
    ].join('\n'),
    buttons: ['取消', '备份并重置'],
    defaultId: 0,
    cancelId: 0,
    noLink: true,
  })
  if (confirmation.response !== 1) return { success: false, canceled: true }
  if (requirePendingFailure && !hasPendingDataSourceRecovery()) {
    return { success: false, canceled: true, error: '启动错误状态已变化，未修改本地配置。' }
  }

  const result = backupAndResetDataSource({
    dataDir: runtimePaths.dataDir,
    userDataDir,
  })
  console.log(`[Startup] Local data source metadata backed up to ${result.backupDir}`)
  return result
}

// 展示可操作的后端启动失败对话框；密钥迁移错误额外提供受控的备份重置入口。
async function showBackendStartFailureDialog(error) {
  const detail = formatBackendStartError(error)
  const installDir = getInstallDir()
  const isJavaMissing = Boolean(error && error.code === 'BUNDLED_JAVA_MISSING')
  const isArchMismatch = Boolean(error && error.code === 'BUNDLED_JAVA_ARCH_MISMATCH')
  const isSecretMigrationRequired = Boolean(error && error.code === 'DATASOURCE_SECRET_MIGRATION_REQUIRED')
  const title = isArchMismatch
    ? '安装包架构不匹配'
    : isJavaMissing ? '缺少内置 Java 运行时' : '后端启动失败'
  const summary = isArchMismatch
    ? `这个安装包内置的 Java 是 ${describeArch(error.bundledJavaArch)}，与本机 ${describeArch(error.processArch)} 不匹配。`
    : isJavaMissing
      ? '安装包内置的 Java 运行时缺失或损坏，已停止启动后端。'
      : isSecretMigrationRequired
        ? '旧的本地元数据库缺少对应的持久化密钥。'
        : '无法启动 MagicDB Studio 后端服务。'
  const buttons = isSecretMigrationRequired
    ? ['退出', '重试', '备份并重置本地配置', '打开日志目录', '打开安装目录']
    : ['退出', '重试', '打开日志目录', '打开安装目录']

  // dialog 在极少数环境不可用时兜底为 errorBox，保证不抛出。
  for (;;) {
    let response = 0
    try {
      const result = await dialog.showMessageBox({
        type: 'error',
        title,
        message: summary,
        detail,
        buttons,
        defaultId: 0,
        cancelId: 0,
        noLink: true,
      })
      response = result.response
    } catch (e) {
      console.warn('[Startup] showMessageBox failed, falling back to errorBox:', e.message)
      try { dialog.showErrorBox(title, detail) } catch { /* ignore */ }
      return
    }
    if (response === 1) return 'retry'
    if (isSecretMigrationRequired && response === 2) {
      try {
        const recovery = await confirmAndRecoverDataSource()
        if (recovery.success) return 'retry'
      } catch (recoveryError) {
        console.error('[Startup] Data source recovery failed:', recoveryError)
        try {
          await dialog.showMessageBox({
            type: 'error',
            title: '本地配置重置失败',
            message: '旧元数据库未能安全备份，应用不会继续启动。',
            detail: recoveryError && recoveryError.message ? recoveryError.message : String(recoveryError),
            buttons: ['返回'],
            defaultId: 0,
            noLink: true,
          })
        } catch { /* The original startup dialog remains the fallback. */ }
      }
      continue
    }
    const logResponse = isSecretMigrationRequired ? 3 : 2
    const installResponse = isSecretMigrationRequired ? 4 : 3
    if (response === logResponse) { try { await shell.openPath(logDir) } catch { /* ignore */ } continue }
    if (response === installResponse) { try { await shell.openPath(installDir) } catch { /* ignore */ } continue }
    return 'exit'
  }
}

// 冷启动阶段（尚未 backendReady）内绑定失败允许重试的最大尝试次数。
const MAX_BACKEND_START_ATTEMPTS = 3

// onSpawned: 后端进程已 spawn（或已确认复用现有后端）后立即回调，此时 backendPort 已确定。
// 用于并行启动——让主窗口在 JVM 冷启动期间就开始渲染，而不必等后端完全就绪。
// ========== MCP endpoint 发现文件 ==========

// stdio bridge 只在"用当前平台的安装版真实跑通过 spawn + initialize"的平台上对用户
// 声明可用。未验证平台仍可用 HTTP 直连（P0 能力），设置页据此隐藏 stdio 配置。
const MCP_STDIO_VERIFIED_PLATFORMS = ['win32-x64']

function currentPlatformKey() {
  return `${process.platform}-${process.arch}`
}

function isMcpStdioVerifiedPlatform() {
  return MCP_STDIO_VERIFIED_PLATFORMS.includes(currentPlatformKey())
}

/**
 * bridge 脚本绝对路径。
 *
 * 安装版走 extraResources 拷出的 resources/mcp-bridge/，绝不能指向 app.asar 内部——
 * asar 里的文件没有真实文件系统路径，Electron 以 RunAsNode 方式执行会直接失败。
 */
function getMcpBridgePath() {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'mcp-bridge', 'mcp-stdio.cjs')
    : path.join(__dirname, 'mcp-bridge', 'mcp-stdio.cjs')
}

/**
 * 后端 ready 后写 endpoint 文件，让 bridge 能发现动态端口与启动令牌。
 *
 * 失败只记日志、不抛：MCP 是附加能力，写不了发现文件不该拖垮应用启动（§16.2 规则 10）。
 * 日志里绝不能出现 authToken。
 */
function writeMcpEndpointFile(reason) {
  const filePath = mcpEndpointFilePath(os.homedir())
  try {
    // pid 用后端子进程；开发态复用外部后端时没有子进程，退回主进程 pid，
    // 归属判定仍然成立（写和删都用同一个 pid）
    const ownerPid = javaProcess && javaProcess.pid ? javaProcess.pid : process.pid
    if (!mcpEndpointStartedAt) mcpEndpointStartedAt = new Date().toISOString()
    const record = buildMcpEndpointRecord({
      port: backendPort,
      pid: ownerPid,
      instanceId: mcpInstanceId,
      authToken: activeStartupToken || '',
      serverVersion: app.getVersion(),
      startedAt: mcpEndpointStartedAt,
    })
    writeMcpEndpointAtomic(filePath, record)
    mcpEndpointWritten = true
    mcpEndpointOwnerPid = ownerPid
    mcpEndpointLastError = ''
    console.log(`[MCP] Endpoint file written (${reason}): port=${backendPort} pid=${ownerPid}`)
  } catch (e) {
    mcpEndpointLastError = e && e.message ? e.message : String(e)
    console.warn(`[MCP] Failed to write endpoint file at ${filePath}: ${mcpEndpointLastError}`)
  }
}

/** 退出清理。只删归属本实例的文件；崩溃残留由 bridge 侧 stale 检测兜底。 */
function cleanupMcpEndpointFile() {
  if (!mcpEndpointWritten) return
  const filePath = mcpEndpointFilePath(os.homedir())
  try {
    const removed = removeMcpEndpointIfOwned(filePath, mcpInstanceId, mcpEndpointOwnerPid)
    if (removed) console.log('[MCP] Endpoint file removed')
  } catch (e) {
    console.warn(`[MCP] Failed to remove endpoint file: ${e && e.message ? e.message : e}`)
  }
  mcpEndpointWritten = false
}

/** 给渲染进程的运行时信息。不含 authToken——settings 页只需要知道有没有。 */
function getMcpRuntimeInfo() {
  const filePath = mcpEndpointFilePath(os.homedir())
  const record = readMcpEndpoint(filePath)
  return {
    httpEndpoint: `http://127.0.0.1:${backendPort}/api/mcp`,
    backendPort,
    backendReady,
    packaged: app.isPackaged,
    execPath: process.execPath,
    bridgePath: getMcpBridgePath(),
    bridgeExists: fs.existsSync(getMcpBridgePath()),
    endpointFile: filePath,
    endpointRecord: publicEndpointView(record),
    platform: currentPlatformKey(),
    stdioVerified: isMcpStdioVerifiedPlatform(),
    appVersion: app.getVersion(),
    lastEndpointError: mcpEndpointLastError,
  }
}

/** 诊断：逐项判定，给出 §17.4 的 runtime 状态。 */
function diagnoseMcp() {
  const info = getMcpRuntimeInfo()
  const checks = []
  let status = 'ready'

  if (!info.bridgeExists) {
    status = 'packaging_error'
    checks.push({ name: 'bridge-script', ok: false, detail: `not found: ${info.bridgePath}` })
  } else {
    checks.push({ name: 'bridge-script', ok: true, detail: info.bridgePath })
  }

  checks.push({ name: 'backend-ready', ok: info.backendReady, detail: `port ${info.backendPort}` })
  if (!info.backendReady && status === 'ready') status = 'backend_unreachable'

  const hasEndpointFile = Boolean(info.endpointRecord)
  checks.push({
    name: 'endpoint-file',
    ok: hasEndpointFile,
    detail: hasEndpointFile ? info.endpointFile : `missing or invalid: ${info.endpointFile}`,
  })
  if (!hasEndpointFile && status === 'ready') {
    status = mcpEndpointLastError ? 'packaging_error' : 'waiting_for_app'
  }

  checks.push({
    name: 'stdio-platform-verified',
    ok: info.stdioVerified,
    detail: info.stdioVerified ? info.platform : `${info.platform} not verified with an installed build`,
  })

  return {
    status,
    endpoint: info.httpEndpoint,
    endpointFile: info.endpointFile,
    lastErrorCode: mcpEndpointLastError ? 'MCP_ENDPOINT_WRITE_FAILED' : '',
    checkedAt: new Date().toISOString(),
    checks,
    runtime: info,
  }
}

function startBackend(onSpawned) {
  const notifySpawned = () => { if (typeof onSpawned === 'function') { try { onSpawned() } catch (e) { console.warn('[Backend] onSpawned callback error:', e.message) } } }
  return new Promise(async (resolve, reject) => {
    if (isDev) {
      // 开发模式允许复用手动启动的后端；安装版必须启动随包后端，避免串用开发数据或掩盖打包问题。
      // 复用场景不强制启动令牌校验（该后端并非本进程 spawn，没有令牌）。
      const alreadyRunning = await new Promise((res) => {
        const req = http.get(`http://127.0.0.1:${BACKEND_PORT}/api/db-types`, () => res(true))
        req.on('error', () => res(false))
        req.setTimeout(2000, () => { req.destroy(); res(false) })
      })
      const compatibleBackend = alreadyRunning && await isBackendCompatible(BACKEND_PORT)
      if (alreadyRunning && !compatibleBackend) {
        console.log(`[Backend] Port ${BACKEND_PORT} is running an incompatible backend, starting a development backend`)
      }

      if (compatibleBackend) {
        console.log(`[Backend] Development backend already running on port ${BACKEND_PORT}, reusing`)
        backendPort = BACKEND_PORT
        backendReady = true
        activeRuntimeSettings = null
        // 复用的外部后端没有启动令牌，endpoint 文件只带 URL；bridge 会以无 token 方式连接
        activeStartupToken = null
        writeMcpEndpointFile('dev-reuse')
        notifySpawned()
        return resolve()
      }
    }

    // 预检 Java 运行时：打包模式内嵌 JRE 缺失属于不可重试的永久失败，
    // 必须在进入重试循环前直接拒绝，绝不回退系统 java（见 getJavaPath / javaResolver）。
    try {
      emitStartupState('check-jre', isDev ? 'Using system Java from PATH' : 'Checking bundled Java runtime')
      getJavaPath()
    } catch (e) {
      return reject(e)
    }

    let datasourceSecret
    try {
      emitStartupState('check-datasource-secret', 'Checking local data source secret')
      const resolvedSecret = resolveDataSourceSecret({
        env: process.env,
        userDataDir,
        dataDir: runtimePaths.dataDir,
      })
      datasourceSecret = resolvedSecret.secret
      console.log(`[Backend] Data source secret source: ${resolvedSecret.source}`)
    } catch (e) {
      return reject(e)
    }

    // 每次启动生成一次性高熵令牌，传给本次 spawn 的子进程；健康检查据此确认响应
    // 确实来自这个子进程，而不是端口竞争窗口内被其他进程抢占后误判的就绪。
    const startupToken = generateStartupToken()
    activeStartupToken = startupToken
    let spawnedNotified = false
    // 每次重试递增，供旧 attempt 的悬空 pollBackendReady 判断自己是否已被取代，
    // 避免其迟到的 resolve/reject 覆盖新 attempt 的结果。
    let generation = 0

    async function attempt(attemptNumber, previousPort) {
      const myGeneration = ++generation
      let candidatePort
      try {
        emitStartupState('find-port', `Finding available backend port from ${previousPort ? previousPort + 1 : BACKEND_PORT}`)
        candidatePort = await findAvailablePort(previousPort ? previousPort + 1 : BACKEND_PORT)
      } catch (e) {
        return reject(e)
      }
      backendPort = candidatePort

      const javaPath = getJavaPath()
      emitStartupState('locate-jar', 'Locating backend boot jar')
      // 安装版优先解包目录（摊平 classpath，实测快约 2.4s）；缺失时回退 -jar。
      // 开发模式没有解包目录，jarPath 走暂存 jar，行为不变。
      let sourceJarPath = null
      let jarLocateError = null
      try {
        sourceJarPath = getJarPath()
      } catch (e) {
        // 解包目录可用时 jar 缺失不该阻断启动，先记下来，由 resolveBackendLaunch 决定是否致命。
        jarLocateError = e
      }
      const jarPath = isDev && sourceJarPath
        ? stageDevelopmentJar(sourceJarPath, path.join(userDataDir, 'backend-dev-runtime'))
        : sourceJarPath
      const projectDir = getBackendWorkingDirectory()
      const runtimeSettings = readRuntimeSettings()
      activeRuntimeSettings = runtimeSettings

      let launch
      try {
        launch = resolveBackendLaunch({
          runtimeDir: getBackendRuntimeDir(),
          jarPath,
          argfilePath: getBackendArgfilePath(),
        })
      } catch (e) {
        // 两种产物都不可用。开发模式下 jar 定位错误更有诊断价值，优先抛它。
        return reject(jarLocateError || e)
      }

      if (launch.argfile) {
        try {
          fs.writeFileSync(launch.argfile.path, launch.argfile.content, 'utf8')
        } catch (e) {
          return reject(new Error(`无法写入后端 classpath 参数文件 ${launch.argfile.path}: ${e.message}`))
        }
      }
      if (launch.mode === 'exploded') {
        console.log(`[Backend] Launch mode: exploded classpath (${launch.libCount} libs, ordered by classpath.idx)`)
      } else {
        const why = launch.fallbackReason ? ` (fallback: ${launch.fallbackReason})` : ''
        console.log(`[Backend] Launch mode: boot jar${why}`)
      }

      const args = [
        ...getBackendJvmArgs(projectDir, runtimeSettings),
        `-Dmagic.startup.token=${startupToken}`,
        ...launch.args,
        `--spring.profiles.active=electron`,
        `--server.port=${backendPort}`,
        // 桌面端后端只服务本机渲染器，必须绑回环地址；
        // Spring Boot 默认绑 0.0.0.0，会把含 SQL 执行能力的 API 暴露给整个局域网。
        `--server.address=127.0.0.1`,
      ]

      console.log(`[Backend] Starting (attempt ${attemptNumber}/${MAX_BACKEND_START_ATTEMPTS}, token=${startupToken.slice(0, 8)}...): ${javaPath} ${args.join(' ')}`)
      console.log(`[Backend] Working directory: ${projectDir}`)
      emitStartupState('start-backend', `Starting backend attempt ${attemptNumber}/${MAX_BACKEND_START_ATTEMPTS} on port ${backendPort}`)

      try {
        javaProcess = spawn(javaPath, args, {
          cwd: projectDir,
          env: {
            ...process.env,
            ...buildBackendDirectoryEnv(runtimePaths),
            MAGIC_SQL_AI_DATASOURCE_SECRET: datasourceSecret,
            // 确保 AI API Key 环境变量传递给后端
            DEEPSEEK_API_KEY: process.env.DEEPSEEK_API_KEY || '',
            QWEN_API_KEY: process.env.QWEN_API_KEY || '',
            OPENAI_API_KEY: process.env.OPENAI_API_KEY || '',
          },
          stdio: ['ignore', 'pipe', 'pipe'],
          // java.exe 是控制台子系统程序，GUI 父进程下不设 windowsHide 会弹出可见的黑色 conhost 窗口。
          windowsHide: true,
        })
      } catch (e) {
        return reject(e)
      }

      if (!spawnedNotified) {
        // 首次 spawn：通知调用方并行创建主窗口，渲染器首帧就绪后立即展示。
        spawnedNotified = true
        notifySpawned()
      } else if (mainWindow) {
        // 重试换端口：无论窗口是否已经显示，都必须重新加载到新端口，
        // 否则启动中的认证重试会一直请求旧端口。
        console.log(`[Backend] Reloading main window to point at retried port ${backendPort}`)
        loadMainWindowContent()
      }

      const backendBootLog = path.join(logDir, 'backend-boot.log')
      const bootLogStream = fs.createWriteStream(backendBootLog, { flags: 'a' })
      const recentStderrLines = []

      javaProcess.stdout.on('data', (data) => {
        const msg = data.toString().trim()
        if (msg) {
          console.log(`[Backend:out] ${msg}`)
          bootLogStream.write(`[${new Date().toISOString()}] [OUT] ${msg}\n`)
        }
      })
      javaProcess.stderr.on('data', (data) => {
        const msg = data.toString().trim()
        if (msg) {
          console.log(`[Backend:err] ${msg}`)
          bootLogStream.write(`[${new Date().toISOString()}] [ERR] ${msg}\n`)
          recentStderrLines.push(msg)
          if (recentStderrLines.length > 20) recentStderrLines.shift()
        }
      })

      javaProcess.on('error', (err) => {
        console.error('[Backend] Process error:', err)
        if (!backendReady) reject(err)
      })

      javaProcess.on('exit', (code, signal) => {
        console.log(`[Backend] Exited with code=${code}, signal=${signal}`)
        if (recentStderrLines.length) {
          console.log(`[Backend] Last stderr before exit: ${recentStderrLines[recentStderrLines.length - 1]}`)
        }
        javaProcess = null
        // 已被更新的 attempt 取代（本次 exit 是旧 attempt 收尾），不再驱动 resolve/reject。
        if (myGeneration !== generation) return
        if (!isQuitting && !backendReady) {
          const looksLikePortConflict = recentStderrLines.some((line) => /already in use/i.test(line))
          if (attemptNumber < MAX_BACKEND_START_ATTEMPTS) {
            console.warn(`[Backend] Attempt ${attemptNumber} failed${looksLikePortConflict ? ' (port appears to be in use)' : ''}, retrying on a new port...`)
            attempt(attemptNumber + 1, backendPort).catch(reject)
            return
          }
          reject(new Error(`Backend exited unexpectedly with code ${code}`))
        } else if (!isQuitting && backendReady) {
          dialog.showErrorBox('后端服务异常退出', 'MagicDB Studio 后端服务意外停止，应用将关闭。')
          app.quit()
        }
      })

      console.log(`[Backend] Waiting for port ${backendPort}...`)
      emitStartupState('wait-port', `Waiting for backend on port ${backendPort}`)
      try {
        emitStartupState('verify-instance', 'Verifying backend instance')
        await pollBackendReady(backendPort, startupToken)
        // 轮询期间可能已被更新的 attempt 取代（例如本 attempt 进程崩溃触发了重试，
        // 但这次迟到的 resolve 仍然到达）：放弃，让新 attempt 决定最终结果。
        if (myGeneration !== generation) return
        backendReady = true
        console.log(`[Backend] Ready on port ${backendPort}`)
        // 必须在 pollBackendReady 成功之后写：更早写会让 bridge 连到一个还没起来的端口，
        // 端口重试时这里会用最终端口覆盖旧记录（§16.2 规则 2/4）
        writeMcpEndpointFile(attemptNumber > 1 ? `attempt-${attemptNumber}` : 'startup')
        emitStartupState('backend-ready', `Backend ready on port ${backendPort}`, '', 'done')
        resolve()
      } catch (e) {
        if (myGeneration !== generation) return
        // 进程仍在运行但轮询超时（非端口冲突退出）：直接失败，不重试，避免误杀慢启动实例。
        reject(e)
      }
    }

    attempt(1, null).catch(reject)
  })
}

function stopBackend() {
  return new Promise((resolve) => {
    // endpoint 文件先删：后端一旦开始停，文件里的 port/token 立刻失效，
    // 留着只会让 bridge 连一个正在关闭的端口
    cleanupMcpEndpointFile()
    if (!javaProcess || javaProcess.exitCode !== null) {
      javaProcess = null
      activeStartupToken = null
      return resolve()
    }
    isQuitting = true
    const childProcess = javaProcess
    const pid = childProcess.pid
    const startupToken = activeStartupToken
    console.log(`[Backend] Stopping pid=${pid}...`)

    let settled = false
    const finish = (error, stdout = '', stderr = '') => {
      if (settled) return
      settled = true
      if (error) console.warn(`[Backend] forced stop failed for pid=${pid}:`, error.message)
      if (stdout) console.log(`[Backend] taskkill stdout: ${stdout.trim()}`)
      if (stderr) console.warn(`[Backend] taskkill stderr: ${stderr.trim()}`)
      javaProcess = null
      activeStartupToken = null
      resolve()
    }

    const forceKill = () => {
      if (process.platform !== 'win32') {
        try { childProcess.kill('SIGKILL') } catch { /* ignore */ }
        finish()
        return
      }

      // Graceful shutdown is preferred so H2 can flush/close its file database.
      // Force-kill remains the last-resort fallback for a hung or incompatible backend.
      const { execFile } = require('child_process')
      let callbackFinished = false
      const onTaskkillFinished = (error, stdout, stderr) => {
        if (callbackFinished) return
        callbackFinished = true
        finish(error, stdout, stderr)
      }
      const taskkill = execFile('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true }, onTaskkillFinished)
      const timeout = setTimeout(() => {
        try { taskkill.kill() } catch { /* ignore */ }
        onTaskkillFinished(new Error(`taskkill timeout for pid=${pid}`))
      }, 5000)
      taskkill.on('exit', () => clearTimeout(timeout))
    }

    const gracefulStop = requestBackendShutdown(backendPort, startupToken)
      .then((requested) => requested && waitForProcessExit(childProcess))
      .catch(() => false)

    gracefulStop.then((stoppedGracefully) => {
      if (stoppedGracefully) {
        finish()
      } else {
        console.warn(`[Backend] Graceful shutdown unavailable or timed out for pid=${pid}; forcing termination`)
        forceKill()
      }
    })
  })
}

async function quitApp(reason = 'unknown') {
  if (quitStarted) return
  quitStarted = true
  isQuitting = true
  console.log(`[Main] Quit requested: ${reason}`)

  try {
    await stopBackend()
  } catch (e) {
    console.error('[Main] Failed to stop backend during quit:', e)
  }

  try {
    if (tray) {
      tray.destroy()
      tray = null
    }
  } catch (e) {
    console.warn('[Main] Failed to destroy tray:', e.message)
  }

  app.exit(0)
}

async function relaunchWithGpuDisabled(reason) {
  if (gpuSafeModeEnabled) {
    const message = `GPU 兼容模式下界面仍无法恢复，请导出诊断包。日志目录：${logDir}`
    rendererLogger.append({ level: 'ERROR', source: 'recovery', message })
    console.error(`[Graphics] ${message}`)
    dialog.showErrorBox('MagicDB Studio 界面恢复失败', message)
    return false
  }
  if (gpuSafeModeRelaunchStarted || isQuitting) return false

  gpuSafeModeRelaunchStarted = true
  const args = buildGpuSafeModeRelaunchArgs(process.argv)
  rendererLogger.append({
    level: 'ERROR',
    source: 'recovery',
    message: `准备关闭硬件加速并重启 reason=${reason} args=${args.join(' ')}`,
  })
  console.warn(`[Graphics] Relaunching with hardware acceleration disabled: ${reason}`)

  try {
    app.relaunch({ args })
    await quitApp(`GPU safe-mode relaunch: ${reason}`)
    return true
  } catch (error) {
    gpuSafeModeRelaunchStarted = false
    rendererLogger.append({
      level: 'ERROR',
      source: 'recovery',
      message: `GPU 兼容模式重启失败: ${error && error.message}`,
      stack: error && error.stack,
    })
    throw error
  }
}

async function handleWindowsRendererDependencyFailure(details) {
  const evidencePromise = nativeDiagnosticRecorder.record('renderer-process-gone', {
    details,
    webContents: mainWindow && !mainWindow.isDestroyed() ? mainWindow.webContents : null,
    includeWindowsEvidence: true,
    extra: { failureClass: '0xC0000135/STATUS_DLL_NOT_FOUND', gpuSafeModeEnabled },
  })
  const status = inspectWindowsRendererRuntime({ isPackaged: app.isPackaged })
  const message = buildRendererDependencyFailureMessage(status, { logDir })
  rendererLogger.append({
    level: 'ERROR',
    source: 'recovery',
    message: `Windows renderer dependency failure reason=${details && details.reason} exitCode=${details && details.exitCode} status=${JSON.stringify(status)}`,
  })
  console.error(`[Renderer] ${message.replace(/\n/g, ' | ')}`)
  await evidencePromise

  // If every known prerequisite is present, make one software-rendering attempt.
  // A repeated 0xC0000135 in safe mode is surfaced through a native dialog instead
  // of entering another invisible renderer reload loop.
  if (!gpuSafeModeEnabled && status.ok) {
    return relaunchWithGpuDisabled('renderer dependency load failure 0xC0000135')
  }

  dialog.showErrorBox('MagicDB Studio 启动依赖缺失', message)
  await quitApp('renderer dependency load failure 0xC0000135')
  return false
}

// ========== 启动页 ==========

function createSplashWindow() {
  splashWindow = new BrowserWindow({
    width: 620,
    height: 400,
    frame: false,
    alwaysOnTop: true,
    transparent: false,
    resizable: false,
    skipTaskbar: true,
    center: true,
    show: true,
    webPreferences: {
      preload: path.join(__dirname, 'splash-preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  })
  splashWindow.loadFile(path.join(__dirname, 'splash.html'), { query: { v: app.getVersion() } })
  const elapsedMs = startupStartedAt ? Date.now() - startupStartedAt : 0
  console.log(`[Startup] splash window created (+${elapsedMs}ms)`)
  splashWindow.webContents.once('did-finish-load', () => {
    if (lastStartupState && splashWindow && !splashWindow.isDestroyed()) {
      try { splashWindow.webContents.send('startup:state', lastStartupState) } catch { /* ignore */ }
    }
  })
  splashWindow.on('closed', () => { splashWindow = null })
}

function closeSplashWindow() {
  if (splashWindow && !splashWindow.isDestroyed()) {
    const elapsedMs = startupStartedAt ? Date.now() - startupStartedAt : 0
    console.log(`[Startup] splash window closed (+${elapsedMs}ms)`)
    splashWindow.close()
    splashWindow = null
  }
}

// ========== 窗口创建 ==========

function getAppIcon() {
  const iconPath = [
    isDev
      ? path.join(__dirname, '..', 'build', 'icon.png')
      : path.join(process.resourcesPath, 'assets', 'icon.png'),
    path.join(__dirname, 'assets', 'logo.png'),
  ].find((candidate) => fs.existsSync(candidate))

  if (!iconPath) return nativeImage.createEmpty()

  try {
    const icon = nativeImage.createFromPath(iconPath)
    return icon.isEmpty() ? nativeImage.createEmpty() : icon
  } catch {
    return nativeImage.createEmpty()
  }
}

// 加载（或重新加载）主窗口内容，把当前 backendPort 作为查询参数注入。
// 抽出为独立函数是因为端口重试可能发生在窗口已创建、但尚未显示给用户之前，
// 此时需要重新加载指向新端口，而不必重建整个 BrowserWindow。
function loadMainWindowContent() {
  if (isDev) {
    return mainWindow.loadURL(`http://localhost:3000?backendPort=${backendPort}`)
  }
  return mainWindow.loadFile(path.join(__dirname, '../dist/index.html'), {
    query: { backendPort: String(backendPort) },
  })
}

// Electron console-message 的 level 取值 0..3，依次对应
// verbose / info / warning / error（见 electron.d.ts 的 console-message 签名）。
// 顺序写错会让 console.error 被标成 DEBUG——按级别筛日志时恰好漏掉真正的错误，
// 诊断价值归零。已由真实 Electron 进程验证（见 diagnostic-logging 说明）。
const CONSOLE_LEVELS = ['DEBUG', 'LOG', 'WARN', 'ERROR']

function mapConsoleLevel(level) {
  return CONSOLE_LEVELS[level] || 'LOG'
}

// 挂载渲染进程诊断采集。覆盖三类此前完全静默的信号：
//   1. console-message —— 渲染层全部 console 输出（生产版无 devTools 可看）
//   2. did-fail-load  —— 白屏的直接信号。file:// + history 路由下，任何原生
//      重载都会请求不存在的 dist/<route>，表现为整窗空白且此前无任何记录。
//   3. 无响应 / 崩溃前兆 —— unresponsive、preload 加载失败
function safeWebContentsValue(getter) {
  try {
    return getter()
  } catch (error) {
    return { error: error && error.message }
  }
}

function describeWebContentsState(webContents) {
  return {
    id: safeWebContentsValue(() => webContents.id),
    url: safeWebContentsValue(() => webContents.getURL()),
    title: safeWebContentsValue(() => webContents.getTitle()),
    osProcessId: safeWebContentsValue(() => webContents.getOSProcessId()),
    isDestroyed: safeWebContentsValue(() => webContents.isDestroyed()),
    isLoading: safeWebContentsValue(() => webContents.isLoading()),
    isLoadingMainFrame: safeWebContentsValue(() => webContents.isLoadingMainFrame()),
  }
}

function appendRendererLifecycle(webContents, stage, detail = {}) {
  rendererLogger.append({
    level: 'LOG',
    source: 'lifecycle',
    message: `stage=${stage} state=${JSON.stringify(describeWebContentsState(webContents))} detail=${JSON.stringify(detail)}`,
  })
}

function attachRendererDiagnostics(webContents) {
  webContents.on('console-message', (_event, level, message, line, sourceId) => {
    const location = sourceId ? `${sourceId}:${line}` : ''
    rendererLogger.append({ level: mapConsoleLevel(level), source: 'console', message, location })
  })

  webContents.on('did-start-loading', () => appendRendererLifecycle(webContents, 'did-start-loading'))
  webContents.on('dom-ready', () => appendRendererLifecycle(webContents, 'dom-ready'))
  webContents.on('did-finish-load', () => appendRendererLifecycle(webContents, 'did-finish-load'))
  webContents.on('did-stop-loading', () => appendRendererLifecycle(webContents, 'did-stop-loading'))
  webContents.on('did-navigate', (_event, url, httpResponseCode, httpStatusText) => {
    appendRendererLifecycle(webContents, 'did-navigate', { url, httpResponseCode, httpStatusText })
  })
  webContents.on('did-navigate-in-page', (_event, url, isMainFrame) => {
    appendRendererLifecycle(webContents, 'did-navigate-in-page', { url, isMainFrame })
  })
  webContents.on('will-navigate', (_event, url) => {
    appendRendererLifecycle(webContents, 'will-navigate', { url })
  })

  webContents.on('did-fail-provisional-load', (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
    if (errorCode === -3) return
    rendererLogger.append({
      level: 'ERROR',
      source: 'load',
      message: `provisional load failed code=${errorCode} ${errorDescription} url=${validatedURL} mainFrame=${isMainFrame} state=${JSON.stringify(describeWebContentsState(webContents))}`,
    })
  })

  webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
    // -3 = ABORTED. Chromium emits it for a superseded navigation during loadFile; it is not a real blank-screen failure.
    if (errorCode === -3) return
    rendererLogger.append({
      level: 'ERROR',
      source: 'load',
      message: `renderer load failed code=${errorCode} ${errorDescription} url=${validatedURL} mainFrame=${isMainFrame} state=${JSON.stringify(describeWebContentsState(webContents))}`,
    })
    console.error(`[Renderer] did-fail-load code=${errorCode} ${errorDescription} url=${validatedURL}`)
    if (isMainFrame) {
      void nativeDiagnosticRecorder.record('renderer-load-failed', {
        details: { errorCode, errorDescription, validatedURL, isMainFrame },
        webContents,
        extra: { startupState: lastStartupState },
      })
    }
  })

  webContents.on('preload-error', (_event, preloadPath, error) => {
    rendererLogger.append({
      level: 'ERROR',
      source: 'preload',
      message: `preload failed ${preloadPath}: ${error && error.message} state=${JSON.stringify(describeWebContentsState(webContents))}`,
      stack: error && error.stack,
    })
    void nativeDiagnosticRecorder.record('preload-error', {
      details: { preloadPath, error: describeMainProcessError(error) },
      webContents,
      extra: { startupState: lastStartupState },
    })
  })

  webContents.on('render-process-gone', (_event, details) => {
    const state = describeWebContentsState(webContents)
    rendererLogger.append({
      level: 'ERROR',
      source: 'process',
      message: `renderer process gone details=${JSON.stringify(details || {})} state=${JSON.stringify(state)}`,
    })
    void nativeDiagnosticRecorder.record('renderer-process-gone', {
      details,
      webContents,
      includeWindowsEvidence: process.platform === 'win32',
      extra: {
        state,
        startupState: lastStartupState,
        failureClass: isWindowsDllNotFoundExit(details) ? '0xC0000135/STATUS_DLL_NOT_FOUND' : null,
        gpuSafeModeEnabled,
      },
    })
  })

  webContents.on('destroyed', () => {
    rendererLogger.append({ level: 'WARN', source: 'lifecycle', message: 'webContents destroyed' })
  })
}

function createWindow() {
  const appIcon = getAppIcon()
  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 900,
    minHeight: 600,
    title: `MagicDB Studio 内测版 v${require('../package.json').version}`,
    show: false,
    icon: appIcon,
    // 菜单栏默认隐藏，按 Alt 临时显示。菜单本身保留：缩放/刷新快捷键由菜单
    // role 提供，且"帮助→导出诊断包"是渲染层白屏时唯一可用的诊断入口。
    // macOS 下此选项无效（菜单在系统栏），行为不变。
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      // 生产环境彻底关闭开发者工具（连带禁用 F12 / Ctrl+Shift+I），开发模式保留
      devTools: isDev,
    },
  })

  // Attach diagnostics before the first navigation. Otherwise an immediate native loader,
  // preload, or provisional-load failure can happen before the listeners exist.
  attachRendererDiagnostics(mainWindow.webContents)
  loadMainWindowContent()

  // In packaged builds Vue uses history-mode routes under file://. A native reload on
  // /workspace would make Chromium request dist/workspace instead of dist/index.html,
  // resulting in a blank window. Intercept every reload shortcut (Ctrl/Cmd+R,
  // Ctrl/Cmd+Shift+R, F5 family) and always reload the application entry point instead.
  mainWindow.webContents.on('before-input-event', (event, input) => {
    if (!isReloadShortcut(input)) return

    event.preventDefault()
    loadMainWindowContent()
  })

  if (isDev) {
    mainWindow.webContents.openDevTools()
  }

  // 渲染进程崩溃（含大结果集 OOM）时整窗会白屏；自动重载应用入口自愈，
  // 避免用户只能杀进程重启。
  registerRendererRecovery(mainWindow.webContents, {
    isAlive: () => !!mainWindow && !mainWindow.isDestroyed(),
    recover: async (details) => {
      if (isWindowsDllNotFoundExit(details)) {
        await handleWindowsRendererDependencyFailure(details)
        return
      }
      rendererLogger.append({ level: 'WARN', source: 'recovery', message: '渲染进程终止，延迟重载应用入口' })
      await loadMainWindowContent()
      rendererLogger.append({ level: 'LOG', source: 'recovery', message: '渲染进程应用入口重载完成' })
    },
    fallback: async (error, details) => {
      rendererLogger.append({
        level: 'ERROR',
        source: 'recovery',
        message: `渲染进程重载失败，准备启用 GPU 兼容模式 reason=${details && details.reason}: ${error && error.message}`,
        stack: error && error.stack,
      })
      await relaunchWithGpuDisabled('renderer reload failed')
    },
  })

  mainWindow.once('ready-to-show', () => {
    // 传统启动页行为：渲染器首帧就绪只标记 windowReady，
    // 待后端就绪后由 startupGate 统一关闭启动页并展示主窗口，
    // 启动等待全程由启动页进度条承接。
    startupGate?.markWindowReady()
  })

  // 窗口无响应：用户感知为"卡死点不动"，此前没有任何记录可区分
  // 是渲染层死循环还是后端慢查询阻塞。
  mainWindow.on('unresponsive', () => {
    const state = describeWebContentsState(mainWindow.webContents)
    rendererLogger.append({ level: 'ERROR', source: 'process', message: `window unresponsive state=${JSON.stringify(state)}` })
    console.error('[Renderer] window became unresponsive')
    void nativeDiagnosticRecorder.record('window-unresponsive', {
      webContents: mainWindow.webContents,
      extra: { state, startupState: lastStartupState },
    })
  })
  mainWindow.on('responsive', () => {
    rendererLogger.append({ level: 'WARN', source: 'process', message: '窗口恢复响应' })
  })

  mainWindow.on('close', (e) => {
    if (process.platform === 'darwin' && !isQuitting) {
      e.preventDefault()
      mainWindow.hide()
      return
    }
    if (closeGuard.tryClose()) return
    e.preventDefault()
    try {
      mainWindow.webContents.send('app:query-can-close')
    } catch { /* 渲染进程已销毁时 send 会抛错，直接进入下面的超时兜底 */ }
    // 白屏/崩溃/卡死的渲染器永远不会回复 app:can-close-reply，
    // 若无兜底窗口将看似"关不掉"；超时后强制关闭。
    setTimeout(() => {
      if (closeGuard.timeoutExpired() && mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.close()
      }
    }, DEFAULT_QUERY_TIMEOUT_MS)
  })
}

// 托盘图标尺寸：源图是 2048x2048 / 4MB 的应用图标，直接塞进托盘既浪费内存，
// 也让不同平台的缩放结果不可控。按平台约定尺寸显式缩放一次。
// 注意：这里不调用 setTemplateImage()——模板图会被渲染成单色剪影，
// 会丢掉品牌色；除非专门做一套单色托盘图，否则彩色图更符合预期。
const TRAY_ICON_SIZE = process.platform === 'darwin' ? 22 : 16

function getTrayIcon() {
  const icon = getAppIcon()
  if (icon.isEmpty()) return icon
  try {
    return icon.resize({ width: TRAY_ICON_SIZE, height: TRAY_ICON_SIZE, quality: 'best' })
  } catch (e) {
    console.warn('[Main] Failed to resize tray icon, using original:', e.message)
    return icon
  }
}

function createTray() {
  const icon = getTrayIcon()
  tray = new Tray(icon)
  tray.setToolTip('MagicDB Studio')
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: '显示', click: () => mainWindow?.show() },
    { type: 'separator' },
    { label: '退出', click: () => { quitApp('tray menu') } },
  ]))
  tray.on('double-click', () => mainWindow?.show())
}

// ========== 菜单 ==========

Menu.setApplicationMenu(Menu.buildFromTemplate(buildAppMenuTemplate({
  onRefresh: () => loadMainWindowContent(),
  onOpenLogs: () => shell.openPath(logDir),
  onOpenHome: () => shell.openExternal('https://github.com/magic-db-ai'),
  onShowBackendStatus: () => {
    const status = backendReady ? `运行中 (port ${backendPort})` : '未就绪'
    dialog.showMessageBox({ type: 'info', title: '后端状态', message: status })
  },
  onExportDiagnostics: () => { exportDiagnosticsFromMenu() },
})))

// 菜单入口：走与渲染层同一条组装逻辑，保证两处产出的包一致。
// 菜单必须可用，因为渲染层白屏时设置页点不开——那正是最需要诊断包的时刻。
async function exportDiagnosticsFromMenu() {
  try {
    rendererLogger.flushPendingRepeat()
    const bundle = buildDiagnosticBundle({
      logDir,
      diagnostics: {
        ...getStartupDiagnostics(),
        backendReady,
        lastStartupStage: lastStartupState && lastStartupState.stage,
      },
      now: Date.now(),
    })
    const saveResult = await dialog.showSaveDialog({
      title: '导出诊断包',
      defaultPath: bundle.fileName,
      filters: [{ name: 'ZIP 压缩包', extensions: ['zip'] }],
    })
    if (saveResult.canceled || !saveResult.filePath) return
    fs.writeFileSync(saveResult.filePath, bundle.buffer)
    await dialog.showMessageBox({
      type: 'info',
      title: '诊断包已导出',
      message: `已保存到：\n${saveResult.filePath}`,
      detail: '内容已脱敏（不含密码 / API Key / 连接串口令），可直接发送给技术支持。',
    })
  } catch (e) {
    console.error('[Diag] menu export failed:', e)
    try { dialog.showErrorBox('导出诊断包失败', e.message) } catch { /* ignore */ }
  }
}

// ========== File downloads ==========

const FILE_DOWNLOAD_TIMEOUT_MS = 30 * 60 * 1000

function stripQuotes(value) {
  const text = String(value || '').trim()
  if ((text.startsWith('"') && text.endsWith('"')) || (text.startsWith("'") && text.endsWith("'"))) {
    return text.slice(1, -1)
  }
  return text
}

function sanitizeDownloadFileName(value) {
  const base = path.basename(stripQuotes(value || 'download'))
  const safe = base.replace(/[<>:"/\\|?*\x00-\x1F]/g, '_').trim()
  return safe || 'download'
}

function getHeaderValue(headers, name) {
  const value = headers && headers[name.toLowerCase()]
  return Array.isArray(value) ? value[0] : value
}

function getContentDispositionFileName(headerValue) {
  if (!headerValue) return null
  const encoded = /(?:^|;)\s*filename\*\s*=\s*(?:UTF-8''|utf-8'')?([^;]+)/i.exec(headerValue)
  if (encoded) {
    try {
      return sanitizeDownloadFileName(decodeURIComponent(stripQuotes(encoded[1])))
    } catch {
      return sanitizeDownloadFileName(encoded[1])
    }
  }
  const plain = /(?:^|;)\s*filename\s*=\s*([^;]+)/i.exec(headerValue)
  return plain ? sanitizeDownloadFileName(plain[1]) : null
}

function getDownloadDefaultPath(options, headers) {
  const defaultPath = typeof options.defaultPath === 'string' ? options.defaultPath : ''
  const headerName = getContentDispositionFileName(getHeaderValue(headers, 'content-disposition'))
  if (headerName) {
    const dir = defaultPath && path.dirname(defaultPath) !== '.' ? path.dirname(defaultPath) : ''
    return dir ? path.join(dir, headerName) : headerName
  }
  return defaultPath || 'download'
}

function assertAllowedDownloadUrl(rawUrl) {
  let parsed
  try {
    parsed = new URL(rawUrl)
  } catch {
    throw new Error('Invalid download URL')
  }

  if (!['http:', 'https:'].includes(parsed.protocol)) {
    throw new Error(`Unsupported download protocol: ${parsed.protocol}`)
  }

  const host = parsed.hostname.toLowerCase()
  const loopback = host === 'localhost' || host === '::1' || host === '[::1]' || host === '127.0.0.1' || host.startsWith('127.')
  if (!loopback) {
    throw new Error(`Refusing to download from non-local host: ${parsed.hostname}`)
  }
  return parsed
}

function removeFileQuietly(filePath) {
  if (!filePath) return
  try { fs.rmSync(filePath, { force: true }) } catch { /* ignore */ }
}

function moveDownloadedFile(tempPath, filePath) {
  try {
    fs.renameSync(tempPath, filePath)
  } catch (e) {
    removeFileQuietly(filePath)
    fs.renameSync(tempPath, filePath)
  }
}

function requestDownloadResponse(urlObject, headers = {}, onRequest) {
  return new Promise((resolve, reject) => {
    const client = urlObject.protocol === 'https:' ? https : http
    const req = client.get(urlObject, { headers }, (res) => resolve({ req, res }))
    if (typeof onRequest === 'function') onRequest(req)
    req.on('error', reject)
  })
}

function readDownloadErrorBody(res) {
  return new Promise((resolve) => {
    let raw = ''
    res.setEncoding('utf8')
    res.on('data', (chunk) => {
      raw += chunk
      if (raw.length > 65536) res.destroy()
    })
    res.on('end', () => resolve(raw))
    res.on('error', () => resolve(raw))
  })
}

function parseDownloadError(raw, statusCode) {
  if (!raw) return `Download failed (${statusCode})`
  try {
    const payload = JSON.parse(raw)
    return payload && (payload.message || payload.error) ? (payload.message || payload.error) : raw
  } catch {
    return raw
  }
}

async function downloadFileToUserPath(event, options = {}) {
  const downloadId = options.downloadId || `download-${Date.now()}-${Math.random().toString(16).slice(2)}`
  const urlObject = assertAllowedDownloadUrl(options.url)
  const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : FILE_DOWNLOAD_TIMEOUT_MS
  const headers = options.headers && typeof options.headers === 'object' ? options.headers : {}
  let req = null
  let res = null
  let out = null
  let tempPath = null
  let canceled = false
  let timedOut = false

  const cancelWith = (error) => {
    canceled = !timedOut
    try { req?.destroy(error) } catch { /* ignore */ }
    try { res?.destroy(error) } catch { /* ignore */ }
    try { out?.destroy(error) } catch { /* ignore */ }
  }

  activeFileDownloads.set(downloadId, {
    cancel: () => cancelWith(new Error('Download canceled')),
  })

  const timeout = setTimeout(() => {
    timedOut = true
    cancelWith(new Error(`Download timeout (${timeoutMs}ms)`))
  }, timeoutMs)

  try {
    const response = await requestDownloadResponse(urlObject, headers, (request) => { req = request })
    req = response.req
    res = response.res

    const statusCode = Number(res.statusCode || 0)
    if (statusCode >= 300 && statusCode < 400) {
      throw new Error(`Download redirect is not supported (${statusCode})`)
    }
    if (statusCode < 200 || statusCode >= 300) {
      const raw = await readDownloadErrorBody(res)
      throw new Error(parseDownloadError(raw, statusCode))
    }

    const defaultPath = getDownloadDefaultPath(options, res.headers)
    const dialogOptions = options.dialogOptions && typeof options.dialogOptions === 'object' ? options.dialogOptions : {}
    const saveResult = await dialog.showSaveDialog(mainWindow, {
      ...dialogOptions,
      defaultPath,
    })

    if (saveResult.canceled || !saveResult.filePath) {
      canceled = true
      try {
        res.on('error', () => {})
        res.destroy(new Error('Download canceled'))
      } catch { /* ignore */ }
      return { success: false, canceled: true, downloadId }
    }

    const filePath = saveResult.filePath
    tempPath = `${filePath}.download-${process.pid}-${Date.now()}.tmp`
    const totalBytesRaw = Number(getHeaderValue(res.headers, 'content-length'))
    const totalBytes = Number.isFinite(totalBytesRaw) && totalBytesRaw >= 0 ? totalBytesRaw : null
    let receivedBytes = 0

    const progress = new Transform({
      transform(chunk, encoding, callback) {
        receivedBytes += chunk.length
        if (event.sender && !event.sender.isDestroyed()) {
          event.sender.send('file:download-progress', {
            downloadId,
            filePath,
            receivedBytes,
            totalBytes,
          })
        }
        callback(null, chunk)
      },
    })

    out = fs.createWriteStream(tempPath)
    await pipeline(res, progress, out)
    moveDownloadedFile(tempPath, filePath)
    tempPath = null

    return {
      success: true,
      canceled: false,
      downloadId,
      filePath,
      bytesReceived: receivedBytes,
      totalBytes,
    }
  } catch (e) {
    removeFileQuietly(tempPath)
    if (canceled) return { success: false, canceled: true, downloadId }
    const message = timedOut ? `Download timeout (${timeoutMs}ms)` : (e && e.message ? e.message : String(e))
    return { success: false, canceled: false, downloadId, error: message }
  } finally {
    clearTimeout(timeout)
    activeFileDownloads.delete(downloadId)
  }
}

// ========== IPC ==========

ipcMain.handle('sql-files:select-directory', async () => {
  try {
    const options = { properties: ['openDirectory'] }
    const result = mainWindow
      ? await dialog.showOpenDialog(mainWindow, options)
      : await dialog.showOpenDialog(options)
    if (result.canceled || !result.filePaths[0]) {
      return { success: true, canceled: true, rootPath: null, name: '' }
    }
    const rootPath = path.resolve(result.filePaths[0])
    return { success: true, canceled: false, rootPath, name: path.basename(rootPath) }
  } catch (e) {
    return { success: false, error: e && e.message ? e.message : String(e) }
  }
})

ipcMain.handle('sql-files:scan', async (_event, rootPath) => {
  try {
    return { success: true, tree: await scanSqlDirectory(rootPath) }
  } catch (e) {
    return { success: false, error: e && e.message ? e.message : String(e) }
  }
})

ipcMain.handle('sql-files:read', async (_event, rootPath, relativePath, maxBytes) => {
  try {
    return { success: true, ...await readSqlFile(rootPath, relativePath, maxBytes) }
  } catch (e) {
    return { success: false, error: e && e.message ? e.message : String(e) }
  }
})

ipcMain.handle('sql-files:write', async (_event, rootPath, relativePath, content) => {
  try {
    return { success: true, ...await writeSqlFile(rootPath, relativePath, content) }
  } catch (e) {
    return { success: false, error: e && e.message ? e.message : String(e) }
  }
})

ipcMain.handle('backend:status', () => ({
  running: backendReady,
  port: backendPort,
}))

ipcMain.handle('startup:openLogDir', async () => {
  try {
    await shell.openPath(logDir)
    return { success: true }
  } catch (e) {
    return { success: false, error: e.message }
  }
})

ipcMain.handle('startup:openInstallDir', async () => {
  try {
    await shell.openPath(getInstallDir())
    return { success: true }
  } catch (e) {
    return { success: false, error: e.message }
  }
})

ipcMain.handle('startup:exit', async () => {
  if (startupRecoveryInProgress) {
    return { success: false, error: '本地配置恢复确认或备份正在进行，请先完成或取消该操作。' }
  }
  resolveStartupFailureAction('exit')
  await quitApp('startup splash')
  return { success: true }
})

ipcMain.handle('startup:retry', async () => {
  if (startupRecoveryInProgress) {
    return { success: false, error: '本地配置恢复确认或备份正在进行，请先完成或取消该操作。' }
  }
  return { success: resolveStartupFailureAction('retry') }
})

ipcMain.handle('startup:resetLocalData', async () => {
  if (!hasPendingDataSourceRecovery()) {
    return { success: false, error: '当前启动错误不允许重置本地配置。' }
  }
  if (startupRecoveryInProgress) {
    return { success: false, error: '本地配置正在备份并重置，请勿重复操作。' }
  }

  startupRecoveryInProgress = true
  try {
    const result = await confirmAndRecoverDataSource({ requirePendingFailure: true })
    if (!result.success) return result
    const retryScheduled = resolveStartupFailureAction('retry')
    return { ...result, retryScheduled }
  } catch (error) {
    console.error('[Startup] Data source recovery failed:', error)
    const message = error && error.message ? error.message : String(error)
    if (lastStartupState?.status === 'error') {
      emitStartupState(
        lastStartupState.stage,
        '本地配置备份或重置失败，应用不会继续启动。',
        `${lastStartupState.detail}\n\n恢复失败: ${message}`,
        'error',
        'DATASOURCE_RECOVERY_FAILED',
      )
    }
    return { success: false, error: message }
  } finally {
    startupRecoveryInProgress = false
  }
})

ipcMain.handle('backend:port', () => backendPort)

// 外部链接：在系统默认浏览器打开，避免 Electron 弹出空白子窗口。
ipcMain.handle('shell:open-external', async (_event, url) => {
  try {
    await shell.openExternal(String(url))
    return { success: true }
  } catch (e) {
    return { success: false, error: e && e.message ? e.message : String(e) }
  }
})

// MCP：只回不含 authToken 的运行时信息。渲染进程不需要令牌——设置页展示的
// stdio 配置里令牌由 bridge 自己从 endpoint 文件读取，不写进用户可见的配置文本。
ipcMain.handle('mcp:get-runtime-info', () => getMcpRuntimeInfo())

ipcMain.handle('mcp:diagnose', () => diagnoseMcp())

// P3：renderer 只给 target/transport/scope；endpoint 与可执行路径均由主进程注入。
// 预览与执行共用 prepare/build 逻辑，且整个返回值已经在 runner 内脱敏。
ipcMain.handle('mcp:preview-connect', (_event, payload) => {
  return previewMcpConnect(payload, getMcpRuntimeInfo())
})

ipcMain.handle('mcp:connect-client', async (_event, payload) => {
  try {
    const input = prepareMcpConnectInput(payload, getMcpRuntimeInfo())
    return await connectMcpClient(input)
  } catch (e) {
    return {
      ok: false,
      verified: false,
      code: e && e.code ? e.code : 'MCP_CONNECT_INVALID_INPUT',
      message: e && e.message ? e.message : String(e),
      steps: [],
    }
  }
})

// 渲染进程主动上报的结构化错误（Vue errorHandler / window.onerror /
// unhandledrejection）。console-message 拿不到 Vue 组件栈与完整 stack，
// 故另开一条通道，信息更全。
ipcMain.on('diag:renderer-error', (_event, payload = {}) => {
  rendererLogger.append({
    level: payload.level || 'ERROR',
    source: payload.source || 'renderer',
    message: payload.message,
    stack: payload.stack,
    location: payload.location,
  })
})

ipcMain.on('diag:renderer-lifecycle', (event, payload = {}) => {
  const sender = event.sender
  const state = describeWebContentsState(sender)
  rendererLogger.append({
    level: 'LOG',
    source: 'lifecycle',
    message: `stage=${payload.stage || 'unknown'} rendererAt=${payload.at || ''} elapsedMs=${payload.elapsedMs ?? ''} href=${payload.href || ''} state=${JSON.stringify(state)} detail=${JSON.stringify(payload.detail || {})}`,
  })
})

ipcMain.handle('diag:export-bundle', async () => {
  try {
    rendererLogger.flushPendingRepeat()
    const bundle = buildDiagnosticBundle({
      logDir,
      diagnostics: {
        ...getStartupDiagnostics(),
        backendReady,
        lastStartupStage: lastStartupState && lastStartupState.stage,
      },
      now: Date.now(),
    })

    const saveResult = await dialog.showSaveDialog(mainWindow, {
      title: '导出诊断包',
      defaultPath: bundle.fileName,
      filters: [{ name: 'ZIP 压缩包', extensions: ['zip'] }],
    })
    if (saveResult.canceled || !saveResult.filePath) return { success: false, canceled: true }

    fs.writeFileSync(saveResult.filePath, bundle.buffer)
    console.log(`[Diag] exported diagnostic bundle to ${saveResult.filePath} (${bundle.entries.length} entries, ${(bundle.buffer.length / 1024).toFixed(1)} KB)`)
    return {
      success: true,
      canceled: false,
      filePath: saveResult.filePath,
      entryCount: bundle.entries.length,
      bytes: bundle.buffer.length,
    }
  } catch (e) {
    console.error('[Diag] failed to export diagnostic bundle:', e)
    return { success: false, canceled: false, error: e.message }
  }
})

ipcMain.handle('runtime:get-settings', () => ({
  settings: readRuntimeSettings(),
  activeSettings: activeRuntimeSettings,
  system: getSystemMemoryInfo(),
}))

ipcMain.handle('runtime:save-settings', (event, settings) => ({
  settings: saveRuntimeSettings(settings),
  activeSettings: activeRuntimeSettings,
  system: getSystemMemoryInfo(),
}))

ipcMain.handle('backend:restart', async () => {
  await stopBackend()
  isQuitting = false
  backendReady = false
  try {
    await startBackend()
    return { success: true, port: backendPort }
  } catch (e) {
    return { success: false, error: e.message }
  }
})

ipcMain.handle('dialog:showSave', async (event, options) => {
  const result = await dialog.showSaveDialog(mainWindow, options)
  return result
})

ipcMain.handle('file:write', async (event, filePath, arrayBuffer) => {
  try {
    require('fs').writeFileSync(filePath, Buffer.from(arrayBuffer))
    return { success: true }
  } catch (e) {
    return { success: false, error: e.message }
  }
})

ipcMain.handle('file:download', async (event, options) => {
  return downloadFileToUserPath(event, options || {})
})

ipcMain.handle('file:cancelDownload', async (event, downloadId) => {
  const download = activeFileDownloads.get(downloadId)
  if (!download) return { success: false, error: 'Download not found' }
  download.cancel()
  return { success: true }
})

ipcMain.on('app:can-close-reply', (event, canClose) => {
  if (closeGuard.reply(canClose)) {
    mainWindow?.close()
  }
})

// ========== 生命周期 ==========

// GPU 进程异常通常不会触发 renderer 的 did-fail-load，但用户侧会直接看到白屏。
// 捕获该信号后切到软件渲染重启；正常退出和应用主动退出期间不做恢复。
app.on('child-process-gone', async (_event, details) => {
  const message = `Electron child process gone details=${JSON.stringify(details || {})}`
  rendererLogger.append({ level: 'ERROR', source: 'process', message })
  console.error(`[Main] ${message}`)
  const evidencePromise = nativeDiagnosticRecorder.record('electron-child-process-gone', {
    details,
    webContents: mainWindow && !mainWindow.isDestroyed() ? mainWindow.webContents : null,
    includeWindowsEvidence: process.platform === 'win32' && details && details.reason !== 'clean-exit',
    extra: { startupState: lastStartupState },
  })
  if (!isQuitting && isGpuChildProcessFailure(details)) {
    await evidencePromise
    void relaunchWithGpuDisabled('GPU child process gone')
  }
})
// Single-instance lock remains immediately below this diagnostic hook.
const gotTheLock = app.requestSingleInstanceLock()
if (!gotTheLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore()
      mainWindow.show()
      mainWindow.focus()
    }
  })

  startElectronApp()
}

function startElectronApp() {
  app.whenReady().then(async () => {
    logStartupDiagnostics('app ready')
    // 会话分隔头：日志按 append 累积，多次启动混在一起时无法判断
    // 用户反馈的那次到底是哪一段。带上版本与架构，便于第一眼核对
    // 是否装错架构的包。
    const bootDiagnostics = getStartupDiagnostics()
    rendererLogger.appendSessionHeader({
      appVersion: bootDiagnostics.appVersion,
      platform: `${bootDiagnostics.platform}/${bootDiagnostics.arch}`,
      bundledJavaArch: bootDiagnostics.bundledJavaArch,
      isPackaged: bootDiagnostics.isPackaged,
      electron: bootDiagnostics.electron,
      chrome: bootDiagnostics.chrome,
    })
    // 启动耗时埋点：以 app ready 为 t0，各里程碑输出相对耗时（ms），便于打包后从日志读数。
    void nativeDiagnosticRecorder.record('app-ready', {
      extra: { startupDiagnostics: bootDiagnostics },
    })
    startupStartedAt = Date.now()
    const sinceStart = () => `${Date.now() - startupStartedAt}ms`
    console.log('[Startup] t0 = app ready')
    createSplashWindow()
    emitStartupState('app-ready', 'Preparing startup checks')

    // 并行启动：后端进程一旦 spawn（backendPort 确定）就创建主窗口，
    // 让 Chromium 渲染 + 前端首屏加载与 JVM 冷启动时间重叠。
    // 主窗口保持隐藏，直到渲染器首帧与后端双双就绪（startupGate），
    // 等待期间由启动页进度条承接。
    const resetStartupGate = () => {
      startupGate = createStartupGate(() => {
        console.log(`[Startup] renderer and backend fully ready (+${sinceStart()} since app ready)`)
        closeSplashWindow()
        if (mainWindow && !mainWindow.isDestroyed()) mainWindow.show()
        startupGate = null
      })
      if (mainWindow && !mainWindow.isDestroyed()) {
        startupGate.markWindowReady()
      }
    }
    resetStartupGate()

    const onSpawned = () => {
      console.log(`[Startup] backend spawned (+${sinceStart()})`)
      emitStartupState('prepare-workbench', 'Preparing workbench window')
      if (!mainWindow || mainWindow.isDestroyed()) createWindow()
    }

    for (;;) {
      try {
        await startBackend(onSpawned)
        break
      } catch (e) {
        emitStartupError(e)
        const action = await requestBackendStartFailureAction(e)
        if (action !== 'retry') {
          startupGate = null
          closeSplashWindow()
          app.quit()
          return
        }

        emitStartupState('retry-cleanup', 'Cleaning up failed backend before retry')
        await stopBackend()
        isQuitting = false
        backendReady = false
        resetStartupGate()
        if (!splashWindow || splashWindow.isDestroyed()) createSplashWindow()
        emitStartupState('retry', 'Retrying backend startup')
      }
    }

    // 后端已就绪，触发 startupGate；若渲染器首帧也已就绪，将在此关闭启动页并显示主窗口。
    console.log(`[Startup] backend ready (+${sinceStart()})`)
    emitStartupState('ready', 'MagicDB Studio is ready', '', 'done')
    startupGate?.markBackendReady()
    // Tray setup is not required for first paint. Schedule it after backend
    // readiness so native tray/icon work stays off the startup critical path.
    setImmediate(() => {
      if (!tray && !isQuitting) createTray()
    })

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow()
      else mainWindow?.show()
    })
  })

  app.on('before-quit', async (e) => {
    if (quitStarted) return
    e.preventDefault()
    quitApp('before-quit')
  })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      quitApp('window-all-closed')
    }
  })
} // end startElectronApp
