export interface McpInfo {
  name: string
  version: string
  endpoint: string
  transport: string
  tools: number
  /** 服务端首选协议版本 */
  protocolVersion?: string
  /** 服务端声明支持的全部协议版本 */
  supportedProtocolVersions?: string[]
  /** 写入类工具总开关；关闭时 tools/list 不含写工具 */
  writeEnabled?: boolean
}

/** MCP 工具注解；readOnlyHint / destructiveHint 由服务端按注册时声明的读写属性给出。 */
export interface McpToolAnnotations {
  title?: string
  readOnlyHint?: boolean
  destructiveHint?: boolean
}

export interface McpTool {
  name: string
  description: string
  inputSchema?: Record<string, unknown>
  annotations?: McpToolAnnotations
}

/**
 * Streamable HTTP 客户端按规范同时声明两种 Accept。
 * 服务端只返回单个 JSON 响应，但保持与规范一致的请求头，
 * 避免将来换用标准客户端库时行为不一致。
 */
const MCP_ACCEPT = 'application/json, text/event-stream'

interface JsonRpcResponse<T> {
  jsonrpc: string
  id: string | number | null
  result?: T
  error?: {
    code: number
    message: string
  }
}

function apiBaseUrl(): string {
  const envBase = (import.meta as any).env?.VITE_API_BASE_URL
  if (envBase) return String(envBase).replace(/\/$/, '')
  if (typeof window !== 'undefined' && window.location.protocol === 'file:') {
    const port = new URLSearchParams(window.location.search).get('backendPort') || '18080'
    return `http://localhost:${port}/api`
  }
  return '/api'
}

function mcpUrl(): string {
  return `${apiBaseUrl()}/mcp`
}

async function parseJson<T>(response: Response): Promise<T> {
  if (!response.ok) {
    if (response.status === 401) {
      throw new Error('MCP endpoint requires a token')
    }
    throw new Error(`MCP endpoint returned ${response.status}`)
  }
  return response.json() as Promise<T>
}

export function getMcpEndpoint(reportedEndpoint?: string): string {
  const endpoint = reportedEndpoint?.trim() || mcpUrl()
  if (/^https?:\/\//i.test(endpoint)) return endpoint
  if (typeof window === 'undefined') return endpoint

  try {
    const requestEndpoint = new URL(mcpUrl(), window.location.href)
    return new URL(endpoint, `${requestEndpoint.origin}/`).toString()
  } catch {
    return endpoint
  }
}

export async function getMcpInfo(): Promise<McpInfo> {
  return parseJson<McpInfo>(await fetch(mcpUrl(), {
    headers: { Accept: 'application/json' }
  }))
}

export async function listMcpTools(): Promise<McpTool[]> {
  const response = await fetch(mcpUrl(), {
    method: 'POST',
    headers: {
      Accept: MCP_ACCEPT,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 'tools',
      method: 'tools/list'
    })
  })
  const json = await parseJson<JsonRpcResponse<{ tools: McpTool[] }>>(response)
  if (json.error) {
    throw new Error(json.error.message)
  }
  return json.result?.tools ?? []
}

export function buildMcpClientConfig(endpoint = getMcpEndpoint()) {
  return {
    mcpServers: {
      'magic-sql-ai': {
        url: endpoint
      }
    }
  }
}
