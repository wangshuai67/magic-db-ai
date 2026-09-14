import { mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick } from 'vue'
import AiPromptBar from '../../components/ai/AiPromptBar.vue'
import AiTableDesignCard from '../../components/ai/AiTableDesignCard.vue'
import AiQuickResponseCard from '../../components/ai/AiQuickResponseCard.vue'
import AiMiniToolbar from '../../components/ai/AiMiniToolbar.vue'
import AiContextPanel from '../../components/workbench/AiContextPanel.vue'
import AiSessionList from '../../components/workbench/AiSessionList.vue'
import type { AiSession } from '../../composables/useAiSession'

const mocks = vi.hoisted(() => ({
  generateSqlStreamMock: vi.fn(),
  designTableMock: vi.fn(),
  messageWarningMock: vi.fn(),
  messageErrorMock: vi.fn(),
  messageSuccessMock: vi.fn()
}))

vi.mock('../../api/ai', () => ({
  generateSqlStream: mocks.generateSqlStreamMock,
  designTable: mocks.designTableMock
}))

vi.mock('element-plus', () => ({
  ElMessage: {
    warning: mocks.messageWarningMock,
    error: mocks.messageErrorMock,
    success: mocks.messageSuccessMock
  }
}))

vi.mock('../../composables/useAiAnimation', () => ({
  useStreamingText: (source: { value: string }) => ({
    displayText: source,
    flush: vi.fn()
  })
}))

vi.mock('@/utils/sqlFormatter', () => ({
  smartFormatSql: (value: string) => value.trim().toUpperCase(),
  cleanMarkdownCodeBlock: (value: string) => value.replace(/^```sql\s*/i, '').replace(/```$/i, '').trim()
}))

const IconStub = defineComponent({
  name: 'IconStub',
  setup(_, { slots }) {
    return () => h('i', { class: 'icon-stub' }, slots.default?.())
  }
})

const ButtonStub = defineComponent({
  name: 'ElButton',
  props: ['disabled', 'text', 'size', 'type', 'plain', 'circle', 'icon'],
  emits: ['click'],
  setup(props, { slots, emit }) {
    return () => h(
      'button',
      {
        class: 'el-button-stub',
        disabled: props.disabled,
        onClick: (event: MouseEvent) => emit('click', event)
      },
      slots.default?.() ?? ''
    )
  }
})

const InputStub = defineComponent({
  name: 'ElInput',
  props: ['modelValue'],
  emits: ['update:modelValue'],
  setup(props, { emit }) {
    return () => h('input', {
      class: 'el-input-stub',
      value: props.modelValue,
      onInput: (event: Event) => emit('update:modelValue', (event.target as HTMLInputElement).value)
    })
  }
})

const TooltipStub = defineComponent({
  name: 'ElTooltip',
  setup(_, { slots }) {
    return () => h('span', slots.default?.())
  }
})

const ScrollbarStub = defineComponent({
  name: 'ElScrollbar',
  setup(_, { slots }) {
    return () => h('div', { class: 'el-scrollbar-stub' }, slots.default?.())
  }
})

function globalStubs() {
  return {
    stubs: {
      ElIcon: IconStub,
      ElButton: ButtonStub,
      ElInput: InputStub,
      ElTooltip: TooltipStub,
      ElScrollbar: ScrollbarStub,
      RefreshRight: IconStub,
      Bottom: IconStub,
      DocumentAdd: IconStub,
      DocumentCopy: IconStub,
      Delete: IconStub,
      Plus: IconStub,
      Search: IconStub,
      ArrowDown: IconStub,
      AiResponseCard: defineComponent({
        name: 'AiResponseCard',
        props: ['sql', 'loading'],
        emits: ['insert', 'append', 'newTab', 'replace', 'close'],
        setup(props, { emit }) {
          return () => h('div', { class: 'ai-response-card-stub' }, [
            h('pre', String(props.sql ?? '')),
            h('button', { class: 'stub-replace', onClick: () => emit('replace', props.sql) }, 'replace')
          ])
        }
      }),
      AiTableDesignCard: true
    }
  }
}

describe('AiMiniToolbar', () => {
  it('emits toolbar actions from each quick operation button', async () => {
    const wrapper = mount(AiMiniToolbar)

    const buttons = wrapper.findAll('.ai-mini-btn')
    expect(buttons).toHaveLength(4)

    await buttons[0].trigger('click')
    await buttons[1].trigger('click')
    await buttons[2].trigger('click')
    await buttons[3].trigger('click')

    expect(wrapper.emitted('explain')).toHaveLength(1)
    expect(wrapper.emitted('optimize')).toHaveLength(1)
    expect(wrapper.emitted('rewrite')).toHaveLength(1)
    expect(wrapper.emitted('risk')).toHaveLength(1)
  })
})

describe('AiQuickResponseCard', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('renders loading state before streamed content arrives', () => {
    const wrapper = mount(AiQuickResponseCard, {
      props: {
        visible: true,
        actionType: 'explain',
        content: '',
        loading: true
      },
      global: globalStubs()
    })

    expect(wrapper.find('.ai-quick-loading').exists()).toBe(true)
    expect(wrapper.find('.ai-quick-actions').exists()).toBe(false)
  })

  it('disables all DDL actions when the generated DDL is incomplete', () => {
    const wrapper = mount(AiTableDesignCard, {
      props: {
        visible: true,
        actionType: 'design-table',
        result: {
          ddl: 'CREATE TABLE users (id INT, name VARCHAR(50)',
          rawResponse: '```sql\nCREATE TABLE users (id INT, name VARCHAR(50)\n```',
          explanation: 'incomplete',
          columns: [],
          tables: []
        },
        loading: false
      } as any,
      global: globalStubs()
    })

    expect(wrapper.find('.design-ddl-warning').text()).toContain('DDL 不完整')
    const buttons = wrapper.findAll('.design-actions button')
    expect(buttons).toHaveLength(4)
    expect(buttons.every(button => button.attributes('disabled') !== undefined)).toBe(true)
  })

  it('formats SQL actions and emits replace, append, newTab, and close', async () => {
    const wrapper = mount(AiQuickResponseCard, {
      props: {
        visible: true,
        actionType: 'rewrite',
        content: '```sql\nselect * from users\n```',
        loading: false
      },
      global: globalStubs()
    })

    const buttons = wrapper.findAll('.ai-quick-actions .el-button-stub')
    await buttons[0].trigger('click')
    await buttons[1].trigger('click')
    await buttons[2].trigger('click')
    await buttons[3].trigger('click')

    expect(wrapper.emitted('replace')?.[0]).toEqual(['SELECT * FROM USERS'])
    expect(wrapper.emitted('append')?.[0]).toEqual(['SELECT * FROM USERS'])
    expect(wrapper.emitted('newTab')?.[0]).toEqual(['SELECT * FROM USERS'])
    expect(wrapper.emitted('close')).toHaveLength(3)
  })
})


describe('AiPromptBar', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('hides prompt context and warns when no data source is selected', async () => {
    const wrapper = mount(AiPromptBar, {
      props: {
        visible: true,
        mode: 'generate-sql',
        context: {
          dbType: 'MYSQL',
          dataSourceName: 'local',
          databaseName: 'demo'
        }
      },
      global: globalStubs()
    })

    await wrapper.find('textarea.ai-prompt-input').setValue('list all users')
    await wrapper.find('button.ai-prompt-submit').trigger('click')

    expect(wrapper.text()).not.toContain('MYSQL')
    expect(wrapper.text()).not.toContain('local')
    expect(mocks.messageWarningMock).toHaveBeenCalledOnce()
    expect(mocks.generateSqlStreamMock).not.toHaveBeenCalled()
  })

  it('accumulates stream tokens and keeps streamed content over complete payload fallback', async () => {
    const abortMock = vi.fn()
    mocks.generateSqlStreamMock.mockImplementation((_params, callbacks) => {
      callbacks.onToken('select ')
      callbacks.onToken('* from users')
      callbacks.onComplete({ sql: 'fallback sql' })
      return { abort: abortMock }
    })

    const wrapper = mount(AiPromptBar, {
      props: {
        visible: true,
        mode: 'generate-sql',
        context: {
          dataSourceId: 7,
          dbType: 'MYSQL',
          databaseName: 'demo',
          schemaContext: 'users(id,name)'
        }
      },
      global: globalStubs()
    })

    await wrapper.find('textarea.ai-prompt-input').setValue('list users')
    await wrapper.find('button.ai-prompt-submit').trigger('click')
    await nextTick()

    expect(mocks.generateSqlStreamMock).toHaveBeenCalledWith(
      expect.objectContaining({
        dataSourceId: 7,
        databaseName: 'demo',
        description: 'list users',
        dbType: 'MYSQL',
        schemaContext: 'users(id,name)'
      }),
      expect.any(Object)
    )
    expect(wrapper.find('.ai-response-card-stub').text()).toContain('select * from users')
    expect(wrapper.find('.ai-response-card-stub').text()).not.toContain('fallback sql')
  })

  it('submits with Enter without showing a shortcut on the generate button', async () => {
    mocks.generateSqlStreamMock.mockReturnValue({ abort: vi.fn() })

    const wrapper = mount(AiPromptBar, {
      props: {
        visible: true,
        mode: 'generate-sql',
        context: { dataSourceId: 7, dbType: 'MYSQL' }
      },
      global: globalStubs()
    })

    const input = wrapper.find('textarea.ai-prompt-input')
    await input.setValue('list active users')
    expect(wrapper.find('button.ai-prompt-submit').text()).toBe('生成')
    await input.trigger('keydown', { key: 'Enter' })

    expect(mocks.generateSqlStreamMock).toHaveBeenCalledWith(
      expect.objectContaining({ description: 'list active users' }),
      expect.any(Object)
    )
  })

  it('aborts the active stream when the prompt bar is hidden', async () => {
    const abortMock = vi.fn()
    mocks.generateSqlStreamMock.mockReturnValue({ abort: abortMock })

    const wrapper = mount(AiPromptBar, {
      props: {
        visible: true,
        mode: 'generate-sql',
        context: { dataSourceId: 7 }
      },
      global: globalStubs()
    })

    await wrapper.find('textarea.ai-prompt-input').setValue('generate a report')
    await wrapper.find('button.ai-prompt-submit').trigger('click')
    await wrapper.setProps({ visible: false })

    expect(abortMock).toHaveBeenCalledOnce()
  })
})

describe('AiContextPanel', () => {
  it('shows connection, SQL and result context and emits import actions', async () => {
    const longSql = ['select * from users', 'where status = 1', 'order by id', 'limit 20'].join('\n')
    const wrapper = mount(AiContextPanel, {
      props: {
        collapsed: false,
        connection: { name: 'main', dbType: 'POSTGRESQL' },
        database: 'prod',
        currentSql: longSql,
        resultSummary: { rows: 42, cols: 3, columns: ['id', 'name', 'status'] }
      },
      global: globalStubs()
    })

    expect(wrapper.text()).toContain('main')
    expect(wrapper.text()).toContain('POSTGRESQL')
    expect(wrapper.text()).toContain('prod')
    expect(wrapper.find('.context-sql').text()).toContain('select * from users')

    await wrapper.find('.context-toggle').trigger('click')
    await wrapper.findAll('.el-button-stub')[0].trigger('click')
    await wrapper.findAll('.el-button-stub')[1].trigger('click')

    expect(wrapper.emitted('update:collapsed')?.[0]).toEqual([true])
    expect(wrapper.emitted('import-sql')).toHaveLength(1)
    expect(wrapper.emitted('import-result')).toHaveLength(1)
  })
})

describe('AiSessionList', () => {
  const now = new Date('2026-06-29T12:00:00+08:00').getTime()
  const sessions: AiSession[] = [
    {
      id: 'older',
      title: 'Explain orders',
      createdAt: now - 20_000,
      updatedAt: now - 20_000,
      messages: [{ role: 'user', text: 'orders question', ts: now - 20_000 }]
    },
    {
      id: 'newer',
      title: 'Generate users',
      createdAt: now - 10_000,
      updatedAt: now - 10_000,
      messages: [{ role: 'ai', text: 'select * from users', sql: 'select * from users', ts: now - 10_000 }]
    }
  ]

  it('sorts sessions, filters by message SQL, and emits load/delete', async () => {
    vi.setSystemTime(now)
    const wrapper = mount(AiSessionList, {
      props: {
        sessions,
        currentSessionId: 'newer'
      },
      global: globalStubs()
    })

    expect(wrapper.findAll('.session-item')[0].classes()).toContain('active')

    expect(wrapper.find('.session-sidebar-header').text()).toContain('2 条')

    await wrapper.find('.el-input-stub').setValue('select')
    await nextTick()

    expect(wrapper.findAll('.session-item')).toHaveLength(1)
    expect(wrapper.find('.session-item-title').text()).toContain('Generate users')

    await wrapper.find('.session-item').trigger('click')
    await wrapper.find('.session-del-btn').trigger('click')

    expect(wrapper.emitted('load-session')?.[0]).toEqual(['newer'])
    expect(wrapper.emitted('delete-session')?.[0]).toEqual(['newer'])
    vi.useRealTimers()
  })
})
