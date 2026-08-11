#!/usr/bin/env node
// 安装版 MCP stdio bridge 冒烟：用**已安装产物自带的 Electron**以 RunAsNode 方式拉起
// resources/mcp-bridge/mcp-stdio.cjs，走一次真实 initialize → notifications/initialized
// → tools/list 握手。
//
// 为什么单测不够：vitest 里 bridge 由系统 Node 加载，验证不到三件只在安装版才成立的事——
//   1. extraResources 真的把 bridge 拷到了 resources/（不在 app.asar 内）；
//   2. Electron 二进制加 ELECTRON_RUN_AS_NODE=1 真的能当 Node 跑这个脚本；
//   3. endpoint 文件里的动态端口 + 启动令牌真的能连上正在运行的后端。
// 这三条任意一条断了，用户侧表现都是"客户端能配上但一句话也问不通"。
//
// 前置：MagicDB Studio 已安装且**正在运行**（endpoint 文件由主进程写出）。
// 也可设 MAGIC_MCP_URL 指向任意已跑起来的后端，跳过 endpoint 文件依赖。
//
// 用法：
//   node e2e/scripts/installed-mcp-bridge-smoke.mjs
//   TEST_INSTALLED_ELECTRON_EXE=... node e2e/scripts/installed-mcp-bridge-smoke.mjs

import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const repoRoot = path.resolve(import.meta.dirname, '..', '..')
const timestamp = new Date().toISOString().replace(/[:.]/g, '-')
const artifactDir = process.env.TEST_ELECTRON_ARTIFACT_DIR
  ? path.resolve(process.env.TEST_ELECTRON_ARTIFACT_DIR)
  : path.join(repoRoot, 'logs', 'installed-electron-audit')

function resolveDefaultExecutable() {
  if (process.platform === 'darwin') {
    const installed = '/Applications/MagicDB Studio.app/Contents/MacOS/MagicDB Studio'
    if (fs.existsSync(installed)) return installed
    const archDir = process.arch === 'arm64' ? 'mac-arm64' : 'mac'
    return path.join(repoRoot, 'dist-electron', archDir, 'MagicDB Studio.app', 'Contents', 'MacOS', 'MagicDB Studio')
  }
  if (process.platform === 'linux') {
    return path.join(repoRoot, 'dist-electron', 'linux-unpacked', 'magic-sql-ai-client')
  }
  const installed = path.join(
    process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'),
    'Programs',
    'magic-sql-ai-client',
    'MagicDB Studio.exe',
  )
  if (fs.existsSync(installed)) return installed
  return path.join(repoRoot, 'dist-electron', 'win-unpacked', 'MagicDB Studio.exe')
}

/** 从可执行文件位置推出 resources 目录：mac 在 Contents/Resources，其余在同级 resources。 */
function resolveResourcesDir(exePath) {
  if (process.platform === 'darwin') {
    // .../MagicDB Studio.app/Contents/MacOS/MagicDB Studio → .../Contents/Resources
    return path.join(path.dirname(path.dirname(exePath)), 'Resources')
  }
  return path.join(path.dirname(exePath), 'resources')
}

const executablePath = path.resolve(process.env.TEST_INSTALLED_ELECTRON_EXE || resolveDefaultExecutable())
const resourcesDir = resolveResourcesDir(executablePath)
const bridgePath = path.join(resourcesDir, 'mcp-bridge', 'mcp-stdio.cjs')
const endpointFile = path.join(os.homedir(), '.magic-sql-ai', 'mcp-endpoint.json')

const result = {
  timestamp: new Date().toISOString(),
  platform: `${process.platform}-${process.arch}`,
  executablePath,
  executableExists: fs.existsSync(executablePath),
  bridgePath,
  bridgeExists: fs.existsSync(bridgePath),
  endpointFile,
  endpointFileExists: fs.existsSync(endpointFile),
  // 只记录是否有令牌，绝不记录令牌本身——本文件会落盘进 logs/
  endpointHasAuthToken: null,
  selfTest: null,
  initialize: null,
  protocolVersion: null,
  toolsListed: null,
  toolCount: null,
  notificationProducedNoOutput: null,
  stdoutIsProtocolOnly: null,
  stderrContainedToken: false,
  exitCode: null,
  errors: [],
}

fs.mkdirSync(artifactDir, { recursive: true })
const resultPath = path.join(artifactDir, `installed-mcp-bridge-${timestamp}.json`)
function persist() {
  fs.writeFileSync(resultPath, `${JSON.stringify(result, null, 2)}\n`, 'utf8')
}

function readEndpointToken() {
  try {
    const record = JSON.parse(fs.readFileSync(endpointFile, 'utf8'))
    return typeof record.authToken === 'string' ? record.authToken : ''
  } catch {
    return ''
  }
}

/**
 * 以 RunAsNode 跑 bridge，喂入若干行，收集 stdout 行。
 *
 * 用 stdin 全量写完再等 EOF 退出的方式，而不是常驻——冒烟只需要证明握手成立。
 */
function runBridge(args, lines, { timeoutMs = 60_000, env = {} } = {}) {
  return new Promise((resolve) => {
    const child = spawn(executablePath, [bridgePath, ...args], {
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', ...env },
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    })

    let stdout = ''
    let stderr = ''
    const timer = setTimeout(() => {
      result.errors.push(`bridge timed out after ${timeoutMs}ms`)
      try { child.kill() } catch { /* ignore */ }
    }, timeoutMs)

    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (c) => { stdout += c })
    child.stderr.on('data', (c) => { stderr += c })
    child.on('error', (e) => {
      result.errors.push(`spawn failed: ${e.message}`)
      clearTimeout(timer)
      resolve({ stdout, stderr, code: -1 })
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      resolve({ stdout, stderr, code })
    })

    for (const line of lines) child.stdin.write(`${line}\n`)
    child.stdin.end()
  })
}

function parseLines(stdout) {
  return stdout
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => {
      try {
        return JSON.parse(l)
      } catch {
        // stdout 出现非 JSON 就是污染，必须暴露而不是忽略
        return { __nonJson: l }
      }
    })
}

async function main() {
  if (!result.executableExists) {
    result.errors.push(`installed executable not found: ${executablePath}`)
    return
  }
  if (!result.bridgeExists) {
    result.errors.push(`bridge not found in resources: ${bridgePath}. Check extraResources.`)
    return
  }

  const token = readEndpointToken()
  result.endpointHasAuthToken = Boolean(token)
  if (!result.endpointFileExists && !process.env.MAGIC_MCP_URL) {
    result.errors.push(
      `endpoint file missing: ${endpointFile}. Start MagicDB Studio first, or set MAGIC_MCP_URL.`,
    )
    return
  }

  // --- 1. self-test：证明 RunAsNode + 资源路径可执行 ---
  const selfTest = await runBridge(['--self-test'], [], { timeoutMs: 30_000 })
  try {
    const report = JSON.parse(selfTest.stdout)
    result.selfTest = {
      runAsNode: report.runAsNode,
      endpointResolved: report.endpointResolved,
      endpointSource: report.endpointSource,
      nodeVersion: report.nodeVersion,
      platform: report.platform,
    }
    if (!report.runAsNode) result.errors.push('bridge did not run under ELECTRON_RUN_AS_NODE')
  } catch {
    result.selfTest = { raw: selfTest.stdout.slice(0, 500) }
    result.errors.push(`--self-test did not emit JSON (exit ${selfTest.code})`)
    result.exitCode = selfTest.code
    return
  }

  // --- 2. 真实握手：initialize → notifications/initialized → tools/list ---
  const handshake = await runBridge([], [
    JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2025-06-18',
        capabilities: {},
        clientInfo: { name: 'installed-mcp-bridge-smoke', version: '1.0.0' },
      },
    }),
    JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
    JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }),
  ])

  result.exitCode = handshake.code
  const messages = parseLines(handshake.stdout)
  const nonJson = messages.filter((m) => m.__nonJson)
  result.stdoutIsProtocolOnly = nonJson.length === 0
  if (nonJson.length) {
    result.errors.push(`stdout contained ${nonJson.length} non-protocol line(s); JSON-RPC parsing would fail`)
  }

  const initResponse = messages.find((m) => m.id === 1)
  if (initResponse && initResponse.result) {
    result.initialize = 'ok'
    result.protocolVersion = initResponse.result.protocolVersion || null
  } else {
    result.initialize = 'failed'
    result.errors.push(`initialize failed: ${JSON.stringify(initResponse || null).slice(0, 400)}`)
  }

  // notification 不该产生响应：id 只应出现 1 和 2
  result.notificationProducedNoOutput = messages.filter((m) => m.id !== undefined).length === 2

  const toolsResponse = messages.find((m) => m.id === 2)
  if (toolsResponse && toolsResponse.result && Array.isArray(toolsResponse.result.tools)) {
    result.toolsListed = true
    result.toolCount = toolsResponse.result.tools.length
    if (result.toolCount === 0) result.errors.push('tools/list returned an empty tool list')
  } else {
    result.toolsListed = false
    result.errors.push(`tools/list failed: ${JSON.stringify(toolsResponse || null).slice(0, 400)}`)
  }

  // --- 3. stderr 不得含令牌 ---
  if (token && (handshake.stderr.includes(token) || selfTest.stderr.includes(token))) {
    result.stderrContainedToken = true
    result.errors.push('bridge stderr leaked the startup token')
  }
}

main()
  .catch((e) => {
    result.errors.push(e && e.message ? e.message : String(e))
  })
  .finally(() => {
    persist()
    const ok = result.errors.length === 0
    console.log(`[installed-mcp-bridge-smoke] ${ok ? 'PASS' : 'FAIL'} — report: ${resultPath}`)
    if (result.selfTest) console.log(`  self-test: runAsNode=${result.selfTest.runAsNode} endpoint=${result.selfTest.endpointSource}`)
    console.log(`  initialize=${result.initialize} protocolVersion=${result.protocolVersion} tools=${result.toolCount}`)
    for (const err of result.errors) console.log(`  ! ${err}`)
    if (!ok) process.exitCode = 1
  })
