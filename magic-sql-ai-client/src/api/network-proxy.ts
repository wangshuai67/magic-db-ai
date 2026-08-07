import request from '../utils/request'

export interface NetworkProxyConfig {
  mode: 'SYSTEM' | 'MANUAL' | 'DIRECT'
  manual?: {
    type: string
    host: string
    port: number
    username?: string
    password?: string
  }
}

export interface SystemProxyInfo {
  detected: boolean
  host: string | null
  port: number | null
  type: string | null
  source: string | null
  raw: string | null
  /** 该代理是否配置了认证凭据（后端只回传布尔值，不回传密码） */
  authenticated?: boolean
  /** 生效告警：配置能存下但实际不按预期生效时的说明（例如后端出网不支持 SOCKS5） */
  warning?: string | null
}

/**
 * 密码掩码。GET /network-proxy/config 用它替代真实密码，
 * PUT 时原样回传即表示"沿用已存密码"——所以只改主机端口不会把密码抹掉。
 * 必须与后端 `NetworkProxyConfigService.PASSWORD_MASK` 保持一致。
 */
export const PROXY_PASSWORD_MASK = '********'

/**
 * 获取当前代理配置
 */
export function getNetworkProxyConfig(): Promise<NetworkProxyConfig> {
  return request.get('/network-proxy/config')
}

/**
 * 保存代理配置
 */
export function saveNetworkProxyConfig(config: NetworkProxyConfig): Promise<void> {
  return request.put('/network-proxy/config', config)
}

/**
 * 获取实际生效的代理信息
 */
export function getEffectiveProxy(): Promise<SystemProxyInfo> {
  return request.get('/network-proxy/effective')
}

/**
 * 检测系统代理
 */
export function detectSystemProxy(): Promise<SystemProxyInfo> {
  return request.get('/system-proxy/detect')
}
