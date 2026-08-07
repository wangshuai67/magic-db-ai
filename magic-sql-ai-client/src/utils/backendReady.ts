// 后端就绪闸门（Electron 并行启动配套）。
//
// 并行启动下，主窗口在后端完全就绪前就已创建并加载前端，Vue 首屏会立即发起 API 请求。
// 若此时后端尚未就绪，请求会失败。此模块让请求在 Electron 模式下先等待后端就绪。
//
// 非 Electron 环境（Web / dev 代理）立即放行，不引入任何等待。

interface BackendStatus {
  running: boolean
  port: number
}

interface ElectronBackendApi {
  getBackendStatus: () => Promise<BackendStatus>
}

let readyPromise: Promise<void> | null = null

function getElectronApi(): ElectronBackendApi | null {
  if (typeof window === 'undefined') return null
  const api = (window as unknown as { electronAPI?: Partial<ElectronBackendApi> }).electronAPI
  if (api && typeof api.getBackendStatus === 'function') {
    return api as ElectronBackendApi
  }
  return null
}

export function isElectronRuntime(): boolean {
  return getElectronApi() != null
}

export interface EnsureBackendReadyOptions {
  pollIntervalMs?: number
  timeoutMs?: number
}

/**
 * 等待内嵌后端就绪。Electron 模式下轮询主进程 backend:status，直到 running=true；
 * 超时后也放行（让请求自然报错，避免永久卡住）。非 Electron 环境立即 resolve。
 * 结果被缓存：仅首次真正轮询，后续调用复用同一 Promise。
 */
export function ensureBackendReady(options: EnsureBackendReadyOptions = {}): Promise<void> {
  const api = getElectronApi()
  if (!api) return Promise.resolve()
  if (readyPromise) return readyPromise

  const pollIntervalMs = options.pollIntervalMs ?? 300
  const timeoutMs = options.timeoutMs ?? 60000

  readyPromise = new Promise<void>((resolve) => {
    const start = Date.now()
    const check = async () => {
      try {
        const status = await api.getBackendStatus()
        if (status && status.running) return resolve()
      } catch {
        // 主进程未响应，重试
      }
      if (Date.now() - start > timeoutMs) return resolve()
      setTimeout(check, pollIntervalMs)
    }
    void check()
  })
  return readyPromise
}

/** 仅供测试：重置缓存的就绪 Promise。 */
export function __resetBackendReadyCache(): void {
  readyPromise = null
}
