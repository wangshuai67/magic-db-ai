'use strict'

// 内嵌 JRE 目录校验决策（纯函数，便于单测）。
//
// 背景：`extraResources` 过去固定引用单个 `./jre`，而 mac 同时构建 x64 + arm64。
// 单目录无法同时满足两种架构，历史上靠"两次构建之间手工换 jre 目录"，
// 一旦漏换就会把 x86_64 JRE 打进 arm64 安装包，且构建期毫无提示——
// 用户侧表现为 spawn 报 errno -86 (EBADARCH)，Node 把它报成
// "Unknown system error -86"，用户与支持人员都无从判断原因。
//
// 现在目录按架构拆分（jre-x64 / jre-arm64），由 electron-builder 的
// `${arch}` 宏在 extraResources 里直接选中，无需复制或暂存。
// 但宏只保证"路径对"，不保证"目录内容对"，所以打包前必须再校验一次
// 目录内 JRE 的真实架构与 OS：不符就让构建**失败**，
// 绝不静默产出架构错配的安装包。
//
// 本模块只做决策，不读文件系统——目录是否存在、其中 JRE 的架构与 OS，
// 都由调用方（stage-jre.cjs）探测后传入。

// JRE `release` 文件里的 OS_ARCH 与 Node 的 process.arch 命名不一致，统一到 Node 口径。
const JRE_ARCH_ALIASES = {
  x86_64: 'x64',
  amd64: 'x64',
  x64: 'x64',
  aarch64: 'arm64',
  arm64: 'arm64',
}

// JRE `release` 文件里的 OS_NAME → Node 的 process.platform 口径。
const JRE_OS_ALIASES = {
  darwin: 'darwin',
  macosx: 'darwin',
  macos: 'darwin',
  windows: 'win32',
  win32: 'win32',
  linux: 'linux',
}

function normalizeJreArch(rawArch) {
  if (!rawArch) return null
  return JRE_ARCH_ALIASES[String(rawArch).trim().toLowerCase()] || null
}

function normalizeJreOs(rawOs) {
  if (!rawOs) return null
  return JRE_OS_ALIASES[String(rawOs).trim().toLowerCase()] || null
}

// candidate: { name, dir, exists, arch, os }，即 extraResources 实际引用的那个目录。
//
// 返回：
//   { status: 'ok', dir, name, arch, os }
//   { status: 'missing',       expectedName, targetArch }
//   { status: 'arch-mismatch', expectedName, targetArch, actualArch }
//   { status: 'os-mismatch',   expectedName, expectedOs, actualOs }
//   { status: 'arch-unknown',  expectedName, targetArch }
function resolveJreDecision({ targetPlatform, targetArch, expectedName, candidate, expectedOs }) {
  const normalizedTarget = normalizeJreArch(targetArch)
  const name = expectedName || `jre-${normalizedTarget}`

  if (!candidate || !candidate.exists) {
    return { status: 'missing', expectedName: name, targetArch: normalizedTarget }
  }

  const actualArch = normalizeJreArch(candidate.arch)

  // 架构探测失败不放行：宁可构建失败，也不要赌一个来源不明的 JRE
  // 恰好是目标架构——赌错的代价是用户拿到装不上的安装包。
  if (!actualArch) {
    return { status: 'arch-unknown', expectedName: name, targetArch: normalizedTarget }
  }

  if (actualArch !== normalizedTarget) {
    return { status: 'arch-mismatch', expectedName: name, targetArch: normalizedTarget, actualArch }
  }

  // OS 校验只在两侧都已知时生效：交叉构建（如 mac 上打 Linux 包）最容易
  // 把宿主平台的 JRE 打进去，而架构恰好是对的，只有 OS 能识别出来。
  const normalizedExpectedOs = normalizeJreOs(expectedOs)
  const actualOs = normalizeJreOs(candidate.os)
  if (normalizedExpectedOs && actualOs && normalizedExpectedOs !== actualOs) {
    return {
      status: 'os-mismatch',
      expectedName: name,
      expectedOs: normalizedExpectedOs,
      actualOs,
      targetArch: normalizedTarget,
    }
  }

  return {
    status: 'ok',
    dir: candidate.dir,
    name,
    arch: actualArch,
    os: actualOs || normalizedExpectedOs || null,
  }
}

function formatJreDecisionError(decision, targetPlatform) {
  const target = decision.targetArch || 'unknown'
  const name = decision.expectedName

  if (decision.status === 'missing') {
    return [
      `找不到内嵌 JRE 目录：magic-sql-ai-client/${name}/`,
      '',
      `构建目标 ${targetPlatform}/${target} 需要该目录（extraResources 通过 jre-\${arch} 宏引用）。`,
      '',
      `请运行：npm run jre:fetch -- ${target}`,
      `（mac 双架构构建可用 npm run jre:fetch -- --all-mac 一次备齐）`,
      '',
      `该命令目标由 scripts/jre-recipe.json 定义，按三级回退各自收敛：`,
      `  1. 已满足配方的 ${name}/ 直接沿用；`,
      `  2. scripts/jre-manifest.json 里有本平台镜像 → 下载并校验 SHA-256；`,
      `  3. 都没有且目标平台就是本机平台 → 本机 jlink 现做（必要时自动准备源 JDK）。`,
      `所以某个平台还没上传镜像，不会阻塞本机打包；只有给别的操作系统准备运行时才做不到。`,
    ].join('\n')
  }

  if (decision.status === 'arch-unknown') {
    return [
      `无法识别 ${name}/ 内 JRE 的架构（release 文件缺失且二进制头嗅探失败）。`,
      '',
      `构建已中止：不能确认它是 ${target}，就不能打进 ${targetPlatform}/${target} 安装包。`,
      `请换用官方 JDK/JRE 产物（含 release 文件）。`,
    ].join('\n')
  }

  if (decision.status === 'os-mismatch') {
    return [
      `内嵌 JRE 的操作系统与构建目标不匹配：${name}/ 是 ${decision.actualOs} 的 JRE，目标是 ${decision.expectedOs}。`,
      '',
      `交叉构建时极易误用宿主平台的 JRE。构建已中止。`,
      `请放入 ${decision.expectedOs}/${target} 的 JRE。`,
    ].join('\n')
  }

  return [
    `内嵌 JRE 架构与构建目标不匹配：${name}/ 实际是 ${decision.actualArch}，目标是 ${target}。`,
    '',
    `构建已中止，避免产出架构错配的安装包——那样的包在用户机器上会以`,
    `errno -86 (EBADARCH) / "Unknown system error -86" 失败，且无法自查。`,
    '',
    `请把 ${target} 架构的 JRE 放到 ${name}/。`,
  ].join('\n')
}

module.exports = {
  normalizeJreArch,
  normalizeJreOs,
  resolveJreDecision,
  formatJreDecisionError,
}
