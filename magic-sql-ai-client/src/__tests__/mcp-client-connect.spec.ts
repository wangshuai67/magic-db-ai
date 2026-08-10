import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  connectMcpClient,
  hasMcpClientConnect,
  previewMcpClientConnect,
  type McpConnectRequest
} from '../composables/useMcpClientConnect'

const request: McpConnectRequest = {
  target: 'claude-code',
  transport: 'http',
  scope: 'local'
}

function stubElectronApi(value: unknown) {
  vi.stubGlobal('window', { electronAPI: value })
}

afterEach(() => vi.unstubAllGlobals())

describe('useMcpClientConnect', () => {
  it('浏览器模式优雅降级，不尝试执行命令', async () => {
    vi.stubGlobal('window', {})
    expect(hasMcpClientConnect()).toBe(false)
    await expect(previewMcpClientConnect(request)).resolves.toBeNull()
    await expect(connectMcpClient(request)).resolves.toBeNull()
  })

  it('preview 与 connect 通过各自受控 IPC 方法', async () => {
    const preview = { command: 'claude', args: ['mcp', 'add'] }
    const result = { ok: true, verified: true, code: '', message: '', steps: [] }
    const previewFn = vi.fn().mockResolvedValue(preview)
    const connectFn = vi.fn().mockResolvedValue(result)
    stubElectronApi({ previewMcpClientConnect: previewFn, connectMcpClient: connectFn })

    expect(hasMcpClientConnect()).toBe(true)
    await expect(previewMcpClientConnect(request)).resolves.toBe(preview)
    await expect(connectMcpClient(request)).resolves.toBe(result)
    expect(previewFn).toHaveBeenCalledWith(request)
    expect(connectFn).toHaveBeenCalledWith(request)
  })

  it('只有一半通道时不宣称一键连接可用', () => {
    stubElectronApi({ previewMcpClientConnect: vi.fn() })
    expect(hasMcpClientConnect()).toBe(false)
  })

  it('IPC 失败原样 reject，由设置页展示可操作错误', async () => {
    stubElectronApi({
      previewMcpClientConnect: vi.fn().mockRejectedValue(new Error('preview failed')),
      connectMcpClient: vi.fn().mockRejectedValue(new Error('connect failed'))
    })
    await expect(previewMcpClientConnect(request)).rejects.toThrow('preview failed')
    await expect(connectMcpClient(request)).rejects.toThrow('connect failed')
  })
})
