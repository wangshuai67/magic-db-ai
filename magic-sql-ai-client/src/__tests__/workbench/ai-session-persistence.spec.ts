import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAiSession, type AiSession, type ChatMessage } from '../../composables/useAiSession'
import type { AiAgentStepItem } from '../../lib/ai/aiAgentTypes'

const KEY = 'ai.sessions.persistence.spec'

function step(over: Partial<AiAgentStepItem> = {}): AiAgentStepItem {
  return {
    key: 'tool-1',
    label: '执行查询',
    status: 'success',
    tone: 'success',
    toolName: 'sql.execute_select',
    argsSummary: 'sql=select 1',
    resultSummary: '1 行',
    seq: 1,
    ...over
  }
}

function session(id: string, updatedAt: number, messages: ChatMessage[] = []): AiSession {
  return { id, title: id, createdAt: updatedAt, updatedAt, messages }
}

function readStored(): AiSession[] {
  return JSON.parse(localStorage.getItem(KEY) ?? '[]')
}

beforeEach(() => {
  localStorage.clear()
})

afterEach(() => {
  vi.restoreAllMocks()
  localStorage.clear()
})

describe('useAiSession 持久化容量与降级', () => {
  it('会话数超 30 时按更新时间裁剪，只保留最近 30 个', () => {
    const s = useAiSession(KEY)
    for (let i = 1; i <= 31; i++) {
      s.sessions.value.push(session(`sess-${i}`, i * 1000))
    }
    // 触发 persistSessions：往当前会话写一条消息并同步
    s.messages.value = [{ role: 'user', text: '触发落盘', ts: Date.now() }]
    s.syncCurrentSession()

    const stored = readStored()
    expect(stored).toHaveLength(30)
    const ids = stored.map(x => x.id)
    // updatedAt 最小的 sess-1 / sess-2 必须被淘汰（sync 新建会话占掉一个名额）
    expect(ids).not.toContain('sess-1')
    expect(ids).not.toContain('sess-2')
    // 最新更新的会话必须排最前
    expect(stored[0].updatedAt).toBe(Math.max(...stored.map(x => x.updatedAt)))
  })

  it('单会话消息超 100 条时保留尾部 100 条', () => {
    const s = useAiSession(KEY)
    s.newSession()
    s.messages.value = Array.from({ length: 120 }, (_, i) => ({
      role: 'user' as const,
      text: `m${i + 1}`,
      ts: i + 1
    }))
    s.syncCurrentSession()

    const stored = readStored()
    const msgs = stored[0].messages
    expect(msgs).toHaveLength(100)
    // 头部最老的 20 条被裁掉，尾部原样保留
    expect(msgs[0].text).toBe('m21')
    expect(msgs[99].text).toBe('m120')
  })

  it('消息 text 超 8000 字符落盘被截断', () => {
    const s = useAiSession(KEY)
    s.newSession()
    const huge = 't'.repeat(9000)
    s.messages.value = [{ role: 'ai', text: huge, ts: 1 }]
    s.syncCurrentSession()

    const raw = localStorage.getItem(KEY) ?? ''
    expect(raw).not.toContain(huge)
    const stored = readStored()[0].messages[0]
    expect(stored.text.length).toBe(8001) // 8000 + 省略号
    expect(stored.text.endsWith('…')).toBe(true)
  })

  it('超大 sql 字段落盘同样被截断，不原样写入 localStorage', () => {
    const s = useAiSession(KEY)
    s.newSession()
    const hugeSql = `select ${'x,'.repeat(6000)} 1 from big_table`
    s.messages.value = [{ role: 'ai', text: '答', sql: hugeSql, ts: 1 }]
    s.syncCurrentSession()

    const raw = localStorage.getItem(KEY) ?? ''
    expect(raw).not.toContain(hugeSql)
    const stored = readStored()[0].messages[0]
    // sql 是可选字段，先断言存在再取长度，避免 TS18048
    expect(typeof stored.sql).toBe('string')
    const storedSql = stored.sql ?? ''
    expect(storedSql.length).toBe(8001)
    expect(storedSql.endsWith('…')).toBe(true)
  })

  it('普通消息落盘 JSON 不含 steps 键', () => {
    const s = useAiSession(KEY)
    s.newSession()
    s.messages.value = [
      { role: 'user', text: '普通提问', ts: 1 },
      { role: 'ai', text: '普通回答', sql: 'select 1', ts: 2 }
    ]
    s.syncCurrentSession()

    const stored = readStored()[0].messages
    expect(stored).toHaveLength(2)
    for (const m of stored) {
      expect('steps' in m).toBe(false)
    }
  })

  it('localStorage.setItem 抛 QuotaExceededError 时减半重试，不抛错且 UI 可继续用', () => {
    const s = useAiSession(KEY)
    for (let i = 1; i <= 20; i++) {
      s.sessions.value.push(session(`sess-${i}`, i * 1000, [
        { role: 'user', text: 'q', ts: 1 }
      ]))
    }

    const setSpy = vi
      .spyOn(localStorage, 'setItem')
      .mockImplementation(() => {
        throw new DOMException('quota', 'QuotaExceededError')
      })

    s.currentSessionId.value = 'sess-20'
    s.messages.value = [{ role: 'user', text: '写不进去也不能炸', ts: Date.now() }]
    expect(() => s.syncCurrentSession()).not.toThrow()
    // 降级路径把会话砍半（30/2 = 15），保留最近更新的
    expect(s.sessions.value).toHaveLength(15)
    expect(s.sessions.value[0].id).toBe('sess-20')

    // 恢复 localStorage 后同一实例必须能立刻正常落盘（UI 可用）
    setSpy.mockRestore()
    s.messages.value = [{ role: 'user', text: '恢复后再写', ts: Date.now() }]
    expect(() => s.syncCurrentSession()).not.toThrow()
    const stored = readStored()
    expect(stored.length).toBeGreaterThan(0)
    expect(stored[0].messages.some(m => m.text === '恢复后再写')).toBe(true)
  })

  it('localStorage.getItem 本身抛错时恢复为空会话且不崩溃', () => {
    localStorage.setItem(KEY, JSON.stringify([session('sess-x', 1)]))
    const getSpy = vi.spyOn(localStorage, 'getItem').mockImplementation(() => {
      throw new Error('storage broken')
    })

    let s: ReturnType<typeof useAiSession> | undefined
    expect(() => {
      s = useAiSession(KEY)
    }).not.toThrow()
    expect(s!.sessions.value).toEqual([])
    expect(s!.currentSessionId.value).toBeNull()

    // 存储恢复后新实例能读到原有数据
    getSpy.mockRestore()
    const recovered = useAiSession(KEY)
    expect(recovered.sessions.value.map(x => x.id)).toEqual(['sess-x'])
  })

  it('用户文本、SQL、响应块、步骤摘要和结果行中的真实敏感值均不落盘', () => {
    const s = useAiSession(KEY)
    s.newSession({
      connectionId: 1,
      connectionName: 'prod',
      database: 'demo',
      dbType: 'MYSQL'
    })
    s.messages.value = [
      {
        role: 'user',
        text: 'password=RealPass123 token=tok-secret Authorization: Bearer eyJ-user-token sk-1234567890abcdef jdbc:mysql://alice:JdbcPass@db/prod',
        ts: 1
      },
      {
        role: 'ai',
        text: 'apiKey=AiTextSecret',
        sql: 'select id from users -- password=SqlPass456',
        ts: 2,
        runId: 'run-sec',
        status: 'completed',
        steps: [step({
          argsSummary: 'token=StepArgsSecret',
          resultSummary: 'Authorization: Bearer StepResultToken',
          errorMessage: 'pwd=StepErrorSecret'
        })],
        response: {
          version: 1,
          role: 'ai',
          intent: 'analyze-result',
          executionPolicy: { mode: 'read-only' },
          blocks: [
            { type: 'narrative', markdown: 'Bearer NarrativeSecretToken' },
            { type: 'sql', sql: 'select 1 -- secret=ResponseSqlSecret' },
            { type: 'diagnosis', summary: 'password=DiagnosisSecret', cause: 'token=DiagnosisCauseSecret' },
            {
              type: 'result',
              columns: [{ key: 'password', label: 'password' }],
              rows: [{ password: 'RowSecretMustNeverPersist' }],
              rowCount: 1,
              elapsedMs: 8,
              summary: 'api_key=ResultSummarySecret'
            }
          ]
        }
      }
    ]
    s.syncCurrentSession()

    const raw = localStorage.getItem(KEY) ?? ''
    for (const secret of [
      'RealPass123', 'tok-secret', 'eyJ-user-token', '1234567890abcdef', 'JdbcPass',
      'AiTextSecret', 'SqlPass456', 'StepArgsSecret', 'StepResultToken', 'StepErrorSecret',
      'NarrativeSecretToken', 'ResponseSqlSecret', 'DiagnosisSecret', 'DiagnosisCauseSecret',
      'RowSecretMustNeverPersist', 'ResultSummarySecret'
    ]) {
      expect(raw).not.toContain(secret)
    }
    expect(raw).toContain('***')
    expect(raw).toContain('jdbc:***')
    const resultBlock = readStored()[0].messages[1].response?.blocks[3]
    expect(resultBlock).toMatchObject({
      type: 'result',
      columns: [{ key: 'password', label: 'password' }],
      rows: [],
      rowCount: 1,
      elapsedMs: 8,
      truncated: true
    })
  })

  it('模拟刷新：重新初始化后可恢复 steps 摘要与 runId', () => {
    const s = useAiSession(KEY)
    const a = s.newSession()
    s.messages.value = [
      { role: 'user', text: '有哪些表', ts: 1 },
      {
        role: 'ai',
        text: '共 3 张表',
        ts: 2,
        runId: 'run-refresh',
        status: 'completed',
        steps: [
          step({ key: 'k-1', toolName: 'metadata.tables', resultSummary: '3 张表' }),
          step({ key: 'k-2', toolName: 'sql.execute_select', resultSummary: 'r'.repeat(1000) })
        ]
      }
    ]
    s.syncCurrentSession()

    // 模拟刷新：全新实例应直接恢复当前消息，无需 UI 手工调用 loadSession
    const restored = useAiSession(KEY)
    expect(restored.currentSessionId.value).toBe(a.id)
    expect(restored.messages.value).toHaveLength(2)
    const ai = restored.messages.value[1]
    expect(ai.runId).toBe('run-refresh')
    expect(ai.status).toBe('completed')
    expect(ai.steps).toHaveLength(2)
    expect(ai.steps?.[0].resultSummary).toBe('3 张表')
    // 超长摘要落盘前已被截到 400 + 省略号，恢复后仍是截断形态
    expect(ai.steps?.[1].resultSummary?.length).toBe(401)
  })

  it('旧 text/sql 会话可恢复且不会被强制迁移为 response', () => {
    localStorage.setItem(KEY, JSON.stringify([
      session('legacy', 1, [{ role: 'ai', text: '旧回答', sql: 'select 1', ts: 1 }])
    ]))

    const restored = useAiSession(KEY)
    restored.loadSession('legacy')

    expect(restored.messages.value[0]).toMatchObject({
      role: 'ai',
      text: '旧回答',
      sql: 'select 1',
      pending: false
    })
    expect('response' in restored.messages.value[0]).toBe(false)
  })

  it('response 与旧字段双写落盘，刷新后保留 helper 裁剪后的结构化内容', () => {
    const s = useAiSession(KEY)
    const created = s.newSession()
    const huge = 'n'.repeat(9000)
    s.messages.value = [{
      role: 'ai',
      text: '兼容回答',
      sql: 'select 1',
      ts: 1,
      response: {
        version: 1,
        role: 'ai',
        intent: 'analyze-result',
        executionPolicy: { mode: 'read-only' },
        blocks: [
          { type: 'narrative', markdown: huge },
          {
            type: 'result',
            columns: [{ key: 'id', label: '订单 ID', dataType: 'number' }],
            rows: Array.from({ length: 25 }, (_, id) => ({ id, secret: 'ResultRowSecret' })),
            rowCount: 25,
            elapsedMs: 12,
            summary: '共 25 行'
          }
        ]
      }
    }]
    s.syncCurrentSession()

    const stored = readStored()[0].messages[0]
    expect(stored).toMatchObject({ role: 'ai', text: '兼容回答', sql: 'select 1' })
    expect(stored.response?.role).toBe('ai')
    expect(stored.response?.blocks[0]).toMatchObject({ type: 'narrative' })
    expect((stored.response?.blocks[0] as { markdown: string }).markdown.length).toBe(8001)
    expect(stored.response?.blocks[1]).toMatchObject({
      type: 'result',
      columns: [{ key: 'id', label: '订单 ID', dataType: 'number' }],
      rows: [],
      rowCount: 25,
      elapsedMs: 12,
      summary: '共 25 行',
      truncated: true
    })
    expect(localStorage.getItem(KEY)).not.toContain('ResultRowSecret')

    const restored = useAiSession(KEY)
    restored.loadSession(created.id)
    expect(restored.messages.value[0].text).toBe('兼容回答')
    expect(restored.messages.value[0].sql).toBe('select 1')
    expect(restored.messages.value[0].response).toEqual(stored.response)
  })

  it('steps 只落盘摘要白名单并继续收敛运行态', () => {
    const s = useAiSession(KEY)
    s.newSession()
    const rawStep = {
      ...step({ status: 'running', tone: 'active' }),
      data: { rows: [{ secret: 'raw-agent-tool-data' }] },
      artifact: { raw: 'raw-agent-tool-data' },
      rawResult: 'raw-agent-tool-data'
    } as AiAgentStepItem
    s.messages.value = [{
      role: 'ai',
      text: '处理中',
      ts: 1,
      status: 'running',
      steps: [rawStep]
    }]
    s.syncCurrentSession()

    const raw = localStorage.getItem(KEY) ?? ''
    const stored = readStored()[0].messages[0]
    expect(raw).not.toContain('raw-agent-tool-data')
    expect(stored.status).toBe('failed')
    expect(stored.steps).toEqual([{
      key: 'tool-1',
      label: '执行查询',
      status: 'info',
      tone: 'muted',
      toolName: 'sql.execute_select',
      argsSummary: 'sql=select 1',
      resultSummary: '1 行',
      seq: 1
    }])
  })
})
