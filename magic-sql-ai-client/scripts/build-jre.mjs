// 按 scripts/jre-recipe.json 在本机原生 JDK 21 上 jlink 出裁剪运行时到 jre-<arch>/。
//
// 存在意义：四台机器（Windows / mac x64 / mac arm64 / Linux）要产出**行为一致**的运行时。
// jlink 产物不是逐字节可复现的，所以"一致"不能靠比对 SHA，只能靠三件输入完全相同：
//   1. 源 JDK 的 release 构建号   2. 模块清单   3. jlink flags
// 三者都在 recipe 里，本脚本强制校验第 1 项、机械套用第 2/3 项。
// 任何人手敲 jlink 命令都可能漏 flag 或改模块，因此**不要手敲**，一律走本脚本。
//
// 用法：
//   npm run jre:build                          # 自动探测源 JDK；找不到就按 recipe 自动下载
//   npm run jre:build -- --jdk "C:\\path\\to\\jdk-21.0.11+10"
//   npm run jre:build -- --no-download         # 只用本机已有 JDK，不联网（诊断用）
//   npm run jre:build -- --arch x64            # mac 上用 Rosetta 产 x64 时显式声明目标架构
//   npm run jre:build -- --force               # 覆盖已存在的 jre-<arch>/
//   npm run jre:build -- --out some-dir        # 输出到别处（调试用，不影响打包）
//
// PowerShell 注意：与 fetch-jre.mjs 同一个坑 —— PowerShell 会吞掉独立的 "--"，
// 于是 npm 认领 --force 等 flag。本脚本同样从 npm_config_* 回收，两种 shell 行为一致。

import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'
import { createRequire } from 'node:module'

import {
  KNOWN_ARCHES,
  clientRoot,
  ensureSourceJdk,
  jdkMatchesRecipe,
  loadRecipe,
  normalizeJdkHome,
  readReleaseKey,
} from './lib/jre-runtime.mjs'

const require = createRequire(import.meta.url)
const recipe = loadRecipe()

function log(msg) { console.log(`[build-jre] ${msg}`) }
function fail(msg) { console.error(`[build-jre] 失败: ${msg}`); process.exit(1) }

function parseArgs(rawArgs, env) {
  const parsed = { force: false, jdk: null, linkerJdk: null, arch: null, out: null, noDownload: false }
  if (env.npm_config_force === 'true') parsed.force = true
  if (env.npm_config_jdk) parsed.jdk = env.npm_config_jdk
  if (env.npm_config_linker_jdk) parsed.linkerJdk = env.npm_config_linker_jdk
  if (env.npm_config_out) parsed.out = env.npm_config_out
  if (env.npm_config_no_download === 'true') parsed.noDownload = true

  for (let i = 0; i < rawArgs.length; i += 1) {
    const token = rawArgs[i]
    if (token === '--force') { parsed.force = true; continue }
    if (token === '--no-download') { parsed.noDownload = true; continue }
    if (token === '--jdk' || token === '--linker-jdk' || token === '--arch' || token === '--out') {
      const value = rawArgs[i + 1]
      if (!value) throw new Error(`${token} 需要跟一个值`)
      if (token === '--arch' && !KNOWN_ARCHES.includes(value)) {
        throw new Error(`--arch 需要 ${KNOWN_ARCHES.join(' / ')}，收到: ${value}`)
      }
      const key = token === '--linker-jdk' ? 'linkerJdk' : token.slice(2)
      parsed[key] = value
      i += 1
      continue
    }
    if (KNOWN_ARCHES.includes(token)) { parsed.arch = token; continue }
    throw new Error(
      `无法识别的参数: ${token}\n` +
      `  用法: node scripts/build-jre.mjs [x64|arm64] [--jdk <target-jdk>] [--linker-jdk <host-jdk>] [--force] [--out <dir>] [--no-download]`,
    )
  }
  return parsed
}

// 源 JDK 的探测 / 构建号校验 / 自动下载都在 scripts/lib/jre-runtime.mjs 的 ensureSourceJdk 里，
// 与 fetch-jre.mjs 共用同一套判定。这里不再自己实现，避免两处判定漂移
// （历史问题：build 认"构建号必须一致"，fetch 只认目录存在，于是两条路径产出不同运行时）。

// JEP 493：Adoptium 从 JDK 24 起不再随包分发 jmods/，届时 jlink 需换 linkable-runtime 路径。
// JDK 21 仍带 jmods/，此处显式校验，缺失时给出明确指引而不是让 jlink 报一句难懂的错。
function verifyJmods(jdkHome) {
  const jmodsDir = path.join(jdkHome, 'jmods')
  if (!fs.existsSync(jmodsDir)) {
    fail(
      `源 JDK 缺少 jmods/ 目录: ${jmodsDir}\n` +
      `  jlink 需要 jmods 才能生成运行时。常见原因：装的是 JRE 而不是 JDK，或用了 JDK 24+（JEP 493 起不再分发 jmods）。\n` +
      `  请安装 recipe 钉定的完整 JDK: ${recipe.sourceJdk.release}`,
    )
  }
  const jmods = fs.readdirSync(jmodsDir).filter((f) => f.endsWith('.jmod'))
  const available = new Set(jmods.map((f) => f.replace(/\.jmod$/, '')))
  const missing = recipe.modules.filter((m) => !available.has(m))
  if (missing.length) {
    fail(`源 JDK 的 jmods/ 缺少以下模块: ${missing.join(', ')}（共 ${jmods.length} 个 jmod）`)
  }
  log(`jmods/ 校验通过：${jmods.length} 个 jmod，recipe 的 ${recipe.modules.length} 个模块全部齐备`)
}

function runJlink(targetJdkHome, linkerJdkHome, outDir) {
  const jlink = path.join(linkerJdkHome, 'bin', process.platform === 'win32' ? 'jlink.exe' : 'jlink')
  if (!fs.existsSync(jlink)) fail(`未找到 jlink: ${jlink}`)

  // 模块顺序取 recipe 原序（recipe 里按字母排好），避免不同机器传入顺序不同。
  const args = [
    '--module-path', path.join(targetJdkHome, 'jmods'),
    '--add-modules', recipe.modules.join(','),
    ...recipe.flags,
    '--output', outDir,
  ]
  log(`jlink → ${outDir}`)
  if (targetJdkHome !== linkerJdkHome) {
    log(`  交叉链接：host jlink=${linkerJdkHome}，target jmods=${targetJdkHome}`)
  }
  log(`  模块 ${recipe.modules.length} 个，flags: ${recipe.flags.join(' ')}`)
  const started = Date.now()
  execFileSync(jlink, args, { stdio: 'inherit' })
  return ((Date.now() - started) / 1000).toFixed(1)
}

// jlink 产物的 release 文件只有 JAVA_VERSION 与 MODULES（没有 OS_NAME / OS_ARCH），
// 所以模块集要从这里读，架构/OS 要靠 jreArch.cjs 的二进制头嗅探。
function readProducedModules(outDir) {
  const text = fs.readFileSync(path.join(outDir, 'release'), 'utf8')
  const m = /^MODULES="?([^"\r\n]+)"?/m.exec(text)
  if (!m) fail(`产物 release 文件里没有 MODULES: ${outDir}`)
  return new Set(m[1].trim().split(/\s+/))
}

function verifyOutput(outDir, targetArch) {
  const javaExe = path.join(outDir, 'bin', process.platform === 'win32' ? 'java.exe' : 'java')
  if (!fs.existsSync(javaExe)) fail(`产物里没有 ${javaExe}`)

  const produced = readProducedModules(outDir)
  const missing = recipe.modules.filter((m) => !produced.has(m))
  if (missing.length) fail(`产物缺少 recipe 要求的模块: ${missing.join(', ')}`)

  // 四个致命模块单独再断言一次：它们缺失时构建期与启动期都不报错，只在运行时炸。
  const fatal = Object.keys(recipe._fatalModules).filter((k) => !k.startsWith('_'))
  const fatalMissing = fatal.filter((m) => !produced.has(m))
  if (fatalMissing.length) fail(`产物缺少致命模块: ${fatalMissing.join(', ')}`)

  const { detectJreArch, detectJreOs } = require(path.join(clientRoot, 'electron', 'jreArch.cjs'))
  const actualArch = detectJreArch(outDir)
  const actualOs = detectJreOs(outDir)
  if (!actualArch) {
    fail(
      `无法判定产物架构（${outDir}）。若在 mac 上，检查 bin/java 是否为 universal 二进制：\n` +
      `  file "${javaExe}"\n` +
      `打包期的 stage-jre.cjs 同样判不出来，会中止构建。处理办法见\n` +
      `  docs/JDK21升级与JRE裁剪实施文档-2026-07-27.md §3.6`,
    )
  }
  if (actualArch !== targetArch) {
    fail(`产物架构为 ${actualArch}，期望 ${targetArch}。源 JDK 与目标架构不匹配。`)
  }
  const sizeMb = (dirSize(outDir) / 1024 / 1024).toFixed(1)
  log(`产物校验通过 → ${actualOs}/${actualArch}，${produced.size} 个模块，${sizeMb} MB`)
  return { os: actualOs, arch: actualArch, moduleCount: produced.size, sizeMb }
}

function dirSize(dir) {
  let total = 0
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) total += dirSize(full)
    else if (entry.isFile()) total += fs.statSync(full).size
  }
  return total
}

async function main() {
  const parsed = parseArgs(process.argv.slice(2), process.env)
  const targetArch = parsed.arch || (process.arch === 'arm64' ? 'arm64' : process.arch)
  if (!KNOWN_ARCHES.includes(targetArch)) fail(`不支持的架构: ${targetArch}`)

  // 找不到合规源 JDK 时自动按 recipe 下载**本平台**那一份（sha256 校验后才用）。
  // 这样一台新机器 npm run jre:build 就能跑通，不用先人肉装 JDK、再设 JDK21_HOME。
  let jdkHome
  try {
    const resolved = await ensureSourceJdk(recipe, {
      explicit: parsed.jdk,
      allowDownload: !parsed.noDownload,
      log,
    })
    jdkHome = resolved.jdkHome
  } catch (e) {
    fail(e.message)
  }
  log(`源 JDK: ${jdkHome}`)
  log(`  ${recipe.sourceJdk.distribution} ${readReleaseKey(jdkHome, 'IMPLEMENTOR_VERSION')}（构建号校验通过）`)
  verifyJmods(jdkHome)

  let linkerJdkHome = jdkHome
  if (parsed.linkerJdk) {
    linkerJdkHome = normalizeJdkHome(parsed.linkerJdk)
    const verdict = jdkMatchesRecipe(linkerJdkHome, recipe)
    if (!verdict.ok) fail(`host linker JDK 不符合 recipe: ${verdict.detail}（${parsed.linkerJdk}）`)
    const jlink = path.join(linkerJdkHome, 'bin', process.platform === 'win32' ? 'jlink.exe' : 'jlink')
    if (!fs.existsSync(jlink)) fail(`host linker JDK 缺少 jlink: ${jlink}`)
    log(`host linker JDK: ${linkerJdkHome}（${verdict.detail}）`)
  }

  const outDir = path.resolve(clientRoot, parsed.out || `jre-${targetArch}`)
  if (fs.existsSync(outDir)) {
    if (!parsed.force) {
      fail(`${outDir} 已存在。确认要覆盖请加 --force（会先删除该目录）。`)
    }
    log(`--force：删除已存在的 ${path.basename(outDir)}/`)
    fs.rmSync(outDir, { recursive: true, force: true })
  }

  const elapsed = runJlink(jdkHome, linkerJdkHome, outDir)
  verifyOutput(outDir, targetArch)

  log(`完成：${path.basename(outDir)}/ 用时 ${elapsed}s`)
  // 默认输出目录与 fetch-jre.mjs 的目标目录同为 jre-<arch>/。
  // 老版本 fetch 会无条件 rmSync 掉它，于是 build 完再跑一次 jre:fetch，
  // jlink 产物被静默换成清单里的旧运行时，jre:package 打出来的就是错的东西。
  // 现在 fetch 先按 recipe 实判目录内容，满足就原样保留，这条互踩已消除。
  if (!parsed.out) {
    log(`提示：${path.basename(outDir)}/ 也是 npm run jre:fetch 的目标目录；`)
    log(`      它已满足 recipe，fetch 会识别并跳过，不会覆盖（除非显式 --force）。`)
  }
  log(`下一步：npm run jre:probe -- --jdk "${jdkHome}"   # 九项探针，必须全绿`)
  log(`然后：  npm run jre:package`)
}

const invokedDirectly =
  !!process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href
if (invokedDirectly) {
  main().catch((e) => fail(e.message))
}

// normalizeJdkHome / expectedImplementorVersion 已迁到 scripts/lib/jre-runtime.mjs，
// 这里转导出，保持既有单测的 import 路径不变。
export { normalizeJdkHome, expectedImplementorVersion } from './lib/jre-runtime.mjs'
export { parseArgs, KNOWN_ARCHES }
