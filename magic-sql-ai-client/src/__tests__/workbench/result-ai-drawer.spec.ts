import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import { defineComponent, h } from 'vue'
import ResultAiDrawer from '../../components/workbench/ResultAiDrawer.vue'
import type { AiResponseDocument } from '../../lib/ai/aiResponse'
import type { AiContextSnapshot } from '../../types/ai-context'

const Passthrough = defineComponent({
  setup(_, { slots }) {
    return () => h('div', [slots.default?.(), slots.dropdown?.(), slots.title?.()])
  }
})

const DrawerStub = defineComponent({
  props: ['modelValue'],
  emits: ['close'],
  setup(_, { slots }) {
    return () => h('div', { class: 'drawer-stub' }, [slots.default?.(), slots.footer?.()])
  }
})

const ButtonStub = defineComponent({
  props: ['disabled', 'loading'],
  emits: ['click'],
  setup(props, { slots, emit }) {
    return () => h('button', {
      class: 'el-button-stub',
      disabled: props.disabled,
      onClick: (event: MouseEvent) => emit('click', event)
    }, slots.default?.())
  }
})

const InputStub = defineComponent({
  props: ['modelValue'],
  emits: ['update:modelValue'],
  setup(props, { emit }) {
    return () => h('textarea', {
      class: 'el-input-stub',
      value: props.modelValue,
      onInput: (event: Event) => emit('update:modelValue', (event.target as HTMLTextAreaElement).value)
    })
  }
})

const OptionStub = defineComponent({
  props: ['label', 'value'],
  setup(props) {
    return () => h('span', { class: 'el-option-stub', 'data-value': props.value }, props.label)
  }
})

const TagStub = defineComponent({
  props: ['type'],
  setup(props, { slots }) {
    return () => h('span', { class: `el-tag-stub is-${props.type}` }, slots.default?.())
  }
})

function context(rowCount = 25): AiContextSnapshot {
  return {
    dbType: 'MYSQL',
    databaseName: 'demo',
    rowCount,
    columns: [{ name: 'id', dataType: 'number' }],
    sampleRows: Array.from({ length: rowCount }, (_, index) => ({ id: index + 1 }))
  }
}

function mountDrawer(props: Record<string, unknown> = {}) {
  return mount(ResultAiDrawer, {
    props: {
      modelValue: true,
      context: context(),
      ...props
    } as never,
    global: {
      stubs: {
        ElDrawer: DrawerStub,
        ElButton: ButtonStub,
        ElInput: InputStub,
        ElSelect: Passthrough,
        ElOption: OptionStub,
        ElDropdown: Passthrough,
        ElDropdownMenu: Passthrough,
        ElDropdownItem: Passthrough,
        ElCheckbox: Passthrough,
        ElCheckboxGroup: Passthrough,
        ElAlert: Passthrough,
        ElTag: TagStub,
        ElIcon: Passthrough,
        DIcon: true,
        ArrowDown: true,
        BottomRight: true,
        DocumentCopy: true,
        Promotion: true
      }
    }
  })
}

function buttonByText(wrapper: ReturnType<typeof mountDrawer>, text: string) {
  const button = wrapper.findAll('button').find(item => item.text().trim() === text)
  if (!button) throw new Error(`未找到按钮：${text}`)
  return button
}

describe('ResultAiDrawer 回答语义', () => {
  it('普通回答只显示“复制回答”，不会把整段 Markdown 当 SQL 打开', async () => {
    const answer = '共 **25** 行数据，未发现明显波动。'
    const wrapper = mountDrawer({ answer })

    expect(wrapper.text()).toContain('分析回答')
    expect(wrapper.findAll('button').filter(button => button.text().includes('复制'))).toHaveLength(1)
    expect(wrapper.text()).toContain('复制回答')
    expect(wrapper.text()).not.toContain('在新查询页打开')
    expect(wrapper.text()).not.toContain('插入 SQL')

    await buttonByText(wrapper, '复制回答').trigger('click')
    expect(wrapper.emitted('copy')?.[0]).toEqual([answer])
    expect(wrapper.emitted('open-sql')).toBeUndefined()
  })

  it('仅从唯一且明确标注的 SQL 围栏提取候选并 emit open-sql', async () => {
    const answer = [
      '可以按状态筛选：',
      '```mysql',
      'SELECT id FROM orders WHERE status = 1;',
      '```',
      '请确认过滤条件。'
    ].join('\n')
    const wrapper = mountDrawer({ answer })

    expect(wrapper.text()).toContain('SQL 候选')
    await buttonByText(wrapper, '在新查询页打开').trigger('click')

    expect(wrapper.emitted('open-sql')?.[0]).toEqual(['SELECT id FROM orders WHERE status = 1;'])
    expect(wrapper.emitted('open-sql')?.[0]?.[0]).not.toBe(answer)
  })

  it('不把未知围栏或多个 SQL 块猜成唯一 SQL 候选', async () => {
    const wrapper = mountDrawer({ answer: '```javascript\nselect(1)\n```' })
    expect(wrapper.text()).toContain('分析回答')
    expect(wrapper.text()).not.toContain('在新查询页打开')

    await wrapper.setProps({
      answer: '```sql\nSELECT 1;\n```\n\n```sql\nSELECT 2;\n```'
    })
    expect(wrapper.text()).toContain('分析回答')
    expect(wrapper.text()).not.toContain('在新查询页打开')
  })

  it('接受结构化响应中的唯一 SQL block，并区分诊断错误状态', async () => {
    const structured: AiResponseDocument = {
      version: 1,
      role: 'ai',
      intent: 'analyze-result',
      executionPolicy: { mode: 'read-only' },
      blocks: [
        { type: 'narrative', markdown: '建议复查异常订单。' },
        { id: 'sql-1', type: 'sql', sql: 'SELECT * FROM orders WHERE total < 0;', statementType: 'query' }
      ]
    }
    const wrapper = mountDrawer({ answer: structured })

    expect(wrapper.text()).toContain('SQL 候选')
    await buttonByText(wrapper, '在新查询页打开').trigger('click')
    expect(wrapper.emitted('open-sql')?.[0]).toEqual(['SELECT * FROM orders WHERE total < 0;'])

    await wrapper.setProps({
      answer: {
        ...structured,
        blocks: [{ type: 'diagnosis', summary: '分析服务不可用', cause: '网关超时' }]
      }
    })
    expect(wrapper.text()).toContain('分析失败')
    expect(wrapper.text()).toContain('网关超时')
  })

  it('显示显式错误与加载状态', async () => {
    const wrapper = mountDrawer({ answer: '网关超时', error: '网关超时' })
    expect(wrapper.text()).toContain('分析失败')
    expect(wrapper.find('.answer-section').classes()).toContain('is-error')

    await wrapper.setProps({ answer: '', error: '', loading: true })
    expect(wrapper.text()).toContain('正在分析')
    expect(wrapper.text()).toContain('正在分析当前结果集…')
  })

  it('移除回答中的恶意 HTML 和 javascript 链接，保留基础 Markdown', () => {
    const wrapper = mountDrawer({
      answer: '**重点** `SELECT 1`\n<img src=x onerror="alert(1)"><script>alert(2)</script>\n[bad](javascript:alert(3))'
    })
    const html = wrapper.find('.answer-content').html()

    expect(html).toContain('<strong>重点</strong>')
    expect(html).toContain('<code>SELECT 1</code>')
    expect(html).not.toMatch(/<script|<img|onerror|href=["']?javascript:/i)
  })
})

describe('ResultAiDrawer 上下文上限', () => {
  it('UI 只提供最多 20 行并按实际上下文行数显示、提交', async () => {
    const wrapper = mountDrawer()

    expect(wrapper.text()).toContain('样例行数（最多 20 行）')
    expect(wrapper.findAll('.el-option-stub').map(option => option.text())).toEqual(['5行', '10行', '20行'])
    expect(wrapper.text()).toContain('基于 20 行样例')

    await wrapper.find('textarea').setValue('总结数据')
    await buttonByText(wrapper, '提交').trigger('click')

    const payload = wrapper.emitted('result-ai-submit')?.[0]?.[0] as {
      question: string
      context: AiContextSnapshot
    }
    expect(payload.question).toBe('总结数据')
    expect(payload.context.sampleRows).toHaveLength(20)

    await wrapper.setProps({ context: context(3) })
    expect(wrapper.text()).toContain('基于 3 行样例')
  })
})
