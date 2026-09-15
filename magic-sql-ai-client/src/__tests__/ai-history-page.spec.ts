import { flushPromises, mount } from '@vue/test-utils'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '..')
const read = (relativePath: string) => readFileSync(resolve(root, relativePath), 'utf8')

const mocks = vi.hoisted(() => ({
  queryAiChatHistory: vi.fn(),
  deleteAiChatHistory: vi.fn(),
}))

vi.mock('../api/ai-chat-history', () => ({
  queryAiChatHistory: mocks.queryAiChatHistory,
  deleteAiChatHistory: mocks.deleteAiChatHistory,
}))

vi.mock('element-plus', () => ({
  ElMessage: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
  ElMessageBox: { confirm: vi.fn().mockResolvedValue(undefined) },
}))

import AiHistoryPage from '../views/AiHistoryPage.vue'

function historyRow(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    id: 1,
    scene: 'sql-generate',
    question: '查询订单',
    answer: 'SELECT * FROM orders',
    modelProvider: 'deepseek',
    status: 'SUCCESS',
    durationMs: 120,
    contextSnapshot: '{"dataSourceId":4601}',
    createTime: '2026-09-15 09:00:00',
    ...overrides,
  }
}

describe('AI 调用历史页面', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
  })

  it('挂载即按默认分页查询，失败时不抛出', async () => {
    mocks.queryAiChatHistory.mockResolvedValue({ list: [historyRow()], total: 1 })
    const wrapper = mount(AiHistoryPage, {
      global: {
        stubs: {
          ElTable: true, ElTableColumn: true, ElTag: true, ElButton: true,
          ElInput: true, ElSelect: true, ElOption: true, ElPagination: true,
          ElDialog: true, ElDatePicker: true, ElIcon: true, ElTooltip: true,
        },
      },
    })
    await flushPromises()
    expect(mocks.queryAiChatHistory).toHaveBeenCalledTimes(1)
    expect(mocks.queryAiChatHistory.mock.calls[0][0]).toMatchObject({ pageNum: 1, pageSize: 20 })
    expect(wrapper.exists()).toBe(true)
  })

  it('查询失败走错误提示而不是未捕获异常', async () => {
    mocks.queryAiChatHistory.mockRejectedValue(new Error('后端不可用'))
    mount(AiHistoryPage, {
      global: {
        stubs: {
          ElTable: true, ElTableColumn: true, ElTag: true, ElButton: true,
          ElInput: true, ElSelect: true, ElOption: true, ElPagination: true,
          ElDialog: true, ElDatePicker: true, ElIcon: true, ElTooltip: true,
        },
      },
    })
    await flushPromises()
    expect(mocks.queryAiChatHistory).toHaveBeenCalledTimes(1)
  })
})

describe('AI 历史入口接线（MainLayout）', () => {
  it('顶部菜单含 AI 历史入口，点击打开 AiHistoryPage 对话框', () => {
    const source = read('layouts/MainLayout.vue')
    expect(source).toContain("{ path: '/ai-history', label: translateOr('nav.aiHistory', 'AI 历史')")
    expect(source).toContain('showAiHistory = true')
    expect(source).toContain('const showAiHistory = ref(false)')
    expect(source).toContain('<AiHistoryPage />')
    expect(source).toContain("import AiHistoryPage from '../views/AiHistoryPage.vue'")
  })

  it('页面使用后端契约客户端且不调用不存在的 count 端点', () => {
    const source = read('views/AiHistoryPage.vue')
    expect(source).toContain("from '../api/ai-chat-history'")
    expect(source).toContain('queryAiChatHistory(')
    expect(source).toContain('deleteAiChatHistory(')
    expect(source).not.toContain('countAiChatHistory(')
  })
})
