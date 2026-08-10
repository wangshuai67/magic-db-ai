import { describe, it, expect, beforeEach } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import {
  AI_CHAT_ACTIONS,
  AI_CHAT_ACTION_META,
  AI_CHAT_MODE_META,
  type AiAnswerMode
} from '../../lib/ai/aiChatComposer'

describe('AiChatComposer 回答方式/动作菜单', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  async function mountComposer(props: Record<string, unknown> = {}) {
    const AiChatComposer = (await import('../../components/workbench/AiChatComposer.vue')).default
    return mount(AiChatComposer, {
      props: { prompt: '', answerMode: 'auto', generating: false, ...props },
      global: {
        stubs: {
          'el-icon': { template: '<i><slot /></i>' },
          'el-popover': { template: '<div><slot name="reference" /><slot /></div>' }
        }
      }
    })
  }

  function actionLabels(wrapper: VueWrapper) {
    return wrapper.findAll('.ai-action-item').map(item => item.find('span').text())
  }

  // 选项 DOM 文本是 label + badge 拼接，这里按 label 前缀匹配；
  // 期望值取自 AI_CHAT_MODE_META，模式改名时测试随源同步，不会再次失配。
  async function switchAnswerMode(wrapper: VueWrapper, answerMode: AiAnswerMode) {
    const label = AI_CHAT_MODE_META[answerMode].label
    const option = wrapper.findAll('.ai-mode-option').find(item => item.text().startsWith(label))
    expect(option).toBeDefined()
    await option!.trigger('click')
    await wrapper.setProps({ answerMode })
  }

  it('auto/draft 模式的 7 个动作文案与顺序严格一致', async () => {
    for (const answerMode of ['auto', 'draft'] as const) {
      const wrapper = await mountComposer({ answerMode })
      expect(actionLabels(wrapper)).toEqual(
        ['通用问答', '生成 SQL', '解释 SQL', '优化 SQL', '修复错误', '转换方言', '生成样例']
      )
      expect(actionLabels(wrapper)).toEqual(AI_CHAT_ACTIONS[answerMode].map(a => AI_CHAT_ACTION_META[a].label))
    }
  })

  it('query/agent 模式的 4 个动作文案与顺序严格一致', async () => {
    for (const answerMode of ['query', 'agent'] as const) {
      const wrapper = await mountComposer({ answerMode })
      // generateNoExec 已从执行/工具模式移除（不执行请直接选草稿模式），故只剩 4 项。
      // 这里保留字面量断言，与下一行的派生断言互为交叉校验，避免变成同源恒真。
      expect(actionLabels(wrapper)).toEqual(
        ['通用问答', '查询数据', '查看表结构', '执行并解释']
      )
      expect(actionLabels(wrapper)).toEqual(AI_CHAT_ACTIONS[answerMode].map(a => AI_CHAT_ACTION_META[a].label))
    }
  })

  it.each(['auto', 'query', 'draft', 'agent'] as const)('%s 恰好一个 active 动作与 check 图标', async answerMode => {
    const wrapper = await mountComposer({ answerMode })
    expect(wrapper.findAll('.ai-action-item.active')).toHaveLength(1)
    expect(wrapper.findAll('.ai-action-check')).toHaveLength(1)
    expect(wrapper.find('.ai-action-item.active').find('span').text()).toBe('通用问答')
  })

  it('Agent 选查询动作后切到 draft 再切回 Agent，重置为通用问答', async () => {
    const wrapper = await mountComposer({ answerMode: 'agent' })
    await wrapper.findAll('.ai-action-item')[1].trigger('click')
    const agentLabel = AI_CHAT_MODE_META.agent.label
    expect(wrapper.find('.ai-composer-chip').text()).toContain(`${agentLabel} · 查询数据`)

    await switchAnswerMode(wrapper, 'draft')
    await switchAnswerMode(wrapper, 'agent')

    expect(wrapper.find('.ai-action-item.active').find('span').text()).toBe('通用问答')
    expect(wrapper.find('.ai-composer-chip').text()).toContain(`${agentLabel} · 通用问答`)
    expect(wrapper.find('textarea').attributes('placeholder')).toBe(AI_CHAT_ACTION_META.general.placeholder)
  })

  it('每个回答方式的动作逐一选择后 placeholder 与元数据一致', async () => {
    for (const answerMode of ['auto', 'query', 'draft', 'agent'] as const) {
      const wrapper = await mountComposer({ answerMode })
      const items = wrapper.findAll('.ai-action-item')
      expect(items).toHaveLength(AI_CHAT_ACTIONS[answerMode].length)
      for (let i = 0; i < items.length; i++) {
        await items[i].trigger('click')
        const action = AI_CHAT_ACTIONS[answerMode][i]
        expect(wrapper.find('textarea').attributes('placeholder')).toBe(AI_CHAT_ACTION_META[action].placeholder)
        expect(wrapper.find('.ai-composer-chip').text()).toContain(AI_CHAT_ACTION_META[action].label)
      }
    }
  })

  it('有当前上下文需求的专项动作可空正文发送 answerMode + action', async () => {
    const draft = await mountComposer({ prompt: '', answerMode: 'draft' })
    await draft.findAll('.ai-action-item')[2].trigger('click') // 解释 SQL
    expect(draft.find('.ai-composer-send').attributes('disabled')).toBeUndefined()
    await draft.find('.ai-composer-send').trigger('click')
    expect(draft.emitted('send')).toEqual([[{ answerMode: 'draft', action: 'explain' }]])

    const agent = await mountComposer({ prompt: '', answerMode: 'agent' })
    await agent.findAll('.ai-action-item')[1].trigger('click') // 查询数据
    expect(agent.find('.ai-composer-send').attributes('disabled')).toBeUndefined()
    await agent.find('.ai-composer-send').trigger('click')
    expect(agent.emitted('send')).toEqual([[{ answerMode: 'agent', action: 'query' }]])
  })

  it('通用问答空输入禁止发送：按钮禁用且 Enter 不 emit', async () => {
    const wrapper = await mountComposer({ prompt: '   ' })
    expect(wrapper.find('.ai-composer-send').attributes('disabled')).toBeDefined()
    await wrapper.find('textarea').trigger('keydown', { key: 'Enter' })
    expect(wrapper.emitted('send')).toBeUndefined()
  })

  it('生成中按 Enter 不应再次 emit send', async () => {
    const wrapper = await mountComposer({ prompt: '统计本月订单', generating: true })
    await wrapper.find('textarea').trigger('keydown', { key: 'Enter' })
    expect(wrapper.emitted('send')).toBeUndefined()
  })
})
