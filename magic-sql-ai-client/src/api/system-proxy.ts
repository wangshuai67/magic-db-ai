import request from '../utils/request'

export type SystemProxyType = 'HTTP' | 'SOCKS4' | 'SOCKS5'

/**
 * 后端 SystemProxyInfo 的线级契约。
 * detected=false 时 host/port/type 明确序列化为 null；用可辨识联合类型，
 * 让调用方在使用地址前必须先判断 detected，避免把空代理误填进连接表单。
 */
export type SystemProxyInfo =
  | {
      detected: true
      host: string
      port: number
      type: SystemProxyType
      source: string
      raw?: string | null
    }
  | {
      detected: false
      host: null
      port: null
      type: null
      source: string
      raw?: null
    }

/**
 * 检测系统代理配置
 */
export function detectSystemProxy(): Promise<SystemProxyInfo> {
  // request 的 baseURL 已含 /api，此处不再重复前缀
  return request.get('/system-proxy/detect')
}
