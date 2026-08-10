/**
 * AI Composer 视觉元素测试
 *
 * 验证徽章、执行提示、禁用状态等视觉增强的元数据和逻辑完整性
 *
 * 注：Popover 内容在 JSDOM 中默认不渲染，E2E 测试覆盖真实 DOM 交互
 */
import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import { ElIcon, ElPopover } from 'element-plus'
import AiChatComposer from '../components/workbench/AiChatComposer.vue'
import { AI_CHAT_MODE_META, AI_CHAT_ACTIONS } from '../lib/ai/aiChatComposer'

describe('AiChatComposer 视觉增强 - 元数据验证', () => {
  describe('模式徽章元数据', () => {
    it('所有模式都有徽章', () => {
      expect(AI_CHAT_MODE_META.auto.badge).toBe('推荐')
      expect(AI_CHAT_MODE_META.query.badge).toBe('会执行')
      expect(AI_CHAT_MODE_META.draft.badge).toBe('不执行')
      expect(AI_CHAT_MODE_META.agent.badge).toBe('Agent')
    })

    it('所有模式都有徽章类型', () => {
      expect(AI_CHAT_MODE_META.auto.badgeType).toBe('primary')
      expect(AI_CHAT_MODE_META.query.badgeType).toBe('success')
      expect(AI_CHAT_MODE_META.draft.badgeType).toBe('warning')
      expect(AI_CHAT_MODE_META.agent.badgeType).toBe('info')
    })

    it('徽章类型与执行语义一致', () => {
      // 会执行 → success (绿色)
      expect(AI_CHAT_MODE_META.query.badgeType).toBe('success')
      expect(AI_CHAT_MODE_META.query.badge).toContain('执行')

      // 不执行 → warning (橙色)
      expect(AI_CHAT_MODE_META.draft.badgeType).toBe('warning')
      expect(AI_CHAT_MODE_META.draft.badge).toContain('不执行')
    })
  })

  describe('执行提示元数据', () => {
    it('所有模式都有执行提示', () => {
      expect(AI_CHAT_MODE_META.auto.executionHint).toBeTruthy()
      expect(AI_CHAT_MODE_META.query.executionHint).toBeTruthy()
      expect(AI_CHAT_MODE_META.draft.executionHint).toBeTruthy()
      expect(AI_CHAT_MODE_META.agent.executionHint).toBeTruthy()
    })

    it('执行提示包含视觉图标', () => {
      expect(AI_CHAT_MODE_META.auto.executionHint).toMatch(/⚡/)
      expect(AI_CHAT_MODE_META.query.executionHint).toMatch(/✓/)
      expect(AI_CHAT_MODE_META.draft.executionHint).toMatch(/○/)
      expect(AI_CHAT_MODE_META.agent.executionHint).toMatch(/🔧/)
    })

    it('执行提示语义清晰', () => {
      expect(AI_CHAT_MODE_META.auto.executionHint).toContain('自动判断')
      expect(AI_CHAT_MODE_META.query.executionHint).toContain('总是执行')
      expect(AI_CHAT_MODE_META.draft.executionHint).toContain('仅预览')
      expect(AI_CHAT_MODE_META.agent.executionHint).toContain('工具增强')
    })
  })

  describe('动作列表逻辑验证', () => {
    it('query 模式不包含 generateNoExec', () => {
      expect(AI_CHAT_ACTIONS.query).not.toContain('generateNoExec')
      expect(AI_CHAT_ACTIONS.query).toHaveLength(4)
    })

    it('agent 模式不包含 generateNoExec', () => {
      expect(AI_CHAT_ACTIONS.agent).not.toContain('generateNoExec')
      expect(AI_CHAT_ACTIONS.agent).toHaveLength(4)
    })

    it('auto 和 draft 模式包含 general', () => {
      expect(AI_CHAT_ACTIONS.auto).toContain('general')
      expect(AI_CHAT_ACTIONS.draft).toContain('general')
    })

    it('draft 模式包含 7 个动作', () => {
      expect(AI_CHAT_ACTIONS.draft).toHaveLength(7)
      expect(AI_CHAT_ACTIONS.draft).toEqual([
        'general',
        'generate',
        'explain',
        'optimize',
        'fix',
        'convert',
        'sampleData'
      ])
    })
  })

  describe('组件基础渲染', () => {
    const mountOptions = {
      props: {
        prompt: '',
        answerMode: 'auto' as const,
        generating: false
      },
      global: {
        components: { ElIcon, ElPopover },
        stubs: { Teleport: true }
      }
    }

    it('组件能够成功挂载', () => {
      const wrapper = mount(AiChatComposer, mountOptions)
      expect(wrapper.exists()).toBe(true)
    })

    it('输入框存在', () => {
      const wrapper = mount(AiChatComposer, mountOptions)
      const textarea = wrapper.find('.ai-composer-input')
      expect(textarea.exists()).toBe(true)
    })

    it('模式选择器存在', () => {
      const wrapper = mount(AiChatComposer, mountOptions)
      const chip = wrapper.find('.ai-composer-chip')
      expect(chip.exists()).toBe(true)
    })

    it('chip 显示当前模式标签', () => {
      const wrapper = mount(AiChatComposer, mountOptions)
      const chip = wrapper.find('.ai-composer-chip')
      expect(chip.text()).toContain('智能模式')
    })

    it('发送按钮存在', () => {
      const wrapper = mount(AiChatComposer, mountOptions)
      const send = wrapper.find('.ai-composer-send')
      expect(send.exists()).toBe(true)
    })
  })

  describe('模式重命名验证', () => {
    it('模式标签已更新为新名称', () => {
      expect(AI_CHAT_MODE_META.auto.label).toBe('智能模式')
      expect(AI_CHAT_MODE_META.query.label).toBe('执行模式')
      expect(AI_CHAT_MODE_META.draft.label).toBe('草稿模式')
      expect(AI_CHAT_MODE_META.agent.label).toBe('工具模式')
    })

    it('模式 hint 描述执行行为', () => {
      expect(AI_CHAT_MODE_META.auto.hint).toContain('自动判断')
      expect(AI_CHAT_MODE_META.query.hint).toContain('总是执行')
      expect(AI_CHAT_MODE_META.draft.hint).toContain('不会执行')
      expect(AI_CHAT_MODE_META.agent.hint).toContain('工具')
    })
  })
})
