import { describe, expect, it } from 'vitest'
import {
  AI_ANSWER_MODES,
  AI_EXECUTION_POLICIES,
  AI_INTENTS,
  AI_REQUIRED_CONTEXTS,
  routeAiIntent,
  type AiAnswerMode,
  type AiIntent
} from '../lib/ai/aiIntentRouter'

const INTENT_CASES: Array<{
  prompt: string
  intent: AiIntent
  policy: string
  context: string[]
}> = [
  {
    prompt: '当前数据库有哪些表？',
    intent: 'metadata',
    policy: 'read_only',
    context: ['connection']
  },
  {
    prompt: 'orders 表有哪些字段和索引？',
    intent: 'object_detail',
    policy: 'read_only',
    context: ['connection', 'database_schema', 'selected_object']
  },
  {
    prompt: '什么是窗口函数？',
    intent: 'knowledge',
    policy: 'answer_only',
    context: []
  },
  {
    prompt: '给我查询 users 表的 SQL',
    intent: 'sql_generate',
    policy: 'draft_only',
    context: ['connection', 'database_schema']
  },
  {
    prompt: '把当前 SQL 优化一下',
    intent: 'sql_transform',
    policy: 'draft_only',
    context: ['connection', 'editor_sql']
  },
  {
    prompt: '统计今天订单总数和总额',
    intent: 'data_question',
    policy: 'read_only',
    context: ['connection', 'database_schema']
  },
  {
    prompt: '分析这条查询的执行计划和性能',
    intent: 'execution_analyze',
    policy: 'read_only',
    context: ['connection', 'editor_sql', 'execution_result']
  },
  {
    prompt: 'SQL 报错 ORA-00933，帮我定位原因',
    intent: 'diagnosis',
    policy: 'read_only',
    context: ['connection', 'editor_sql', 'execution_error']
  },
  {
    prompt: '删除 30 天前的订单记录',
    intent: 'write_change',
    policy: 'confirm_write',
    context: ['connection', 'database_schema']
  }
]

describe('SQL AI 单一意图分类', () => {
  it.each(INTENT_CASES)('$prompt -> $intent', ({ prompt, intent, policy, context }) => {
    const route = routeAiIntent(prompt)
    expect(route.intent).toBe(intent)
    expect(route.executionPolicy).toBe(policy)
    expect(route.requiredContext).toEqual(context)
    expect(route.confidence).toBeGreaterThan(0)
    expect(route.confidence).toBeLessThanOrEqual(1)
  })

  it('严格区分“有哪些表”“如何查看表”“给我查询表 SQL”', () => {
    expect(routeAiIntent('有哪些表')).toMatchObject({
      intent: 'metadata',
      executionPolicy: 'read_only',
      requiredContext: ['connection']
    })
    expect(routeAiIntent('如何查看表')).toMatchObject({
      intent: 'knowledge',
      executionPolicy: 'answer_only',
      requiredContext: []
    })
    expect(routeAiIntent('给我查询表 SQL')).toMatchObject({
      intent: 'sql_generate',
      executionPolicy: 'draft_only',
      requiredContext: ['connection', 'database_schema']
    })
  })

  it.each([
    'vehicle 里面模拟一些数据',
    '给 vehicle 表生成 10 条模拟数据',
    'generate sample data for vehicle'
  ])('模拟数据请求进入写入审查链路：%s', (prompt) => {
    expect(routeAiIntent(prompt)).toMatchObject({
      intent: 'write_change',
      executionPolicy: 'confirm_write',
      requiredContext: ['connection', 'database_schema']
    })
  })

  it.each([
    '示例数据应该如何设计？',
    'what is sample data?'
  ])('模拟数据知识问答不误判为写入：%s', (prompt) => {
    expect(routeAiIntent(prompt)).toMatchObject({
      intent: 'knowledge',
      executionPolicy: 'answer_only'
    })
  })

  it.each([
    ['list all tables', 'metadata'],
    ['describe the indexes of the orders table', 'object_detail'],
    ['how do I view tables', 'knowledge'],
    ['write a SQL query for active users', 'sql_generate'],
    ['convert this SQL to PostgreSQL', 'sql_transform'],
    ['how many orders arrived today', 'data_question'],
    ['analyze the query execution plan', 'execution_analyze'],
    ['SQLSTATE syntax error, why did it fail', 'diagnosis'],
    ['update users set enabled = true', 'write_change']
  ] as const)('同时覆盖英文提示：%s', (prompt, intent) => {
    expect(routeAiIntent(prompt).intent).toBe(intent)
  })

  it('空白与无法判定的问题稳定回落 knowledge，并给出低置信度', () => {
    const blank = routeAiIntent('  \n ')
    const ambiguous = routeAiIntent('帮我看看这个')
    expect(blank).toEqual({
      intent: 'knowledge',
      executionPolicy: 'answer_only',
      confidence: 0.2,
      requiredContext: []
    })
    expect(ambiguous.intent).toBe('knowledge')
    expect(ambiguous.confidence).toBeLessThan(0.5)
  })

  it('诊断优先于 SQL 转换，生成优先于元数据或问数关键词', () => {
    expect(routeAiIntent('这条 SQL 执行报错，请修复').intent).toBe('diagnosis')
    expect(routeAiIntent('生成一个统计订单数量的 SQL').intent).toBe('sql_generate')
  })
})

describe('answerMode 显式执行策略', () => {
  it.each([
    ['auto', '什么是 CTE', 'answer_only'],
    ['query', '生成查询订单的 SQL', 'read_only'],
    ['draft', '统计今天的订单数量', 'draft_only'],
    ['agent', '给我查询 users 表的 SQL', 'agent_tools']
  ] as const)('%s 模式优先得到 %s', (answerMode, prompt, executionPolicy) => {
    expect(routeAiIntent(prompt, answerMode).executionPolicy).toBe(executionPolicy)
  })

  it('显式模式只改执行策略，不覆盖语义意图与上下文', () => {
    const auto = routeAiIntent('当前数据库有哪些表', 'auto')
    const draft = routeAiIntent('当前数据库有哪些表', 'draft')
    expect(draft).toEqual({
      ...auto,
      executionPolicy: 'draft_only'
    })
  })

  it('agent 下的写变更仍要求确认，不被通用工具策略放行', () => {
    expect(routeAiIntent('删除 30 天前的订单记录', 'agent')).toMatchObject({
      intent: 'write_change',
      executionPolicy: 'confirm_write'
    })
  })

  it('支持对象入参，并让无效运行时模式回落 auto', () => {
    expect(routeAiIntent({ prompt: 'orders 表结构', answerMode: 'draft' })).toMatchObject({
      intent: 'object_detail',
      executionPolicy: 'draft_only'
    })
    expect(routeAiIntent({
      prompt: '什么是 CTE',
      answerMode: 'invalid' as AiAnswerMode
    }).executionPolicy).toBe('answer_only')
  })
})

describe('路由契约完整性', () => {
  it('公开常量枚举完整且无重复值', () => {
    expect(AI_ANSWER_MODES).toEqual(['auto', 'query', 'draft', 'agent'])
    expect(AI_INTENTS).toEqual([
      'metadata',
      'object_detail',
      'knowledge',
      'sql_generate',
      'sql_transform',
      'data_question',
      'execution_analyze',
      'diagnosis',
      'write_change'
    ])
    expect(AI_EXECUTION_POLICIES).toEqual([
      'answer_only',
      'draft_only',
      'read_only',
      'agent_tools',
      'confirm_write'
    ])
    expect(AI_REQUIRED_CONTEXTS).toEqual([
      'connection',
      'database_schema',
      'selected_object',
      'editor_sql',
      'execution_result',
      'execution_error'
    ])
    for (const values of [AI_ANSWER_MODES, AI_INTENTS, AI_EXECUTION_POLICIES, AI_REQUIRED_CONTEXTS]) {
      expect(new Set(values).size).toBe(values.length)
    }
  })

  it('每次返回独立 requiredContext，调用方修改结果不会污染后续路由', () => {
    const first = routeAiIntent('有哪些表')
    first.requiredContext.push('editor_sql')
    expect(routeAiIntent('有哪些表').requiredContext).toEqual(['connection'])
  })
})
