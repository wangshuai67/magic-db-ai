import type { McpTransport } from '../utils/mcpClientConfig'

export type McpConnectTarget = 'claude-code' | 'codex'
export type McpConnectScope = 'local' | 'user' | 'project'

export interface McpConnectRequest {
  target: McpConnectTarget
  transport: McpTransport
  serverName?: string
  scope?: McpConnectScope
  onConflict?: 'replace'
}

export interface McpConnectPreview {
  target: McpConnectTarget
  transport: McpTransport
  scope: string
  serverName: string
  command: string
  args: string[]
}

export interface McpConnectStep {
  name: string
  exitCode: number | null
  ok: boolean
  failureCode: string
  stdout: string
  stderr: string
}

export interface McpConnectResult {
  ok: boolean
  verified: boolean
  code: string
  message: string
  foundIn?: string
  command?: string
  args?: string[]
  steps: McpConnectStep[]
}

interface McpConnectElectronApi {
  previewMcpClientConnect?: (request: McpConnectRequest) => Promise<McpConnectPreview>
  connectMcpClient?: (request: McpConnectRequest) => Promise<McpConnectResult>
}

function electronApi(): McpConnectElectronApi | undefined {
  if (typeof window === 'undefined') return undefined
  return (window as unknown as { electronAPI?: McpConnectElectronApi }).electronAPI
}

export function hasMcpClientConnect(): boolean {
  const api = electronApi()
  return typeof api?.previewMcpClientConnect === 'function' && typeof api.connectMcpClient === 'function'
}

export async function previewMcpClientConnect(request: McpConnectRequest): Promise<McpConnectPreview | null> {
  const api = electronApi()
  if (typeof api?.previewMcpClientConnect !== 'function') return null
  return api.previewMcpClientConnect(request)
}

export async function connectMcpClient(request: McpConnectRequest): Promise<McpConnectResult | null> {
  const api = electronApi()
  if (typeof api?.connectMcpClient !== 'function') return null
  return api.connectMcpClient(request)
}
