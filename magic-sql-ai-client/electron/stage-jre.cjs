'use strict'

// electron-builder 的 beforePack 钩子：校验**当前构建目标**的内嵌 JRE 目录。
//
// 分发方式：`extraResources` 用 `jre-${arch}` 引用目录，electron-builder 会把
// `${arch}` 展开成 x64 / arm64（platformPackager.getExtraFileMatchers 传入
// 非空 Arch），所以按架构分目录本身不需要复制、不需要暂存。
//
// 那本钩子做什么？只做**校验**，因为宏展开只保证"路径对"，不保证"内容对"：
//   - jre-arm64/ 里放了 x86_64 的 JRE，宏一样能命中，安装包照样产出；
//   - 在 mac 上交叉构建 Linux 包时，jre-x64/ 可能是 Darwin 的 JRE。
// 两种情况构建期都毫无提示，用户侧才炸：spawn 抛 errno -86 (EBADARCH)，
// Node 报成 "Unknown system error -86"，无从定位。
//
// 所以这里在打包前读一次目标 JRE 的真实架构与 OS，不符就**中止构建**。
// 校验只读几百字节（release 文件 / Mach-O 头），不复制任何东西。

const fs = require('fs')
const path = require('path')
const { Arch } = require('electron-builder')
const { resolveJreDecision, formatJreDecisionError } = require('./jreLocator.cjs')
const { detectJreArch, detectJreOs } = require('./jreArch.cjs')

const clientRoot = path.join(__dirname, '..')

function archToNodeArch(arch) {
  // electron-builder 的 Arch 枚举 → Node 口径（与 ${arch} 宏展开一致）
  if (arch === Arch.arm64) return 'arm64'
  if (arch === Arch.x64) return 'x64'
  if (arch === Arch.ia32) return 'ia32'
  if (arch === Arch.armv7l) return 'armv7l'
  return String(arch)
}

// electron-builder 的 electronPlatformName → JRE release 里的 OS_NAME 口径
const PLATFORM_TO_JRE_OS = {
  darwin: 'darwin',
  win32: 'win32',
  linux: 'linux',
}

function inspectJreDir(name) {
  const dir = path.join(clientRoot, name)
  const exists = fs.existsSync(path.join(dir, 'bin'))
  return {
    name,
    dir,
    exists,
    arch: exists ? detectJreArch(dir) : null,
    os: exists ? detectJreOs(dir) : null,
  }
}

function verifyJreForTarget(targetPlatform, targetArch) {
  // extraResources 实际引用的就是这一个目录（`jre-${arch}` 展开结果），
  // 校验对象必须与它严格一致，否则校验通过但打进去的是另一个目录。
  const expectedName = `jre-${targetArch}`
  const candidate = inspectJreDir(expectedName)
  const decision = resolveJreDecision({
    targetPlatform,
    targetArch,
    expectedName,
    candidate,
    expectedOs: PLATFORM_TO_JRE_OS[targetPlatform] || targetPlatform,
  })

  if (decision.status !== 'ok') {
    throw new Error(`[stage-jre] ${formatJreDecisionError(decision, targetPlatform)}`)
  }

  console.log(`[stage-jre] ${expectedName}/ 校验通过 → ${decision.os}/${decision.arch}（目标 ${targetPlatform}/${targetArch}）`)
  return decision
}

// electron-builder beforePack 契约：导出一个接收 context 的函数。
module.exports = async function beforePack(context) {
  const targetPlatform = context.electronPlatformName
  const targetArch = archToNodeArch(context.arch)
  verifyJreForTarget(targetPlatform, targetArch)
}

module.exports.verifyJreForTarget = verifyJreForTarget
module.exports.archToNodeArch = archToNodeArch
module.exports.inspectJreDir = inspectJreDir
