import { describe, it, expect } from 'vitest'
import {
  AI_CHAT_MODES,
  AI_CHAT_PRIMARY_MODES,
  AI_CHAT_MODE_META,
  AI_CHAT_ACTIONS,
  AI_CHAT_ACTION_META,
  type AiAnswerMode,
  type AiChatAction
} from '../lib/ai/aiChatComposer'

describe('aiChatComposer - Mode Definitions', () => {
  it('should define 4 answer modes', () => {
    expect(AI_CHAT_MODES).toHaveLength(4)
    expect(AI_CHAT_MODES).toEqual(['auto', 'query', 'draft', 'agent'])
  })

  it('should define 3 primary modes', () => {
    expect(AI_CHAT_PRIMARY_MODES).toHaveLength(3)
    expect(AI_CHAT_PRIMARY_MODES).toEqual(['auto', 'query', 'draft'])
  })

  it('should have metadata for all 4 modes', () => {
    AI_CHAT_MODES.forEach((mode) => {
      expect(AI_CHAT_MODE_META[mode]).toBeDefined()
      expect(AI_CHAT_MODE_META[mode].label).toBeTruthy()
      expect(AI_CHAT_MODE_META[mode].hint).toBeTruthy()
      expect(AI_CHAT_MODE_META[mode].placeholder).toBeTruthy()
    })
  })

  it('should have correct Chinese labels for modes (UX 优化后)', () => {
    expect(AI_CHAT_MODE_META.auto.label).toBe('智能模式')
    expect(AI_CHAT_MODE_META.query.label).toBe('执行模式')
    expect(AI_CHAT_MODE_META.draft.label).toBe('草稿模式')
    expect(AI_CHAT_MODE_META.agent.label).toBe('工具模式')
  })
})

describe('aiChatComposer - Action Definitions', () => {
  it('should define actions for all 4 modes', () => {
    AI_CHAT_MODES.forEach((mode) => {
      expect(AI_CHAT_ACTIONS[mode]).toBeDefined()
      expect(Array.isArray(AI_CHAT_ACTIONS[mode])).toBe(true)
      expect(AI_CHAT_ACTIONS[mode].length).toBeGreaterThan(0)
    })
  })

  it('should have 7 DRAFT_ACTIONS for auto/draft modes', () => {
    const draftActions = AI_CHAT_ACTIONS.auto
    expect(draftActions).toHaveLength(7)
    expect(draftActions).toEqual([
      'general',
      'generate',
      'explain',
      'optimize',
      'fix',
      'convert',
      'sampleData'
    ])
    expect(AI_CHAT_ACTIONS.draft).toEqual(draftActions)
  })

  it('should have 4 QUERY_ACTIONS for query/agent modes (移除 generateNoExec)', () => {
    const queryActions = AI_CHAT_ACTIONS.query
    expect(queryActions).toHaveLength(4)
    expect(queryActions).toEqual([
      'general',
      'query',
      'exploreSchema',
      'executeAndExplain'
    ])
    expect(AI_CHAT_ACTIONS.agent).toEqual(queryActions)
  })

  it('should have metadata for all 10 unique actions (移除 generateNoExec)', () => {
    const allActions = new Set<AiChatAction>()
    Object.values(AI_CHAT_ACTIONS).forEach((actions) => {
      actions.forEach((action) => allActions.add(action))
    })

    expect(allActions.size).toBe(10) // 原 11，移除 generateNoExec

    allActions.forEach((action) => {
      expect(AI_CHAT_ACTION_META[action]).toBeDefined()
      expect(AI_CHAT_ACTION_META[action].label).toBeTruthy()
      expect(AI_CHAT_ACTION_META[action].placeholder).toBeTruthy()
      expect(AI_CHAT_ACTION_META[action].icon).toBeTruthy()
    })
  })

  it('should have correct Chinese labels for common actions', () => {
    expect(AI_CHAT_ACTION_META.general.label).toBe('通用问答')
    expect(AI_CHAT_ACTION_META.generate.label).toBe('生成 SQL')
    expect(AI_CHAT_ACTION_META.query.label).toBe('查询数据')
    expect(AI_CHAT_ACTION_META.exploreSchema.label).toBe('查看表结构')
    expect(AI_CHAT_ACTION_META.executeAndExplain.label).toBe('执行并解释')
    expect(AI_CHAT_ACTION_META.generateNoExec.label).toBe('生成但不执行')
  })

  it('should include "general" in all action groups', () => {
    Object.values(AI_CHAT_ACTIONS).forEach((actions) => {
      expect(actions).toContain('general')
    })
  })

  it('should not overlap between DRAFT and QUERY actions (except general)', () => {
    const draftSet = new Set(AI_CHAT_ACTIONS.auto.filter((a) => a !== 'general'))
    const querySet = new Set(AI_CHAT_ACTIONS.query.filter((a) => a !== 'general'))

    const intersection = [...draftSet].filter((a) => querySet.has(a))
    expect(intersection).toEqual([])
  })
})

describe('aiChatComposer - Mode-Action Mapping', () => {
  const testCases: Array<{
    mode: AiAnswerMode
    expectedActions: AiChatAction[]
  }> = [
    {
      mode: 'auto',
      expectedActions: ['general', 'generate', 'explain', 'optimize', 'fix', 'convert', 'sampleData']
    },
    {
      mode: 'draft',
      expectedActions: ['general', 'generate', 'explain', 'optimize', 'fix', 'convert', 'sampleData']
    },
    {
      mode: 'query',
      expectedActions: ['general', 'query', 'exploreSchema', 'executeAndExplain']
    },
    {
      mode: 'agent',
      expectedActions: ['general', 'query', 'exploreSchema', 'executeAndExplain']
    }
  ]

  testCases.forEach(({ mode, expectedActions }) => {
    it(`mode "${mode}" should have correct action list`, () => {
      expect(AI_CHAT_ACTIONS[mode]).toEqual(expectedActions)
    })
  })
})
