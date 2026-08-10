/**
 * AI 模式元数据增强验证
 *
 * 验证 UX 优化后的模式重命名、徽章、执行提示等元数据完整性
 */
import { describe, it, expect } from 'vitest'
import {
  AI_CHAT_MODE_META,
  AI_CHAT_MODES,
  AI_CHAT_ACTIONS,
  type AiAnswerMode
} from '../lib/ai/aiChatComposer'

describe('AI 模式元数据增强', () => {
  describe('基础完整性', () => {
    it('所有模式都有完整的元数据', () => {
      for (const mode of AI_CHAT_MODES) {
        const meta = AI_CHAT_MODE_META[mode]
        expect(meta.label, `${mode} 缺少 label`).toBeTruthy()
        expect(meta.hint, `${mode} 缺少 hint`).toBeTruthy()
        expect(meta.placeholder, `${mode} 缺少 placeholder`).toBeTruthy()
      }
    })

    it('所有模式的 label 不超过 10 个字符', () => {
      for (const mode of AI_CHAT_MODES) {
        expect(AI_CHAT_MODE_META[mode].label.length).toBeLessThanOrEqual(10)
      }
    })
  })

  describe('模式重命名验证', () => {
    it('auto 模式重命名为"智能模式"', () => {
      expect(AI_CHAT_MODE_META.auto.label).toBe('智能模式')
      expect(AI_CHAT_MODE_META.auto.badge).toBe('推荐')
      expect(AI_CHAT_MODE_META.auto.badgeType).toBe('primary')
    })

    it('query 模式重命名为"执行模式"', () => {
      expect(AI_CHAT_MODE_META.query.label).toBe('执行模式')
      expect(AI_CHAT_MODE_META.query.badge).toBe('会执行')
      expect(AI_CHAT_MODE_META.query.badgeType).toBe('success')
    })

    it('draft 模式重命名为"草稿模式"', () => {
      expect(AI_CHAT_MODE_META.draft.label).toBe('草稿模式')
      expect(AI_CHAT_MODE_META.draft.badge).toBe('不执行')
      expect(AI_CHAT_MODE_META.draft.badgeType).toBe('warning')
    })

    it('agent 模式重命名为"工具模式"', () => {
      expect(AI_CHAT_MODE_META.agent.label).toBe('工具模式')
      expect(AI_CHAT_MODE_META.agent.badge).toBe('Agent')
      expect(AI_CHAT_MODE_META.agent.badgeType).toBe('info')
    })
  })

  describe('徽章系统', () => {
    it('所有模式都有徽章', () => {
      for (const mode of AI_CHAT_MODES) {
        expect(AI_CHAT_MODE_META[mode].badge, `${mode} 缺少 badge`).toBeTruthy()
      }
    })

    it('所有模式都有徽章类型', () => {
      for (const mode of AI_CHAT_MODES) {
        const badgeType = AI_CHAT_MODE_META[mode].badgeType
        expect(badgeType, `${mode} 缺少 badgeType`).toBeTruthy()
        expect(['success', 'warning', 'info', 'primary']).toContain(badgeType)
      }
    })

    it('执行模式和草稿模式的徽章清晰表明执行意图', () => {
      expect(AI_CHAT_MODE_META.query.badge).toContain('执行')
      expect(AI_CHAT_MODE_META.draft.badge).toContain('不执行')
    })
  })

  describe('执行提示', () => {
    it('所有模式都有执行提示', () => {
      for (const mode of AI_CHAT_MODES) {
        expect(AI_CHAT_MODE_META[mode].executionHint, `${mode} 缺少 executionHint`).toBeTruthy()
      }
    })

    it('执行提示使用图标前缀增强可读性', () => {
      expect(AI_CHAT_MODE_META.auto.executionHint).toMatch(/⚡/)
      expect(AI_CHAT_MODE_META.query.executionHint).toMatch(/✓/)
      expect(AI_CHAT_MODE_META.draft.executionHint).toMatch(/○/)
      expect(AI_CHAT_MODE_META.agent.executionHint).toMatch(/🔧/)
    })
  })

  describe('语义矛盾修复', () => {
    it('query 模式不再包含 generateNoExec（语义矛盾已移除）', () => {
      expect(AI_CHAT_ACTIONS.query).not.toContain('generateNoExec')
    })

    it('agent 模式也不包含 generateNoExec', () => {
      expect(AI_CHAT_ACTIONS.agent).not.toContain('generateNoExec')
    })

    it('query 模式现在有 4 个动作（原 5 个）', () => {
      expect(AI_CHAT_ACTIONS.query).toHaveLength(4)
      expect(AI_CHAT_ACTIONS.query).toEqual([
        'general',
        'query',
        'exploreSchema',
        'executeAndExplain'
      ])
    })

    it('agent 模式现在有 4 个动作（原 5 个）', () => {
      expect(AI_CHAT_ACTIONS.agent).toHaveLength(4)
    })

    it('总有效组合从 24 减少到 22', () => {
      const total = AI_CHAT_MODES.reduce((sum, mode) => sum + AI_CHAT_ACTIONS[mode].length, 0)
      expect(total).toBe(22) // auto 7 + query 4 + draft 7 + agent 4
    })
  })

  describe('文案一致性', () => {
    it('hint 和 label 语义一致', () => {
      expect(AI_CHAT_MODE_META.auto.hint).toContain('自动判断')
      expect(AI_CHAT_MODE_META.query.hint).toContain('执行')
      expect(AI_CHAT_MODE_META.draft.hint).toContain('不')
      expect(AI_CHAT_MODE_META.agent.hint).toContain('工具')
    })

    it('placeholder 与模式功能匹配', () => {
      expect(AI_CHAT_MODE_META.query.placeholder).toContain('查询')
      expect(AI_CHAT_MODE_META.draft.placeholder).toContain('生成')
      expect(AI_CHAT_MODE_META.agent.placeholder).toContain('任务')
    })
  })

  describe('向后兼容性', () => {
    it('模式 key 保持不变（auto/query/draft/agent）', () => {
      const modes: AiAnswerMode[] = ['auto', 'query', 'draft', 'agent']
      expect(AI_CHAT_MODES).toEqual(modes)
    })

    it('旧代码引用的常量仍然存在', () => {
      expect(AI_CHAT_MODE_META).toBeDefined()
      expect(AI_CHAT_ACTIONS).toBeDefined()
      expect(AI_CHAT_MODES).toBeDefined()
    })
  })
})
