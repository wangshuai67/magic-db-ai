// 内嵌运行时的共享判定与准备逻辑，被 fetch-jre.mjs / build-jre.mjs / package-jre.mjs 共用。
//
// 为什么要有这一层：原先「四平台都齐了才能翻 manifest」是个假约束。
// 一台 Windows 机器永远打不出 mac 安装包，它也不需要知道 mac 的对象在不在 R2 上；
// 它只需要保证**自己这一个平台+架构**的运行时是 recipe 钉定的那份。
// 把「目标状态」从 manifest 挪到 recipe 之后，每个环境各自收敛：
//   recipe   = 目标（Temurin 21.0.11+10 + 模块清单 + jlink flags），全局唯一、入库
//   manifest = 已发布到 R2 的产物索引，**逐条独立**、可以为空、可以只有一个平台
// R2 从此是「加速器」而不是「前置条件」：有镜像就下载，没镜像就本机 jlink 现做。
//
// 纯逻辑放这里以便单测；副作用（下载/解压）也在这里，但都以显式参数注入 log。

import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { pipeline } from 'node:stream/promises'
import { execFileSync } from 'node:child_process'

const libDir = path.dirname(fileURLToPath(import.meta.url))
export const scriptsDir = path.resolve(libDir, '..')
export const clientRoot = path.resolve(scriptsDir, '..')

export const KNOWN_ARCHES = ['x64', 'arm64']

export function loadRecipe() {
  return JSON.parse(fs.readFileSync(path.join(scriptsDir, 'jre-recipe.json'), 'utf8'))
}

export function loadManifest() {
  return JSON.parse(fs.readFileSync(path.join(scriptsDir, 'jre-manifest.json'), 'utf8'))
}

/** 当前平台+架构的 key，与 manifest.binaries / recipe.sourceJdk.platforms 同一口径。 */
export function platformKey(platform, arch) {
  return `${platform}-${arch}`
}

export function sha256File(filePath) {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256')
    const stream = createReadStream(filePath)
    stream.on('error', reject)
    stream.on('data', (chunk) => hash.update(chunk))
    stream.on('end', () => resolve(hash.digest('hex')))
  })
}

/** 从 release 文件里取某个键；文件不存在或键缺失返回 null。 */
export function readReleaseKey(dir, key) {
  try {
    const text = fs.readFileSync(path.join(dir, 'release'), 'utf8')
    const m = new RegExp(`^${key}="?([^"\\r\\n]+)"?`, 'm').exec(text)
    return m ? m[1] : null
  } catch {
    return null
  }
}

/**
 * 读一个运行时目录的自述信息。
 *
 * jlink 产物的 release 只有 JAVA_VERSION 与 MODULES 两个键——没有 IMPLEMENTOR、
 * 没有 OS_NAME、没有 OS_ARCH。所以「是不是裁剪运行时」只能靠 MODULES 是否存在判断，
 * 「厂商」在这一层判不出来（要实跑 java -XshowSettings，见 package-jre.mjs）。
 */
export function inspectRuntimeDir(dir) {
  const binDir = path.join(dir, 'bin')
  if (!fs.existsSync(binDir)) return { exists: false, dir }
  const javaVersion = readReleaseKey(dir, 'JAVA_VERSION')
  const modulesRaw = readReleaseKey(dir, 'MODULES')
  const implementor = readReleaseKey(dir, 'IMPLEMENTOR')
  return {
    exists: true,
    dir,
    javaVersion,
    implementor,
    // MODULES 缺失 = 不是 jlink 产物（完整 JDK/JRE 的 release 没有这个键）
    modules: modulesRaw ? new Set(modulesRaw.trim().split(/\s+/)) : null,
    isJlink: !!modulesRaw,
  }
}

/**
 * 判断一个运行时目录是否已经满足 recipe。返回 { ok, reason }。
 *
 * 四条否决理由分别对应踩过的坑：
 *   missing      目录不存在
 *   not-jlink    是完整 JDK/JRE（比如被旧的 jre:fetch 换成了 Oracle 17 全量运行时）
 *   version      JAVA_VERSION 与 recipe 不符
 *   modules      缺 recipe 声明的模块（尤其是四个 SPI 致命模块）
 */
export function runtimeSatisfiesRecipe(info, recipe) {
  if (!info || !info.exists) return { ok: false, reason: 'missing', detail: '目录不存在或缺 bin/' }
  if (info.javaVersion !== recipe.sourceJdk.javaVersion) {
    return {
      ok: false,
      reason: 'version',
      detail: `JAVA_VERSION=${info.javaVersion ?? '未知'}，recipe 要求 ${recipe.sourceJdk.javaVersion}`,
    }
  }
  if (!info.isJlink) {
    return {
      ok: false,
      reason: 'not-jlink',
      detail: 'release 里没有 MODULES —— 这是完整 JDK/JRE，不是 jlink 裁剪运行时',
    }
  }
  const missing = recipe.modules.filter((m) => !info.modules.has(m))
  if (missing.length) {
    return { ok: false, reason: 'modules', detail: `缺模块: ${missing.join(', ')}` }
  }
  return { ok: true, reason: 'ok', detail: `${info.javaVersion} / ${info.modules.size} 模块` }
}

/**
 * manifest 条目是否可用于当前 recipe。
 *
 * 逐条判定而不是看 manifest 顶层：manifest 里可以同时存在「已翻到 21 的 win32-x64」
 * 和「还没产出的 darwin-arm64（不存在该 key）」。顶层一个 javaVersion 管四个平台，
 * 正是「必须四个都齐才能翻」这个假约束的根源。
 */
export function manifestEntryUsable(entry, recipe) {
  if (!entry) return { ok: false, reason: 'absent' }
  if (entry.javaVersion && entry.javaVersion !== recipe.sourceJdk.javaVersion) {
    return { ok: false, reason: 'stale', detail: `条目是 ${entry.javaVersion}，recipe 要求 ${recipe.sourceJdk.javaVersion}` }
  }
  if (entry.runtimeType && entry.runtimeType !== recipe.runtimeType) {
    return { ok: false, reason: 'stale', detail: `条目 runtimeType=${entry.runtimeType}，recipe 要求 ${recipe.runtimeType}` }
  }
  if (!entry.file || !/^[0-9a-f]{64}$/.test(entry.sha256 || '')) {
    return { ok: false, reason: 'malformed', detail: '缺 file 或 sha256 不是 64 位小写十六进制' }
  }
  return { ok: true, reason: 'ok' }
}

// ---------------------------------------------------------------------------
// 源 JDK 自动准备
//
// 为什么要自动下载：build-jre 原先要求机器上先有 Temurin 21.0.11+10，否则硬失败并让人
// 「按 recipe.sourceJdk.platforms 自己下」。那等于把每个新环境都卡在一步手工操作上。
// recipe 里已经逐平台记了 url + sha256 + bytes，完全可以自己取——取完照样校验，
// 校验不过就删掉并失败，安全性不变，但环境从「等人」变成「自洽」。
// ---------------------------------------------------------------------------

export function jdkCacheDir() {
  return path.join(os.homedir(), '.cache', 'magicdb-jdk')
}

export function archiveCacheDir() {
  return path.join(os.homedir(), '.cache', 'magicdb-jre')
}

/**
 * zip 解压必须用 bsdtar，不能靠 PATH 撞运气。
 * Windows 10/11 自带 System32\tar.exe 是 bsdtar（能读 zip）；Git for Windows 的
 * /usr/bin/tar 是 GNU tar，读 zip 直接报 "This does not look like a tar archive"。
 * Git-Bash 下 PATH 里 GNU tar 在前，所以必须显式定位 System32。
 */
export function resolveZipTar() {
  if (process.platform !== 'win32') return 'tar'
  const systemRoot = process.env.SystemRoot || process.env.windir || 'C:\\Windows'
  const bsdtar = path.join(systemRoot, 'System32', 'tar.exe')
  if (fs.existsSync(bsdtar)) return bsdtar
  return 'tar'
}

export async function downloadTo(url, destPath, { log = () => {} } = {}) {
  fs.mkdirSync(path.dirname(destPath), { recursive: true })
  const tempPath = `${destPath}.part`
  log(`下载 ${url}`)
  const response = await fetch(url, { redirect: 'follow' })
  if (!response.ok) throw new Error(`HTTP ${response.status} ${response.statusText} — ${url}`)
  try {
    await pipeline(response.body, createWriteStream(tempPath))
  } catch (e) {
    // 中断的下载必须清理 .part：残留文件不会被缓存命中逻辑识别（文件名不匹配），
    // 只会长期占着几百 MB，还让人误以为缓存已就绪。
    fs.rmSync(tempPath, { force: true })
    throw e
  }
  fs.renameSync(tempPath, destPath)
}

export function cleanStalePartFiles(dir, { log = () => {} } = {}) {
  if (!fs.existsSync(dir)) return
  for (const name of fs.readdirSync(dir)) {
    if (name.endsWith('.part')) {
      fs.rmSync(path.join(dir, name), { force: true })
      log(`清理残留的未完成下载: ${name}`)
    }
  }
}

/** 解压归档到 targetDir（先清空）。zip 走 bsdtar，tar.gz 用 -xpf 保留权限位与符号链接。 */
export function extractArchive(archivePath, targetDir, stripComponents) {
  fs.rmSync(targetDir, { recursive: true, force: true })
  fs.mkdirSync(targetDir, { recursive: true })
  const strip = `--strip-components=${stripComponents}`
  if (archivePath.endsWith('.zip')) {
    execFileSync(resolveZipTar(), ['-xf', archivePath, '-C', targetDir, strip], { stdio: 'inherit' })
    return
  }
  execFileSync('tar', ['-xpf', archivePath, '-C', targetDir, strip], { stdio: 'inherit' })
}

/** mac 的 JDK 是 xxx.jdk/Contents/Home/{bin,jmods}，Linux/Windows 扁平。归一到含 bin/ 的那层。 */
export function normalizeJdkHome(candidate) {
  if (!candidate) return null
  const direct = path.resolve(candidate)
  if (fs.existsSync(path.join(direct, 'bin'))) return direct
  const contentsHome = path.join(direct, 'Contents', 'Home')
  if (fs.existsSync(path.join(contentsHome, 'bin'))) return contentsHome
  // Temurin 的 tar.gz 解开后顶层是 jdk-21.0.11+10/，stripComponents 无法一刀切（mac 多一层），
  // 所以解到临时目录后再在这里下探一层找 bin/。
  if (fs.existsSync(direct)) {
    for (const name of fs.readdirSync(direct)) {
      const nested = normalizeJdkHome(path.join(direct, name))
      if (nested) return nested
    }
  }
  return null
}

/** Temurin 的 release 文件写作 IMPLEMENTOR_VERSION="Temurin-21.0.11+10"。 */
export function expectedImplementorVersion(recipe) {
  return `Temurin-${recipe.sourceJdk.release.replace(/^jdk-/, '')}`
}

/** 一个目录是不是 recipe 钉定的那份源 JDK（含 jmods，构建号一致）。 */
export function jdkMatchesRecipe(jdkHome, recipe) {
  if (!jdkHome) return { ok: false, detail: '路径为空' }
  const javaVersion = readReleaseKey(jdkHome, 'JAVA_VERSION')
  if (javaVersion !== recipe.sourceJdk.javaVersion) {
    return { ok: false, detail: `JAVA_VERSION=${javaVersion ?? '未知'}，期望 ${recipe.sourceJdk.javaVersion}` }
  }
  const implementorVersion = readReleaseKey(jdkHome, 'IMPLEMENTOR_VERSION')
  const expected = expectedImplementorVersion(recipe)
  if (implementorVersion !== expected) {
    return { ok: false, detail: `IMPLEMENTOR_VERSION=${implementorVersion ?? '缺失'}，期望 ${expected}`, buildMismatch: true }
  }
  if (!fs.existsSync(path.join(jdkHome, 'jmods'))) {
    return { ok: false, detail: '缺 jmods/（装的是 JRE 而不是 JDK，jlink 无法工作）' }
  }
  return { ok: true, detail: implementorVersion }
}

/** 探测顺序：显式 > JDK21_HOME > JAVA_HOME_21 > JAVA_HOME > 自动下载缓存 > 常见安装位置。 */
export function candidateJdkHomes(recipe, explicit) {
  const list = []
  if (explicit) list.push(explicit)
  for (const key of ['JDK21_HOME', 'JAVA_HOME_21', 'JAVA_HOME']) {
    if (process.env[key]) list.push(process.env[key])
  }
  const release = recipe.sourceJdk.release
  // 自动下载的落点（本函数与 ensureSourceJdk 共用同一路径口径）
  list.push(path.join(jdkCacheDir(), release))
  const home = os.homedir()
  list.push(path.join(home, '.cache', 'temurin21', release))
  list.push(path.join(home, '.cache', 'temurin21', 'jdk21'))
  if (process.platform === 'win32') {
    list.push(path.join('C:', 'Program Files', 'Eclipse Adoptium', `jdk-${recipe.sourceJdk.javaVersion}.10-hotspot`))
  } else if (process.platform === 'darwin') {
    list.push('/Library/Java/JavaVirtualMachines/temurin-21.jdk/Contents/Home')
    list.push(path.join(home, '.sdkman', 'candidates', 'java', `${recipe.sourceJdk.javaVersion}-tem`))
  } else {
    list.push('/usr/lib/jvm/temurin-21-jdk-amd64')
    list.push(path.join(home, '.sdkman', 'candidates', 'java', `${recipe.sourceJdk.javaVersion}-tem`))
  }
  return list
}

/**
 * 确保本机有 recipe 钉定的源 JDK，没有就按 recipe 记录的 url+sha256 下载。
 *
 * 只取**当前平台+架构**那一条。这是「每个环境各自处理」的具体落点：
 * Windows 机器不需要、也不会去碰 mac 的 JDK 条目。
 *
 * allowDownload=false 时只探测不下载（给「想明确知道本机有没有」的调用方）。
 */
export async function ensureSourceJdk(recipe, { explicit = null, allowDownload = true, log = () => {} } = {}) {
  const tried = []
  for (const candidate of candidateJdkHomes(recipe, explicit)) {
    const home = normalizeJdkHome(candidate)
    if (!home) { tried.push(`${candidate} (无 bin/)`); continue }
    const verdict = jdkMatchesRecipe(home, recipe)
    if (verdict.ok) return { jdkHome: home, downloaded: false }
    // 构建号不符要单独喊出来：这正是「各机器各自装最新 21」会产生的情况。
    tried.push(`${home} (${verdict.detail})`)
  }

  const key = platformKey(process.platform, process.arch === 'arm64' ? 'arm64' : process.arch)
  const spec = recipe.sourceJdk.platforms[key]
  if (!spec) {
    throw new Error(
      `本机 ${key} 没有 recipe 记录的源 JDK 下载条目，且本地未找到可用 JDK。\n` +
      `  已尝试:\n${tried.map((t) => `    - ${t}`).join('\n') || '    (无)'}\n` +
      `  recipe.sourceJdk.platforms 有: ${Object.keys(recipe.sourceJdk.platforms).join(', ')}\n` +
      `  请用 --jdk <path> 指定 ${recipe.sourceJdk.release}，或给 recipe 补该平台条目。`,
    )
  }
  if (!allowDownload) {
    throw new Error(
      `本机未找到 ${recipe.sourceJdk.release}，且当前调用不允许自动下载。\n` +
      `  已尝试:\n${tried.map((t) => `    - ${t}`).join('\n') || '    (无)'}`,
    )
  }

  const cacheRoot = jdkCacheDir()
  cleanStalePartFiles(cacheRoot, { log })
  const archivePath = path.join(cacheRoot, spec.file)
  let needDownload = true
  if (fs.existsSync(archivePath)) {
    const actual = await sha256File(archivePath)
    if (actual === spec.sha256) { log(`源 JDK 归档缓存命中: ${spec.file}`); needDownload = false }
    else { log(`源 JDK 归档校验和不符，重新下载: ${spec.file}`); fs.rmSync(archivePath, { force: true }) }
  }
  if (needDownload) {
    log(`本机未找到 ${recipe.sourceJdk.release}，按 recipe 自动下载（${(spec.bytes / 1024 / 1024).toFixed(0)} MB）`)
    await downloadTo(spec.url, archivePath, { log })
    const actual = await sha256File(archivePath)
    if (actual !== spec.sha256) {
      fs.rmSync(archivePath, { force: true })
      throw new Error(
        `源 JDK SHA-256 校验失败，已删除下载文件。\n` +
        `  期望: ${spec.sha256}\n  实际: ${actual}\n` +
        `绝不使用来源不明的 JDK。`,
      )
    }
    log('源 JDK SHA-256 校验通过')
  }

  // Temurin 归档顶层是 jdk-21.0.11+10/（mac 还多 Contents/Home），不做 strip，
  // 解到 <cache>/<release>/ 后交给 normalizeJdkHome 下探。
  const targetDir = path.join(cacheRoot, recipe.sourceJdk.release)
  log(`解压源 JDK → ${targetDir}`)
  extractArchive(archivePath, targetDir, 0)
  const jdkHome = normalizeJdkHome(targetDir)
  const verdict = jdkMatchesRecipe(jdkHome, recipe)
  if (!verdict.ok) {
    throw new Error(`下载的源 JDK 不符合 recipe: ${verdict.detail}（${targetDir}）`)
  }
  log(`源 JDK 就绪: ${jdkHome} (${verdict.detail})`)
  return { jdkHome, downloaded: true }
}
