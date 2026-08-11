import { execFile } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { fileURLToPath, pathToFileURL } from 'node:url'

const execFileAsync = promisify(execFile)
const scriptDir = path.dirname(fileURLToPath(import.meta.url))
const clientRoot = path.resolve(scriptDir, '..', '..')
const pkg = JSON.parse(fs.readFileSync(path.join(clientRoot, 'package.json'), 'utf8'))

export const EXPECTED_JRE = Object.freeze({
  implementor: 'Oracle Corporation',
  version: '17.0.11',
  os: 'Linux',
  arch: 'x86_64',
})

export const EXPECTED_DEB_DEPENDENCIES = Object.freeze([
  'libgtk-3-0',
  'libnotify4',
  'libnss3',
  'libxss1',
  'libxtst6',
  'xdg-utils',
  'libatspi2.0-0',
  'libuuid1',
  'libsecret-1-0',
  'libasound2t64 | libasound2',
])

export const EXPECTED_RPM_DEPENDENCIES = Object.freeze([
  'gtk3',
  'libnotify',
  'nss',
  'libXScrnSaver',
  'libXtst',
  'xdg-utils',
  'at-spi2-core',
  'libuuid',
  'alsa-lib',
])

export function missingPackageDependencies(text, expected) {
  const normalize = item => item.replace(/\s*\([^)]*\)\s*$/, '').trim()
  const declared = new Set(
    text
      .split(/[\n,]/)
      .flatMap(clause => clause.split('|'))
      .map(normalize)
      .filter(Boolean),
  )
  return expected.filter(clause => !clause.split('|').map(normalize).some(dependency => declared.has(dependency)))
}

export function expectedLinuxArtifacts(version) {
  return {
    appImage: `Magic-DB-AI-${version}.AppImage`,
    deb: `Magic-DB-AI-${version}-amd64.deb`,
    rpm: `Magic-DB-AI-${version}-x86_64.rpm`,
  }
}

export function parseJavaRelease(text) {
  const result = {}
  for (const line of text.split(/\r?\n/)) {
    const match = /^([A-Z0-9_]+)=(?:"([^"]*)"|(.*))$/.exec(line.trim())
    if (match) result[match[1]] = match[2] ?? match[3] ?? ''
  }
  return result
}

export function readElfMachine(filePath) {
  const fd = fs.openSync(filePath, 'r')
  try {
    const header = Buffer.alloc(20)
    const read = fs.readSync(fd, header, 0, header.length, 0)
    if (read < header.length || header.subarray(0, 4).toString('hex') !== '7f454c46') return null
    const littleEndian = header[5] === 1
    const machine = littleEndian ? header.readUInt16LE(18) : header.readUInt16BE(18)
    return { class: header[4] === 2 ? 'ELF64' : header[4] === 1 ? 'ELF32' : 'unknown', machine }
  } finally {
    fs.closeSync(fd)
  }
}

export function validateLinuxPayload(rootDir) {
  const resourcesDir = findUniqueDirectory(rootDir, dir => (
    fs.existsSync(path.join(dir, 'app.asar'))
    && fs.existsSync(path.join(dir, 'backend', 'app.jar'))
    && fs.existsSync(path.join(dir, 'jre', 'release'))
  ), 'resources payload')
  const appRoot = path.dirname(resourcesDir)
  const executable = path.join(appRoot, 'magic-sql-ai-client')
  const java = path.join(resourcesDir, 'jre', 'bin', 'java')
  const appAsar = path.join(resourcesDir, 'app.asar')
  const backendJar = path.join(resourcesDir, 'backend', 'app.jar')
  const bridge = path.join(resourcesDir, 'mcp-bridge', 'mcp-stdio.cjs')
  const desktop = findUniqueFile(rootDir, file => file.endsWith('.desktop'), 'desktop entry')

  const errors = []
  const electronElf = fs.existsSync(executable) ? readElfMachine(executable) : null
  const javaElf = fs.existsSync(java) ? readElfMachine(java) : null
  if (!electronElf || electronElf.class !== 'ELF64' || electronElf.machine !== 62) {
    errors.push(`Electron 主程序不是 Linux x86-64 ELF：${executable}`)
  }
  if (!javaElf || javaElf.class !== 'ELF64' || javaElf.machine !== 62) {
    errors.push(`内嵌 Java 不是 Linux x86-64 ELF：${java}`)
  }
  if (!fs.existsSync(appAsar) || fs.statSync(appAsar).size < 1024 * 1024) errors.push('resources/app.asar 缺失或异常过小')
  if (!fs.existsSync(backendJar) || fs.statSync(backendJar).size < 1024 * 1024) errors.push('resources/backend/app.jar 缺失或异常过小')
  if (!fs.existsSync(bridge) || fs.statSync(bridge).size === 0) errors.push('resources/mcp-bridge/mcp-stdio.cjs 缺失或为空')

  const release = parseJavaRelease(fs.readFileSync(path.join(resourcesDir, 'jre', 'release'), 'utf8'))
  const expectedRelease = {
    IMPLEMENTOR: EXPECTED_JRE.implementor,
    JAVA_VERSION: EXPECTED_JRE.version,
    OS_NAME: EXPECTED_JRE.os,
    OS_ARCH: EXPECTED_JRE.arch,
  }
  for (const [key, expected] of Object.entries(expectedRelease)) {
    if (release[key] !== expected) errors.push(`JRE ${key}=${JSON.stringify(release[key])}，期望 ${JSON.stringify(expected)}`)
  }

  return { rootDir, resourcesDir, executable, java, appAsar, backendJar, bridge, desktop, release, errors }
}

function walk(rootDir, onEntry) {
  const pending = [rootDir]
  while (pending.length) {
    const current = pending.pop()
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name)
      onEntry(full, entry)
      if (entry.isDirectory() && !entry.isSymbolicLink()) pending.push(full)
    }
  }
}

function findUniqueDirectory(rootDir, predicate, label) {
  const matches = []
  walk(rootDir, (full, entry) => {
    if (entry.isDirectory() && predicate(full)) matches.push(full)
  })
  if (matches.length !== 1) throw new Error(`${label} 应唯一，实际 ${matches.length}：${matches.join(', ')}`)
  return matches[0]
}

function findUniqueFile(rootDir, predicate, label) {
  const matches = []
  walk(rootDir, (full, entry) => {
    if (entry.isFile() && predicate(full)) matches.push(full)
  })
  if (matches.length !== 1) throw new Error(`${label} 应唯一，实际 ${matches.length}：${matches.join(', ')}`)
  return matches[0]
}

async function run(command, args, options = {}) {
  try {
    const result = await execFileAsync(command, args, { maxBuffer: 64 * 1024 * 1024, ...options })
    return { ok: true, stdout: result.stdout || '', stderr: result.stderr || '' }
  } catch (error) {
    return { ok: false, stdout: error.stdout || '', stderr: error.stderr || error.message || '' }
  }
}

function sha256(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex')
}

async function assertCommand(command, args, label, options) {
  const result = await run(command, args, options)
  if (!result.ok) throw new Error(`${label} 失败：${result.stderr || result.stdout}`)
  return result.stdout.trim()
}

async function verifyRuntimeAndJar(payload, label) {
  const javaVersion = await assertCommand(payload.java, ['-version'], `${label} 内嵌 Java 启动`)
    .catch(async error => {
      const result = await run(payload.java, ['-version'])
      if (!result.ok) throw error
      return result.stderr.trim()
    })
  const combinedVersion = javaVersion || (await run(payload.java, ['-version'])).stderr
  if (!/java version "17\.0\.11"/.test(combinedVersion)) {
    throw new Error(`${label} 内嵌 Java 版本异常：${combinedVersion}`)
  }
  await assertCommand('unzip', ['-tqq', payload.backendJar], `${label} 后端 jar 完整性`)
  const entries = await assertCommand('unzip', ['-Z1', payload.backendJar], `${label} 后端 jar 目录读取`)
  if (!entries.split(/\r?\n/).some(entry => entry.startsWith('BOOT-INF/classes/'))) {
    throw new Error(`${label} 后端 jar 不是有效 Spring Boot jar（缺少 BOOT-INF/classes）`)
  }
}

function payloadDigest(payload) {
  return {
    appAsar: sha256(payload.appAsar),
    backendJar: sha256(payload.backendJar),
    jreRelease: sha256(path.join(payload.resourcesDir, 'jre', 'release')),
    mcpBridge: sha256(payload.bridge),
  }
}

async function extractAppImage(artifact, tempRoot, version) {
  fs.mkdirSync(tempRoot, { recursive: true })
  fs.chmodSync(artifact, 0o755)
  await assertCommand(artifact, ['--appimage-extract'], 'AppImage 提取', { cwd: tempRoot })
  const root = path.join(tempRoot, 'squashfs-root')
  const desktopText = fs.readFileSync(findUniqueFile(root, file => file.endsWith('.desktop'), 'AppImage desktop entry'), 'utf8')
  if (!desktopText.includes(`X-AppImage-Version=${version}`)) throw new Error('AppImage desktop entry 版本不匹配')
  return root
}

async function extractDeb(artifact, tempRoot, version) {
  const [name, actualVersion, arch, depends] = await Promise.all([
    assertCommand('dpkg-deb', ['-f', artifact, 'Package'], 'DEB Package 读取'),
    assertCommand('dpkg-deb', ['-f', artifact, 'Version'], 'DEB Version 读取'),
    assertCommand('dpkg-deb', ['-f', artifact, 'Architecture'], 'DEB Architecture 读取'),
    assertCommand('dpkg-deb', ['-f', artifact, 'Depends'], 'DEB Depends 读取'),
  ])
  if (name !== 'magic-sql-ai-client' || actualVersion !== version || arch !== 'amd64') {
    throw new Error(`DEB 元数据异常：Package=${name}, Version=${actualVersion}, Architecture=${arch}`)
  }
  const missingDependencies = missingPackageDependencies(depends, EXPECTED_DEB_DEPENDENCIES)
  if (missingDependencies.length) {
    throw new Error(`DEB 缺少运行依赖：${missingDependencies.join(', ')}；实际 Depends=${depends}`)
  }
  const root = path.join(tempRoot, 'deb-root')
  fs.mkdirSync(root)
  await assertCommand('dpkg-deb', ['-x', artifact, root], 'DEB 提取')
  return root
}

export function buildRpmExtractionScript(version, { uid, gid } = {}) {
  const script = [
    'set -euo pipefail',
    '(command -v rpm2cpio >/dev/null && command -v cpio >/dev/null) || dnf -q -y install rpm cpio >/dev/null',
    `meta=$(rpm -qp --qf '%{NAME}\\n%{VERSION}\\n%{ARCH}\\n' /pkg.rpm)`,
    `test "$meta" = $'magic-sql-ai-client\\n${version}\\nx86_64'`,
    'requires=$(rpm -qp --requires /pkg.rpm)',
    `for dependency in ${EXPECTED_RPM_DEPENDENCIES.join(' ')}; do grep -Fxq "$dependency" <<<"$requires" || { echo "RPM 缺少运行依赖: $dependency" >&2; exit 1; }; done`,
    'cd /out',
    'rpm2cpio /pkg.rpm | cpio -idm --quiet',
  ]
  if (Number.isInteger(uid) && Number.isInteger(gid)) script.push(`chown -R ${uid}:${gid} /out`)
  return script.join('; ')
}

async function extractRpm(artifact, tempRoot, version) {
  const root = path.join(tempRoot, 'rpm-root')
  fs.mkdirSync(root)
  const script = buildRpmExtractionScript(version, {
    uid: process.getuid?.(),
    gid: process.getgid?.(),
  })
  await assertCommand('docker', [
    'run', '--rm',
    '-v', `${artifact}:/pkg.rpm:ro`,
    '-v', `${root}:/out`,
    'rockylinux:9', 'bash', '-lc', script,
  ], 'RPM 元数据与提取')
  return root
}

export async function verifyLinuxPackages({ artifactsDir, version = pkg.version } = {}) {
  const dir = path.resolve(artifactsDir || path.join(clientRoot, '..', 'release-staging'))
  const names = expectedLinuxArtifacts(version)
  const artifacts = Object.fromEntries(Object.entries(names).map(([key, name]) => [key, path.join(dir, name)]))
  for (const [kind, artifact] of Object.entries(artifacts)) {
    if (!fs.existsSync(artifact)) throw new Error(`${kind} 产物不存在：${artifact}`)
    if (path.basename(artifact).includes(' ')) throw new Error(`${kind} 文件名包含空格：${artifact}`)
    if (fs.statSync(artifact).size < 10 * 1024 * 1024) throw new Error(`${kind} 产物异常过小：${artifact}`)
  }

  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), `magicdb-linux-package-${version}-`))
  try {
    const roots = {
      appImage: await extractAppImage(artifacts.appImage, path.join(tempRoot, 'appimage'), version),
      deb: await extractDeb(artifacts.deb, tempRoot, version),
      rpm: await extractRpm(artifacts.rpm, tempRoot, version),
    }
    const payloads = {}
    for (const [kind, root] of Object.entries(roots)) {
      const payload = validateLinuxPayload(root)
      if (payload.errors.length) throw new Error(`${kind} payload 校验失败：\n- ${payload.errors.join('\n- ')}`)
      await verifyRuntimeAndJar(payload, kind)
      payloads[kind] = payload
      console.log(`[PASS] ${kind}: Electron/JRE x86-64, Oracle JDK 17.0.11, Spring Boot jar, app.asar, MCP bridge, desktop entry`)
    }
    const digests = Object.fromEntries(Object.entries(payloads).map(([kind, payload]) => [kind, payloadDigest(payload)]))
    const baseline = JSON.stringify(digests.appImage)
    for (const kind of ['deb', 'rpm']) {
      if (JSON.stringify(digests[kind]) !== baseline) {
        throw new Error(`${kind} 与 AppImage 核心 payload 不一致：\n${JSON.stringify(digests, null, 2)}`)
      }
    }
    console.log(`[PASS] 三种 Linux 包核心 payload SHA-256 完全一致`)
    console.log(`[PASS] Linux 正式产物深度校验通过：${version}`)
    return { version, artifacts, digests }
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true })
  }
}

const invokedPath = process.argv[1] ? pathToFileURL(path.resolve(process.argv[1])).href : ''
if (import.meta.url === invokedPath) {
  const dirIndex = process.argv.indexOf('--dir')
  const versionIndex = process.argv.indexOf('--version')
  verifyLinuxPackages({
    artifactsDir: dirIndex >= 0 ? process.argv[dirIndex + 1] : undefined,
    version: versionIndex >= 0 ? process.argv[versionIndex + 1] : pkg.version,
  }).catch(error => {
    console.error(`[FAIL] ${error.stack || error.message || error}`)
    process.exitCode = 1
  })
}
