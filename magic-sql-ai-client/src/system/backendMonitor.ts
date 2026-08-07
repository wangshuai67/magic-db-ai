import { publishSystemNotification } from './publish'

export const BACKEND_DEDUPE_KEY = 'system:backend'

export const BACKEND_MONITOR_DEFAULTS = {
  /** 正常状态下的轮询间隔：低频存活探测。 */
  normalIntervalMs: 30_000,
  /** 异常后的首次重试间隔，随后按 2 倍指数退避。 */
  initialBackoffMs: 1_000,
  /** 异常期间的退避上限：降频避免打满不可用的后端。 */
  maxBackoffMs: 120_000,
  /** 浏览器环境 fetch 探测的超时。 */
  fetchTimeoutMs: 5_000
} as const

export interface BackendMonitorOptions {
  /** 自定义探测函数（测试注入）；返回 true 表示后端存活。 */
  probe?: (signal?: AbortSignal) => Promise<boolean>
  normalIntervalMs?: number
  initialBackoffMs?: number
  maxBackoffMs?: number
  fetchTimeoutMs?: number
  /** 覆盖 Web 探测使用的健康端点 URL。 */
  healthUrl?: string
  /** 首次探测即安排在下个 tick 前的初始延迟，默认 0（立即探测一次）。 */
  initialDelayMs?: number
}

interface ElectronBackendApi {
  getBackendStatus: () => Promise<{ running?: boolean }>
}

function getElectronApi(): ElectronBackendApi | null {
  if (typeof window === 'undefined') return null
  const api = (window as unknown as { electronAPI?: Partial<ElectronBackendApi> }).electronAPI
  if (api && typeof api.getBackendStatus === 'function') return api as ElectronBackendApi
  return null
}

/**
 * 后端 API base 解析。独立实现，刻意不复用 src/utils/request.ts：
 * 那里的 axios 拦截器会对失败请求弹 ElNotification，存活探测必须完全静默。
 */
export function resolveBackendApiBase(
  configuredBase = (import.meta as any).env?.VITE_API_BASE_URL
): string {
  if (configuredBase) return String(configuredBase).replace(/\/+$/, '')
  if (typeof window !== 'undefined') {
    const port = new URLSearchParams(window.location.search).get('backendPort')
    if (port) return `http://localhost:${port}/api`
    if (window.location.protocol === 'file:') return 'http://localhost:18080/api'
  }
  return '/api'
}

export function resolveBackendHealthUrl(): string {
  return `${resolveBackendApiBase()}/system/instance`
}

async function defaultProbe(
  signal: AbortSignal | undefined,
  healthUrl: string,
  fetchTimeoutMs: number
): Promise<boolean> {
  const electronApi = getElectronApi()
  if (electronApi) {
    try {
      const status = await electronApi.getBackendStatus()
      return !signal?.aborted && Boolean(status?.running)
    } catch {
      return false
    }
  }

  // Web 环境直接 fetch 健康端点，不经过 request.ts 及其全局错误提示。
  const controller = new AbortController()
  const abort = () => controller.abort()
  signal?.addEventListener('abort', abort, { once: true })
  const timer = setTimeout(abort, fetchTimeoutMs)
  try {
    const response = await fetch(healthUrl, {
      signal: controller.signal,
      cache: 'no-store'
    })
    return response.ok
  } catch {
    return false
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', abort)
  }
}

type BackendState = 'unknown' | 'up' | 'down'

/**
 * 后端存活监控：低频探测 /api/system/instance（Electron 下优先 getBackendStatus IPC）。
 * 只在 正常→异常、异常→恢复 两个真实转换上发 kind:'system' 通知，
 * dedupeKey 固定 system:backend，恢复时 upsert 覆盖原通知为 success。
 * 返回停止函数：清理定时器，卸载后不再发通知。
 */
export function startBackendMonitor(options: BackendMonitorOptions = {}): () => void {
  const normalIntervalMs = Math.max(1, options.normalIntervalMs ?? BACKEND_MONITOR_DEFAULTS.normalIntervalMs)
  const initialBackoffMs = Math.max(1, options.initialBackoffMs ?? BACKEND_MONITOR_DEFAULTS.initialBackoffMs)
  const maxBackoffMs = Math.max(initialBackoffMs, options.maxBackoffMs ?? BACKEND_MONITOR_DEFAULTS.maxBackoffMs)
  const fetchTimeoutMs = Math.max(1, options.fetchTimeoutMs ?? BACKEND_MONITOR_DEFAULTS.fetchTimeoutMs)
  const healthUrl = options.healthUrl ?? resolveBackendHealthUrl()
  const probe = options.probe ?? ((signal?: AbortSignal) => defaultProbe(signal, healthUrl, fetchTimeoutMs))

  let state: BackendState = 'unknown'
  let nextBackoffMs = initialBackoffMs
  let timer: ReturnType<typeof setTimeout> | null = null
  let activeProbe: AbortController | null = null
  let probing = false
  let stopped = false

  function schedule(delay: number): void {
    if (stopped) return
    timer = setTimeout(() => {
      timer = null
      void tick()
    }, delay)
  }

  function publishDown(): void {
    publishSystemNotification({
      dedupeKey: BACKEND_DEDUPE_KEY,
      kind: 'system',
      level: 'error',
      status: 'failed',
      title: '后端服务连接异常',
      message: '无法连接后端服务，正在自动重试；恢复后本条通知会自动更新。'
    })
  }

  function publishRecovered(): void {
    publishSystemNotification({
      dedupeKey: BACKEND_DEDUPE_KEY,
      kind: 'system',
      level: 'success',
      status: 'completed',
      title: '后端服务已恢复',
      message: '与后端服务的连接已恢复正常。'
    })
  }

  async function tick(): Promise<void> {
    if (stopped || probing) return
    probing = true
    const controller = new AbortController()
    activeProbe = controller
    let alive = false
    try {
      alive = await probe(controller.signal)
    } catch {
      alive = false
    } finally {
      probing = false
      if (activeProbe === controller) activeProbe = null
    }
    if (stopped) return

    if (state === 'unknown') {
      // 首次采样无论健康与否都只建立基线，不制造启动通知。
      state = alive ? 'up' : 'down'
    } else if (alive && state === 'down') {
      state = 'up'
      publishRecovered()
    } else if (!alive && state === 'up') {
      state = 'down'
      publishDown()
    }

    if (alive) {
      nextBackoffMs = initialBackoffMs
      schedule(normalIntervalMs)
      return
    }

    const delay = nextBackoffMs
    nextBackoffMs = Math.min(maxBackoffMs, nextBackoffMs * 2)
    schedule(delay)
  }

  schedule(Math.max(0, options.initialDelayMs ?? 0))

  return () => {
    if (stopped) return
    stopped = true
    if (timer) clearTimeout(timer)
    timer = null
    activeProbe?.abort()
    activeProbe = null
  }
}
