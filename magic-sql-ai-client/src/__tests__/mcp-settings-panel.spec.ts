/**
 * McpSettingsPanel 组件级测试（§20.1 布局重构）。
 *
 * mock 说明：api/mcp 用 vi.mock 整体替换，避免真实 fetch；
 * useMcpRuntimeInfo / useMcpClientConnect 不 mock——happy-dom 里没有
 * window.electronAPI，两个 composable 会走「非桌面端返回 null」的降级路径，
 * 这正好覆盖浏览器态的 stdio 门禁分支。
 */

import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { McpInfo, McpTool } from '../api/mcp'

const getMcpInfoMock = vi.fn<() => Promise<McpInfo>>()
const listMcpToolsMock = vi.fn<() => Promise<McpTool[]>>()

vi.mock('../api/mcp', async (importOriginal) => {
  const original = await importOriginal<typeof import('../api/mcp')>()
  return {
    ...original,
    getMcpInfo: () => getMcpInfoMock(),
    listMcpTools: () => listMcpToolsMock()
  }
})

import McpSettingsPanel from '../components/settings/McpSettingsPanel.vue'

const MCP_INFO: McpInfo = {
  name: 'magic-sql-ai-mcp',
  version: '1.0.0',
  endpoint: 'http://localhost:18080/api/mcp',
  transport: 'http',
  tools: 5,
  writeEnabled: false
}

const MCP_TOOLS: McpTool[] = [
  { name: 'datasource.list', description: 'List all configured data sources' },
  { name: 'datasource.test', description: 'Test connectivity of a data source' },
  { name: 'metadata.databases', description: 'List databases/catalogs for a data source' },
  { name: 'metadata.schemas', description: 'List schemas for a data source' },
  { name: 'query.run', description: 'Run a read-only SQL query and return rows' }
]

async function mountPanel() {
  const wrapper = mount(McpSettingsPanel)
  await flushPromises()
  return wrapper
}

describe('McpSettingsPanel', () => {
  beforeEach(() => {
    getMcpInfoMock.mockReset().mockResolvedValue(MCP_INFO)
    listMcpToolsMock.mockReset().mockResolvedValue(MCP_TOOLS)
  })

  it('挂载时自行加载状态并渲染 summary 条', async () => {
    const wrapper = await mountPanel()
    expect(getMcpInfoMock).toHaveBeenCalledTimes(1)
    expect(listMcpToolsMock).toHaveBeenCalledTimes(1)

    const summary = wrapper.find('.mcp-summary')
    expect(summary.exists()).toBe(true)
    expect(summary.text()).toContain('已启用')
    expect(summary.text()).toContain('magic-sql-ai-mcp')
    expect(summary.text()).toContain('v1.0.0')
    expect(summary.text()).toContain('HTTP JSON-RPC')
    expect(summary.text()).toContain('5 个工具')
    // writeEnabled === false 时标出只读模式
    expect(summary.text()).toContain('只读模式')
    // 右侧只有一个刷新状态按钮，不再有重复的「重新检测」
    expect(wrapper.text()).toContain('刷新状态')
    expect(wrapper.text()).not.toContain('重新检测')
  })

  it('可用工具按工具名第一段分组渲染，组头带名称与数量', async () => {
    const wrapper = await mountPanel()
    const groups = wrapper.findAll('.mcp-tool-group')
    expect(groups).toHaveLength(3)

    const heads = wrapper.findAll('.mcp-tool-group-head').map((head) => head.text())
    expect(heads[0]).toContain('datasource')
    expect(heads[0]).toContain('(2)')
    expect(heads[1]).toContain('metadata')
    expect(heads[1]).toContain('(2)')
    expect(heads[2]).toContain('query')
    expect(heads[2]).toContain('(1)')

    const rows = wrapper.findAll('.mcp-tool-row')
    expect(rows).toHaveLength(5)
    expect(rows[2].find('.mcp-tool-name').text()).toBe('metadata.databases')
    // 描述单行截断，全文放在 title 上
    const desc = rows[2].find('.mcp-tool-desc')
    expect(desc.attributes('title')).toBe('List databases/catalogs for a data source')
  })

  it('组头点击后折叠/展开该组工具', async () => {
    const wrapper = await mountPanel()
    const firstGroup = wrapper.findAll('.mcp-tool-group')[0]
    const firstHead = firstGroup.find('.mcp-tool-group-head')

    expect(firstGroup.find('.mcp-tool-rows').attributes('style') ?? '').not.toContain('display: none')
    await firstHead.trigger('click')
    expect(firstGroup.find('.mcp-tool-group-arrow').classes()).toContain('collapsed')
    expect(firstGroup.find('.mcp-tool-rows').attributes('style') ?? '').toContain('display: none')
    await firstHead.trigger('click')
    expect(firstGroup.find('.mcp-tool-group-arrow').classes()).not.toContain('collapsed')
    expect(firstGroup.find('.mcp-tool-rows').attributes('style') ?? '').not.toContain('display: none')
  })

  it('不再有卡片网格与独立 TRAE 配置块', async () => {
    const wrapper = await mountPanel()
    expect(wrapper.find('.mcp-tool-grid').exists()).toBe(false)
    expect(wrapper.find('.mcp-tool-item').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('TRAE MCP 配置')
    expect(wrapper.find('.mcp-content-grid').exists()).toBe(false)
  })

  it('TRAE 走客户端下拉统一生成等价配置', async () => {
    const wrapper = await mountPanel()
    // 选项里仍有 TRAE
    const optionValues = wrapper.findAll('.mcp-client-select el-option')
    expect(optionValues.some((opt) => opt.attributes('value') === 'trae')).toBe(true)

    // 切到 trae 后预览文本与 utils 的统一构建函数产出一致（原 TRAE 块只是它的特化）
    const vm = wrapper.vm as unknown as { mcpConfigTarget: string }
    vm.mcpConfigTarget = 'trae'
    await flushPromises()
    const preview = wrapper.find('.mcp-config-preview')
    expect(preview.text()).toContain('mcpServers')
    expect(preview.text()).toContain('magic-db-ai')
    expect(preview.text()).toContain('http://localhost:18080/api/mcp')
  })

  it('工具列表为空时显示空态，接口失败时显示错误', async () => {
    listMcpToolsMock.mockResolvedValue([])
    const emptyWrapper = await mountPanel()
    expect(emptyWrapper.find('.mcp-empty').text()).toBe('暂无工具信息')

    getMcpInfoMock.mockRejectedValue(new Error('MCP endpoint returned 500'))
    listMcpToolsMock.mockRejectedValue(new Error('MCP endpoint returned 500'))
    const errorWrapper = await mountPanel()
    expect(errorWrapper.find('.mcp-error').text()).toContain('MCP endpoint returned 500')
    expect(errorWrapper.find('.mcp-summary').text()).toContain('不可用')
  })
})
