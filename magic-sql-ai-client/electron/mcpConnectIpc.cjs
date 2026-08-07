'use strict'

const { buildAddArgs, McpConnectError } = require('./mcpConnect.cjs')

/**
 * Renderer 只能选择目标、传输和 scope。endpoint / execPath / bridgePath 全部由
 * 主进程注入，避免 IPC 被扩展成任意 URL 或任意进程启动入口。
 */
function prepareMcpConnectInput(payload, runtime) {
  const raw = payload && typeof payload === 'object' ? payload : {}
  const target = raw.target
  const transport = raw.transport || 'http'
  const input = {
    target,
    transport,
    // §21 的 IPC 形状只有 target/transport/scope；名称固定，避免 renderer
    // 借 serverName 把任意内容带进 CLI 输出、错误消息或用户配置。
    serverName: 'magic-db-ai',
  }

  if (target === 'claude-code' && raw.scope) input.scope = raw.scope
  if (raw.onConflict === 'replace') input.onConflict = 'replace'

  if (transport === 'http') {
    input.endpoint = runtime && runtime.httpEndpoint
    return input
  }

  if (!runtime || runtime.stdioVerified !== true) {
    throw new McpConnectError(
      'MCP_CONNECT_STDIO_NOT_VERIFIED',
      'stdio one-click connect is not available on this installed platform'
    )
  }
  if (!runtime.bridgeExists) {
    throw new McpConnectError('MCP_CONNECT_BRIDGE_MISSING', 'the packaged MCP bridge was not found')
  }
  input.execPath = runtime.execPath
  input.bridgePath = runtime.bridgePath
  return input
}

/** 预览和执行必须共用同一份主进程参数构建结果。 */
function previewMcpConnect(payload, runtime) {
  const input = prepareMcpConnectInput(payload, runtime)
  const spec = buildAddArgs(input)
  return {
    target: input.target,
    transport: input.transport,
    scope: input.scope || '',
    serverName: input.serverName,
    command: spec.command,
    args: spec.args,
  }
}

module.exports = {
  prepareMcpConnectInput,
  previewMcpConnect,
}
