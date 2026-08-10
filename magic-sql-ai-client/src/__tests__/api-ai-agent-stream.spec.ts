import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AiAgentEventEnvelope } from '../lib/ai/aiAgentTypes'

vi.mock('../utils/request', () => ({
  default: {
    get: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
    delete: vi.fn()
  }
}))

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('agentRunStream SSE 容错', () => {
  it('坏 JSON 帧通过 SSE id 报告缺口，且后续事件与 close 继续到达', async () => {
    const encoder = new TextEncoder()
    const payload = [
      'id: 1\nevent: run.started\ndata: {"eventId":1,"event":"run.started","runId":"run-1","data":{}}\n\n',
      'id: 2\nevent: turn.started\ndata: {broken json\n\n',
      'id: 3\nevent: run.completed\ndata: {"eventId":3,"event":"run.completed","runId":"run-1","data":{"status":"COMPLETED"}}\n\n'
    ].join('')
    const reader = {
      read: vi.fn()
        .mockResolvedValueOnce({ done: false, value: encoder.encode(payload) })
        .mockResolvedValueOnce({ done: true, value: undefined }),
      cancel: vi.fn().mockResolvedValue(undefined)
    }
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      body: { getReader: () => reader },
      text: vi.fn().mockResolvedValue('')
    }))

    const { agentRunStream } = await import('../api/ai')
    const events: AiAgentEventEnvelope[] = []
    const invalidIds: number[] = []
    let resolveClosed!: () => void
    const closed = new Promise<void>((resolve) => { resolveClosed = resolve })

    agentRunStream({ prompt: 'x' }, {
      onEvent: (event) => events.push(event),
      onInvalidEvent: (eventId) => invalidIds.push(eventId),
      onError: vi.fn(),
      onClose: resolveClosed
    })
    await closed

    expect(events.map((event) => event.eventId)).toEqual([1, 3])
    expect(invalidIds).toEqual([2])
    expect(reader.cancel).toHaveBeenCalledTimes(1)
  })
})
