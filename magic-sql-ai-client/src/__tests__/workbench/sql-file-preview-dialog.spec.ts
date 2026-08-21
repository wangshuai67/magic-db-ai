import { mount } from '@vue/test-utils'
import { defineComponent, h } from 'vue'
import { describe, expect, it } from 'vitest'
import SqlFilePreviewDialog from '../../components/workbench/SqlFilePreviewDialog.vue'

const DialogStub = defineComponent({
  name: 'ElDialog',
  props: { modelValue: Boolean, title: String },
  emits: ['update:modelValue'],
  setup(props, { slots }) {
    return () => props.modelValue
      ? h('section', { class: 'dialog-stub', 'data-title': props.title }, [slots.default?.(), slots.footer?.()])
      : null
  },
})

const ButtonStub = defineComponent({
  name: 'ElButton',
  props: { disabled: Boolean },
  emits: ['click'],
  setup(props, { slots, emit }) {
    return () => h('button', { disabled: props.disabled, onClick: () => emit('click') }, slots.default?.())
  },
})

function mountDialog(props: Record<string, unknown> = {}) {
  return mount(SqlFilePreviewDialog, {
    props: {
      visible: true,
      title: 'daily.sql',
      content: 'select * from orders',
      source: 'C:/sql/reports/daily.sql',
      size: 1536,
      mtimeMs: new Date('2026-08-20T10:00:00Z').getTime(),
      ...props,
    },
    global: { stubs: { ElDialog: DialogStub, ElButton: ButtonStub } },
  })
}

describe('SqlFilePreviewDialog', () => {
  it('shows title, source, local metadata, and read-only SQL content', () => {
    const wrapper = mountDialog()

    expect(wrapper.get('.dialog-stub').attributes('data-title')).toBe('daily.sql')
    expect(wrapper.get('.sql-file-preview-source').text()).toBe('C:/sql/reports/daily.sql')
    expect(wrapper.get('.sql-file-preview-details').text()).toContain('1.5 KB')
    expect(wrapper.get('.sql-file-preview-code code').text()).toBe('select * from orders')
    expect(wrapper.find('textarea').exists()).toBe(false)
  })

  it('shows the truncated notice and emits open-in-editor', async () => {
    const wrapper = mountDialog({ truncated: true })

    expect(wrapper.get('[data-testid="sql-preview-truncated"]').text()).toContain('20 KB')
    await wrapper.findAll('button')[1].trigger('click')
    expect(wrapper.emitted('open-in-editor')).toEqual([[]])
  })

  it('renders loading and error states while disabling open', async () => {
    const loading = mountDialog({ loading: true })
    expect(loading.get('[data-testid="sql-preview-loading"]').text()).toContain('正在加载')
    expect(loading.findAll('button')[1].attributes('disabled')).toBeDefined()

    await loading.setProps({ loading: false, error: 'read failed' })
    expect(loading.get('[data-testid="sql-preview-error"]').text()).toBe('read failed')
    expect(loading.findAll('button')[1].attributes('disabled')).toBeDefined()
  })
})
