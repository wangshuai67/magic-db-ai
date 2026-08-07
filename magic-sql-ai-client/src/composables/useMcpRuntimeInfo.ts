/**
 * 读取主进程的 MCP runtime 信息（§18.3 只暴露两个只读 IPC 通道）。
 *
 * 约束：
 * - 本模块只读，不 spawn bridge、不写 endpoint 文件；
 * - runtime 信息里**没有** authToken（主进程侧已由 publicEndpointView 剥离），
 *   这里也不得新增任何令牌字段；
 * - 浏览器/开发态（无 electronAPI）必须优雅降级：HTTP 传输不依赖 runtime 信息，
 *   拿不到就只是 stdio 不可选，不能让整个 MCP 设置区不可用。
 *
 * 该项目没有集中的 Electron API 类型声明，各调用点按结构自行声明（见
 * utils/backendReady.ts / utils/diagnosticReporter.ts 的同类写法）。
 */

import { ref } from 'vue'

export interface McpEndpointRecordView {
  schemaVersion?: number
  transport?: string
  pid?: number
  instanceId?: string
  port?: number
  endpoint?: string
  serverVersion?: string
  startedAt?: string
  updatedAt?: string
  /** 只是布尔标记，令牌本身不过 IPC。 */
  hasAuthToken?: boolean
}

export interface McpRuntimeInfo {
  httpEndpoint: string
  backendPort: number | null
  backendReady: boolean
  packaged: boolean
  execPath: string
  bridgePath: string
  bridgeExists: boolean
  endpointFile: string
  endpointRecord: McpEndpointRecordView | null
  platform: string
  /** 该平台是否已用安装版跑通 P1；stdio 配置只在为 true 时放出。 */
  stdioVerified: boolean
  appVersion: string
  lastEndpointError: string
}

export interface McpDiagnosticCheck {
  name: string
  ok: boolean
  detail: string
}

export interface McpDiagnostics {
  status: string
  checks: McpDiagnosticCheck[]
  [key: string]: unknown
}

interface McpElectronApi {
  getMcpRuntimeInfo?: () => Promise<McpRuntimeInfo>
  runMcpDiagnostics?: () => Promise<McpDiagnostics>
}

function electronApi(): McpElectronApi | undefined {
  if (typeof window === 'undefined') return undefined
  return (window as unknown as { electronAPI?: McpElectronApi }).electronAPI
}

/** 是否跑在能提供 runtime 信息的桌面端。 */
export function hasMcpRuntimeBridge(): boolean {
  return typeof electronApi()?.getMcpRuntimeInfo === 'function'
}

export function useMcpRuntimeInfo() {
  const runtime = ref<McpRuntimeInfo | null>(null)
  const loading = ref(false)
  const error = ref('')

  async function load() {
    const api = electronApi()
    if (typeof api?.getMcpRuntimeInfo !== 'function') {
      // 非桌面端不是错误状态：stdio 不可选而已，不要把它渲染成故障
      runtime.value = null
      error.value = ''
      return null
    }
    loading.value = true
    error.value = ''
    try {
      const info = await api.getMcpRuntimeInfo()
      runtime.value = info
      return info
    } catch (e: unknown) {
      runtime.value = null
      error.value = e instanceof Error ? e.message : String(e)
      return null
    } finally {
      loading.value = false
    }
  }

  return { runtime, loading, error, load }
}

export async function runMcpDiagnostics(): Promise<McpDiagnostics | null> {
  const api = electronApi()
  if (typeof api?.runMcpDiagnostics !== 'function') return null
  return api.runMcpDiagnostics()
}
