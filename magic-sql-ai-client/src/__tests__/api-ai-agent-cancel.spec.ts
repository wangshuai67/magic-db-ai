import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * Agent 取消接口契约测试。
 *
 * request 是带响应解包拦截器的 Axios 实例。cancelAgentRun 使用后端提供的
 * DELETE /api/ai/agent/runs/{runId} 兼容路由，因此这里必须精确锁定：
 * 1. 只调用一次 request.delete；
 * 2. Axios delete 只接收 URL（第二参数若存在应是 config，不是请求体）；
 * 3. runId 作为路径段必须先进行 URL 编码。
 */
const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
  delete: vi.fn(),
}))

vi.mock('../utils/request', () => ({
  default: {
    get: mocks.get,
    post: mocks.post,
    put: mocks.put,
    delete: mocks.delete,
  },
}))

async function loadAiApi() {
  vi.resetModules()
  return import('../api/ai')
}

describe('Agent 取消接口 Axios 契约', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('通过 DELETE 兼容路由取消，并原样返回响应拦截器解包后的结果', async () => {
    const response = {
      runId: 'run-1',
      accepted: true,
      status: 'CANCELLING',
    }
    mocks.delete.mockResolvedValueOnce(response)
    const api = await loadAiApi()

    const result = await api.cancelAgentRun('run-1')

    expect(result).toBe(response)
    expect(mocks.delete).toHaveBeenCalledTimes(1)
    expect(mocks.delete).toHaveBeenCalledWith('/ai/agent/runs/run-1')
    expect(mocks.delete.mock.calls[0]).toHaveLength(1)
    expect(mocks.post).not.toHaveBeenCalled()
  })

  it('先编码 runId 再拼接路径，避免斜杠被解释为额外路径段', async () => {
    mocks.delete.mockResolvedValueOnce({
      runId: 'a/b',
      accepted: false,
      status: 'NOT_RUNNING',
    })
    const api = await loadAiApi()

    await api.cancelAgentRun('a/b')

    expect(mocks.delete).toHaveBeenCalledTimes(1)
    expect(mocks.delete).toHaveBeenCalledWith('/ai/agent/runs/a%2Fb')
    expect(mocks.delete.mock.calls[0]).toHaveLength(1)
    expect(mocks.delete.mock.calls[0]?.[0]).not.toContain('runs/a/b')
    expect(mocks.post).not.toHaveBeenCalled()
  })
})
