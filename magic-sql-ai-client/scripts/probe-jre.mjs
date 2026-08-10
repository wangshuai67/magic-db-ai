#!/usr/bin/env node
/**
 * probe-jre.mjs — 用九项运行期探针验证裁剪后的运行时是否满足应用契约。
 *
 * 为什么不能直接 `<runtime>/bin/java RuntimeProbe.java`：
 *   单文件源码启动器依赖 jdk.compiler，而裁剪运行时正确地没有这个模块，
 *   直接跑会得到 `java.lang.InternalError: Module jdk.compiler not in boot Layer`。
 *   所以这里固定两步：先用完整 JDK 的 javac 编译，再用目标运行时执行 class。
 *
 * 用法：
 *   node scripts/probe-jre.mjs                     # 探测 ./jre-<本机 arch>
 *   node scripts/probe-jre.mjs --runtime jre-arm64
 *   node scripts/probe-jre.mjs --runtime /path/to/jre --jdk /path/to/jdk21
 *
 * 退出码：0 = 九项全绿；1 = 至少一项 FAIL 或环境不满足。
 */
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'

import { ensureSourceJdk, loadRecipe, KNOWN_ARCHES } from './lib/jre-runtime.mjs'

const scriptDir = path.dirname(fileURLToPath(import.meta.url))
const clientRoot = path.resolve(scriptDir, '..')
const recipe = loadRecipe()
const PROBE_SRC = path.join(scriptDir, 'jre-probe', 'RuntimeProbe.java')
const PROBE_CLASS = 'RuntimeProbe'
const EXPECTED_PROBES = 9

const require = createRequire(import.meta.url)

function log(msg) {
  process.stdout.write(`${msg}\n`)
}

function fail(msg, hint) {
  process.stderr.write(`\n[probe-jre] 失败：${msg}\n`)
  if (hint) process.stderr.write(`${hint}\n`)
  process.exit(1)
}

/**
 * PowerShell 会吞掉裸 `--`，导致 npm 把 `--runtime x` 变成 npm_config_runtime。
 * 与 fetch-jre.mjs / build-jre.mjs 保持同一套兼容策略。
 */
export function parseArgs(argv, env = {}) {
  const out = { runtime: '', jdk: '', keep: false }
  const rest = []
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--runtime' || arg === '-r') {
      out.runtime = argv[i + 1] ?? ''
      i += 1
    } else if (arg.startsWith('--runtime=')) {
      out.runtime = arg.slice('--runtime='.length)
    } else if (arg === '--jdk') {
      out.jdk = argv[i + 1] ?? ''
      i += 1
    } else if (arg.startsWith('--jdk=')) {
      out.jdk = arg.slice('--jdk='.length)
    } else if (arg === '--keep') {
      out.keep = true
    } else if (arg && !arg.startsWith('-')) {
      rest.push(arg)
    }
  }
  if (!out.runtime && env.npm_config_runtime) out.runtime = String(env.npm_config_runtime)
  if (!out.jdk && env.npm_config_jdk) out.jdk = String(env.npm_config_jdk)
  if (!out.keep && env.npm_config_keep) out.keep = true
  // 允许 `npm run jre:probe jre-arm64` 这种裸参数
  if (!out.runtime && rest.length > 0) out.runtime = rest[0]
  return out
}

function normalizeJdkHome(dir) {
  if (!dir) return ''
  const macHome = path.join(dir, 'Contents', 'Home')
  if (fs.existsSync(path.join(macHome, 'bin', 'javac')) || fs.existsSync(path.join(macHome, 'bin', 'javac.exe'))) {
    return macHome
  }
  return dir
}

function javacPath(jdkHome) {
  return path.join(jdkHome, 'bin', process.platform === 'win32' ? 'javac.exe' : 'javac')
}

function javaPath(runtimeDir) {
  return path.join(runtimeDir, 'bin', process.platform === 'win32' ? 'java.exe' : 'java')
}

// 先按显式/环境变量取，取不到就走 ensureSourceJdk：与 build-jre 同一套探测 + 必要时按
// recipe 自动下载。理由是"探针跑不起来"最常见的原因就是这台机器还没有 21，
// 而这件事脚本自己能解决，不该退给人做一遍手工安装。
async function resolveJdkHome(explicit) {
  const candidates = [
    explicit,
    process.env.JDK21_HOME,
    process.env.JAVA_HOME_21,
    process.env.JAVA_HOME,
  ]
    .filter(Boolean)
    .map((d) => normalizeJdkHome(path.resolve(d)))

  for (const dir of candidates) {
    if (fs.existsSync(javacPath(dir))) return dir
  }

  try {
    const { jdkHome } = await ensureSourceJdk(recipe, { explicit, log })
    if (fs.existsSync(javacPath(jdkHome))) return jdkHome
    fail(`探测到的 JDK 没有 javac: ${jdkHome}（可能装的是 JRE）`)
  } catch (e) {
    fail(
      '找不到可用的 JDK（需要 bin/javac 来预编译探针），自动准备也失败了。',
      [
        e.message,
        '',
        '可用 --jdk 显式指定：node scripts/probe-jre.mjs --jdk "C:\\path\\to\\jdk-21"',
        '探针用哪个 JDK 编译都可以（只用到 javac），但建议与 jre-recipe.json pin 的版本一致，',
        '避免 class 文件版本高于目标运行时。',
      ].join('\n'),
    )
  }
  return ''
}

function resolveRuntimeDir(explicit) {
  if (explicit) {
    // 同族脚本的参数口径不一致会咬人：fetch-jre / build-jre 收的是架构名（x64 / arm64），
    // 这里收的是目录。`npm run jre:probe -- x64` 于是被解释成 ./x64 并报「没有 bin\java.exe」。
    // 裸架构名先按 jre-<arch> 解释，解释不通再当路径处理，两种口径都能用。
    if (KNOWN_ARCHES.includes(explicit)) {
      const byArch = path.join(clientRoot, `jre-${explicit}`)
      if (fs.existsSync(javaPath(byArch))) return byArch
    }
    const dir = path.resolve(explicit)
    if (!fs.existsSync(javaPath(dir))) {
      const hint = KNOWN_ARCHES.includes(explicit)
        ? `（已按架构名试过 ${path.join(clientRoot, `jre-${explicit}`)}，也不存在）`
        : ''
      fail(`运行时目录里没有 ${path.relative(dir, javaPath(dir))}：${dir}${hint}`)
    }
    return dir
  }
  const guesses = [
    path.join(clientRoot, `jre-${process.arch}`),
    path.join(clientRoot, 'jre'),
  ]
  for (const dir of guesses) {
    if (fs.existsSync(javaPath(dir))) return dir
  }
  fail(
    `未指定 --runtime，且默认位置都不存在：\n  ${guesses.join('\n  ')}`,
    '先执行 `npm run jre:build`（本机 jlink 产出）或 `npm run jre:fetch`（从 R2 下载）。',
  )
  return ''
}

/** 读取 jlink 产物 release 里的 MODULES / JAVA_VERSION，用于报告里标注被测对象。 */
function describeRuntime(runtimeDir) {
  const info = { javaVersion: '', moduleCount: 0, arch: null, os: null }
  const releaseFile = path.join(runtimeDir, 'release')
  if (fs.existsSync(releaseFile)) {
    const text = fs.readFileSync(releaseFile, 'utf8')
    const version = /^JAVA_VERSION="?([^"\r\n]+)"?/m.exec(text)
    if (version) info.javaVersion = version[1]
    const modules = /^MODULES="?([^"\r\n]+)"?/m.exec(text)
    if (modules) info.moduleCount = modules[1].trim().split(/\s+/).filter(Boolean).length
  }
  try {
    const { detectJreArch, detectJreOs } = require(path.join(clientRoot, 'electron', 'jreArch.cjs'))
    info.arch = detectJreArch(runtimeDir)
    info.os = detectJreOs(runtimeDir)
  } catch {
    // jreArch.cjs 不可用时不影响探针本身
  }
  return info
}

function compileProbe(jdkHome, outDir) {
  fs.mkdirSync(outDir, { recursive: true })
  const res = spawnSync(
    javacPath(jdkHome),
    ['-encoding', 'UTF-8', '-d', outDir, PROBE_SRC],
    { encoding: 'utf8' },
  )
  if (res.error) fail(`调用 javac 失败：${res.error.message}`)
  if (res.status !== 0) {
    fail(
      `探针编译失败（javac 退出码 ${res.status}）。`,
      [res.stdout, res.stderr].filter(Boolean).join('\n'),
    )
  }
  const cls = path.join(outDir, `${PROBE_CLASS}.class`)
  if (!fs.existsSync(cls)) fail(`javac 没有产出 ${PROBE_CLASS}.class`)
  return outDir
}

function runProbe(runtimeDir, classpath) {
  const started = Date.now()
  const res = spawnSync(
    javaPath(runtimeDir),
    ['-cp', classpath, PROBE_CLASS],
    { encoding: 'utf8' },
  )
  const elapsedMs = Date.now() - started
  if (res.error) fail(`调用目标运行时的 java 失败：${res.error.message}`)
  return {
    status: res.status,
    stdout: res.stdout ?? '',
    stderr: res.stderr ?? '',
    elapsedMs,
  }
}

/**
 * 探针每行形如 `  [ OK ] 名称` / `  [FAIL] 名称  (expected ...)`，这里只做汇总统计。
 * 注意标记里的空格：RuntimeProbe.check() 打的是 `[ OK ]` 而不是 `[PASS]`，
 * 正则写错会导致九项全绿也被判成 0 项通过。末行还有 `RESULT: ...` 汇总，
 * 用它交叉校验，避免只靠退出码。
 */
export function summarize(stdout) {
  const lines = stdout.split(/\r?\n/)
  const pass = []
  const failed = []
  let resultLine = ''
  for (const line of lines) {
    const m = /^\s*\[\s*(OK|FAIL)\s*\]\s*(.*)$/.exec(line)
    if (m) {
      if (m[1] === 'OK') pass.push(m[2].trim())
      else failed.push(m[2].trim())
      continue
    }
    const r = /^\s*RESULT:\s*(.*)$/.exec(line)
    if (r) resultLine = r[1].trim()
  }
  return { pass, failed, total: pass.length + failed.length, resultLine }
}

async function main() {
  const args = parseArgs(process.argv.slice(2), process.env)
  if (!fs.existsSync(PROBE_SRC)) fail(`探针源码不存在：${PROBE_SRC}`)

  const jdkHome = await resolveJdkHome(args.jdk)
  const runtimeDir = resolveRuntimeDir(args.runtime)
  const info = describeRuntime(runtimeDir)

  log('[probe-jre] 被测运行时')
  log(`  目录        : ${runtimeDir}`)
  log(`  JAVA_VERSION: ${info.javaVersion || '(release 缺失)'}`)
  log(`  模块数      : ${info.moduleCount || '(未知)'}`)
  log(`  os/arch     : ${info.os ?? 'unknown'}/${info.arch ?? 'unknown'}`)
  log(`  编译用 JDK  : ${jdkHome}`)

  if (info.arch === null) {
    log('  [warn] 无法判定 arch。mac 上多为 universal(fat) 二进制，stage-jre 会因此拒绝打包。')
  }

  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'magicdb-probe-'))
  let result
  try {
    compileProbe(jdkHome, outDir)
    result = runProbe(runtimeDir, outDir)
  } finally {
    if (!args.keep) {
      fs.rmSync(outDir, { recursive: true, force: true })
    } else {
      log(`  [keep] 保留编译输出：${outDir}`)
    }
  }

  log('')
  if (result.stdout.trim()) log(result.stdout.trimEnd())
  if (result.stderr.trim()) process.stderr.write(`${result.stderr.trimEnd()}\n`)

  const summary = summarize(result.stdout)
  log('')
  log(`[probe-jre] 通过 ${summary.pass.length}/${summary.total}，耗时 ${(result.elapsedMs / 1000).toFixed(2)}s`)

  if (result.status !== 0 || summary.failed.length > 0) {
    process.stderr.write(
      [
        '',
        `[probe-jre] 失败：${summary.failed.length} 项探针不通过（java 退出码 ${result.status}）。`,
        ...summary.failed.map((n) => `  - ${n}`),
        '',
        '常见原因：jre-recipe.json 的 modules 少了下面任一个（jdeps 看不到它们，靠 SPI/反射加载）：',
        '  jdk.crypto.ec   ECDHE 握手 → HTTPS 调用 AI 网关失败',
        '  jdk.unsupported sun.misc.Unsafe → Objenesis/CGLIB 代理创建失败（Spring 启动即崩）',
        '  jdk.localedata  中文 locale → 日期/排序输出退化为英文',
        '  jdk.zipfs       jar FileSystemProvider → 读取 jar 内资源失败',
      ].join('\n') + '\n',
    )
    process.exit(1)
  }

  if (summary.total !== EXPECTED_PROBES) {
    process.stderr.write(
      `\n[probe-jre] 失败：只解析到 ${summary.total} 项探针输出，预期 ${EXPECTED_PROBES} 项。\n` +
        '探针没跑完（可能中途抛异常），不能当作通过。\n',
    )
    process.exit(1)
  }

  // 不只信退出码：探针最后会打 `RESULT: ALL PROBES PASSED`，缺这行说明 main() 提前退出了。
  if (summary.resultLine !== 'ALL PROBES PASSED') {
    process.stderr.write(
      `\n[probe-jre] 失败：未看到 "RESULT: ALL PROBES PASSED"（实际 "${summary.resultLine}"）。\n`,
    )
    process.exit(1)
  }

  log('[probe-jre] 九项探针全部通过，运行时满足应用契约。')
}

const invokedDirectly =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))
if (invokedDirectly) main().catch((e) => fail(e.message))
