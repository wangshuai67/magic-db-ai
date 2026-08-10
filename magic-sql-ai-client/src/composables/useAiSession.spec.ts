import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useAiSession } from './useAiSession'

const storage: Record<string, string> = {}

vi.mock('../utils/storage', () => ({
  storageGetString: (key: string) => storage[key] || '',
  storageSetString: (key: string, value: string) => { storage[key] = value; return true },
  storageSet: (key: string, value: any) => { storage[key] = JSON.stringify(value); return true },
  storageRemove: (key: string) => { delete storage[key] }
}))

describe('useAiSession', () => {
  beforeEach(() => {
    Object.keys(storage).forEach(k => delete storage[k])
  })

  it('starts with empty sessions', () => {
    const { sessions, messages } = useAiSession('test-key')
    expect(sessions.value).toEqual([])
    expect(messages.value).toEqual([])
  })

  it('newSession creates and selects a session', () => {
    const { newSession, sessions, currentSessionId, messages } = useAiSession('test-key')
    const ctx = { connectionId: 1, connectionName: 'SQLite' }
    const s = newSession(ctx)
    expect(sessions.value).toHaveLength(1)
    expect(currentSessionId.value).toBe(s.id)
    expect(messages.value).toEqual([])
    expect(s.context).toEqual(ctx)
  })

  it('deleteSession removes session and clears current', () => {
    const { newSession, deleteSession, sessions, currentSessionId } = useAiSession('test-key')
    const s = newSession()
    deleteSession(s.id)
    expect(sessions.value).toHaveLength(0)
    expect(currentSessionId.value).toBeNull()
  })

  it('deriveSessionTitle uses first user message', () => {
    const { newSession, messages, syncCurrentSession, sessions } = useAiSession('test-key')
    newSession()
    messages.value = [{ role: 'user', text: 'Hello world this is my long message', ts: Date.now() }]
    syncCurrentSession()
    expect(sessions.value[0].title).toBe('Hello world this is my…')
  })

  it('空消息同步不锁死标题，首条用户消息到达后自动提取', () => {
    const { newSession, messages, syncCurrentSession, sessions } = useAiSession('test-key')
    newSession()
    // 问数页点"新会话"后清空轮次会触发一次空同步，不能把兜底文案写进 title
    messages.value = []
    syncCurrentSession()
    expect(sessions.value[0].title).toBe('')

    messages.value = [{ role: 'user', text: '各地区销售额趋势', ts: 1 }]
    syncCurrentSession()
    expect(sessions.value[0].title).toBe('各地区销售额趋势')
  })

  it('老数据标题停留在"未命名会话"时加载即重新从首条用户消息提取', () => {
    storage['test-key'] = JSON.stringify([{
      id: 'sess-legacy',
      title: '未命名会话',
      createdAt: 1,
      updatedAt: 1,
      messages: [{ role: 'user', text: '统计订单金额', ts: 1 }]
    }])
    storage['test-key.current'] = 'sess-legacy'

    const { sessions } = useAiSession('test-key')
    expect(sessions.value[0].title).toBe('统计订单金额')
  })

  it('重挂载后发送前自动恢复当前消息，首次同步不覆盖历史', () => {
    const current = useAiSession('test-key')
    const created = current.newSession()
    current.messages.value = [{ role: 'user', text: '历史问题', ts: 1 }]
    current.syncCurrentSession()

    const restored = useAiSession('test-key')

    expect(restored.currentSessionId.value).toBe(created.id)
    expect(restored.messages.value.map(message => message.text)).toEqual(['历史问题'])

    // 与真实发送链路一致：先 ensure，再追加本轮消息并同步。
    expect(restored.ensureCurrentSession().id).toBe(created.id)
    restored.messages.value.push({ role: 'user', text: '继续追问', ts: 2 })
    restored.syncCurrentSession()

    expect(JSON.parse(storage['test-key'])[0].messages.map((message: any) => message.text))
      .toEqual(['历史问题', '继续追问'])
  })

  it('ensureCurrentSession 在当前会话引用变化时先恢复对应历史', () => {
    const ai = useAiSession('test-key')
    const first = ai.newSession()
    ai.messages.value = [{ role: 'user', text: '第一会话历史', ts: 1 }]
    ai.syncCurrentSession()

    ai.newSession()
    ai.messages.value = [{ role: 'user', text: '第二会话历史', ts: 2 }]
    ai.syncCurrentSession()

    ai.currentSessionId.value = first.id
    expect(ai.ensureCurrentSession().id).toBe(first.id)
    expect(ai.messages.value.map(message => message.text)).toEqual(['第一会话历史'])
  })

  it('persists and restores response alongside legacy text and sql', () => {
    const current = useAiSession('test-key')
    current.newSession()
    current.messages.value = [{
      role: 'ai',
      text: 'legacy answer',
      sql: 'select 1',
      ts: 1,
      response: {
        version: 1,
        role: 'ai',
        intent: 'compose-sql',
        executionPolicy: { mode: 'read-only' },
        blocks: [
          { type: 'narrative', markdown: 'structured answer' },
          { type: 'sql', sql: 'select 1' }
        ]
      }
    }]
    current.syncCurrentSession()

    const stored = JSON.parse(storage['test-key'])[0].messages[0]
    expect(stored).toMatchObject({
      role: 'ai',
      text: 'legacy answer',
      sql: 'select 1',
      response: { version: 1, role: 'ai', intent: 'compose-sql' }
    })

    const restored = useAiSession('test-key')
    expect(restored.messages.value[0].response?.blocks).toEqual([
      { type: 'narrative', markdown: 'structured answer' },
      { type: 'sql', sql: 'select 1' }
    ])
  })

  it('问数负载 askTurns 随消息持久化并可恢复', () => {
    const current = useAiSession('test-key')
    current.newSession()
    current.messages.value = [{
      role: 'user',
      text: '销售额趋势',
      ts: 1,
      askTurns: [{
        id: 'turn-1',
        question: '销售额趋势',
        sql: 'SELECT day, sum(amount) FROM orders GROUP BY day',
        answer: '上升',
        followUps: ['只看最近 7 天'],
        chartMode: 'line',
        status: 'done',
        createdAt: 1700000000000
      }]
    }]
    current.syncCurrentSession()

    const stored = JSON.parse(storage['test-key'])[0].messages[0]
    expect(stored.askTurns).toHaveLength(1)
    expect(stored.askTurns[0]).toMatchObject({ id: 'turn-1', chartMode: 'line', status: 'done' })

    const restored = useAiSession('test-key')
    expect(restored.messages.value[0].askTurns?.[0]).toMatchObject({
      id: 'turn-1',
      question: '销售额趋势',
      followUps: ['只看最近 7 天']
    })
  })
})
