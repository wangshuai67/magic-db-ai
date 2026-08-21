import { flushPromises, mount } from '@vue/test-utils'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import AiPromptBar from '../components/ai/AiPromptBar.vue'

const SFC_SOURCE = readFileSync(
  resolve(__dirname, '../components/ai/AiPromptBar.vue'),
  'utf-8'
)

const mocks = vi.hoisted(() => ({
  generateSql: vi.fn(),
  generateSqlStream: vi.fn(),
  designTableStream: vi.fn(),
  warning: vi.fn(),
  error: vi.fn(),
}))

vi.mock('../api/ai', () => ({
  generateSql: mocks.generateSql,
  generateSqlStream: mocks.generateSqlStream,
  designTableStream: mocks.designTableStream,
}))

vi.mock('element-plus', () => ({
  ElMessage: {
    warning: mocks.warning,
    error: mocks.error,
  },
}))

function mountPrompt(mode: 'generate-sql' | 'design-table' = 'generate-sql') {
  return mount(AiPromptBar, {
    props: {
      visible: true,
      mode,
      context: {
        dataSourceId: 7,
        dataSourceName: '主库',
        databaseName: 'sales',
        schemaName: 'public',
        dbType: 'MYSQL',
      },
    },
    global: {
      stubs: {
        transition: false,
        AiResponseCard: true,
        AiTableDesignCard: true,
      },
    },
  })
}

async function submitWithEnter(wrapper: ReturnType<typeof mountPrompt>, prompt = '查询最近订单') {
  const input = wrapper.get('textarea')
  await input.setValue(prompt)
  await input.trigger('keydown', { key: 'Enter' })
  await flushPromises()
}

describe('AiPromptBar 精简输入界面', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    localStorage.setItem('ui.aiStreaming', 'false')
    mocks.generateSql.mockResolvedValue({ sql: 'SELECT 1', rawResponse: '' })
  })

  it('只展示输入框、生成按钮和关闭按钮，不展示旧标题、上下文或供应商控件', () => {
    const wrapper = mountPrompt()

    expect(wrapper.findAll('textarea')).toHaveLength(1)
    expect(wrapper.findAll('button')).toHaveLength(2)
    expect(wrapper.find('.ai-prompt-controls').exists()).toBe(true)
    expect(wrapper.find('.ai-prompt-actions').exists()).toBe(false)
    expect(wrapper.get('.ai-prompt-submit').text()).toBe('生成')
    expect(wrapper.find('[aria-label="关闭"]').exists()).toBe(true)
    expect(wrapper.find('select').exists()).toBe(false)
    expect(wrapper.find('.ai-prompt-title').exists()).toBe(false)
    expect(wrapper.find('.ai-prompt-icon').exists()).toBe(false)
    expect(wrapper.find('.ai-context-info').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('Enter')
    expect(wrapper.text()).not.toContain('主库')
  })

  it('桌面端弹框下移到编辑器输入区且保持原输入框高度', () => {
    const promptBarCss = SFC_SOURCE.match(/\.ai-prompt-bar \{([\s\S]*?)\n\}/)?.[1]
    const designModeCss = SFC_SOURCE.match(/\.ai-prompt-bar\.is-design-mode \{([\s\S]*?)\n\}/)?.[1]
    const inputCss = SFC_SOURCE.match(/\.ai-prompt-input \{\s+display: block;([\s\S]*?)\n\}/)?.[1]

    expect(promptBarCss).toContain('top: 148px;')
    expect(promptBarCss).toContain('max-height: min(680px, calc(100vh - 180px));')
    expect(designModeCss).toContain('max-height: min(760px, calc(100vh - 180px));')
    expect(inputCss).toContain('min-height: 96px;')
  })

  it('从设置传入默认 provider，未配置时省略 provider 值', async () => {
    localStorage.setItem('ui.aiDefaultProvider', 'openai')
    const configured = mountPrompt()
    await submitWithEnter(configured)

    expect(mocks.generateSql).toHaveBeenLastCalledWith(expect.objectContaining({
      description: '查询最近订单',
      modelProvider: 'openai',
    }))

    localStorage.removeItem('ui.aiDefaultProvider')
    const unconfigured = mountPrompt()
    await submitWithEnter(unconfigured, '统计订单')

    expect(mocks.generateSql).toHaveBeenLastCalledWith(expect.objectContaining({
      description: '统计订单',
      modelProvider: undefined,
    }))
  })

  it('按 Enter 提交生成请求', async () => {
    const wrapper = mountPrompt()
    await submitWithEnter(wrapper, '列出客户')

    expect(mocks.generateSql).toHaveBeenCalledTimes(1)
    expect(mocks.generateSql).toHaveBeenCalledWith(expect.objectContaining({
      dataSourceId: 7,
      description: '列出客户',
      dbType: 'MYSQL',
    }))
  })

  it('关闭按钮和 Esc 都触发 close', async () => {
    const wrapper = mountPrompt()

    await wrapper.get('[aria-label="关闭"]').trigger('click')
    await wrapper.get('textarea').trigger('keydown', { key: 'Escape' })

    expect(wrapper.emitted('close')).toHaveLength(2)
  })

  it('design-table 模式继续使用表设计请求和对应结果卡片', async () => {
    const wrapper = mountPrompt('design-table')
    await submitWithEnter(wrapper, '设计订单表')

    expect(mocks.designTableStream).toHaveBeenCalledWith(expect.objectContaining({
      description: '设计订单表',
      dbType: 'MYSQL',
    }), expect.any(Object))
    expect(wrapper.findComponent({ name: 'AiTableDesignCard' }).exists()).toBe(true)
  })
})
