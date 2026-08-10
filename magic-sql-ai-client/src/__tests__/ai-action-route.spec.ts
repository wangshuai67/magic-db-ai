/**
 * 全部 22 个「回答模式 × 动作」组合的路由行为断言。
 *
 * 回答的是产品问题：每种组合到底**只返回 SQL**、**要求写入审查**，还是**会真的执行 SQL 并返回结果**。
 * 这里断言的是 executionPolicy（决策层）；WorkbenchView.aiSend 依据它选择下游通道：
 *   draft_only   → generateSql / generateSqlStream  → 只产出 SQL 文本，不执行
 *   confirm_write → 生成写入 SQL 并要求人工审查      → 不自动执行
 *   read_only    → aiSendAgent（只读工具）           → 执行只读 SQL，基于真实结果回答
 *   agent_tools  → aiSendAgent（多步工具）           → 执行，可多轮
 * 与 aiSend 的对应关系另见 ai-send-dispatch.spec.ts。
 */
import { describe, it, expect } from 'vitest'
import { routeAiIntent } from '../lib/ai/aiIntentRouter'
import type { AiExecutionPolicy } from '../lib/ai/aiIntentRouter'
import {
  AI_CHAT_ACTIONS,
  AI_CHAT_MODES,
  AI_ACTION_ROUTE_PROMPT,
  resolveActionRouteInput
} from '../lib/ai/aiChatComposer'
import type { AiAnswerMode, AiChatAction } from '../lib/ai/aiChatComposer'

/** 复刻 WorkbenchView.resolveWorkbenchAiRoute —— 共用 lib 里的输入构造，不重复实现规则 */
function route(prompt: string, mode: AiAnswerMode, action: AiChatAction) {
  return routeAiIntent(resolveActionRouteInput(prompt, mode, action))
}

const USER_PROMPT = '统计每个用户的订单总金额'

describe('模式 × 动作 路由矩阵', () => {
  it('共 22 个有效组合（auto 7 + query 4 + draft 7 + agent 4）— 移除了 2 个语义矛盾组合', () => {
    const total = AI_CHAT_MODES.reduce((sum, mode) => sum + AI_CHAT_ACTIONS[mode].length, 0)
    expect(total).toBe(22) // 原 24，移除 query/generateNoExec 和 agent/generateNoExec
    expect(AI_CHAT_ACTIONS.auto).toHaveLength(7)
    expect(AI_CHAT_ACTIONS.query).toHaveLength(4)
    expect(AI_CHAT_ACTIONS.draft).toHaveLength(7)
    expect(AI_CHAT_ACTIONS.agent).toHaveLength(4)
  })

  it('每个非 general 动作都有代表性路由 prompt', () => {
    for (const mode of AI_CHAT_MODES) {
      for (const action of AI_CHAT_ACTIONS[mode]) {
        if (action === 'general') continue
        expect(AI_ACTION_ROUTE_PROMPT[action], `${action} 缺少路由 prompt`).toBeTruthy()
      }
    }
  })

  // 表驱动：每一行都是一个用户可点出来的真实组合。
  // policy 是实测值（scripts/dump-ai-matrix.ts 导出），不是推断值。
  // UX 优化：移除了 query/generateNoExec 和 agent/generateNoExec（语义矛盾）
  const MATRIX: Array<[AiAnswerMode, AiChatAction, AiExecutionPolicy]> = [
    // auto：措辞决定是否执行；显式动作则按动作走
    ['auto', 'general', 'read_only'],
    ['auto', 'generate', 'draft_only'],
    ['auto', 'explain', 'draft_only'],
    ['auto', 'optimize', 'draft_only'],
    ['auto', 'fix', 'read_only'],
    ['auto', 'convert', 'draft_only'],
    ['auto', 'sampleData', 'confirm_write'],
    // query：全部执行（generateNoExec 已移除）
    ['query', 'general', 'read_only'],
    ['query', 'query', 'read_only'],
    ['query', 'exploreSchema', 'read_only'],
    ['query', 'executeAndExplain', 'read_only'],
    // draft：一律不执行
    ['draft', 'general', 'draft_only'],
    ['draft', 'generate', 'draft_only'],
    ['draft', 'explain', 'draft_only'],
    ['draft', 'optimize', 'draft_only'],
    ['draft', 'fix', 'draft_only'],
    ['draft', 'convert', 'draft_only'],
    ['draft', 'sampleData', 'draft_only'],
    // agent：全部走工具（generateNoExec 已移除）
    ['agent', 'general', 'agent_tools'],
    ['agent', 'query', 'agent_tools'],
    ['agent', 'exploreSchema', 'agent_tools'],
    ['agent', 'executeAndExplain', 'agent_tools']
  ]

  it('矩阵覆盖了全部 22 个组合，无遗漏无重复', () => {
    expect(MATRIX).toHaveLength(22)
    const keys = MATRIX.map(([m, a]) => `${m}/${a}`)
    expect(new Set(keys).size).toBe(22)
    for (const mode of AI_CHAT_MODES) {
      for (const action of AI_CHAT_ACTIONS[mode]) {
        expect(keys, `矩阵缺少 ${mode}/${action}`).toContain(`${mode}/${action}`)
      }
    }
  })

  it.each(MATRIX)('%s / %s → %s', (mode, action, expected) => {
    expect(route(USER_PROMPT, mode, action).executionPolicy).toBe(expected)
  })
})

describe('执行 / 不执行 的产品语义', () => {
  const policyOf = (mode: AiAnswerMode, action: AiChatAction) =>
    route(USER_PROMPT, mode, action).executionPolicy

  it('只生成 SQL 模式下，没有任何动作会执行 SQL', () => {
    for (const action of AI_CHAT_ACTIONS.draft) {
      expect(policyOf('draft', action), `draft/${action} 不应执行`).toBe('draft_only')
    }
  })

  it('生成但不执行：即使在 agent 模式也强制降级为 draft', () => {
    expect(policyOf('agent', 'generateNoExec')).toBe('draft_only')
    expect(policyOf('query', 'generateNoExec')).toBe('draft_only')
    // 输入构造层面也应被改写
    expect(resolveActionRouteInput(USER_PROMPT, 'agent', 'generateNoExec').answerMode).toBe('draft')
  })

  it('高级 Agent 模式下，除 generateNoExec 外都启用工具', () => {
    for (const action of AI_CHAT_ACTIONS.agent) {
      const policy = policyOf('agent', action)
      if (action === 'generateNoExec') expect(policy).toBe('draft_only')
      else expect(policy, `agent/${action} 应启用工具`).toBe('agent_tools')
    }
  })

  it('查询并回答模式下，除 generateNoExec 外都会读取真实数据', () => {
    for (const action of AI_CHAT_ACTIONS.query) {
      const policy = policyOf('query', action)
      if (action === 'generateNoExec') expect(policy).toBe('draft_only')
      else expect(policy, `query/${action} 应读取真实数据`).toBe('read_only')
    }
  })

  it('查看表结构在 query 模式下读取真实元数据，在 agent 模式下走工具', () => {
    expect(route(USER_PROMPT, 'query', 'exploreSchema').intent).toBe('metadata')
    expect(policyOf('query', 'exploreSchema')).toBe('read_only')
    expect(policyOf('agent', 'exploreSchema')).toBe('agent_tools')
  })

  it('执行并解释 落在 execution_analyze，且会真的执行', () => {
    expect(route(USER_PROMPT, 'query', 'executeAndExplain').intent).toBe('execution_analyze')
    expect(policyOf('query', 'executeAndExplain')).toBe('read_only')
  })

  it('通用问答 的策略随模式变化：draft 不执行、query 执行、agent 用工具', () => {
    expect(policyOf('draft', 'general')).toBe('draft_only')
    expect(policyOf('query', 'general')).toBe('read_only')
    expect(policyOf('agent', 'general')).toBe('agent_tools')
  })

  it('显式动作优先于用户措辞：措辞像数据问题也不改变 generate 的判定', () => {
    // 用户文字是典型的 data_question，但点了「生成 SQL」就必须只出 SQL
    expect(policyOf('auto', 'generate')).toBe('draft_only')
    expect(route('帮我查一下昨天有多少订单', 'auto', 'generate').executionPolicy).toBe('draft_only')
    // 对照：general 动作下同样的措辞会走执行
    expect(route('帮我查一下昨天有多少订单', 'auto', 'general').executionPolicy).toBe('read_only')
  })
})
