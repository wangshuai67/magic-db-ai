import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { useAiSession, type ChatMessage } from '../../composables/useAiSession'
import {
  getInlineCompletions,
  inlineCompletionEnabled,
  isInlineCompletionEnabled,
  registerAiInlineCompletionProvider,
  setInlineCompletionEnabled
} from '../../composables/useAiInlineCompletion'
import { inlineComplete } from '../../api/ai'
import type { AiContextSnapshot } from '../../types/ai-context'

const apiMocks = vi.hoisted(() => ({
  inlineCompleteMock: vi.fn()
}))

vi.mock('../../api/ai', () => ({
  inlineComplete: apiMocks.inlineCompleteMock
}))

const inlineCompleteMock = vi.mocked(inlineComplete)

const context: AiContextSnapshot = {
  dataSourceId: 1,
  databaseName: 'demo',
  dbType: 'MYSQL',
  editorSql: 'select * from users',
  schemaContext: 'users(id,name)',
  columns: Array.from({ length: 25 }, (_, index) => ({ name: `col_${index}` })),
  sampleRows: Array.from({ length: 8 }, (_, index) => ({ id: index })),
  summary: 'summary'
}

beforeEach(() => {
  vi.useFakeTimers()
  localStorage.clear()
  inlineCompleteMock.mockReset()
  setInlineCompletionEnabled(true)
})

afterEach(() => {
  setInlineCompletionEnabled(false)
  vi.useRealTimers()
  localStorage.clear()
})

async function flushDebouncedCompletion() {
  await vi.advanceTimersByTimeAsync(301)
  await Promise.resolve()
  await nextTick()
}

describe('useAiSession', () => {
  it('creates, switches, syncs, and persists workbench AI sessions', () => {
    const ai = useAiSession('test.ai.sessions')

    const first = ai.newSession({
      connectionId: 1,
      connectionName: 'local',
      database: 'demo',
      dbType: 'MYSQL'
    })

    ai.messages.value = [
      { role: 'user', text: 'Explain this query', ts: Date.now() },
      { role: 'ai', text: 'It reads users', sql: 'select * from users', pending: true, ts: Date.now() }
    ]
    // pending is set on messages ref before sync
    expect(ai.messages.value[1].pending).toBe(true)
    ai.syncCurrentSession()

    const second = ai.newSession({ database: 'analytics' })
    ai.messages.value = [{ role: 'user', text: 'Generate report SQL', ts: Date.now() }]
    ai.syncCurrentSession()

    ai.loadSession(first.id)
    ai.updateSessionContext({ schemaName: 'public', tableName: 'users' })

    expect(ai.currentSessionId.value).toBe(first.id)
    expect(ai.messages.value).toHaveLength(2)
    // After loadSession, pending is stripped (syncCurrentSession maps pending→false in storage; loadSession reloads from storage copies)
    expect(ai.messages.value[1].pending).toBe(false)

    const stored = JSON.parse(localStorage.getItem('test.ai.sessions') || '[]')
    const storedFirst = stored.find((session: any) => session.id === first.id)
    expect(stored).toHaveLength(2)
    expect(storedFirst.title).toBe('Explain this query')
    expect(storedFirst.messages[1].pending).toBe(false)
    expect(storedFirst.context).toEqual(expect.objectContaining({
      database: 'demo',
      schemaName: 'public',
      tableName: 'users'
    }))
    expect(localStorage.getItem('test.ai.sessions.current')).toBe(first.id)

    ai.deleteSession(second.id)
    expect(ai.sessions.value.map(session => session.id)).toEqual([first.id])
  })

  it('loads existing sessions and exports the selected session JSON', () => {
    const storedMessages: ChatMessage[] = [{ role: 'user', text: 'Stored question', ts: 1000 }]
    localStorage.setItem('persisted.ai.sessions', JSON.stringify([
      {
        id: 'persisted',
        title: 'Stored',
        createdAt: 1000,
        updatedAt: 2000,
        messages: storedMessages
      }
    ]))
    localStorage.setItem('persisted.ai.sessions.current', 'persisted')

    const ai = useAiSession('persisted.ai.sessions')
    ai.loadSession('persisted')

    expect(ai.currentSessionId.value).toBe('persisted')
    // 加载时会补全 id / pending 默认值（老数据迁移），原有字段必须原样保留
    expect(ai.messages.value).toHaveLength(1)
    expect(ai.messages.value[0]).toMatchObject({ role: 'user', text: 'Stored question', ts: 1000 })
    expect(ai.messages.value[0].id).toBeTruthy()
    expect(ai.messages.value[0].pending).toBe(false)
    expect('steps' in ai.messages.value[0]).toBe(false)
    expect(ai.exportSession('persisted')).toContain('"title": "Stored"')
  })
})

describe('useAiInlineCompletion', () => {
  it('requests completion after debounce, trims context, and caches the result', async () => {
    inlineCompleteMock.mockResolvedValue({ completion: ' where active = 1 ' })

    const first = getInlineCompletions(
      1,
      'demo',
      'select * from users',
      ' order by id',
      1,
      20,
      context
    )
    await flushDebouncedCompletion()

    await expect(first).resolves.toEqual([
      {
        insertText: 'where active = 1',
        range: {
          startLineNumber: 1,
          startColumn: 20,
          endLineNumber: 1,
          endColumn: 20
        }
      }
    ])

    expect(inlineCompleteMock).toHaveBeenCalledTimes(1)
    expect(inlineCompleteMock).toHaveBeenCalledWith(
      expect.objectContaining({
        sqlPrefix: 'select * from users',
        sqlSuffix: ' order by id',
        dbType: 'MYSQL',
        dataSourceId: 1,
        databaseName: 'demo',
        schemaContext: 'users(id,name)'
      }),
      expect.any(AbortSignal)
    )

    const cached = await getInlineCompletions(1, 'demo', 'select * from users', ' order by id', 1, 20, context)
    expect(cached[0].insertText).toBe('where active = 1')
    expect(inlineCompleteMock).toHaveBeenCalledTimes(1)

    inlineCompleteMock.mockResolvedValueOnce({ completion: 'limit 10' })
    const suffixChanged = getInlineCompletions(1, 'demo', 'select * from users', '', 1, 20, context)
    await flushDebouncedCompletion()
    await expect(suffixChanged).resolves.toEqual([
      expect.objectContaining({ insertText: 'limit 10' })
    ])
    expect(inlineCompleteMock).toHaveBeenCalledTimes(2)
  })

  it('aborts pending debounce and request work when a newer request supersedes it', async () => {
    const observedSignals: AbortSignal[] = []
    inlineCompleteMock.mockImplementation((params, signal) => {
      if (signal) observedSignals.push(signal)
      if ((params as any).sqlPrefix === 'select 2') {
        return Promise.resolve({ completion: 'second result' })
      }
      return new Promise(resolve => setTimeout(() => resolve({ completion: 'first result' }), 1000))
    })

    const first = getInlineCompletions(1, 'demo', 'select 1', '', 1, 9, context)
    await flushDebouncedCompletion()

    const second = getInlineCompletions(1, 'demo', 'select 2', '', 1, 9, context)
    await vi.advanceTimersByTimeAsync(1)

    expect(observedSignals[0].aborted).toBe(true)

    await vi.advanceTimersByTimeAsync(300)
    await expect(second).resolves.toEqual([
      expect.objectContaining({ insertText: 'second result' })
    ])

    await vi.advanceTimersByTimeAsync(1000)
    await expect(first).resolves.toEqual([])
  })

  it('cancels queued completions and clears cache when disabled', async () => {
    inlineCompleteMock.mockResolvedValue({ completion: 'join users' })

    getInlineCompletions(1, 'demo', 'select', '', 1, 7, context)
    setInlineCompletionEnabled(false)
    await vi.advanceTimersByTimeAsync(500)

    expect(inlineCompletionEnabled.value).toBe(false)
    expect(isInlineCompletionEnabled()).toBe(false)
    expect(inlineCompleteMock).not.toHaveBeenCalled()

    const disabledResult = await getInlineCompletions(1, 'demo', 'select', '', 1, 7, context)
    expect(disabledResult).toEqual([])
  })

  it('registers a Monaco SQL provider and respects cancellation tokens', async () => {
    inlineCompleteMock.mockResolvedValue({ completion: 'from users' })
    const providerRef: { current?: any } = {}
    const monaco = {
      Range: class {
        startLineNumber: number
        startColumn: number
        endLineNumber: number
        endColumn: number
        constructor(sl: number, sc: number, el: number, ec: number) {
          this.startLineNumber = sl
          this.startColumn = sc
          this.endLineNumber = el
          this.endColumn = ec
        }
      },
      languages: {
        registerInlineCompletionsProvider: vi.fn((_language, provider) => {
          providerRef.current = provider
          return { dispose: vi.fn() }
        })
      }
    } as any

    const disposable = registerAiInlineCompletionProvider(monaco, () => ({
      connectionId: 1,
      database: 'demo',
      context
    }))

    expect(monaco.languages.registerInlineCompletionsProvider).toHaveBeenCalledWith('sql', expect.any(Object))
    expect(disposable).toEqual(expect.objectContaining({ dispose: expect.any(Function) }))

    const model = {
      getLanguageId: () => 'sql',
      getValue: () => 'select ',
      getOffsetAt: () => 7
    }
    const active = providerRef.current.provideInlineCompletions(
      model,
      { lineNumber: 1, column: 8 },
      {},
      { isCancellationRequested: false }
    )
    await flushDebouncedCompletion()
    await expect(active).resolves.toEqual({
      items: [
        {
          insertText: 'from users',
          range: {
            startLineNumber: 1,
            startColumn: 8,
            endLineNumber: 1,
            endColumn: 8
          }
        }
      ]
    })

    inlineCompleteMock.mockResolvedValueOnce({ completion: 'ignored' })
    const cancelled = providerRef.current.provideInlineCompletions(
      model,
      { lineNumber: 1, column: 8 },
      {},
      { isCancellationRequested: true }
    )
    await flushDebouncedCompletion()
    await expect(cancelled).resolves.toEqual({ items: [] })
  })
})
