import { afterEach, describe, expect, it, vi } from 'vitest'
import { useAiAgentRun } from '../../composables/useAiAgentRun'

const requestMocks = vi.hoisted(() => ({
  delete: vi.fn()
}))

vi.mock('../../utils/request', () => ({
  default: {
    get: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
    delete: requestMocks.delete
  }
}))

function eventFrame(eventId: number, event: string, runId: string, data: Record<string, unknown>) {
  return `id: ${eventId}\nevent: ${event}\ndata: ${JSON.stringify({ eventId, event, runId, data })}\n\n`
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

describe('useAiAgentRun 创建阶段的真实 transport 取消', () => {
  it('停止后不关闭 reader，实际读取 run.created 后 DELETE，再等待真实取消终态', async () => {
    const encoder = new TextEncoder()
    let streamController!: ReadableStreamDefaultController<Uint8Array>
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        streamController = controller
      }
    })
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(stream, {
      status: 200,
      headers: { 'Content-Type': 'text/event-stream' }
    })))
    requestMocks.delete.mockResolvedValue({ runId: 'run-real', accepted: true, status: 'CANCELLING' })

    const run = useAiAgentRun()
    const transport = run.startRun({ prompt: '统计订单' })
    await Promise.resolve()

    await run.cancelRun()
    expect(transport.signal.aborted).toBe(false)
    expect(run.status.value).toBe('cancelling')
    expect(requestMocks.delete).not.toHaveBeenCalled()

    streamController.enqueue(encoder.encode(eventFrame(1, 'run.created', 'run-real', { maxTurns: 8 })))
    await vi.waitFor(() => {
      expect(requestMocks.delete).toHaveBeenCalledWith('/ai/agent/runs/run-real')
    })
    expect(transport.signal.aborted).toBe(false)
    expect(run.runId.value).toBe('run-real')
    expect(run.status.value).toBe('cancelling')

    streamController.enqueue(encoder.encode(eventFrame(2, 'run.cancelled', 'run-real', {
      status: 'CANCELLED',
      errorCode: 'RUN_CANCELLED'
    })))
    streamController.close()

    await vi.waitFor(() => {
      expect(run.status.value).toBe('cancelled')
    })
    expect(run.isRunning.value).toBe(false)
    expect(run.error.value).toBe('')
  })
})
