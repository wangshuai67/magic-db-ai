import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick } from 'vue'
import SqlCompatRewrite from '@/components/tools/SqlCompatRewrite.vue'
import type { SqlRewriteResult } from '@/api/migration'

const mocks = vi.hoisted(() => ({
  rewriteSql: vi.fn(),
  messageSuccess: vi.fn(),
  messageError: vi.fn()
}))

vi.mock('@/api/migration', () => ({
  rewriteSql: mocks.rewriteSql
}))

vi.mock('vue-i18n', () => ({
  useI18n: () => ({ t: (key: string) => key })
}))

vi.mock('element-plus', () => ({
  ElMessage: {
    success: mocks.messageSuccess,
    error: mocks.messageError
  }
}))

const PassthroughStub = defineComponent({
  setup(_, { slots }) {
    return () => h('div', slots.default?.())
  }
})

const SelectStub = defineComponent({
  props: ['modelValue'],
  emits: ['update:modelValue', 'change'],
  setup(props, { slots, emit }) {
    return () => h('select', {
      value: props.modelValue,
      onChange: (event: Event) => {
        const value = (event.target as HTMLSelectElement).value
        emit('update:modelValue', value)
        emit('change', value)
      }
    }, slots.default?.())
  }
})

const OptionStub = defineComponent({
  props: ['label', 'value'],
  setup(props) {
    return () => h('option', { value: props.value }, String(props.label))
  }
})

const InputStub = defineComponent({
  props: ['modelValue', 'type'],
  emits: ['update:modelValue'],
  setup(props, { emit }) {
    return () => h(props.type === 'textarea' ? 'textarea' : 'input', {
      value: props.modelValue,
      onInput: (event: Event) => emit('update:modelValue', (event.target as HTMLInputElement).value)
    })
  }
})

const CheckboxStub = defineComponent({
  props: ['modelValue'],
  emits: ['update:modelValue'],
  setup(props, { slots, emit }) {
    return () => h('label', [
      h('input', {
        type: 'checkbox',
        checked: props.modelValue,
        onChange: (event: Event) => emit('update:modelValue', (event.target as HTMLInputElement).checked)
      }),
      slots.default?.()
    ])
  }
})

const ButtonStub = defineComponent({
  props: ['disabled', 'loading'],
  emits: ['click'],
  setup(props, { slots, emit }) {
    return () => h('button', {
      disabled: props.disabled,
      'data-loading': String(Boolean(props.loading)),
      onClick: (event: MouseEvent) => emit('click', event)
    }, slots.default?.())
  }
})

const TagStub = defineComponent({
  props: ['type'],
  setup(props, { slots }) {
    return () => h('span', { class: 'el-tag-stub', 'data-type': props.type }, slots.default?.())
  }
})

const AlertStub = defineComponent({
  setup(_, { slots }) {
    return () => h('div', { class: 'el-alert-stub' }, slots.title?.())
  }
})

const TableStub = defineComponent({
  props: ['data'],
  setup(props) {
    return () => h('div', { class: 'el-table-stub' }, (props.data ?? []).map((row: Record<string, string>) =>
      h('div', { class: 'issue-row' }, [
        row.description,
        row.originalSyntax,
        row.rewrittenSyntax,
        row.confidence
      ].join(' | '))
    ))
  }
})

function resultPayload(overrides: Partial<SqlRewriteResult> = {}): SqlRewriteResult {
  return {
    rewrittenSql: 'SELECT COALESCE(a, 0) FROM t',
    explanation: '已将 Oracle NVL 改写为目标库兼容的 COALESCE。',
    issues: [],
    requiresManualReview: false,
    ...overrides
  }
}

function vm(wrapper: ReturnType<typeof mount>) {
  return wrapper.vm as any
}

function buttonByText(wrapper: ReturnType<typeof mount>, text: string) {
  const button = wrapper.findAll('button').find(item => item.text().trim() === text)
  if (!button) throw new Error(`未找到按钮：${text}`)
  return button
}

function mountComponent() {
  return mount(SqlCompatRewrite, {
    global: {
      stubs: {
        ElForm: PassthroughStub,
        ElFormItem: PassthroughStub,
        ElSelect: SelectStub,
        ElOption: OptionStub,
        ElInput: InputStub,
        ElCheckbox: CheckboxStub,
        ElButton: ButtonStub,
        ElTag: TagStub,
        ElAlert: AlertStub,
        ElTable: TableStub,
        ElTableColumn: true
      }
    }
  })
}

describe('SqlCompatRewrite 信创 SQL 兼容性改写', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.rewriteSql.mockResolvedValue(resultPayload())
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: vi.fn().mockResolvedValue(undefined) }
    })
  })

  it('默认禁用空 SQL，且源库与目标库相同时不发请求', async () => {
    const wrapper = mountComponent()
    const rewriteButton = buttonByText(wrapper, '开始改写')

    expect(vm(wrapper).form.sourceDbType).toBe('ORACLE')
    expect(vm(wrapper).form.targetDbType).toBe('DM')
    expect(rewriteButton.attributes('disabled')).toBeDefined()

    await wrapper.find('textarea').setValue('select 1 from dual')
    vm(wrapper).form.targetDbType = 'ORACLE'
    await nextTick()
    expect(rewriteButton.attributes('disabled')).toBeDefined()

    await rewriteButton.trigger('click')
    expect(mocks.rewriteSql).not.toHaveBeenCalled()
  })

  it('逐字段发送真实请求契约，并在 DOM 展示裸响应结果', async () => {
    mocks.rewriteSql.mockResolvedValue(resultPayload({
      issues: [{
        description: 'NVL 需要转换',
        originalSyntax: 'NVL(a, 0)',
        rewrittenSyntax: 'COALESCE(a, 0)',
        confidence: 'HIGH'
      }]
    }))
    const wrapper = mountComponent()

    await wrapper.find('textarea').setValue('SELECT NVL(a, 0) FROM t')
    vm(wrapper).form.sourceDbType = 'ORACLE'
    vm(wrapper).form.targetDbType = 'DM'
    vm(wrapper).form.objectType = 'VIEW'
    vm(wrapper).form.targetVersion = '8.1'
    vm(wrapper).form.useAi = true
    await nextTick()
    await buttonByText(wrapper, '开始改写').trigger('click')
    await flushPromises()

    expect(mocks.rewriteSql).toHaveBeenCalledOnce()
    expect(mocks.rewriteSql).toHaveBeenCalledWith({
      sourceSql: 'SELECT NVL(a, 0) FROM t',
      sourceDbType: 'ORACLE',
      targetDbType: 'DM',
      objectType: 'VIEW',
      targetVersion: '8.1',
      useAi: true
    })
    expect(wrapper.find('.rewrite-result').exists()).toBe(true)
    expect(wrapper.find('.sql-content').text()).toBe('SELECT COALESCE(a, 0) FROM t')
    expect(wrapper.find('.result-explanation').text()).toContain('已将 Oracle NVL 改写为目标库兼容的 COALESCE。')
    expect(wrapper.find('.result-issues').text()).toContain('兼容性问题明细（1 项）')
    expect(wrapper.find('.issue-row').text()).toContain('NVL 需要转换 | NVL(a, 0) | COALESCE(a, 0) | HIGH')
    expect(wrapper.text()).toContain('自动改写完成')
    expect(mocks.messageSuccess).toHaveBeenCalledWith('改写完成')
  })

  it('空目标版本按 undefined 发送，并展示人工复核提示和问题说明', async () => {
    mocks.rewriteSql.mockResolvedValue(resultPayload({
      rewrittenSql: 'CREATE PACKAGE p AS END;',
      explanation: '包体语法无法自动安全转换。',
      requiresManualReview: true,
      issues: [{
        description: '目标库不支持 Oracle 包体',
        originalSyntax: 'PACKAGE',
        rewrittenSyntax: '需人工拆分',
        confidence: 'LOW'
      }]
    }))
    const wrapper = mountComponent()

    await wrapper.find('textarea').setValue('CREATE PACKAGE p AS END;')
    await buttonByText(wrapper, '开始改写').trigger('click')
    await flushPromises()

    expect(mocks.rewriteSql).toHaveBeenCalledWith({
      sourceSql: 'CREATE PACKAGE p AS END;',
      sourceDbType: 'ORACLE',
      targetDbType: 'DM',
      objectType: 'QUERY',
      targetVersion: undefined,
      useAi: false
    })
    expect(wrapper.text()).toContain('需人工审查')
    expect(wrapper.text()).toContain('包体语法无法自动安全转换。')
    expect(wrapper.text()).toContain('目标库不支持 Oracle 包体')
    expect(wrapper.text()).toContain('需人工拆分')
  })

  it('复制按钮写入改写后的 SQL', async () => {
    const wrapper = mountComponent()
    await wrapper.find('textarea').setValue('select 1')
    await buttonByText(wrapper, '开始改写').trigger('click')
    await flushPromises()

    await buttonByText(wrapper, '复制').trigger('click')

    expect(navigator.clipboard.writeText).toHaveBeenCalledOnce()
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith('SELECT COALESCE(a, 0) FROM t')
    expect(mocks.messageSuccess).toHaveBeenCalledWith('已复制到剪贴板')
  })

  it('失败期间显示 loading，失败后复位且不渲染结果', async () => {
    let rejectRequest!: (error: Error) => void
    mocks.rewriteSql.mockImplementation(() => new Promise((_, reject) => {
      rejectRequest = reject
    }))
    const wrapper = mountComponent()
    await wrapper.find('textarea').setValue('select unsupported()')

    await buttonByText(wrapper, '开始改写').trigger('click')
    await nextTick()
    expect(buttonByText(wrapper, '开始改写').attributes('data-loading')).toBe('true')

    rejectRequest(new Error('目标库版本不支持'))
    await flushPromises()

    expect(buttonByText(wrapper, '开始改写').attributes('data-loading')).toBe('false')
    expect(wrapper.find('.rewrite-result').exists()).toBe(false)
    expect(mocks.messageError).toHaveBeenCalledWith('目标库版本不支持')
  })

  it('切换目标库清空版本，重置按钮恢复完整初始表单并清除结果', async () => {
    const wrapper = mountComponent()
    vm(wrapper).form.targetVersion = '8.1'
    vm(wrapper).form.targetDbType = 'KINGBASE_ES'
    vm(wrapper).onTargetTypeChange()
    await nextTick()
    expect(vm(wrapper).form.targetVersion).toBe('')

    await wrapper.find('textarea').setValue('select 1')
    vm(wrapper).form.objectType = 'FUNCTION'
    vm(wrapper).form.useAi = true
    await buttonByText(wrapper, '开始改写').trigger('click')
    await flushPromises()
    expect(wrapper.find('.rewrite-result').exists()).toBe(true)

    await buttonByText(wrapper, '重置').trigger('click')

    expect(vm(wrapper).form).toEqual({
      sourceSql: '',
      sourceDbType: 'ORACLE',
      targetDbType: 'DM',
      objectType: 'QUERY',
      targetVersion: '',
      useAi: false
    })
    expect((wrapper.find('textarea').element as HTMLTextAreaElement).value).toBe('')
    expect(wrapper.find('.rewrite-result').exists()).toBe(false)
  })
})
