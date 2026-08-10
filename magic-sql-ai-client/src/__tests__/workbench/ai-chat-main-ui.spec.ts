import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { defineComponent, h, nextTick } from 'vue'
import type { ChatMessage } from '../../composables/useAiSession'
import AiRunStatusBar from '../../components/workbench/AiRunStatusBar.vue'
import AiChatComposer from '../../components/workbench/AiChatComposer.vue'
import AiMessageContent from '../../components/ai/AiMessageContent.vue'
import AiResponseDocument from '../../components/ai/AiResponseDocument.vue'
import { AI_CHAT_MODE_STORAGE_KEY, AI_CHAT_MODE_META } from '../../lib/ai/aiChatComposer'

// AiUnifiedPanel 在 setup 里直接 useRouter()，挂载时必须挡掉
vi.mock('vue-router', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useRoute: () => ({ query: {} })
}))

/**
 * el-tooltip / el-popover 用 `true` 打桩会把默认插槽一起吞掉，
 * 模式菜单和 SQL 按钮就全不见了。这里必须用保留插槽的桩组件。
 */
const TooltipStub = defineComponent({
  name: 'ElTooltip',
  setup: (_, { slots }) => () => h('span', slots.default?.())
})
const IconStub = defineComponent({
  name: 'ElIcon',
  setup: (_, { slots }) => () => h('i', { class: 'el-icon-stub' }, slots.default?.())
})
const PopoverStub = defineComponent({
  name: 'ElPopover',
  setup: (_, { slots }) => () => h('div', { class: 'el-popover-stub' }, [slots.reference?.(), slots.default?.()])
})

function chatStubs() {
  return { stubs: { ElTooltip: TooltipStub, ElIcon: IconStub, ElPopover: PopoverStub } }
}

async function mountChatMain(props: Record<string, unknown> = {}) {
  const AiChatMain = (await import('../../components/workbench/AiChatMain.vue')).default
  return mount(AiChatMain, {
    props: {
      messages: [] as ChatMessage[],
      contextSummary: { primary: 'demo', secondary: '' },
      prompt: '',
      generating: false,
      currentSessionId: 'sess-1',
      ...props
    },
    global: chatStubs()
  })
}

/** jsdom/happy-dom 没有布局，scrollHeight/clientHeight 恒为 0，需要显式mock出可滚动区域 */
function mockScrollMetrics(el: Element, { scrollHeight = 1000, clientHeight = 200 } = {}) {
  Object.defineProperty(el, 'scrollHeight', { value: scrollHeight, configurable: true })
  Object.defineProperty(el, 'clientHeight', { value: clientHeight, configurable: true })
}

beforeEach(() => {
  localStorage.clear()
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('AiChatMain 等待态', () => {
  it('pending 且无文本时渲染三点思考态', async () => {
    const wrapper = await mountChatMain({
      messages: [{ role: 'ai', text: '', ts: 1, pending: true }] as ChatMessage[]
    })
    const thinking = wrapper.find('.ai-thinking')
    expect(thinking.exists()).toBe(true)
    expect(thinking.findAll('.ai-thinking-dot')).toHaveLength(3)
    expect(thinking.text()).toContain('思考中…')
    expect(wrapper.find('.ai-typing').exists()).toBe(false)
  })

  it('pending 且已有步骤时提示正在整理结果', async () => {
    const wrapper = await mountChatMain({
      messages: [
        {
          role: 'ai',
          text: '',
          ts: 1,
          pending: true,
          steps: [{ key: 's1', label: '执行查询', status: 'success', tone: 'success', seq: 1 }]
        }
      ] as ChatMessage[]
    })
    expect(wrapper.find('.ai-thinking').text()).toContain('正在整理结果…')
  })

  it('pending 且已有文本时显示输入光标而不是思考态', async () => {
    const wrapper = await mountChatMain({
      messages: [{ role: 'ai', text: '半截回答', ts: 1, pending: true }] as ChatMessage[]
    })
    expect(wrapper.find('.ai-typing').exists()).toBe(true)
    expect(wrapper.find('.ai-thinking').exists()).toBe(false)
    expect(wrapper.text()).toContain('半截回答')
  })
})

describe('AiChatMain 结构化响应', () => {
  it('response 存在时只渲染统一文档正文，并给动作补 messageIndex/runId', async () => {
    const wrapper = await mountChatMain({
      messages: [{
        role: 'ai',
        text: '不应重复渲染的旧正文',
        sql: 'select legacy',
        ts: 1,
        runId: 'run-7',
        response: {
          version: 1,
          role: 'ai',
          intent: 'compose-sql',
          executionPolicy: { mode: 'read-only' },
          blocks: [{ id: 'sql-1', type: 'sql', sql: 'select 1', readOnly: true }],
          partial: false
        }
      }] as ChatMessage[]
    })

    const document = wrapper.findComponent(AiResponseDocument)
    expect(document.exists()).toBe(true)
    expect(wrapper.findComponent(AiMessageContent).exists()).toBe(false)
    expect(wrapper.text()).toContain('select 1')
    expect(wrapper.text()).not.toContain('不应重复渲染的旧正文')
    expect(wrapper.text()).not.toContain('select legacy')

    document.vm.$emit('action', { id: 'execute-sql', blockId: 'sql-1', sql: 'select 1' })
    await nextTick()
    expect(wrapper.emitted('response-action')?.[0]).toEqual([{
      id: 'execute-sql',
      blockId: 'sql-1',
      sql: 'select 1',
      messageIndex: 0,
      runId: 'run-7'
    }])
  })
})

describe('AiRunStatusBar 状态展示', () => {
  it('cancelled 显示"已取消"且无停止按钮', () => {
    const wrapper = mount(AiRunStatusBar, {
      props: { status: 'cancelled' },
      global: chatStubs()
    })
    expect(wrapper.text()).toContain('已取消')
    expect(wrapper.classes()).toContain('is-cancelled')
    expect(wrapper.find('.ai-run-stop').exists()).toBe(false)
  })

  it('creating 显示"正在启动…"，图标旋转且仍可停止', () => {
    const wrapper = mount(AiRunStatusBar, {
      props: { status: 'creating' },
      global: chatStubs()
    })
    expect(wrapper.text()).toContain('正在启动…')
    expect(wrapper.find('.ai-run-icon.is-spin').exists()).toBe(true)
    const stop = wrapper.find('.ai-run-stop')
    expect(stop.exists()).toBe(true)
    expect(stop.attributes('disabled')).toBeUndefined()
  })
})

describe('AiUnifiedPanel run 状态栏挂载', () => {
  /** AiChatMain 换成插槽透传桩，聚焦面板自身的 v-if 接线 */
  const ChatMainStub = defineComponent({
    name: 'AiChatMain',
    emits: ['send', 'response-action'],
    setup: (_, { slots }) => () =>
      h('div', { class: 'ai-chat-main-stub' }, [slots['run-status']?.(), slots['input-context']?.()])
  })
  const SessionListStub = defineComponent({
    name: 'AiSessionList',
    emits: ['load-session', 'delete-session'],
    setup: () => () => h('div', { class: 'ai-session-list-stub' })
  })

  async function mountPanel(props: Record<string, unknown> = {}) {
    const AiUnifiedPanel = (await import('../../components/workbench/AiUnifiedPanel.vue')).default
    return mount(AiUnifiedPanel, {
      props: {
        collapsed: false,
        width: 360,
        sessions: [],
        currentSessionId: 'sess-1',
        messages: [],
        contextSummary: { primary: 'demo', secondary: '' },
        prompt: '',
        generating: false,
        contextPanelCollapsed: true,
        ...props
      },
      global: {
        stubs: {
          ElTooltip: TooltipStub,
          ElIcon: IconStub,
          ElPopover: PopoverStub,
          AiChatMain: ChatMainStub,
          AiContextPanel: true,
          AiSessionList: SessionListStub
        }
      }
    })
  }

  it('agentStatus 为 idle 或未传时不渲染 run 状态栏', async () => {
    const noStatus = await mountPanel()
    expect(noStatus.find('.ai-run-status').exists()).toBe(false)

    const idle = await mountPanel({ agentStatus: 'idle' })
    expect(idle.find('.ai-run-status').exists()).toBe(false)
  })

  it('agentStatus 非 idle 时渲染状态栏并把取消透传为 cancel-run', async () => {
    const wrapper = await mountPanel({ agentStatus: 'running', agentTurn: 1, agentMaxTurns: 12 })
    const bar = wrapper.findComponent(AiRunStatusBar)
    expect(bar.exists()).toBe(true)
    expect(bar.props('status')).toBe('running')
    await wrapper.find('.ai-run-stop').trigger('click')
    expect(wrapper.emitted('cancel-run')).toHaveLength(1)
  })

  it('只透传正式 answerMode/action，拒绝 legacy mode 载荷', async () => {
    const wrapper = await mountPanel()
    const chat = wrapper.findComponent(ChatMainStub)
    chat.vm.$emit('send', { mode: 'agent', action: 'query' })
    chat.vm.$emit('send', { answerMode: 'draft', action: 'generateNoExec' })
    await nextTick()
    expect(wrapper.emitted('send')).toEqual([[{ answerMode: 'draft', action: 'generateNoExec' }]])
  })

  it('响应动作按 allowlist 清洗字段，不透传任意属性', async () => {
    const wrapper = await mountPanel()
    wrapper.findComponent(ChatMainStub).vm.$emit('response-action', {
      id: 'open-object',
      messageIndex: 2,
      runId: 'run-2',
      secret: 'drop-me',
      item: {
        name: 'users',
        objectType: 'table',
        database: 'demo',
        schema: 'public',
        injected: 'drop-me'
      }
    })
    await nextTick()
    expect(wrapper.emitted('response-action')?.[0]).toEqual([{
      id: 'open-object',
      messageIndex: 2,
      runId: 'run-2',
      item: { name: 'users', objectType: 'table', database: 'demo', schema: 'public' }
    }])
  })

  it('generating 时禁用新建和历史按钮，并拒绝会话列表事件', async () => {
    const wrapper = await mountPanel({
      generating: true,
      sessions: [{ id: 'sess-2', title: '历史会话', createdAt: 1, updatedAt: 1, messages: [] }]
    })
    const newButton = wrapper.find('.ai-header-btn.is-primary')
    const historyButton = wrapper.find('[title="AI 运行中不可切换会话"]')
    expect(newButton.attributes('disabled')).toBeDefined()
    expect(historyButton.attributes('disabled')).toBeDefined()

    await newButton.trigger('click')
    const list = wrapper.findComponent(SessionListStub)
    list.vm.$emit('load-session', 'sess-2')
    list.vm.$emit('delete-session', 'sess-2')
    await nextTick()
    expect(wrapper.emitted('new-session')).toBeUndefined()
    expect(wrapper.emitted('load-session')).toBeUndefined()
    expect(wrapper.emitted('delete-session')).toBeUndefined()
  })

  it('非生成态正常透传新建、加载和删除会话', async () => {
    const wrapper = await mountPanel()
    await wrapper.find('.ai-header-btn.is-primary').trigger('click')
    const list = wrapper.findComponent(SessionListStub)
    list.vm.$emit('load-session', 'sess-2')
    list.vm.$emit('delete-session', 'sess-2')
    await nextTick()
    expect(wrapper.emitted('new-session')).toHaveLength(1)
    expect(wrapper.emitted('load-session')).toEqual([['sess-2']])
    expect(wrapper.emitted('delete-session')).toEqual([['sess-2']])
  })
})

describe('AiChatMain 自动滚动', () => {
  const baseMessages: ChatMessage[] = [
    { role: 'user', text: '查一下订单', ts: 1 },
    { role: 'ai', text: '第一段', ts: 2, pending: true }
  ]

  it('流式追加且用户未上滚时自动跟随底部', async () => {
    const wrapper = await mountChatMain({ messages: baseMessages })
    const list = wrapper.find('.ai-chat-list')
    const el = list.element as HTMLElement
    mockScrollMetrics(el)
    await nextTick()
    await nextTick()
    // 挂载后 jumpToBottom 已经贴底
    expect(el.scrollTop).toBe(1000)

    // 内容变多（滚动区域变高）后再追加 token，仍应贴到新底部
    mockScrollMetrics(el, { scrollHeight: 1500 })
    await wrapper.setProps({
      messages: [baseMessages[0], { ...baseMessages[1], text: '第一段第二段' }]
    })
    await nextTick()
    await nextTick()
    expect(el.scrollTop).toBe(1500)
  })

  it('用户上滚后暂停跟随并显示回到底部按钮，点击后恢复跟随', async () => {
    const wrapper = await mountChatMain({ messages: baseMessages })
    const list = wrapper.find('.ai-chat-list')
    const el = list.element as HTMLElement
    mockScrollMetrics(el)
    await nextTick()
    await nextTick()
    expect(el.scrollTop).toBe(1000)

    // 用户向上翻历史：明显上滚 → 暂停自动跟随，悬浮按钮出现
    el.scrollTop = 400
    await list.trigger('scroll')
    expect(wrapper.find('.ai-scroll-bottom').exists()).toBe(true)

    // 暂停期间流式追加不得把用户拽回底部
    await wrapper.setProps({
      messages: [baseMessages[0], { ...baseMessages[1], text: '第一段第二段第三段' }]
    })
    await nextTick()
    await nextTick()
    expect(el.scrollTop).toBe(400)

    // 点击回到底部：贴底、按钮消失、恢复跟随
    await wrapper.find('.ai-scroll-bottom').trigger('click')
    await nextTick()
    await nextTick()
    expect(el.scrollTop).toBe(1000)
    expect(wrapper.find('.ai-scroll-bottom').exists()).toBe(false)

    mockScrollMetrics(el, { scrollHeight: 1600 })
    await wrapper.setProps({
      messages: [baseMessages[0], { ...baseMessages[1], text: '第一段第二段第三段第四段' }]
    })
    await nextTick()
    await nextTick()
    expect(el.scrollTop).toBe(1600)
  })

  it('切换会话后回到底部，不继承上个会话的上滚暂停', async () => {
    const wrapper = await mountChatMain({ messages: baseMessages })
    const list = wrapper.find('.ai-chat-list')
    const el = list.element as HTMLElement
    mockScrollMetrics(el)
    await nextTick()
    await nextTick()

    el.scrollTop = 300
    await list.trigger('scroll')
    expect(wrapper.find('.ai-scroll-bottom').exists()).toBe(true)

    await wrapper.setProps({ currentSessionId: 'sess-2' })
    await nextTick()
    await nextTick()
    expect(el.scrollTop).toBe(1000)
    expect(wrapper.find('.ai-scroll-bottom').exists()).toBe(false)
  })
})

describe('AiChatMain 回答方式记忆', () => {
  it('展示四种回答方式，选择 Agent 后持久化并下发给输入区', async () => {
    const wrapper = await mountChatMain()
    const options = wrapper.findAll('.ai-mode-option')
    // 选项 DOM 文本是 label + badge 拼接；期望值取自 AI_CHAT_MODE_META，
    // 顺序仍严格断言（auto → query → draft → agent），模式改名不会再次失配。
    expect(options.map(option => option.text())).toEqual(
      (['auto', 'query', 'draft', 'agent'] as const).map(
        m => `${AI_CHAT_MODE_META[m].label}${AI_CHAT_MODE_META[m].badge ?? ''}`
      )
    )

    await wrapper.find('.ai-mode-option.is-advanced').trigger('click')
    expect(localStorage.getItem(AI_CHAT_MODE_STORAGE_KEY)).toBe('agent')
    expect(wrapper.findComponent(AiChatComposer).props('answerMode')).toBe('agent')
    expect(wrapper.find('.ai-composer-chip').text()).toContain(AI_CHAT_MODE_META.agent.label)
  })

  it('重新挂载时从 localStorage 恢复上次回答方式', async () => {
    localStorage.setItem(AI_CHAT_MODE_STORAGE_KEY, 'agent')
    const wrapper = await mountChatMain()
    expect(wrapper.findComponent(AiChatComposer).props('answerMode')).toBe('agent')
  })

  it('localStorage 里的非法值回落到 auto', async () => {
    localStorage.setItem(AI_CHAT_MODE_STORAGE_KEY, 'not-a-mode')
    const wrapper = await mountChatMain()
    expect(wrapper.findComponent(AiChatComposer).props('answerMode')).toBe('auto')
  })

  it('localStorage 里的旧 ask 值迁移为 draft', async () => {
    localStorage.setItem(AI_CHAT_MODE_STORAGE_KEY, 'ask')
    const wrapper = await mountChatMain()
    expect(wrapper.findComponent(AiChatComposer).props('answerMode')).toBe('draft')
  })
})
