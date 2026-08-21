#!/usr/bin/env node
// 打包产物静态校验：在分发前拦住"能打出来但装不上/打不开"的包。
//
// 为什么需要它：installed-electron-smoke 只能验证**当前机器能跑的那个**产物。
// mac 一次构建产出 x64 + arm64，在 Intel 机器上永远跑不到 arm64 包，
// 结果 arm64 的问题只能等用户反馈——历史上就是这么漏出去的：
//   - arm64 包里塞了 x86_64 的 JRE（用户侧 errno -86 / "Unknown system error -86"）；
//   - .app 完全未签名（Intel 提示"无法验证开发者"；Apple Silicon 直接报"已损坏"，
//     且没有"仍要打开"入口，用户完全无法自救）。
// 这两类都能纯静态查出来，不需要能运行对应架构。
//
// 校验项（每个 .app）：
//   1. Electron 主二进制架构 == 产物声明架构
//   2. 内嵌 JRE 架构 == 产物声明架构
//   3. codesign --verify --deep --strict 通过
//   4. spctl -a -t exec 通过（Gatekeeper 实际判定）
//
// 跨平台校验项（每个产物的 resources 目录，Windows/Linux 也会跑）：
//   5. resources/mcp-bridge/mcp-stdio.cjs 存在且不在 app.asar 内
//   6. resources/backend/runtime 解包完整（classpath.idx 列出的每个 jar 都在）
//
// 3/4 在没有签名身份的开发机上必然失败。用 --allow-unsigned 可降级为警告，
// 便于本地迭代；CI / 正式发布必须**不带**该参数，让未签名成为硬失败。

import { execFile } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'
import { detectJreArch, detectJreOs } from '../../electron/jreArch.cjs'

const execFileAsync = promisify(execFile)
const repoRoot = path.resolve(import.meta.dirname, '..', '..')
const distDir = path.join(repoRoot, 'dist-electron')
const appPackage = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'))
const allowUnsigned = process.argv.includes('--allow-unsigned')

const findings = []
let hardFailures = 0
let warnings = 0

function record(level, target, check, message) {
  findings.push({ level, target, check, message })
  if (level === 'FAIL') hardFailures += 1
  if (level === 'WARN') warnings += 1
  const tag = level === 'PASS' ? 'PASS' : level === 'WARN' ? 'WARN' : 'FAIL'
  console.log(`[${tag}] ${target} :: ${check}${message ? ` — ${message}` : ''}`)
}

async function run(cmd, args) {
  try {
    const { stdout, stderr } = await execFileAsync(cmd, args, { maxBuffer: 8 * 1024 * 1024 })
    return { ok: true, stdout: stdout || '', stderr: stderr || '' }
  } catch (e) {
    return { ok: false, stdout: e.stdout || '', stderr: e.stderr || e.message || '' }
  }
}

// 从 mac / mac-arm64 目录名推断该产物的目标架构。
// electron-builder 的约定：默认架构目录不带后缀（mac = x64），其余带 -<arch>。
function inferArchFromDirName(dirName) {
  if (dirName === 'mac') return 'x64'
  const match = /^mac-(.+)$/.exec(dirName)
  return match ? match[1] : null
}

async function readMachOArch(binaryPath) {
  const result = await run('file', ['-b', binaryPath])
  if (!result.ok) return null
  const text = result.stdout
  if (/arm64/.test(text)) return 'arm64'
  if (/x86_64/.test(text)) return 'x64'
  return null
}

// asar 头部是一段 JSON 目录清单，位于文件开头。布局：
//   [0..3]  uint32 = 4
//   [4..7]  uint32 = pickle 长度
//   [8..11] uint32 = JSON 字节数
//   [12..]  JSON
// 解析失败不当硬失败——格式细节随 Electron 版本可能变，误报比漏报更烦人。
function readAsarHeaderJson(asarPath) {
  let fd = null
  try {
    fd = fs.openSync(asarPath, 'r')
    const prefix = Buffer.alloc(16)
    fs.readSync(fd, prefix, 0, 16, 0)
    const jsonSize = prefix.readUInt32LE(12)
    if (!jsonSize || jsonSize > 64 * 1024 * 1024) return null
    const jsonBuf = Buffer.alloc(jsonSize)
    fs.readSync(fd, jsonBuf, 0, jsonSize, 16)
    return jsonBuf.toString('utf8')
  } catch {
    return null
  } finally {
    if (fd !== null) {
      try { fs.closeSync(fd) } catch { /* ignore */ }
    }
  }
}

/**
 * MCP stdio bridge 的打包校验（跨平台）。
 *
 * 两件事都必须成立：
 *   1. resources/mcp-bridge/mcp-stdio.cjs 是真实文件——Electron 以 RunAsNode 执行脚本
 *      需要真实文件系统路径。
 *   2. 它不在 app.asar 里——asar 内的路径无法被子进程执行，且一旦两处都有，
 *      很容易有人把路径指向 asar 那份，症状是打包版 MCP 直接起不来而开发态正常。
 */
function verifyMcpBridge(resourcesDir, label) {
  const bridgePath = path.join(resourcesDir, 'mcp-bridge', 'mcp-stdio.cjs')
  if (!fs.existsSync(bridgePath)) {
    record('FAIL', label, 'mcp bridge resource',
      `缺少 resources/mcp-bridge/mcp-stdio.cjs。stdio 桥在安装版无法启动`)
  } else {
    const sizeKb = (fs.statSync(bridgePath).size / 1024).toFixed(1)
    record('PASS', label, 'mcp bridge resource', `${sizeKb} KB`)
  }

  const asarPath = path.join(resourcesDir, 'app.asar')
  if (!fs.existsSync(asarPath)) {
    record('WARN', label, 'mcp bridge not in asar', '找不到 app.asar，跳过')
    return
  }
  const headerJson = readAsarHeaderJson(asarPath)
  if (!headerJson) {
    record('WARN', label, 'mcp bridge not in asar', '无法解析 app.asar 头部，跳过')
  } else if (headerJson.includes('mcp-bridge')) {
    record('FAIL', label, 'mcp bridge not in asar',
      'app.asar 里也打进了 electron/mcp-bridge。应只保留 extraResources 那一份')
  } else {
    record('PASS', label, 'mcp bridge not in asar', 'asar 内无 mcp-bridge')
  }
}

/**
 * 校验后端解包产物（resources/backend/runtime）。
 *
 * 安装版用摊平 classpath 启动后端（比 -jar 快约 2.4s，见 electron/backendLaunch.cjs）。
 * 这种布局的失效模式是"少了几个 jar 但目录还在"——运行时会退化成难查的
 * NoClassDefFoundError，或静默回退 -jar 让优化白做。因此这里逐项核对
 * classpath.idx 列出的每个 jar 是否真的存在，而不是只看目录在不在。
 */
function verifyBackendRuntime(resourcesDir, label) {
  const runtimeDir = path.join(resourcesDir, 'backend', 'runtime')
  const indexPath = path.join(runtimeDir, 'BOOT-INF', 'classpath.idx')
  const classesDir = path.join(runtimeDir, 'BOOT-INF', 'classes')

  if (!fs.existsSync(runtimeDir)) {
    record('FAIL', label, 'backend runtime', '缺少 resources/backend/runtime，后端无法启动')
    return
  }
  if (!fs.existsSync(classesDir)) {
    record('FAIL', label, 'backend runtime', '缺少 BOOT-INF/classes（应用类与 application.yml）')
    return
  }
  if (!fs.existsSync(indexPath)) {
    record('FAIL', label, 'backend runtime',
      '缺少 BOOT-INF/classpath.idx，运行时只能回退 -jar，启动优化失效')
    return
  }

  const entries = fs.readFileSync(indexPath, 'utf8')
    .split(/\r?\n/)
    .map((line) => /^-\s*"?([^"]+?)"?$/.exec(line.trim()))
    .filter(Boolean)
    .map((m) => m[1])
  if (entries.length === 0) {
    record('FAIL', label, 'backend runtime', 'classpath.idx 为空或无法解析')
    return
  }

  const missing = entries.filter((rel) => !fs.existsSync(path.join(runtimeDir, ...rel.split('/'))))
  if (missing.length > 0) {
    record('FAIL', label, 'backend runtime',
      `classpath.idx 列出 ${entries.length} 个依赖，缺少 ${missing.length} 个（如 ${missing.slice(0, 3).join(', ')}）`)
    return
  }

  // 应用类必须真的在，空的 classes 目录同样起不来。
  const appClass = path.join(classesDir, 'com', 'magicsqlai', 'MagicSqlAiServerApplication.class')
  if (!fs.existsSync(appClass)) {
    record('FAIL', label, 'backend runtime', '缺少 MagicSqlAiServerApplication.class')
    return
  }

  record('PASS', label, 'backend runtime', `${entries.length} 个依赖 jar + BOOT-INF/classes 完整`)

  // 解包版已经够用，再装一份 183MB 的 app.jar 纯属浪费安装体积。
  if (fs.existsSync(path.join(resourcesDir, 'backend', 'app.jar'))) {
    record('WARN', label, 'backend runtime', '同时打进了 app.jar，安装包多出约 183MB')
  }
}

/** 扫描 dist-electron 下所有产物的 resources 目录（win-unpacked / linux-unpacked / *.app）。 */
function findResourceDirs() {
  const dirs = []
  if (!fs.existsSync(distDir)) return dirs
  for (const entry of fs.readdirSync(distDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    const dirPath = path.join(distDir, entry.name)
    const flat = path.join(dirPath, 'resources')
    if (fs.existsSync(flat)) {
      dirs.push({ label: entry.name, resourcesDir: flat })
      continue
    }
    for (const inner of fs.readdirSync(dirPath).filter((n) => n.endsWith('.app'))) {
      const macRes = path.join(dirPath, inner, 'Contents', 'Resources')
      if (fs.existsSync(macRes)) dirs.push({ label: `${entry.name}/${inner}`, resourcesDir: macRes })
    }
  }
  return dirs
}

async function verifyAppBundle(appPath, expectedArch) {
  const label = `${path.basename(path.dirname(appPath))}/${path.basename(appPath)}`
  const contents = path.join(appPath, 'Contents')
  const plistPath = path.join(contents, 'Info.plist')

  if (!fs.existsSync(plistPath)) {
    record('FAIL', label, 'bundle structure', `缺少 Contents/Info.plist`)
    return
  }

  // --- 1. 主二进制架构 ---
  const plist = await run('plutil', ['-extract', 'CFBundleExecutable', 'raw', '-o', '-', plistPath])
  const exeName = plist.ok ? plist.stdout.trim() : null
  if (!exeName) {
    record('FAIL', label, 'main binary arch', '无法从 Info.plist 读取 CFBundleExecutable')
  } else {
    const exePath = path.join(contents, 'MacOS', exeName)
    const actual = await readMachOArch(exePath)
    if (!actual) record('FAIL', label, 'main binary arch', `无法判定 ${exeName} 的架构`)
    else if (actual !== expectedArch) {
      record('FAIL', label, 'main binary arch', `实际 ${actual}，产物目录声明 ${expectedArch}`)
    } else record('PASS', label, 'main binary arch', actual)
  }

  // --- 2. 内嵌 JRE 架构（历史事故点）---
  const jreDir = path.join(contents, 'Resources', 'jre')
  if (!fs.existsSync(path.join(jreDir, 'bin'))) {
    record('FAIL', label, 'bundled JRE', `缺少 Contents/Resources/jre/bin`)
  } else {
    const jreArch = detectJreArch(jreDir)
    const jreOs = detectJreOs(jreDir)
    if (!jreArch) {
      record('FAIL', label, 'bundled JRE arch', '无法判定内嵌 JRE 架构')
    } else if (jreArch !== expectedArch) {
      record('FAIL', label, 'bundled JRE arch',
        `实际 ${jreArch}，应为 ${expectedArch}。该包在目标机器上会以 errno -86 (EBADARCH) 失败`)
    } else {
      record('PASS', label, 'bundled JRE arch', `${jreArch}${jreOs ? ` (${jreOs})` : ''}`)
    }
    if (jreOs && jreOs !== 'darwin') {
      record('FAIL', label, 'bundled JRE os', `内嵌 JRE 是 ${jreOs} 的，不是 darwin`)
    }
  }

  // 后端产物完整性由跨平台的 verifyBackendRuntime 统一校验（mac 的 Contents/Resources
  // 也在 findResourceDirs 的扫描范围内），这里不再单独查后端产物。

  // --- 3. 代码签名完整性 ---
  const signLevel = allowUnsigned ? 'WARN' : 'FAIL'
  const verify = await run('codesign', ['--verify', '--deep', '--strict', appPath])
  if (verify.ok) {
    record('PASS', label, 'codesign --verify --deep --strict', '签名完整')
  } else {
    record(signLevel, label, 'codesign --verify --deep --strict',
      (verify.stderr || '').trim().split('\n')[0] || '校验失败')
  }

  // 是否真的有 Developer ID 签名（adhoc 不足以通过公证/Gatekeeper）
  const info = await run('codesign', ['-dvv', appPath])
  const signInfo = `${info.stdout}\n${info.stderr}`
  if (/Authority=Developer ID Application/.test(signInfo)) {
    record('PASS', label, 'signing identity', 'Developer ID Application')
  } else if (/Signature=adhoc/.test(signInfo)) {
    record(signLevel, label, 'signing identity',
      'adhoc 签名。Apple Silicon 上会被判定为"已损坏"且无"仍要打开"入口')
  } else {
    record(signLevel, label, 'signing identity', '未签名（no usable signature）')
  }

  // --- 5. Gatekeeper 实际判定 ---
  const assess = await run('spctl', ['-a', '-vvv', '-t', 'exec', appPath])
  if (assess.ok) {
    record('PASS', label, 'spctl assess', 'Gatekeeper 接受')
  } else {
    record(signLevel, label, 'spctl assess',
      (assess.stderr || '').trim().split('\n').slice(0, 2).join(' / ') || 'rejected')
  }
}

function printSummary() {
  console.log('')
  console.log(`校验完成：${findings.filter((f) => f.level === 'PASS').length} 通过, ${warnings} 警告, ${hardFailures} 失败`)
  if (hardFailures > 0) {
    if (!allowUnsigned) {
      console.log('提示：本地无签名身份时可加 --allow-unsigned 把签名类问题降级为警告；正式发布不要加。')
    }
    process.exitCode = 1
  }
}

async function main() {
  if (!fs.existsSync(distDir)) {
    throw new Error(`找不到构建输出目录：${distDir}。请先运行 npm run electron:build`)
  }

  // MCP bridge 校验与平台无关（纯文件系统 + asar 头部），在 mac 专属检查之前先跑，
  // 这样 Windows 上 verify:bundle 也不再是纯 skip。
  const resourceDirs = findResourceDirs()
  if (!resourceDirs.length) {
    record('WARN', 'mcp bridge', 'resource discovery', `${distDir} 下没有可检查的 resources 目录`)
  } else {
    for (const { label, resourcesDir } of resourceDirs) {
      verifyMcpBridge(resourcesDir, label)
      verifyBackendRuntime(resourcesDir, label)
    }
  }

  if (process.platform !== 'darwin') {
    console.log(`[skip] 签名/架构校验依赖 codesign/spctl/plutil，仅在 macOS 运行（当前 ${process.platform}）`)
    printSummary()
    return
  }

  const macDirs = fs.readdirSync(distDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && /^mac(-|$)/.test(entry.name))
    .map((entry) => entry.name)

  if (!macDirs.length) throw new Error(`${distDir} 下没有 mac* 产物目录`)

  for (const dirName of macDirs) {
    const expectedArch = inferArchFromDirName(dirName)
    const dirPath = path.join(distDir, dirName)
    const apps = fs.readdirSync(dirPath).filter((name) => name.endsWith('.app'))
    if (!apps.length) {
      record('FAIL', dirName, 'bundle structure', '目录下没有 .app')
      continue
    }
    if (!expectedArch) {
      record('FAIL', dirName, 'arch inference', `无法从目录名推断架构`)
      continue
    }
    for (const appName of apps) {
      await verifyAppBundle(path.join(dirPath, appName), expectedArch)
    }
  }

  // DMG 命名必须与官网下载链接一致，否则发布后链接 404。
  const dmgs = fs.readdirSync(distDir).filter((name) => name.endsWith('.dmg'))
  for (const arch of macDirs.map(inferArchFromDirName).filter(Boolean)) {
    const expected = `Magic-DB-AI-${appPackage.version}-${arch}.dmg`
    if (dmgs.includes(expected)) record('PASS', 'dmg naming', `${arch} 产物`, expected)
    else record('FAIL', 'dmg naming', `${arch} 产物`, `找不到当前版本产物 ${expected}`)
  }
  for (const name of dmgs) {
    if (/\s/.test(name)) {
      record('FAIL', 'dmg naming', name, '文件名含空格，会破坏下载 URL')
    }
  }

  printSummary()
}

main().catch((e) => {
  console.error(`[verify-packaged-bundle] 失败: ${e.message}`)
  process.exitCode = 1
})
