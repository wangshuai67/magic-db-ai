import { execFile, execFileSync, spawn } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { pathToFileURL } from 'node:url'
import { runInstalledElectronSmoke } from './installed-electron-smoke.mjs'

const execFileAsync = promisify(execFile)
const clientRoot = path.resolve(import.meta.dirname, '..', '..')
const appGuid = '88b5a47a-da7e-50f6-9bfb-7048182d57ff'
const installRegistryKey = `HKCU\\Software\\${appGuid}`
const uninstallRegistryKey = `HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\${appGuid}`

function firstExisting(paths, exists = fs.existsSync) {
  return paths.find(candidate => exists(candidate)) || null
}

function resolveWindowsUserDirectory(name, fallback) {
  if (process.platform === 'win32') {
    try {
      return execFileSync('powershell.exe', [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        `[Environment]::GetFolderPath('${name}')`,
      ], { encoding: 'utf8', windowsHide: true }).trim() || fallback
    } catch {
      // Fall back to the standard per-user location below.
    }
  }
  return fallback
}

export function resolveWindowsPackagePaths({
  rootDir = clientRoot,
  version,
  runRoot,
  exists = fs.existsSync,
} = {}) {
  const packageVersion = version || JSON.parse(
    fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'),
  ).version
  const root = runRoot || path.join(rootDir, '.tmp', 'verify-installed-package')
  return {
    installerPath: path.join(rootDir, 'dist-electron', `Magic-DB-AI-Setup-${packageVersion}.exe`),
    installDir: path.join(root, 'install'),
    profileDir: path.join(root, 'profile'),
    artifactDir: path.join(rootDir, 'logs', 'installed-electron-audit'),
    executablePath: path.join(root, 'install', 'MagicDB Studio.exe'),
    uninstallerPath: path.join(root, 'install', 'Uninstall MagicDB Studio.exe'),
    desktopShortcut: path.join(
      resolveWindowsUserDirectory('Desktop', path.join(os.homedir(), 'Desktop')),
      'MagicDB Studio.lnk',
    ),
    startMenuShortcut: path.join(
      resolveWindowsUserDirectory(
        'StartMenu',
        path.join(os.homedir(), 'AppData', 'Roaming', 'Microsoft', 'Windows', 'Start Menu'),
      ),
      'Programs',
      'MagicDB Studio.lnk',
    ),
    root,
    exists,
  }
}

function uniqueRunRoot() {
  return path.join(
    clientRoot,
    '.tmp',
    `verify-installed-package-${process.pid}-${Date.now()}`,
  )
}

async function runExecutable(file, args, options = {}) {
  const child = spawn(file, args, { stdio: 'ignore', windowsHide: true, ...options })
  const exitCode = await new Promise((resolve, reject) => {
    child.once('error', reject)
    child.once('exit', code => resolve(code))
  })
  if (exitCode !== 0) throw new Error(`${path.basename(file)} exited with code ${exitCode}`)
}

async function exportRegistryKey(key, target) {
  try {
    await execFileAsync('reg.exe', ['export', key, target, '/y'], { windowsHide: true })
    return true
  } catch (error) {
    if (error?.code === 1) return false
    throw error
  }
}

async function queryRegistryValue(key, name) {
  try {
    const { stdout } = await execFileAsync('reg.exe', ['query', key, '/v', name], {
      encoding: 'utf8',
      windowsHide: true,
    })
    const match = stdout.match(new RegExp(`^\\s*${name}\\s+REG_\\w+\\s+(.+)$`, 'mi'))
    return match?.[1]?.trim() || null
  } catch (error) {
    if (error?.code === 1) return null
    throw error
  }
}

async function deleteRegistryKey(key) {
  try {
    await execFileAsync('reg.exe', ['delete', key, '/f'], { windowsHide: true })
  } catch (error) {
    if (error?.code !== 1) throw error
  }
}

async function importRegistryKey(target) {
  await execFileAsync('reg.exe', ['import', target], { windowsHide: true })
}

function snapshotFile(source, target) {
  if (!fs.existsSync(source)) return false
  fs.copyFileSync(source, target)
  return true
}

function sameFile(left, right) {
  return fs.existsSync(left)
    && fs.existsSync(right)
    && fs.readFileSync(left).equals(fs.readFileSync(right))
}

function fileStateMatches(snapshot, target, existed) {
  return existed ? sameFile(snapshot, target) : !fs.existsSync(target)
}

export function buildUninstallArgs(installDir) {
  return ['/S', `_?=${installDir}`]
}

function restoreFile(source, target, existed) {
  if (existed) {
    fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.copyFileSync(source, target)
  } else {
    fs.rmSync(target, { force: true })
  }
}

async function preserveInstallerState(root, paths) {
  const stateDir = path.join(root, 'prior-state')
  fs.mkdirSync(stateDir, { recursive: true })
  const installRegistry = path.join(stateDir, 'install.reg')
  const uninstallRegistry = path.join(stateDir, 'uninstall.reg')
  const desktopShortcut = path.join(stateDir, 'desktop.lnk')
  const startMenuShortcut = path.join(stateDir, 'start-menu.lnk')
  return {
    stateDir,
    installRegistry,
    uninstallRegistry,
    desktopShortcut,
    startMenuShortcut,
    hadInstallRegistry: await exportRegistryKey(installRegistryKey, installRegistry),
    hadUninstallRegistry: await exportRegistryKey(uninstallRegistryKey, uninstallRegistry),
    hadDesktopShortcut: snapshotFile(paths.desktopShortcut, desktopShortcut),
    hadStartMenuShortcut: snapshotFile(paths.startMenuShortcut, startMenuShortcut),
  }
}

async function assertRegistryState(key, expectedExport, existed, stateDir) {
  const actualExport = path.join(stateDir, `actual-${path.basename(expectedExport)}`)
  const exists = await exportRegistryKey(key, actualExport)
  if (exists !== existed || (existed && !sameFile(expectedExport, actualExport))) {
    throw new Error(`Installer registry state was not restored exactly: ${key}`)
  }
  fs.rmSync(actualExport, { force: true })
}

async function restoreInstallerState(state, paths) {
  await deleteRegistryKey(installRegistryKey)
  await deleteRegistryKey(uninstallRegistryKey)
  if (state.hadInstallRegistry) await importRegistryKey(state.installRegistry)
  if (state.hadUninstallRegistry) await importRegistryKey(state.uninstallRegistry)
  restoreFile(state.desktopShortcut, paths.desktopShortcut, state.hadDesktopShortcut)
  restoreFile(state.startMenuShortcut, paths.startMenuShortcut, state.hadStartMenuShortcut)
  await assertRegistryState(
    installRegistryKey,
    state.installRegistry,
    state.hadInstallRegistry,
    state.stateDir,
  )
  await assertRegistryState(
    uninstallRegistryKey,
    state.uninstallRegistry,
    state.hadUninstallRegistry,
    state.stateDir,
  )
  if (!fileStateMatches(state.desktopShortcut, paths.desktopShortcut, state.hadDesktopShortcut)) {
    throw new Error(`Desktop shortcut state was not restored exactly: ${paths.desktopShortcut}`)
  }
  if (!fileStateMatches(state.startMenuShortcut, paths.startMenuShortcut, state.hadStartMenuShortcut)) {
    throw new Error(`Start Menu shortcut state was not restored exactly: ${paths.startMenuShortcut}`)
  }
}

function applyIsolatedRuntimeEnvironment(paths) {
  const previous = new Map()
  const values = {
    TEST_INSTALLED_ELECTRON_EXE: paths.executablePath,
    TEST_ELECTRON_ARTIFACT_DIR: paths.artifactDir,
    TEST_ELECTRON_PHASE: 'packaged-fresh-profile-smoke',
    TEST_ELECTRON_EXTRA_ARGS: `--user-data-dir=${path.join(paths.profileDir, 'chromium')}`,
    BACKEND_PORT: process.env.TEST_PACKAGED_BACKEND_PORT || '18130',
    MAGIC_DB_PRIVATE_ROOT: '',
    MAGIC_SQL_AI_HOME: path.join(paths.profileDir, 'home'),
    MAGIC_SQL_AI_DATA_DIR: path.join(paths.profileDir, 'data'),
    MAGIC_SQL_AI_LOG_DIR: path.join(paths.profileDir, 'logs'),
    MAGIC_SQL_AI_BACKUP_DIR: path.join(paths.profileDir, 'backups'),
    MAGIC_SQL_AI_EXPORT_DIR: path.join(paths.profileDir, 'exports'),
    MAGIC_SQL_AI_DRIVER_DIR: path.join(paths.profileDir, 'drivers'),
    MAGIC_SQL_AI_DATASOURCE_SECRET: crypto.randomBytes(32).toString('hex'),
  }
  for (const [key, value] of Object.entries(values)) {
    previous.set(key, process.env[key])
    process.env[key] = value
  }
  return () => {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
}

export async function verifyInstalledPackage({
  platform = process.platform,
  paths = resolveWindowsPackagePaths({ runRoot: uniqueRunRoot() }),
  runSmoke = runInstalledElectronSmoke,
} = {}) {
  if (platform !== 'win32') return runSmoke()
  if (!paths.exists(paths.installerPath)) {
    throw new Error(`NSIS installer not found: ${paths.installerPath}`)
  }
  if (paths.exists(paths.root)) {
    throw new Error(`Owned verification directory already exists: ${paths.root}`)
  }

  const existingInstallLocation = await queryRegistryValue(installRegistryKey, 'InstallLocation')
  const existingExecutable = existingInstallLocation
    ? path.join(existingInstallLocation, 'MagicDB Studio.exe')
    : null
  if (existingExecutable && paths.exists(existingExecutable)) {
    throw new Error(
      `A valid MagicDB Studio installation already exists at ${existingInstallLocation}; `
      + 'transactional package verification will not replace it',
    )
  }

  fs.mkdirSync(paths.root, { recursive: true })
  const state = await preserveInstallerState(paths.root, paths)
  let restoreEnvironment = () => {}
  let smokeResult = null
  let failure = null
  try {
    await runExecutable(paths.installerPath, ['/S', `/D=${paths.installDir}`])
    if (!paths.exists(paths.executablePath)) {
      throw new Error(`Installed executable not found: ${paths.executablePath}`)
    }
    restoreEnvironment = applyIsolatedRuntimeEnvironment(paths)
    smokeResult = await runSmoke()
    if (smokeResult.authMode !== 'setup') {
      throw new Error(`Fresh profile authentication mode expected "setup", received ${JSON.stringify(smokeResult.authMode)}`)
    }
  } catch (error) {
    failure = error
  } finally {
    restoreEnvironment()
    try {
      const uninstaller = firstExisting([paths.uninstallerPath], paths.exists)
      if (uninstaller) {
        await runExecutable(uninstaller, buildUninstallArgs(paths.installDir))
      }
      await restoreInstallerState(state, paths)
    } catch (cleanupError) {
      failure = failure
        ? new AggregateError([failure, cleanupError], 'Installed-package verification and cleanup both failed')
        : cleanupError
    }
    if (!failure) fs.rmSync(paths.root, { recursive: true, force: true })
  }
  if (failure) throw failure
  return smokeResult
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  verifyInstalledPackage()
    .then(result => {
      console.log(JSON.stringify({
        authMode: result.authMode,
        backendTypeCount: result.backend?.typeCount ?? null,
        smokeQueryRowCount: result.smokeQuery?.rowCount ?? null,
        errors: result.errors,
      }, null, 2))
    })
    .catch(error => {
      console.error(error instanceof Error ? error.message : String(error))
      process.exitCode = 1
    })
}
