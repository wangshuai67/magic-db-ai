#!/usr/bin/env node
// 准备内嵌运行时到 jre-<arch>/。目标状态由 scripts/jre-recipe.json 决定。
//
// 存在意义：内嵌运行时不入库；若靠各人手工准备，版本、发行方、是否裁剪全凭运气——
// 这是"同一份代码打出不同包"的最大来源。历史上就出现过 arm64 安装包里装着 x86_64 JRE，
// 构建期无提示，用户侧只看到 "Unknown system error -86"。
//
// 三级回退，**每个环境各自收敛，不等别的平台**：
//   1. jre-<arch>/ 已满足 recipe（版本 + jlink 产物 + 模块齐全）→ 直接用，不动它
//   2. manifest.binaries 里有本平台条目且版本与 recipe 一致 → 从 R2 下载 + 校验 SHA-256
//   3. 目标平台 == 本机平台 → 自动准备源 JDK 并本机 jlink 现做（build-jre.mjs）
// 三级都不成立才失败（唯一的真失败：想给别的操作系统准备运行时，那本来就做不到）。
//
// 为什么第 2 级不再是硬前置：R2 镜像是**加速器**，不是前置条件。
// 一台 Windows 机器打不出 mac 安装包，它没有理由因为"mac 的对象还没上传"而卡住。
// 老实现里 manifest 顶层一个 javaVersion 管四个平台，于是必须四个对象都齐才能翻版本——
// 那是个假约束，现在按条目逐个判定。
//
// 第 1 级顺带修掉一个真 bug：老实现无条件 rmSync 目标目录再解压，于是
// `jre:build` 刚产出的 jlink 运行时会被下一次 `jre:fetch` 静默换成清单里的旧运行时。
//
// 用法：
//   npm run jre:fetch                      # 当前平台+当前架构
//   npm run jre:fetch -- arm64             # 指定架构（裸写，跨 shell 最稳）
//   npm run jre:fetch -- --all-mac         # mac 的 x64 + arm64 一次备齐
//   npm run jre:fetch -- --force           # 已满足也重新准备
//   npm run jre:fetch -- --no-build        # 只允许用镜像，不本机构建（诊断用）
//
// PowerShell 注意：PowerShell 会把独立的 "--" 当参数结束标记移除，npm 于是把
// --arch/--force 认领成自己的配置。所以架构请裸写（如上），布尔 flag
// 由脚本从 npm_config_* 回收，两种 shell 下行为一致。详见 parseArgs 的注释。

import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'

import {
  KNOWN_ARCHES,
  archiveCacheDir,
  cleanStalePartFiles,
  clientRoot,
  downloadTo,
  extractArchive,
  inspectRuntimeDir,
  loadManifest,
  loadRecipe,
  manifestEntryUsable,
  platformKey,
  resolveZipTar,
  runtimeSatisfiesRecipe,
  scriptsDir,
  sha256File,
} from './lib/jre-runtime.mjs'

const require = createRequire(import.meta.url)
const recipe = loadRecipe()
const manifest = loadManifest()
const cacheDir = archiveCacheDir()

function log(msg) { console.log(`[fetch-jre] ${msg}`) }
function fail(msg) { console.error(`[fetch-jre] 失败: ${msg}`); process.exit(1) }

// 参数解析必须容忍 PowerShell 吞掉 "--"。
// PowerShell 把独立的 "--" 当作"参数结束"标记直接移除，于是
//   npm run jre:fetch -- --arch arm64
// 到 npm 手里变成 `npm run jre:fetch --arch arm64`，npm 认领 --arch/--force
// 当自己的配置，脚本只收到裸的 "arm64"；--all-mac 这类未知 flag 被整个丢掉。
// 老代码只认 argv 里的 "--arch"，因此在 PowerShell 下请求 arm64 会静默退回
// 当前架构——正是这套机制本该拦住的"包与架构不符"。Git-Bash 下 "--" 保留，
// 两种形式都要能用。
//
// 回收办法：裸架构名也接受；布尔 flag 从 npm 塞进环境的 npm_config_* 取回。
// 任何无法识别的参数一律硬失败，不再静默忽略。
function parseArgs(rawArgs, env) {
  const parsed = { force: false, allMac: false, requestedArch: null, noBuild: false }
  if (env.npm_config_force === 'true') parsed.force = true
  if (env.npm_config_all_mac === 'true') parsed.allMac = true
  if (env.npm_config_no_build === 'true') parsed.noBuild = true

  for (let i = 0; i < rawArgs.length; i += 1) {
    const token = rawArgs[i]
    if (token === '--force') { parsed.force = true; continue }
    if (token === '--all-mac') { parsed.allMac = true; continue }
    if (token === '--no-build') { parsed.noBuild = true; continue }
    if (token === '--arch') {
      const value = rawArgs[i + 1]
      if (!KNOWN_ARCHES.includes(value)) {
        throw new Error(`--arch 需要跟一个架构名（${KNOWN_ARCHES.join(' / ')}），收到: ${value ?? '(空)'}`)
      }
      parsed.requestedArch = value
      i += 1
      continue
    }
    if (KNOWN_ARCHES.includes(token)) { parsed.requestedArch = token; continue }
    throw new Error(
      `无法识别的参数: ${token}\n` +
      `  用法: node scripts/fetch-jre.mjs [x64|arm64] [--force] [--all-mac] [--no-build]\n` +
      `  经 npm 调用时 --arch/--force 可能被 npm 认领，裸写架构名最稳:\n` +
      `    npm run jre:fetch -- x64`,
    )
  }
  return parsed
}

// 仅在作为入口脚本执行时才把参数错误变成退出码；被 import 时（单测）不能杀进程。
// 用 pathToFileURL 归一化：Windows 下 process.argv[1] 是 "E:\..." 反斜杠路径，
// 与 import.meta.url 的 "file:///E:/..." 直接比较永不相等。
const invokedDirectly =
  !!process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href

let force = false
let allMac = false
let requestedArch = null
let noBuild = false
try {
  const parsed = parseArgs(process.argv.slice(2), process.env)
  force = parsed.force
  allMac = parsed.allMac
  requestedArch = parsed.requestedArch
  noBuild = parsed.noBuild
} catch (e) {
  if (invokedDirectly) fail(e.message)
}

// 兼容旧签名：历史单测通过 extract(archive, target, strip) 调用本模块。
function extract(archivePath, targetDir, stripComponents) {
  extractArchive(archivePath, targetDir, stripComponents)
}

/** 第 2 级：从 R2 下载 manifest 条目并解压。失败抛错，由调用方决定是否回退到本机构建。 */
async function fromMirror(entry, key, targetDir, arch) {
  const cachePath = path.join(cacheDir, entry.file)
  let needDownload = true
  if (fs.existsSync(cachePath)) {
    const actual = await sha256File(cachePath)
    if (actual === entry.sha256) {
      log(`缓存命中且校验通过: ${entry.file}`)
      needDownload = false
    } else {
      log(`缓存校验和不符，重新下载: ${entry.file}`)
      fs.rmSync(cachePath, { force: true })
    }
  }

  if (needDownload) {
    const url = `${manifest.baseUrl}/${entry.file}`
    log(`镜像命中 ${key}，下载 ${entry.javaVersion || recipe.sourceJdk.javaVersion}`)
    await downloadTo(url, cachePath, { log })
    const actual = await sha256File(cachePath)
    if (actual !== entry.sha256) {
      fs.rmSync(cachePath, { force: true })
      // 校验失败是硬错误，不回退到本机构建：下载到了内容不符的东西，
      // 说明 manifest 或对象存储出了问题，需要人看一眼，不该被自动绕过。
      fail(
        `SHA-256 校验失败，已删除下载文件。\n` +
        `  期望: ${entry.sha256}\n  实际: ${actual}\n` +
        `绝不使用来源不明的 JRE。若确认上游变更，请更新 jre-manifest.json。`,
      )
    }
    log('SHA-256 校验通过')
  }

  log(`解压到 jre-${arch}/`)
  extractArchive(cachePath, targetDir, entry.stripComponents ?? recipe.artifact.stripComponents)
}

/** 第 3 级：本机 jlink 现做。只在目标平台 == 本机平台时可用。 */
function fromLocalBuild(arch, targetDir) {
  log(`本机 jlink 现做（recipe ${recipe.sourceJdk.release}，${recipe.modules.length} 个模块）`)
  const buildScript = path.join(scriptsDir, 'build-jre.mjs')
  const args = [buildScript, arch, '--force', '--out', path.basename(targetDir)]
  execFileSync(process.execPath, args, { stdio: 'inherit', cwd: clientRoot })
}

async function ensureArch(platform, arch) {
  const key = platformKey(platform, arch)
  const targetDir = path.join(clientRoot, `jre-${arch}`)

  // ---- 第 1 级：已满足 recipe 就别动它 ----
  // 老实现只看 bin/ 是否存在就跳过，看不出"目录里躺的是 Oracle 17 全量运行时"；
  // 而 --force 路径又会无条件删掉 jlink 产物。两头都错，所以这里按 recipe 实判。
  const existing = inspectRuntimeDir(targetDir)
  const verdict = runtimeSatisfiesRecipe(existing, recipe)
  if (verdict.ok && !force) {
    log(`jre-${arch}/ 已满足 recipe（${verdict.detail}），跳过（--force 可强制重做）`)
    return targetDir
  }
  if (existing.exists && !verdict.ok) {
    log(`jre-${arch}/ 不满足 recipe：${verdict.detail} → 重新准备`)
  }

  // ---- 第 2 级：R2 镜像 ----
  const entry = manifest.binaries[key]
  const usable = manifestEntryUsable(entry, recipe)
  let prepared = false
  if (usable.ok) {
    cleanStalePartFiles(cacheDir, { log })
    await fromMirror(entry, key, targetDir, arch)
    prepared = true
  } else if (entry) {
    log(`manifest 有 ${key} 条目但不可用（${usable.reason}: ${usable.detail ?? ''}），忽略镜像`)
  } else {
    log(`manifest 暂无 ${key} 镜像`)
  }

  // ---- 第 3 级：本机 jlink ----
  if (!prepared) {
    if (noBuild) {
      fail(
        `${key} 无可用镜像，且 --no-build 禁止了本机构建。\n` +
        `  manifest 现有镜像: ${Object.keys(manifest.binaries).join(', ') || '(空)'}`,
      )
    }
    if (platform !== process.platform) {
      // 这是唯一的真失败：给别的操作系统准备运行时本来就做不到。
      // Windows 上打不出 mac 安装包，也没必要在这里假装能准备 mac 的运行时。
      fail(
        `${key} 无可用镜像，且无法在本机（${process.platform}）为 ${platform} 构建运行时。\n` +
        `  jlink 不做交叉构建：${platform} 的运行时必须在 ${platform} 机器上产出。\n` +
        `  请在目标平台机器上执行 npm run jre:release，或先把该平台的归档上传到 R2 并补 manifest 条目。`,
      )
    }
    if (arch !== (process.arch === 'arm64' ? 'arm64' : process.arch)) {
      // 同 OS 跨架构：mac 上可以（Rosetta / 交叉 JDK），Windows/Linux 上不行。
      if (platform !== 'darwin') {
        fail(
          `${key} 无可用镜像，且本机架构是 ${process.arch}，无法为 ${arch} 构建。\n` +
          `  请在 ${arch} 机器上执行 npm run jre:release，或先把该架构的归档上传到 R2。`,
        )
      }
      log(`注意：本机 ${process.arch}，为 ${arch} 构建，需要 ${arch} 的源 JDK（--jdk 指定）`)
    }
    fromLocalBuild(arch, targetDir)
  }

  // ---- 统一出口校验：不管走哪条路径，都按同一套标准复验 ----
  const javaExe = path.join(targetDir, 'bin', platform === 'win32' ? 'java.exe' : 'java')
  if (!fs.existsSync(javaExe)) {
    fail(`准备完成后未找到 ${javaExe}。若走的是镜像路径，可能 stripComponents 与该包结构不符。`)
  }
  const finalInfo = inspectRuntimeDir(targetDir)
  const finalVerdict = runtimeSatisfiesRecipe(finalInfo, recipe)
  if (!finalVerdict.ok) {
    fail(
      `准备完成但仍不满足 recipe：${finalVerdict.detail}\n` +
      `  这说明镜像内容与 recipe 不一致。请核对 jre-manifest.json 的 ${key} 条目。`,
    )
  }

  // 用与打包期同一套探测逻辑复验架构，确保拿到的东西架构没错。
  // 用 createRequire 而非 dynamic import：CJS 经 ESM import 时具名导出的可用性
  // 依赖静态分析，对 module.exports = {...} 不保证，createRequire 行为确定。
  const { detectJreArch, detectJreOs } = require(path.join(clientRoot, 'electron', 'jreArch.cjs'))
  const actualArch = detectJreArch(targetDir)
  const actualOs = detectJreOs(targetDir)
  if (actualArch !== arch) {
    fail(`结果架构为 ${actualArch}，期望 ${arch}。manifest 条目可能写错，或源 JDK 架构不符。`)
  }
  log(`jre-${arch}/ 就绪 → ${actualOs}/${actualArch} (${recipe.runtimeType} ${finalVerdict.detail})`)
  return targetDir
}

async function main() {
  const platform = process.platform
  const targets = allMac
    ? ['x64', 'arm64']
    : [requestedArch || (process.arch === 'arm64' ? 'arm64' : process.arch)]

  if (allMac && platform !== 'darwin') {
    fail('--all-mac 只在 macOS 上有意义')
  }

  log(`目标 ${recipe.sourceJdk.distribution} ${recipe.sourceJdk.release} / ${recipe.runtimeType}`)
  log(`平台 ${platform}，目标架构 ${targets.join(', ')}`)
  for (const arch of targets) {
    await ensureArch(platform, arch)
  }
  log('全部完成')
}

// 仅在作为入口脚本执行时跑 main，被 import 时（单测）不触发下载。
if (invokedDirectly) {
  main().catch((e) => fail(e.message))
}

export { resolveZipTar, extract, parseArgs, KNOWN_ARCHES }
