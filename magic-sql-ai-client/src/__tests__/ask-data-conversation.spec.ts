import { describe, expect, it } from 'vitest'
import {
  appendTurn,
  buildConversationContext,
  CONVERSATION_SQL_MAX_LENGTH,
  createAskTurn,
  deserializeTurns,
  resolveChartMode,
  serializeTurns,
  type AskTurn
} from '../utils/askDataConversation'

function doneTurn(overrides: Partial<AskTurn> = {}): AskTurn {
  return {
    id: overrides.id || `t-${Math.random().toString(36).slice(2, 8)}`,
    question: '问题',
    sql: 'SELECT 1',
    followUps: [],
    status: 'done',
    createdAt: Date.now(),
    ...overrides
  }
}

describe('buildConversationContext', () => {
  it('无已完成轮次时返回空串', () => {
    expect(buildConversationContext([])).toBe('')
    expect(buildConversationContext([doneTurn({ status: 'running' })])).toBe('')
  })

  it('只拼接最近 4 轮已完成 turn，跳过 running/error 与无 SQL 的轮次', () => {
    const turns: AskTurn[] = [
      doneTurn({ question: '第1轮', sql: 'SELECT 1' }),
      doneTurn({ question: '第2轮', sql: 'SELECT 2' }),
      doneTurn({ question: '第3轮', sql: 'SELECT 3' }),
      doneTurn({ question: '第4轮', sql: 'SELECT 4' }),
      doneTurn({ question: '失败轮', status: 'error', sql: 'SELECT x' }),
      doneTurn({ question: '进行轮', status: 'running', sql: 'SELECT y' }),
      doneTurn({ question: '第5轮', sql: 'SELECT 5' })
    ]
    const context = buildConversationContext(turns)
    expect(context.startsWith('前几轮对话:')).toBe(true)
    expect(context).not.toContain('第1轮')
    expect(context).not.toContain('SELECT x')
    expect(context).not.toContain('SELECT y')
    expect(context).toContain('Q1: 第2轮')
    expect(context).toContain('SQL1: SELECT 2')
    expect(context).toContain('Q4: 第5轮')
    expect(context).toContain('SQL4: SELECT 5')
  })

  it('支持自定义轮数上限', () => {
    const turns = [
      doneTurn({ question: 'q1', sql: 'SELECT 1' }),
      doneTurn({ question: 'q2', sql: 'SELECT 2' }),
      doneTurn({ question: 'q3', sql: 'SELECT 3' })
    ]
    const context = buildConversationContext(turns, 2)
    expect(context).not.toContain('q1')
    expect(context).toContain('Q1: q2')
    expect(context).toContain('Q2: q3')
  })

  it('超过 500 字符的 SQL 截断并加省略号', () => {
    const longSql = `SELECT ${'a'.repeat(600)}`
    const context = buildConversationContext([doneTurn({ sql: longSql })])
    expect(context).toContain(`SQL1: SELECT ${'a'.repeat(CONVERSATION_SQL_MAX_LENGTH - 7)}…`)
    expect(context).not.toContain('a'.repeat(600))
  })
})

describe('resolveChartMode', () => {
  it.each([
    ['建议用折线图展示', 'line'],
    ['按天看趋势', 'line'],
    ['近 30 天走势', 'line'],
    ['各状态占比', 'pie'],
    ['看构成比例', 'pie'],
    ['画个饼图', 'pie'],
    ['柱状图对比', 'column'],
    ['各地区对比', 'column'],
    ['销量排名', 'column'],
    ['直接给表格', 'table'],
    ['列出明细', 'table']
  ] as const)('关键词 %s → %s', (suggestion, expected) => {
    expect(resolveChartMode(suggestion, true)).toBe(expected)
  })

  it('无建议或未命中关键词回退 bar', () => {
    expect(resolveChartMode(undefined, true)).toBe('bar')
    expect(resolveChartMode('随便看看', true)).toBe('bar')
  })

  it('无数值列时忽略建议回退 bar', () => {
    expect(resolveChartMode('建议折线图', false)).toBe('bar')
    expect(resolveChartMode('占比', false)).toBe('bar')
  })
})

describe('AskTurn 序列化', () => {
  it('serialize/deserialize 往返一致', () => {
    const turns = [
      doneTurn({
        id: 't-1',
        question: '销售额趋势',
        sql: 'SELECT day, sum(amount) FROM orders GROUP BY day',
        answer: '近 30 天上升',
        followUps: ['只看最近 7 天'],
        chartSuggestion: '折线图',
        chartMode: 'line',
        chartModeLocked: true,
        elapsedMs: 123,
        autoFixed: true,
        autoFixReason: '字段名错误',
        originalSql: 'SELECT day, sum(amout) FROM orders',
        answerMeta: {
          usedTables: ['orders'],
          usedColumns: ['day', 'amount'],
          rowCount: 30,
          sampleRange: '前 20 行',
          aiElapsedMs: 45,
          confidence: '高'
        },
        createdAt: 1700000000000
      })
    ]
    const restored = deserializeTurns(serializeTurns(turns))
    expect(restored).toHaveLength(1)
    expect(restored[0]).toEqual(expect.objectContaining(turns[0]))
    expect(restored[0].analysisLoading).toBe(false)
  })

  it('往返保留分析与趋势预测卡片，临时 loading 状态不跨刷新恢复', () => {
    const turn = doneTurn({
      analysis: {
        overview: '总体增长',
        findings: '增长 12%',
        anomalies: '无',
        visualizationSuggestions: '折线图',
        rawResponse: 'raw'
      },
      forecast: {
        slope: 2,
        intercept: 10,
        r2: 0.95,
        confidence: 95,
        direction: 'up',
        points: [{ label: 'T+1', value: 20, displayValue: '20', predicted: true }],
        ok: true
      },
      analysisLoading: true
    })

    const [restored] = deserializeTurns(serializeTurns([turn]))
    expect(restored.analysis).toEqual(turn.analysis)
    expect(restored.forecast).toEqual(turn.forecast)
    expect(restored.analysisLoading).toBe(false)
  })

  it('落盘时 running 收敛为 error，读取不会看到进行中状态', () => {
    const running = createAskTurn('还在跑')
    const restored = deserializeTurns(serializeTurns([running]))
    expect(restored).toHaveLength(1)
    expect(restored[0].status).toBe('error')
    expect(restored[0].error).toBeTruthy()
  })

  it('脏数据回退空数组', () => {
    expect(deserializeTurns('not json')).toEqual([])
    expect(deserializeTurns('{"a":1}')).toEqual([])
    expect(deserializeTurns(undefined)).toEqual([])
    expect(deserializeTurns([null, 1, 'x'])).toEqual([])
  })

  it('appendTurn 返回新数组不改动原数组', () => {
    const turns = [doneTurn({ id: 'a' })]
    const next = appendTurn(turns, doneTurn({ id: 'b' }))
    expect(turns).toHaveLength(1)
    expect(next.map(t => t.id)).toEqual(['a', 'b'])
  })
})
