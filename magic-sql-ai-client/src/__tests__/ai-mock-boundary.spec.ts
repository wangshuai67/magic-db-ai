import { describe, expect, it, vi } from 'vitest'

vi.mock('../../e2e/fixtures/authenticated.fixture', () => ({
  test: { extend: vi.fn() },
  expect,
}))

import { isAiRequest, rejectUnmockedAiRequest } from '../../e2e/fixtures/ai-mock.fixture'

describe('AI mock provider boundary', () => {
  it.each([
    '/api/ai/generate-sql', '/api/ai/design-table/stream', '/api/ai/agent/runs', '/api/ai/future-endpoint?mode=new',
  ])('blocks provider-capable route %s including newly added endpoints', path => {
    expect(isAiRequest(`http://127.0.0.1:3016${path}`)).toBe(true)
  })

  it.each(['/api/sql/execute/select', '/api/metadata/tables', '/api/ai-other'])('leaves database routes real: %s', path => {
    expect(isAiRequest(new URL(`http://127.0.0.1:3016${path}`))).toBe(false)
  })

  it('fulfills unexpected AI traffic locally, records failure, and never forwards request data', async () => {
    const fulfill = vi.fn().mockResolvedValue(undefined)
    const request = vi.fn().mockReturnValue({ method: () => 'POST', url: () => 'http://127.0.0.1:3016/api/ai/new-action?secret=not-for-logs' })
    const unmatched: string[] = []
    await rejectUnmockedAiRequest({ request, fulfill }, unmatched)
    expect(unmatched).toEqual(['POST /api/ai/new-action'])
    expect(fulfill).toHaveBeenCalledExactlyOnceWith({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ code: 500, message: 'Unmocked AI request blocked: POST /api/ai/new-action', data: null }),
    })
  })
})
