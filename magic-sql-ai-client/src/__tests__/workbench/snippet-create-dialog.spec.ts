import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick } from 'vue'
import { ElMessage } from 'element-plus'
import SnippetCreateDialog from '../../components/workbench/SnippetCreateDialog.vue'

const apiMocks = vi.hoisted(() => ({
  createSnippet: vi.fn(),
  getSnippetCategories: vi.fn()
}))

vi.mock('../../api/snippets', () => ({
  createSnippet: apiMocks.createSnippet,
  getSnippetCategories: apiMocks.getSnippetCategories
}))

const DialogStub = defineComponent({
  name: 'ElDialog',
  props: { modelValue: Boolean },
  emits: ['update:modelValue'],
  setup(props, { slots }) {
    return () => props.modelValue
      ? h('section', { class: 'dialog-stub' }, [slots.default?.(), slots.footer?.()])
      : null
  }
})

const Passthrough = defineComponent({
  setup(_, { slots }) {
    return () => h('div', slots.default?.())
  }
})

const ModelInputStub = defineComponent({
  inheritAttrs: false,
  props: { modelValue: { type: String, default: '' } },
  emits: ['update:modelValue'],
  setup(props, { attrs, emit }) {
    return () => h(attrs.type === 'textarea' ? 'textarea' : 'input', {
      ...attrs,
      value: props.modelValue,
      onInput: (event: Event) => emit('update:modelValue', (event.target as HTMLInputElement).value)
    })
  }
})

const ButtonStub = defineComponent({
  inheritAttrs: false,
  setup(_, { attrs, slots }) {
    return () => h('button', { ...attrs }, slots.default?.())
  }
})

function mountDialog() {
  return mount(SnippetCreateDialog, {
    props: {
      visible: false,
      initialContent: '',
      dataSourceId: 7
    },
    global: {
      stubs: {
        ElDialog: DialogStub,
        ElForm: Passthrough,
        ElFormItem: Passthrough,
        ElInput: ModelInputStub,
        ElSelect: ModelInputStub,
        ElOption: true,
        ElButton: ButtonStub
      }
    }
  })
}

describe('SnippetCreateDialog', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    apiMocks.getSnippetCategories.mockResolvedValue({ data: ['常用查询', '性能分析'] })
    apiMocks.createSnippet.mockResolvedValue({ data: { id: 101 } })
    vi.spyOn(ElMessage, 'warning').mockImplementation(() => ({ close: vi.fn() } as any))
    vi.spyOn(ElMessage, 'success').mockImplementation(() => ({ close: vi.fn() } as any))
    vi.spyOn(ElMessage, 'error').mockImplementation(() => ({ close: vi.fn() } as any))
  })

  it('prefills and saves the selected SQL without changing its whitespace', async () => {
    const selectedSql = '  SELECT id, name\nFROM users\nWHERE status = 1;\n'
    const wrapper = mountDialog()

    await wrapper.setProps({ visible: true, initialContent: selectedSql })
    await nextTick()
    await flushPromises()

    expect((wrapper.get('[data-testid="snippet-content"]').element as HTMLInputElement).value).toBe(selectedSql)

    await wrapper.get('[data-testid="snippet-title"]').setValue('启用用户查询')
    await wrapper.get('[data-testid="snippet-tags"]').setValue('用户,状态')
    await wrapper.get('[data-testid="snippet-save"]').trigger('click')
    await flushPromises()

    expect(apiMocks.createSnippet).toHaveBeenCalledWith({
      title: '启用用户查询',
      content: selectedSql,
      category: '常用查询',
      tags: '用户,状态',
      dataSourceId: 7
    })
    expect(ElMessage.success).toHaveBeenCalledWith('代码片段已保存')
    expect(wrapper.emitted('saved')).toEqual([[]])
    expect(wrapper.emitted('update:visible')).toContainEqual([false])
  })
})
