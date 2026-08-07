/**
 * P3 一键连接的执行层（§21）。
 *
 * 职责边界：参数怎么拼、成功怎么判，全在 mcpConnect.cjs（纯函数）；这里只负责
 * 「按允许列表 spawn、收集输出、脱敏、超时」。这样拆分是为了让参数逻辑能被
 * 穷举单测，而这一层只需要注入一个假 spawn 就能测完。
 *
 * 硬约束：
 * - `shell: false`。绝不经 PowerShell/cmd 二次解析，因此 args 原样传递，
 *   不做也不需要做引号转义。
 * - spawn 前再断言一次 command 在允许列表内（防止将来有人绕过 buildXxxArgs 直接调）。
 * - 所有 stdout/stderr 在离开本模块前先过 redact()，令牌/密钥不进日志和 IPC 返回值。
 * - add 退出码 0 不算成功，必须再跑 get/list 二次验证（§21.1）。
 */

'use strict'

const { spawn: nodeSpawn } = require('child_process')
const { redact } = require('./redact.cjs')
const {
  buildAddArgs,
  buildHelpArgs,
  buildRemoveArgs,
  buildVerifyArgs,
  buildVersionArgs,
  classifySpawnFailure,
  evaluateConnectResult,
  isAllowedCommand,
  planForExistingServer,
  resolveCommand,
} = require('./mcpConnect.cjs')

const DEFAULT_TIMEOUT_MS = 30_000

/** 输出摘要上限：够定位问题，又不至于把整屏日志塞进 IPC。 */
const MAX_SUMMARY_CHARS = 2000

function summarize(text) {
  const redacted = redact(typeof text === 'string' ? text : '')
  if (redacted.length <= MAX_SUMMARY_CHARS) return redacted
  return `${redacted.slice(0, MAX_SUMMARY_CHARS)}…[truncated]`
}

/**
 * 跑一个允许列表内的命令，返回 { exitCode, stdout, stderr, failure }。
 *
 * 从不 reject：CLI 不存在、超时、非 0 退出都是可预期结果，
 * 交给调用方按 failure/exitCode 分支，避免每个调用点都套 try/catch。
 */
function runCommand(command, args, opts = {}) {
  const spawnFn = opts.spawnFn || nodeSpawn
  const timeoutMs = opts.timeoutMs || DEFAULT_TIMEOUT_MS

  if (!isAllowedCommand(command)) {
    return Promise.resolve({
      exitCode: null,
      stdout: '',
      stderr: '',
      failure: { code: 'MCP_CONNECT_COMMAND_NOT_ALLOWED', message: `command not allowed: ${String(command)}` },
    })
  }

  return new Promise((resolve) => {
    let child
    try {
      child = spawnFn(command, args, {
        shell: false, // 绝不经 shell 二次解析
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: process.env,
      })
    } catch (e) {
      resolve({ exitCode: null, stdout: '', stderr: '', failure: classifySpawnFailure(e, command) })
      return
    }

    let stdout = ''
    let stderr = ''
    let settled = false
    let timedOut = false

    const finish = (result) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(result)
    }

    const timer = setTimeout(() => {
      timedOut = true
      try {
        child.kill()
      } catch (e) {
        /* 进程可能已退出，忽略 */
      }
      finish({
        exitCode: null,
        stdout: summarize(stdout),
        stderr: summarize(stderr),
        failure: { code: 'MCP_CONNECT_TIMEOUT', message: `${command} did not finish within ${timeoutMs}ms` },
      })
    }, timeoutMs)

    if (child.stdout) child.stdout.on('data', (chunk) => { stdout += chunk.toString() })
    if (child.stderr) child.stderr.on('data', (chunk) => { stderr += chunk.toString() })

    child.on('error', (e) => {
      finish({ exitCode: null, stdout: summarize(stdout), stderr: summarize(stderr), failure: classifySpawnFailure(e, command) })
    })

    child.on('close', (code) => {
      if (timedOut) return
      finish({ exitCode: code, stdout: summarize(stdout), stderr: summarize(stderr), failure: null })
    })
  })
}

/** 探测 CLI 是否可用及其版本。 */
async function detectCli(target, opts = {}) {
  const { command, args } = buildVersionArgs(target)
  const result = await runCommand(command, args, opts)
  if (result.failure) {
    return { available: false, command, version: '', help: '', versionResult: result, helpResult: null, failure: result.failure }
  }
  if (result.exitCode !== 0) {
    return {
      available: false,
      command,
      version: '',
      help: '',
      versionResult: result,
      helpResult: null,
      failure: { code: 'MCP_CONNECT_CLI_UNUSABLE', message: `${command} --version exited with ${result.exitCode}` },
    }
  }

  const helpSpec = buildHelpArgs(target)
  const helpResult = await runCommand(helpSpec.command, helpSpec.args, opts)
  if (helpResult.failure || helpResult.exitCode !== 0) {
    return {
      available: false,
      command,
      version: result.stdout.trim(),
      help: helpResult.stdout,
      versionResult: result,
      helpResult,
      failure: helpResult.failure || {
        code: 'MCP_CONNECT_CLI_UNUSABLE',
        message: `${command} mcp add --help exited with ${helpResult.exitCode}`,
      },
    }
  }
  return {
    available: true,
    command,
    version: result.stdout.trim(),
    help: helpResult.stdout.trim(),
    versionResult: result,
    helpResult,
    failure: null,
  }
}

/**
 * 一键连接主流程（§21.1）：
 * 检测 CLI → list 查重 → add → get/list 二次验证 → 返回脱敏结果。
 */
async function connectMcpClient(input, opts = {}) {
  const target = input && input.target
  const serverName = (input && input.serverName) || undefined
  const steps = []

  const record = (name, result) => {
    steps.push({
      name,
      exitCode: result.exitCode,
      ok: !result.failure && result.exitCode === 0,
      failureCode: result.failure ? result.failure.code : '',
      stdout: result.stdout,
      stderr: result.stderr,
    })
  }

  // 参数构建先行：非法输入不该走到 spawn
  let addSpec
  try {
    addSpec = buildAddArgs(input || {})
  } catch (e) {
    return {
      ok: false,
      verified: false,
      code: e.code || 'MCP_CONNECT_INVALID_INPUT',
      message: e.message,
      steps,
    }
  }

  const cli = await detectCli(target, opts)
  if (cli.versionResult) record('version', cli.versionResult)
  if (cli.helpResult) record('help', cli.helpResult)
  if (!cli.available) {
    return { ok: false, verified: false, code: cli.failure.code, message: cli.failure.message, steps }
  }

  // 查重：已存在同名 server 时不静默覆盖
  const listSpec = buildVerifyArgs({ target, serverName, subcommand: 'list' })
  const preList = await runCommand(listSpec.command, listSpec.args, opts)
  record('list-before', preList)
  if (preList.failure || preList.exitCode !== 0) {
    return {
      ok: false,
      verified: false,
      code: preList.failure ? preList.failure.code : 'MCP_CONNECT_LIST_FAILED',
      message: preList.failure ? preList.failure.message : `list command exited with code ${preList.exitCode}`,
      steps,
    }
  }
  const plan = planForExistingServer({ serverName, listOutput: preList.stdout, onConflict: input.onConflict })
  if (plan.action === 'abort') {
    return { ok: false, verified: false, code: 'MCP_CONNECT_NAME_CONFLICT', message: plan.reason, steps }
  }
  if (plan.action === 'replace') {
    const removeSpec = buildRemoveArgs({ target, serverName })
    const remove = await runCommand(removeSpec.command, removeSpec.args, opts)
    record('remove', remove)
    if (remove.failure || remove.exitCode !== 0) {
      return {
        ok: false,
        verified: false,
        code: remove.failure ? remove.failure.code : 'MCP_CONNECT_REMOVE_FAILED',
        message: remove.failure ? remove.failure.message : `remove command exited with code ${remove.exitCode}`,
        steps,
      }
    }
  }

  const add = await runCommand(addSpec.command, addSpec.args, opts)
  record('add', add)
  if (add.failure || add.exitCode !== 0) {
    return {
      ok: false,
      verified: false,
      code: add.failure ? add.failure.code : 'MCP_CONNECT_ADD_FAILED',
      message: add.failure ? add.failure.message : `add command exited with code ${add.exitCode}`,
      steps,
    }
  }

  // §21.1：退出码 0 不足以判成功，必须官方 get/list 二次验证
  const getSpec = buildVerifyArgs({ target, serverName, subcommand: 'get' })
  const get = await runCommand(getSpec.command, getSpec.args, opts)
  record('get', get)
  const postList = await runCommand(listSpec.command, listSpec.args, opts)
  record('list-after', postList)

  const verdict = evaluateConnectResult({
    serverName,
    addExitCode: add.exitCode,
    getExitCode: get.exitCode,
    getOutput: get.stdout,
    listExitCode: postList.exitCode,
    listOutput: postList.stdout,
  })

  return {
    ok: verdict.ok,
    verified: verdict.verified,
    code: verdict.code,
    message: verdict.message,
    foundIn: verdict.foundIn || '',
    command: addSpec.command,
    // 参数照实回传，供 UI「将执行以下命令」展示。args 里没有令牌（P3 纯函数保证）
    args: addSpec.args,
    steps,
  }
}

module.exports = {
  DEFAULT_TIMEOUT_MS,
  MAX_SUMMARY_CHARS,
  connectMcpClient,
  detectCli,
  runCommand,
  summarize,
  resolveCommand,
}
