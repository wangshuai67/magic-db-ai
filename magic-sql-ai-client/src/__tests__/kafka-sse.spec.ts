import { beforeEach, describe, expect, it, vi } from 'vitest'
import { buildSseUrl } from '../utils/sse'

// Stub EventSource since happy-dom does not implement it
class EventSourceStub {
  static instances: EventSourceStub[] = []
  url: string
  constructor(url: string) {
    this.url = url
    EventSourceStub.instances.push(this)
  }
  addEventListener() {}
  close() {}
}

describe('sse utility — buildSseUrl', () => {
  beforeEach(() => {
    EventSourceStub.instances = []
    ;(window as any).happyDOM.setURL('http://localhost:3000/')
  })

  it('default browser env → /api base', () => {
    const url = buildSseUrl('/kafka/consume', { dataSourceId: 1, topicName: 'my-topic' })
    expect(url).toBe('/api/kafka/consume?dataSourceId=1&topicName=my-topic')
  })

  it('?backendPort query param overrides base', () => {
    ;(window as any).happyDOM.setURL('http://localhost:3000/?backendPort=18090')
    const url = buildSseUrl('/kafka/consume', { dataSourceId: 2 })
    expect(url).toBe('http://localhost:18090/api/kafka/consume?dataSourceId=2')
  })

  it('Electron file: protocol → localhost:18080', () => {
    ;(window as any).happyDOM.setURL('file:///C:/test/app/index.html')
    const url = buildSseUrl('/kafka/consume', { dataSourceId: 3, topicName: 'events' })
    expect(url).toBe('http://localhost:18080/api/kafka/consume?dataSourceId=3&topicName=events')
  })

  it('Electron with backendPort → port wins over default 18080', () => {
    ;(window as any).happyDOM.setURL('file:///C:/test/app/index.html?backendPort=19452')
    const url = buildSseUrl('/kafka/consume', { dataSourceId: 4 })
    expect(url).toBe('http://localhost:19452/api/kafka/consume?dataSourceId=4')
  })

  it('filters out undefined params', () => {
    const url = buildSseUrl('/kafka/consume', {
      dataSourceId: 1,
      topicName: 'test',
      partition: undefined,
      limit: undefined
    })
    expect(url).toBe('/api/kafka/consume?dataSourceId=1&topicName=test')
  })

  it('encodes special characters in param values', () => {
    const url = buildSseUrl('/kafka/consume', { topicName: 'my topic & more', dataSourceId: 5 })
    expect(url).toContain('topicName=my%20topic%20%26%20more')
  })

  it('path without leading slash is handled', () => {
    const url = buildSseUrl('kafka/consume', { dataSourceId: 1 })
    expect(url).toBe('/api/kafka/consume?dataSourceId=1')
  })

  it('no params → no query string appended', () => {
    const url = buildSseUrl('/kafka/consume', {})
    expect(url).toBe('/api/kafka/consume')
  })
})

describe('sse utility — createSse', () => {
  beforeEach(() => {
    ;(window as any).happyDOM.setURL('http://localhost:3000/')
    vi.stubGlobal('EventSource', EventSourceStub)
  })

  it('returns an EventSource pointed at the resolved URL', async () => {
    const { createSse } = await import('../utils/sse')
    const es = createSse('/kafka/consume', { dataSourceId: 1, topicName: 'test' })
    expect(es).toBeInstanceOf(EventSourceStub)
    expect((es as unknown as EventSourceStub).url).toBe(
      '/api/kafka/consume?dataSourceId=1&topicName=test'
    )
  })
})
