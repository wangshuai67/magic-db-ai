'use strict'

const fs = require('fs')
const os = require('os')
const path = require('path')

const WINDOWS_DLL_NOT_FOUND_EXIT_CODE = -1073741515
const REQUIRED_WINDOWS_MEDIA_DLLS = ['MF.dll', 'MFPlat.dll', 'MFReadWrite.dll']
const REQUIRED_PACKAGED_RENDERER_FILES = ['d3dcompiler_47.dll', 'libEGL.dll', 'libGLESv2.dll']

function parseWindowsMajor(release) {
  const major = Number.parseInt(String(release || '').split('.')[0], 10)
  return Number.isFinite(major) ? major : null
}

function inspectWindowsRendererRuntime({
  platform = process.platform,
  release = os.release(),
  systemRoot = process.env.SystemRoot || process.env.windir || 'C:\\Windows',
  execPath = process.execPath,
  isPackaged = false,
  existsSync = fs.existsSync,
} = {}) {
  if (platform !== 'win32') {
    return {
      ok: true,
      platform,
      release,
      unsupportedOs: false,
      missingSystemDlls: [],
      missingPackagedFiles: [],
    }
  }

  const windowsMajor = parseWindowsMajor(release)
  const unsupportedOs = windowsMajor !== null && windowsMajor < 10
  const system32Dir = path.join(systemRoot, 'System32')
  const installDir = path.dirname(execPath)
  const missingSystemDlls = REQUIRED_WINDOWS_MEDIA_DLLS.filter(
    (name) => !existsSync(path.join(system32Dir, name)),
  )
  const missingPackagedFiles = isPackaged
    ? REQUIRED_PACKAGED_RENDERER_FILES.filter((name) => !existsSync(path.join(installDir, name)))
    : []

  return {
    ok: !unsupportedOs && missingSystemDlls.length === 0 && missingPackagedFiles.length === 0,
    platform,
    release,
    unsupportedOs,
    system32Dir,
    installDir,
    missingSystemDlls,
    missingPackagedFiles,
  }
}

function isWindowsDllNotFoundExit(details, platform = process.platform) {
  return Boolean(
    platform === 'win32'
      && details
      && details.reason !== 'clean-exit'
      && Number(details.exitCode) === WINDOWS_DLL_NOT_FOUND_EXIT_CODE,
  )
}

function buildRendererDependencyFailureMessage(status, { logDir = '' } = {}) {
  const lines = [
    'Windows 无法加载 MagicDB Studio 界面进程所需的依赖（错误码 0xC0000135）。',
  ]

  if (status.unsupportedOs) {
    lines.push(`当前系统内核版本为 ${status.release || '未知'}；Electron 30 需要 Windows 10 或更高版本。`)
  }
  if (status.missingSystemDlls.length > 0) {
    lines.push(`缺少 Windows 系统组件：${status.missingSystemDlls.join(', ')}。`)
    lines.push('Windows N/KN 请安装“媒体功能包”；Windows Server 请安装 Media Foundation/桌面体验组件。')
  }
  if (status.missingPackagedFiles.length > 0) {
    lines.push(`安装目录缺少文件：${status.missingPackagedFiles.join(', ')}。`)
    lines.push('请完整卸载后重新安装，并检查杀毒软件隔离区。')
  }
  if (status.ok) {
    lines.push('已知文件检查未发现缺失，将先尝试关闭硬件加速；若仍失败，请查看 Windows 应用程序事件日志中的缺失模块。')
  }
  if (logDir) lines.push(`应用日志目录：${logDir}`)

  return lines.join('\n')
}

module.exports = {
  WINDOWS_DLL_NOT_FOUND_EXIT_CODE,
  REQUIRED_WINDOWS_MEDIA_DLLS,
  REQUIRED_PACKAGED_RENDERER_FILES,
  inspectWindowsRendererRuntime,
  isWindowsDllNotFoundExit,
  buildRendererDependencyFailureMessage,
}
