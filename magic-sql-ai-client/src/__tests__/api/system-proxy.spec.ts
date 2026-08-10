import { describe, it, expect, vi, beforeEach } from 'vitest'
import { detectSystemProxy, type SystemProxyInfo } from '@/api/system-proxy'
import request from '@/utils/request'

vi.mock('@/utils/request')

describe('System Proxy API', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('should detect system proxy successfully', async () => {
    const mockResponse: SystemProxyInfo = {
      detected: true,
      host: '127.0.0.1',
      port: 7890,
      type: 'SOCKS5',
      source: 'env_variable:HTTPS_PROXY',
      raw: 'socks5://127.0.0.1:7890'
    }

    vi.mocked(request.get).mockResolvedValue(mockResponse)

    const result = await detectSystemProxy()

    // baseURL 已含 /api；带前缀会打成 /api/api/... 实测 404
    expect(request.get).toHaveBeenCalledWith('/system-proxy/detect')
    expect(result.detected).toBe(true)
    expect(result.host).toBe('127.0.0.1')
    expect(result.port).toBe(7890)
    expect(result.type).toBe('SOCKS5')
  })

  it('should return not detected when no proxy found', async () => {
    const mockResponse: SystemProxyInfo = {
      detected: false,
      host: null,
      port: null,
      type: null,
      source: 'not_detected',
      raw: null
    }

    vi.mocked(request.get).mockResolvedValue(mockResponse)

    const result = await detectSystemProxy()

    expect(result.detected).toBe(false)
    expect(result.source).toBe('not_detected')
  })

  it('should handle Windows registry proxy', async () => {
    const mockResponse: SystemProxyInfo = {
      detected: true,
      host: 'proxy.corp.com',
      port: 8080,
      type: 'HTTP',
      source: 'windows_registry',
      raw: 'proxy.corp.com:8080'
    }

    vi.mocked(request.get).mockResolvedValue(mockResponse)

    const result = await detectSystemProxy()

    expect(result.detected).toBe(true)
    expect(result.host).toBe('proxy.corp.com')
    expect(result.type).toBe('HTTP')
    expect(result.source).toBe('windows_registry')
  })

  it('should handle API errors gracefully', async () => {
    vi.mocked(request.get).mockRejectedValue(new Error('Network error'))

    await expect(detectSystemProxy()).rejects.toThrow('Network error')
  })
})
