/**
 * package-jre.mjs — 把 jlink 产物打成可上传 R2 的归档，并输出 manifest 片段 + 上传命令。
 *
 * 关键约束（和 fetch-jre.mjs 的解包逻辑对齐，改一边就会坏）：
 *   1. 归档里必须只有一个顶层目录（jre-<arch>/），因为 fetch-jre.mjs 用
 *      stripComponents: 1 解包。多个顶层条目会把文件散落到 jre-<arch> 之外。
 *   2. Windows 出 .zip，mac/linux 出 .tar.gz —— 与 jre-manifest.spec.ts 的断言一致。
 *   3. Windows 上必须用 bsdtar（%SystemRoot%\System32\tar.exe）压 zip；
 *      Compress-Archive 会丢符号链接和权限位，GNU tar 又读不了 zip。
 *   4. mac/linux 用 `tar -czpf` 保权限位，否则 bin/java 解出来没有执行位。
 *
 * 用法：
 *   node scripts/package-jre.mjs                          # 打包 ./jre-<本机 arch>
 *   node scripts/package-jre.mjs --runtime out-lean-zh --arch x64
 *   node scripts/package-jre.mjs --out dist/jre-archives
 *
 * 本脚本只产出文件和命令文本，不做任何网络请求，也不碰 Cloudflare 凭据。
 */
import { spawnSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'

const scriptDir = path.dirname(fileURLToPath(import.meta.url))
const clientRoot = path.resolve(scriptDir, '..')
const RECIPE_PATH = path.join(scriptDir, 'jre-recipe.json')

const require = createRequire(import.meta.url)
const recipe = JSON.parse(fs.readFileSync(RECIPE_PATH, 'utf8'))

/**
 * 校验 recipe 形状。写这个的原因很实在：第一版把 r2.keyPrefix 拼成 r2.prefix，
 * 脚本照样退出 0，只是上传命令里多了个字面量 "undefined" —— 真按那条命令传，
 * 对象就落到错的 key 上，而 R2 对象不可变，改名要重传 35MB。
 * 缺字段必须在这里炸掉，不能靠人眼在输出里发现 undefined。
 */
function assertRecipeShape(r) {
  const missing = []
  const need = (label, value) => {
    if (value === undefined || value === null || value === '') missing.push(label)
  }
  need('sourceJdk.javaVersion', r?.sourceJdk?.javaVersion)
  need('artifact.namePattern', r?.artifact?.namePattern)
  need('artifact.topLevelDir', r?.artifact?.topLevelDir)
  need('artifact.stripComponents', r?.artifact?.stripComponents)
  need('artifact.ext', r?.artifact?.ext)
  need('r2.bucket', r?.r2?.bucket)
  need('r2.keyPrefix', r?.r2?.keyPrefix)
  need('r2.publicBaseUrl', r?.r2?.publicBaseUrl)
  need('r2.cacheControl', r?.r2?.cacheControl)
  if (missing.length > 0) {
    process.stderr.write(
      `\n[package-jre] 失败：jre-recipe.json 缺少字段：\n  ${missing.join('\n  ')}\n` +
        `文件：${RECIPE_PATH}\n`,
    )
    process.exit(1)
  }
}
assertRecipeShape(recipe)

function log(msg) {
  process.stdout.write(`${msg}\n`)
}

function fail(msg, hint) {
  process.stderr.write(`\n[package-jre] 失败：${msg}\n`)
  if (hint) process.stderr.write(`${hint}\n`)
  process.exit(1)
}

export function parseArgs(argv, env = {}) {
  const out = { runtime: '', arch: '', platform: '', out: '', force: false }
  const rest = []
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    const take = (name) => {
      out[name] = argv[i + 1] ?? ''
      i += 1
    }
    if (arg === '--runtime' || arg === '-r') take('runtime')
    else if (arg.startsWith('--runtime=')) out.runtime = arg.slice('--runtime='.length)
    else if (arg === '--arch') take('arch')
    else if (arg.startsWith('--arch=')) out.arch = arg.slice('--arch='.length)
    else if (arg === '--platform') take('platform')
    else if (arg.startsWith('--platform=')) out.platform = arg.slice('--platform='.length)
    else if (arg === '--out' || arg === '-o') take('out')
    else if (arg.startsWith('--out=')) out.out = arg.slice('--out='.length)
    else if (arg === '--force' || arg === '-f') out.force = true
    else if (arg && !arg.startsWith('-')) rest.push(arg)
  }
  // PowerShell 吞掉裸 `--`，npm 会把参数塞进 npm_config_*
  if (!out.runtime && env.npm_config_runtime) out.runtime = String(env.npm_config_runtime)
  if (!out.arch && env.npm_config_arch) out.arch = String(env.npm_config_arch)
  if (!out.platform && env.npm_config_platform) out.platform = String(env.npm_config_platform)
  if (!out.out && env.npm_config_out) out.out = String(env.npm_config_out)
  if (!out.force && env.npm_config_force) out.force = true
  if (!out.runtime && rest.length > 0) out.runtime = rest[0]
  return out
}

function javaBin(dir) {
  return path.join(dir, 'bin', process.platform === 'win32' ? 'java.exe' : 'java')
}

function resolveRuntimeDir(explicit) {
  const candidates = explicit
    ? [path.resolve(explicit), path.resolve(clientRoot, explicit)]
    : [path.join(clientRoot, `jre-${process.arch}`), path.join(clientRoot, 'jre')]
  for (const dir of candidates) {
    if (fs.existsSync(javaBin(dir))) return dir
  }
  fail(
    `找不到含 bin/java 的运行时目录：\n  ${candidates.join('\n  ')}`,
    '先跑 `npm run jre:build` 产出 jlink 运行时。',
  )
  return ''
}

export function canExecuteTargetRuntime(
  target,
  host = { os: process.platform, arch: process.arch },
) {
  return target.os === host.os && target.arch === host.arch
}

/**
 * 打包前确认这个目录确实是 recipe pin 的那个运行时。
 *
 * 写这个的原因：`jre:build` 的默认输出目录和 `jre:fetch` 的目标目录都是
 * `jre-<arch>/`，而 fetch 会先无条件删掉它。实测踩过一次 —— jlink 出的
 * 21.0.11 被换成清单里的 Oracle 17.0.11 全量运行时，而打包脚本一路 200，
 * 直到装到用户机器上才发现运行时不对。归档名里带的是 recipe 的版本号，
 * 所以名字和内容会对不上，且 R2 对象不可变，改名要重传 35MB+。
 */
function assertPinnedRuntime(runtimeDir, target) {
  const releaseFile = path.join(runtimeDir, 'release')
  if (!fs.existsSync(releaseFile)) {
    fail(
      `运行时缺少 release 文件：${releaseFile}`,
      'jlink 产物一定带 release。这个目录可能不是完整运行时。',
    )
  }
  const text = fs.readFileSync(releaseFile, 'utf8')
  const read = (key) => {
    const m = new RegExp(`^${key}="?([^"\\n\\r]+)"?`, 'm').exec(text)
    return m ? m[1].trim() : null
  }

  const wrongRuntimeHint = [
    '最常见原因：jre:build 之后又跑了一次 jre:fetch —— 两者目标目录相同，',
    'fetch 会无条件删掉 jre-<arch>/ 再解压清单里的旧运行时。',
    '重新跑：npm run jre:build -- --force，然后 jre:probe，之后别再碰 jre:fetch。',
  ].join('\n')

  // 第一层：版本号。
  const javaVersion = read('JAVA_VERSION')
  const wantVersion = recipe.sourceJdk.javaVersion
  if (javaVersion !== wantVersion) {
    fail(
      `运行时版本与 recipe 不符：\n` +
        `  目录         : ${runtimeDir}\n` +
        `  JAVA_VERSION : ${javaVersion ?? '(缺)'}（期望 ${wantVersion}）`,
      wrongRuntimeHint,
    )
  }

  // 第二层：模块集。
  // 注意 jlink 产物的 release 只有 JAVA_VERSION 和 MODULES 两个键 —— 没有
  // IMPLEMENTOR / IMPLEMENTOR_VERSION，别指望从这里读厂商（实测：源 JDK 的
  // release 有 IMPLEMENTOR_VERSION，产物没有）。
  // 全量 JDK/JRE 一定含 java.se（聚合模块），裁剪运行时按 recipe 明确排除它，
  // 所以这一条能直接把「被 fetch 换成全量旧运行时」的情况打出来。
  const modules = new Set((read('MODULES') || '').split(/\s+/).filter(Boolean))
  if (modules.size === 0) fail(`产物 release 里没有 MODULES：${releaseFile}`, wrongRuntimeHint)
  if (modules.has('java.se')) {
    fail(
      `这是全量运行时，不是裁剪产物：release 里含 java.se（共 ${modules.size} 个模块）。`,
      wrongRuntimeHint,
    )
  }
  const missing = recipe.modules.filter((m) => !modules.has(m))
  if (missing.length) {
    fail(`运行时缺少 recipe 声明的模块: ${missing.join(', ')}`, wrongRuntimeHint)
  }

  // 第三层：厂商。只能实跑取，且只有归档目标平台与当前进程一致时才跑得起来
  // （交叉平台打包时 bin/java 根本不能执行，此时跳过而不是失败）。
  let vendor = null
  if (canExecuteTargetRuntime(target)) {
    // -XshowSettings:properties 把属性写到 stderr，不是 stdout。
    const r = spawnSync(javaBin(runtimeDir), ['-XshowSettings:properties', '-version'], {
      encoding: 'utf8',
    })
    if (r.error || r.status !== 0) {
      fail(
        `运行时的 bin/java 跑不起来：${r.error?.message || `exit ${r.status}`}`,
        '运行时可能不完整或架构与当前机器不符。',
      )
    }
    const m = /java\.vendor\s*=\s*(.+)/.exec(`${r.stderr || ''}\n${r.stdout || ''}`)
    vendor = m ? m[1].trim() : null
    if (vendor !== recipe.sourceJdk.vendor) {
      fail(
        `运行时厂商不符：java.vendor=${vendor ?? '(读不到)'}，期望 ${recipe.sourceJdk.vendor}`,
        wrongRuntimeHint,
      )
    }
  }

  log(
    `  版本校验  : ${javaVersion} / ${modules.size} 模块 / ` +
      `${vendor ? `vendor=${vendor}` : '厂商校验跳过（交叉平台打包）'}`,
  )
}

/** 用 jreArch.cjs 判定归档目标平台，而不是信当前进程的 platform/arch。 */
function detectTarget(runtimeDir, args) {
  let arch = null
  let osName = null
  try {
    const { detectJreArch, detectJreOs } = require(path.join(clientRoot, 'electron', 'jreArch.cjs'))
    arch = detectJreArch(runtimeDir)
    osName = detectJreOs(runtimeDir)
  } catch (err) {
    log(`  [warn] jreArch.cjs 不可用：${err.message}`)
  }
  const finalArch = args.arch || arch
  const finalOs = args.platform || osName
  if (!finalArch) {
    fail(
      '无法判定运行时的 arch。',
      [
        'mac 上大概率是 universal(fat) 二进制，jreArch 会返回 null，stage-jre 也会拒绝打包。',
        '先确认：file "<runtime>/bin/java" 应显示单一架构（thin），而不是 "universal binary"。',
        '确实需要手动覆盖时用 --arch x64|arm64（自行确保填对，填错会让用户下到跑不起来的运行时）。',
      ].join('\n'),
    )
  }
  if (!finalOs) fail('无法判定运行时的 os，可用 --platform win32|darwin|linux 覆盖。')
  if (!recipe.artifact.ext[finalOs]) {
    fail(`recipe.artifact.ext 里没有平台 ${finalOs}，可选：${Object.keys(recipe.artifact.ext).join(', ')}`)
  }
  return { arch: finalArch, os: finalOs, detectedArch: arch, detectedOs: osName }
}

export function archiveName(platform, arch) {
  const ext = recipe.artifact.ext[platform]
  return recipe.artifact.namePattern
    .replace('{javaVersion}', recipe.sourceJdk.javaVersion)
    .replace('{platform}', platform)
    .replace('{arch}', arch)
    .replace('{ext}', ext)
}

export function topLevelDirName(arch) {
  return recipe.artifact.topLevelDir.replace('{arch}', arch)
}

function sha256File(file) {
  const hash = crypto.createHash('sha256')
  const fd = fs.openSync(file, 'r')
  try {
    const buf = Buffer.alloc(1 << 20)
    let read = 0
    while ((read = fs.readSync(fd, buf, 0, buf.length, null)) > 0) {
      hash.update(buf.subarray(0, read))
    }
  } finally {
    fs.closeSync(fd)
  }
  return hash.digest('hex')
}

function resolveBsdTar() {
  if (process.platform !== 'win32') return 'tar'
  // GNU tar（Git for Windows 自带那个）读不了 zip，必须用系统的 bsdtar。
  const sysTar = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe')
  if (!fs.existsSync(sysTar)) {
    fail(
      `找不到 bsdtar：${sysTar}`,
      'Windows 10 1803+ 自带。缺失时装 libarchive 或换一台机器打包；不要用 Compress-Archive（会丢权限位）。',
    )
  }
  return sysTar
}

/**
 * 把运行时先摆成 <stage>/<topLevelDir>/...，再整体压缩，
 * 保证归档只有一个顶层目录（stripComponents: 1 的前提）。
 */
function stageRuntime(runtimeDir, topDir) {
  const stage = fs.mkdtempSync(path.join(os.tmpdir(), 'magicdb-pkg-'))
  const dest = path.join(stage, topDir)
  fs.cpSync(runtimeDir, dest, { recursive: true, preserveTimestamps: true, verbatimSymlinks: true })
  if (!fs.existsSync(javaBin(dest))) fail(`暂存后缺少 bin/java：${dest}`)
  return { stage, dest }
}

function createArchive({ stage, topDir, archivePath, platform }) {
  const tar = resolveBsdTar()
  const args =
    platform === 'win32'
      ? ['-a', '-c', '-f', archivePath, '-C', stage, topDir]
      : ['-c', '-z', '-p', '-f', archivePath, '-C', stage, topDir]
  const res = spawnSync(tar, args, { encoding: 'utf8' })
  if (res.error) fail(`调用 tar 失败：${res.error.message}`)
  if (res.status !== 0) {
    fail(`归档失败（tar 退出码 ${res.status}）`, [res.stdout, res.stderr].filter(Boolean).join('\n'))
  }
}

/** 回读归档，确认顶层只有一个目录 —— 这是 stripComponents: 1 唯一的正确性依赖。 */
function verifyArchive(archivePath, topDir) {
  const tar = resolveBsdTar()
  const res = spawnSync(tar, ['-tf', archivePath], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  if (res.status !== 0) {
    fail(`无法列出归档内容（tar 退出码 ${res.status}）`, res.stderr)
  }
  const entries = res.stdout.split(/\r?\n/).filter(Boolean)
  const tops = new Set(entries.map((e) => e.replace(/^\.\//, '').split(/[/\\]/)[0]).filter(Boolean))
  if (tops.size !== 1) {
    fail(
      `归档顶层有 ${tops.size} 个条目：${[...tops].join(', ')}`,
      'fetch-jre.mjs 用 stripComponents: 1 解包，顶层必须只有一个目录，否则文件会散落。',
    )
  }
  const only = [...tops][0]
  if (only !== topDir) fail(`归档顶层目录是 "${only}"，期望 "${topDir}"`)
  const hasJava = entries.some((e) => /(^|[/\\])bin[/\\]java(\.exe)?$/.test(e))
  if (!hasJava) fail('归档里找不到 bin/java(.exe)')
  return entries.length
}

function main() {
  const args = parseArgs(process.argv.slice(2), process.env)
  const runtimeDir = resolveRuntimeDir(args.runtime)
  const target = detectTarget(runtimeDir, args)
  const topDir = topLevelDirName(target.arch)
  const name = archiveName(target.os, target.arch)
  const outDir = path.resolve(args.out || path.join(clientRoot, 'dist', 'jre-archives'))
  const archivePath = path.join(outDir, name)

  log('[package-jre] 输入')
  log(`  运行时    : ${runtimeDir}`)
  log(`  平台/架构 : ${target.os}/${target.arch}${args.arch || args.platform ? '（含手动覆盖）' : '（jreArch 自动判定）'}`)
  log(`  顶层目录  : ${topDir}/`)
  log(`  归档      : ${archivePath}`)
  assertPinnedRuntime(runtimeDir, target)

  if (fs.existsSync(archivePath) && !args.force) {
    fail(`归档已存在：${archivePath}`, '确认要覆盖就加 --force。')
  }
  fs.mkdirSync(outDir, { recursive: true })

  const { stage, dest } = stageRuntime(runtimeDir, topDir)
  let entryCount = 0
  try {
    log('')
    log(`[package-jre] 暂存完成，开始压缩（${target.os === 'win32' ? 'zip via bsdtar' : 'tar.gz'}）...`)
    if (fs.existsSync(archivePath)) fs.rmSync(archivePath, { force: true })
    createArchive({ stage, topDir, archivePath, platform: target.os })
    entryCount = verifyArchive(archivePath, topDir)
  } finally {
    fs.rmSync(stage, { recursive: true, force: true })
    void dest
  }

  const bytes = fs.statSync(archivePath).size
  const sha256 = sha256File(archivePath)
  const key = `${recipe.r2.keyPrefix}${name}`
  const publicUrl = `${recipe.r2.publicBaseUrl.replace(/\/$/, '')}/${name}`

  log('')
  log('[package-jre] 归档校验通过')
  log(`  条目数  : ${entryCount}`)
  log(`  大小    : ${(bytes / 1024 / 1024).toFixed(1)} MB (${bytes} bytes)`)
  log(`  sha256  : ${sha256}`)

  // 条目必须自带版本口径：manifest 已不再有顶层 javaVersion（那个顶层字段逼着
  // "翻版本"必须四个平台的对象都齐，一个平台没传就把其他三个平台一起卡住）。
  // 每条自描述之后，fetch-jre 才能逐条判定"这条是否落后于 recipe"。
  const manifestFragment = {
    javaVersion: recipe.sourceJdk.javaVersion,
    runtimeType: recipe.runtimeType,
    distribution: recipe.sourceJdk.distribution,
    release: recipe.sourceJdk.release,
    file: name,
    sha256,
    bytes,
    stripComponents: recipe.artifact.stripComponents,
    publishedAt: new Date().toISOString().slice(0, 10),
  }

  log('')
  log('--- jre-manifest.json 片段（贴到 binaries["' + `${target.os}-${target.arch}` + '"]）---')
  log(JSON.stringify(manifestFragment, null, 2))

  log('')
  log('--- 上传命令（需先 npx wrangler login，不要用 API token）---')
  log(
    `npx wrangler r2 object put "${recipe.r2.bucket}/${key}" ` +
      `--file "${archivePath}" ` +
      `--content-type "${target.os === 'win32' ? 'application/zip' : 'application/gzip'}" ` +
      `--cache-control "${recipe.r2.cacheControl}" --remote`,
  )
  log('')
  log('--- 上传后验证（必须 200，且 content-length 与上面 bytes 一致）---')
  log(`curl -sSI "${publicUrl}"`)

  const sidecar = `${archivePath}.json`
  fs.writeFileSync(
    sidecar,
    `${JSON.stringify({ ...manifestFragment, url: publicUrl, platform: target.os, arch: target.arch, key }, null, 2)}\n`,
    'utf8',
  )
  log('')
  log(`[package-jre] 已写出校验信息：${sidecar}`)
  log('[package-jre] 完成。归档与 .json 都不要提交到仓库（见 .gitignore）。')
}

const invokedDirectly =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))
if (invokedDirectly) main()
