/**
 * MCP 客户端配置片段生成（纯函数）。
 *
 * 约束（见 docs/plans/MCP接入开发指导-2026-07-30.md §14）：
 * - 不访问 window / Electron IPC / 文件系统 / 剪贴板；
 * - endpoint、execPath、bridgePath 全部由调用方传入；
 * - JSON 一律走 JSON.stringify，不手拼引号和反斜杠；
 * - command 先生成结构化 command/args，再统一 quote，不先拼整串；
 * - 永不接收、也永不输出 token 明文，只输出环境变量名。
 */

export type McpClientTarget =
  | 'claude-code'
  | 'codex'
  | 'cursor'
  | 'vscode'
  | 'trae'
  | 'claude-desktop'
  | 'generic'

export type McpTransport = 'http' | 'stdio'

export interface McpClientConfigInput {
  serverName: string
  transport: McpTransport
  endpoint?: string
  execPath?: string
  bridgePath?: string
  tokenMode?: 'none' | 'bearer-env' | 'header'
  tokenEnvVar?: string
}

export interface McpClientConfigOutput {
  format: 'command' | 'json' | 'toml'
  text: string
  warnings: string[]
}

export const DEFAULT_MCP_SERVER_NAME = 'magic-db-ai'
export const DEFAULT_MCP_TOKEN_ENV_VAR = 'MAGIC_MCP_TOKEN'

/** Electron 以 Node 模式跑 bridge 所需的环境变量，仅用于 stdio。 */
const ELECTRON_NODE_ENV = 'ELECTRON_RUN_AS_NODE'

/** 尚未用已安装客户端实测过格式的 target，输出时必须带提示。 */
const UNVERIFIED_TARGETS: ReadonlySet<McpClientTarget> = new Set([
  'cursor',
  'vscode',
  'trae',
  'claude-desktop',
  'generic'
])

interface LaunchSpec {
  command: string
  args: string[]
  env: Record<string, string>
}

/**
 * shell 参数引用。仅在必要时加双引号，并只转义内部双引号——
 * Windows 路径里的反斜杠在双引号内是字面量，转义反而会破坏路径。
 */
function quoteArg(value: string): string {
  if (value === '') return '""'
  if (!/[\s"'`$\\]/.test(value)) return value
  return `"${value.replace(/"/g, '\\"')}"`
}

function joinCommand(parts: string[]): string {
  return parts.map(quoteArg).join(' ')
}

function serverNameOf(input: McpClientConfigInput): string {
  const name = input.serverName?.trim()
  return name || DEFAULT_MCP_SERVER_NAME
}

function tokenEnvVarOf(input: McpClientConfigInput): string {
  const envVar = input.tokenEnvVar?.trim()
  return envVar || DEFAULT_MCP_TOKEN_ENV_VAR
}

function tokenModeOf(input: McpClientConfigInput): 'none' | 'bearer-env' | 'header' {
  return input.tokenMode ?? 'none'
}

function baseWarnings(target: McpClientTarget): string[] {
  if (!UNVERIFIED_TARGETS.has(target)) return []
  return ['该客户端的配置格式尚未用已安装版本实测，请以其官方文档为准。']
}

function endpointOf(input: McpClientConfigInput, warnings: string[]): string {
  const endpoint = input.endpoint?.trim()
  if (!endpoint) {
    warnings.push('缺少 endpoint，请先启动后端再复制配置。')
    return 'http://127.0.0.1:18080/api/mcp'
  }
  return endpoint
}

/**
 * AppImage 运行时把自身挂到 /tmp/.mount_xxxx，该路径每次启动都变。
 * 把它写进客户端配置，下次启动就是一条指向不存在路径的死配置（§20）。
 */
function isEphemeralMountPath(value: string): boolean {
  return /^\/tmp\/\.mount_/.test(value)
}

function launchSpecOf(
  target: McpClientTarget,
  input: McpClientConfigInput,
  warnings: string[]
): LaunchSpec {
  const execPath = input.execPath?.trim()
  const bridgePath = input.bridgePath?.trim()
  if (!execPath) warnings.push('缺少 execPath（MagicDB Studio 可执行文件路径）。')
  if (!bridgePath) warnings.push('缺少 bridgePath（mcp-stdio.cjs 路径）。')
  for (const value of [execPath, bridgePath]) {
    if (value && /[`$]/.test(value)) {
      warnings.push('路径包含 ` 或 $，在部分 shell 中需再次确认转义结果。')
      break
    }
  }
  for (const value of [execPath, bridgePath]) {
    if (value && isEphemeralMountPath(value)) {
      warnings.push(
        'AppImage 的临时挂载路径（/tmp/.mount_…）每次启动都会变化，不能写入客户端配置；请改用安装版或解包后的固定路径。'
      )
      break
    }
  }
  // 兼容性说明：TRAE 会按空格拆分 Windows 可执行文件路径。当前 bridge
  // 必须由 Electron 承载，因此只能显式告知用户路径限制。
  if (target === 'trae' && execPath && /\s/.test(execPath)) {
    warnings.push(
      'TRAE 会按空格拆分可执行文件路径，而当前路径含空格；若 TRAE 启动失败，请把 MagicDB Studio 安装到无空格目录后重新复制。'
    )
  }
  return {
    command: execPath ?? '',
    args: bridgePath ? [bridgePath] : [],
    env: { [ELECTRON_NODE_ENV]: '1' }
  }
}

function httpHeaders(input: McpClientConfigInput): Record<string, string> | undefined {
  if (tokenModeOf(input) !== 'header') return undefined
  return { Authorization: `Bearer \${${tokenEnvVarOf(input)}}` }
}

function jsonText(value: unknown): string {
  return JSON.stringify(value, null, 2)
}

function tomlString(value: string): string {
  return JSON.stringify(value)
}

function tomlStringArray(values: readonly string[]): string {
  return `[${values.map(tomlString).join(', ')}]`
}

/**
 * 默认传输（§20 显示规则）。
 *
 * Claude Desktop 只支持 stdio，其余客户端默认 HTTP——HTTP 不依赖 bridge，
 * 后端起来就能用。但**不把客户端永久绑定一种传输**，调用方仍可切换。
 */
export function defaultTransportFor(target: McpClientTarget): McpTransport {
  return target === 'claude-desktop' ? 'stdio' : 'http'
}

/**
 * 该目标当前可选的传输。
 *
 * stdio 只在「该平台已用安装版验证过 P1」时给出：未验证平台若放出 stdio，
 * 用户复制到的是一份必然连不上的配置，比不给更糟。
 */
export function availableTransportsFor(
  target: McpClientTarget,
  opts: { stdioVerified?: boolean } = {}
): McpTransport[] {
  const stdioOk = opts.stdioVerified === true
  // Claude Desktop 没有 HTTP 传输，stdio 未验证时它一个选项都没有
  if (target === 'claude-desktop') return stdioOk ? ['stdio'] : []
  return stdioOk ? ['http', 'stdio'] : ['http']
}

/** 传输是否可选。UI 用它决定 disable 还是隐藏。 */
export function isTransportAvailable(
  target: McpClientTarget,
  transport: McpTransport,
  opts: { stdioVerified?: boolean } = {}
): boolean {
  return availableTransportsFor(target, opts).includes(transport)
}

/**
 * 切换客户端后把传输收敛到一个合法值：
 * 原传输仍可用就保留（尊重用户选择），否则退到该目标的默认/首个可用值。
 */
export function reconcileTransport(
  target: McpClientTarget,
  current: McpTransport,
  opts: { stdioVerified?: boolean } = {}
): McpTransport | null {
  const available = availableTransportsFor(target, opts)
  if (available.length === 0) return null
  if (available.includes(current)) return current
  const preferred = defaultTransportFor(target)
  return available.includes(preferred) ? preferred : available[0]
}

/** 入口：按目标客户端与传输方式生成可复制的配置文本。 */
export function buildMcpClientConfig(
  target: McpClientTarget,
  input: McpClientConfigInput
): McpClientConfigOutput {
  const warnings = baseWarnings(target)
  const name = serverNameOf(input)

  if (input.transport === 'http') {
    return buildHttpConfig(target, input, name, warnings)
  }
  return buildStdioConfig(target, input, name, warnings)
}

function buildHttpConfig(
  target: McpClientTarget,
  input: McpClientConfigInput,
  name: string,
  warnings: string[]
): McpClientConfigOutput {
  const url = endpointOf(input, warnings)
  const tokenMode = tokenModeOf(input)
  const envVar = tokenEnvVarOf(input)

  if (target === 'claude-code') {
    const parts = ['claude', 'mcp', 'add', '--transport', 'http', name, url]
    if (tokenMode !== 'none') {
      parts.push('--header', `Authorization: Bearer \${${envVar}}`)
      warnings.push(
        `Claude Code 会把 --header 的值原样写入配置文件，请确认 shell 展开 ${envVar} 后的内容可落盘。`
      )
    }
    return { format: 'command', text: joinCommand(parts), warnings }
  }

  if (target === 'codex') {
    const parts = ['codex', 'mcp', 'add', name, '--url', url]
    if (tokenMode !== 'none') {
      parts.push('--bearer-token-env-var', envVar)
    }
    return { format: 'command', text: joinCommand(parts), warnings }
  }

  if (target === 'vscode') {
    const server: Record<string, unknown> = { type: 'http', url }
    const headers = httpHeaders(input)
    if (headers) server.headers = headers
    return { format: 'json', text: jsonText({ servers: { [name]: server } }), warnings }
  }

  const server: Record<string, unknown> = { url }
  const headers = httpHeaders(input)
  if (headers) server.headers = headers
  return { format: 'json', text: jsonText({ mcpServers: { [name]: server } }), warnings }
}

function buildStdioConfig(
  target: McpClientTarget,
  input: McpClientConfigInput,
  name: string,
  warnings: string[]
): McpClientConfigOutput {
  const launch = launchSpecOf(target, input, warnings)

  if (target === 'claude-code') {
    const parts = ['claude', 'mcp', 'add', name, '-e', `${ELECTRON_NODE_ENV}=1`, '--', launch.command, ...launch.args]
    return { format: 'command', text: joinCommand(parts), warnings }
  }

  if (target === 'codex') {
    const lines = [`[mcp_servers.${name}]`, `command = ${tomlString(launch.command)}`]
    if (launch.args.length > 0) {
      lines.push(`args = ${tomlStringArray(launch.args)}`)
    }
    lines.push('', `[mcp_servers.${name}.env]`)
    for (const [key, value] of Object.entries(launch.env)) {
      lines.push(`${key} = ${tomlString(value)}`)
    }
    return { format: 'toml', text: lines.join('\n'), warnings }
  }

  if (target === 'vscode') {
    const server = {
      type: 'stdio',
      command: launch.command,
      args: [...launch.args],
      env: { ...launch.env }
    }
    return { format: 'json', text: jsonText({ servers: { [name]: server } }), warnings }
  }

  const server = {
    command: launch.command,
    args: [...launch.args],
    env: { ...launch.env }
  }
  return { format: 'json', text: jsonText({ mcpServers: { [name]: server } }), warnings }
}
