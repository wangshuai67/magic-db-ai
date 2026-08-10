import { beforeEach, describe, expect, it, vi } from 'vitest'
import { applyAgentEvent, createRunState } from '../../lib/ai/aiEvents'
import { agentEventToArtifactSnapshot, agentEventToStep } from '../../lib/ai/aiToolPresentation'
import { useAiAgentRun } from '../../composables/useAiAgentRun'
import type { AiAgentEventEnvelope } from '../../lib/ai/aiAgentTypes'

const apiMocks = vi.hoisted(() => ({
  agentRunStream: vi.fn(),
  cancelAgentRun: vi.fn()
}))

vi.mock('../../api/ai', () => ({
  agentRunStream: apiMocks.agentRunStream,
  cancelAgentRun: apiMocks.cancelAgentRun
}))

function artifactEnvelope(
  eventId: number,
  artifactType: string,
  artifact: Record<string, unknown>,
  overrides: Partial<AiAgentEventEnvelope> = {}
): AiAgentEventEnvelope {
  return {
    eventId,
    event: 'artifact.completed',
    runId: 'run-1',
    turn: 1,
    data: {
      toolCallId: `call-${eventId}`,
      toolName: 'sql.execute_select',
      artifactType,
      artifact,
      truncated: artifact.truncated === true
    },
    ...overrides
  }
}

describe('artifact.completed 归约', () => {
  it('乱序抵达后按 eventId 生成快照，重复事件不重复写入', () => {
    const state = createRunState('run-1')
    const query = artifactEnvelope(3, 'query_result', {
      type: 'query_result',
      columns: ['id'],
      rows: [{ id: 1 }],
      rowCount: 1,
      truncated: false
    })
    const tables = artifactEnvelope(2, 'table_list', {
      type: 'table_list',
      tables: ['orders'],
      count: 1,
      truncated: false
    })

    expect(applyAgentEvent(state, query)).toBe(false)
    expect(applyAgentEvent(state, tables)).toBe(false)
    expect(
      applyAgentEvent(state, {
        eventId: 1,
        event: 'run.started',
        runId: 'run-1',
        data: { maxTurns: 8 }
      })
    ).toBe(true)

    expect(state.artifacts.map((item) => item.eventId)).toEqual([2, 3])
    expect(state.artifacts.map((item) => item.artifactType)).toEqual(['table_list', 'query_result'])
    expect(state.artifacts[1].artifact.rows).toEqual([{ id: 1 }])
    expect(applyAgentEvent(state, query)).toBe(false)
    expect(state.artifacts).toHaveLength(2)
    expect(state.steps).toHaveLength(0)
  })

  it('保留未知 artifact 类型，坏载荷与未知事件不阻塞后续事件', () => {
    const state = createRunState('run-1')
    expect(
      applyAgentEvent(state, {
        eventId: 1,
        event: 'backend.future.event',
        runId: 'run-1',
        data: { version: 2 }
      })
    ).toBe(true)
    expect(
      applyAgentEvent(state, artifactEnvelope(2, 'future_chart', {
        type: 'future_chart',
        series: [1, 2, 3],
        truncated: false
      }))
    ).toBe(true)
    expect(
      applyAgentEvent(state, {
        eventId: 3,
        event: 'artifact.completed',
        runId: 'run-1',
        data: { artifactType: 'broken', artifact: null }
      })
    ).toBe(true)
    expect(
      applyAgentEvent(state, {
        eventId: 4,
        event: 'message.completed',
        runId: 'run-1',
        data: { content: '继续工作' }
      })
    ).toBe(true)

    expect(state.artifacts).toHaveLength(1)
    expect(state.artifacts[0].artifactType).toBe('future_chart')
    expect(state.artifacts[0].artifact.series).toEqual([1, 2, 3])
    expect(state.assistantText).toBe('继续工作')
  })

  it('终态不可逆，终止后的 artifact 不污染快照', () => {
    const state = createRunState('run-1')
    applyAgentEvent(state, {
      eventId: 1,
      event: 'run.completed',
      runId: 'run-1',
      data: { status: 'COMPLETED' }
    })

    expect(
      applyAgentEvent(state, artifactEnvelope(2, 'table_list', {
        type: 'table_list',
        tables: ['late_table'],
        count: 1,
        truncated: false
      }))
    ).toBe(false)
    expect(state.status).toBe('completed')
    expect(state.artifacts).toHaveLength(0)
  })

  it('快照复制 artifact 根对象，且绝不映射到步骤摘要', () => {
    const source = {
      type: 'explain_plan',
      nodes: [{ operation: 'Table scan' }],
      nodeCount: 1,
      truncated: true
    }
    const event = artifactEnvelope(1, 'explain_plan', source)
    const snapshot = agentEventToArtifactSnapshot(event)

    expect(snapshot).not.toBeNull()
    expect(snapshot?.truncated).toBe(true)
    expect(snapshot?.key).toBe('artifact-run-1-1')
    expect(agentEventToStep(event, 1)).toBeNull()
    source.type = 'mutated'
    expect(snapshot?.artifact.type).toBe('explain_plan')
  })
})

describe('useAiAgentRun artifact 暴露边界', () => {
  beforeEach(() => {
    localStorage.clear()
    apiMocks.agentRunStream.mockReset()
    apiMocks.cancelAgentRun.mockReset()
  })

  it('只在运行时 artifacts 保留大载荷，事件历史剔除载荷且 reset 后释放', () => {
    let onEvent: ((event: AiAgentEventEnvelope) => void) | undefined
    apiMocks.agentRunStream.mockImplementation((_request, callbacks) => {
      onEvent = callbacks.onEvent
      return new AbortController()
    })

    const run = useAiAgentRun()
    run.startRun({ prompt: '查询数据' })
    const marker = 'large-result-marker'
    const rows = Array.from({ length: 200 }, (_, id) => ({ id, value: marker.repeat(20) }))
    onEvent?.(
      artifactEnvelope(1, 'query_result', {
        type: 'query_result',
        columns: ['id', 'value'],
        rows,
        rowCount: rows.length,
        truncated: false
      })
    )

    expect(run.artifacts.value).toHaveLength(1)
    expect(run.artifacts.value[0].artifact.rows).toHaveLength(200)
    expect(run.steps.value).toHaveLength(0)
    expect(run.events.value).toHaveLength(1)
    expect(run.events.value[0].data).not.toHaveProperty('artifact')
    expect(JSON.stringify(run.events.value)).not.toContain(marker)
    expect(localStorage.length).toBe(0)

    run.resetRun()
    expect(run.artifacts.value).toHaveLength(0)
  })
})
