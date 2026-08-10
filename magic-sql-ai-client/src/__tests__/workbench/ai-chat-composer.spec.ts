import { describe, it, expect, beforeEach, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import {
  AI_CHAT_ACTIONS,
  AI_CHAT_ACTION_META,
  AI_CHAT_CONTEXT_ACTIONS,
  AI_CHAT_MODES,
  AI_CHAT_MODE_META,
  AI_CHAT_PRIMARY_MODES,
  AI_TEXTAREA_MIN_HEIGHT_PX,
  MESSAGE_SCROLL_BUTTON_HIDE_THRESHOLD_PX,
  MESSAGE_SCROLL_BUTTON_SHOW_THRESHOLD_PX,
  bottomDistance,
  canScroll,
  canSubmitChatPrompt,
  clampTextareaHeight,
  defaultChatAction,
  isAtBottom,
  maxTextareaHeight,
  nextAutoScrollState,
  normalizeAnswerMode,
  normalizeChatAction,
  normalizeChatMode,
  routeChatSubmit,
  shouldShowScrollButton
} from '../../lib/ai/aiChatComposer'

describe('aiChatComposer 回答方式契约', () => {
  it('一级回答方式是 auto/query/draft，Agent 仅作为高级选项 (UX 优化后)', () => {
    expect(AI_CHAT_PRIMARY_MODES).toEqual(['auto', 'query', 'draft'])
    expect(AI_CHAT_MODES).toEqual(['auto', 'query', 'draft', 'agent'])
    expect(AI_CHAT_MODES.map(mode => AI_CHAT_MODE_META[mode].label)).toEqual([
      '智能模式',
      '执行模式',
      '草稿模式',
      '工具模式'
    ])
  })

  it('兼容旧 localStorage 值，并让非法值回落 auto', () => {
    expect(normalizeAnswerMode('ask')).toBe('draft')
    expect(normalizeAnswerMode('agent')).toBe('agent')
    expect(normalizeAnswerMode('auto')).toBe('auto')
    expect(normalizeAnswerMode('query')).toBe('query')
    expect(normalizeAnswerMode('draft')).toBe('draft')
    expect(normalizeAnswerMode('Agent')).toBe('auto')
    expect(normalizeAnswerMode(null)).toBe('auto')
    expect(normalizeChatMode('ask')).toBe('draft')
  })

  it('普通正文仅保留旧链路兼容，Agent 与 slash 命令仍可用', () => {
    for (const answerMode of ['auto', 'query', 'draft'] as const) {
      expect(routeChatSubmit('订单表有多少行', answerMode)).toEqual({ kind: 'ask', text: '订单表有多少行' })
    }
    expect(routeChatSubmit('订单表有多少行', 'agent')).toEqual({ kind: 'agent', text: '订单表有多少行' })
    expect(routeChatSubmit('/agent 统计今天订单', 'auto')).toEqual({ kind: 'agent', text: '统计今天订单' })
    expect(routeChatSubmit('/explain', 'agent')).toEqual({ kind: 'ask', text: '/explain' })
    expect(routeChatSubmit('/agent', 'agent').kind).toBe('noop')
  })

  it('通用问答必须有正文，当前上下文专项动作允许空正文', () => {
    expect(canSubmitChatPrompt('   ', 'general')).toBe(false)
    expect(routeChatSubmit('', 'auto', 'general').kind).toBe('noop')

    for (const action of AI_CHAT_CONTEXT_ACTIONS) {
      expect(canSubmitChatPrompt('', action)).toBe(true)
    }
    expect(routeChatSubmit('', 'draft', 'explain')).toEqual({ kind: 'ask', text: '' })
    expect(routeChatSubmit('', 'agent', 'query')).toEqual({ kind: 'agent', text: '' })
  })

  it('每个回答方式和动作都有文案，不会渲染出 undefined', () => {
    for (const answerMode of AI_CHAT_MODES) {
      expect(AI_CHAT_MODE_META[answerMode].hint).toBeTruthy()
      expect(AI_CHAT_MODE_META[answerMode].placeholder).toBeTruthy()
      expect(AI_CHAT_ACTIONS[answerMode].length).toBeGreaterThan(0)
      for (const action of AI_CHAT_ACTIONS[answerMode]) {
        expect(AI_CHAT_ACTION_META[action].label).toBeTruthy()
        expect(AI_CHAT_ACTION_META[action].placeholder).toBeTruthy()
      }
    }
  })

  it('回答方式沿用两组专项动作，切换后默认回通用问答 (UX 优化后)', () => {
    expect(AI_CHAT_ACTIONS.auto).toEqual(['general', 'generate', 'explain', 'optimize', 'fix', 'convert', 'sampleData'])
    expect(AI_CHAT_ACTIONS.draft).toEqual(AI_CHAT_ACTIONS.auto)
    // 移除了 generateNoExec
    expect(AI_CHAT_ACTIONS.query).toEqual(['general', 'query', 'exploreSchema', 'executeAndExplain'])
    expect(AI_CHAT_ACTIONS.agent).toEqual(AI_CHAT_ACTIONS.query)
    expect(defaultChatAction('auto')).toBe('general')
    expect(normalizeChatAction('query', 'agent')).toBe('query')
    expect(normalizeChatAction('query', 'draft')).toBe('general')
  })
})

describe('aiChatComposer 滚动判定', () => {
  const el = (scrollTop: number, scrollHeight = 1000, clientHeight = 300) => ({
    scrollTop,
    scrollHeight,
    clientHeight
  })

  it('bottomDistance / isAtBottom / canScroll', () => {
    expect(bottomDistance(el(700))).toBe(0)
    expect(bottomDistance(el(500))).toBe(200)
    expect(isAtBottom(el(700))).toBe(true)
    expect(isAtBottom(el(600))).toBe(false)
    // 内容没超出容器时不算「能滚动」，按钮不该出现
    expect(canScroll(el(0, 300, 300))).toBe(false)
    expect(canScroll(el(0, 1000, 300))).toBe(true)
  })

  it('回到底部按钮有迟滞，避免边界抖动导致闪烁', () => {
    const far = el(700 - MESSAGE_SCROLL_BUTTON_SHOW_THRESHOLD_PX - 1)
    const mid = el(700 - 80)
    const near = el(700 - MESSAGE_SCROLL_BUTTON_HIDE_THRESHOLD_PX + 1)

    // 隐藏 -> 显示需要越过 120px
    expect(shouldShowScrollButton(far, false)).toBe(true)
    expect(shouldShowScrollButton(mid, false)).toBe(false)
    // 已显示时到 48px 以内才收起，中间区间保持显示
    expect(shouldShowScrollButton(mid, true)).toBe(true)
    expect(shouldShowScrollButton(near, true)).toBe(false)
  })

  it('内容不足一屏时永远不显示按钮', () => {
    expect(shouldShowScrollButton(el(0, 200, 300), true)).toBe(false)
  })

  it('往上滚会暂停自动跟随，回到底部后恢复', () => {
    const scrolledUp = nextAutoScrollState(el(300), { paused: false, buttonVisible: false, lastScrollTop: 700 })
    expect(scrolledUp.paused).toBe(true)
    expect(scrolledUp.buttonVisible).toBe(true)
    expect(scrolledUp.lastScrollTop).toBe(300)

    const backToBottom = nextAutoScrollState(el(700), { paused: true, buttonVisible: true, lastScrollTop: 300 })
    expect(backToBottom.paused).toBe(false)
    expect(backToBottom.buttonVisible).toBe(false)
  })

  it('流式追加内容导致的 scrollTop 微抖动不算用户上滚', () => {
    const jitter = nextAutoScrollState(el(699), { paused: false, buttonVisible: false, lastScrollTop: 700 })
    expect(jitter.paused).toBe(false)
  })
})

describe('aiChatComposer 输入框高度', () => {
  it('最大高度不超过面板一半，且始终不小于最小高度', () => {
    expect(maxTextareaHeight(600, 56)).toBe(300 - 56)
    // 面板很矮时兜到最小高度，不会算出负数或 0
    expect(maxTextareaHeight(80, 56)).toBe(AI_TEXTAREA_MIN_HEIGHT_PX)
    // 面板高度为 0 表示「还没量到」（挂载前 / 测试环境），此时不能夹到最小高度，
    // 否则用户存过的高度会在首帧被压扁
    expect(maxTextareaHeight(0, 56)).toBe(AI_TEXTAREA_MIN_HEIGHT_PX * 3)
  })

  it('clampTextareaHeight 双向夹取', () => {
    expect(clampTextareaHeight(10, 600, 56)).toBe(AI_TEXTAREA_MIN_HEIGHT_PX)
    expect(clampTextareaHeight(9999, 600, 56)).toBe(244)
    expect(clampTextareaHeight(120, 600, 56)).toBe(120)
    expect(clampTextareaHeight(Number.NaN, 600, 56)).toBe(AI_TEXTAREA_MIN_HEIGHT_PX)
  })
})

describe('AiChatComposer 组件', () => {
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

  it('默认动作 placeholder 跟随回答方式变化', async () => {
    const auto = await mountComposer()
    expect(auto.find('textarea').attributes('placeholder')).toBe(AI_CHAT_ACTION_META.general.placeholder)
    const agent = await mountComposer({ answerMode: 'agent' })
    expect(agent.find('textarea').attributes('placeholder')).toBe(AI_CHAT_ACTION_META.general.placeholder)
  })

  it('Enter 发送，Shift+Enter 换行', async () => {
    const wrapper = await mountComposer({ prompt: 'hello' })
    const ta = wrapper.find('textarea')
    await ta.trigger('keydown', { key: 'Enter' })
    expect(wrapper.emitted('send')).toHaveLength(1)
    await ta.trigger('keydown', { key: 'Enter', shiftKey: true })
    expect(wrapper.emitted('send')).toHaveLength(1)
  })

  it('输入法候选态的 Enter 不发送（中文输入不能被打断）', async () => {
    const wrapper = await mountComposer({ prompt: 'hello' })
    await wrapper.find('textarea').trigger('keydown', { key: 'Enter', isComposing: true })
    expect(wrapper.emitted('send')).toBeUndefined()
  })

  it('生成中按钮变停止，Esc 也能停', async () => {
    const wrapper = await mountComposer({ prompt: 'x', generating: true })
    await wrapper.find('.ai-composer-send').trigger('click')
    expect(wrapper.emitted('stop')).toHaveLength(1)
    await wrapper.find('textarea').trigger('keydown', { key: 'Escape' })
    expect(wrapper.emitted('stop')).toHaveLength(2)
    expect(wrapper.emitted('send')).toBeUndefined()
  })

  it('通用问答空输入时发送按钮禁用', async () => {
    const wrapper = await mountComposer({ prompt: '   ' })
    expect(wrapper.find('.ai-composer-send').attributes('disabled')).toBeDefined()
  })

  it('菜单展示三个一级回答方式和单独的高级 Agent (UX 优化后)', async () => {
    const wrapper = await mountComposer()
    const primaryOptions = wrapper.findAll('.ai-mode-options .ai-mode-option')
    // 注意：徽章也会包含在 text() 中
    expect(primaryOptions.map(option => option.text())).toEqual([
      '智能模式推荐',
      '执行模式会执行',
      '草稿模式不执行'
    ])
    expect(wrapper.find('.ai-mode-option.is-advanced').text()).toBe('工具模式Agent')
    expect(wrapper.findAll('.ai-action-item')).toHaveLength(AI_CHAT_ACTIONS.auto.length)
    expect(wrapper.find('.ai-composer-chip').text()).toContain('智能模式 · 通用问答')

    await primaryOptions[1].trigger('click')
    expect(wrapper.emitted('update:answerMode')).toEqual([['query']])
    await wrapper.setProps({ answerMode: 'query' })
    expect(wrapper.findAll('.ai-action-item')).toHaveLength(AI_CHAT_ACTIONS.query.length)
    expect(wrapper.find('.ai-composer-chip').text()).toContain('执行模式 · 通用问答')
  })

  it('发送只携带 answerMode + action，正文继续由 prompt/update:prompt 受控', async () => {
    const wrapper = await mountComposer({ prompt: '统计本月订单' })
    const generate = wrapper.findAll('.ai-action-item')[1]
    await generate.trigger('click')
    expect(wrapper.find('textarea').attributes('placeholder')).toBe(AI_CHAT_ACTION_META.generate.placeholder)

    await wrapper.find('textarea').setValue('统计本周订单')
    expect(wrapper.emitted('update:prompt')).toEqual([['统计本周订单']])
    await wrapper.find('.ai-composer-send').trigger('click')
    expect(wrapper.emitted('send')).toEqual([[{ answerMode: 'auto', action: 'generate' }]])
  })

  it('拖动条抬手后把高度写进 localStorage', async () => {
    const wrapper = await mountComposer()
    await nextTick()
    await wrapper.find('.ai-composer-grip').trigger('mousedown', { clientY: 400 })
    window.dispatchEvent(new MouseEvent('mousemove', { clientY: 340 }))
    window.dispatchEvent(new MouseEvent('mouseup'))
    await nextTick()
    expect(Number(localStorage.getItem('magic.ai.textarea.height'))).toBeGreaterThanOrEqual(
      AI_TEXTAREA_MIN_HEIGHT_PX
    )
  })

  it('localStorage 不可用时不抛错（隐私模式）', async () => {
    const spy = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('denied')
    })
    const wrapper = await mountComposer()
    await nextTick()
    expect(wrapper.find('textarea').exists()).toBe(true)
    spy.mockRestore()
  })
})
