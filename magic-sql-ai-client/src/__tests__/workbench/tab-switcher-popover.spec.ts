import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { defineComponent, h, nextTick, ref } from 'vue'
import TabSwitcherPopover from '../../components/workbench/TabSwitcherPopover.vue'
import type { SqlTabState } from '../../stores/tabs'

const PopoverStub = defineComponent({
  name: 'ElPopover',
  props: { visible: Boolean },
  emits: ['update:visible', 'show'],
  setup: (_, { slots }) => () => h('div', { class: 'popover-stub' }, [slots.reference?.(), slots.default?.()])
})

const InputStub = defineComponent({
  name: 'ElInput',
  inheritAttrs: false,
  props: { modelValue: { type: String, default: '' } },
  emits: ['update:modelValue'],
  setup(props, { attrs, emit, expose }) {
    const input = ref<HTMLInputElement | null>(null)
    expose({ focus: () => input.value?.focus() })
    return () => h('input', {
      ...attrs,
      ref: input,
      value: props.modelValue,
      onInput: (event: Event) => emit('update:modelValue', (event.target as HTMLInputElement).value)
    })
  }
})

const DIconStub = defineComponent({ name: 'DIcon', setup: () => () => h('i', { class: 'd-icon-stub' }) })

function makeTab(id: string, patch: Partial<SqlTabState> = {}): SqlTabState {
  return {
    id,
    title: id,
    mode: 'query',
    sql: '',
    savedSql: '',
    connectionId: null,
    database: '',
    modelUri: `inmemory://${id}`,
    viewStateJson: null,
    running: false,
    lastExecution: null,
    resultState: { breadcrumb: '', kind: 'grid', columns: [], rows: [] },
    resultSets: [],
    activeResultSetIndex: 0,
    executionMessages: [],
    resultRuns: [],
    dataViewMode: 'grid',
    activeResultTab: 'data',
    resultSearch: '',
    resultPage: 1,
    resultPageSize: 100,
    resultSort: null,
    showDataTab: false,
    showTableListTab: false,
    createdAt: Number(id.replace(/\D/g, '')) || 1,
    ...patch
  }
}

function mountSwitcher(props: Record<string, unknown> = {}) {
  const tabs = [
    makeTab('tab-1', { title: 'Orders', connectionId: 1, database: 'sales', schemaName: 'public' }),
    makeTab('tab-2', { title: 'Customer report', mode: 'script', sql: 'select 1', running: true }),
    makeTab('tab-3', { title: 'Analytics', mode: 'data', connectionId: 2, database: 'warehouse' })
  ]
  return mount(TabSwitcherPopover, {
    props: {
      tabs,
      recentTabIds: ['tab-2', 'tab-1', 'missing'],
      activeTabId: 'tab-1',
      connectionNames: { '1': 'Production', '2': 'Analytics DB' },
      ...props
    },
    global: { stubs: { ElPopover: PopoverStub, ElInput: InputStub, DIcon: DIconStub } },
    attachTo: document.body
  })
}

beforeEach(() => {
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

describe('TabSwitcherPopover', () => {
  it('按 MRU 排序并展示当前、未保存、运行中、模式和连接上下文', () => {
    const wrapper = mountSwitcher()
    const items = wrapper.findAll('[data-testid="tab-switcher-item"]')

    expect(items.map(item => item.attributes('data-tab-id'))).toEqual(['tab-2', 'tab-1', 'tab-3'])
    expect(wrapper.get('[data-testid="tab-switcher-trigger"]').text()).toContain('3')
    expect(items[0].text()).toContain('运行中')
    expect(items[0].text()).toContain('未保存')
    expect(items[0].text()).toContain('脚本')
    expect(items[1].attributes('aria-selected')).toBe('true')
    expect(items[1].text()).toContain('Production / sales / public')
  })

  it('可按标题、模式、连接、database 和 schema 组合搜索', async () => {
    const wrapper = mountSwitcher()
    const search = wrapper.get('[data-testid="tab-switcher-search"]')

    await search.setValue('production public')
    expect(wrapper.findAll('[data-testid="tab-switcher-item"]').map(item => item.text())).toEqual([
      expect.stringContaining('Orders')
    ])

    await search.setValue('data warehouse')
    expect(wrapper.findAll('[data-testid="tab-switcher-item"]').map(item => item.text())).toEqual([
      expect.stringContaining('Analytics')
    ])

    await search.setValue('not-found')
    expect(wrapper.get('[data-testid="tab-switcher-empty"]').text()).toContain('没有匹配的标签')
  })

  it('打开时聚焦搜索，键盘循环选择并在 Escape 后把焦点还给触发器', async () => {
    const wrapper = mountSwitcher()
    const popover = wrapper.findComponent(PopoverStub)
    popover.vm.$emit('update:visible', true)
    popover.vm.$emit('show')
    await nextTick()
    await nextTick()

    expect(document.activeElement).toBe(wrapper.get('[data-testid="tab-switcher-search"]').element)
    expect(wrapper.get('[data-testid="tab-switcher-trigger"]').attributes('aria-expanded')).toBe('true')

    const panel = wrapper.get('[data-testid="tab-switcher-popover"]')
    await panel.trigger('keydown', { key: 'ArrowDown' })
    await panel.trigger('keydown', { key: 'Enter' })
    expect(wrapper.emitted('select')).toEqual([['tab-1']])

    popover.vm.$emit('update:visible', true)
    await panel.trigger('keydown', { key: 'Escape' })
    await nextTick()
    expect(document.activeElement).toBe(wrapper.get('[data-testid="tab-switcher-trigger"]').element)
  })

  it('项点击发出 select，关闭按钮发出 close，运行中标签禁止关闭', async () => {
    const wrapper = mountSwitcher()
    const items = wrapper.findAll('[data-testid="tab-switcher-item"]')
    await items[2].trigger('click')
    expect(wrapper.emitted('select')).toEqual([['tab-3']])

    const closeButtons = wrapper.findAll('[data-testid="tab-switcher-close"]')
    expect(closeButtons[0].attributes('disabled')).toBeDefined()
    await closeButtons[0].trigger('click')
    expect(wrapper.emitted('close')).toBeUndefined()

    await closeButtons[1].trigger('click')
    expect(wrapper.emitted('close')).toEqual([['tab-1']])
    expect(closeButtons[1].attributes('aria-label')).toContain('Orders')
  })
})
