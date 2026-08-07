/**
 * P3 官方一键连接的纯函数层（§21）。
 *
 * 设计前提，全部来自 §21 与 §2.2：
 * - **只走官方入口**。这里只负责拼出 `claude mcp add` / `codex mcp add` 的参数，
 *   绝不生成任何「直接写用户配置文件」的路径。~/.claude.json、~/.codex/config.toml、
 *   Cursor/VS Code 的用户配置都由官方 CLI 自己维护。
 * - **command 走允许列表**。renderer 只能传一个 target 枚举，不能传可执行文件名，
 *   更不能传路径。允许列表之外一律拒绝。
 * - **args 结构化**。返回数组，由调用方以 `shell: false` spawn，不拼字符串、
 *   不经 PowerShell/cmd 二次解析，因此路径里的空格和引号不需要（也不允许）预转义。
 * - **令牌不进参数**。stdio 由 bridge 自行读 endpoint 文件；HTTP 若需要令牌，
 *   只传环境变量名，让 CLI 自己去展开。任何情况下令牌明文都不出现在 argv 里
 *   （argv 在同机对其他进程可见，且会进入 CLI 自己的日志）。
 *
 * 本文件是纯函数：不 spawn、不读写文件、不碰 app 状态，便于单测穷举。
 *
 * 参数形态取自实测 `--help`（2026-07-30，claude 2.1.220 / codex-cli 0.132.0）：
 *   claude mcp add [options] <name> <commandOrUrl> [args...]
 *   codex  mcp add [OPTIONS] <NAME> (--url <URL> | -- <COMMAND>...)
 * 两者都是「选项在 name 之前」。CLI 升级后若 usage 变了，这里必须重新实测，
 * 不要凭记忆改——参数顺序错了 CLI 只会给一句语法错误，很难定位。
 * Cursor / VS Code 的官方入口本轮未实测，因此不在 CONNECT_TARGETS 内（§21）。
 */

'use strict'

/** renderer 可请求的连接目标。 */
const CONNECT_TARGETS = Object.freeze(['claude-code', 'codex'])

/**
 * 允许 spawn 的可执行文件名允许列表。
 *
 * 只有名字，没有路径——由 PATH 解析。renderer 永远无法影响这里。
 */
const COMMAND_ALLOWLIST = Object.freeze({
  'claude-code': 'claude',
  codex: 'codex',
})

/** 每个 target 的二次验证子命令（§21.1：add 退出码 0 不算成功）。 */
const VERIFY_SUBCOMMANDS = Object.freeze(['get', 'list'])

const DEFAULT_SERVER_NAME = 'magic-db-ai'

/** MCP server 名称：官方 CLI 会把它当配置键，限制成保守字符集。 */
const SERVER_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/

const SUPPORTED_TRANSPORTS = Object.freeze(['http', 'stdio'])

/** Claude Code 的 scope；Codex 目前无等价选项。 */
const CLAUDE_SCOPES = Object.freeze(['local', 'user', 'project'])

class McpConnectError extends Error {
  constructor(code, message) {
    super(message)
    this.name = 'McpConnectError'
    this.code = code
  }
}

function fail(code, message) {
  throw new McpConnectError(code, message)
}

/** target 是否受支持。Cursor/VS Code 未核实官方格式，本轮不放出（§21）。 */
function isConnectTarget(target) {
  return CONNECT_TARGETS.includes(target)
}

/**
 * 解析 target 到允许列表里的可执行文件名。
 *
 * 不接受调用方直接给 command——这是防 renderer 传任意可执行文件的唯一关口。
 */
function resolveCommand(target) {
  if (!isConnectTarget(target)) {
    fail('MCP_CONNECT_UNSUPPORTED_TARGET', `unsupported connect target: ${String(target)}`)
  }
  return COMMAND_ALLOWLIST[target]
}

/** command 是否在允许列表内。用于 spawn 前的最后一道断言。 */
function isAllowedCommand(command) {
  return Object.values(COMMAND_ALLOWLIST).includes(command)
}

function normalizeServerName(name) {
  const value = typeof name === 'string' ? name.trim() : ''
  if (!value) return DEFAULT_SERVER_NAME
  if (!SERVER_NAME_PATTERN.test(value)) {
    fail(
      'MCP_CONNECT_INVALID_SERVER_NAME',
      'server name must be 1-64 chars of letters, digits, - or _, starting with a letter or digit'
    )
  }
  return value
}

function normalizeTransport(transport) {
  const value = transport || 'http'
  if (!SUPPORTED_TRANSPORTS.includes(value)) {
    fail('MCP_CONNECT_INVALID_TRANSPORT', `unsupported transport: ${String(transport)}`)
  }
  return value
}

/**
 * 校验 HTTP endpoint。
 *
 * 只允许本机回环的 http(s) URL：一键连接写进客户端配置的地址必须指向本机后端，
 * 不能被诱导成任意外部地址（那等于让 AI 客户端把查询发到别人的服务器）。
 */
function normalizeEndpoint(endpoint) {
  const value = typeof endpoint === 'string' ? endpoint.trim() : ''
  if (!value) fail('MCP_CONNECT_MISSING_ENDPOINT', 'endpoint is required for http transport')
  let parsed
  try {
    parsed = new URL(value)
  } catch {
    fail('MCP_CONNECT_INVALID_ENDPOINT', `endpoint is not a valid URL: ${value}`)
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    fail('MCP_CONNECT_INVALID_ENDPOINT', `endpoint must be http(s): ${value}`)
  }
  const host = parsed.hostname.toLowerCase()
  const loopback = host === '127.0.0.1' || host === 'localhost' || host === '::1' || host === '[::1]'
  if (!loopback) {
    fail('MCP_CONNECT_NON_LOOPBACK_ENDPOINT', `endpoint must point at the local backend: ${value}`)
  }
  return parsed.toString()
}

/** 校验 stdio 启动路径。绝对路径要求由调用方保证来自主进程自身。 */
function normalizeLaunch(input) {
  const execPath = typeof input.execPath === 'string' ? input.execPath.trim() : ''
  const bridgePath = typeof input.bridgePath === 'string' ? input.bridgePath.trim() : ''
  if (!execPath) fail('MCP_CONNECT_MISSING_EXEC_PATH', 'execPath is required for stdio transport')
  if (!bridgePath) fail('MCP_CONNECT_MISSING_BRIDGE_PATH', 'bridgePath is required for stdio transport')
  // AppImage 的 /tmp/.mount_* 每次启动都变，写进客户端配置就是死配置（§20）
  if (/^\/tmp\/\.mount_/.test(execPath) || /^\/tmp\/\.mount_/.test(bridgePath)) {
    fail(
      'MCP_CONNECT_EPHEMERAL_PATH',
      'refusing to register an AppImage temp mount path; it changes on every launch'
    )
  }
  return { execPath, bridgePath }
}

function normalizeScope(target, scope) {
  if (!scope) return ''
  if (target !== 'claude-code') {
    fail('MCP_CONNECT_SCOPE_UNSUPPORTED', `${target} does not accept a scope option`)
  }
  if (!CLAUDE_SCOPES.includes(scope)) {
    fail('MCP_CONNECT_INVALID_SCOPE', `unsupported scope: ${String(scope)}`)
  }
  return scope
}

/**
 * 构建 `add` 的结构化参数。
 *
 * 返回 { command, args }，供 `spawn(command, args, { shell: false })` 直接使用。
 * args 里的值一律原样传递——`shell: false` 下由 OS 逐个交给子进程，
 * 任何手工加引号都会变成路径的一部分而导致找不到文件。
 */
function buildAddArgs(input) {
  const target = input && input.target
  const command = resolveCommand(target)
  const name = normalizeServerName(input.serverName)
  const transport = normalizeTransport(input.transport)
  const scope = normalizeScope(target, input.scope)

  if (target === 'claude-code') {
    // 实测 `claude mcp add [options] <name> <commandOrUrl> [args...]`，选项在 name 之前。
    const args = ['mcp', 'add']
    if (scope) args.push('--scope', scope)
    if (transport === 'http') {
      args.push('--transport', 'http', name, normalizeEndpoint(input.endpoint))
      return { command, args }
    }
    const launch = normalizeLaunch(input)
    // -e 传环境变量名=值；这里只有 RunAsNode 开关，没有任何令牌
    args.push('--transport', 'stdio', '-e', 'ELECTRON_RUN_AS_NODE=1', name, '--', launch.execPath, launch.bridgePath)
    return { command, args }
  }

  // codex：实测 `codex mcp add [OPTIONS] <NAME> (--url <URL> | -- <COMMAND>...)`，
  // 选项在 NAME 之前。--env 仅对 stdio 有效，--url 仅对 HTTP 有效。
  if (transport === 'http') {
    return { command, args: ['mcp', 'add', name, '--url', normalizeEndpoint(input.endpoint)] }
  }
  const launch = normalizeLaunch(input)
  return {
    command,
    args: ['mcp', 'add', '--env', 'ELECTRON_RUN_AS_NODE=1', name, '--', launch.execPath, launch.bridgePath],
  }
}

/** 构建二次验证参数（§21.1）。 */
function buildVerifyArgs(input) {
  const target = input && input.target
  const command = resolveCommand(target)
  const name = normalizeServerName(input.serverName)
  const subcommand = input && input.subcommand
  if (!VERIFY_SUBCOMMANDS.includes(subcommand)) {
    fail('MCP_CONNECT_INVALID_VERIFY', `unsupported verify subcommand: ${String(subcommand)}`)
  }
  const args = subcommand === 'get' ? ['mcp', 'get', name] : ['mcp', 'list']
  return { command, args }
}

/** 构建版本探测参数：CLI 是否存在、版本是否够新，先问它自己。 */
function buildVersionArgs(target) {
  return { command: resolveCommand(target), args: ['--version'] }
}

/** 实际读取 add 帮助，避免 CLI 升级后仍按过期参数执行。 */
function buildHelpArgs(target) {
  return { command: resolveCommand(target), args: ['mcp', 'add', '--help'] }
}

/**
 * 判定 add 是否真的成功（§21.1）。
 *
 * 硬要求：add 退出码 0 **不足以**判成功，必须在 get 或 list 的输出里
 * 真的看到 server 名字。CLI 版本差异导致的「静默没写进去」正是这条要防的。
 */
function evaluateConnectResult(input) {
  const name = normalizeServerName(input && input.serverName)
  const addExitCode = input && input.addExitCode
  if (addExitCode !== 0) {
    return {
      ok: false,
      code: 'MCP_CONNECT_ADD_FAILED',
      message: `add command exited with code ${String(addExitCode)}`,
      verified: false,
    }
  }
  const getFound = isVerifiedLookup(input && input.getOutput, name, input && input.getExitCode)
  const listFound = isVerifiedLookup(input && input.listOutput, name, input && input.listExitCode)
  if (!getFound && !listFound) {
    return {
      ok: false,
      code: 'MCP_CONNECT_VERIFY_FAILED',
      message: `add reported success but ${name} was not found in get/list output`,
      verified: false,
    }
  }
  return { ok: true, code: '', message: '', verified: true, foundIn: getFound ? 'get' : 'list' }
}

/**
 * 仅把成功退出且没有「未找到」语义的查询结果视为验证证据。
 * CLI 的失败文本会回显 server 名；只做名称匹配会误判为存在。
 */
function isVerifiedLookup(output, name, exitCode) {
  if (exitCode !== undefined && exitCode !== 0) return false
  if (typeof output !== 'string' || !output) return false
  if (/\b(?:not found|no mcp server|does not exist|unknown server)\b/i.test(output)) return false
  return mentionsServer(output, name)
}

/** server 名是否出现在 CLI 输出里。按词边界匹配，避免 magic-db-ai-2 误判成 magic-db-ai。 */
function mentionsServer(output, name) {
  if (typeof output !== 'string' || !output) return false
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`(^|[^A-Za-z0-9_-])${escaped}([^A-Za-z0-9_-]|$)`).test(output)
}

/**
 * 已存在同名 server 时的策略。
 *
 * 不静默覆盖用户已有配置：默认报冲突，由用户明确选择替换。
 */
function planForExistingServer(input) {
  const name = normalizeServerName(input && input.serverName)
  const exists = mentionsServer(input && input.listOutput, name)
  if (!exists) return { action: 'add', reason: '' }
  if (input && input.onConflict === 'replace') {
    return { action: 'replace', reason: `${name} already exists; caller asked to replace it` }
  }
  return { action: 'abort', reason: `${name} already exists; choose another name or replace it` }
}

/** 构建移除参数，供 replace 策略先删后加。 */
function buildRemoveArgs(input) {
  const command = resolveCommand(input && input.target)
  const name = normalizeServerName(input && input.serverName)
  return { command, args: ['mcp', 'remove', name] }
}

/**
 * 把 CLI 失败翻译成稳定错误码。
 *
 * spawn 的 ENOENT 是最常见的一类——CLI 没装。这类必须给出可操作提示，
 * 而不是把 raw errno 丢给用户。
 */
function classifySpawnFailure(error, command) {
  const code = error && error.code
  if (code === 'ENOENT') {
    return {
      code: 'MCP_CONNECT_CLI_NOT_FOUND',
      message: `${command} was not found on PATH; install the official CLI first`,
    }
  }
  if (code === 'EACCES') {
    return { code: 'MCP_CONNECT_CLI_NOT_EXECUTABLE', message: `${command} is not executable` }
  }
  if (code === 'ETIMEDOUT' || (error && error.killed)) {
    return { code: 'MCP_CONNECT_TIMEOUT', message: `${command} did not finish in time` }
  }
  return {
    code: 'MCP_CONNECT_SPAWN_FAILED',
    message: (error && error.message) || `failed to run ${command}`,
  }
}

module.exports = {
  CONNECT_TARGETS,
  COMMAND_ALLOWLIST,
  CLAUDE_SCOPES,
  DEFAULT_SERVER_NAME,
  McpConnectError,
  isConnectTarget,
  isAllowedCommand,
  resolveCommand,
  buildAddArgs,
  buildVerifyArgs,
  buildVersionArgs,
  buildHelpArgs,
  buildRemoveArgs,
  evaluateConnectResult,
  planForExistingServer,
  mentionsServer,
  classifySpawnFailure,
}
