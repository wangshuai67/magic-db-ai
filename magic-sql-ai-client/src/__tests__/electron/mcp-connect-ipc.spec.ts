// @ts-expect-error - CJS Electron 主进程模块，无类型声明
import { prepareMcpConnectInput, previewMcpConnect } from '../../../electron/mcpConnectIpc.cjs'
import { describe, expect, it } from 'vitest'

const RUNTIME = {
  httpEndpoint: 'http://127.0.0.1:18432/api/mcp',
  stdioVerified: true,
  bridgeExists: true,
  execPath: 'C:\\Program Files\\MagicDB Studio\\MagicDB Studio.exe',
  bridgePath: 'C:\\Program Files\\MagicDB Studio\\resources\\mcp-bridge\\mcp-stdio.cjs'
}

describe('MCP connect IPC boundary', () => {
  it('HTTP endpoint 只取主进程 runtime，忽略 renderer 注入值', () => {
    const input = prepareMcpConnectInput(
      {
        target: 'claude-code',
        transport: 'http',
        endpoint: 'http://evil.example.com/mcp',
        execPath: 'cmd.exe',
        bridgePath: 'evil.cjs'
      },
      RUNTIME
    )
    expect(input.endpoint).toBe(RUNTIME.httpEndpoint)
    expect(input.serverName).toBe('magic-db-ai')
    expect(input).not.toHaveProperty('execPath')
    expect(input).not.toHaveProperty('bridgePath')
  })

  it('stdio 路径只取主进程 runtime', () => {
    const input = prepareMcpConnectInput(
      { target: 'codex', transport: 'stdio', execPath: 'node', bridgePath: 'evil.js' },
      RUNTIME
    )
    expect(input.execPath).toBe(RUNTIME.execPath)
    expect(input.bridgePath).toBe(RUNTIME.bridgePath)
    expect(input).not.toHaveProperty('endpoint')
  })

  it('未实测平台拒绝 stdio 一键连接', () => {
    expect(() =>
      prepareMcpConnectInput(
        { target: 'claude-code', transport: 'stdio' },
        { ...RUNTIME, stdioVerified: false }
      )
    ).toThrow(/not available/)
  })

  it('bridge 缺失时拒绝 stdio 一键连接', () => {
    expect(() =>
      prepareMcpConnectInput(
        { target: 'claude-code', transport: 'stdio' },
        { ...RUNTIME, bridgeExists: false }
      )
    ).toThrow(/not found/)
  })

  it('只透传 Claude scope 和明确的 replace 决策', () => {
    const claude = prepareMcpConnectInput(
      { target: 'claude-code', transport: 'http', scope: 'project', onConflict: 'replace' },
      RUNTIME
    )
    expect(claude.scope).toBe('project')
    expect(claude.onConflict).toBe('replace')

    const codex = prepareMcpConnectInput(
      { target: 'codex', transport: 'http', scope: 'project', onConflict: 'overwrite' },
      RUNTIME
    )
    expect(codex).not.toHaveProperty('scope')
    expect(codex).not.toHaveProperty('onConflict')
  })

  it('preview 使用与执行相同的结构化 argv', () => {
    expect(previewMcpConnect(
      { target: 'claude-code', transport: 'http', scope: 'local' },
      RUNTIME
    )).toMatchObject({
      command: 'claude',
      args: ['mcp', 'add', '--scope', 'local', '--transport', 'http', 'magic-db-ai', RUNTIME.httpEndpoint]
    })
  })

  it('renderer 没有令牌输入通道，preview 也不含令牌字段', () => {
    const preview = previewMcpConnect(
      { target: 'codex', transport: 'http', token: 'must-not-cross-ipc' },
      RUNTIME
    )
    expect(JSON.stringify(preview)).not.toContain('must-not-cross-ipc')
    expect(Object.keys(preview)).not.toContain('token')
  })
})
